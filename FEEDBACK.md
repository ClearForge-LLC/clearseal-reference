# FEEDBACK: CSR-WO-3004 (edition lockdown)

Branch `wo/CSR-WO-3004`, cut from live `main` at `26f9bfe` (the outside review's frozen `main`, tagged `v0.3.0-rc.1`).
Measured on Node v24.21.0 on the build host, 2026-12-20 (UTC), and on CI's runners where named. Every suite and deletion
run on the build host ran in a capped scope (memory capped, no swap). Every commit's author and committer is the
project bot's noreply address. The outside review's findings are named here by their class and their fix only; the
tests carry the reproductions.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

**R1 (the gate's ruling on the two stops).** Item 8 is built in `CSR-WO-3000`, because `Delegate=yes` on the release
unit is no new privilege (F1, §0.3). In this WO it stays a
stated limit (F46, SYS-7). F6 to F10 and their Lows are fixed in R1 (§9):
- memory a built-in reuses between calls (NODE-4);
- timers an edition did not create (NODE-5);
- a value a handler returns or was handed, read again after the handler (SYS-17);
- a built-in module's export with its process-wide options, and the audit seam's writer (NODE-6).

Each fix has a red-proof written as edition code the supply boundary admits. Each proof fails on the tree before R1
and passes after it, and each fix has deletion rows. No High or Medium is open. The Lows and the stated limits R1 left
are F11 to F14.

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
| F11 | A request's `inputResponses` are handed to the handler as sent, not as a frozen copy: a copy reads them all at once, and the core reads them lazily (N1, N2, measured: two tests failed with the copy). A handler that alters them changes only which names its own call's row redacts | `transport/dispatch.ts` | Low; stated (SYS-17) | Backlog: a lazy copy, if a later WO needs it | No |
| F12 | On a seam-only node, edition code writes to the same stderr through the global console, so it can write a line that looks like a seam line. With an audit store, the store is the record | `node/start.ts` | limit, stated (NODE-6) | Keep stated: an operator who needs the record runs a store | No |
| F13 | The reach harness (`containment/harness.ts`) awaits a handler's value itself, outside dispatch, so SYS-17's read-once does not cover it | `containment/harness.ts` | limit, stated | Keep: the harness runs only in a process no node has locked down (NODE-3's limits), as a test tool | No |
| F14 | NODE-4's cost: a small buffer from a string allocates about 20 times slower; a call through the transport took about 3 to 20% longer (§9) | `node/lockdown.ts` | cost, measured | Keep: the alternative leaves credentials readable | Confirm |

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

**R1's red-proofs** (`test/node/edition-routes.test.ts`, with the probe at `test/fixtures/route-probe/`): twelve tests,
each edition code that `checkSource` admits, run after `lockDown()`. On the tree before R1 (`0ea5235`) each is red by
its own assertion. A later call's scan found an earlier call's signing input and signature in a reused block. A
holder cancelled four of the core's timers, and the call went unanswered. A thenable result went unanswered. A result
was serialized twice, and its reply was 200,171 bytes against a 4,096-byte cap. A rewritten argument's digest matched
the rewrite. A forged capability was answered 200. Writes to the formatter took, and the seam line came out indented.
On the fixed tree all twelve pass. The start check's refusals are proven in a fresh process for each rule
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
- **R1:** 17 rows added (NODE-4: 3, NODE-5: 3, NODE-6: 5, SYS-17: 6), and one exemption: the reply sending the measured
  bytes, a labelled layer behind the read-once copy, green with its stub applied as measured. A row whose control the
  start check samples deletes the check's clause with it, so the route's own test goes red; each check has a row of
  its own. 26 stubs on R1's changed files were regenerated.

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
- **Built-in modules and late code:** no route to `process` or a built-in module from the global graph; abort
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

The pull request's own run, on the parked head, is in its checks. The PR is not merged: the gate rules on F1 and on
F6 to F10, and the external red team runs first.
