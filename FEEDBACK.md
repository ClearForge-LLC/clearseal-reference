# FEEDBACK: CSR-WO-2018 (refusals counted, not a row each; pre-decision window rows by the actor; a keyed purpose digest; a connection bound)

Branch `wo/CSR-WO-2018`, cut from `main` at `de8e2c2` (#134 merged). Measured on Node v24.21.0 on the build host
(Linux, x86_64), 2026-12-08, and on the CI matrix (ubuntu and windows) where named. Every commit's author and
committer is the project bot's noreply address.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## 0. Every place a refusal writes a row at `de8e2c2` (written first)

Read from the source at `de8e2c2`: every audit call whose event is a refusal, on the main listener and on the
approval listener. "Principal" is whether a verified principal stands behind the row: the verifier returned one
for this request before the row was written.

**Main listener (`transport/server.ts`, `transport/dispatch.ts`).**

| Site | Event | When | Principal |
|---|---|---|---|
| server.ts:375 (`refuseEarly`) | `http-refused` | a target that is not origin-form (`request-target`), an unknown path (`not-found`), `Host` not exactly once (`host-count`), a method other than `GET` on `/health` or the metadata document or other than `POST` on the endpoint (`method`), `Host` or `Origin` not allowed on `/health` or the metadata document | no: before authentication |
| server.ts:567 | `http-refused` | on the endpoint, before authentication: `Host` or `Origin` not allowed, `Authorization` twice (`duplicate-authorization`) | no |
| server.ts:462 | `auth-refused` | a token offered in the query or a form body (`token-elsewhere`) | no |
| server.ts:365 | `auth-refused` | the verifier refused the request: no token, another scheme, a token it rejects (its reason) | no |
| server.ts:362 | `auth-unavailable` | the key set is unreachable: no judgement on the token | no |
| server.ts:348 | `verifier-timeout` | the verifier did not answer in time | no |
| server.ts:354 | `verifier-contract` | the verifier answered `ok` without a principal | no |
| server.ts:570 | `transport-error` | a thrown error that is not a refusal | before authentication no; after it yes |
| server.ts:580 | `transport-error` (`unhandled`) | the request handler itself threw | no: the row never carries one |
| server.ts:473 | `rate-limited` | the principal's budget is empty (RL-1) | yes |
| server.ts:488 | `rate-limited` (`control: in-flight`) | the principal holds its share of in-flight slots (RL-10) | yes |
| server.ts:479, :540 | `principal-state-full` | a table at its cap, once per episode (RL-8, TW-9) | yes |
| server.ts:567 | `http-refused` | after authentication: `capacity`, `not-acceptable`, `content-type`, `content-coding`, `transfer-coding`, `body-too-large`, `body-not-utf8`, `parse-error`, `duplicate-key`, `lone-surrogate`, `body-depth`, `framing` | yes, and each took a token first (RL-5) |
| server.ts:561 | `rpc-refused` | a JSON-RPC error dispatch returned with no row of its own | yes |
| dispatch.ts | `validation-error`, `validation-timeout`, `containment-refused`, `template-uri-refused`, `template-variable-refused`, `template-ambiguous`, `approval-refused`, `result-over-cap`, `rpc-refused` (`tools/call` params) | refusals of a well-formed call | yes, and each took a token first |

So on the main listener every refusal is one row, and the sites marked "no" are the ones nothing verified stands
behind.

**Approval listener (`approval/listener.ts`, `ceiling/routes.ts`, `approval/service.ts`, `approval/book.ts`,
`ceiling/windows.ts`).** Every refusal nothing authenticated stands behind is already counted into one
`approval-unauthenticated-burst` row per 60-second window, with a tally by reason (APR-22): no credential, an
unknown link, a bearer the delegated verifier refuses, a refused window proposal. The rows that remain per request:

| Site | Event | When | Principal |
|---|---|---|---|
| book.ts:301, :406, :411, :414, :421 | `approval-decision-refused` | a decision on a link whose token is right (wrong code, burned, not shown, self-approval, decided) or by a verified delegated approver | by the request's caller; the link's holder is not verified. Bounded per link by the burn after 5 wrong codes (APR-27) |
| book.ts:331 | `approval-decision-refused` (`unknown`, `delegated`) | a verified delegated approver names a request that does not exist | by `unauthenticated`, the verified approver as `approver` |
| windows.ts:274, :278, :287 | `window-decision-refused` | a decision on a window's link whose token is right | by `unauthenticated`, `for` the window's principal (WIN-20); bounded per link by the burn |
| service.ts:236 | `window-refused` | a verified delegated approver tries to decide a window (WIN-13) | by the window's principal, the verified approver as `approver`: the row §1.2 changes |

Each of these needs a secret (a link token) or a verified delegated approver, and the address budget (APR-26)
charges every failure. None is reachable with nothing at all.

**The window rows' purpose.** `window-requested`, `window-opened`, `window-closed`, `window-declined`,
`window-expired`, `window-decision-refused` and `approval-window-ran` carry `purpose` as the bare SHA-256 of the
purpose's text (`ceiling/windows.ts:113`, kind `hex64`): the row §1.3 changes.

**The main listener's connections.** `createServer` sets `requestTimeout` and `connectionsCheckingInterval`, and
no `maxConnections`: the number of open sockets is bounded by nothing the node sets (§1.4).
