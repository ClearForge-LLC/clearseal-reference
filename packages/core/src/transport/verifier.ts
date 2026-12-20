// The auth seam (WO §1.11). A verifier returns a principal or a refusal; the transport never
// dispatches without a principal. The core's verifier is auth/verifier.ts's JwtVerifier
// (CSR-WO-1003), which replaced the refuse-all placeholder.

import type { IncomingHttpHeaders } from "node:http";

export interface Principal {
  /** A stable identifier for the caller; bound into sealed request state. */
  readonly id: string;
}

/** A refusal's `reason` is one word for the audit seam; it never reaches the client.
 *  `unavailable` says the verifier could not judge the token at all (its issuer's key set is
 *  unreachable): the transport answers 503 with Retry-After, so a correct client keeps its token
 *  (CSR-WO-1003a §1.1). It is the verdict's field, never inferred from `reason`. */
export type Verdict =
  | { ok: true; principal: Principal }
  | { ok: false; error?: "invalid_request" | "invalid_token" | "insufficient_scope"; reason?: string; unavailable?: { readonly retryAfterS: number } };

export interface Verifier {
  verify(headers: IncomingHttpHeaders): Promise<Verdict>;
}

/** Why a verifier's answer breaks its contract (auth/CHECKS.md G6), as the `verifier-contract` reason names it. */
export type ContractBreach = "verifier-threw" | "not-a-verdict" | "verdict-unreadable" | "ok-without-principal" | "error-not-a-code";

/** The error codes a refusal may carry (RFC 6750 §3.1). */
const ERROR_CODES: readonly string[] = Object.freeze(["invalid_request", "invalid_token", "insufficient_scope"]);
type ErrorCode = NonNullable<Extract<Verdict, { ok: false }>["error"]>;

/** The refusal reasons the core's own verifier gives (`auth/verifier.ts` takes its reasons from this type), the one
 *  list (R5): a refused verdict's `reason` is kept only when it is one of these. */
export const REFUSAL_REASONS = Object.freeze(["missing", "scheme", "malformed-bearer", "malformed", "payload", "header", "alg", "crit", "typ", "kid", "unknown-kid", "jwks-unavailable", "key-mismatch", "signature", "iss", "aud", "exp", "exp-horizon", "nbf", "iat", "sub"] as const);
export type RefusalReason = (typeof REFUSAL_REASONS)[number];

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
 *  one of REFUSAL_REASONS and dropped otherwise; `retryAfterS` only when it is a number. None is converted, so no
 *  verifier's code runs after this. */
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
    if (error !== undefined && !(typeof error === "string" && ERROR_CODES.includes(error))) return { kind: "contract", reason: "error-not-a-code" };
    const reason = v["reason"];
    const unavailable = v["unavailable"];
    const retryAfterS = unavailable === undefined ? undefined : (unavailable as Record<string, unknown>)["retryAfterS"];
    return { kind: "refused", error: error as ErrorCode | undefined, reason: typeof reason === "string" && (REFUSAL_REASONS as readonly string[]).includes(reason) ? (reason as RefusalReason) : undefined, unavailable: unavailable !== undefined, retryAfterS: typeof retryAfterS === "number" ? retryAfterS : undefined };
  } catch {
    return { kind: "contract", reason: "verdict-unreadable" };
  }
}
