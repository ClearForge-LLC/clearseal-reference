// The auth seam (WO §1.11). A verifier returns a principal or a refusal; the transport never
// dispatches without a principal. The core's verifier is auth/verifier.ts's JwtVerifier
// (CSR-WO-1003), which replaced the refuse-all placeholder.

import type { IncomingHttpHeaders } from "node:http";

import { clearTimeoutOwn, PromiseOwn, raceOwn, setTimeoutOwn, timerHolds } from "../containment/own.ts";

export interface Principal {
  /** A stable identifier for the caller; bound into sealed request state. */
  readonly id: string;
}

/** A refusal's `reason` is one word for the audit seam; it never reaches the client.
 *  `unavailable` says the verifier could not judge the token at all (its issuer's key set is
 *  unreachable): the transport answers 503 with Retry-After, so a correct client keeps its token
 *  (CSR-WO-1003a §1.1). It is the verdict's field, never inferred from `reason`. */
/** The error codes a refusal may carry (RFC 6750 §3.1), the one list. */
const ERROR_CODES = Object.freeze(["invalid_request", "invalid_token", "insufficient_scope"] as const);
type ErrorCode = (typeof ERROR_CODES)[number];

export type Verdict =
  | { ok: true; principal: Principal }
  | { ok: false; error?: ErrorCode; reason?: string; unavailable?: { readonly retryAfterS: number } };

export interface Verifier {
  verify(headers: IncomingHttpHeaders): Promise<Verdict>;
}

/** Why a verifier's answer breaks its contract (auth/CHECKS.md G6), as the `verifier-contract` reason names it. */
export type ContractBreach = "verifier-threw" | "not-a-verdict" | "verdict-unreadable" | "ok-without-principal" | "error-not-a-code" | "unavailable-malformed";

/** The refusal reasons the core's own verifier gives (`auth/verifier.ts` takes its reasons from this type), the one
 *  list (R5): a refused verdict's `reason` is kept only when it is one of these. */
export const REFUSAL_REASONS = Object.freeze(["missing", "scheme", "malformed-bearer", "malformed", "payload", "header", "alg", "crit", "typ", "kid", "unknown-kid", "jwks-unavailable", "key-mismatch", "signature", "iss", "aud", "exp", "exp-horizon", "nbf", "iat", "sub", "act"] as const);
export type RefusalReason = (typeof REFUSAL_REASONS)[number];

/** The longest retry-after an unavailable verdict may ask for, in seconds: the transport's own bound on Retry-After. */
export const RETRY_AFTER_MAX_S = 3600;

/** An object made by a literal or with no prototype: never a primitive, an array, or an instance of a class. */
const plainObject = (u: unknown): boolean => {
  if (typeof u !== "object" || u === null) return false;
  const proto = Object.getPrototypeOf(u) as unknown;
  return proto === Object.prototype || proto === null;
};

/** A verifier's answer as the core reads it: each field read once, here (R4), and type-checked (R5). */
export type ReadVerdict =
  | { readonly kind: "principal"; readonly principal: Principal; readonly id: string }
  | { readonly kind: "refused"; readonly error: ErrorCode | undefined; readonly reason: RefusalReason | undefined; readonly unavailable: boolean; readonly retryAfterS: number | undefined }
  | { readonly kind: "contract"; readonly reason: ContractBreach };

/** G6 (R4): reads a verifier's answer once, for the transport and the delegated approver alike. An answer that is no
 *  object (`undefined`, `null`, a string), or one whose fields cannot be read (a getter or a Proxy that throws), breaks
 *  the contract, as does `ok: true` without a principal whose id is a non-empty string. R5: the principal served is a
 *  frozen copy with no prototype, holding the id as checked, never the verifier's object. A refusal's `error` must be
 *  absent or an RFC 6750 code, else the contract is broken (`error-not-a-code`); its `reason` is kept only when it is
 *  one of REFUSAL_REASONS and dropped otherwise. R6: `unavailable` must be absent, or a plain object whose `retryAfterS`
 *  is a number above 0 and at most RETRY_AFTER_MAX_S, else the contract is broken (`unavailable-malformed`). None is
 *  converted, so no verifier's code runs after this. */
export function readVerdict(answer: unknown): ReadVerdict {
  if (typeof answer !== "object" || answer === null) return { kind: "contract", reason: "not-a-verdict" };
  try {
    const v = answer as Record<string, unknown>;
    if (v["ok"] === true) {
      const principal = v["principal"];
      const id = typeof principal === "object" && principal !== null ? (principal as Record<string, unknown>)["id"] : undefined;
      if (typeof id !== "string" || id === "") return { kind: "contract", reason: "ok-without-principal" };
      const served = Object.create(null) as { id: string };
      served.id = id;
      return { kind: "principal", principal: Object.freeze(served), id };
    }
    const error = v["error"];
    if (error !== undefined && !(typeof error === "string" && (ERROR_CODES as readonly string[]).includes(error))) return { kind: "contract", reason: "error-not-a-code" };
    const reason = v["reason"];
    const unavailable = v["unavailable"];
    let retryAfterS: number | undefined;
    if (unavailable !== undefined) {
      if (!plainObject(unavailable)) return { kind: "contract", reason: "unavailable-malformed" };
      const after = (unavailable as Record<string, unknown>)["retryAfterS"];
      if (typeof after !== "number" || !(after > 0 && after <= RETRY_AFTER_MAX_S)) return { kind: "contract", reason: "unavailable-malformed" };
      retryAfterS = after;
    }
    return { kind: "refused", error: error as ErrorCode | undefined, reason: typeof reason === "string" && (REFUSAL_REASONS as readonly string[]).includes(reason) ? (reason as RefusalReason) : undefined, unavailable: unavailable !== undefined, retryAfterS };
  } catch {
    return { kind: "contract", reason: "verdict-unreadable" };
  }
}

/** The verifier deadline's own answer (R4): no verifier can return it, so an answer of "timeout" is not mistaken for
 *  the deadline. One for both callers since CSR-WO-3004 item 7 (F49). */
export const TIMED_OUT: unique symbol = Symbol("verifier-timeout");

/**
 * A verifier's answer to `headers` within `limitMs` (CSR-WO-3004 item 7, F44): the one adopt, deadline, race and clear
 * for the node's own verifier (transport/server.ts) and a delegated approver's (approval/service.ts).
 * - The answer is adopted first, as a native promise's resolve adopts it (R3): a verdict, a native promise or any
 *   thenable, through its own then. A throw, a rejection or a throwing then rejects: the caller's contract breach.
 * - The clock and the race are captured at load (R2), so a handler that replaced setTimeout or Promise.race cannot hold
 *   a request here. A timer an inherited setter steered (timerHolds, R3) holds no limit: the limit is reached at once.
 * - The timer is cleared however the race ends.
 * Resolves with the answer, unread (the caller reads it once, readVerdict), or with TIMED_OUT.
 */
export async function verifyWithin(verifier: Verifier, headers: IncomingHttpHeaders, limitMs: number): Promise<unknown> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new PromiseOwn<typeof TIMED_OUT>((resolve) => {
    const atLimit = (): void => {
      resolve(TIMED_OUT);
    };
    timer = setTimeoutOwn(atLimit, limitMs);
    if (!timerHolds(timer, atLimit, limitMs)) atLimit();
  });
  const answer = new PromiseOwn<unknown>((resolve) => {
    resolve(verifier.verify(headers));
  });
  try {
    return await raceOwn<unknown>(answer, deadline);
  } finally {
    clearTimeoutOwn(timer);
  }
}
