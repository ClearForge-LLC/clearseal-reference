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
export type ContractBreach = "verifier-threw" | "not-a-verdict" | "verdict-unreadable" | "ok-without-principal";

/** A verifier's answer as the core reads it: each field read once, here (R4). */
export type ReadVerdict =
  | { readonly kind: "principal"; readonly principal: Principal; readonly id: string }
  | { readonly kind: "refused"; readonly error: string | undefined; readonly reason: string | undefined; readonly unavailable: boolean; readonly retryAfterS: unknown }
  | { readonly kind: "contract"; readonly reason: ContractBreach };

/** G6 (R4): reads a verifier's answer once, for the transport and the delegated approver alike. An answer that is no
 *  object (`undefined`, `null`, a string), or one whose fields cannot be read (a getter or a Proxy that throws), breaks
 *  the contract, as does `ok: true` without a principal whose id is a non-empty string. The principal is the object
 *  as read, and `id` the string checked. */
export function readVerdict(answer: unknown): ReadVerdict {
  if (typeof answer !== "object" || answer === null) return { kind: "contract", reason: "not-a-verdict" };
  try {
    const v = answer as Record<string, unknown>;
    if (v["ok"] === true) {
      const principal = v["principal"];
      const id = typeof principal === "object" && principal !== null ? (principal as Record<string, unknown>)["id"] : undefined;
      return typeof id === "string" && id !== "" ? { kind: "principal", principal: principal as Principal, id } : { kind: "contract", reason: "ok-without-principal" };
    }
    const unavailable = v["unavailable"];
    return { kind: "refused", error: v["error"] as string | undefined, reason: v["reason"] as string | undefined, unavailable: unavailable !== undefined, retryAfterS: unavailable === undefined ? undefined : (unavailable as Record<string, unknown>)["retryAfterS"] };
  } catch {
    return { kind: "contract", reason: "verdict-unreadable" };
  }
}
