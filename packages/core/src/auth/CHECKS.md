# Checks: the resource server's token verification (CSR-WO-1003)

Written before the verifier, as the checklist it implements. Every check fails closed. The client
sees only the RFC 6750 error code; the audit seam gets the one-word reason in the last column.
Every row has a negative test in `packages/core/test/auth/`, shown red when the check is removed.
A check marked **(layer)** stands behind another that already refuses the same input; removing it
alone leaves the suite green by construction, and the row says which check covers it.

Sources:
- **RFC 8725**, JSON Web Token Best Current Practices, cited by section title.
- **RFC 6750**, Bearer Token Usage.
- **RFC 9728**, OAuth 2.0 Protected Resource Metadata.
- **RFC 7517 / 7518**, JWK and JWA.
- The MCP `2026-07-28` authorization page (*Token Handling*, *Access Token Privilege Restriction*).

## Request and header

| # | Check | Source | Client | Reason |
|---|---|---|---|---|
| H1 | Exactly one `Authorization` header; two is a malformed request | RFC 6750 *The Authorization Request Header Field*; the transport's F10 | `400` / `invalid_request` | `duplicate-authorization` |
| H2 | No `Authorization` header: a `401` with the challenge and no `error` | RFC 6750 *The WWW-Authenticate Response Header Field* | `401`, no error | `missing` |
| H3 | Another scheme is treated as no token: `401`, no `error` (the client used a method this server does not support). `Bearer` (case-insensitive) must be followed by one space and exactly one token; anything else, a comma-joined pair included, is malformed | RFC 6750 *Error Codes* | `401`, no error / `400` `invalid_request` | `scheme` / `malformed-bearer` |
| H3a | A token also offered in the query (`access_token`) or a form-encoded body is a second method: refused, and never read | RFC 6750 *Authenticated Requests*; WO §5.5 | `400` / `invalid_request` | `token-elsewhere` |
| H4 | The token is at most 8 KiB and a compact JWS: exactly three base64url segments, each unpadded and canonical (unused trailing bits zero, so one token has one spelling) | RFC 7515 compact serialization; RFC 8725 *Perform Algorithm Verification* | `invalid_token` | `malformed` |
| H5 | The JOSE header is strict UTF-8 (an invalid byte is refused, never replaced with U+FFFD) and a JSON object, parsed strictly (duplicate keys refused) | RFC 8725 *Validate All Cryptographic Operations* | `invalid_token` | `header` |
| H6 | `alg` is on the allow-list (`AUTH_ALGS`, default `ES256,EdDSA,RS256`). `none` and every HMAC (`HS*`) are refused **before any key lookup**. The explicit `none`/`HS*` clause is a **(layer)** over the allow-list, which `AUTH_ALGS` validation (G1) keeps free of both | RFC 8725 *Perform Algorithm Verification*, *Use Appropriate Algorithms* | `invalid_token` | `alg` |
| H7 | `crit` present is refused: no extension is understood | RFC 7515 *"crit" Header Parameter* | `invalid_token` | `crit` |
| H8 | `jku`, `x5u`, `jwk` and `x5c` are ignored; only the configured JWKS URL is ever fetched | RFC 8725 *Validate All Cryptographic Operations* (key selection) | — | — |
| H9 | `kid` is required: 1–128 characters of `[A-Za-z0-9._-]`. Anything else is refused without a fetch | RFC 8725 (key selection); WO §5.4 | `invalid_token` | `kid` |
| H10 | `typ`, when present, is `JWT`, `application/jwt`, `at+jwt` or `application/at+jwt`, case-insensitive (RFC 7515 lets the `application/` prefix be omitted, so each type is accepted with and without it); nothing else, no whitespace, no parameters. With `AUTH_REQUIRE_AT_JWT=true`, only the two `at+jwt` spellings, and an absent `typ` is refused (RFC 9068) | RFC 8725 *Use Explicit Typing*; RFC 9068 | `invalid_token` | `typ` |

## Key and signature

| # | Check | Source | Client | Reason |
|---|---|---|---|---|
| K1 | The key is found by `kid` in the configured JWKS (cache, then one refetch; see J3) | RFC 7517 | `invalid_token` | `unknown-kid` |
| K2 | The JWK's `kty` (and `crv`) fit the header `alg`; its `alg`, when present, equals the header's; `use`, when present, is `sig`; `key_ops`, when present, includes `verify`. A mismatched key is not tried. One `kid` may name several keys (RFC 7517); each that fits is tried. The `kty`/`crv` test is a **(layer)**: the key is imported from only the members the `alg` needs, so a wrong type fails there too | RFC 8725 *Perform Algorithm Verification*; RFC 7517 | `invalid_token` | `key-mismatch` |
| K3 | The signature verifies with `node:crypto` (ES256 in IEEE P1363 form, EdDSA over Ed25519, RS256 PKCS#1 v1.5 with SHA-256). An RSA key is used only when its exponent is odd and at least 65537 and its modulus is 2048 to 8192 bits: with e = 1 a digest's own encoding is its signature, so anyone can forge one, and a huge modulus costs CPU an unauthenticated client chooses (red-team F3) | RFC 7518; RFC 8725 | `invalid_token` | `signature` |

## Claims

| # | Check | Source | Client | Reason |
|---|---|---|---|---|
| C1 | The payload is strict UTF-8 and a JSON object, parsed strictly. Lenient decoding would map the bytes `75 FF`, `75 FE` and `75 EF BF BD` to one `sub` (red-team F5) | RFC 8725 | `invalid_token` | `payload` |
| C2 | `iss` is string-equal to `AUTH_ISSUER` | RFC 8725 *Validate Issuer and Subject* | `invalid_token` | `iss` |
| C3 | `aud` equals `AUTH_AUDIENCE`: as a string, or as a one-element array. A multi-audience array is refused | RFC 8725 *Use and Validate Audience*; MCP *Token Handling* (audience-bound) | `invalid_token` | `aud` |
| C4 | `exp` is required, a number, and `now - skew < exp`. (`Number.isFinite` is a **(layer)**: the strict parser refuses a non-finite literal) | RFC 7519; RFC 8725 | `invalid_token` | `exp` |
| C4a | `exp` is no further than `now + skew + AUTH_MAX_TOKEN_LIFETIME_S` (default 86400 s, 60 to 604800): the issuer sets the lifetime, this bounds it, and it needs no `iat` | CSR-WO-1003a; red-team F4 | `invalid_token` | `exp-horizon` |
| C5 | `nbf`, when present, is a number and `nbf < now + skew` | RFC 7519 | `invalid_token` | `nbf` |
| C6 | `iat`, when present, is a number and not later than `now + skew` | RFC 7519 | `invalid_token` | `iat` |
| C7 | `sub` is required: a non-empty string of at most 256 UTF-16 code units. It is the principal's id only when the token has no top-level claim named exactly `act` (C8), and nothing else in the token is trusted for identity | RFC 8725 *Validate Issuer and Subject*; architecture §5 *Authorization server* | `invalid_token` | `sub` |
| C8 | A token whose payload has a top-level claim named exactly `act` is refused, whatever `act` holds: an object, an empty object, `null`, a string or an array. `act` names a party acting on the subject's behalf, so the call is not the subject's own, and serving it as `sub` would name the wrong caller. C8 recognises only that one claim: it does no case folding, normalisation or near match, and delegation an issuer leaves unrecorded, or records under any other claim name, is served as the subject (the stated limit below). Runs after C7, whatever the token's `typ`. No setting turns it off. Delegation is accepted in no form until caller entitlement (`CSR-WO-6001`) can name the pair of subject and acting party | RFC 8693 §4.1 (`act`), §4.4 (`may_act`) | `invalid_token` | `act` |

**The skew** is `AUTH_CLOCK_SKEW_S`, default 60 s: a stated constant, not a library default.

**`may_act` is not a grant.** The verifier never reads `may_act` (RFC 8693 §4.4). A token that carries `may_act`
without `act` is judged by the rows above as any other token, and its principal is its `sub`. No change may take
`may_act` as permission for anyone to act.

**Stated limit: delegation the token does not state as `act`.** C8 sees only a top-level `act`. A token minted for a
client other than the one the subject authorised, by token exchange or by impersonation, is indistinguishable from the
subject's own token when the issuer records no `act`, or records the acting party under another claim name, and the node
serves it as the subject. Operators turn token exchange and impersonation off at the issuer, or narrow them by policy,
where the issuer allows it.

**A verifier an embedder injects.** C8, like every row here, is the core's verifier's. An embedder that injects its own
verifier into the transport, or as the delegated approver's verifier, must apply C8 itself. The node's own start, by its
entry or `startNodeFromEnv`, always uses the core's verifier for its listener and its delegated approver
(`node/settings.ts`). An in-process caller that builds its own settings for `PreparedNode.prepare` is an embedder, and
an installed core starts only by its entry.

## JWKS

| # | Check | Source | Client | Reason |
|---|---|---|---|---|
| J1 | `AUTH_JWKS_URL` is `https:`; anything else refuses start | architecture §5 *Key-set fetching* | start refused | — |
| J2 | The key set is cached for `AUTH_JWKS_TTL_S` (default 300 s, bounded 30 s to 86,400 s). A clock stepped backwards expires the cache rather than stretching it | same | — | — |
| J3 | An unknown `kid` triggers **one** refetch per TTL window; a second unknown `kid` in the window answers from the cache. Concurrent lookups share one fetch. **The trade-off, stated:** anyone can spend the window with a forged unknown `kid`, so a genuinely new key can wait up to one TTL before it is fetched. Issuers publish a new key before signing with it, which covers this | same | `invalid_token` | `unknown-kid` |
| J4 | A fetch failure with a valid (unexpired) cache serves the cache; with no valid cache, the token is refused **without a judgement on it**: the transport answers `503` with `Retry-After` (the remaining cooldown, at least 1 s) and no challenge, and audits `auth-unavailable`, so a correct client keeps its token (CSR-WO-1003a). The verdict carries this as its `unavailable` field. The same holds when the cache is valid but an unknown `kid`'s refetch does not land (the key may be a genuine new one): `503`, and the refetch window is not spent (adversarial A1). After a failure, no fetch for 10 s (`JWKS_FAILURE_COOLDOWN_MS`), so clients cannot set the rate at which a failing issuer is asked | same | `503`, `Retry-After` | `jwks-unavailable` |
| J5 | A response over 64 KiB is refused while streaming, before parsing; more than 32 keys is refused; the body is strict UTF-8 and the JSON is parsed strictly | WO §1.3 | `invalid_token` | `jwks-unavailable` |
| J6 | The whole fetch has a 3 s deadline (not an idle timeout, which a server dripping bytes never trips), and a redirect is not followed (`node:https` follows none) | WO §1.3 | `invalid_token` | `jwks-unavailable` |

## Configuration and metadata

| # | Check | Source |
|---|---|---|
| G1 | `AUTH_ISSUER`, `AUTH_JWKS_URL`, `AUTH_AUDIENCE`, and the resource URL: any of them blank refuses start | WO §1.1; architecture §6 |
| G2 | The RFC 9728 document is `{resource, authorization_servers: [AUTH_ISSUER], bearer_methods_supported: ["header"], scopes_supported: []}`, and `resource` comes from configuration, never from `Host` | RFC 9728; MCP *Protected Resource Metadata* |
| G3 | Every `401` carries `WWW-Authenticate: Bearer resource_metadata="…"`, plus `error` when a token was presented and failed, and never a reason naming a key, claim value or check | RFC 6750; RFC 9728 *WWW-Authenticate Response* |
| G4 | Every HTTP-level refusal the transport sends is audited once: its event (`http-refused {status, reason}`, or the event's own line for `auth-refused`, `verifier-timeout`, `verifier-contract` and `transport-error`), a one-word reason (`duplicate-authorization` for H1), and the principal once it is known (red-team F1). With a principal, that is one row by it (a repeated `rate-limited` is counted, rate-limit/RULES.md RL-11). With none, no verified principal stands behind it, and it is counted by that reason into the window's one `unauthenticated-burst` row, never a row of its own (CSR-WO-2018 §1.1, RL-11). JSON-RPC errors that dispatch returns for a well-formed request are not HTTP-level refusals: their status is the era's and their events are dispatch's own | CHECKS H1; red-team F1 |
| G5 | At start: an `AUTH_JWKS_CA_FILE` that is not a regular file of PEM certificates (and nothing else) refuses start; when `AUTH_AUDIENCE` differs from the resource URL, one `auth-audience-differs` line names both and the node starts. The default audit sink escapes as `\uXXXX`, besides what JSON escapes, DEL, the C1 controls (U+0085 among them), U+2028, U+2029 and every format character (`\p{Cf}`: the bidirectional controls U+202A–U+202E and U+2066–U+2069, the marks, zero-width characters, the BOM); a custom sink gets the fields unchanged. A JSON-RPC error dispatch returns writes one `rpc-refused {code, method}` line with the principal, unless dispatch wrote a specific line for it; the method is logged only as a method-shaped name of at most 128 characters. A CA file may carry commentary between certificates, but no other PEM armour; it is opened once, without blocking, and read with a cap. The numeric settings are plain decimal digits | CSR-WO-1003a |
| G6 | **The verifier's answer is adopted, then raced (CSR-WO-3003 R3).** The transport takes whatever the verifier returns as a native promise's resolve would: a verdict, a native promise, or any thenable through its own `then`. That answer is raced against the verifier deadline, on a clock and a race read at load (R2), and a timer an inherited `_onTimeout` setter took counts as the deadline reached. A verifier that throws, rejects, or whose `then` throws is refused as its own line, `verifier-contract` with reason `verifier-threw` (`500`); before R3 a thenable or a plain verdict made every request `500` with no line naming the cause. The delegated approver's verifier (`approval/service.ts`) is adopted and bounded the same way, at 5 s; **since CSR-WO-3004 item 7** both go through one helper, `verifyWithin` (`transport/verifier.ts`), with one deadline answer (`TIMED_OUT`). **Since R4** the answer is read once, by one function for both (`readVerdict`, `transport/verifier.ts`): an answer that is no object (`undefined`, `null`, a string) is `not-a-verdict`, one whose fields throw when read is `verdict-unreadable`, and `ok: true` without a principal whose id is a non-empty string is `ok-without-principal`, each a `verifier-contract` breach (`500`), never a `transport-error`. The principal is read once, so the principal checked is the one served. **Since R5** what is served is a copy: a frozen object with no prototype, holding only the id as checked. The transport serves and audits that copy, and the delegated approver uses the same id. Before R5 the transport read the verifier's object again after the check, so an object that answered differently later was served under an id never checked. A refusal's fields are type-checked as they are read, and none is converted later, so no code of the verifier's runs after the read. Its `error` must be absent or an RFC 6750 code (`invalid_request`, `invalid_token`, `insufficient_scope`), else the answer breaks the contract as `error-not-a-code` (`500`), on the approval and window routes as at the transport. Its `reason` is kept only when it is one of `REFUSAL_REASONS` (`transport/verifier.ts`), the reasons the core's own verifier gives, whose type that list is; any other value is dropped, so a third-party verifier's own reason is audited as `refused`. **Since R6** its `unavailable` must be absent, or a plain object (made by a literal or with no prototype) whose `retryAfterS` is a number above 0 and at most 3600 (`RETRY_AFTER_MAX_S`); anything else (`false`, `0`, a string, an array, a class instance, a missing, non-numeric or out-of-range `retryAfterS`) breaks the contract as `unavailable-malformed` (`500`), where before R6 any value other than `undefined` answered `503` with a Retry-After. Before R5 a field whose conversion threw was a `transport-error` after its refusal had been counted, and an `error` could add parameters to the challenge. Each deadline answers a value of its own that no verifier can return, so an answer of `"timeout"` is `not-a-verdict`. On the approval and window routes a breach (`verifier-threw` included) is `500`, counted by its reason in the window's `approval-unauthenticated-burst` row and charged to the address, as the transport counts its own in `unauthenticated-burst` (APR-22, APR-26); before R4 it was `500` with no row and no charge. **Limit (stated, R4):** a deadline whose timer an inherited setter steered is reached at once, in the same step as the verifier is asked; a plain verdict, already settled, still wins the race (`200`), while a native promise, adopted a tick later, loses it (`503`) (measured after R4, at the transport). **Limit, closed by CSR-WO-3004:** a verdict is a plain object, so the verifier's own promise reads its `then` through `Object.prototype`, before any code of the core's; code in the node's process that defined one could turn a refusal into a verdict of its choosing (FEEDBACK F42). Since the lockdown `Object.prototype` is frozen before the first edition import, so no `then` can be added to it (node/RULES.md NODE-3; containment RULES' stated limits). The R4 limit above stays as the deadline's own layer: no inherited setter can be added either | `test/transport/refusal-audit.test.ts` "R3: the verifier's answer is adopted…", "R4: an answer that is no verdict, or cannot be read…", "R5: the principal served and audited is the copy checked…", "R5: a refused verdict's fields are type-checked when read…", "R6: an unavailable verdict is a plain object with a retry-after in range…"; `test/approval/delegated-verifier.test.ts` (R3, "R4: a delegated approver's verifier that breaks its contract…", and "R5: a delegated approver's refusal is read as the transport reads one") |

## The MCP authorization page, for a resource server

- **Implemented here:** validate the token's audience (C3), serve protected-resource metadata
  (G2), `401` with `WWW-Authenticate` (G3), never pass the token through to an upstream (the core
  forwards nothing), and the token only in the `Authorization` header (H1–H3; a token in the URL
  is never read).
- **Not implemented, recorded for the architect:** scope checks and `403 insufficient_scope`,
  because scopes are entitlement, deferred to P6 (WO §4); and the `WWW-Authenticate` `scope`
  parameter.
