# FEEDBACK: CSR-WO-2018 (refusals counted, not a row each; pre-decision window rows by the actor; a keyed purpose digest; a connection bound)

Branch `wo/CSR-WO-2018`, cut from `main` at `de8e2c2` (#134 merged). Measured on Node v24.21.0 on the build host
(Linux, x86_64), 2026-12-08, and on the CI matrix (ubuntu and windows) where named. Every commit's author and
committer is the project bot's noreply address.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## Flag-and-stop: §1.4, the connection bound (ruled: §9)

**The question.** A bound on the main listener's open connections, as the WO asks, refuses honest clients in two
measured ways, which is the WO's stop condition for this item (§4). So §1.4 was built (`64a3920`, with its tests and
four rows) and then reverted (`aca20c2`); the parked head has no bound. Which shape does the architect want, if any?

**What was measured** (Node v24.21.0, loopback, the bound as built: 4 connections per in-flight slot, 128 by default):
- **A held bound.** With the bound at 8, eight connections that each send a token-free `GET /health` every 4 s stay
  open indefinitely, and every honest connection meanwhile is reset unanswered (20 of 20 over 40 s). The only trace
  is the burst row's count of the refused, never the holder. At the default that is 128 connections and about 32
  small requests a second. Without the bound, the same connections refuse nobody.
- **Honest overload.** 200 concurrent `GET /health` at the default bound: 128 answered, 72 reset, with no status and
  no `Retry-After` (the capacity path answers `503` with `Retry-After`). A node runs on `DEFAULT_LIMITS`, so an operator
  has no setting to raise the bound.
- **What the bound was for.** Node already answers a connection that sends nothing, or stalls mid-request, with `408`
  at `requestTimeoutMs`, and closes one left idle after a response about 6 s later. The test suite's most connections
  held at once by an honest client is 20.

**Options**, none built:
1. A share per address (as RL-10 shares slots per principal), so one address cannot hold the bound; behind a proxy
   every client shares an address, so it needs the operator's trust in a forwarding header or a high share.
2. An operator setting for the bound (`node/settings.ts`), validated against the in-flight cap, with a high default.
3. `Connection: close` on responses no principal stands behind, so token-free requests cannot keep a connection: this
   narrows the hold to connections that stall a request, each closed at the request timeout, and does not end it.
4. No bound: open connections stay limited by the process's descriptor limit (524,288 on the build host) and memory.

Recommendation: 2 and 3 together, with 1 as a backlog item. The WO's "stated and validated in the snapshot" reads as 2.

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

## 1. What was built (one commit per item)

- **§1.1** (`2c62f1d`, with `ea4b340` and `343a496`): on the main listener every request-path row goes through one seam,
  `transport/bursts.ts`. A refusal no verified principal stands behind writes no row of its own: it is counted by its
  reason into one `unauthenticated-burst` row per 60-second window. A verified principal's first `rate-limited`
  refusal in a window is its own row; the rest are one `rate-limited-burst` row for it, written when the window
  ends, before the next row the transport writes for it, or at close. At most `RATE_LIMIT_MAX_PRINCIPALS` principals
  are tracked at once; past the cap, refusals are one `rate-limited-overflow` row per window by the node. Tally names
  outside the tally kind, and past the 31st, are `other`. The transport's close writes the open windows' rows and
  ends the counting. RL-1, RL-10 and G4 say what is a row and what is a count; RL-11 states it and what an
  investigator still sees; RL-12 states the cap; the rate-limit RULES state the log's growth under an
  unauthenticated flood. The development walkthrough reads the reasons from the burst row (step 11).
- **§1.2** (`2a623ae`): `window-refused`, a verified delegated approver's refused attempt to decide a window, is by
  that approver, with the window's principal in `for`. AU-RULES *Whose row* and WIN-20 say so.
- **§1.3** (`b0625f2`): every window row's `purpose` (and `approval-window-ran`'s) is the audit's keyed digest under
  the store's digest key, labelled `window.purpose`, kind `argdigest`. WIN-20 says what a reader with and without the
  key can do.
- **§1.4**: built in `64a3920` and reverted in `aca20c2`: the flag-and-stop above.
- **The adversarial pass's fixes** (§5): a principal's counted refusals are written when its next request is admitted;
  the window timer, the close's flush and the tally names have their own tests and rows; RL-11, RL-12 and WIN-20
  state what the passes found they left out.

**The flood** (WO §1.1 item 5, `test/transport/refusal-burst.test.ts`, through a real JSON-lines store): 300 requests
without a token, 300 to an unknown path and 1,000 calls from one principal over a budget of 300 write **three rows**
(`rate-limited`, `rate-limited-burst` count 699, `unauthenticated-burst` count 600), and `audit verify` exits 0.

**The growth rate** (item 6): stated, with its measurements, in the rate-limit RULES (*Rows and counts under a flood*): the main listener writes at most one row a minute under an unauthenticated flood, whatever its rate.

## 2. Decisions and flags

- **D1 · which refusals are counted · `transport/bursts.ts` `audit` · design · decision-needed: no.** Every
  request-path row with no principal is counted, which is wider than the WO's parenthesis: also `auth-unavailable`
  (the key set unreachable), `verifier-timeout`, `verifier-contract` and a `transport-error` before authentication.
  Otherwise the flood bound would hold only while the issuer and the verifier are healthy. The cost: an issuer outage
  or a broken verifier shows in the window's tally (`jwks-unavailable:N`) within 60 s, not as a row per request.
- **D2 · when a principal's counted refusals are written · RL-11 · design · decision-needed: no.** When the window
  ends, when the principal's next request is admitted (so before every row that request causes, approval and window
  rows written outside the transport included), before any other row the transport writes for it, and at close. The
  window stays open after an early write, so a principal writes per window at most its first `rate-limited` row, one
  burst row at the end, and one per request admitted meanwhile, which its budget bounds. Rows the approval listener
  writes about a principal for someone else's act can still land before its counted refusals; RL-11 says so.
- **D3 · past the cap, refusals are counted by the node · RL-12 · design · decision-needed: no.** A row by one
  principal cannot carry another's count (D1 of `-2017a`), so the overflow row is by `node`, and the overflowing
  principals' refusals are not attributed. Their served calls and every other refusal still are. The cap is
  `RATE_LIMIT_MAX_PRINCIPALS`, so reaching it is RL-8's mass compromise; no new setting.
- **D4 · counts in an open window are lost on an unclean stop · RL-11 · limit · decision-needed: yes.** The node's
  entry (`node/cli.ts`) has no signal handler, so every stop by signal is unclean: the open windows' counts, a
  verified principal's included, are never written (its first refusal in the window is). APR-22's counts have the
  same limit, and so do rows past the last checkpoint (AU-12). Recommendation: a clean close on `SIGTERM`/`SIGINT`
  as a backlog item; it would also give the store its final checkpoint.
- **D5 · `window-refused` is by the approver in every state · WIN-20 · scope · decision-needed: no.** The WO names a
  still-pending proposal. A delegated approver's attempt on an open window is the same code path and is no more the
  window's principal's act, so the row is by the approver in every state. The `approver` field is gone: it is the
  principal column.
- **D6 · the walkthrough waits for a window · `dev/as-harness` · cost · decision-needed: no.** Step 11 waits for the
  burst row, about 55 s, so the optional `dev-as-walkthrough` job takes about a minute longer.

## 3. Rows, stubs and pins

**Rows 635 → 648** (`rows.lock` and `controls.json` in the same commits):
- §1.1: `refusal-unverified-counted`, `refusal-rate-limited-counted`, `refusal-burst-before-next-row`,
  `refusal-window-ends`, `refusal-tracked-capped`, `refusal-tally-capped`;
- §1.2: `window-refused-by-approver`;
- §1.3: `window-purpose-keyed` (two hunks: the stub restores the bare SHA-256 and its import),
  `window-purpose-store-key`;
- the adversarial pass: `refusal-burst-before-admitted`, `refusal-window-timer`, `refusal-flush-at-close`,
  `refusal-tally-names`.

§1.4's four rows went with its revert (`aca20c2`).

**Changed rows.** `auth-g4-http-refused`: its control line says what G4 now is, and its `mustFail` drops the nine
cases nothing verified stands behind. Each of those now asserts that no row of its own is written, which the stub
cannot turn red one by one. Their discriminating test is the new "G4: the counted refusals are one
unauthenticated-burst row, tallied by reason", which the stub turns red. `refusal-burst-before-next-row` names only its unit test: once the admission write (§5) came, the transport-level RL-11 test no longer turned red without the seam's write, which still orders a row of a request admitted earlier after a refusal counted meanwhile. Three `mustFail` names follow renamed tests
(`outage-503` twice, `auth-h3a-token-elsewhere`, `rate-limit-in-flight-per-principal`).

**Stubs regenerated with the same edits**, because their context moved: in `server.ts` (`audit(` became
`bursts.audit(`) `auth-g4-http-refused`, `auth-h3a-token-elsewhere`, `outage-503`, `rate-limit-before-body` (the same
block moved past the body), `rate-limit-episode-row`, `rate-limit-in-flight-per-principal`, `rate-limit-refuses`,
`refusal-audit-lines`, `request-timeout`, `request-timeout-sweep`, `transport-default-clock-monotonic`,
`tripwire-episode-row`, `tripwire-never-alters`; in `audit/policy.ts` `audit-delegation-event-named`,
`audit-provenance-events-named`, `audit-table-covers-emitters`, `audit-window-events-named` (it also deletes the
§1.2 comment line in its block); in `ceiling/windows.ts` `window-one-per-principal`,
`window-one-proposal-per-principal`; in `approval/service.ts` `window-delegated-refused-audited`. Every stub applies
and every stub on a changed source file builds in a scratch worktree. Each touched row was run with `--row`.

**Pins unchanged:** `git diff de8e2c2..HEAD -- pins packages/core/test/vectors packages/core/test/fixtures/*.json docs`
is empty. The purpose digest uses the store's existing key.

## 4. Gates

- `npm run typecheck`, `npm run lint`: clean.
- `npm test`, `npm run test:subset`, `npm run tour`: green at the head before the push (106 files, 1,530 tests before
  the fixes; see §7 for CI).
- `node scripts/leak-gate.mjs --tree` and `--history`: clean before each push.
- Two measurements were wrong first and are corrected here. A probe that never read its socket reported a silent
  connection held for ever; a paused socket never emits `close`, and read properly Node answers it `408` at the
  request timeout (SPEC-MAP). And a stub build in a scratch worktree without `node_modules` made `npx` fetch an
  unrelated registry package named `tsc`, which printed a banner and did nothing else; stub builds since use the
  repository's own compiler by path.

## 5. Adversarial pass (two fresh subagents that wrote none of it; read-only; loopback only)

**A, §1.1.** Every pre-authentication path on the wire wrote no row before close and one burst row after it; the tally
capped at 32 names; the sweep's order held; every new stub went red for its own control.
- **Medium, fixed:** a principal's counted refusals were written after the approval and window rows its next call
  caused, which go to the store outside the transport's seam. Now written at admission; red-proof and row
  `refusal-burst-before-admitted`.
- **Low, fixed:** the window timer, the close's flush and the tally-name grammar had tests but no rows of their own;
  the timer had no test that needed it. A mock-timer test and three rows.
- **Low, fixed:** the 2,774-byte bound was measured at `seq` 0: now 2,789. **Info, fixed:** RL-11 left out the
  past-cap case and the fields a count drops; RL-12 now states a tracked principal's memory (about 500 bytes,
  re-measured here).
- **Info, §8:** Node answers some malformed requests itself (`400`, `431`) through `clientError`, before the
  transport: neither a row nor a count, as before this WO.

**B, §1.2–§1.4.** The §1.2 race (a window swept while the verifier is awaited) writes the row by the approver with no
`for`, and names nobody wrongly; no pinned hash changed; all seven rows it ran went red.
- **Medium, flag-and-stop:** the held bound and the honest overload, above. **Low, moot by the revert:** SPEC-MAP's
  keep-alive timing, and callers that spread `DEFAULT_LIMITS`.
- **Low, fixed:** WIN-20 said a reader without the key can do nothing with a digest (equality is visible to anyone),
  that every window row carries a purpose (three do not), and did not name the seam-only key or say that earlier rows
  keep their form. **Info, fixed:** an end-to-end assertion that could not fail is removed; the digest equality beside
  it carries the proof.
- **Info, §8:** the rows below that still name someone who did not act; the approval listener has no connection bound.
- **Low, wording:** the §1.3 commit message and WIN-20 named the bare hash's weakness; WIN-20 now cites AU-5 instead.
  The commit message is unpushed history and stays as written.

## 6. Reduction pass (a fresh subagent; diff-sized; four questions over the diff)

Reduction pass (diff): −3 lines net in the reduction commit · 2 duplicates removed (the 60-second window, held twice
by the two listeners, now one constant; the growth figures, stated in FEEDBACK and the RULES, now only in the RULES) ·
0 dead paths removed · 0 protected kept · 3 findings below. Declined, each for its cost:
- inlining `RefusalBursts.unverified` into its one caller (−4 lines) would move the counting decision that
  `refusal-unverified-counted`'s stub deletes;
- one source for the tally-name grammar (`bursts.ts` `NAME` and the audit's `TALLY`, −1 line) adds an import from the
  transport into the audit policy for one line;
- one tally formatter for both burst rows (−1 line) changes the approval service's code for no line it needs.

Findings for the backlog: the approval listener's burst counting (`approval/service.ts`) and `transport/bursts.ts` are
one mechanism twice (a window, a tally by reason, a timer, a flush at close); merging them, about −20 lines, would
change APR-22's row (it has no name cap) and is its own WO. `WindowBook` could take the audit `Digester` itself
instead of a `purposeDigest` function, removing the exported label and one closure (about −3 lines).

## 7. CI

At `a6cb4c9` (#136): the `ci` workflow on the push and on the pull request, 31 of 31 jobs each, every one green:
`test` on ubuntu and on windows, `leak-gate`, `audit`, `sbom`, `dev-as-walkthrough`, the control-deletion self-test,
plan and 22 shards. The shards judged **648 of 648 rows, every one red by assertion, 0 SKIP**. `provenance` green.

## 8. Found here, belonging elsewhere

- **Rows that still name someone who did not act** (`approval/book.ts`): a delegated approver's refused decision on a
  request is by the requester (`:301`); on an unknown request by `unauthenticated`, though the approver is verified
  (`:331`); wrong-code and burned-link rows on the link path carry the configured human approver as `approver`, for a
  guess anyone holding the link could make (`:406`–`:421`, and `ceiling/windows.ts` `:278`–`:291`). And a verified
  principal named `node` or `unauthenticated` is not reserved. Backlog: §1.2's rule, applied to these rows.
- **The approval listener has no connection bound** (`approval/listener.ts`): it would follow the §1.4 ruling.
- **Backlog, by the architect's ruling (§9): a share of connections per address** (the flag's option 1), so one
  address cannot hold the process's connections. Behind a proxy every client shares an address, so it needs the
  operator's trust in a forwarding header.
- **Backlog, by the architect's ruling (§9): D4, a clean close on `SIGTERM` and `SIGINT`** in the node's entry
  (`node/cli.ts`), which would write the open windows' counts and the store's final checkpoint. Until then RL-11
  states the limit, as AU-12 and APR-22 do.
- **Requests Node refuses itself** (`clientError`: a malformed request line `400`, oversized headers `431`) reach no
  audit seam, as before this WO; G4's "every HTTP-level refusal" means the transport's own.
- **The window-proposal term of the growth rate scales with the policy** (rate-limit RULES): at most three rows per
  listed principal per proposal lifetime, and two of them carry the window's tools. A policy with many principals and
  long tool lists makes this the largest unauthenticated term. Backlog, if the architect wants a constant bound.

## 9. The architect's ruling on the §1.4 stop, and the round

**The rulings** (on #136, under the gate's standing delegation): no global connection bound; build option 3 only, a
response no verified principal stands behind carries `Connection: close` and its connection is closed after it, with a
red-proof, a deletion row and an honest client's keep-alive measured unchanged; state the remaining open-connection
limit in the rate-limit RULES; option 1 and D4 to the backlog (§8); option 2 not built; D1, D2, D3, D5 and D6
accepted. No new adversarial round, under the cadence ruling.

**Item 1, `Connection: close`** (`610af03`). `send()`, where every response of the main listener is written, adds
`Connection: close` to any response the transport has not marked as verified; a response is marked once the verifier
names a principal. So every refusal before or by authentication, and a served `/health` or metadata document, closes
its connection, and a verified principal's response keeps Node's keep-alive. Marking at write time, not setting the
header first and removing it after authentication: Node drops its own `Connection: keep-alive` header once
`removeHeader("Connection")` has been called, which would have changed what an honest client receives. RL-13 states
it; row `transport-close-unverified` (rows 648 → 649); `rate-limit-before-body`'s stub regenerated with the same edit.
`adversarial.test.ts` F1 (pipelined token-free requests on a socket that never reads take no slot) now listens for the
write error the closed connection gives it; its assertions are unchanged.

Measured on the build host, one connection, two requests, before (`9cd2a74`) and after:

| Client | Before | After |
|---|---|---|
| verified principal (`POST /mcp`) | both answered, `Connection: keep-alive`, kept 6,003 ms after the last | the same: both answered, `Connection: keep-alive`, `Keep-Alive: timeout=5`, kept 6,004 ms |
| token-free `GET /health` | both answered, kept 6,000 ms | one answer, `Connection: close`, closed |
| token-free `POST /mcp` (`401`) | both answered, kept 6,002 ms | one answer, `Connection: close`, closed |

**Item 2, the RULES statement and the backlog.** The rate-limit RULES' *Open connections: the limit that remains*
states it plainly: no global bound; open connections are bounded by the process's descriptors and memory, by the
request timeout for a stalled request (Node's `408`), by RL-13 for a client without a valid token, and by a verified
principal's own limits (RL-10, RL-1, Node's keep-alive timeout). Option 1 and D4 are in §8.

**Two more items, from a second review of `9cd2a74`, in this round:**
- **Item 3** (`ab68785`): after the transport's close, `limited()` returned `true`, so a late rate-limited refusal would have
  written its own row to a store that is closing, against the method's own comment. It now returns `false`, as the
  unauthenticated path already wrote nothing then; RL-11 says that after the close the seam counts and writes nothing.
  Red-proof in `bursts.test.ts`; row `refusal-closed-after-flush`, whose stub removes both close guards (rows 649 →
  650). The RL-12 test now ends its windows with a refusal after them, as a running node does, not with the close.
- **Item 4** (`5edcd9b`): RL-11 says that a `transport-error` with no principal (an unexpected error before
  authentication, or the request handler's `unhandled` throw) is only counted: an operator sees it as `transport-error`
  in the window's `unauthenticated-burst` row, up to 60 s after it, with the error's name dropped, and nothing else
  reports it at once; with a principal it is still its own row at once.

**Main merged** into the branch with a merge commit before the push (the PR was behind it): `554c671` (#135, docs
only), merged as `771af37`; the suite, the subset and the tour green on the merge before the push.

**CI** at `771af37` (#136): the `ci` workflow on the push and on the pull request, 31 of 31 jobs each, every one green
(`test` on ubuntu and on windows among them); the 22 shards judged **650 of 650 rows, every one red by assertion,
0 SKIP**; `provenance` green.
