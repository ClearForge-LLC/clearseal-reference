# FEEDBACK: CSR-WO-3004 (edition lockdown)

Branch `wo/CSR-WO-3004`, cut from live `main` at `26f9bfe` (the outside review's frozen `main`, tagged `v0.3.0-rc.1`).
Measured on Node v24.21.0 on the build host, 2026-12-20 (UTC), and on CI's runners where named. Every suite and deletion
run on the build host ran in a capped scope (memory capped, no swap). Every commit's author and committer is the
project bot's noreply address. The outside review's findings are named here by their class and their fix only; the
tests carry the reproductions.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

**R1 (the gate's ruling on the two stops).** Item 8 is built in `CSR-WO-3000`, because `Delegate=yes` on the release
unit is no new privilege (F1, §0.3). In this WO it stays a
stated limit (F46, SYS-7). F6 to F10, with their Lows, are fixed in R1 (§9):
- memory a built-in reuses between calls (NODE-4);
- timers an edition did not create (NODE-5);
- a value a handler returns or was handed, read again after the handler (SYS-17);
- a built-in module's export with its process-wide options, and the audit seam's writer (NODE-6).

Each fix has a red-proof written as edition code the supply boundary admits. Each proof fails on the tree before R1
and passes after it, and each fix has deletion rows. The stated limits R1 left are F12 to F14.

**Stop (R1's adversarial pass, §9).** A fresh adversarial pass on R1's head found routes in code R1 did not change. Each
was reproduced by the builder, and the first two also on the base `26f9bfe`, where the supply boundary admits them too:
- **F15, Critical:** a kind of edition file whose run-time rules the supply boundary does not model reaches `process`
  after the lockdown, and from it every built-in module.
- **F16, High:** a process-wide global reports other calls' request data, credentials included, to edition code.
- **F17, Medium:** a value the core hands a handler leads to the core's own state for the call, so the handler can
  change how its own call ends and is recorded.
- **F11, Medium (restated):** the input responses a handler was handed are read again after it, and can keep its own
  refusal row from being written.
- **F18, Medium:** one edition's failure or busy work stops the process, or holds other calls past their limits, and
  their rows do not say so.

Fixing these is beyond R1's ruled scope (the supply boundary, the lockdown's coverage of globals, the handler's
context, and the process model), and the merge rule allows no High or Medium open. So R1 stops here with the question
for the gate (§1): fix them in an R2 of this work order, or place them in their own. One regression the pass found in
R1's own code (the cap checked after the parse) is fixed in R1 (§9).

Every other item is built. The other stop conditions did not fire:
- every dependency of the core and of the reference editions runs under the frozen built-ins, unchanged (§0.2);
- code from strings is refused on every start path, on Linux and Windows (§0.1);
- no edition-shaped probe alters a shared prototype (§5);
- item 6 changes no tool's observable behaviour (§2, item 6).

## 0. Measured first

### 0.1 Code from strings

- `--disallow-code-generation-from-strings` takes effect only from the command line or `NODE_OPTIONS`; a running process
  cannot set it for itself. So it rides on the entry's `#!` line (`#!/usr/bin/env -S node …`, which npm's command shim
  reads), the release unit's `ExecStart`, the documented start line, and every test start; and `startNode` checks it by
  trying, before the first edition import, and refuses to start otherwise (NODE-2).
- With the flag, `eval`, `Function`, the function constructors of async and generator functions, and a string passed to
  `setTimeout`, `setInterval` or `setImmediate` each throw; none reaches a module.

### 0.2 The freeze

- Node's own `--frozen-intrinsics` (experimental) freezes the language's intrinsics only: `EventEmitter.prototype`,
  `Timeout`'s prototype and the global bindings stay writable under it. So the core walks and freezes itself, from
  captures read at load (`node/lockdown.ts`, about 15 ms).
- **The override mistake.** A frozen prototype's data member cannot be shadowed by assignment on an instance. Node's own
  code assigns through prototypes (`this._events = …` in emitters, `stream.constructor = …` in web streams, measured),
  so every prototype the walk reaches gets accessors that answer the same value and, for any other receiver, define
  the name on it (437 prototypes beyond the listed ones, counted). One exception, measured: an error prototype's
  `constructor` stays a data property, because Node's error serializer names an error's class by that descriptor, and
  a locked test process's failed assertion would otherwise reach the runner as a plain error. The core's own cases are
  fixed; no dependency case was found (no stop).
- **What the walk had to cover beyond the WO's three groups,** each a route an edition-shaped probe reached first:
  the module objects of `node:path` and `node:url`, which an edition may import and the core's own path code calls
  members of; the global `console`, through which the core writes its audit seam and whose setters redirect it; the
  clock (`performance`) the rate limiter reads; and the shared WebCrypto object a getter hands out (`crypto.subtle`),
  whose methods the token library calls at each verification. All are closed (NODE-3), each with its probe and its row.
- The suite runs with every test process refusing code from strings, and every test that starts a node in its own
  process locked down from then on.

### 0.3 A process left in the child's group (item 8)

- The documented release unit is a system service (`User=clearseal`, `NoNewPrivileges=yes`, no `Delegate=`). Its cgroup
  is root's, so the node cannot make a cgroup per call without a delegation the unit would have to grant.
- On the build host a builder may not write under `/sys/fs/cgroup` at all, so the delegated mechanism (a leaf per call,
  the child moving itself in before it execs, `cgroup.kill` at the limit) could not be measured here.
- A helper process holding the group is the scope fence's case. Item 3 found no edition route to `async_hooks` or a
  spawn-time accessor left open. The adversarial pass found an edition can read the async context slot on a timer of
  its own. It judged that this gives only SYS-15's stated case, and did not test that separately. It may bear on the
  fence, and the gate should weigh it in F1.
- **Ruled (R1):** item 8 is built in `CSR-WO-3000`, because `Delegate=yes` on the release unit is no new privilege.
  Nothing for it is built here.

## 1. Finding · where · type · recommendation · decision-needed

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| F1 | **Item 8.** A cgroup per call needs the release unit to delegate one (`Delegate=yes`); a helper process is outside the scope fence. Nothing built; F46 stays a stated limit (SYS-7) | `containment/systemd.ts`, the release unit | flag and stop | Built in `CSR-WO-3000` | **Ruled (R1):** `Delegate=yes` is no new privilege; item 8 is built in `CSR-WO-3000` |
| F2 | Item 10's check is a second layer. The strict JSON parser already refuses any number that is not finite (`number out of range`), so no sealed state can carry an infinite expiry, and the check cannot be shown red | `transport/request-state.ts` | WO mechanism vs its acceptance | Built, labelled `belt-and-suspenders:`, exempt with its reason; its test shows the parser's refusal | Confirmed (R1) |
| F3 | The lockdown's scope grew past the WO's three groups: every global binding's value, the two importable module objects, what global getters hand out, and the console (§0.2) | `node/lockdown.ts` | scope, flagged | Keep: each was an edition route the probe reached | Confirmed (R1) |
| F4 | `EventEmitter.prototype`'s capture-rejections default stays writable: Node assigns it on every new emitter, so it can be neither an accessor nor frozen; it is sealed, every other member read-only | `node/lockdown.ts`, NODE-3 | limit, stated | Keep stated; an edition reaches no emitter's prototype without `process` | No; stated (R1) |
| F5 | The reach harness stays stricter than dispatch after item 5: it ends a run at its handler's settle, so an operation the handler did not await is a red result there, though the node now waits for it | `containment/harness.ts`, SYS-14 | decision, stated | Keep: a tool should await what it starts | Confirmed (R1) |
| F6 | Memory a built-in reuses between calls is readable by a later call's edition code, and an earlier call's credentials sit there. Open on the base too | `node/lockdown.ts` | High; fixed (R1-1) | Turn the reuse off before the freeze, and check it at start (NODE-4). Cost measured (§9) | Ruled: fix in R1. **Fixed** |
| F7 | An edition can reach and cancel timers it did not create, the call's limit among them. RULES had said the class was closed | `node/lockdown.ts`, `containment/own.ts` | Medium; fixed (R1-2) | A facade for the timer globals that hands out opaque frozen handles and clears only its own; the core keeps its own captures (NODE-5) | Ruled: fix in R1. **Fixed** |
| F8 | A core promise settles on the handler's own value, so a value of the handler's shaping can keep the call from being answered or audited | `transport/dispatch.ts` | Medium; fixed (R1-3) | Box the settled value; refuse a result that carries a `then` as `handler-result`, with its row (SYS-17) | Ruled: fix in R1. **Fixed** |
| F9 | A value a handler returns or was handed is read again after the handler: the result (cap and reply), the arguments (their digest) and the client's capabilities | `transport/dispatch.ts`, `transport/server.ts` | Medium; fixed (R1-4) | Read once, inside the call: serialize the result once and send what was measured; digest the arguments before the handler; hand it a frozen copy of the capabilities (SYS-17) | Ruled: fix in R1. **Fixed** |
| F10 | A built-in module's export reaches an edition, and its process-wide options are writable; the audit seam shares the console's state with edition code | `node/lockdown.ts`, `transport/server.ts`, `node/start.ts` | Low (the third stop condition); fixed (R1-5) | Freeze the export and its option objects; give the seam a writer of its own (NODE-6) | Ruled: fix in R1. **Fixed** |
| F11 | **Restated (R1's adversarial pass).** A request's input responses are handed to the handler as sent, not as a frozen copy: a copy reads them all at once, and the core reads them lazily (N1, N2; measured: two tests failed with the copy). A handler that reshapes them can keep its own call's refusal row from being written, or change what it names; the call is still refused | `transport/dispatch.ts` | Medium; open | Read them once, before the handler, into the core's own copy, which changes N1 and N2's lazy reading | **Yes** (with F15) |
| F12 | On a seam-only node, edition code writes to the same stderr through the global console, so it can write a line that looks like a seam line. With an audit store, the store is the record | `node/start.ts` | limit, stated (NODE-6) | Keep stated: an operator who needs the record runs a store | No |
| F13 | The reach harness (`containment/harness.ts`) awaits a handler's value itself, outside dispatch, so SYS-17's read-once does not cover it | `containment/harness.ts` | limit, stated | Keep: the harness runs only in a process no node has locked down (NODE-3's limits), as a test tool | No |
| F14 | NODE-4's cost: a small buffer from a string allocates about 20 times slower; a call through the transport took about 3 to 20% longer (§9) | `node/lockdown.ts` | cost, measured | Keep: the alternative leaves credentials readable | Confirm |
| F15 | **Stop.** A kind of edition file whose run-time rules the supply boundary does not model reaches `process` after the lockdown, and from it every built-in module. Older than this WO: the base's boundary admits it | `test/boundary/supply-boundary.ts`, the edition loader | Critical; open | Refuse, statically and at load, every kind of edition file whose rules the boundary does not model | **Yes** |
| F16 | **Stop.** A process-wide global reports other calls' request data, credentials included, to edition code. Older than this WO | `node/lockdown.ts` (where a fix would go), the supply boundary | High; open | Take the global out of an edition's reach, at load and in the boundary's names | **Yes** |
| F17 | **Stop.** A value the core hands a handler leads to the core's own state for the call: the handler can end its own call early, recorded as a timeout, or have a real timeout recorded as a disconnect. Only its own call | `transport/dispatch.ts` | Medium; open | Hand the handler a value of its own that leads nowhere in the core | **Yes** |
| F18 | **Stop.** One edition's failure or busy work stops the process, or holds other calls past their limits; the calls in flight get no answer and no row, or a row that says `ok`. No stated limit covers it | `node/start.ts`, the process model | Medium; open | State it as the in-process model's limit, or contain it (a last-resort handler that answers and records the calls in flight; a process per edition) | **Yes** |
| F19 | A result's own code runs outside its call's context when the result is read, so a cage use from there is refused but recorded against the wrong actor | `transport/dispatch.ts` | Low; open | Read the result inside the call's context | No; backlog |
| F20 | Leads, not reproduced as harm: a few shared objects stay writable while nothing reads them, and some process-wide state is shared between editions (a channel between editions, no reach into the core); a result that is no object is recorded `ok` and answered 500 | `node/lockdown.ts`, `transport/dispatch.ts` | Low; leads | Review at the next gate | No; backlog |

## 2. What was built

| Item | Class | Built | Rule |
|---|---|---|---|
| 4 (first) | a core factory that builds a live effect for any domain | `defaultCageFor` takes the pin gate's own admission alone, refuses a domain or class no admitted entry pinned, builds from the admitted entry's own parsed domain and the core's policy, and leaves the package entry | SYS-16 |
| 1 | code from strings | refused on every start path (the entry's `#!`, the unit, the documented line, every test start); `startNode` checks it by trying, before the first edition import | NODE-2 |
| 2 | shared built-ins an edition can alter | the core's own freeze walk from load-time captures: the language's intrinsics, the Node prototypes, every global binding's value, the two importable module objects, what global getters hand out, a console facade; override accessors on every prototype it reaches; `verifyLockdown` samples it, and `startNode` refuses an unlocked process | NODE-3 |
| 3 | the in-process class's stated limits | each route re-read: closed by NODE-2/NODE-3 with its test, or still open with its reason (the emitter's capture-rejections default, operator-loaded code, the reach harness's settle); AU-32 re-read, still open by design; G6's limit closed | `containment/RULES.md`, AU-32, G6 |
| 5 | a cage's operations in flight at its call's end | the cage counts every operation and every queued file step from start to settle; dispatch closes the cage to new work when the handler settles, waits for the count to reach zero within the call's limit, then reads the reaches and ends the cage in one step. An outcome that settles after the end is refused as a use after the end; the rename and the truncation run synchronously right after their checks; a truncate grows a file by at most one step | SYS-14 |
| 6 | the call's token across shared code | chosen: the cage is the per-call object, every operation goes through the call's own cage, and the token is a second check; shared code gets no cage. An honest shared queue serves each call; a naive one fails closed; a hostile one acts only as the first call, in its domain, failing it. No tool's observable behaviour changed | SYS-15 |
| 7 | two copies of one verifier race | one helper (`verifyWithin`) and one deadline answer for the node's verifier and the delegated approver's | G6 |
| 8 | a process the child leaves in its group | ruled to `CSR-WO-3000` (F1); nothing built here | SYS-7 (stated) |
| 9 | inherited accessors on the limit timer | confirmed closed by the freeze (the teaching edition's test, at import and in a call); `timerHolds` kept as a labelled layer with its rows | NODE-3 |
| 10 | a request state that never expires | a non-finite expiry is refused before it is compared; a labelled layer (F2) | MR-5 |
| 11 | an unbounded wait in the validation queue | each job has a deadline from entry, drawn from the pool's own limits (122 s under the defaults); with no worker left every queued and later job is refused at once | BI-18 |
| 12 | a test limit its own instrumentation misses; duplicate CI runs | the SYS-13 test's shows get 2 s; honest children in SYS-7 and R2 run under the default; short limits stay only where reaching them is the point. a push runs `ci.yml` only on `main`; the check names are unchanged and `provenance.yml` keeps its own triggers | — |
| R1-1 | memory a built-in reuses between calls | the pool turned off and both unsafe allocators made to answer cleared memory, before the freeze; checked at start | NODE-4 |
| R1-2 | timers an edition did not create | a facade for the six timer globals: frozen handles with no prototype, a callback's `this` the handle, a clear acting only on the facade's own handles; the core's limits keep their captures at load; checked at start | NODE-5 |
| R1-3 | a core promise resolving with a handler's value | the settled value boxed, so no core promise resolves with it; a result that carries a `then` refused as `handler-result` with its row | SYS-17 |
| R1-4 | a value a handler returns or was handed, read again after the handler | the result serialized once and the reply sends the measured bytes; the arguments digested before the handler; a frozen copy of the capabilities handed to it | SYS-17 |
| R1-5 | a built-in module's export with its process-wide options; the seam's writer | the formatter and its default options frozen and checked at start; the seam writes through a console of its own, in the transport and the node | NODE-6 |
| R1-6 | an item-11 test bound to the wall clock; a row green but for another failure | the pool takes an injected queue clock, and the item-11 tests move it by hand; the row's test asserts the registry's own refusal, so a later check that refuses first no longer leaves it green (CI on `0ea5235`: every shard green) | BI-18, verify-before-register |
| 13, 14 | stale status; tags not recorded | the README's status line; the CHANGELOG's tag lines after its conventions paragraph, no entry moved, and this WO's entry; the public work order | — |

## 3. Tests and red-proofs

Every new control is red by its own assertion with its deletion stub applied (§4). These tests were also run on the
base, `26f9bfe`, and are red there by their own assertions:
- item 4's tests;
- the lockdown tests of items 1 and 2;
- item 11's queue bound and its two drains.

Item 5's wait tests were proven red by their rows and by the paced probe with the synchronous steps made
asynchronous, not run on the base. Item 6's three tests state behaviour that has held since R2 and pass on the base,
as item 6 requires (no observable change). Item 10's test passes there because the parser already refuses (F2), and
item 9 confirms that the freeze closes the route.

Every reproduction named in items 1 and 2 is a committed test written as edition code that the supply boundary
admits: the teaching edition's lockdown test, which tries each route at import and in a call.

Two timing fixes:
- Item 5's paced probe now awaits its own pool jobs in each trial. Before, a trial's pool work could overlap the next
  trial, which landed 1 of 3 replaces instead of 3 of 3.
- (Replaced in R1-6, below.) Item 11's queue-bound test used a worker that answers each validation in 300 ms, so no job times out and no worker
  is replaced. A replaced worker's readiness window was missed on the build host under six parallel runs, and again on
  CI's first run on the pull request; each time the queue was refused for that reason at the moment of the bound. The
  test's assertions are unchanged. It passed eight of eight parallel runs on two CPUs and is still red on the base.
  Under that much oversubscription, an older pool test ("at a 40 ms deadline…") also fails, on the base as on the
  branch. It is not this WO's, and it passes on CI.
- CI's first run on the pull request found one row green: the registry's forged-admission row (`verify-before-register`). Item 4's new check in
  the cage factory refuses with words that the registry test's pattern also matched (a new layer masking an old row).
  The test now asserts the registry's own message, and the row is red again.

**R1's red-proofs** (`test/node/edition-routes.test.ts`, with the probe at `test/fixtures/route-probe/`): twelve tests
on the routes, each edition code that `checkSource` admits, run after `lockDown()`. On the tree before R1 (`0ea5235`) each is red by
its own assertion. A later call's scan found an earlier call's signing input and signature in a reused block. A
holder cancelled four of the core's timers, and the call went unanswered. A thenable result went unanswered. A result
was serialized twice, and its reply was 200,171 bytes against a 4,096-byte cap. A rewritten argument's digest matched
the rewrite. A forged capability was answered 200. Writes to the formatter took, and the seam line came out indented.
On the fixed tree all twelve pass. A thirteenth, added after R1's adversarial pass, proves the cap is checked before the parse (§9.2). The start check's refusals are proven in a fresh process for each rule
(`test/node/lockdown.test.ts`, "NODE-4 to NODE-6 (R1)…").

R1-6: the item-11 tests no longer read the machine's clock for their verdicts. The pool takes an injected queue clock
(`queueClock`), which the tests move by hand. The queue-bound test holds one job in a worker that never answers,
queues three behind it, and moves the clock to one millisecond short of the bound (nothing refused), then onto it
(all three refused as past the bound). It passed six of six parallel runs on two CPUs. The no-worker test asserts the
refusals' words and order, and no elapsed time.

## 4. Deletion rows

`controls.json` went from 969 to 994 rows: 35 added and 10 retired, with 4 exemptions added (each a labelled
`belt-and-suspenders:` layer, verified green with its stub applied).

- **Retired:** the eight per-caller verifier rows, replaced by four rows on the shared helper (item 7; each names both
  callers' tests, and G6 moved with them), and two list rows. One of those checked a copy of the operation's settle,
  which is now removed; the other is now a labelled layer.
- **Regenerated:** every row whose stub this WO's code moved.
- **Run, one changed file at a time:** every row touching a changed source file, or naming a changed test file. Each
  was red by its own assertion with its stub applied: 182 rows for item 5, 77 for item 7, and 124 for items 9 to 12.
- **Two R3 rows** (the end in the read's step) now delete that end together with item 5's closing check on entry.
  Either one alone keeps the late-reach tests green, as measured.
- The coverage detector passes: 21 of 21.
- **R1:** 19 rows added (NODE-4: 3, NODE-5: 3, NODE-6: 5, SYS-17: 8), so `controls.json` holds 1,013, and one exemption: the reply sending the measured
  bytes, a labelled layer behind the read-once copy, green with its stub applied as measured. A row whose control the
  start check samples deletes the check's clause with it, so the route's own test goes red; each check has a row of
  its own. 25 stubs on R1's changed files were regenerated. One older row went green under the timer facade, which
  now keeps an edition from the timer's prototype (a new layer masking an old row): its stub deletes the facade
  with the prototype's freeze, and the row is red again. Every row on a file R1 changed, or naming a test R1
  changed, is red by its own assertion with its stub applied, ids compared, in six streams. The first run of 196 had
  186 red. Of the other ten, two were the row above and a stub that did not build. Eight were spoiled by a rename made
  while the run read the tree. All ten were rerun with 62 more rows, 72 in all, and every one was red. After the adversarial pass's fix (the cap before the parse) every row on
  `dispatch.ts`, or naming the route or limit tests, was run again: 76 rows. One went green, `output-cap`: the new
  check refused its test's result first. Its stub now deletes both checks, and the new check has its own row. After
  the reduction pass, every row on `lockdown.ts` was run again.

## 5. Adversarial pass

A fresh subagent attacked as a hostile edition whose code passes the supply boundary, after `lockDown()`, under the
code-from-strings flag. It covered:
- every route in the stated limits;
- accessors on frozen objects;
- well-known symbols;
- engine hooks;
- finalization callbacks;
- module namespaces and the override case;
- the console's shared state and a built-in module's exports.

The builder reproduced each finding on the branch head and ran the supply boundary over the probe handlers. The
boundary found nothing.

**Found, and fixed in R1 (F6 to F10):**

| Finding | Severity | Fixed by |
|---|---|---|
| Memory that built-ins reuse between calls, holding another principal's credentials | high | NODE-4 |
| Timers the core created, reachable and cancellable by an edition | medium | NODE-5 |
| A core promise resolving with a handler's value, which escapes the limit | medium | SYS-17 |
| The result-size cap, measured on one serialization and sent from another | medium | SYS-17 |
| Arguments digested after the handler could rewrite them | medium | SYS-17 |
| A forged client capability | low | SYS-17 |
| A built-in module's export and its process-wide options | low | NODE-6 |
| The console's state shared with the audit seam | low | NODE-6 |
| A core immediate cancelled | low | NODE-5 |

R1's own adversarial pass re-checked this list and the closed list below (§9).

**Closed, with evidence:**
- **Shared prototypes and code generation:** writing to shared prototypes, or calling an override setter with a
  shared receiver, is refused; the `path` and `url` module objects are frozen; `Error.prepareStackTrace` and
  `Error.stackTraceLimit` cannot be set; every spelling of code from strings is refused; `import()`, `import.meta`,
  `data:` and `blob:` are refused statically.
- **Built-in modules and late code** (restated by R1's pass, §9: from the code the boundary models; F15 and F17 are open):
  no route to `process` or a built-in module from the global graph; abort
  forgery fails; finalization callbacks meet a revoked cage.
- **WebAssembly:** a module compiles from bytes, and NODE-2 now says why that gives an edition nothing.

## 6. Reduction pass (diff)

`Reduction pass (diff): nothing to remove · 0 duplicates removed · 0 dead paths removed · 6 protected kept · 3
findings below`

A fresh read-only subagent read the diff's source, scripts and CI. It did not read the lockdown walk's body. The
builder checked each claim:
- **R1.** `#hold`'s file step and `#operation` both count in-flight work. Routing the step through `#operation` would
  leave one counting mechanism, at about 12 lines net. Not applied: it is a refactor of the cage under a stop, and its
  equivalence is unproven (`begin` keeps its own bookkeeping). Backlog.
- **R2.** The limit timers in `systemd.ts` and `dispatch.ts` repeat the arm, check and clear steps of `verifyWithin`.
  They answer their limits differently, so a shared helper saves about 5 lines a site on security paths. Not
  recommended.
- **R3.** The lockdown flag is written out in two scripts beside its constant. Importing the constant would save about
  3 lines, unverified. Backlog.
- **Refuted:** a reported stale comment at `dispatch.ts`'s limit. The finally it names still ends the cage.
- **Verified live:**
  - the `truncate` effect seam, used by the fault test;
  - `ServiceTrack`;
  - the pool's `maxInFlight` and its default;
  - every lockdown capture the subagent grepped.

## 7. Gates

**R1, on the parked head:** `node scripts/check.mjs` in a capped scope: 22 steps, each exited 0. The suite passed 2,000
tests in 129 files, 7 skipped as declared. The coverage detector passed 21 of 21. The leak gate is clean on the tree
and the history. No commit message or changed file names a host, a person or a credential. The overlap check against
the private notes leaves only the ruling's own class names and fix words. Every row on a file R1 changed is red by its
own assertion (§4).

**Before R1:**

- `node scripts/check.mjs` on the build host, in a capped scope: 22 steps, each exited 0. Steps: node, typecheck,
  lint, build, test, subset. The suite passed 1,986 tests in 128 files, with 7 skipped as declared, and the coverage
  detector passed 21 of 21.
- Deletion rows: every row on a changed file, run one row at a time or in at most four streams. Each was red by its
  own assertion (§4). On CI, every row runs in 22 shards (§8). Three rows on the validation pool printed no verdict under four streams. Run alone, each was red;
  the timing fix in §3 is why.
- Leak gate `--tree` and `--history`: clean.
- No full digest in the source, and no identifier of a host, a person or a credential, in the changed files or the
  commit messages.
- `ci.yml`: a push runs only on `main`. The branch's checks run as its pull request, under the same names: `test
  (ubuntu-latest)`, `test (windows-latest)`, `leak-gate` and `audit`.

## 8. CI on the branch

The pull request's own run, on the parked head, is in its checks; CI runs every one of the 1,013 rows in 22 shards.
The PR is not merged: the gate rules on R1's stop (F11, F15 to F18), and the external red team runs first.

## 9. R1: measurements and passes

### 9.1 R1-1's cost

Measured on the build host (Node v24.21.0), three runs each way, with Node's defaults and with NODE-4's setting (the pool
off, both unsafe allocators clearing). Operations per second, the middle run:

| Operation on the transport's hot path | Node's defaults | NODE-4 | Slower by |
|---|---|---|---|
| a token's signing input to bytes (about 300 B) | 19.5 M/s | 0.97 M/s | about 20× |
| a signature from base64url (64 B) | 6.5 M/s | 1.0 M/s | about 6× |
| a request body to bytes (about 300 B) | 26 M/s | 0.94 M/s | about 28× |
| an unsafe allocation, 64 B | 83 M/s | 51 M/s | about 1.6× |
| an unsafe allocation, 16 KiB | 2.6 M/s | 0.44 M/s | about 6× |
| two 1 KiB chunks concatenated | 4.7 M/s | 0.79 M/s | about 6× |

End to end, a `tools/call` through the core's transport, one at a time over loopback (3,000 calls after 300 to warm up):
17,000 to 17,400 calls a second with Node's defaults, 14,300 to 16,800 with NODE-4's setting, so each call took about 2
to 12 µs more (58 µs to 60–70 µs; 3 to 20%). A small buffer now costs about 1 µs, not about 50 ns. The end-to-end figure
is the core's transport with the tests' bearer check (no signature) and its audit kept in memory, so a node's own share is smaller; it was not
measured separately. Kept (F14): the alternative leaves an earlier call's
credentials readable.

### 9.2 Adversarial pass on R1

A fresh subagent, with no part in writing R1, played a hostile edition against what R1 built. Every probe was edition
code the supply boundary admits, imported after `lockDown()`, under the code-from-strings flag. It also re-checked
§5's closed list. The builder reproduced every finding below on R1's head. For F15 and F16 the builder also ran the
base's boundary over the probes, and it admits them. Reproductions stay private until the fixes merge.

**R1's own fixes held:**
- memory a built-in reuses between calls: 34 allocation paths, synchronous and asynchronous, with all the memory behind
  each one read after a call carried a token;
- the timer facade: a walk of everything reachable from a handle, the handles' shape, and the platform's own timers;
- the formatter and its options frozen;
- read-once for results (a `then`, species, functions, array subclasses), arguments and capabilities.

**Found in R1's own code:**
- **The cap checked after the parse** (Low, fixed in R1). A result that expands when serialized was parsed before the
  cap refused it: about 370 MB more heap for one call against a 256 KiB cap. The length is now checked first. The same
  call now peaks at about 55 MB, the cost of the one serialization. It has a red-proof and a row
  (`dispatch-cap-before-parse`). The first version of the fix answered a legacy-era result that asks for input by
  the cap, not by its era, against WO §5.2's test; its row's baseline caught it. The serialization now notes the
  top-level `resultType` in the same pass, the era answers first again, and that has its own row
  (`dispatch-cap-era-first`). A `tools/call` costs no measurable time more (about 50 µs a call, three runs).
- **A result's own code run outside its call's context** (Low, F19, backlog).

**Found in older code (the stop, §0 and §1):** F15 (Critical), F16 (High), F17, F11 restated and F18 (Medium), and
the leads in F20. F12 (forged seam lines on a seam-only node) was found again; it was already stated.

**§5's closed list, re-checked:**

| Item | Result |
|---|---|
| A shared prototype written, or an accessor's setter called on a shared object | holds |
| The importable `path` and `url` modules | frozen |
| The stack-trace hooks | hold |
| Code from strings | holds |
| `import()`, `import.meta`, `data:` and a package's own `#` imports refused statically | holds |
| No route to `process` from the global graph | holds for the code the boundary models; open through F15 |
| Abort forgery | open (F17) |
| Finalization callbacks meeting a revoked cage | holds |
| WebAssembly gives nothing | holds |

**Not tested by the pass:** F15 through the installed command with release integrity on; F16 against the approval
listener's requests (inferred, not reproduced); the parse bound near the heap's limit.

### 9.3 Reduction pass (diff)

`Reduction pass (diff): −3 net · 3 duplicates removed · 0 dead paths removed · 5 protected kept · 4 findings below`

A fresh read-only subagent read R1's source and test diff. The builder checked each claim before acting on it.
- **Applied, in `node/lockdown.ts`:**
  - the two zero-filling allocators shared a body, so they are now one function;
  - `setTimeout` and `setInterval` differed only in the captured function that sets the timer, so one builder serves
    both;
  - Node clears a timeout or an interval by either clear (measured), so one clear serves both names, and the interval
    clear's capture is gone.

  The net is small because each new helper carries its own comment. These are three mechanisms where there were six.
  The lockdown suites pass, a locked-down process's intervals run and clear (measured: no test covered them), and
  every row on `lockdown.ts` was rerun.
- **Not applied:**
  - **Backlog:** the timer handles' shared methods across both kinds, and one helper for the "replace a member, leave
    a failure to the check" steps. About 18 lines on the lockdown path; a refactor under a stop.
  - **Backlog:** the result outcome's `body` field, which only the labelled layer's stub reads. Dropping it saves
    about 1 line and changes an exported type.
  - **Backlog:** the stderr capture, duplicated between two tests (about 8 lines).
  - **Dropped:** a clause in `frozenCopyOwn` that a structured clone cannot meet. Removing it saves no line.
- **Kept, as found:** the pool's injected queue clock, which is R1-6's fix itself.
- **Protected:** each `belt-and-suspenders:` site R1 touched, the reply's measured bytes among them.

