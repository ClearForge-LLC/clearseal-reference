# Rate limit: per-principal budget, refuses (CSR-WO-2007 §1.1, §1.2, §1.4)

Architecture §5 *Tripwire and rate limit* makes this one of two controls, not one: a principal over its
budget is refused with `429`, and nobody else is. §7.1 names it against *a compromised or impostor
client*, *a hostile authenticated principal* and *a stolen bearer token*: a valid token must still meet
an actual limit. It is not a global limiter (a node-wide flood meets the transport's concurrency cap and
the operator's edge) and not caller entitlement (P6).

**Grounds: the standard §9 step 6; architecture §5.** At the pinned edition (`66b640d`), §9 step 6
reads: *"For every security decision the node makes (auth, capability gating, elevated confirmation,
egress allowlist, rate limit), list every input and classify each: pinned /
out-of-scope-with-a-named-control / UNPINNED AUTHORITY (finding)."* That list is the last section of this
file. The control itself is architecture §5's ruling (*Tripwire and rate limit*).

## Algorithm: a token bucket, and why

Each principal has a bucket of at most `burst` tokens, refilled continuously at `refillPerMinute`. A
request takes one token; a request that finds less than one is refused, and takes nothing. A bucket is
the default the work order expects, and it is the shape the problem has: an honest client is bursty (a
model turn issues several calls at once, then waits), so a fixed window would either refuse an honest
burst or let through twice the budget at a window edge; a bucket allows `burst` at once and a steady
rate after, with no edge. A refused request takes no token, so `Retry-After` is the truth: a client that
waits it is served.

## Rules

One rule per line, each with its red-proof (`test/rate-limit/`, `test/transport/rate-limit.test.ts`)
and a control-deletion row (`test/deletion/controls.json`).

| Rule | Statement | Red-proof |
|---|---|---|
| RL-1 | A principal whose bucket holds less than one token is refused: HTTP `429`, `Retry-After`, a JSON-RPC error (`-32600`, no `id`, `data.retryAfterS`). It is audited as RL-11 says (CSR-WO-2018 §1.1): the principal's first such refusal in a window is one `rate-limited` row carrying the principal, and the rest in that window are counted into one `rate-limited-burst` row for it. | A over budget → `429`, the header, the body and one row; RL-11's red-proofs |
| RL-2 | Buckets are per principal: one principal's refusal never touches another's budget. | A refused and B, at the same moment, served |
| RL-3 | A bucket refills with the clock at `refillPerMinute`, up to `burst`; after waiting its `Retry-After`, the refused principal is served. | A refused; the clock advances by `Retry-After`; A served |
| RL-4 | `Retry-After` is whole seconds, rounded up, at least 1. | a wait of 0.1 s → `1`; of 2.5 s → `3` |
| RL-5 | Every authenticated request takes a token, whatever it is, before the transport takes a capacity slot or reads the body; an unauthenticated request is refused by auth first and touches no bucket. | a notification, a malformed body and a wrong `Content-Type` each drain A; a `401` drains nothing |
| RL-6 | Time is the injected monotonic clock, never the wall clock. | a frozen clock refills nothing while real time passes |
| RL-7 | Memory is bounded: at most `maxPrincipals` buckets. A bucket that has refilled to full decides exactly as no bucket does, so it is dropped: from the least-recently-used end on each request, and wherever it is when the table is full (the sweep, run no earlier than the first moment a bucket can be full). | drained buckets left to refill → none held; at the cap, a full bucket behind one still refilling is dropped for a newcomer |
| RL-8 | At the cap, a principal with no bucket is served untracked, and one `principal-state-full` row says so per episode; no tracked bucket is ever evicted. So the cap can neither refuse an innocent principal nor reset a limited one's budget. | the table full of limited principals: a fresh principal served; each limited one still refused; one row |
| RL-9 | The settings are validated before start: each a whole number from 1 to its ceiling; anything else refuses start, naming the variable. | `0`, `-1`, `1.5`, `x`, over the ceiling, each refused by name |
| RL-10 | **One principal cannot hold every in-flight slot** (CSR-WO-2017 §1.2). The transport's capacity slot is taken after authentication and before the body is read, so a request whose body never arrives holds its slot until the request timeout while spending one token. Each principal may hold at most `maxInFlightPerPrincipal` slots at once, counted when the slot is taken (after the node-wide cap, so a full node still answers `503`) and released with it. Over it, that principal is answered as RL-1 answers (`429`, `Retry-After: 1`, a JSON-RPC error with `data.retryAfterS`) and audited as RL-11 says, its control `in-flight`, and every other principal is served. The setting is at most half the node's in-flight cap (16 of 32; a transport given one checks it against its own cap at start), and with `APPROVAL_WAIT_SECONDS` set it must exceed `APPROVAL_MAX_WAITING_PER_PRINCIPAL`, so a principal's calls waiting for a decision never take its last slot. A transport built without rate-limit settings (the core's own tests) takes the default unchecked. **The default's cost** (the architect's ruling D3, CSR-WO-2017a): a host that sends more than four calls at once as one principal, such as a model turn's tool calls in parallel, gets `429` with `Retry-After: 1` for the fifth; the operator raises the cap, up to 16, for such a host. | `test/transport/in-flight.test.ts`: alice opens 32 requests and never sends a body: 4 held, 28 answered `429`, written as one `rate-limited` row and one `rate-limited-burst` row for her (count 27), bob served; a slot is hers again once its request ends; the setting's bounds |
| RL-11 | **What is a row and what is a count** (CSR-WO-2018 §1.1). On the main listener, through one seam (`transport/bursts.ts`), over 60-second windows on the monotonic clock. **A row:** every refusal a verified principal stands behind is a row by that principal, as before (`http-refused` after authentication, `rpc-refused`, dispatch's refusals, `principal-state-full`, `tripwire-read-burst`), except a repeated `rate-limited`: a principal's first `rate-limited` refusal in a window is its own row (`retryAfterS`, `control`). **A count:** (a) that principal's further `rate-limited` refusals in the window are one `rate-limited-burst` row by that principal (`count`, `windowS`, `reasons`: a tally by control, `budget` or `in-flight`), written when the window ends (a timer, so no further request is needed), when that principal's next request is admitted (so before any row that request causes, the approval and window rows it causes included), before any other row the transport writes for that principal, or when the transport closes; the window stays open after such a row, so its next refusal is counted too. So a principal writes per window at most its first `rate-limited` row, one `rate-limited-burst` row at the window's end, and one more for each of its requests admitted meanwhile, which its budget bounds (RL-1). Rows the approval listener writes about a principal for someone else's act (a delegated approver's decision, a window a person opens) are not the principal's requests, and can land before its counted refusals. (b) every refusal no verified principal stands behind (no token, a token the verifier refuses or cannot judge, `token-elsewhere`, a verifier that times out or breaks its contract, a refusal or error before authentication: an unknown path or method, `Host` or `Origin` not allowed, `Authorization` twice, a target that is not origin-form) is one `unauthenticated-burst` row per window (`count`, `windowS`, `reasons`: a tally by the reason word the row would have carried, or the event's name for `verifier-timeout` and `transport-error`). A name outside `[a-z0-9-]{1,64}`, and every name past the 31st in a window, is counted as `other`, so the tally stays bare (AU-6). **What an investigator still sees:** every action of a verified principal tracked under RL-12's cap: each served call's row, each refusal other than a repeated `rate-limited`, the first `rate-limited` refusal of each window with its `Retry-After` and control, and the number of the rest by control, in the log before that principal's next row. Of refusals nothing verified stands behind: how many, why (by reason) and in which window, and never who, as before (those rows were by `unauthenticated`). What is not kept: the time of each counted refusal, beyond its window; a counted refusal's other fields (an unauthenticated refusal's status, which its reason implies; `auth-unavailable`'s `retryAfterS`; `verifier-timeout`'s `limitMs`; a pre-authentication `transport-error`'s error name, tallied as `transport-error`); and past RL-12's cap, which principal a counted `rate-limited` refusal was. **An internal fault with no principal is a count too:** a `transport-error` before a verified principal is known (an error the transport did not expect before authentication, or `unhandled`, thrown by its request handler outside its own catch) is counted as `transport-error` in the window's `unauthenticated-burst` row, with the error's name dropped. So an operator sees such a fault once per window, in that row of the audit log (or the default stderr seam's line for it), up to 60 s after it happened and never at once; nothing else reports it. A `transport-error` with a principal is still its own row at once. The transport's close writes the open windows' rows, and after it this seam counts and writes nothing more: a refusal a late verifier or a late request causes then is neither counted nor its own row, since the node is closing its store. A node that stops without a clean close loses its open windows' counts, as APR-22's are lost; AU-12 states the same limit for rows. | `test/transport/bursts.test.ts`: refusals counted per window, a window ended by its timer alone, the tally and its `other`, a principal's first row and burst row, the burst row written before its next row; `test/transport/refusal-burst.test.ts`: the burst row before the approval rows of the principal's next admitted call; `test/transport/rate-limit.test.ts` (RL-11) on the wire; `test/transport/refusal-burst.test.ts`: the flood below in three rows, `audit verify` exit 0; `test/transport/refusal-audit.test.ts` (G4) |
| RL-12 | **The principals tracked at once are capped** (CSR-WO-2018 §1.1). At most `maxPrincipals` (`RATE_LIMIT_MAX_PRINCIPALS`, RL-9) principals have an open window at once; a window's entry is dropped when its window ends. At the cap, a principal with no entry is not tracked: its `rate-limited` refusals are counted into one `rate-limited-overflow` row per window, by `node` (`count`, `windowS`, `reasons`, `cap`), and no tracked principal is evicted, so none loses its first row or its count. Its served calls and every other refusal are still its own rows. Reaching the cap takes `maxPrincipals` distinct verified principals each refused within one window, which is RL-8's mass compromise; the row makes it loud. A tracked principal costs about 500 bytes (measured on 200,000 entries): about 5 MB at the default cap of 10,000, and about 500 MB at the setting's ceiling of 1,000,000. | `test/transport/bursts.test.ts`: at a cap of 2, carol and dave counted into one overflow row by the node, alice's count still hers, never more than 2 tracked, and room again once the windows end |
| RL-13 | **A response no verified principal stands behind closes its connection** (CSR-WO-2018 §1.4, the architect's ruling). Every response the main listener sends before the verifier names a principal carries `Connection: close`, and Node closes the connection after it: a refusal before or by authentication, and a served `/health` or metadata document alike. So a client without a valid token cannot keep a connection open past its response. A response to a verified principal keeps Node's keep-alive, unchanged (`Connection: keep-alive`, `Keep-Alive: timeout=5`): measured before and after, an authenticated connection serves a second request and is kept about 6 s after its last response. | `test/transport/keep-alive.test.ts`: six token-free requests, refused and served, each answered once with `Connection: close` and the connection closed; a verified principal's two requests on one connection, both with Node's keep-alive headers, the connection still open after |

## Rows and counts under a flood, and the log's growth (CSR-WO-2018 §1.1 item 6)

**The flood, in `test/transport/refusal-burst.test.ts`.** 300 requests without a token, 300 to an
unknown path, and 1,000 calls from one principal whose budget is 300 on a frozen clock (300 served, 700 refused)
write three rows: one `rate-limited` row and one `rate-limited-burst` row (count 699) for the principal, and one
`unauthenticated-burst` row (count 600, `not-found:300,refused:300`). `audit verify` exits 0 over the log.

**The worst growth rate under an unauthenticated flood**, measured on the build host (Node v24.21.0):
- **The main listener: at most one row, and at most 2,789 bytes, per minute,** whatever the request rate. A window's
  row is written only once 60 s have passed since the window opened, so two rows are at least 60 s apart. The
  largest `unauthenticated-burst` row the store writes is 2,774 bytes at `seq` 0, one more for each further digit of
  `seq`, so at most 2,789: 31 names of 64 characters and `other`, each with a 15-digit count, which is the tally
  kind's ceiling (AU-6). With the core's own verifier the names are its
  fixed reason words, and a row is about 250 bytes. Measured on the real clock: 5,112,360 requests in 130 s (no
  token, a wrong token, an unknown path, `GET`) wrote three rows and 835 bytes, the last written at close.
- **Checkpoints** go to the anchor, not the log (AU-9): at these rates, one per `AUDIT_CHECKPOINT_SECONDS` (300 s by
  default) at most.
- **The approval listener:** at most one `approval-unauthenticated-burst` row per minute (APR-22).
- **Window proposals, when a window policy is loaded:** a proposal is unauthenticated by design (WIN-11), and each
  principal the policy lists holds at most one pending proposal (WIN-16). A proposal writes `window-requested` and
  `window-notified` (or `window-notify-failed`), and `window-expired` if no person decides within the proposal
  lifetime (`APPROVAL_WINDOW_PROPOSAL_TTL_SECONDS`, default 120). So this term is at most 3 rows per listed
  principal per lifetime: with P principals listed, 1.5 × P rows a minute at the default. Its bytes depend on the
  policy the operator wrote, because two of the rows carry the window's tools: for the example policy (two tools)
  the three rows are 1,371 bytes, so about 690 × P bytes a minute. A constant bound in bytes per minute for this
  term cannot be stated without the policy; the policy's lists hold at most 1,000 names each (`MAX_ENTRIES`, `ceiling/policy.ts`).

## Open connections: the limit that remains (CSR-WO-2018 §1.4, the architect's ruling)

There is no global bound on the main listener's open connections. One was built and measured: eight token-free
connections kept alive with `GET /health` held it, every honest connection was then reset, and honest overload was
reset with no `503` and no `Retry-After`, so a global bound adds a lever rather than removing one. What bounds open
connections:
- **the process's file descriptors and memory**, which nothing in the node lowers;
- **the request timeout for a stalled request** (`requestTimeoutMs`, 30 s): Node answers a connection that sends
  nothing, or stalls mid-request, with `408` and closes it, so such a connection lasts at most that long;
- **RL-13**: a connection with no verified principal behind it is closed after its response, so a client without a
  valid token holds a connection only by stalling a request, for at most the request timeout each time;
- **a verified principal's own limits**: its requests in progress are bounded by its in-flight share (RL-10) and its
  budget (RL-1), and its connection idle after a response is closed by Node's keep-alive timeout (about 6 s).

A share per address (one address cannot hold the process's connections) needs trust in a forwarding header behind a
proxy and is a backlog item; an operator setting for a global bound is not built, since a bound an operator can lower
is the same lever.

## At the cap, and why this choice

The three choices at the cap were: refuse the newcomer (refuses an innocent principal), evict a
tracked bucket (hands its owner a full budget, which resets a limited principal), or serve the newcomer
untracked. Only the third keeps both properties the work order names, so it is the rule (RL-8). Its
cost is stated rather than hidden: while the table is full, a principal without a bucket is not limited.
Reaching the cap takes `maxPrincipals` distinct authenticated principals each still refilling, which is
a mass compromise of the authorization server rather than one hostile principal; the transport's
concurrency cap still bounds the node, and the `principal-state-full` row makes the state loud.

## Settings and defaults (read in the snapshot, `node/settings.ts`)

| Variable | Default | Ceiling | Why this default |
|---|---|---|---|
| `RATE_LIMIT_BURST` | 300 | 1,000,000 | Defaulted safe (architecture §5): an honest MCP host issues a handful of requests per model turn, so 300 at once is far past any honest turn and past every honest client in the suite. A test that drives a stress pattern (the statelessness test's 1,100 sequential calls) passes its own budget; the default is not raised to fit it. |
| `RATE_LIMIT_REFILL_PER_MINUTE` | 600 | 6,000,000 | Ten requests a second, sustained, is well above a model's pace and well below what a scripted sweep does. |
| `RATE_LIMIT_MAX_PRINCIPALS` | 10,000 | 1,000,000 | A bucket is two numbers and a key, so the table stays in the low megabytes; only principals still refilling are held. |
| `RATE_LIMIT_MAX_IN_FLIGHT_PER_PRINCIPAL` | 4 | 16 | RL-10. Measured over the whole suite and the tour with the cap off (CSR-WO-2017 FEEDBACK §1.2): an honest client's peak is given there. Eight principals at their share still leave the node's 32 full, so this bounds one principal, not a coalition; the request timeout bounds how long a stalled body holds a slot. |

## Inputs to the decision (standard §9 step 6)

| Input | Class | Control |
|---|---|---|
| The principal's id | out of scope, with a named control | the verifier (`auth/`, `-1003`): audience-bound, signature-checked; the limit runs only after it |
| The time | out of scope, with a named control | the injected monotonic clock (RL-6) |
| `burst`, `refillPerMinute`, `maxPrincipals`, `maxInFlightPerPrincipal` | out of scope, with a named control | the operator's configuration, read in the snapshot before any edition code runs (`-1007b`) and validated (RL-9) |

No input is unpinned authority: nothing a tool, an edition or a client supplies changes the decision.
