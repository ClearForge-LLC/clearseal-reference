# FEEDBACK: CSR-WO-2023 (the test flakes, the interop spike's lockfile, the URL-credential row's deletion proof)

Branch `wo/CSR-WO-2023`, cut from live `main` at `ef24ab2` (#157). Measured on Node v24.21.0 and npm 11.19.0 on the
build host, 2026-12-16 (UTC), and on CI where named. Every load run on the build host ran in a capped scope (memory
capped, no swap); "4 CPUs" means pinned with `taskset -c 0-3`. Every server a measurement started bound `127.0.0.1`.
Every commit's author and committer is the project bot's noreply address.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

**No stop.** Each flake's cause is in its test, measured below; no fix touches a core limit or default; the re-lock
needs no version under the floor; nothing names a key, host or fleet.

**The temporary load job ended red on Windows** (run 49904466856), on one test that is not among the WO's three: "at a
40 ms deadline, a call straight after a timeout is validated and answered", 11 of 20 runs of the new file and 6 of 20 of
the old (F7, §0.6). The WO's three were green in every loaded run; under that load no one-writer round reached the
deadline, so item 1's evidence is the deterministic test (§0.1), not the load.

**The architect's review of PR #158 at `2b68612`:** items 1 to 4 accepted as built; the adversarial fixes B1, V5, A1
and A1b, and the reduction, accepted. F5: the spike's `results/` stay the dated record of 2026-11-28. F6 goes to the
gate as the recommendation, with no build. F4, F7, F8, F9, F10 and F11 go to the backlog as written.

**`main`'s FEEDBACK: needs none.** It was `-2022`'s, and it stays in `ef24ab2`.

## 0. Measured first

### 0.0 The Actions history

Every `ci` run the API returns (500 runs, 2026-11-28 to 2026-12-16, all branches), with every job of every attempt
(`filter=all`), and the failed jobs' logs (one log, of run 47772990371's shard 10, came back empty). 57 runs failed; most
failures are deterministic (a branch red until its fix). Five runs were re-run; every second attempt is green.

| Test | Failed | Out of | Where | Message |
|---|---|---|---|---|
| one-writer, "notes.replace: 400 rounds …" | **1** | 505 `test (windows-latest)` attempts | run 49200923124 attempt 1, 2026-12-14, a dependency-bot PR; attempt 2 green | `AssertionError: {"jsonrpc":"2.0","id":498,"error":{"code":-32602,"message":"The arguments could not be validated within the time limit"}}` at `one-writer.test.ts:256`, `actual: ''` |
| listener, "… same address and port → start refused" | **1** | 504 runs of the control-deletion baseline | run 48796716979, shard 10/22, 2026-12-11, a dependency-bot PR, not re-run | `BASELINE … fails on the unpatched tree (testCodeFailure, AssertionError: Error: listen EADDRINUSE: address already in use 127.0.0.1:37447)` |
| schema-pool, "a worker that never becomes ready …" | **1** | 504 | run 49893961334, shard 1/22, 2026-12-16, PR #157 (docs only) | `ValidationTimeout: no validation worker became ready within 600 ms` |
| schema-pool, "a schema registered later on a ready worker that then hangs …" | **1** | 504 | run 48027982289, shard 1/22, 2026-12-08, a push to `wo/CSR-WO-2017` | `the late schema's call answered "ValidationTimeout: no validation worker became ready within 600 ms"` |

The fourth row is new to this WO: the same message, in the same file, from a second test of the same shape (§0.3).
I checked the one-writer and listener lines against the saved logs myself; the counts are the search's.

How the failing jobs run their tests: the `test` job runs `npm run check` (every file through `scripts/test.mjs`); a
control-deletion shard's baseline runs all its rows' test files (14 to 35) in one `node --test`, at its default
concurrency, on a 4-vCPU runner. So a baseline file shares its runner with up to two other test files.

### 0.1 Item 1: the one-writer test on Windows

**What failed.** One call of one round (reply id 498, so round 249 or so: inference from the ids) was refused by the
core at its validation deadline (`validationTimeoutMs`, 2 s): `-32602`, "The arguments could not be validated within the
time limit". The refusal is made before the handler (`dispatch.ts`), so that call wrote nothing; the test's per-reply
assertion (`/^Replaced the text …$/`) then failed on the empty text. The note was not inspected, because the assertion
before it threw; no two writes interleaved, or a containment refusal or a torn note would have been the failure. The
test ran 5.49 s before failing, against 2.2 to 4.0 s for the whole 400 rounds in passing runs (10.96 s at the slowest,
run 47716142286): a round held about 2 s.

**The cause is in the test.** The core did what its control says: a validation not answered within the deadline is
refused, fail closed. The test asserted that every call of 400 rounds is validated within 2 s on any runner, which a
loaded runner does not owe it, and which its claim (two replaces never interleave) does not need: a refused call is not
a writer. Whether the 2 s went to the worker thread or to the main thread's timers cannot be told from the log (the
node's audit rows are kept in the test, not printed).

**Not reproduced on Linux.** 16 runs of the two concurrent tests, 8 at a time with 8 busy loops on 4 CPUs: all green,
no refusal. Windows load needs CI (§0.6).

**The options the WO named, weighed.**
- *The deadline raised for this test's node only:* not open. The node takes `DEFAULT_LIMITS` (`node/start.ts`,
  `startNode`), with no setting for it; raising it for one node would add a core option, which the scope fence rules
  out (and it would be a stop: "a fix needs a change to a core limit or default").
- *Fewer rounds on Windows:* lowers the odds, and leaves the cause: one refused call still fails the test.
- *Taken:* a round in which a call is refused with exactly that error (code and message) does not count, and is run
  again; the note must then be exactly the text of the call that did replace it (or, if both were refused, what it held
  before). 400 rounds in which both calls replaced are still required; past `MAX_TIMED_OUT` (10) lost rounds the test
  fails, naming the count. Any other answer fails the round, as before. The publish test's approval requests go through
  the same deadline, and are asked again the same way, within the same bound.

**Shown deterministically.** The node's validation-worker seam (`startNodeFromEnv`'s `validationWorkerUrl`, the core's
own test seam) starts a node whose first worker is ready and answers no validation
(`packages/core/test/fixtures/hang-on-validate-worker.ts`). Its first round's first job goes to that worker and is
refused at the deadline; the other call is validated by the second worker. On that round, the old per-reply assertion
fails with CI's message shape (`AssertionError: {"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"The arguments
could not be validated within the time limit"}}`, `actual: ''`; run from a throwaway copy of the file, deleted); the
new round reports the note as exactly the other call's text, and the five rounds after it run whole.

**The final file under load on the build host** (`036a8fc`, with the audit-row check of §5): the deadline test alone,
16 at a time with 16 busy loops on 4 CPUs, 32 runs, all green; the whole file, 8 at a time with 8 busy loops on 4 CPUs,
16 runs, all green, no round lost and no approval asked again. The core writes the `validation-timeout` row before it
throws the refusal (`RefusalBursts.audit` writes a row that names a principal at once, and the node's audit seam is
synchronous), so the row is in the test's lines before the reply arrives.

### 0.2 Item 2a: the approval listener's `EADDRINUSE`

**The cause, from the code.** `freePort()` bound port 0 on `127.0.0.1`, read the port, closed, and returned the number.
Its one caller then bound that number twice: once for a rig's approval listener, once for a transport's main listener.
Between the release and either bind, any socket on the host can take the port, a client's ephemeral port among them
(the range is shared: `32768–60999` on the build host). A taken port makes the bind throw `EADDRINUSE`, which the test
catches as its `caught` and asserts is an `ApprovalListenerError`: red.

**Reproduced.** Four loopback churn processes (64 short client connections each, kept constant, and 16 port-0 listeners
opened and closed every 10 ms; `127.0.0.1` only) beside N concurrent runs of the file:

| Run | Runs | Red | Message |
|---|---|---|---|
| old file, the one test, 10 at a time | 60 | 2 | `AssertionError: Error: listen EADDRINUSE: address already in use 127.0.0.1:<port>` at `listener.test.ts:96`, CI's |
| old file, whole, 15 at a time (a worktree at `ef24ab2`) | 150 | 1 | the same |
| new file, whole, 15 at a time (bound 5) | 150 | 0 | |
| new file, whole, 20 at a time (bound 5), attempts printed | 300 | 0 | the port was taken before the bind in 19: 15 runs needed a second port, 3 a third, 1 a fourth |

The bound went from 5 to 10 after the last row: one run needed four of five. The rows above ran at `a0882f4`. On the
final file (`036a8fc`: the held-port check, and the rig block gone), the same churn, 15 at a time: 150 runs, 0 red, every
run on its first port.

**Every helper of the same shape** (bind port 0, read, release, hand on), by `grep` for `listen(0` and for helpers named
like it across `packages`, `spikes`, `scripts` and `dev`:
- `packages/core/test/approval/listener.test.ts` `freePort`: **fixed** (§2).
- `packages/core/test/approval/lows.test.ts` (the decoy test): already safe. It keeps its listener bound and retries a
  fresh port up to 5 times when the second address is taken; it never hands on a released port.
- `dev/as-harness/walkthrough.ts` `freePort` and `packages/core/dev/oidc/harness.ts` `freePort`: **same shape, not
  changed.** Neither is a test helper: each is a development harness that hands the port to a child process to bind, so
  a fix is a relaunch of that child, in harness code outside this WO's tests. The walkthrough runs in the optional
  `dev-as-walkthrough` job, alone on its runner: 311 of 311 green in the history above. F4.
- Every other `listen(0` keeps its listener and reads the port it bound.

### 0.3 Item 2b: the schema-pool readiness test

**The cause, from the code.** The test's pool takes `readyTimeoutMs: 300`. A job finding no ready worker is refused at
twice the bound (`schema-pool.ts`, `#run`), and the silent first worker is replaced when the first bound runs out
(`#armReady`). So the replacement, a real worker, has what is left of the second 300 ms to come online and acknowledge
its schema; a late timer under load shortens that further. The core's own comment on `READY_TIMEOUT_MS` (5 s) records
"at most 453 ms on 2 cores under load": the test's bound left a real worker less than the core measured one can need.

| Load | Runs | Red | Replaced and answered after |
|---|---|---|---|
| idle, 6 at a time, 20 CPUs | 18 | 0 | 352–362 ms |
| 12 at a time, 40 busy loops, 20 CPUs | 36 | 0 | 410–536 ms |
| 8 at a time, 8 busy loops, 4 CPUs | 32 | 0 | up to 568 ms |
| 16 at a time, 16 busy loops, 4 CPUs | 64 | **64** | every run: `ValidationTimeout: no validation worker became ready within 600 ms`, CI's message |

A real worker alone, spawn to first answered validation, no readiness pressure (`readyTimeoutMs` 60 s), 4 CPUs: idle
52–54 ms (20 runs); 8 at a time with 8 busy loops, median 186 ms, at most 333 ms (64); 16 at a time with 16 busy
loops, median 341 ms, 90th percentile 613 ms, at most 647 ms (128). The bound is the test's; the core is right: the
never-ready worker is replaced and audited, and the call waits for the replacement and is answered.

**The same shape in the same file**, the fourth row of §0.0: "a schema registered later on a ready worker that then
hangs" also used 300 ms, and waited a fixed 100 ms for its first worker to acknowledge `SCHEMA`. Under the heavy load a
worker takes a median 341 ms, so the late schema can reach a worker that was never ready; by reading the pool (not run
separately), the test then still passes but proves something other than its name. Both are fixed (§2). "a pool whose
workers never become ready refuses the call as a timeout" uses 200 ms and expects the refusal: no real worker, nothing
to wait for, unchanged.

### 0.4 Item 3: `spikes/2010-interop`'s lockfile

Today (`ef24ab2`), `npm audit` over the spike's `package.json` and lockfile alone (a scratch directory, no
`node_modules`, `--registry` pinned): **one Critical**, `cross-spawn` 7.0.6 (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh,
GHSA-w3gc-668g-rf8f: the three Windows injection advisories `-2014` part B re-locked away in the root and the harness),
status 1. Nothing else at any level.

The floor on 2026-12-16 is 2026-12-02. By `npm update … --before=2026-12-02 --package-lock-only --ignore-scripts`:

| Re-lock | Entries that move | Publish dates |
|---|---|---|
| `cross-spawn` alone (**taken**) | `cross-spawn` 7.0.6 → 7.1.2 | 2026-11-29 |
| the whole tree (not taken) | the above, `@octokit/request` 10.0.16 → 10.0.19, `jose` 6.2.18 → 6.2.19 | 2026-11-29, 2026-11-30 |

Both audit clean. The narrow one is taken, as `-2014` part B did: it is the move that clears the audit, and a spike
that records what it ran with keeps the rest. The diff is one entry's `version`, `resolved` and `integrity`. (The root
holds `cross-spawn` 7.1.1 from `-2014`, when 7.1.2 was under the floor.)

**After:** `npm audit` over the re-locked lockfile, full and `--omit=dev`: 0 vulnerabilities, status 0.

**The spike's own run, before and after.** In a scratch worktree at this branch (built; the fixture server and the
teaching node bind `127.0.0.1`), `npm ci --ignore-scripts` from each lockfile in turn, then `node conformance.ts` and
`node probe.ts`, on the same tree:
- conformance: identical summaries apart from `ran`: suite 156 passed, 32 failed; required SUCCESS 112, FAILURE 2,
  WARNING 1, INFO 1, SKIPPED 5; unscored SUCCESS 44, FAILURE 30, SKIPPED 1;
- probe: the same 21 exchanges, every outcome identical apart from the PKCE `code_challenge`, random per run.

The re-lock changes nothing the spike measures. The committed `results/` (2026-11-28: 140 passed, 45 failed) differ
from both runs alike: that is the core's work since `-2010`, not the lockfile. By the architect's ruling (F5) they stay
as the dated record of 2026-11-28 and are not re-recorded.

### 0.5 Item 4: which proof the row stubs

Two proofs back *No URL credential path*:
- **the leak gate's `url-token` rule** (`-0001`): over the tree and every commit, a URL with a credential-named query
  parameter (`token`, `key`, `sig`, `secret`, `password` and their prefixed forms) is a finding. The self-test plants five
  such URLs and requires the rule to fire on each;
- **the transport's query-string refusal** (`-1003`): a token in the query or a form body is refused `400
  invalid_request` and never read. Its row is `auth-h3a-token-elsewhere`, under the `401` row, holding check `H3a`.

**The leak gate's is stubbed.** The §8 row's red-proof is "`grep` for a query-string token path finds nothing", over the
"whole tree": that is the `url-token` rule. A second stub of the transport's refusal would delete what
`auth-h3a-token-elsewhere` already deletes and turn the same tests red, and could not hold `H3a` (the detector keeps each
check to one row). The `url-token` stub deletes a control no row deleted before.

No test named the rule's own line before: under the stub, only "the leak gate's self-test passes whole" went red, as it
does for any rule. A test now names it ("the url-token rule fires on every planted query-string credential": the
self-test line `fired  url-token `, its padding included, so a longer rule name cannot match), and the row names only it.

### 0.6 N, and the loaded runs on CI

**N = 20.** A temporary job (`d561db6`, reverted in `dee1349`; run 49904466856) ran each fixed file, and its copy as it
was at `ef24ab2`, 20 times in a row on each of `ubuntu-latest` and `windows-latest`, with one busy loop per CPU beside
it. It was chosen as the most the job's two-hour cap holds on Windows. It was not chosen to separate a fix from luck
from a natural rate alone: at the history's 1 in 505, no affordable N can. What it can show is whether load reaches the
cause, and whether each new file holds where its old copy does not.

**The job failed on Windows, and passed on Ubuntu.** The Windows failure is the script's own rule (any red run of a new
file), and every red run is in one test, not one of the WO's three:

| File | Ubuntu, new / old (red of 20) | Windows, new / old (red of 20) | What the runs printed |
|---|---|---|---|
| `one-writer.test.ts` | 0 / 0 | 0 / 0 | **no round lost to the deadline in any run** (`rounds run again …: 0`, `approval requests asked again …: 0`, 40 of 40); Windows runs took 147 s on average, the slowest 204 s, against about 10 s unloaded |
| `listener.test.ts` | 0 / 0 | 0 / 0 | every same-port run on its first port (`attempt 1`, 40 of 40) |
| `schema-pool.test.ts` | 0 / 0 | **11 / 6** | the readiness and late-schema tests **green in all 80 runs**; on Windows the old copy's replacement answered at 521–586 ms of its 600 ms, the new one's at 2.23–2.31 s of 4 s. **Every red run, new and old, is "at a 40 ms deadline, a call straight after a timeout is validated and answered, 3 of 3"** (F7): `round N: the call after the timeout answered 400`, or `… strictly equal` with no message, which by elimination is its warm-up `assert.equal` (line 29 of the old copy): the job's log kept no stack frames, and no other bare strict-equal in the file failed |

So, plainly:
- **Item 1:** under this load the deadline was never reached, on either runner, by the new file or the old. The loaded
  runs do not tell the fix from luck. The deterministic test does (§0.1): the old assertion fails on a round with a
  refusal at the deadline, and the new loop runs it again within its bound and keeps the round's claim.
- **Item 2a:** the CI runners gave no churn: every run held its first port. The proof is the build host's churn
  measurement (§0.2) and the held-port tests.
- **Item 2b:** the readiness test, red once in the history, was green in every loaded run, and on Windows the old
  copy's margin was 14–79 ms.
- **F7 is now seen on CI under load:** the 40 ms test, unchanged by this WO, failed 11 and 6 of 20 on loaded Windows
  (new and old files alike; the difference is within noise for one test of unchanged code), and never in the history's
  505 Windows attempts or 504 baselines without a busy loop.

## 1. Finding · where · type · recommendation · decision-needed

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| F1 | The one-writer test asserted that every call of 400 rounds is validated within the core's 2 s deadline on any runner; one Windows round was refused there, fail closed, nothing written (§0.1) | `one-writer.test.ts` | test timing, fixed | Fixed in the test, bounded (§2) | No |
| F2 | The approval listener test handed on a released port (§0.2) | `listener.test.ts` | test race, fixed | Fixed in the test, bounded | No |
| F3 | Two schema-pool tests gave a real worker a 300 ms readiness bound, under what one needs under load; one also assumed readiness after a fixed 100 ms (§0.3) | `schema-pool.test.ts` | test timing, fixed | Fixed in the test | No |
| F4 | Two development harnesses hand a released port to a child process (§0.2) | `dev/as-harness/walkthrough.ts`, `packages/core/dev/oidc/harness.ts` | same shape, out of scope | Backlog: relaunch the child on a fresh port on `EADDRINUSE`, within a bound. Never seen failing | No |
| F5 | The spike's committed `results/` describe the core of 2026-11-28 | `spikes/2010-interop/results/` | stale record | **Ruled (architect, review of PR #158 at `2b68612`): left as the dated record of 2026-11-28, not re-recorded** | Ruled |
| F6 | A Critical sat in the spike's lockfile from 2026-12-14 (when `-2014` fixed it elsewhere) to now, unseen by any job | `spikes/2010-interop` | process gap | **Recommendation (the WO asks for one):** audit the spike's lockfile in the `audit` job as dev scope (a Critical fails, a High does not), since it is installed only by hand; or delete the spike's lockfile and `node_modules` once its record is final | Yes: the gate's. The architect sends it to the gate as this recommendation; nothing built |
| F7 | "at a 40 ms deadline, a call straight after a timeout is validated and answered, 3 of 3" in `schema-pool.test.ts` failed 11 of 64 on the build host at 16 at a time with 16 busy loops on 4 CPUs (`round 1: the call after the timeout answered 400`), 0 of 48 at 8 and 8; and on CI's loaded Windows runner 11 of 20 (new file) and 6 of 20 (`ef24ab2`'s), same messages (§0.6). Never in the history's runs without a busy loop. Its 40 ms deadline is itself the test's, and an echo answered within 40 ms is a timing assumption | `schema-pool.test.ts` | load sensitivity, the same class as this WO's three; not a flake the history shows | Ruled to the backlog at `2b68612`, on the evidence before the CI tally; the tally is new since. The test is in `validation-ready-slot`'s `mustFail` and is not `[wall-clock]`, so a loaded shard's baseline can fail on it. Recommendation: measure it as §0.3 did, and give the echo after a timeout a bound a loaded runner meets, or mark the assertion `[wall-clock]` | Yes: the architect's, whether the ruling stands on the new tally |
| F8 | A baseline flake outside this WO: `p1-exit.test.ts` "keyed, never bare: no audit row carries a planted value", `one unauthenticated-burst row: … "count":4`, run 48188237235 shard 15, green on re-run. Untraced | `packages/teaching/test/p1-exit.test.ts` | flake, out of scope | Backlog: measure it as this WO measured its three | No |

| F9 | The leak gate's self-test plants five `url-token` shapes (`access_token`, `accessToken`, `token`, `key`, `sig`); a rule narrowed to those passes it and misses `?password=`, `?client_secret=`, `?api_key=`, `?refresh_token=` (adversarial A2) | `scripts/leak-gate.mjs`, PLANTED | the row proves the rule's decision, not its breadth; a limit of `-0001`'s plants | Backlog: plant one URL per parameter name and prefix the rule lists | No |
| F10 | The readiness test validates only a valid value: a pool that answered `true` unvalidated on a not-ready replacement passes it, now and at `ef24ab2` alike; the sibling "… refuses the call as a timeout, never as valid" goes red (adversarial S3) | `schema-pool.test.ts` | pre-existing gap, covered by a sibling | Backlog: validate an invalid value as well, expecting its failure | No |
| F11 | The concurrent publish test: a timed-out *redeeming* call counts as "not published", uncounted and unbounded; and under `teaching-write-serialised`'s stub it passes with "both publishes ran in 0 rounds" (no floor on `both`), at `ef24ab2` alike. The row names only the four deterministic tests, so no row is wrong | `one-writer.test.ts` | pre-existing, the test goes vacuous under the stub | Backlog: a floor on `both`, and the redeem's refusal at the deadline counted against `MAX_TIMED_OUT` | No |

(The two 200 ms budgets that failed baselines on 2026-12-08, in `view.test.ts` and `shape.test.ts`, were tagged
`[wall-clock]` by `-2017` the same day; the baseline now ignores them.)

## 2. What was built

- **Item 1** (`b499c7a`, `05a1a46`): `one-writer.test.ts`: `replaceRound`, one round of two replaces; `timedOut`, the
  core's exact refusal (code and message); `deadlineRows`, which requires the core's own `validation-timeout` audit row
  for each refusal read as the deadline (adversarial B1); `replaceRounds`, the loop that counts only rounds where both
  calls replaced, runs a lost round again, and fails past `MAX_TIMED_OUT` (10). The 400-round test prints how many it
  ran again; the publish test asks an approval request again on the same refusal, with the same audit check, within
  the bound. A new test, "the round is not counted …", forces the refusal through the node's worker seam and runs
  `replaceRounds` itself: one round lost, five whole. `node.ts`'s
  `startNode` takes an optional `validationWorkerUrl`, passed to the core's `startNodeFromEnv`; new fixture
  `hang-on-validate-worker.ts`.
- **Item 2a** (`a0882f4`, `e99de12`, `271c019`): `listener.test.ts`. The same-port test first checks the refusal on a
  port nobody released: a running transport's main listener holds it, and `startApprovalListener` is asked for the same
  address and port, with no retry (adversarial A1). Then, for the wiring, it starts a transport whole
  (`startOnOnePort`: main listener on `port`, approval listener asked for the same) through `onReleasedPort`, which runs
  the attempt on a fresh released port while its outcome is `EADDRINUSE`, up to `PORT_ATTEMPTS` (10), and then returns
  that outcome for the test's assertion. `freePort` is `releasedPort`, used only through `onReleasedPort`. Three new
  tests: a held port fails the old shape with `EADDRINUSE` and the retry proves the refusal; any other outcome, or a
  throw, is one attempt; a port taken on every attempt stops at the bound, never a pass.
- **Item 2b** (`7c5b3fe`): `schema-pool.test.ts`: `READY_MS` (2 s) for the two pools whose replacement must become
  ready; the late-schema test waits for its first worker's acknowledgement (a `workerFactory` that listens to the
  worker's first message) instead of 100 ms.
- **Item 3** (`7a466c1`): the spike's lockfile, one entry.
- **Item 4** (`cbb0074`, `ac70e03`): the test above; row `leak-gate-url-token` (stub: the rule's pattern prefixed with
  `(?!)`, which matches nothing; one hunk; touches `scripts/leak-gate.mjs`); `rows.lock`; §8's status *built*, naming the
  row and the transport's run-time refusal.

The core's `validationTimeoutMs`, `READY_TIMEOUT_MS` and every other limit and default are unchanged; no source file of
any package changed.

## 3. Tests

New tests (each passes on the branch; how each goes red is in §0 and §5):
- `listener.test.ts`: "the old helper's port, taken before the bind, fails the same-port test with EADDRINUSE;
  onReleasedPort tries a fresh port and the refusal is proven"; "onReleasedPort runs an attempt once when its outcome is
  anything but EADDRINUSE, and passes on what it throws"; "a port taken on every attempt: onReleasedPort stops after its
  bound and reports EADDRINUSE, never a pass".
- `one-writer.test.ts`: "the round is not counted: the note is exactly the other call's text, and the rounds after it
  run whole" (about 2 s: the core's deadline).
- `leak-gate.test.ts`: "the url-token rule fires on every planted query-string credential".

Changed, with what they prove kept: the same-port test (now also on a held port), the two schema-pool tests, the two
concurrent one-writer tests. No test deleted, skipped or quarantined.

Deletion rows run by `--row` on the final tree, each red by assertion under its stub: `leak-gate-url-token` (new;
`rule "url-token" did NOT fire on: url-token-0.md … url-token-4.md`), the eight rows naming `listener.test.ts`
(`approval-listener-not-main-port` now red at once: `on a held port: Error: listen EADDRINUSE`), the three naming
`schema-pool.test.ts`, and `teaching-write-serialised` (4 of 4). The coverage detector passes with §8's row *built*;
with the row's `section8` pointed elsewhere it fails `(b) … "No URL credential path" is marked built and has no deletion
row` (the adversarial pass's check).

## 4. Gates (on the build host)

At `dee1349` (the final tree; FEEDBACK aside):
- `npm run check`: exit 0. Node check, typecheck, lint, build; the coverage detector 21 of 21; the packages 1,674 tests
  in 115 files; the spikes 69 and 8; `test:subset` 5.
- `node scripts/leak-gate.mjs --tree` and `--history`: clean (157 commits). A revert's default message carried a full
  commit id, which `--history` refused; the message was rewritten with the short id before any push.
- The deletion rows of §3, by `--row`: red by assertion. The full run is the CI job (§8).
- `npm audit` over `spikes/2010-interop`: 0 (§0.4). The root and `dev/as-harness` lockfiles are unchanged.

## 5. Adversarial passes

**Items 2 to 4** (a fresh subagent, Opus, at `ac70e03`; mutants in a scratch worktree, its deletion runs by `--row`):

| Attack | Result | Verdict |
|---|---|---|
| The row's stub (pre-bind same-port check deleted) | red after 10 attempts: `EADDRINUSE` | held |
| The pre-bind check throws an error coded `EADDRINUSE` | red after 10 attempts | held |
| The approval listener never binds (checks kept; and with each check deleted) | the post-bind check refuses (correct), or red; four other tests of the file go red | held |
| **A1: the pre-bind check made to hold half the time (`Math.random() < 0.5 && …`)** | **new test 6 of 6 green; `ef24ab2`'s 5 of 6 red** | **got through** |
| The helper retrying every outcome, or every thrown error | all three helper tests green | got through (A1b) |
| Schema-pool: never-ready worker not replaced; not audited; the `validation-ready-rearm` stub; the main thread blocked 1.5 s between the first worker's `online` and its acknowledgement | each red | held |
| Schema-pool: queued jobs answered `true` unvalidated on a not-ready replacement | the readiness test passes, now and at `ef24ab2` alike; the sibling "… refuses the call as a timeout, never as valid" goes red | pre-existing gap, covered by a sibling (F10) |
| `leak-gate-url-token`: the stub, and a rule that misses one plant | red, only the `url-token` test and "passes whole" | held |
| **A2: a narrower rule (`(?:access[_-]?)?(?:token|key|sig)=`)** | the new test and the self-test green; it misses `?password=`, `?client_secret=`, `?api_key=`, `?refresh_token=` | got through: a limit of `-0001`'s five plants, not of this diff (F9) |
| The spike's lockfile | one entry; `resolved` and `integrity` are the registry's for 7.1.2; published 17 days ago; audit before 1 Critical, after none | held |

**A1, fixed** (`e99de12`). The retry read every `EADDRINUSE` as another process's, including the one the approval
listener's own bind onto the main listener's port gives when the refusal is missing. The named test now first asks
`startApprovalListener` for the address and port a running transport's main listener holds (no port released, no
retry), and only then starts a transport whole on a released port, with the bounded retry, for the wiring. The same
mutant: red in 4 of 12 runs (a refusal missing half the time), as `ef24ab2`'s was; the row's stub: red at once, `on a
held port: Error: listen EADDRINUSE`. **A1b, fixed:** a new helper test pins one attempt for any other outcome and for a
thrown error.

**Item 1** (a second fresh subagent, Opus, at `d561db6`, with a scratch tree whose core it rebuilt):

| Attack | Result | Verdict |
|---|---|---|
| A real interleaving (`teaching-write-serialised`'s stub) | new test red 5 of 5 (`-32603`, "The tool reached outside its containment domain"), as `ef24ab2`'s; a refusal at the deadline is made before the handler, so a lost round runs one handler | held |
| A core that times out every Nth job (N = 2 to 101) | red past the bound for N ≤ 67; a core timing out about 1% of calls passes, with the count printed | held: the bound is real and cumulative |
| One character changed in the deadline's message | red at the reply assertion | held: `timedOut` is exact |
| The deadline test, with `timedOut` always false, or `both` loosened | red | held |
| **B1: the containment refusal relabelled with the deadline's code and words, plus the lock bypassed on every 100th call** | **new test 3 of 3 green ("rounds run again: 8, 8, 7"); `ef24ab2`'s 3 of 3 red** | **got through (two faults at once)** |
| V5: the 400-round loop's skip and bound removed | the deadline test still green: only `replaceRound`'s return was pinned | got through |
| `node.ts`'s new parameter | only the deadline test passes it | held |

**B1, fixed** (`05a1a46`): each refusal read as the deadline must be matched by a `validation-timeout` row in the
node's audit. Run here on a scratch tree with the core rebuilt, the canonical stub plus the relabelled refusal: red at
round 0, `each refusal at the deadline is the core's validation-timeout row` (`0 !== 1`). **V5, fixed** (`05a1a46`): the
deadline test runs `replaceRounds`, the 400-round test's loop, and asserts one round lost and five whole. Not pinned
by a committed test: the bound itself (a node whose every worker hangs takes 11 × 2 s); the subagent's core mutants
showed it holds. The publish test's two pre-existing gaps are F11.

**Its null result:** six runs of the whole file at once, pinned to one CPU, 18 runs: all green, no round lost. The
deadline was not reached by load on the build host.

## 6. Reduction pass (a fresh subagent proposed; the builder applied, then re-ran)

- **Applied** (`271c019`): `startOnOnePort`'s first block, a rig with the approval listener on `port` and the main
  listener on a random port, is gone. It could never reach the refusal (the two ports always differ); it predated this
  WO, inline in the test, and came into scope when the WO moved it into the helper. `listener.test.ts` 13 of 13 green; its
  eight rows red.
- **Not applied:** one shared `ApprovalService` builder for the held-port check and `startOnOnePort` (about −3 lines;
  the hosts differ; taste).
- **Kept, with reasons:** the three worker fixtures (only `hang-on-validate-worker.ts` reaches the deadline: it
  acknowledges every schema); `replaceRounds` and the approval retry (a round re-run against one call re-asked; they
  share `MAX_TIMED_OUT` and `deadlineRows`); `READY_MS` (one constant for four literals). Nothing in the diff is labelled
  `belt-and-suspenders:`.

Reduction pass (diff): −11 lines net (`271c019`: 10 added, 21 removed) · 0 duplicates removed · 1 dead path removed · 0 protected kept · 1 finding not
applied (above)

## 7. Deliberately not built

- No change to the `audit` job: the spike stays outside it (F6 is the recommendation).
- No version moves in the root or `dev/as-harness` lockfiles.
- The two development harnesses (F4), and the flakes outside the three named tests (F7, F8).
- The spike's `results/` are not re-recorded: they stay the dated record of 2026-11-28 (F5, ruled).

## 8. CI on the branch

- **`d561db6`** (the items, with the temporary load job), run 49904466856: every job green (both `test` legs, the 22
  control-deletion shards and the aggregate, `audit`, `leak-gate`, `sbom`, `dev-as-walkthrough`, `release-recipe`) but
  `wo2023-load (windows-latest)`, red on F7 as §0.6 says. `wo2023-load (ubuntu-latest)` green.
- **`2b68612`** (the final code; the load job reverted), the head the architect reviewed: `ci` on push 49908465354
  **success**; `ci` on the pull request 49908473023 **success**; `provenance` 49908472657 **success**.
- `036a8fc` and the commit after it change only FEEDBACK; their runs are reported to the architect with the parking.
