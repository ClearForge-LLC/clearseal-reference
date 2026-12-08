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
- **§1.4** (`64a3920`): `limits.maxConnections` is Node's `server.maxConnections` on the main listener: 4 per in-flight
  slot when not given (128), at least twice `maxInFlight` or start is refused. A connection over it is closed
  unanswered and counted as `max-connections`. SPEC-MAP states the bound, the measurements and its trade.

**The flood** (WO §1.1 item 5, `test/transport/refusal-burst.test.ts`, through a real JSON-lines store): 300 requests
without a token, 300 to an unknown path and 1,000 calls from one principal over a budget of 300 write **three rows**
(`rate-limited`, `rate-limited-burst` count 699, `unauthenticated-burst` count 600), and `audit verify` exits 0.

**The growth rate** (item 6, rate-limit RULES): the main listener writes at most one row and 2,774 bytes a minute
under an unauthenticated flood, whatever its rate. Measured on the real clock: 5,112,360 requests in 130 s wrote three
rows and 835 bytes. The approval listener adds at most one row a minute (APR-22). Window proposals, when a policy is
loaded, add at most three rows per listed principal per proposal lifetime; their bytes depend on the policy, so that
term is stated as a formula, not a constant.

## 2. Decisions and flags

- **D1 · which refusals are counted · `transport/bursts.ts` `audit` · design · decision-needed: no.** Every
  request-path row with no principal is counted, which is wider than the WO's parenthesis: also `auth-unavailable`
  (the key set unreachable), `verifier-timeout`, `verifier-contract` and a `transport-error` before authentication.
  Otherwise the flood bound would hold only while the issuer and the verifier are healthy. The cost: an issuer outage
  or a broken verifier shows in the window's tally (`jwks-unavailable:N`) within 60 s, not as a row per request.
- **D2 · a principal's window stays open after its burst row is written early · RL-11 · design · decision-needed:
  no.** "Before the next row for it" writes the counted refusals first and keeps the window, so a principal alternating
  served and refused calls writes one burst row per served row that writes a row, never a `rate-limited` row each.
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
- **D6 · "stated and validated in the snapshot" · §1.4 · reading · decision-needed: yes.** Transport limits are not
  operator settings (`node/settings.ts` reads none; the node runs on `DEFAULT_LIMITS`). The bound is derived and
  validated where every other limit is, `resolveConfig`, at start, and stated in the node's frozen config
  (`RunningTransport.config.limits.maxConnections`). If the architect meant an operator variable in the settings
  snapshot, that is a small follow-up.
- **D7 · the connection bound's trade · SPEC-MAP *Open connections* · residual · decision-needed: yes.** Before, open
  connections were limited only by the process's descriptor limit (524,288 on the build host). Now a client that
  opens 128 connections and reopens each as Node closes it (`408` at the 30 s request timeout) refuses every other
  connection while it does. Recommendation: accept, with a cap per address as a backlog item.
- **D8 · the walkthrough waits for a window · `dev/as-harness` · cost · decision-needed: no.** Step 11 waits for the
  burst row, about 55 s, so the optional `dev-as-walkthrough` job takes about a minute longer.

## 3. Rows, stubs and pins

**Rows 635 → 648** (`rows.lock` and `controls.json` in the same commits):
- §1.1: `refusal-unverified-counted`, `refusal-rate-limited-counted`, `refusal-burst-before-next-row`,
  `refusal-window-ends`, `refusal-tracked-capped`, `refusal-tally-capped`;
- §1.2: `window-refused-by-approver`;
- §1.3: `window-purpose-keyed` (two hunks: the stub restores the bare SHA-256 and its import),
  `window-purpose-store-key`;
- §1.4: `transport-max-connections`, `transport-max-connections-counted`, `transport-max-connections-derived`,
  `transport-max-connections-validated`.

**Changed rows.** `auth-g4-http-refused`: its control line says what G4 now is, and its `mustFail` drops the nine
cases nothing verified stands behind. Each of those now asserts that no row of its own is written, which the stub
cannot turn red one by one. Their discriminating test is the new "G4: the counted refusals are one
unauthenticated-burst row, tallied by reason", which the stub turns red. Three `mustFail` names follow renamed tests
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
- `npm test`, `npm run test:subset`, `npm run tour`: see §7 for the run at the pushed head.
- `node scripts/leak-gate.mjs --tree` and `--history`: clean before each push.
- Two measurements were wrong first and are corrected here. A probe that never read its socket reported a silent
  connection held for ever; a paused socket never emits `close`, and read properly Node answers it `408` at the
  request timeout (SPEC-MAP). And a stub build in a scratch worktree without `node_modules` made `npx` fetch an
  unrelated registry package named `tsc`, which printed a banner and did nothing else; stub builds since use the
  repository's own compiler by path.

## 8. Found here, belonging elsewhere

- **`approval-decision-refused` for an unknown request on the delegated path** (`approval/book.ts`, `decideDelegated`)
  is by `unauthenticated` with the verified approver as a field: the shape §1.2 changed for `window-refused`. Its
  actor is the verified approver. Backlog: the same rule, its own row.
- **The window-proposal term of the growth rate scales with the policy** (rate-limit RULES): at most three rows per
  listed principal per proposal lifetime, and two of them carry the window's tools. A policy with many principals and
  long tool lists makes this the largest unauthenticated term. Backlog, if the architect wants a constant bound.
