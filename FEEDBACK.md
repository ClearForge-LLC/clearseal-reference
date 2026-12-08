# FEEDBACK: CSR-WO-2017 (every event audited by name; one principal cannot hold the node; operator files outside every root)

Branch `wo/CSR-WO-2017`, cut from `main` at `458a893` (#133 merged). Measured on Node v24.21.0 on the build host
(Linux, x86_64), 2026-12-08, and on the CI matrix (ubuntu and windows) where named. Every commit's author and
committer is the project bot's noreply address.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## 0. Every emitted event against the table (written first)

**How the list was made.** `packages/core/test/audit/emitters.ts` reads every `packages/*/src/**/*.ts` with the
TypeScript parser (a devDependency already) and collects the first argument of every call to a seam (`audit`,
`onEvent`, `#audit`, `#event`, and `append` on `this` or `store`). It was closed by two rules, each a finding:
every function whose first parameter is `event: string` must be a listed seam (or a listed non-seam, with its
reason), and every seam call must name its event by a literal, by a conditional of literals, by `<x>.row` where
the file declares `row` as a union of literals, or by passing through the `event` parameter of an enclosing seam.
The adversarial pass (§5) tightened the second rule and added a third (a seam is only called, declared, handed to
a seam-named slot, compared or `typeof`-checked); the inventory below is unchanged by it.
At `458a893` it finds **60 names at 85 call sites and no finding**. A regex over the same files found 54: it
missed `audit-resumed` (`this.append`), `tool-call`, `resource-read` and `prompt-get` (`target.row`), and
`client-disconnect` and `handler-timeout` (a conditional). Those six are the scan's calibration set.

**17 names are not in the table at `458a893`** (marked ✗). Each is written today as `unlisted`, by
`unattributed`, with its name and every field in one keyed digest. They are exactly the 17 the WO lists; the scan
found no 18th.

Kinds marked * are new in this WO (§1). "base" is the window book's `#event` wrapper: `principal` (the
principal the window is for), `window` (code), `tools` (tools*), `purpose` (hex64: the purpose's SHA-256, WIN-20),
`policy` (hex64).

| Event | Sites | In table | principal | Fields (kind) |
|---|---|---|---|---|
| `approval-approved`, `approval-declined` | book.ts:314, :317 | ✓ | caller | request, tool, approver (principal), via; since §1.5 also shown (int) |
| `approval-approver-default` | start.ts:416 | ✗ | node | approver (principal) |
| `approval-capacity-burst` | book.ts:223 | ✗ | node | refused (int) |
| `approval-decision-refused` | book.ts:299, :329, :401, :406, :409 | ✓ | caller, else unauthenticated | request, tool, kind, approver, via |
| `approval-delegation-contained` | start.ts:427 | ✗ | node | tool (tool), hash (hex64: the pinned tool_hash), domain (config: the pinned containment domain, comma-joined) |
| `approval-expired` | book.ts:164 | ✓ | caller | request, tool, phase |
| `approval-notified`, `approval-notify-failed` | service.ts:181, :184 | ✓ | caller | request, tool; reason |
| `approval-redeemed` | book.ts:261 | ✓ | caller | request, tool, approver, args |
| `approval-refused` | book.ts:215, :220, :242; service.ts:254; dispatch.ts:673, :692 | ✓ | caller | request, tool, kind |
| `approval-requested` | book.ts:228 | ✓ | caller | request, tool, args, human |
| `approval-unauthenticated-burst` | service.ts:143 | ✓, **but `reasons` is not** | unauthenticated | count, windowS, reasons (tally*) |
| `approval-window-ran` | windows.ts:330 | ✗ | caller | tool (tool), args (argdigest), window (code), opener (principal), purpose (hex64), policy (hex64) |
| `audit-resumed` | store.ts:200 | ✓ | node | fromSeq, unanchored |
| `audit-unanchored` | start.ts:312 | ✓ | node | mode |
| `auth-audience-differs` | server.ts:322 | ✓ | node | audience, resource |
| `auth-refused` | server.ts:365, :458 | ✓ | unauthenticated | reason |
| `auth-unavailable` | server.ts:362 | ✓ | unauthenticated | reason, retryAfterS |
| `client-disconnect`, `handler-timeout` | dispatch.ts:645 | ✓ | caller | subject, limitMs |
| `containment-refused` | dispatch.ts:533 | ✓ | caller | subject, kind, sink or sinkDigest/sinkLength/variables, fileType |
| `handler-error`, `legacy-input-required`, `request-state-unsealable` | dispatch.ts:650, :752, :771 | ✓ | caller | subject |
| `http-refused` | server.ts:375, :556 | ✓ | caller, else unauthenticated | status, reason |
| `manifest-loaded`, `manifest-refused` | start.ts:321, :318 | ✓ | node | path, sha256; reason |
| `pin-non-strict`, `pin-refused` | server.ts:306, :300 | ✓ | node | as the table |
| `principal-state-full` | server.ts:475, :529 | ✓ | caller | control, cap |
| `provenance-accepted` | verify.ts:282 | ✗ | node | sender (code), kid (code), effect (code) |
| `provenance-refused` | verify.ts:209 | ✗ | node | gate (code), check (code), sender (code), kid (code) |
| `rate-limited` | server.ts:469 | ✓ | caller | retryAfterS; since §1.2 also control (code: `in-flight`) |
| `resource-read`, `prompt-get`, `tool-call` | dispatch.ts:595 (`target.row`) | ✓ | caller | subject, outcome, args |
| `result-over-cap` | dispatch.ts:116 | ✓ | caller | method, limit |
| `rpc-refused` | dispatch.ts:576; server.ts:550 | ✓ | caller | code, method |
| `template-ambiguous`, `template-uri-refused`, `template-variable-refused` | dispatch.ts:333, :323, :353 | ✓ | caller | as the table |
| `transport-error` | server.ts:559, :569 | ✓ | caller, else unauthenticated | reason |
| `tripwire-read-burst` | server.ts:295 | ✓ | caller | count, windowS |
| `validation-error`, `validation-timeout` | dispatch.ts:459, :372, :456 | ✓ | caller | tool, template, limitMs |
| `validation-worker-not-ready` | schema-pool.ts:143 | ✓ | node | limitMs |
| `verifier-contract` | server.ts:354 | ✓, **but its reason is not a code** | unauthenticated | reason |
| `verifier-timeout` | server.ts:348 | ✓ | unauthenticated | limitMs |
| `window-closed` | windows.ts:164 | ✗ | caller (the window's principal) | base, reason (code), opener (principal) |
| `window-decision-refused` | windows.ts:264, :268, :277 | ✗ | caller (the window's principal) | base, kind (code), approver (principal) |
| `window-declined` | windows.ts:292 | ✗ | caller (the window's principal) | base, approver (principal) |
| `window-expired` | windows.ts:146 | ✗ | caller (the window's principal) | base, phase (code) |
| `window-notified`, `window-notify-failed` | service.ts:215, :218 | ✗ | caller (the window's principal) | window (code), policy (hex64); reason (code) |
| `window-opened` | windows.ts:303 | ✗ | caller (the window's principal) | base, opener (principal), proposer (peer*), seconds (int), idleSeconds (int) |
| `window-policy-loaded` | start.ts:363 | ✗ | node | path (config), sha256 (hex64) |
| `window-policy-refused` | start.ts:344, :360, :376 | ✗ | node | path (config), sha256 (hex64), expected (hex64), reason (code) |
| `window-refused` | service.ts:235 | ✗ | unauthenticated at `458a893`; since §5 the window's principal | kind (code), window (code), policy (hex64); since §5 also approver (principal) |
| `window-requested` | windows.ts:217 | ✗ | caller (the window's principal) | base, seconds (int), proposer (peer*) |

"subject" is dispatch's `target.subject`: method, and one of tool, resource, template (with uri as an argdigest)
or prompt, all already in the table (`PRIMITIVE_FIELDS`).

**Two listed events whose fields are not written as listed (in scope by §1.1's "written by name with its
fields"; fixed here, and flagged):**
- `approval-unauthenticated-burst` carries `reasons` (`malformed:3,too-many:1`, the proposal refusals' own names
  and counts), which the table does not list, so it goes into the `unlisted` digest. Fixed by a new kind, `tally`.
- `verifier-contract`'s reason is `ok without a principal`, which has spaces, so it is not a `code` and is
  written as a keyed digest under its name. Fixed by spelling it `ok-without-principal`.

**One value taken from the wrong place.** `window-notified` and `window-notify-failed` took `principal` from the
escaped view (`visible()` of the name), not from the proposal. For a policy's names the two are equal today, but
the row should carry the name the window binds; fixed to read `proposal.principal`.

**Not a store event:** `audit-store-failed` (start.ts:300) is written to stderr only, when the store itself could
not write a row. It never reaches the store, so it is not in the table. The scan lists `stderr` as a non-seam with
that reason.

**Spreads the scan cannot read through** (each resolved by hand, and pinned in the test so a new one is a finding):
`target.subject` (dispatch), `who` (provenance: sender, kid), `fields` (service: principal, window, policy), `r`
(store: fromSeq, unanchored), and `sinkRedacted(…)` (dispatch: sinkDigest, sinkLength, variables).

**No value the rules keep out of a row becomes a field.** Every field above is a node constant, an operator's
pinned value, a principal's id, a keyed digest, or a SHA-256 the rules name: WIN-20 puts the purpose's SHA-256 on
the row, never its text. The proposer is the socket's address and port (WIN-17), never a request header. So the
§4 flag-and-stop's first bullet does not fire.

## 1. What was built (one commit per item)

- **§1.1, every core event by name (`fa05e1e`).** All 60 emitted names are in the table (17 added) with their
  principal rule and fields' kinds; three kinds are new (`tools`, `peer`, `tally`). AU-26 states that the table is
  the contract for every core event. `emitters.test.ts` reads every seam call with the TypeScript parser and fails
  on a missing name, a computed name, a seam under a new name, or a literal field the table does not list.
  `end-to-end.test.ts` writes a window's whole life (proposed, a refused proposal's burst row, notified, opened,
  used for an elevated call, closed), a delegated listing at start, a provenance accept and refuse, and since the
  adversarial pass every table event with a value of each field's kind, through a real JSON-lines store, then
  runs `audit verify` (exit 0). The window run's rows, as written: `0 manifest-loaded by node {path,sha256}` ·
  `1 window-policy-loaded by node {path,sha256}` · `2 approval-approver-default by node {approver}` ·
  `3 window-requested by user-42 {policy,proposer,purpose,seconds,tools,window}` ·
  `4 window-notified by user-42 {policy,window}` ·
  `5 window-opened by user-42 {idleSeconds,opener,policy,proposer,purpose,seconds,tools,window}` ·
  `6 approval-window-ran by user-42 {args,opener,policy,purpose,tool,window}` ·
  `7 tool-call by user-42 {args,outcome,tool}` · `8 window-closed by user-42 {opener,policy,purpose,reason,tools,window}` ·
  `9 approval-unauthenticated-burst by unauthenticated {count,reasons,windowS}`.
- **§1.2, one principal cannot hold every slot (`3514b43`).** RL-10: `RATE_LIMIT_MAX_IN_FLIGHT_PER_PRINCIPAL`,
  default 4, 1 to 16, checked when the slot is taken (after the node-wide cap) and released with it; over it 429,
  `Retry-After: 1` and one `rate-limited` row with `control: in-flight`. Red-proof: 32 stalled bodies from alice,
  4 held, 28 answered 429, bob served.
- **§1.3, operator files outside every root (`f06c151`).** CNT-12: the manifest, the window policy, the audit log
  and anchor, both key files and the JWKS CA file are refused at start inside any served `fs:` root, resolved
  through links, naming the setting, the file and the root. Red-proofs: each of the seven files; a root that is a
  link; on the teaching edition, the audit digest key in the notes root.
- **§1.4, `audit verify` tells unanchored apart (`f5c5b4c`).** AU-27: exit 4 when nothing is wrong but rows no
  checkpoint covers (none at all, or past the last), and, since the adversarial pass, an empty log with an empty
  anchor. Precedence 1, then 3, then 4. AU-12 is unchanged.
- **§1.5, the confirm-URL decides only after show (`567de51`).** APR-38: `not-shown`, 409, after the code check, so
  wrong codes still count and burn; it spends nothing and is not a wrong code; the decision's row records `shown`.
- **§1.6, the approval listener refuses cross-origin requests (`276930c`).** APR-39: a foreign `Origin` 403, a
  non-JSON `POST` 415, before any route. The JSON check moved to `transport/headers.ts`, shared by both listeners.
- **I1 (`6800fe2`).** `NAMED` is read with `Object.hasOwn`; `constructor`, `__proto__`, `toString` and
  `hasOwnProperty` answer 404 `-32601`.
- **I2 (`b419be2`, `465131c`, `22c6eea`).** The deletion job's baseline decides on no wall-clock verdict: a speed
  budget is tagged by name, every other elapsed-time assertion (31 sites) goes through `withinBound`, whose failure
  is marked, and a test's own time limit counts the same; a row whose named test missed one is reported `SKIP` for
  that run. The `test` jobs decide on all of them, unchanged (§2, D11).
- **Adversarial fixes (`bd034e3`) and the reduction pass (`153b7bd`)**: §5 and §6.

## 2. Decisions and flags

- **D1 (decision-needed): whose row a window row is.** Every window row's principal column is the principal the
  window is for, as the seam passes it, matching the approval rows (the requester is the column, the approver a
  field). On `window-requested`, `window-notified`, a proposal's `window-expired` and `window-decision-refused`,
  that name was chosen by an unauthenticated proposer (WIN-11), so a reader grouping by principal sees `user-42`
  on rows `user-42` did not cause. "Whose row" in AU-RULES says so. The alternative is a distinct rule (the
  column `unauthenticated` until a person decides, the subject as a field). Built as the seam passes it; the
  gate's call.
- **D2: provenance rows are by `node`.** A refused message's `sender` is unverified, so it never enters the
  principal column; `sender` and `kid` are fields (PV-8). Before this change both were inside the `unlisted`
  digest; now they are bare, as PV-8 lists them. They are the message's claims, checked only against `ID_RE`.
- **D3: the per-principal default and the body-read deadline.** Measured with the cap off over the whole suite and
  the tour (8,557 authenticated requests): an honest client (the SDK client, the tour, `p1-exit`, `notes`) never
  has more than 1 in flight; the highest anywhere is 4, a containment concurrency test. So 4 refuses nothing the
  suite does, and §4's second flag-and-stop does not fire. A body-read deadline was measured, not built: a stalled
  body holds its slot for the request timeout plus up to one sweep (2,000 ms at a 1,000 ms timeout; about 31 s at
  the default 30 s). RL-10 bounds one principal whatever the time; a deadline would only shorten how long a
  coalition of eight principals holds the node. Recommended as backlog, not needed for §1.2.
  **Decision-needed on the default:** the measurement covers this repository's own clients, which send one request
  at a time. It says nothing about a host that issues a model turn's tool calls in parallel; such a host with more
  than four calls in flight would meet `429` with `Retry-After: 1` for the fifth. Built at 4, as the WO suggests;
  the operator sets up to 16.
- **D4: RL-10's edges.** A transport built without rate-limit settings (the core's own tests, a library caller)
  takes the default unchecked against its own cap; the node always passes the snapshot's settings. When the node
  is full, a capped principal gets the node's 503 before its own 429 (no `rate-limited` row): it takes nothing
  from anyone.
- **D5: CNT-12 runs after the store opens.** A tool's roots are known only after admission, so a log or anchor
  named inside a root is created there before the refusal (stated in CNT-12). Also stated: a hard link to an
  operator file inside a root is not caught (the cage's own hard-link limit), and the node's own code (the core's
  install, the edition's package) is not on the list.
- **D6: `verifyAudit().ok` changed meaning.** It is exported, and it is now false for a log with rows past its last
  checkpoint, which every live log has between checkpoints. A consumer that read `ok` as "untampered" should read
  `findings`. The canary in `p1-exit` now accepts exit 4 with no finding for a node still serving.
- **D7: two listed events whose fields were not written as listed** (§0): `approval-unauthenticated-burst.reasons`
  (new kind `tally`) and `verifier-contract`'s reason (`ok-without-principal`). In scope by §1.1's "written by name
  with its fields"; flagged because both change a row's shape.
- **D8 (info): `purpose` is an unkeyed SHA-256** (WIN-20). A short, guessable purpose can be recovered from it by
  dictionary, unlike the keyed digests. A keyed digest would need WIN-20 changed; not done.
- **D9: the emitter scan reads syntax, not types.** It refuses the handing-out shapes it knows (an alias, `.call`,
  `.apply`, `.bind`, a renamed destructure, laundering through a non-seam, a reassigned `event`), with a planted
  fixture each. A seam handed out through a shape it does not know is its limit. The TypeScript checker could
  close more, at the cost of a program build in the test; not done.
- **D10: approvers posting without `Content-Type: application/json` now get 415.** No documented approver path
  does that (README, RULES), but a person's `curl -d` sends a form type. The listener's two `GET` hints now name
  the content type; the notifier's line, which sends the person to the link, is unchanged.
- **D11: I2, a named tag, not a budget for the job.** Chosen because a budget for one job is a second number for
  the same test, which drifts. A test whose verdict is a speed budget carries `[wall-clock]`: the two 200 ms
  worst-case views and the verifier's 50 ms key-set check. The runner's baseline runs it and ignores its outcome
  (and a suite's failure that is only its subtests'); the manifest refuses a row whose `mustFail` names one. **The
  rows lose nothing:** no row named any of them, and the refusal keeps it so. Four are tagged since the adversarial
  pass: the three above and this WO's own stalled-body measurement (§1.2). **Rows** (`465131c`): the runner's rule
  is now a named test-code control, as the leak gate's is, so a stub may edit `scripts/control-deletion.mjs`, and
  `packages/core/test/tooling/deletion-baseline.test.ts` asks the copy's runner in a child process:
  `deletion-baseline-ignores-wall-clock` and `deletion-manifest-refuses-wall-clock`, both red. **Decision-needed,
  two consequences:** (a) the runner joins `TEST_CODE_CONTROLS` beside the leak gate, which the owner ruled for that
  gate (2026-11-30), not for this; (b) the "Control-deletion job" §8 title now has rows, so its ratified exemption in
  `test/deletion/exempt.json` went stale and was removed, as the coverage detector requires. The job's other
  proofs (`--self-test`, `scripts/control-deletion.test.mjs`) are unchanged.
  **Then the deadlines (`22c6eea`).** A deadline that is part of a control's proof (a refusal that never waits, a
  key-set fetch cut off at 3 s, `/health` answering while a validation stalls) is asserted through the tests'
  `withinBound` (`packages/core/test/fixtures/wall-clock.ts`): 31 sites in 21 files, bounds unchanged. Its failure is
  an `AssertionError` from test code whose message starts with the mark. The runner's baseline does not decide on a
  marked failure, nor on a test's own time limit (`testTimeoutFailure`); a row whose named test missed one on the
  unpatched tree is reported `SKIP` with the reason and not judged in that run (`undecidedRows`), never counted red
  or a miss. Under a stub a missed bound is still red by assertion, so a row whose stub makes a refusal hang still
  goes red. A closure test in `deletion-baseline.test.ts` fails on an elapsed-time assertion that bypasses the
  helper (a heuristic over each assertion's condition); on its first run it found four sites the conversion had
  missed. Rows `deletion-baseline-ignores-wall-clock-bound` and `deletion-undecided-rows-skipped`. **What a SKIP
  costs:** a flaky deadline no longer fails the job, and the row it names goes unjudged in that run only; the SKIP
  line says so in the shard's log. The job's own process limit (240 s per row) stays: it guards the job against a
  hang, and is not a test's verdict.

## 3. Rows, stubs and pins

- **Rows: 610 → 633**, each red by assertion, run locally by `--row` after the commit that made it:
  `audit-table-covers-emitters`, `audit-window-events-named`, `audit-window-kinds`, `audit-delegation-event-named`,
  `audit-provenance-events-named`, `rate-limit-in-flight-per-principal`, `rate-limit-in-flight-setting`,
  `rate-limit-in-flight-half-cap`, `rate-limit-in-flight-waits`, `operator-files-outside-roots`,
  `operator-files-resolved-through-links`, `audit-verify-unanchored`, `approval-decide-after-show`,
  `approval-decision-records-show`, `approval-show-counted-when-built`, `approval-listener-origin`,
  `approval-listener-content-type`, `approval-listener-cross-origin`, `dispatch-named-own-members`,
  `deletion-baseline-ignores-wall-clock`, `deletion-manifest-refuses-wall-clock`,
  `deletion-baseline-ignores-wall-clock-bound`, `deletion-undecided-rows-skipped`.
- **Existing stubs regenerated with the same edits** (their context moved): `audit-canary`,
  `window-notification-escaped-once`, `audit-variable-name-kind`, `auth-g5-audience-differs`, `concurrency-cap`,
  `rate-limit-before-body`, `transport-wait-cap-below-inflight`, `node-backend-from-snapshot`,
  `startnode-committed-file`, `approval-link-burn-row`, `approval-unauthenticated-aggregated`,
  `approval-listener-not-main-port`, `mirrored-method-name`, `window-delegated-refused-audited`; each rerun RED.
  And one found by CI's full run, `window-requests-verified-only`: it deletes the verified-approver check, after
  which `window-refused`'s new `approver` (the verified id) did not typecheck, so its copy did not build. The stub
  now also reads the id only from a verified verdict: the same control deleted, and the copy builds. After it,
  every stub on a file this WO changed (258) was applied and built in a scratch worktree: all build.
- **Two of this WO's first rows missed on their first run, for the test's own fault**, and were fixed before CI:
  `rate-limit-in-flight-per-principal` (the test waited by `Error`, not assertion) and
  `rate-limit-in-flight-half-cap` (a transport started under the stub was never closed). Both now red.
- **Pins:** no pinned file changed (`pins/` untouched). Plain ASCII in the approver's view is unchanged
  (`visible.ts` untouched). No runtime dependency added.

## 4. Gates

Local, at the commit that adds this line: `npm run lint`, `typecheck`, `build`, `npm test`, `scripts/control-deletion.test.mjs`
(CI's control-deletion self-test job runs it), `test:subset`, `npm run tour` (13 of 13), the leak gate (self-test, tree,
history), the control-deletion self-test, and every row in §3 (the 19 new and the 14 regenerated) by `--row`, in
one run. Counts in §7 with CI's.

## 5. Adversarial pass (two fresh subagents that wrote none of it; read-only; loopback only)

Two lenses: the audit control and `audit verify`; the listeners, transport and start. No High or Medium, and no
breach of §2's invariants (no argument value, link, code or purpose text reaches a row). Fixed here:
- `window-refused` wrote a verified delegated approver as `unauthenticated` with no identity: it now names the
  `approver`, under the window's principal.
- A show counted before its view was built: a view that throws (reachable only through the book directly) left a
  decision that claimed a show. Counted after the view now; row `approval-show-counted-when-built`.
- An empty log with an empty anchor verified as clean: exit 4 now.
- The emitter scan missed seven call shapes, each proved with a planted snippet: closed (D9).
- End-to-end coverage lacked most new events: a table-driven test now writes every event through the store.
- The listener's hints did not name the content type (D10).
Recorded, not fixed: D1, D4, D5, D6, D8, and §8's items.

## 6. Reduction pass (a fresh subagent; diff-sized; four questions over the diff)

Reduction pass (diff): −7 net · 4 duplicates removed · 0 dead paths removed · 4 protected kept · 2 findings below.
Applied: three restated comments, one restated parenthetical in RL-10's table, and the approval listener's public
URL parsed once. Not applied (no net reduction): one shared `tokenOf` for five test files, and `windowRefused`
reading the policy digest itself. Checked and kept: the operator-file list (no other list holds the same
files), `realFile` beside the cage's `resolveReal` (they differ on a dangling leaf; not proven safe to merge).

## 7. CI

**Latest, PR #134 at `4ddd21c`** (the deadlines marked): **31 of 31 jobs green** (run 48037225756, push run
48037213249), `test` on ubuntu-latest and windows-latest among them, and the 22 shards: **633 of 633 rows red by
assertion, 0 MISS, 0 SKIP** (no named test missed a wall-clock bound on the unpatched tree in this run).

At `fd14b4b` (the I2 rows): 31 of 31 jobs green, 631 of 631 rows red, 0 MISS.

Before it, PR #134 at `13dcf01`: **31 of 31 jobs green** (run 48029963526, and the push run 48029952377), among them `test`
on **ubuntu-latest and windows-latest**, `leak-gate`, `audit`, `control-deletion-self-test`, and the 22
control-deletion shards: **629 of 629 rows red by assertion, 0 MISS**.

The first CI run, at `d443dc7`, failed three jobs, each fixed in its own commit:
- `test (windows-latest)` and shard 11: "cages never leak across concurrent calls" sent twenty concurrent calls as
  one principal; on a loaded runner more than four were in flight and the fifth met RL-10's 429 (locally its peak
  had been 4). The twenty calls now come from five principals, four each (`1518cdf`). It is the measurement D3
  rests on, met in CI: four concurrent calls from one test principal were the local peak, and more is reachable.
- `test (windows-latest)`: the operator-files test matched the refused manifest by its POSIX path; the node names
  it resolved (`D:\tmp\…`). The refusal itself held on Windows; the test now matches the file by its name
  (`13dcf01`).
- Shard 22: the stub above (`13dcf01`).

## 8. Found here, belonging elsewhere

- `transport/dispatch.ts`'s `INPUT_CAPABILITY[String(request.method)]` has I1's shape without `Object.hasOwn`. Its
  key is a handler's own `inputRequests[].method`, not the caller's, so it gives a wrong error code for an edition
  bug, not a bypass. Not changed (outside I1's named table); a one-line follow-up.
- The main listener has no `maxConnections`: refused stalled sockets stay open until the request timeout, so a
  principal's open sockets are bounded only by its token bucket. Older than this WO.
- `CHANGELOG.md`: this WO adds no entry; the last merged WOs left theirs to the architect.

## 9. CSR-WO-2017a (the architect's review of `3bf693f` and its rulings)

The architect ruled D1 to D11 under the gate's standing delegation (the gate may reverse any before merge):
D1 changed in this PR; D2, D4 to D7, D9, D10 and D11 accepted; D3 accepted with its cost stated; D6 recorded in
`CHANGELOG.md`; D8 and the body-read deadline to the backlog. No new adversarial round. Three items, one commit
each:

1. **D1, whose row (`ac8a3b0`).** A window row nobody authenticated caused is by `unauthenticated`, and the
   principal the window would bind is the field `for` (kind `principal`): `window-requested`, `window-notified`,
   `window-notify-failed`, a proposal's `window-expired` and `window-decision-refused`. Once a person decides,
   rows keep the window's principal (`window-opened`, `window-declined`, `window-closed`, `approval-window-ran`),
   and `window-refused` keeps it with the verified `approver`. One factory, `byProposer` in `ceiling/windows.ts`,
   writes the pair for both the book and the service's notification rows. Stated in AU-RULES' *Whose row* and in
   WIN-20. Red-proof, through the real store (`end-to-end.test.ts`): a proposal for `user-42`, a wrong code, its
   expiry and a replay of its link are each `by unauthenticated for user-42`; a second proposal a person opens and
   closes is `by user-42`. The node-level window run asserts the same for `window-requested` and
   `window-notified`. `notify-failed` follows `notified` (the same cause); the ruling named the other four. Row
   `window-proposer-rows-unauthenticated`. Nine stubs whose context moved were regenerated with the same edits:
   `audit-delegation-event-named`, `audit-table-covers-emitters`, `audit-window-events-named`,
   `window-burn-closes`, `window-notification-escaped-once`, `window-opens-only-by-code`,
   `window-proposal-expires`, `window-proposal-lifetime`, `window-rows-proposer`.
2. **§8's `INPUT_CAPABILITY` (`cd121c8`).** Read by own member: a handler's input request named `constructor`
   found `Object` and was answered `400 -32021`, asking the client for a capability named after a function; it
   is now an unknown kind, `500 -32603` (modern) and `200 -32601` (legacy). Red-proof in `era-status.test.ts`;
   row `dispatch-input-capability-own-members`.
3. **D3 and D6 (`aba4c97`).** RL-10 and the teaching README state the default's cost: a host that sends more
   than four calls at once as one principal gets `429` with `Retry-After: 1` for the fifth, and the operator
   raises the cap, up to 16. The README states `audit verify`'s exit codes and that `verifyAudit().ok` is now
   false for a log with rows past its last checkpoint. `CHANGELOG.md` gains this work order's entry under Added
   and both changes under Changed. The README's "defaults no honest single client reaches" now reads "defaults
   that this repository's own clients do not reach", which is what was measured.

**Rows: 633 → 635**, each red by assertion. Pins unchanged. The PR body is unchanged in substance (what changed
and its tests); no findings narrative.

**CI, PR #134 at `c7888ea`:** 31 of 31 jobs green (run 48041562809, push run 48041551051), `test` on ubuntu-latest
and windows-latest among them; the 22 control-deletion shards: **635 of 635 rows red by assertion, 0 MISS, 0 SKIP**.
Locally at the same commit: lint, typecheck, build, `npm test` (1,514 of 1,514), the runner's tests, `test:subset`,
the tour (13 of 13), the leak gate, the control-deletion self-test, and the 11 rows this round touched, each red;
every stub on a source file the round changed (99) applies and builds. Still parked for the external red team.
