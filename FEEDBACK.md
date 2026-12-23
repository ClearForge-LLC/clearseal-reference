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

**R1's stop (its adversarial pass, §9).** A fresh adversarial pass on R1's head found routes in code R1 did not change,
each reproduced by the builder:
- **F15, Critical:** a kind of edition file whose run-time rules the supply boundary does not model reaches `process`
  after the lockdown, and from it every built-in module.
- **F16, High:** a process-wide global reports other calls' request data, credentials included, to edition code.
- **F17, Medium:** a value the core hands a handler leads to the core's own state for the call, so the handler can
  change how its own call ends and is recorded.
- **F11, Medium (restated):** the input responses a handler was handed are read again after it, and can keep its own
  refusal row from being written.
- **F18, Medium:** one edition's failure or busy work stops the process, or holds other calls past their limits, and
  their rows do not say so.

They were beyond R1's ruled scope, and the merge rule allows no High or Medium open, so R1 stopped with the question for
the gate. One regression the pass found in R1's own code (the cap checked after the parse) was fixed in R1 (§9).

**R2 (ruled by the gate after R1's stop).** Fixed inside this work order, on a solution the gate agreed. R2 fixes F15 to F18 and F11, each at the layer named, with red-proofs and deletion rows
(§10):
- **F15:** an allowlist of module kinds, in the supply boundary and in a load hook the lockdown holds (NODE-7). One
  install shape stays open (F21, below);
- **F16:** the process-wide timeline out of an edition's reach, the core on its own clock, the other process-wide
  globals swept (NODE-8);
- **F17:** a handler's signal of its own, linked to none of the core's (SYS-18);
- **F11:** input responses copied once when the request is read, and handed frozen (SYS-17, N1, N2);
- **F18:** a last resort that answers and records every call in flight, checkpoints the store and exits; busy work
  stated as the in-process limit, measured, with one process for each edition named as the remedy (SYS-19).

F19 is fixed, and F20's leads are handled (§10). R2's adversarial and reduction passes are in §10.

**Stop (R2's adversarial pass, §10.4).** A fresh adversarial pass on R2's head found one High, reproduced by the
builder through the real entry, from source and as built:
- **F21, High:** on an install whose edition lies outside the dependency tree (a linked or folder install, the shape a
  development tree runs), a file of the edition that the supply boundary never reads still loads after the lockdown, and reaches
  `process`, the operator's files and other calls' credentials. A signed release tree does not load it: measured through the entry with the release check on, and the tree holds no link (RI-8). The gap is older than R2: R1's
  head and `main` have it, where F15 is wider still.

The kickoff's rule is to stop on a new Critical or High rather than start another round, so R2 stops here with the
question for the gate (§1, F21): fix it in an R3 of this work order (read or refuse every file the hook admits, and
refuse that kind at load as well), or in its own. Two Lows the pass found are logged (F22, open; F23, fixed in R2's own
code), with two leads (F24). R2 also found and fixed one regression of its own before parking: its first head refused
every verified release start (§10.1).

**R3 (ruled by the gate after R2's stop).** F21 is fixed in this work order, by construction rather than another rule,
since F15 and F21 share a cause (§11):
- **F21:** the node loads, of an edition, exactly the files the supply boundary's walk read, with the bytes it hashed at
  start, on every install shape; everything else of an edition is refused at load. One walk serves the boundary and the
  node; the list is the core's, made from the tree it is about to import; on a verified release the signed listing must
  agree with it (NODE-9);
- **F22:** the boundary reads each `package.json` with the strict reader;
- **F24:** the last resort holds from before the edition is imported, and no call is served before the node has
  started; the two-readers lead is closed (SYS-19, NODE-9).

R3's adversarial pass, on the construction itself, found one Medium, fixed in R3 (F25: a setting that keeps
install-link paths, now refused at start), and three Lows, logged (F26 to F28).

**Stop (R3's adversarial pass, measured by the builder).** The pass named one lead outside the construction; measured,
it is High:
- **F29, High:** installing an edition the supply boundary admits can run code at install time, before any node
  exists, by a route the boundary's install-time rule does not read. Measured with the documented install command, the
  boundary reporting no finding. It is older than R3: the rule has read only the one route since it was written.

The kickoff's rule is to stop on a new Critical or High, so R3 parks here with the question for the gate (§1, F29): fix
it in an R4 of this work order (the boundary refuses that route, or the documented install runs no install-time code,
or both), or in its own. R3's own scope is built and green (§11).

**R4 (ruled by the gate after R3's stop, with F31 ruled in).** Built on both sides, with red-proofs and deletion rows
(§12):
- **F29:** every install and pack command the repository documents runs with scripts disabled, on its own command
  line (RI-40), measured to need no install script anywhere in the installed trees. The supply boundary's install-time
  rule is now an allowlist: of the keys an edition's `package.json` may declare, the script names, the core as its one
  peer by an exact version, the clearseal block, the entries its root may hold, and a name of none of the core's tree;
- **F31:** each edition and test fixture declares the built-ins it imports (`clearseal.builtins`), a subset of what the
  boundary allows. The boundary refuses a declaration outside that set and an undeclared import; the node reads the
  declaration with the walk at start, freezes it, and its hook refuses any other built-in an edition's file imports
  (NODE-10).

R4's first adversarial pass found a High in R4's own allowlist before it was pushed (F32: values and files npm acts on
at install that the first allowlist admitted). It was fixed in R4, and a second pass attacked the fix. That pass found
two more Highs in the same class, one fixed in R4 (F35, a name that takes a package's place), one not fixable by any
rule over the package the boundary reads (F34), with a Medium and Lows, fixed (§12.4). A third pass, after the stop,
on those fixes found no Critical or High; its Medium (F39, the installed tree outgrowing the lockfile's names) joins
F34's question.

**Stop (R4's second adversarial pass, reproduced by the builder).**
- **F34, High:** installed by name from a registry, npm follows the registry's copy of an edition's fields, not the
  package the boundary read, so what the boundary admitted need not be what npm installs, or which package it
  installs as the core. Reproduced against a loopback registry with scripts disabled. The documented recipe installs
  checked tarballs and holds; the gap is the registry route, now stated as RI-40's limit.

The kickoff's rule is to stop on a new Critical or High, so R4 stops here with the question for the gate (§1, F34): bind
the documented install to the checked tarballs (the core named beside the edition) and state the registry route as a
limit; or check, at start, that the installed core and its tree are the ones the operator checked; or give it its own
work order. R4's own scope is built and green (§12).

Every other item is built. The other stop conditions did not fire:
- every dependency of the core and of the reference editions runs under the frozen built-ins, unchanged (§0.2);
- code from strings is refused on every start path, on Linux and Windows (§0.1);
- no edition-shaped probe alters a shared prototype (§5);
- item 6 changes no tool's observable behaviour (§2, item 6).

**R5 (ruled by the gate after R4's stop: a class-level redesign of where installs come from).** Install-path
findings had recurred round after round (F29, F32, F34, F35, F39), each closed by a rule over a further package field.
R5 removes the inputs those rules chased instead (§13):
- **One install source:** a checked bundle holds the core, the edition, the core's tree at the repository lockfile's
  pins, and every tarball. The documented install takes it offline, from its lockfile, with scripts disabled and
  nothing resolved (RI-41, RI-42); CI runs it with no network.
- **Start checks the tree:** the installed tree must be the bundle's, file for file, with the release check on and off
  (RI-43). The repository's own workspace is the one development tree (RI-44).
- **The boundary checks the bundle as a whole** (rule (j)).

F34, F39 and F40 are closed. R5's adversarial pass found a High in rule (j) (F43), fixed at the boundary in the round,
and a Medium in the development tree's recognition (F42), open.

**Stop (R5's adversarial pass, reproduced by the builder).**
- **F42, Medium:** a copy of the whole workspace is recognised as the development tree, so with the check off its
  installed packages run unchecked.
- **F43, High, the start side:** a hand-written bundle could place the edition where a package of the core's tree
  installs. Rule (j) now refuses it, but start holds a tree to the operator's manifest, not to the manifest's layout.

The stopping rule is no Critical, High or Medium, so R5 stops here with two questions for the gate (§1, F42 and F43):
how the development tree is to be recognised, or whether a copy started with the check off is the launcher's trust
anchor; and whether start should hold the edition's place itself, by refusing an edition another installed package
depends on, or by holding the edition's directory to NODE-9 before it is admitted. R5's own scope is built, and CI
runs on the pushed head (§13.6).

**R6 (ruled by the gate after R5's stop: F42 by holding the development tree to the lockfile, F43 by the edition's
place at start).** Two start checks, each run before the core's tree loads, the release check on and off (§14):
- **A development tree is its lockfile's** (RI-45): each pinned package is the pinned tarball's files and bytes, each
  workspace link leads to its workspace, and no unpinned package sits where a pinned one's dependency resolves.
- **The edition at its own name's place** (RI-46): the edition resolves from the core to its own name's place and
  names itself, and its name is borne or declared by no package of the core's tree, read from the installed `package.json`
  files apart from rule (j).

F43's start side is closed for the reproduced shape: a hand-written bundle with rule (j) skipped is refused at start,
the check off and on.

**Stop (R6's adversarial pass, reproduced by the builder on the pushed head).**
- **F52, Medium:** RI-45 reads the places it models, and Node's resolver searches more. Four installs outside them
  were each reproduced: the node started with the check off, and code nobody pinned ran before the lockdown.
- **F42, Medium, still open:** RI-45 holds a tree to the lockfile the tree carries. A copy of the workspace carries one
  its own writer wrote, so the copy is not held to the repository; reproduced with a copy whose lockfile pins nothing.

The stopping rule is no Critical, High or Medium, so R6 stops with two questions for the gate (§1, F42 and F52): what
anchors the lockfile for a copy of the workspace, or whether a copy started with the check off is the launcher's trust
anchor; and whether the development check is to hold every place on each package's resolution path, with real
directories in place of links (which changes how the deletion runner and the tests copy a tree), or is a drift
diagnostic with its limits stated. The release rules now say what RI-45 and RI-46 hold and what they do not. CI runs on
the pushed head (§14.6).

**R7 (ruled by the gate after R6's stop: development mode is no boundary).** Once the release check is off, the tree has
no anchor of its own, so F42 and F52 are stated limits of development mode, RI-44 to RI-46 are its drift diagnostics,
and the resolver-path extension is not built. R7 makes the mode explicit and loud (RI-47, §15):
- **An explicit setting.** `RELEASE_INTEGRITY=off` needs `CLEARSEAL_DEVELOPMENT=unsigned-tree` too. Start refuses the
  setting with the check on, with a manifest whose build block is signed, and where the node is a systemd unit's main
  process. The repository's tests and the development harness set it by name.
- **Every channel.** Each start in the mode writes a `development-mode` row naming where the core lies and how it was
  started, which the store signs with a checkpoint at once; prints one stderr line; and reports `mode` on `/health`.
- **R7-0:** the Windows failures on R6's second head were fixed in R6 itself (F59, the check intact); CI's Windows job
  on R6's stopped head ran both tests and passed them.

R7's adversarial pass found no Critical, High or Medium. Its four Lows (F60 to F63) are over-claims in the new rule's
text, each needing code already in the node's process or an edit to the launcher's unit; the text was narrowed to what
holds, and the severity of F60 to F62 is for the gate to confirm. R7 is parked (§15.6).

**R8 and R9.** R8 was parked (§16). A further outside review of its head found F71 (Critical) and four lesser classes;
the gate ruled a class-level redesign, and R9 builds it (§17): the inventory first (§17.0), then one function that
imports edition code with one core loader as every tool's way to it, then rule (c) by unbound name.

**Stop (R9's adversarial pass, each reproduced by the builder on the current head).**
- **F79, High (the gate to rule whether Critical):** pin's child is locked down, but it loads an edition no check has
  read, so that edition can name `process`. Reproduced: it forged the child's authenticated report (pin printed a hash
  the edition chose, escape sequence included), sent data over loopback, and read files outside its copy through a
  link it ships, the operator's own process environment among them. Writing, spawning and a direct read outside the
  copy were refused. The export check's road is not open the same way: its edition has passed the static rules first.
  No document orders the boundary check before pin: pin takes any package directory (NODE-1, the teaching README),
  so whether its input is untrusted, which makes this Critical, is the gate's ruling.
- **F80, High:** an edition the boundary admits whole can make `pin approve` show one diff and write another manifest,
  because the child builds the diff and the manifest from two reads of the edition's live list. Reproduced: the
  operator saw `unchanged`, the manifest written admits a changed tool, and the old manifest refuses it as drifted.
  Older than R9; R9 kept it.
- **F81, Medium:** rule (c) resolves a name used in a parameter's default to a function the body declares, where V8
  resolves it outside the function. Reproduced: an edition with no findings reached `process` when imported with no
  lockdown (no importer of that kind is left, by §17.0 and its test). Locked down, it reaches globals the permitted
  list withholds (`WebAssembly`, `navigator`, measured). It does not reach the global object, `Function`, `eval`,
  `Reflect`, `Proxy` or `process` that way: each is refused by name whatever binds it (measured, each in the same
  shape, through the boundary and a locked-down child).
- **F82, Medium:** rule (c)'s write check misses a defining function reached indirectly, a prototype reached through
  an instance, and a built-in module's object, beyond F77's alias. Rerun on the head: 8 forms wrote with no finding in
  a process with no lockdown, besides F77's alias; the lockdown freezes those objects in the node (NODE-3).

The stopping rule is no Critical, High or Medium, so R9 stops with questions for the gate (§1, F79 to F82):
- **F79:** does pin load only an edition its checker has passed, and if so does the checker (now test code) move into
  the core, or does pin take only a checked bundle; and does the loader refuse links as it refuses special files?
- **F80:** the child returns only a manifest built from a single plain copy, and the parent computes the diff from the old
  and new manifests as data. A small fix, held for the ruling because R9 stopped.
- **F81 and F82:** fix both in rule (c) (parameter scope; following calls, spreads and prototype chains, and module
  objects as globals), or state the write check as a second layer behind the lockdown and fix the parameter scope alone.

R9's own scope is built and its suites are green (§17.1 to §17.3, §17.6). The two Lows (F83, F84) are logged; the
pass's documentation items were already fixed on the head it did not see.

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
| F11 | **Restated (R1's adversarial pass).** A request's input responses are handed to the handler as sent, not as a frozen copy: a copy reads them all at once, and the core reads them lazily (N1, N2; measured: two tests failed with the copy). A handler that reshapes them can keep its own call's refusal row from being written, or change what it names; the call is still refused | `transport/dispatch.ts` | Medium; fixed (R2) | Copy them when the request is read, hand the frozen copy, build the matcher from it (SYS-17, N1, N2) | Ruled: fix in R2. **Fixed** |
| F12 | On a seam-only node, edition code writes to the same stderr through the global console, so it can write a line that looks like a seam line. With an audit store, the store is the record | `node/start.ts` | limit, stated (NODE-6) | Keep stated: an operator who needs the record runs a store | No |
| F13 | The reach harness (`containment/harness.ts`) awaits a handler's value itself, outside dispatch, so SYS-17's read-once does not cover it | `containment/harness.ts` | limit, stated | Keep: the harness runs only in a process no node has locked down (NODE-3's limits), as a test tool | No |
| F14 | NODE-4's cost: a small buffer from a string allocates about 20 times slower; a call through the transport took about 3 to 20% longer (§9) | `node/lockdown.ts` | cost, measured | Keep: the alternative leaves credentials readable | Confirm |
| F15 | A kind of edition file whose run-time rules the supply boundary does not model reaches `process` after the lockdown, and from it every built-in module | `test/boundary/supply-boundary.ts`, `node/lockdown.ts` | Critical; fixed (R2), its install-shape remainder fixed by construction (R3, F21) | An allowlist of module kinds: refused statically (rule (h)) and at load (a hook the lockdown holds, checked at start) (NODE-7) | Ruled: fix in R2. **Fixed** (R3 closes the class, NODE-9) |
| F16 | A process-wide global reports other calls' request data, credentials included, to edition code | `node/lockdown.ts`, the supply boundary | High; fixed (R2) | The timeline's globals removed at load and named in the boundary; the global clock holds the clock alone; the core reads its own capture; the other process-wide globals swept (NODE-8) | Ruled: fix in R2. **Fixed** |
| F17 | A value the core hands a handler leads to the core's own state for the call: the handler can end its own call early, recorded as a timeout, or have a real timeout recorded as a disconnect. Only its own call | `transport/dispatch.ts`, `containment/own.ts` | Medium; fixed (R2) | A signal of the handler's own, aborted one way by dispatch, linked to no signal of the core's; the kind of the end is dispatch's own flag (SYS-18) | Ruled: fix in R2. **Fixed** |
| F18 | One edition's failure or busy work stops the process, or holds other calls past their limits; the calls in flight get no answer and no row, or a row that says `ok` | `node/start.ts`, `transport/server.ts`, `transport/dispatch.ts` | Medium; fixed (R2), the busy-work part stated | A last resort on the entry's process: every call in flight answered and recorded, the node's row, the store checkpointed, exit 1. A result past its limit is recorded as the limit's. Busy work stated as the in-process limit with its measured bound; a process per edition is the remedy (SYS-19) | Ruled: fix in R2. **Fixed**; busy work stated |
| F19 | A result's own code runs outside its call's context when the result is read, so a cage use from there is refused but recorded against the wrong actor | `transport/dispatch.ts` | Low; fixed (R2) | Read the result inside the call's context (SYS-17) | Ruled: fix if small. **Fixed** |
| F20 | Leads, not reproduced as harm: a few shared objects stay writable while nothing reads them, and some process-wide state is shared between editions (a channel between editions, no reach into the core); a result that is no object is recorded `ok` and answered 500 | `node/lockdown.ts`, `transport/dispatch.ts` | Low; handled (R2) | See §10: the shared objects frozen; the process-wide state stated in NODE-8's sweep; the no-object result recorded as what it is | Ruled: fix if trivial. **Handled** |
| F21 | **Stop (R2's adversarial pass).** On an install whose edition lies outside the dependency tree, a file of the edition that the supply boundary never reads still loads after the lockdown, and reaches `process`, the operator's files and other calls' credentials, through the real entry. Older than R2 (R1's head and `main` have it). A signed release tree does not load it: measured through the entry with the release check on, and the tree holds no link (RI-8) | `test/boundary/supply-boundary.ts`, `node/lockdown.ts` | High (Critical in effect, on that install shape); fixed (R3) | By construction (NODE-9): the node loads, of an edition, exactly the files the boundary's walk read, with the bytes hashed at start, on every install shape; everything else of an edition is refused at load | Ruled (after R2's stop): fix in R3, structurally, since F15 and F21 share a cause. **Fixed** |
| F22 | The static rule (h) reads one malformed shape of `package.json` otherwise than Node does, so it misjudges a file's kind; the load hook still refuses it | `test/boundary/supply-boundary.ts` | Low; fixed (R3) | Each `package.json` read with the strict reader: a key given twice is a finding (package-json at the root, an unreadable scope below it) | Ruled: ride along in R3. **Fixed** |
| F23 | The clock's function behind the global clock (NODE-8) was not frozen: a writable object every call reaches, a channel for edition data only (no core reader) | `node/lockdown.ts` | Low; fixed (R2) | Frozen with its object; a row | No; fixed |
| F24 | Leads, not reproduced: a difference between two readers of the same edition file (on F21's install shape only); and a window at start, before the entry installs the last resort, in which an edition's failure would end the process without it | the supply boundary; `node/cli.ts` | Low; fixed (R3) | The last resort installed by the entry before anything of the edition is imported, bound to the prepared node and then the running one; the transport answers 503 (`node-starting`) until it has started (SYS-19). The two-readers lead is closed: an edition's files load as JavaScript only (NODE-9) | Ruled: ride along in R3. **Fixed** |
| F25 | **R3's adversarial pass.** With the operator's setting that keeps install-link paths (a flag, in `NODE_OPTIONS` or on the command line, or its environment variable), a later import of a folder or linked edition follows its install link afresh, so a link retargeted after the walk by someone with write access to its directory leads to files the walk never read, which then run | `node/cli.ts`, NODE-9 | Medium; fixed (R3) | Refuse the setting at start, by every spelling (NODE-9), with a row | **Confirm:** a start refusal an operator who sets it will meet |
| F26 | Under the same setting, a listed module can be evaluated twice by a second spelling of its path; the bytes are the hashed ones | NODE-9 | Low; closed by F25's refusal | None beyond F25 | No; logged |
| F27 | NODE-9's text said a package `imports` map always lands on a file; it can land on a built-in, which the hook admits like any `node:` import (the boundary refuses the specifier statically) | `node/RULES.md` | Low; the text corrected (R3) | Stated as measured | No; logged |
| F28 | The static boundary admits a few import spellings that the node then refuses at load (a search or hash on a file, a value import of the core, a path through the process's own root), so such an edition passes the boundary and never starts. It fails closed | `test/boundary/supply-boundary.ts` | Low; open | Refuse the same spellings statically, so the two layers agree | No; logged |
| F29 | **Stop (R3's adversarial pass, measured by the builder).** Installing an edition the supply boundary admits can run code at install time, before any node exists, by a route the boundary's install-time rule does not read. Measured with the documented install command; the boundary reports no finding. Older than R3 | `test/boundary/supply-boundary.ts`, the documented install | High; fixed (R4) | Both, as ruled: the documented install runs no install-time code (RI-40), and the boundary refuses the route by an allowlist (rule (g)) | Ruled (R4) |
| F30 | Lead: on CI's Windows runner, Node spells a module path otherwise than the kernel's real path (a short name) with no setting at all, the condition behind F25. NODE-9 keys by the real path and held in CI's suite there; no route was reproduced | NODE-9 | Low; lead | Measure on Windows in the next adversarial pass | No; logged |
| F31 | NODE-9 admits every built-in at run time: what an edition's listed files may import of Node is the boundary's static rule, so the guarantee for a file holds where the boundary passed it | NODE-9 | ruled, built (R4) | Each edition and fixture declares its built-ins; the boundary and the node's hook each refuse an undeclared one, the node's set frozen at start (NODE-10). The release tests' fixtures that wrote files moved their writers into core modules | Ruled (R4) |
| F32 | **R4's first adversarial pass, on R4's unpushed head.** The first allowlist admitted values and files npm acts on at install: the core's peer by any spec, which let the edition name what npm installs as the core, and a file at the root that npm reads to decide what it installs. Measured with a plain install | rule (g) | High; fixed (R4) | The peer by an exact version only; every file at the root held to an allowlist | **Confirm:** found and fixed in the round, before any push, as part of R4-2's ruled scope |
| F33 | NODE-10's run-time layer holds imports; a function of `process` that hands out a built-in without an import is held by the boundary alone (rule (c)), as before R4. NODE-10's text said a gap in either layer is not a gap in both, which held only for imports | `node/RULES.md` | Low; the text narrowed (R4) | Stated as measured | No; logged |
| F34 | **Stop (R4's second adversarial pass, reproduced by the builder).** Installed by name from a registry, npm follows the registry's copy of an edition's fields, which the boundary never reads; an edition admitted from its own package can then be installed with other fields, a substitute for the core among them. Reproduced against a loopback registry with scripts disabled. The recipe's checked tarballs hold | rule (g), RI-40, the documented installs | High; closed (R5) | Ruled: R5, a class-level redesign of where installs come from. One checked bundle is the only install source, installed offline from its lockfile; start checks the installed tree against it, the check on and off (RI-41 to RI-43, §13) | Ruled (R5) |
| F35 | **R4's second pass.** An edition named as the core or as a package of the core's tree is installed in that package's place: measured with the release rules' install command (the core's dependency resolved to the edition) and with the teaching README's (the core replaced). The core imports its tree before the lockdown, so that code would run unlocked (read) | rule (g) | High; fixed (R4) | Refuse a name of the core's tree, read from the core's manifest and the lockfile | **Confirm:** fixed in the round |
| F36 | **R4's second pass.** An edition's root could hold an entry that npm turns into an install-time build when the package is published (a build file by a licence's name, or a directory by a build file's extension). Measured on a loopback registry: npm's build tooling ran and the install failed; no code of the edition's ran | rule (g) | Medium; fixed (R4) | Every root entry held to an allowlist: a directory by a plain name, anything else a walked file or a named kind | No; logged |
| F37 | **R4's second pass.** The exact-version pattern admitted a value npm reads as a tag (too large) or with a leading zero. Fails closed unless the core's own publisher adds such a tag | rule (g) | Low; fixed (R4) | Refuse a leading zero and an unsafe size | No; logged |
| F39 | **R4's third pass, on the fixes for F35 to F37.** The core's tree by name is read from the repository's lockfile, but the release rules' install command resolves the core's tree afresh, so a package an in-range upstream release adds to the tree is outside the list: an edition by that name is installed in its place. Reproduced by the builder against an honest loopback registry. Needs such an upstream release | rule (g), RI-40 | Medium; closed (R5) | Closed with F34: the tree is installed from the bundle's lockfile, never resolved, and start checks it (§13) | Ruled (R5) |
| F40 | **R4's third pass.** Three Lows on the name check: a `name` that is not a string skips it (the install then fails, and Node refuses such a package at start, so it fails closed, measured); the walk over the lockfile visits a name once and looks it up only beside its parent or at the top (latent: today's lockfile is flat); on the operator's own install, the operator's dependency key decides the slot, which no rule over the edition's package sees (a limit) | rule (g) | Low; closed (R5) | A name must be a string; the core's tree is read from every lockfile path; the operator's own dependency key is gone with the operator's own install (§13.1) | No; logged |
| F38 | **R4's passes.** The documented-install scan read a workflow's one-line commands only, Markdown only, and missed two spellings of the clean install; two spike programs' comments gave an install without the flag | `test/boundary/install-time.test.ts` | Low; fixed (R4) | The scan reads run blocks, the harness's and the spikes' programs, and both spellings; the comments carry the flag | No; logged |
| F41 | **R5, found by the builder before any push.** The first development-tree check recognised a development tree by what it was not (no install root), so a core copied or linked outside an install started with the check off and nothing checked | `release/start-check.ts` | Medium; fixed (R5) | The development tree named positively, as the repository's own workspace; every other core outside an install refused (RI-44), with tests of the hostile shapes | **Confirm:** found and fixed in the round, in R5's own code |
| F42 | **Stop (R5's adversarial pass, reproduced by the builder).** The development tree is recognised by its root's `package.json` (its name and workspaces), which a copy of the whole workspace carries too. Started from such a copy with the check off and no bundle, the node runs with its installed packages unchecked. Needs the launcher to choose the entry and set the check off | RI-44 | Medium; ruled (R7): stated as a limit of development mode | Recognise the workspace by more than a name it carries: its installed packages held to the repository's lockfile, or the edition resolved to a package of the same workspace; or rule that a launcher which starts a copy with the check off is inside the launcher's trust anchor (the gate's ruling of 2026-12-09) and state it as a limit. **R6:** the tree is now held to the lockfile it carries (RI-45), which a copy's writer also writes, so the copy is still not held to the repository (reproduced on R6's head). Open: what anchors the lockfile, or the ruling above. **R7 (the gate's ruling):** with the check off the tree has no anchor of its own, so this is a limit of development mode, which is no boundary; RI-44 to RI-46 are its drift diagnostics, and the mode is explicit and loud (RI-47) | Ruled (R7) |
| F43 | **R5's adversarial pass, reproduced by the builder.** A bundle written by hand could place the edition where a package of the core's tree installs, under that package's name, from a tarball that names itself otherwise. Rule (j) read names only from the tarballs, so it passed the bundle with no finding; installed as documented, the node started with the check off and on, and the edition's code ran when the core loaded that package, before the lockdown. Needs a bundle the bundle tool did not write | rule (j), RI-41 | High; fixed at the boundary (R5); the start side open | Fixed: rule (j) refuses an edition named as a package of the core's tree, and any installed package whose `package.json` names another package than its path installs. Open, for the gate: start holds the tree to the manifest, not the manifest's layout (F50). A start-side layer would refuse an edition whose name another installed package depends on, or hold the edition's directory to NODE-9 before it is admitted; both change start or the lockdown's order. **R6:** closed for the reproduced shape: start refuses an edition away from its own name's place, misnamed, or borne or declared by a package of the core's tree, the check off and on (RI-46). RI-46 holds the place and the name, not the bytes of the core's tree (F50) | Ruled (R6); closed |
| F44 | **R5, found by the builder.** npm's check for a newer npm asks the registry even with `--offline` (measured, npm 11.19.0) | the documented install | Low; fixed (R5) | `--no-update-notifier` on the documented install's command line; the network-off test logs every connect and lookup | No; logged |
| F45 | **R5, found by the builder.** A bundle's package path admitted a dot segment | `release/bundle.ts` | Low; fixed (R5) | The path pattern refuses one; both path checks tested, each with a row | No; logged |
| F47 | **R5's adversarial pass.** The exported in-process start (`startNodeFromEnv`) has no bundle check, and its `release-integrity-off` row says `development` for any tree, an installed one included. The launcher imported the edition before the call, so no check of the core's could come first; the harm is a row that misnames the tree | `node/start.ts` | Low; fixed (R7) | Fixed: the row names where the core lies and how the node started, and an installed core started in this process is refused, since only the entry holds an install to its bundle (RI-47) | **Confirm:** an edition's author who starts an installed core in process meets the refusal |
| F48 | **R5's adversarial pass.** RI-42 said every flag on the command line wins over any `.npmrc`; a setting the command line does not give can still change what npm installs (one that omits a kind of package, measured). Start refuses such a tree as `bundle-differs`, so it fails closed | RI-42 | Low; the text corrected (R5) | Stated as measured | No; logged |
| F49 | **R5's adversarial pass.** A lockfile entry's `bin` value is not read by rule (j); inert under `--no-bin-links` | rule (j) | Low; open | Drop `bin` from the bundle's lockfile fields, since a release links no bins | No; logged |
| F50 | **R5's adversarial pass, by reading.** Start compares the tree with the operator's manifest, which carries no mark that rule (j) passed it, so a bundle the boundary never checked starts if the tree is its own | RI-43 | Low; stated (R5) | Stated as a limit in release/RULES.md: running the boundary before installing is the recipe's step 2 | No; logged |
| F51 | A test of the audit row for a refused prompt asserts that no row holds any four characters of a fixed value; the rows also hold random digests, which can hold four of them by chance (seen once in R5's runs) | `test/transport/resources-prompts.test.ts` | Low; open, older than R5 | Use a value with a character no digest's alphabet has | No; logged |
| F52 | **Stop (R6's adversarial pass, reproduced by the builder).** RI-45 reads the pinned packages' directories, the workspaces' and the pinned packages' own dependency directories, and the top by declared names. Node's resolver searches further: four installs outside those places, each by a writer of the install alone (not the lockfile, not the core's source), started with the check off, and the planted code ran before the lockdown. RI-46's walk reads the same model, so it reads a package the resolver does not load | RI-45, RI-46 | Medium; ruled (R7): stated as a limit of development mode | For the gate: hold every directory on each package's resolution path as Node's resolver walks it, and require real directories where the lockfile has no link (which changes the deletion runner's and the tests' copies); or state RI-45 as a drift diagnostic with these limits. **R7 (the gate's ruling):** stated as a limit of development mode; RI-45 and RI-46 stay as its drift diagnostics, and the resolver-path extension is not built (RI-47) | Ruled (R7) |
| F53 | **R6's adversarial pass.** RI-46's text first said a bundle no boundary checked is held too. RI-46 holds the edition's place and name; the bytes of an installed tree are held to the operator's manifest only (F50) | RULES RI-46 | Low; fixed (R6) | The text says what RI-46 holds | No; logged |
| F54 | **R6's adversarial pass, by reading.** In a development tree, a schema worker replaced after start loads the tree again with no check; RI-45 runs at start only | RI-45, the schema pool | Low; stated (R7) | Stated with RI-45's limits, as a limit of development mode (RI-45, RI-47) | No; logged |
| F55 | **R6's adversarial pass, by reading.** Honest trees RI-45 would refuse: a configured npm cache (only npm's default is read); a tarball in a format whose header fields the reader takes differently from npm's extractor, or with an entry type npm extracts and the reader drops; a lockfile with a bundled dependency, an integrity other than SHA-512, a git dependency, or an install that omits development packages. None occurs in this repository | RI-45 | Low; open | Widen the reader to npm's extractor, or state the shapes it refuses | No; logged |
| F56 | **R6, found by the builder.** The F42 test copied a package where the tree it copied from held a link, so the copy was a link too, and the test's write reached the repository's own install (in the deletion runner's copy, and the worktree). RI-45 refused the tree that followed | `test/node/bundle.test.ts` | Low; fixed (R6) | The copy follows the link; the install was reinstalled | No; logged |
| F57 | **R6, found by the builder in CI.** RI-45 first listed the top of the install, where concurrent tests add and remove fixture packages, and refused a tree whose fixture vanished mid-read. It now reads the top by the names the lockfile declares, never by listing | RI-45 | Low; fixed (R6) | Fixed | No; logged |
| F58 | **R6, found by the builder.** RI-18 counted the verifier's modules as 22; the closure test lists 26 | RULES RI-18 | Low; fixed (R6) | The count is the test's | No; logged |
| F59 | **R6, CI's Windows leg.** The edition check names a package of the core's tree by its path below the root, which it reads by real path; where the root was given by a short name (a Windows temporary directory), the name fell back to the absolute path, and two tests that assert it failed | RI-46's message | Low; fixed (R6) | The root is tried as given and as its real path | No; logged |
| F60 | **R7's adversarial pass, reproduced by the builder.** `prepare`'s entry label is a public argument. A caller in the node's own process that passes it starts an installed core there with no bundle check, and its `development-mode` row reads as the entry's. The class is older: R6's argument was public too | RI-47, `node/start.ts` | Low; stated (R7) | Stated: on the in-process path the label and the installed-core refusal are what the caller declares, diagnostics of code already inside the node (RI-20). The entry and `start.ts` are separate modules, so no label the entry can pass is out of another importer's reach | **Confirm** |
| F61 | **R7's adversarial pass.** A caller that builds its own settings with the check off reaches development mode without the setting; the stderr line names the two settings as fixed text | RI-47, RI-20 | Low; stated (R7) | Stated: the one reader holds for the entry and for `captureSettings`; a caller that builds settings is code inside the node | **Confirm** |
| F62 | **R7's adversarial pass, reproduced by the builder.** `startNode` reads a prepared node by its properties, so an object `prepare` did not make serves with no row and no line, and `/health` reports whatever release it holds. Older than R7 | `node/start.ts`, RI-47 | Low; stated (R7) | Stated with F61. A brand check on `startNode` would close one door of a path that has others (the transport takes its release report from its caller) | **Confirm** |
| F63 | **R7's adversarial pass, reproduced by the builder.** The unit marker is overridden or unset by the unit's own environment settings, with node still the main process, and systemd before 248 sets no marker | RI-47 | Low; stated (R7) | RI-47 names both among what cannot be told apart; the README gives the version | No; logged |
| F64 | **The external red team, confirmed by the architect.** The supply check ran the edition it judged: the export check imported an edition whatever its static findings but one rule's, in a child with no lockdown, the caller's whole environment, the repository as its working directory and no time limit, so an edition's code ran as the operator before any rule had cleared it | rule (k), `test/boundary/supply-boundary.ts`, the child | Critical; fixed (R8) | No edition code runs while any finding stands; the export check runs the edition as a node would, locked down and through the load hook, from a copy in scratch outside any checkout, with an empty environment, its own working directory, no grant to write and a time limit; a bundle's core is judged by its bytes first | No; fixed |
| F65 | **The external red team, confirmed by the architect.** Rule (c) read an identifier in a class's heritage clause as a type, so a network global named only there passed the boundary, and the class handed it back at run time | rule (c), NODE-11 | High; fixed (R8) | The boundary reads every identifier as a reference but in the name positions it lists, tested over every value position against every forbidden name; the lockdown deletes the network globals, so either layer alone holds | No; fixed |
| F66 | **The external red team.** The export check had no time limit, so an edition that kept its import running held the check forever | rule (k) | Low; fixed (R8) | A time limit and a kill signal; the edition is refused at the limit | No; fixed |
| F67 | **R8's adversarial pass, reproduced by the builder.** After the lockdown the global object still holds, under a symbol key, the dispatcher the global `fetch` used, which opens a connection without it; it is created when the core's lockdown module loads, and the lockdown's check reads names only. An edition reaches it only through the global object, which also holds `process`, so it adds nothing to what that object already gives. The boundary refuses every name for the global object, and a reachability sweep from what an edition holds (about 16,000 objects, after the lockdown) found no route to it | NODE-11 | Low; stated (R8); **closed in R12** | R12: the premise "which also holds `process`" no longer stands, so the binding is closed, not stated. The lockdown deletes each configurable symbol-keyed binding of the global object but the tag, and gives each other one (Node's HTTP client keeps two, not configurable but writable) a frozen empty object, made read-only; its check refuses anything else (rows `lockdown-symbol-bindings`, `lockdown-verify-symbol-bindings`) | Fixed |
| F68 | **R8's adversarial pass.** A named pipe in an edition's source directory stops the static check before its export check's time limit applies: one named as a nested `package.json` is read and blocks; one under another name is skipped by the walk, and the copy into scratch then throws, which refuses the edition by exception rather than a finding. npm extracts no named pipe, so a bundle cannot carry one | rules (h), (k) | Low; fixed (R9) | The core's walk returns every entry that is neither a file, a directory nor a link; the boundary refuses each by name and reads nothing more, and the loader refuses the tree before it reads its `package.json` | No; fixed |
| F69 | **R8's adversarial pass.** The export check alone (`runExportCheck`), exported for the tests, does not check the edition's name itself: a name with dot segments copies outside its scratch directory. `checkEdition` runs it only after the static rules refuse such a name | rule (k), the tests' entry point | Low; fixed (R9) | The core's loader refuses a name npm would not install, whoever calls it; tested through the export check alone | No; fixed |
| F70 | **R8, found by the builder in the full check.** Suites that start a node in their own process called the global `fetch` after its lockdown, which R8 deletes | the tests | Low; fixed (R8) | Each such module keeps its own reference, taken when it loads; NODE-11 says so | No; fixed |
| F71 | **A further outside review of R8's head, confirmed by the architect.** An edition the boundary admitted defined an accessor on `Object.prototype` and read it through a name it never bound, which V8 resolves through the global object's prototype chain, so the accessor ran with the global object, and through it `process`, in reach. The node's lockdown freezes `Object.prototype` first, but `pin approve` imported the edition in the operator's process with no lockdown: R8's Critical class, a second road to edition code | NODE-12, rule (c), `pinning/cli.ts` | Critical; fixed (R9) | One function imports edition code; pin and the export check reach it only through the core's locked-down child loader, and a structural test holds every load site to FEEDBACK §17.0's list. Rule (c) refuses every name a file does not bind unless it is a permitted global, and writes to the built-ins | No; fixed |
| F72 | **The same review (RT8-2).** An entry that exports `then` makes its module namespace a thenable, so the import resolves to whatever that `then` chooses, not the edition's namespace | NODE-9, rule (c) | Medium; fixed (R9) | The one import requires a module namespace back; the boundary refuses a `then` export in any form. Stated limit: a `then` that resolves with another module's namespace passes the runtime check; the static rule refuses it, and without the boundary the export check sees the namespace the node takes | No; fixed |
| F73 | **The same review (RT8-3).** The export check's child could read any file, `/proc/<parent>/environ` included | NODE-12 | Low; fixed (R9), but see F79 | The child's read grant is its scratch install; a report that says it can read outside is refused. Node 24's permission model does not limit the network, stated in NODE-12's limits. A link the edition ships is followed by the permission model, so the read reaches outside through it (F79, open) | No; F79 |
| F74 | **The same review (RT8-4).** The list a definitions builder built was checked for its shape but not walked for controls, and a configuration schema's JSON-ness was judged by stringifying it, which runs its own `toJSON` | rule (k) | Low; fixed (R9) | The built list is walked as an exported one is; the schema is plain JSON by its structure | No; fixed |
| F75 | **The same review (RT8-5).** The boundary's command and pin printed an edition's own text as it came, so an escape sequence reached the operator's terminal | rule (k), pin | Low; fixed (R9) | Both escape control and format characters with release's `printable`; pin's own copy is gone | No; fixed |
| F76 | **R9, a decision.** The permitted globals are every own property of the global object after the lockdown except those that load code, reach the process or the global object, hide what they do, or reach another thread or process-wide state (about 110 names). The first-party editions use 23 of them | rule (c) | Low; decision-needed in R9; **narrowed (R10-5)** | The gate narrowed it: the list is the 22 names the first-party editions use (measured with the list emptied; R9 recorded 23, and R10's measurement of the same editions finds 22), and NODE-12 says how a name is added; every other is a finding, each removed name named by a test | No; ruled (R10) |
| F77 | **R9, a stated limit.** Rule (c)'s write check follows a write's target to a global by name, not through an alias (`const p = Object.getPrototypeOf({}); p.x = 1`) | rule (c) | Low; stated (R9); **narrowed in R10** | R10 follows a destructured or copied defining function, a comma, `call`, `apply`, spread arguments and a prototype through an instance (F82). A built-in held in a binding, an array or a parameter is still not followed; under the gate's clause it is Low, because a committed test imports each of eight such forms locked down and shows the write refused (`free-names.test.ts`, NODE-3) | No; logged |
| F78 | **R9, found by the builder.** The hostile teaching tests built each hostile edition's manifest by importing it into the test runner's own process, which ran the edition's load-time code there | `packages/teaching/test/hostile.ts` | Low; fixed (R9) | The manifest is built from the test's own copy of the tool | No; fixed |
| F79 | **R9's adversarial pass.** Pin's locked-down child loads an edition no check has read, so the edition can name `process`: it forged the child's report, reached the network, and read outside its copy through a shipped link, the operator's process environment included. No document orders the boundary check before pin | NODE-12, `node/edition-loader.ts`, `pinning/cli.ts` | High (Critical if pinning an unchecked edition is a supported flow); **fixed (R10-1)**: the loader runs the static rules on its copy and loads nothing while one finds anything, holds the child to the digests they read, and refuses links | Pin loads only an edition its checker has passed (the checker into the core, or a checked bundle only); the loader refuses links as it refuses special files; NODE-12 states the child as a second layer, not the edition's whole hold | **Yes** |
| F80 | **R9's adversarial pass.** `pin approve` shows a diff and writes a manifest built from two separate reads of the edition's live list, so an edition with no findings shows one and writes another | `node/edition-child.ts`, `pinning/cli.ts` | High; **fixed (R10-2)**: one plain copy, its hashed entries returned as data; the diff and the manifest are built from those | The child returns one manifest built from one plain copy; the parent computes the diff from the old and new manifests as data | **Yes** |
| F81 | **R9's adversarial pass.** Rule (c) binds a name in a parameter's default to a function declared in the body; V8 resolves it outside the function, so the global object's prototype chain answers it. Locked down it reaches the withheld globals, not the forbidden ones (each refused by name, measured) | rule (c) | Medium; **fixed (R10-3)**: a parameter's default resolves outside the body's names; nine function forms tested against V8 | Resolve a parameter's default in the parameter scope, which the body's declarations do not reach; matrix cases for each function form | **Yes** |
| F82 | **R9's adversarial pass.** Rule (c)'s write check misses a defining function reached indirectly, a prototype reached through an instance, and a built-in module's object (8 forms, rerun by the builder; **corrected in R10: 9 forms beside F77's alias**, counted from the pass's own probe) | rule (c) | Medium; **fixed (R10-4)**: 16 forms tested against V8, each refused; a binding's value is F77's limit | Follow those forms to their target and treat a built-in module's object as a global; or state the check as the lockdown's second layer (NODE-3 freezes each) | **Yes** |
| F83 | **R9's adversarial pass, reported, not rerun by the builder.** The structural test finds load sites by their spelling; the pass planted seven other spellings of a load and each passed it. Its sweep found none in the tree today | `test/node/one-door.test.ts` | Low; logged | Read the sites from the binder, as rule (c) does | No; logged |
| F84 | **R9's adversarial pass, confirming F72's stated limit.** A `then` that hands on a namespace of the edition's own passes the runtime check; the static rule refuses it | NODE-9 | Low; stated (R9) | As F72 | No; logged |
| F85 | **R10's adversarial pass, rerun by the builder.** Edition placement: the name of an edition the loader admits can put the edition's own files where the core's scratch copy resolves its dependencies, so edition code runs in the loader's child before the lockdown and outside the one import, unseen by the static rules. Shown: a forged report, and a pin of entries the edition does not define. No road to `process` was found; the permission model held. The release path refuses such names already (read, not run) | NODE-12, `node/edition-loader.ts` | High (Critical on F79's scale); **fixed in R11** | R11: the loader's two roots, and the name refused before anything is copied (§19.1); the class held by `test/boundary/placement.test.ts` | Fixed |
| F86 | **R10's adversarial pass, rerun by the builder.** The legacy `RegExp` statics (the last match and its parts, 19 accessors) are process-wide state the lockdown leaves settable and readable, and an edition reaches them without the name. Shown: a locked-down edition read the last match of the core's own route pattern, run after it loaded by the probe's code standing in for the core; a leak from the node's own serving path was not shown end to end, and a token was not shown to leak | NODE-3, rule (c) | Medium; **fixed in R11** | R11: the lockdown deletes every accessor of the constructor but the species getter, and its check refuses a process that keeps one (NODE-3) | Fixed |
| F87 | **R10's adversarial pass, rerun by the builder.** 29 more write forms pass rule (c): a computed member name, a destructuring assignment or computed key of a defining function, `__defineGetter__` by `call` or `apply` (its target is the first argument), a comma, `??`, `|| **Low (R11)**: the committed limit test shows the lockdown refusing each of the 29 exact forms | R11: the forms in `test/boundary/free-names.test.ts`'s limit test; rule (c)'s write check stated as writes it can name directly (NODE-12) | No; logged | Add the 27 exact forms to the committed limit test, or state the rule as writes named directly, the lockdown being the layer for every other form | **Yes** |
| F88 | **R10's adversarial pass.** An import with a query or a fragment passes the static rules and is refused by the load hook (fails closed); an edition's name is checked only after its files are copied into the scratch install | `node/edition-check.ts`, `node/edition-loader.ts` | Low; **fixed in R11** | R11: a relative import carrying a query string or a fragment is a finding (rule (b)); the name is judged before the copy (with F85) | Fixed |
| F89 | **R11's adversarial pass.** The core's tree had three definitions; the loader's name rule and rule (g) read required dependencies only, so an optional package of the tree was admitted as an edition's name (refused by RI-46 in the node's start; the loader's separate roots held) | `node/edition-check.ts`, `node/edition-loader.ts` | Low; **fixed in R11** | One name rule over every dependency map (§19.4) | Fixed |
| F90 | **R11's adversarial pass.** Rule (g) admitted a built-in's name and a `node_modules` segment the loader refused; both admitted a segment ending in a dot | `node/edition-check.ts` | Low; **fixed in R11** | The same one rule, refusing a segment ending in a dot or holding `~` too | Fixed |
| F91 | **R11's adversarial pass.** The release check's slot refusal stated a reason Node 24.21 does not bear out (the ES lookup searches such a directory; CommonJS skips it) | `release/digest.ts`, RI-3 | Low (text); **fixed in R11** | The measured reason, in the comment, message, test and rule | Fixed |
| F92 | **R11's adversarial pass.** In the node's own start RI-3 is the one layer against a `node_modules` slot, and neither the start nor the bundle tool reads the new name rule; a trailing dot on Windows is not measured | `release/tree-check.ts`, `release/bundle-tool.ts`, `node/names.ts` | Low (read, not run); **the readers fixed in R12** | The bundle tool and RI-46 read the one rule, which moves to `node/edition-name.ts` (§20.1). Separate roots for the entry wait on a later design ruling | Fixed (the readers) |
| F93 | **R11's adversarial pass.** The structural test naming the loader's start of its child matches the function's name, not its importers | `test/node/one-door.test.ts` | Low | Backlog | Open |
| F94 | **The third outside review of R11's head.** The static rules parsed a file that neither imports nor exports as a script, though Node runs it as a module, so the two read one file as different code and an edition hid a use of `process` from every rule; the lockdown left `process`, so it ran | `node/edition-check.ts` | **Critical** (architect confirmed); **fixed in R12** | Each file parsed in the module goal; a committed differential against V8 over the parse-goal class; the lockdown holds alone (F96) | Fixed |
| F95 | **The same review.** The node's own start ran no static rule: only an operator step nothing verifies put an edition under them | `node/cli.ts` | Medium; **fixed in R12** | The entry runs the rules over the edition as installed, ahead of the lockdown, refuses on any finding, and holds the import to their digests | Fixed |
| F96 | **The same review.** The lockdown left `process` and the process-wide globals on the global object, so any miss of rule (c), or a start that skipped the rules, was the whole process | `node/lockdown.ts` | Low; **fixed in R12** | The lockdown deletes them and closes the global object's symbol-keyed bindings; its check refuses a process that holds any | Fixed |
| F97 | **R12's adversarial pass.** The lockdown deletes `navigator` but keeps the `Navigator` interface, whose getters might hand out the process-wide lock manager | `node/lockdown.ts` | — | Measured: every getter brand-checks and throws on another receiver; the constructor is illegal, a subclass too (§20.4) | Refuted |
| F98 | **The same pass.** The deleted intrinsics are no longer reached by the deep freeze | `node/lockdown.ts` | Low (no road found) | A walk of everything reachable from the global object after the lockdown reaches none of them (§20.4) | Stated |
| F99 | **The same pass.** The bundle tool read the name rule against the core it runs from, not the core it bundles | `release/bundle-tool.ts` | Low; **fixed in R12** | It passes the bundled repository's core; no test tells the two apart (§20.4) | Fixed, not proven apart |
| F100 | **The same pass.** The format the rules judge reads a nested `package.json` the digests do not cover | `node/edition-check.ts` | Low (hardening) | The load hook refuses any format but a module, against the bytes the walk held (§20.4) | Stated |
| F101 | **The same pass.** The global object's symbol-keyed bindings are closed once, at the lockdown, and the global object is not frozen | `node/lockdown.ts` | Low (hardening) | Node's two bindings are made read-only and not configurable; freezing the global object stays NODE-11's open question (§20.4) | Stated |
| F102 | **The fourth outside review of R12's head (`CSR-WO-3004a`).** The cage handed a handler's own byte view to Node's asynchronous file and socket work, which keeps its address until the work runs. A handler that freed the memory meanwhile made the core read or write memory belonging to something else | `containment/cage.ts` | High; **fixed in CSR-WO-3004a** | Every byte native work is given is in a buffer the cage allocated: copy in when called, copy out once settled (SYS-20); the lockdown deletes the two methods that free memory at once (NODE-13) | Confirm the routes the copy alone closes (§21.1) |
| F103 | **The same review.** `stat` answered Node's own stat object, whose prototype every type check in the process reads, unfrozen; the core's error classes were unfrozen too | `containment/cage.ts`, `containment/systemd.ts` | Medium; **fixed in CSR-WO-3004a** | Frozen plain records and errors only; the cage's checks read mode bits; the lockdown freezes the stat prototypes and the core's errors (SYS-21, NODE-3) | Confirm the error classes (§21.1) |
| F104 | **The same review.** After the lockdown edition code can still add a name to the global object | `node/lockdown.ts` | Low | Stated with what was measured (NODE-11) | — |
| F105 | **The same review.** The node's start waits on the static rules for as long as they run | `node/cli.ts`, `node/edition-check.ts` | Low | Stated with what was measured (NODE-12) | — |
| F106 | **CSR-WO-3004a's adversarial pass; the round's stop.** With the static rules taken away, the lockdown alone left edition code a way to put its own memory under asynchronous work of Node's own that copies nothing (the compression streams), and to free it there, so Node read memory other objects owned by then. Measured after the lockdown, with forced collection | `node/lockdown.ts` | Medium; **fixed in CSR-WO-3004a** | The lockdown deletes the compression streams and classes every global it leaves fail-closed; an inventory measures each that takes bytes (NODE-13, §21.1) | Confirm what edition authors lose (§21.1) |
| F107 | **The same pass (hardening).** `handedError` passed any frozen error with a frozen prototype through uncopied, not only the core's refusal classes | `containment/own.ts` | Low (hardening); **fixed in CSR-WO-3004a** | Pass through by prototype identity (`handedClass`) | — |
| F108 | **The same pass (hardening).** The facade's six methods did not convert what the revocation hook throws | `containment/facade.ts` | Low (hardening); **fixed in CSR-WO-3004a** | `heard` converts the hook's throw | — |
| F109 | **CSR-WO-3004a's second pass (hardening).** The operation's settle and the step queue's start call the revocation hook in a promise callback with no catch: a hook that threw there would leave the handler's promise unsettled. The hook is the core's audit writer, which does not throw; both lines predate the round (by blame) | `containment/cage.ts` | Low (hardening); **fixed in CSR-WO-3004a round 2** | Converted where the operation or the step settles, the handle still shut (§22.1) | — |
| F110 | **CSR-WO-3004a's third pass.** The inventory counted a probe whose plain call answered nothing as measured; two did | `test/node/native-bytes.test.ts` | Low; **fixed in CSR-WO-3004a** | A probe that only refuses fails the inventory | — |
| F111 | **The same pass.** The fail-closed check read the global object's own names only | `node/lockdown.ts` | Low; **fixed in CSR-WO-3004a** | The prototypes and the self names are held too | — |
| F112 | **The same pass.** The measurement cannot tell a `view-only` reader from a native one whose JavaScript refuses a detached view | `test/node/native-bytes.test.ts` | Low | Stated (NODE-13): the class rests on the web streams being JavaScript, assumed | Whether the stated assumption is enough |
| F113 | **The same pass.** WebCrypto was measured on three byte parameters, and the limit misdescribed the rest | `node/RULES.md` | Low; **fixed in CSR-WO-3004a** | Every byte parameter measured; other algorithms stated as assumed | — |
| F114 | **The fifth outside review of PR 168's head.** A connection's close resolved with what its shut step returned, and a socket's destroy returns the live socket, so a handler held Node's socket: it could reconnect outside its domain and reach the stream-handle prototypes every connection shares | `containment/cage.ts` | Critical; **fixed in CSR-WO-3004a round 2** | Every close settles with nothing; one gate on every value the cage hands (SYS-22); the lockdown freezes the stream-handle prototypes (NODE-3) | — |
| F115 | **The same review.** Prototypes reachable only from instances of the permitted globals' classes were left unfrozen | `node/lockdown.ts` | Low; **fixed in CSR-WO-3004a round 2** | The lockdown freezes what the instances lead to; a committed sweep of the test's own checks it (NODE-3) | — |
| F116 | **Round 2's change review.** A service effect supplied to the core's own cage answers a handle the core did not mint, so it is withheld, and the package exports no mint; only tests that stub a service meet it | `containment/cage.ts` | Low; a regression from round 2 | Stated (SYS-22); not fixed, as a mint outside the core moves the gate's trust anchor | Whether the narrowed rule's "regression from round 2" stops the round on this one (§22.4) |
| F117 | **The sixth outside review of PR 168's head.** Appends from several calls to one file interleaved: the cage wrote each in steps of 64 KiB, and other calls' steps landed between them | `containment/cage.ts` | Medium; **fixed in CSR-WO-3004a round 3** | On a file opened for append each write is one native write, bounded before it starts; a short one fails the call with its own row (SYS-14) | The bound: a constant, the default body cap (§23.1) |
| F118 | **The same review.** A close, and the call's end, waited for the step in flight, not the operation: an unawaited `writeFile` or long `read` lost its later steps | `containment/cage.ts` | Low; **fixed in CSR-WO-3004a round 3** | A file's operation is counted from its call to its last step (SYS-14) | — |
| F119 | **The same review.** A connection's `read` answered a plain `Uint8Array`, a file's `readFile` a `Buffer` | `containment/cage.ts` | Low; **fixed in CSR-WO-3004a round 3** | Both `Buffer`s the cage made (SYS-20) | — |
| F120 | **The same review.** A reply refused for its size had a tool-call row reading `ok` | `transport/dispatch.ts` | Info; **fixed in CSR-WO-3004a round 3** | The row is written once the reply is measured (AU-5) | — |
| F121 | **The same review.** Handed errors are frozen, which edition authors were not told | `containment/RULES.md` | Info; **stated in CSR-WO-3004a round 3** | The notes for edition authors: wrap, never mutate | — |
| F122 | **Round 3's own pass.** A result refused for its shape after its handler answered keeps an `ok` row | `transport/dispatch.ts` | Info; older than round 3 | Backlog | — |
| F123 | **Round 3's change review.** An append still running at its call's limit whose write was short has no `cage-short-write` row; the limit's `handler-timeout` and the node's `cage-revoked` are its rows | `containment/cage.ts` | Low | Stated (SYS-14) | — |
| F124 | **The same review.** A refused reach in the same call dropped the `cage-short-write` rows | `transport/dispatch.ts` | Low; **fixed in CSR-WO-3004a round 3** | The rows are written before the outcome is chosen | — |
| F125 | **The same review.** A short append decided the call before its limit, so the handler's signal was not aborted at the limit | `transport/dispatch.ts` | Low; **fixed in CSR-WO-3004a round 3** | The limit and the node's stop keep their outcome | — |
| F126 | **The same review.** libuv finishes a `write(2)` the kernel took in part with a second one, between which another append could land, unreported | `containment/cage.ts` | Low | Stated (SYS-14): the guarantee holds for a write the kernel takes whole, as with Node's own handle | — |
| F127 | **The same review.** A refused reach decides a call before its limit, so a call that reached a refused reach and then its limit does not abort its handler's signal | `transport/dispatch.ts` | Low; older than round 3 | Backlog | — |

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
- **Built-in modules and late code** (restated by R1's pass, §9, for the code the boundary models; since R2 for every
  kind the boundary reads and on a release tree, NODE-7, with F21 open; abort forgery closed by SYS-18):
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
The PR is not merged: R2's head is parked for the gate, and the external red team runs first.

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
§5's closed list. The builder reproduced every finding below on R1's head. Reproductions stay private until the fixes
merge.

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
| No route to `process` from the global graph | holds for the code the boundary models; open through F15 (closed in R2) |
| Abort forgery | open (F17, closed in R2) |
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


## 10. R2: the fix round on R1's stop

### 10.1 What was built

| Item | Class | Built | Rule |
|---|---|---|---|
| R2-1 (F15) | a kind of edition file the supply boundary does not model | **An allowlist.** Statically, rule (h): every file the boundary reads, every relative import target, the `main` entry and every exports target is judged by the kind Node would load it as (its extension, the nearest `package.json`'s `type` inside the edition, a file's first bytes) and refused (`module-kind`) unless it is an ES module; a kind Node decides by syntax is refused too. At load: before the freeze, the lockdown registers a load hook that refuses every module whose format is neither an ES module nor a built-in, and the start check tries one it must refuse. **Where the hook sits, measured:** after the release listing check and before the edition's import, on what Node resolves for each import, links followed; it sees a `require` too. **On a verified release, measured:** the release's own hooks are registered first, so the core's runs before them on each module and hands on to them; a listed, signed module of another kind passes the release check and is refused at load before it runs. **A regression R2 found in its own code:** the first R2 head (`1d858f8`) refused every verified start, because the start check's probe met the release's refusal of unlisted modules before the core's hook. The deletion baseline found it (the build tree's compiled output was stale, so the local suite had run R1's); the probe is now resolved and judged by the core's hook alone (`51199b1`), with a test on a signed tree and a row. A module Node already holds is not loaded again, so the hook never sees what was loaded before the lockdown (stated). One install shape stays open (F21) | NODE-7 |
| R2-2 (F16) | a global that exposes the whole process's request timeline | The timeline's globals deleted before the freeze; the global clock replaced by a frozen object holding the clock alone; the core's clocks read their own capture; the boundary names the same globals (a labelled layer); the start check refuses a start where any is left. **The sweep:** every global name left after the lockdown, listed and measured, each kept with its reason in NODE-8 (process-wide registries the core never writes, platform constants, frozen objects, values that hold only what an edition gave them) | NODE-8 |
| R2-3 (F17) | a value handed to a handler that leads to the core's state for its call | A fresh signal per call from a controller only dispatch holds, aborted one way at the limit, at a disconnect and at the node's stop; dispatch never listens to it or reads it. The kind of the end is dispatch's own flag. **Measured:** a frozen signal can never abort, so the handler's own signal is fresh and unlinked, not frozen | SYS-18 |
| R2-4 (F11) | input responses read again after the handler | Copied when the request is read, ahead of the gate and the handler; the handler is handed the frozen copy; a primitive's matcher is built from it once. N1 and N2 restated, their limits kept: one pass each over what the body cap bounds, now for every request that carries them | SYS-17, N1, N2 |
| R2-5 (F18) | one edition's failure or busy work and the calls in flight | **The last resort,** installed by the entry on its own process for an uncaught exception or an unhandled rejection, run once: no new request is taken; every running call is ended through its own path, with its `handler-crashed` and `tool-call` rows and a 503; a request still open after a one-second grace is answered 503 with its `http-refused` row; the node's `node-last-resort` row names the class; the store is closed under a checkpoint; exit 1. A five-second deadline exits whatever is pending. **Busy work,** stated as the in-process limit: a result that settles past its limit is recorded and answered as the limit's, on the core's clock | SYS-19 |
| R2-6 | F19; F20's leads | F19: the result is read inside its call's context. F20: the timer handles' shared methods and the formatter's stylize functions frozen; the process-wide state between editions stated in NODE-8's sweep; a result that is no object recorded as `handler-result` with its row, not `ok` (the answer is the 500 it was). F23, from R2's own pass: the clock's function frozen | SYS-17, NODE-5, NODE-6, NODE-8 |

**Measured, busy work (Node v24.21.0, the build host, three runs).** A call in flight with a one-second limit, held by
1.5 s of another call's busy work, was answered at 1,508 ms each time, about 8 ms after the busy work ended, as
`handler-timeout`, and the busy call too. A loop that never ends holds the node until something outside the process
ends it; a process per edition is the remedy, for the roadmap.

### 10.2 Tests and red-proofs

Each red-proof is edition code the supply boundary admits, or a run of the real entry. The route tests and the
input-response tests were run on R1's head (`abfa6b1`) and are red there by their own assertions. The module-kind,
start-check and last-resort tests call what R2 added, so on R1's head they cannot load; each is proven by its
deletion rows (§10.3). The NODE-7 reproduction was also run against R1's lockdown directly: it loaded and reached
`process`. Against R2's it is refused before it runs.
- **NODE-7** (`test/node/module-kinds.test.ts`): eight edition layouts, one per kind the boundary does not model, the
  reproduction among them. The static layer refuses each by the rule that reads its kind; after the lockdown, the
  load layer refuses to import each before any of it runs. The boundary's reading of each file's kind is held to
  the format Node itself reports for it. The start check's refusal (a hook that holds nothing) is proven in a fresh
  process (`test/node/lockdown.test.ts`).
- **NODE-8** (`test/node/edition-routes.test.ts`): on R1's head the global clock exposed the whole timeline; now it
  holds `now` and `timeOrigin` alone, and an edition's reader of the timeline, run across another principal's call,
  reads nothing. The start check's two refusals are proven in fresh processes.
- **SYS-18:** an abort forged on everything reachable from the handler's signal ended the call at once on R1's head
  (2 ms against a 300 ms limit); now nothing of the core's is reachable and the call ends at its limit. Marking every
  reachable signal as aborted had a timeout recorded as a disconnect; now it is recorded as the timeout it was. An
  honest handler still sees its own call end at the limit.
- **SYS-17, N1, N2** (`test/transport/resources-prompts.test.ts`): a prompt and a tool each try to reshape the input
  responses they hold (a cycle, a deletion, a getter); on R1's head each took, now each throws, and the refusal row
  and what it names are unchanged. The matcher reads them once, at build.
- **SYS-19** (`test/node/last-resort.test.ts`): the real entry, an installed edition and a store. An edition's failure
  in a timer, and its unhandled rejection, each outside any call, with another principal's call running: that call is
  answered 503, its rows say `handler-crashed`, the node's row names the class, the store verifies with every row
  under a checkpoint, and the process exits 1. The transport's stop answers a request still reading its body after
  the grace, with its row. The busy-work case (`edition-routes.test.ts`) was recorded `ok` on R1's head; now both
  calls are the limit's.
- **F19:** a result whose serialization uses the cage was recorded as the node's foreign use and answered `ok` on
  R1's head; now it is the call's own refused reach. **F20, F23:** the freezes are proven in a fresh process, and a
  result that is no object has its `handler-result` rows.
- **NODE-7 on a verified release** (`test/node/release-start.test.ts`): a signed tree whose edition imports a listed
  module of another kind starts its release check, passes it, and is refused at load by NODE-7, and the module never
  runs. Every verified start in that file is also the regression's proof.

The tests R2 changed keep their assertions: the old N1/N2 test (lazy reading) is replaced by the two above, and the
audit emitters' source-text key follows the matcher's new name.

### 10.3 Deletion rows

`controls.json` went from 1,013 to 1,032 rows: 20 added, 1 retired and 1 rewritten, with 6 exemptions added.
- **Added:**
  - module kinds, statically and at load, the start check and its probe on a verified release (NODE-7: 4);
  - the timeline, its check, the boundary's copy of its names, and the clock's function (NODE-8: 4);
  - the handed signal (SYS-18: 1);
  - the input copy (SYS-17, N1: 1);
  - the settle-time limit, the stop of each running call, the stop's grace, and the last resort's three steps (SYS-19: 6);
  - F19, F20's two freezes and the no-object row (4).
- **Rewritten:** the old lazy-walk row is now the matcher's read-once row (N2), with its own stub.
- **Retired:** the combined-signal row, whose mechanism R2 removed. Its capture of the controller is now an exemption
  with its reason.
- **Exempt:** the five layers R2 labelled `belt-and-suspenders:` (the disconnect flag, the stopping refusals in the
  server and dispatch, the two answered-request checks), and the core's clocks on their own capture. Each was verified
  green with its stub applied, the six together, over the node, transport, binding and auth-transport suites.
- **Regenerated:** 31 stubs on R2's changed files.
- **Run, ids compared:**
  - Every row on a file R2 changed, or naming a test R2 changed: 280 rows in six streams. 264 were red by their own
    assertion. The other 16, all on the release start, printed no verdict, because their baseline failed on the
    unpatched tree: R2's first head refused every verified start (§10.1).
  - After that fix, every row on the two files it changed, or naming a test changed since, the 16 release rows, the
    new rows, and the last-resort rows in one stream (their test installs an edition at one fixed path): 137 rows,
    each red by its own assertion.
- The coverage detector passes, 21 of 21.

### 10.4 Adversarial pass on R2

A fresh subagent, with no part in writing R2, played a hostile edition against R2's head, in a worktree of its own.
Every probe was edition code the supply boundary admits, run after `lockDown()` under the code-from-strings flag, and
its strongest through the real entry. It re-checked §5's and §9.2's closed lists. It tried every way to run code the
boundary never reads: other kinds of module, loader hooks, `require` from data files, package fields, nested packages,
symlinks, the module cache and the release listing. The builder reproduced each finding below on R2's head. Reproductions stay
private until the fixes merge.

**Found:**
- **F21 (High), the stop:** a file of the edition that the boundary never reads still loads, on an install whose edition lies
  outside the dependency tree. The builder reproduced the boundary's silence, the load after the
  lockdown, and the run through the entry from source and as built. That run read the operator's audit key file and
  another principal's credentials. A signed release tree does not load it: measured through the entry with the release check on, and the tree holds no link (RI-8). Older than R2.
- **F22 (Low):** the static rule misreads one malformed shape of `package.json`; the hook refuses it at load.
- **F23 (Low), in R2's own code:** the clock's function not frozen. Fixed, with a row.
- **F24 (leads):** two readers of one edition file that differ, on F21's install shape; a window at start before the
  last resort is installed.

**R2's fixes held,** for the files the boundary reads:
- **Module kinds:** every other kind (and every route to it) was refused statically or at load:
  - CommonJS, JSON (by either form of import), WebAssembly, the TypeScript CommonJS kinds and unknown extensions;
  - a nested package's type;
  - every package field and condition;
  - entries without a relative path, and directory entries;
  - every symlink in the tree.

  The hook cannot be reached or removed without `process`.
- **The globals:** 128 globals were listed after the lockdown, and the timeline's classes are gone. A crawl of
  all that each global leads to, getters' results included, found no route to `process` or to a module
  loader. The process-wide registries carry only an edition's own data.
- **The handler's signal and context:** nothing of the core's is reachable from them.
- **The input copy and its matcher:** linear in the body cap.
- **The last resort:**
  - it stays installed and absorbs a second failure;
  - its deadline is captured;
  - no row can land after the store's checkpoint;
  - only a call that did not fail can be recorded `ok`.
- **F19 and F20:** hold.

**§5's and §9.2's closed lists, re-checked** (for the files the boundary reads; F21's install shape hands an edition
`process`):

| Item | Result |
|---|---|
| A shared prototype written, or an override setter called on a shared object | holds |
| No route to `process` from the global graph | holds |
| Code from strings | holds |
| The timer facade; the formatter | hold |
| The global clock | held but for its function, which was not frozen (F23, fixed) |
| `import()`, `import.meta`, `data:` and `#` imports refused statically | holds (read in the code) |
| The `path` and `url` modules, the stack-trace hooks, abort forgery, finalization callbacks, memory reuse | hold by their red-proofs at this head, not re-probed |
| WebAssembly gives nothing | holds |

**Not tested by the pass:** a module-kind probe with release integrity on. The builder then measured two: the case
in §10.2, and F21's on a signed tree, where the release check passed and the file never ran (the probe was not kept).
Also not tested: case-insensitive file systems, and Windows.

### 10.5 Reduction pass (diff)

`Reduction pass (diff): nothing removed under the stop · 0 duplicates removed · 0 dead paths removed · 6 protected kept · 4 findings below`

A fresh read-only subagent read R2's source and test diff and grepped every new export. The builder checked each claim.
Under the stop, nothing on the security path was edited for size: each edit there would need its rows rerun on a head
that is going back to the gate anyway. All four go to the next round.
- **Dead line (confirmed):** in `dispatch.ts`, the stop's removal on the path where a steered timer ends the call. The
  stop is registered only after that path returns, so the removal never has anything to remove. 1 line.
- **Unused API:** `installLastResort` returns a remover and takes an exit function that nothing in the repository uses
  (the test runs the real entry). About 7 lines, and a smaller export.
- **Unlabelled duplicate:** the supply boundary judges a file's kind when it reads the file, and again at an import
  site and at an entry that point to a read file. The later two only add where the file was reached from to the
  message. About 5 lines; it may be wanted for the message, so it is for the owner to keep, label or drop.
- **Unused exports:** the stop's grace and the last resort's deadline constants are exported, and only their own
  files read them. No lines saved.
- **Verified live:** every new lockdown helper; the single list of module kinds (the boundary imports the lockdown's);
  the timeline list and the clock; the handed signal (nothing of the retired combined signal is left); every new
  export of the route probe and the timeline probe.
- **Protected:** the stopping refusals in the server and in dispatch, the answered-request checks, the disconnect
  flag, and the boundary's copy of the timeline names.

### 10.6 Gates

**On the parked head:**
- `node scripts/check.mjs` in a capped scope: 22 steps, each exited 0. The suite passed 2,016 tests in 131 files, with 7
  skipped as declared, on a freshly built tree. The coverage detector passed 21 of 21.
- Every row on a file R2 changed is red by its own assertion, ids compared (§10.3).
- The leak gate is clean on the tree and the history. No commit message or changed file names a host, a person or a
  credential. The overlap check against the private notes and the pass's report finds no shared run in R2's new text.

**Lesson:** a suite run over a stale build tree tests the old build. The release tests run the compiled output, and
R2's first head passed the local suite while it refused every verified start. The deletion baseline builds its own
copy, which is why it caught the regression. A local gate now means `check.mjs`, which builds first.


## 11. R3: the construction, on R2's stop

### 11.1 What was built

| Item | Class | Built | Rule |
|---|---|---|---|
| F21 (with F15) | a file of an edition that the boundary never checked, loaded after the lockdown | **The list.** One walk of the edition (`node/edition-files.ts`), which the supply boundary imports and reads. At start, before the lockdown, the entry finds the edition where Node's resolver finds it, takes its root by the kernel's real path, walks it and hashes each file; the list is the core's, frozen, never taken from the edition. **The hook.** The lockdown's load hook holds the admitted list: a module under the root is on the list, with no search or hash, loads as a JavaScript ES module, with the hashed bytes; an import from one of the edition's files lands on its own list or on a built-in. **The import.** The core admits the list, proves the hook holds it (a file of the edition no walk reads must be refused), resolves the edition as Node does, refuses unless its entry is on the list, and imports it. **The agreement.** On a verified release every file of the list must be in the signed listing with the same bytes, or start is refused (`edition-unlisted`). | NODE-9; NODE-2's note; RI-32 |
| F22 | the boundary reading a package's fields otherwise than Node | Each `package.json` read with the strict reader (a key given twice is a finding); every entry condition but `types` judged | NODE-7's limits |
| F24 | the start window; two readers of one file | The last resort installed by the entry before the edition is imported and bound as the node grows: while it starts, it writes the node's row, closes the store and exits 1; the transport answers 503 (`node-starting`) to a request that reaches it before it has started. An edition's files load as JavaScript only, so its code has one reader | SYS-19; NODE-9 |
| F25 (R3's pass) | a setting under which a later import follows an install link afresh | Refused at start by every spelling | NODE-9 |

**Built-ins and the core's own tree keep their own rules**, stated in NODE-9: the hook does not refuse a built-in
(the boundary's static rules hold for every file the node runs of an edition, since the list is what loads); the core's
modules and dependencies keep NODE-7's kinds, and on a verified release RI-32 and RI-33.

**Measured cost.** Walking and hashing the teaching edition's 16 files took 0.3 to 1.1 ms (seven runs, the build host).

**Routes closed or stated (NODE-9).** Measured: module-loading flags and `NODE_OPTIONS` (refused at start, as before);
a data file and `require` (no `require` in an ES module, every other kind refused); a package `imports` map (a file,
judged, or a built-in, F27); a setting that keeps link paths (refused, F25). By reading, not measured: a worker or a
loader of the edition's own (needs a built-in the boundary refuses, in a file on the list); the core's schema worker (it
loads core files only and is handed edition schemas as data).

**The cost of the agreement.** A tree written between the release check and the walk refuses start (`edition-unlisted`,
tested through the entry with a signed core module that writes an edition file in that window). A release refuses every
file it does not list (RI-9), so a tree at rest always agrees; the disagreement is the window, and it fails closed.

**Changed expectation.** Two of the P1 gate's four hostile variants, whose code lies where the walk does not read, are now
refused at start under either pin setting, before the pin gate is reached; the test says so, and the other two variants
still reach the pin gate's refusal.

### 11.2 Tests and red-proofs

New: `test/node/edition-files.test.ts` (12 tests); two in `test/node/last-resort.test.ts` (F24); three in
`test/boundary/supply-boundary.test.ts` (F22, the entry conditions); two in `test/node/release-start.test.ts` (NODE-9 on a
signed release, and the agreement through the entry); the P1 gate's hostile variants restated (§11.1).
- **Started by clearseal-node, for every install shape** (the dependency tree, a folder, a linked install, the source tree):
  an entry, an import and a file outside the edition that the walk did not read; code from no file; a file named with a
  search; a file of another reader's kind. Each is refused at start, before it runs, and a clean edition starts. On a
  signed release with the check on, a listed and signed file the walk does not read is refused at load, after the check.
- **The hook fed** an empty list, another edition's list, and the right paths with other digests: each refused; its own
  list loads the edition. Without the lockdown's hook, the import is refused. A signed listing that disagrees refuses.
- **After the walk:** a file changed (same path, new bytes) and a file added (a new path the entry imports): each refused
  at load, and neither ran.
- **F24:** an edition's failure while the node starts is the last resort's (its row, the store checkpointed, exit 1); a
  call that reaches the transport before it has started is answered 503 and tallied, and no handler runs.
- **F25:** the setting that keeps link paths is refused at start by flag, by `NODE_OPTIONS` and by the environment.

**Run on R2's parked head:** the boundary's three tests, the four install-shape tests, the two F24 tests and the
signed-release test each failed by their own assertion (the edition loaded, the node started, or the row was missing).
The three tests that drive the hook from a child process failed because the module they import does not exist on R2's
head, which proves nothing about behaviour; their deletion rows prove each check (§11.3). The cases added after that run
(code from no file, a search, another reader's kind, the no-hook test, F25's) are proved by their rows too; F25's route
was reproduced on R3's first commit by the pass's probe.

### 11.3 Deletion rows

`controls.json` went from 1,032 to 1,050 rows: 20 added, 2 of them retired before the commit, with 1 exemption added.
- **Added (18 kept):**
  - NODE-9: the list is the walk's; at resolution, a file off the list, an import that leaves its own list, an import
    of no file, a search or hash; at load, the kind and the bytes; the hook's two seams in the lockdown; the probe; the
    entry on the list; the signed agreement, in the import and in the entry's wiring; the refusal of preserved links
    (14);
  - SYS-19: the prepared node's last resort, and the refusal before the transport has started (2);
  - the strict reader of `package.json`, and the entry conditions (2).
- **Retired before the commit:** two rows whose stubs stayed green, each a layer that looked like it only restated the
  refusal of the layer beside it (§11.5). One layer is removed. The other is restored, exempt (below): CI's Windows
  suite showed it is needed where a path is spelled two ways.
- **Rewritten:** the last resort's install row follows the install to the entry; the boundary's two walk rows touch
  the shared walk.
- **Exempt:** the judgement of a file URL named outright ahead of a verified release's own hooks: it differs from the
  judgement after resolution only where Node spells the release root otherwise than the kernel's real path (a Windows
  runner's short temporary name), and the deletion job runs on Linux, where its stub stays green. Removing it failed
  every verified start in CI's Windows suite. (The entry's wiring of the release listing into the agreement was first
  exempt as undrivable; it is driven through the entry after all, and has its row.) A disagreement needs the tree written
  between the release check and the walk, in one start, which no test drives deterministically; the check itself has
  its row through the import with a listing that disagrees.
- **Regenerated:** 9 stubs on R3's changed files; two new stubs rewritten so their copy builds.
- **Run, ids compared** (the rows that use the last resort's or the edition tests' fixed install paths in one stream):
  - every row on a file R3 changed, or naming a test it changed: 215 rows in six streams. 211 were red by their own
    assertion. Of the other four, one test carried the edition's own failure text in its assertion message, so the
    runner could not tell its failure from the edition's (the test now prints it instead); one stub did not build; and
    two were the retired rows above;
  - after the fix for F25 and those changes, every row on the changed files or naming the changed tests: 73 rows, each
    red by its own assertion;
  - after the reduction pass, every row on the four files it changed: 89 rows, each red by its own assertion;
  - after the layer was restored, every row on the lockdown: 31 rows, each red by its own assertion;
  - after the agreement's test through the entry, every row naming the release test, and its own: 31 rows, each red by
    its own assertion.
- The coverage detector passes, 21 of 21.

### 11.4 Adversarial pass on R3

A fresh subagent (Opus, for judgement), in a worktree of its own at R3's first commit, attacked the construction
through the real entry: path spellings, case and Unicode, links swapped and hard links, the process's own file
descriptors and root, the walk-to-load window, data files reaching a loader, a second edition, the core and its
dependencies as a stepping stone, the probe, the start window. Its probes bound loopback only. The builder reproduced
its one finding above Low before acting on it.
- **F25, Medium, fixed:** under the operator's setting that keeps install-link paths, a later import of a folder or
  linked edition follows its link afresh; a link retargeted after the walk (which takes write access to the link's
  directory) leads to a file the walk never read, which ran. Reproduced by the builder: by flag, by environment, and on
  the linked shape; without the setting it was refused every time. A static-import race showed the same, a few starts
  in sixty, and none without the setting. Now refused at start by every spelling, with a test and a row.
- **F26, Low:** under the same setting, a listed module can be evaluated twice; its bytes are the hashed ones. Closed by
  F25's refusal.
- **F27, Low:** NODE-9's sentence on a package `imports` map was wrong (it can land on a built-in); corrected.
- **F28, Low, open:** a few import spellings pass the static boundary and are refused by the node at load; the edition
  then never starts. Logged.
- **F29, High, the stop:** the pass named a lead outside the construction, at install time. The builder measured it: an
  edition the boundary admits can run code when it is installed with the documented command, by a route the
  boundary's install-time rule does not read. Older than R3. Open, with the gate's question (§1).
- **F30, lead:** on CI's Windows runner Node spells a module path otherwise than the kernel's real path with no setting
  (F25's condition); NODE-9 held there in CI's suite. Logged.
- **Held, measured:** every path spelling, case and normalization variant, and descriptor or root path the pass tried
  was refused or loaded the one listed module; a link to outside was refused, a hard link inside is a listed and
  hashed file; on every shape, a file changed, added or swapped for a link after the walk was refused at a later import;
  every other kind, data file, `imports` target off the list, self-reference and import of the core was refused; the
  link race without the setting started none of sixty. **Held, by reading:** the core's schema worker loads core files
  only and is handed schemas as data; no edition file is imported before its list is admitted; the probe can only be
  satisfied by the core's own refusal; every refusal of the hook reaches the import as a failure.

One new High (F29), outside the construction: R3 stops with the gate's question.

### 11.5 Reduction pass (diff)

`Reduction pass (diff): −4 net · 2 duplicates removed · 3 dead paths removed · 0 protected kept · 5 findings below`

Two layers were found by the deletion rows: their stubs stayed green, because the layer beside each refused the same
loads with the same message (a named rethrow of a resolution refusal; a judgement of a file URL before its
resolution). Both were removed, and the tests now assert the refusal's message rather than its class. **The second
removal was wrong:** CI's Windows suite then refused every verified start. There a runner's temporary directory is
spelled with a short name, so a verified release's own hooks, which run inside the resolver, refused the edition
check's probe before NODE-9 could. The layer is restored, with that reason at the site and in NODE-9, and exempt
(§11.3). **Lesson:** a reduction proven by rows that run on one platform proves it for that platform; a layer whose
reason is ordering against another hook needs its reason written at the site before anyone weighs removing it. Then a fresh
read-only subagent read R3's diff; the builder checked each claim and applied:
- one copy of the last resort's classes (the entry imports the type);
- the walk's skipped directories stated once (the boundary derives its list from the walk's);
- an unused re-export in the boundary;
- a clause of the load check implied by the digest comparison.

The suites and every row on the four changed files were rerun (§11.3). **Findings, not applied:**
- the entry builds the same "does not load" message twice; a helper would save no lines;
- the entry check's list clause may be implied by the resolution hook (not verified; kept, since it is the stated
  check);
- five exports of the new module have no outside reader (no lines saved);
- the entry captures three built-ins of its own that `containment/own.ts` also holds. This looks deliberate, since the
  entry imports no covered module before the release check, but it is not labelled; the owner may label it;
- R2's remaining reduction findings lie outside R3's diff: the dead line in dispatch's stop and the boundary's repeated
  kind check stay for the owner. R2's unused remover went with the install's move, and its deadline constant is no
  longer exported.

### 11.6 Gates

**On the parked head:**
- `node scripts/check.mjs` in a capped scope: 22 steps, each exited 0. The suite passed 2,032 tests in 132 files, with 7
  skipped as declared, on a freshly built tree. The coverage detector passed 21 of 21.
- CI on R3's first pushed head was red on Windows only: every verified start refused, the layer §11.5 tells of. The
  head after the fix was green on both legs, before the last changes here.
- Every row on a file R3 changed is red by its own assertion, ids compared (§11.3).
- The leak gate is clean on the tree and the history. No commit message or changed file names a host, a person or a
  credential. The overlap check against the private notes and the passes' reports finds no shared run in R3's new text.
- CI runs the suite on Linux and on Windows, so NODE-9's tests run on both there; the rule's measurements are Linux's
  (NODE-9's limits).

## 12. R4: install time and the declared built-ins, on R3's stop

### 12.1 What was built

| Item | Class | Built | Rule |
|---|---|---|---|
| F29, the install | code that runs at install, before any node exists | Every install and pack command the repository documents carries `--ignore-scripts` on its own command line: the README's recipe, the release rules, CI's two workflows, the contributor's guide, the development harness, the editions' READMEs, the spikes. A command-line setting wins over the directory's `.npmrc` and the environment (measured) | RI-40 |
| F29, the boundary | the same, refused before installing | Rule (g) is an allowlist: the keys an edition's `package.json` may declare, the script names npm runs only when asked, the core as the one peer by an exact version, the clearseal block's keys, the entries at the root (a directory by a plain name, anything else a walked file or a named kind), and a name of none of the core's tree. It brings no package: the boundary cannot see a registry's contents, so it refuses the edition rather than requiring the scripts-disabled path alone | rule (g) |
| F31 | a built-in an edition imports at run time | `clearseal.builtins`, required (possibly empty), distinct names from the boundary's allowed set, read by one function for the boundary and the node. The boundary refuses a declaration outside the set and an undeclared import (rule (i)). The node reads the declaration from the bytes the walk hashed, at start, and freezes it; the hook refuses any other built-in an edition's file resolves, by either spelling; the `package.json` joins the signed agreement | NODE-10, NODE-9 |
| F32, F35 to F37 (R4's passes) | values and entries npm acts on at install | As F29's boundary row | rule (g) |

**Fixtures.** Every fixture the node loads declares its built-ins; the reference edition declares none. Edition payloads
in the node's tests now leave their mark by a thrown message that imports no built-in, so NODE-10 cannot mask the check
under test. The release tests' writers, which need a built-in no edition may declare, are core modules evaluated after
the check, so the tests drive the same windows; the RI-32 test changes a core module, and the edition's case is NODE-9's
tests'.

**Measured (npm 11.19.0, offline).** Under a plain install, each install-time route an edition can bring ran code
(scripts of the packages it brings, by every kind of dependency field; a build file; pack-time scripts). Under the
flag, none did. In the installed trees, none of 243 packages and none of the harness's 61 declares an install script
or ships a build file, and the lockfile marks none; the suite and the recipe's start run on trees installed with
scripts disabled.

**Not changed.** The records under `docs/` (the architecture, the roadmap, the published work orders) keep the commands
they recorded.

### 12.2 Tests and red-proofs

- `test/boundary/install-time.test.ts` (new, 5 tests): the scan of every documented install and pack command (27 found:
  Markdown outside the records, the workflows' commands and run blocks, the harness's and the spikes' programs); the
  release rules state the README's recipe; the reproduction of F29's class, an edition bringing a package by each kind
  of field: the boundary refuses it naming each field; installed by the README's own command, nothing runs; red-proof,
  the same command with scripts left on runs every route.
- `test/boundary/supply-boundary.test.ts`: each key outside the allowlist, each script name outside it, a second peer,
  the core's peer as an alias, a git or file spec, a range, a tag, a leading zero or an unsafe size; a lockfile, a
  build file, a build file by a licence's name, a file of a kind not named, and a directory by a build file's name at
  the root; an edition named as the core, its dependency or a package that dependency brings; a field of the clearseal
  block outside its keys. Rule (i): a declared built-in passes, an undeclared one is refused, and a declaration outside
  the set, bare, twice or missing is refused. Each asserts its message.
- `test/node/edition-files.test.ts` (NODE-10): started through the entry, a declared built-in loads, and an undeclared one
  is refused at load by either spelling (the boundary finds the same edition too: for an import, no run-time route
  exists that the static rule misses, so the red-proof shows the hook's refusal directly); a declaration outside the
  set, missing or repeated refuses start; the declared set read at start is frozen (a declaration rewritten after the
  walk changes nothing).
- **By hand, on R4's first commit:** with the flag removed from the README's install, the scan and the README's own
  install went red, and every route ran; removed from a workflow's install, the scan and the workflow-command test went
  red (§12.3's exemption).

### 12.3 Deletion rows

`controls.json` went from 1,050 to 1,066 rows (16 added), with one exemption added.
- **Added:** the allowlist's keys, the core as the one peer, its exact version, the clearseal block's keys, the core's
  tree by name, the root's directories; rule (i)'s undeclared import and declaration; NODE-10's allowed set, required
  declaration, distinct names, refusal at start, the hook's refusal, the frozen set; the manifest in the signed
  agreement; the release rules' copy of the recipe's flag.
- **Rewritten:** the install-script row is the script-name allowlist's; the build-file row is the root entries'.
- **Exempt:** the flag in the README's recipe and in the workflows. The runner stubs package source and named test code,
  never the README or a workflow; the scan holds them, and its by-hand red-proofs are in §12.2.
- **Regenerated:** every stub on the boundary and the walk whose context moved.
- **Run, ids compared** (the rows that share fixed install paths in one stream):
  - on R4's first commit and its rows: every row on a file R4 changed or naming a test it changed, 111 rows. 109 were
    red by their own assertion; two stubs no longer applied, their context moved by R4, and were regenerated;
  - after the first pass's fix and the reduction: every row on the changed files, 112 rows, each red by its own
    assertion;
  - after the second pass's fixes: every row on the files they changed, 39 rows, each red by its own assertion.

### 12.4 Adversarial passes on R4

**First pass.** A fresh subagent (Opus, for judgement), in a worktree of its own at R4's first commit, attacked install
time, the allowlist's parse, NODE-10, and R3's construction again. Its probes bound loopback only. The builder
reproduced the High before acting.
- **F32, High, fixed in R4:** values and files the first allowlist admitted that npm acts on at install (§1). It lay in
  R4's own unpushed code, inside R4-2's ruled scope, so it was fixed in the round, and a second pass attacked the fix.
- **F33, Low:** NODE-10's text overstated the run-time layer's reach (§1); narrowed.
- **F38, Low:** gaps in the documented-install scan; closed.
- **Held, measured:** every setting tried to undo the command-line flag (environment, the project's `.npmrc`, a script
  shell, foreground scripts, a git dependency's own `.npmrc`); a shipped `node_modules` with no bundle field; every
  parse variant of the keys (case, escapes, a key given twice, a byte-order mark, a prototype key, deep nesting, huge
  numbers); every route to an undeclared built-in by import (spellings, subpaths, queries, re-exports, a dynamic
  import after tampering with shared prototypes, `import.meta.resolve`, data and other module kinds). A bad or missing
  declaration refused start, and the freeze held. R3's construction showed no new route.

**Second pass,** on the fixed head, scoped to the value of every allowed key and every file npm reads from a package,
with a loopback registry.
- **F34, High, open (the stop):** the registry route (§1). Reproduced by the builder: with scripts disabled, a
  registry's copy of an edition's fields made npm install another package as the core; the edition's own package, as
  installed, still passes the boundary. Whether a real registry accepts such a publish was not measured.
- **F35, High, fixed in R4:** a name that takes a package's place (§1). Reproduced by the builder with both documented
  install commands.
- **F36, Medium, and F37, Low, fixed in R4** (§1).
- **Held, measured:** a lockfile, a build file, a module configuration or a hidden file anywhere below the root (npm
  read none at install); a readme that is a directory; a shipped `node_modules`; a root `.npmrc` (refused); a git
  install of an edition with an allowed script (it did not run). By reading: the other allowed keys carry no
  install-time action.

**Third pass,** after the stop, on the fixes for F35 to F37 only (a fresh subagent, Opus, loopback only), with the
release rules' install command against a loopback registry serving the core's real tree. No Critical or High.
- **F39, Medium, open with F34:** the core's tree as installed can grow past the lockfile's names by an in-range
  upstream release (§1). Reproduced by the builder. No rule over the edition's package can see a tree resolved after
  it is checked, so it joins F34's question rather than another fix in a stopped round.
- **F40, Lows, logged** (§1).
- **Held, measured:** every case variant of the tree's names (npm moved the real package aside, and the core's tree
  never resolved to the edition); every spelling npm refuses as a name (spaces, control and lookalike characters,
  paths); every root entry npm acts on at install or publish, by its own source and by pack (each refused, in every
  letter case, or inert); a directory by a readme's or a licence's name holding a build file (not packed, no build);
  20,003 values the exact-version pattern admits, each read by npm as one exact version. **Not tried:** a
  case-insensitive filesystem, a real publish, a start over a displaced tree.

### 12.5 Reduction pass (diff)

`Reduction pass (diff): −10 net · 3 duplicates removed · 0 dead paths removed · 3 protected kept · 2 findings below`

Measured per change: the single read −8, the shared helper −3, the derived list +1 (one copy fewer, one line more).

A fresh read-only subagent read R4's first diff; the builder checked each claim and applied:
- the boundary reads an edition's `package.json` once, for the entry check and the allowlist;
- one helper for the marks edition payloads leave, shared by the two test files that had a copy each;
- the reproduction derives its packages' names from the one list of routes.

**Protected:** the two built-in layers (boundary and hook, as ruled); the Windows layers R3 restored; the test that
restates the three allowlists, kept as a pin so a growing allowlist shows at review. **Findings, not applied:** the
two npm helpers in the tests differ on purpose (one runs scripts, as the red-proof needs); the strict reader's depth is
a literal on each side of the boundary, each its own layer.

### 12.6 Gates

**On the parked head:**
- `node scripts/check.mjs` in a capped scope: 22 steps, each exited 0. The suite passed 2,075 tests in 133 files, with 7
  skipped as declared, on a freshly built tree. The coverage detector passed 21 of 21.
- Every row on a file R4 changed is red by its own assertion, ids compared (§12.3); after the last rewording of
  NODE-10's refusal, the 22 rows on the walk were run again, each red.
- The leak gate is clean on the tree and the history. No commit message or changed file names a host, a person or a
  credential. The overlap check against the private notes finds no shared run in R4's new text; one generic phrase in
  R4's first commit message matches one, and the commit is left as it is rather than rewriting history.
- `main` had not moved; the branch holds it. CI runs on the pushed head, both legs; its result is in the PR.

## 13. R5: where installs come from, on R4's stop

**This is a class-level fix.** R3 and R4 each closed an install-path finding with a rule over what an edition's package
declares. Each round's pass then found another field, file or resolver step that the rule did not read (F29, F32, F34,
F35, F39). Each of those findings has the same shape: npm chose what to install by something the check did not
read. That might be a registry's copy of a package's fields, a resolution made after the check, or a setting of the
machine that installs. R5 does not add a rule over a further field. It removes the inputs the rules were chasing:
- **One source.** A node is installed only from one bundle: the core, the edition, and the core's tree as the
  repository's lockfile pins it, each as a tarball, with a lockfile that resolves each package to its tarball by
  integrity. The documented install is offline, from that lockfile, with scripts disabled. It resolves nothing, so no
  registry, packument, range or cache entry decides what is installed (RI-41, RI-42).
- **One check of the whole.** The supply boundary takes the bundle as its input (rule (j)). It holds every package to
  the repository's pin and refuses any other. It then installs the bundle as documented to check what that install
  holds: the listing, the edition's own rules, install-time code in every package, and every package's name against
  the place it installs.
- **One check at start, whatever the install did.** The node refuses to start unless the tree, as Node loads it, is the
  bundle's manifest file for file, with the release check on and off (RI-43). This check reads the installed bytes,
  not the route that put them there.

**Why no other field, file or resolver brings the class back.** A new npm field, a new file npm reads at
install, a new configuration channel or a new resolver behaviour can change only what npm writes into the tree. The
start check does not ask how the tree was made. It compares every file Node can load against a manifest the operator
holds outside the root, which npm never writes. So whatever npm does differently, the result is either the bundle's
bytes or a refusal. F48 is an instance, measured: a setting outside the command line changed what npm installed, and
start refused the tree. On the boundary's side, the bundle leaves npm nothing to resolve: every lockfile entry is a
tarball in the bundle, with its integrity, and npm refuses a tarball of other bytes (measured).

**What the class-level fix does not cover, and the round's stop.** The start check makes the tree the manifest's; it
does not judge the manifest's layout. That is the boundary's job, and R5's pass found a layout rule (j) did not
judge: an edition placed where a package of the core's tree installs (F43, High). That is not npm deciding something
the check did not read. The bundle described that layout, and the boundary passed it. Rule (j) now refuses it. Whether
start should also hold the edition's place, so that a bundle the boundary never checked (F50) cannot do the same, is
the gate's question with F42. Also stated, not open:
- **A substituted core** runs its own entry, so no check inside the core can catch it. It is answered by the offline
  install from the checked bundle, and by the deploy loop's off-box digest (release/RULES.md, the limits).
- **Whoever writes the operator's bundle manifest** decides what start accepts. That file sits with the key set and the
  committed manifest, in the operator's trust anchor, outside the root (RI-23).

**Departures from the round's brief, for the gate.**
- **The bundle's manifest is not signed whole** (decision-needed). On a release, its file listing is signed by
  agreement: start refuses a tree whose signed listing is not the bundle's. Its tarball pins are checked by the
  boundary against the repository's lockfile, not by the signature. Signing it whole would add a slot to the signed
  build record and change the payload and attach commands, which is security-path work this round did not take on.
  Stated in release/RULES.md's limits.
- **The development tree is exempt from the bundle check** (Confirm). The source tree has no install, so no bundle; it
  starts with the check off only, and its row says `development` (RI-44). F42 is the open half of this.

### 13.1 What was built

| Item | Class | Built | Rule |
|---|---|---|---|
| R5-1, the bundle | what an install is made from | `npm run release -- bundle`: the core and the edition packed with scripts disabled; each package of the core's tree taken only as the repository lockfile's pin (its SHA-512 checked); a v3 lockfile, every entry `resolved` to its tarball; installed as documented in scratch; a manifest naming each package and listing the install file by file | RI-41 |
| R5-1, the documented install | resolution, registries, install-time code | `npm ci --offline --omit=dev --no-bin-links --ignore-scripts --no-update-notifier` from the bundle's three files. The README, the release rules, the edition's README and CI give it; every other install a document gives is the repository's own toolchain install (scanned) | RI-42 |
| R5-1, CI | the network | A Linux job builds and checks the bundle, then in a network namespace with loopback only (shown to reach nothing) runs the documented install and the start-side suite whole | RI-42 |
| R5-2, start | a tree other than the one checked | `CLEARSEAL_BUNDLE`, required for an installed core with the check on or off; the listing must be the manifest's (`bundle-differs` otherwise); with the check off, the load hook holds every later load to it, as on a release | RI-43 |
| R5-2, the development tree | a core outside an install | Named positively: the repository's own workspace only. A core anywhere else outside `<root>/node_modules/@clearseal/core` is refused, with the check off too; a bundle named for the source tree refuses start | RI-44 |
| R5-3, the boundary | an unchecked package, install-time code, a name of the core's tree | Rule (j), `checkBundle` and `npm run boundary -- <bundle>`: pins, tarball integrity, a lockfile-field allowlist, the bundle's own files, the core packed here; installed as documented, the listing, rules (a) to (i) on the edition, install scripts and build files in every package | rule (j) |
| F40 | the name check | A name must be a string; the core's tree is read from every lockfile path; the operator's own dependency key is gone with the operator's own install | rule (g), (j) |
| F43 | an edition in a place of the core's tree | Rule (j) refuses an edition named as a package of the core's tree, and any installed package whose `package.json` names another package than the one its path installs | rule (j), RI-41 |
| F48, F50 | the text | RI-42's claim over npm settings narrowed to what was measured; the limit that start holds a tree to the manifest, not to the boundary's verdict, stated | RI-42, the limits |
| CI's Windows leg | the tests' tarballs | The tests read the core's tree's tarballs from the cache the repository's install filled, as npm's own environment names it (CI's Windows runner sets it there) | none |

F46 is not used here: this file's head names another work order's F46.

### 13.2 Tests and red-proofs

Every test starts the real entry, or runs the boundary's own check. Network-off tests load a guard into npm's process
that refuses and logs every connect and lookup, with a loopback registry (127.0.0.1 only) that records any request.
- **`test/node/bundle.test.ts`** (start): F34 and F39 against a loopback registry. The documented install never asks
  it, and a tree installed by name is refused at start, the check off and on. A hostile registry named for an install
  in a root that holds the bundle's files is not asked, and the tree starts as the bundle's. A package swapped, added
  or removed after install, and a file added, changed or removed, are refused. Each R3 edition shape (a folder of its
  own, behind a link) is bundled, installed offline and started; linked into an install, it is refused. Hostile core
  shapes (linked from a folder, copied out of the workspace, the repository installed as a package) are refused with
  the check off. The source tree starts as `development`. An installed core with no bundle named, and a manifest
  inside the root or not a bundle's, refuse start.
- **`test/boundary/bundle.test.ts`** (rule (j)): the teaching bundle passes. Refused, each by its message: an unpinned
  package (nested too), an install script, a pin moved or missing, a tarball of other bytes, an extra entry, a path
  outside `tarballs/` or with a dot segment, a lockfile field outside the allowlist, a listing mismatch, a third
  dependency, a stale hash, a core not the repository's, an edition that breaks its own rules, an edition in a place
  of the core's tree (F43), the tool's pin and name checks, and the red-proof that scripts left on run a marked
  script.
- **`test/node/release-start.test.ts`**: with the check off, a module changed after the bundle's check and then
  imported is refused, and its code never runs.
- **`test/boundary/install-time.test.ts`**: every install the repository documents is the toolchain's install or the
  bundle's documented install, in Markdown, workflows and CI scripts.
- **CI, `bundle-offline`:** builds and checks the bundle, then, in a network namespace with loopback only (no default
  route, no name resolves), runs the documented install and the start-side suite.

### 13.3 Deletion rows

- **29 new rows**, each red by its own assertion with its stub applied (ids compared, not counts). Twenty-seven cover
  the bundle, the start check against it, the development tree and rule (j). Two cover F43's refusals.
- **19 stubs regenerated** where R5 moved their context, and rerun. Every row over a file R5 changed was run again
  after the last change to that file: 46 rows, then 48 over rule (j) after F43's fix, then the 3 entry rows after
  their tests' renaming, then 19 over the runner's test after the reduction.
- **Six exemptions**, each with its reason: the setting that makes the bundle required, as a layer; the package and
  edition clauses of the tree comparison, as a layer; the bundle tool's post-install check, behind npm; the bundle
  check's place after the signature, an order; the manifest parser's shape beyond its path checks; and the offline
  CI job.
- **Three older rows named tests that R5 renamed.** The coverage detector checks that each listed test file has a
  test some row names, not that every name a row gives is a test, so CI's deletion shards caught it at their
  baseline, not the local gate. The rows now name the tests as they are; each is red. Every test title R5 removed was
  then matched against every row: none other is named.

### 13.4 Adversarial pass

A fresh agent, briefed on every route into the tree and told to re-check R3 and R4, attacked R5's unpushed head with
probes on loopback only. Its findings were each reproduced by the builder on the pushed head:
- **High (F43):** an edition in a place of the core's tree, through a hand-written bundle. Fixed at the boundary in the
  round; the start side is the gate's question.
- **Medium (F42):** the development tree recognised by a name its copy carries. Open: the stop.
- **Lows:** F47, F48 (text corrected), F49 and F50 (stated).

Routes tried and refused, with evidence:
- npm settings in the operator's install, by the environment and by a user `.npmrc`: a linked install strategy is
  refused at start (links); omitting a kind of package is refused (`bundle-differs`); the rest install the bundle's
  tree.
- A poisoned npm cache: every blob overwritten, then the documented install run again offline. The tree was
  identical.
- Tarball contents: links, hard links and climbing paths are dropped by npm. A nested package or a hidden directory a
  tarball brings is refused by the listing or as a package not the bundle's.
- Lockfile and `package.json` fields outside the allowlists, and shape changes, are each refused by rule (j). Unpinned
  dependencies and `file:` specs fail the boundary's own offline install.
- R3's and R4's guarantees with the new code: links are refused with the check off. The load hooks are registered with
  the check off for a bundle's tree. NODE-9 and NODE-10 hold for an edition at its own path.

### 13.5 Reduction pass (diff)

A fresh agent read R5's diff with the four questions and made five proposals, about 26 lines in all. One was applied:
the runner's test had its own copy of the function that finds npm, and now uses the release tool's (−7 lines; its 19
rows rerun, each red). The other four are logged for the next round, because each touches a file whose rows would
need rerunning in a round that stops:
- one helper to copy a bundle into a root and install it, in place of six copies;
- one pack-and-read helper in the tests;
- the start check's two rewordings of the manifest reader's message, folded into one;
- the bundle tool's own check that its install holds the pins, which is already an exempt layer and is checked again
  by rule (j).

The Windows layers and the three `belt-and-suspenders:` comments were left alone.

`Reduction pass (diff): −7 lines net · 1 duplicate removed · 0 dead paths removed · 3 protected kept · 4 findings below`
(the four above).

### 13.6 Gates

**On the stopped head:**
- `node scripts/check.mjs` in a capped scope: 22 steps, each exited 0. The suite passed 2,104 tests in 135 files, with 7
  skipped as declared. The coverage detector passed 21 of 21. One run before it failed one older test by chance: it
  asserts that no audit row holds any four characters of a fixed value, and a row's random digest held four of them.
  It passed alone three times and in the full run after (F51).
- Every row over a file R5 changed is red by its own assertion, ids compared (§13.3).
- The leak gate is clean on the tree and the history. It had refused two literals in R5's first local commits: an
  address in the CI script and an address-shaped pattern in a test. Nothing of R5 had been pushed, so those commits
  were rewritten before the first push, without the literals.
- No commit message or changed file names a host, a person or a credential. The overlap check against the private
  notes finds no run R5's new text shares; two phrases it found in the first draft of this section were reworded.
- `main` had not moved; the branch holds it.
- **CI on the first pushed head:** every job but four passed, the offline job among them. The Windows leg failed in
  the tests' setup: the image points the workflow's npm at a cache of its own, while the tests, in the environment
  `scripts/check.mjs` passes, read npm's default cache, which nothing had filled. A first fix, reading the cache from
  the tests' own environment, did not hold on the next run; on Windows the install now also fills the default cache.
  Three deletion shards failed because three older rows named the renamed tests, now fixed. CI's run on the stopped
  head is reported with the stop.

## 14. R6: the source tree's install and where the edition sits, on R5's stop

The gate approved R6 as proposed: F42 by holding the development tree to the repository's lockfile, not by a
trust-anchor ruling, and F43 by a start-side check of the edition's place. Both checks run before the core's tree
loads and before the edition is admitted, the release check on and off.

### 14.1 What was built

| Item | Class | Built | Rule |
|---|---|---|---|
| R6-1, the development tree | an install that is not the lockfile's | `checkDevelopmentTree`: the lockfile read strictly; each pinned package at its path and version, compared file by file with its pinned tarball, read from npm's default cache by its integrity and used only once its SHA-512 is the pin; each workspace link leading to its workspace; no unpinned package in a workspace's or a pinned package's dependency directory, or at the top under a declared name. Refused as `dev-tree-differs`, naming up to five differences and the fix | RI-45 |
| R6-2, the edition's place | an edition in a place of the core's tree | `checkEditionPlace`: the edition resolves from the core to its own name's place and its `package.json` names it; a walk over the core's tree by the installed `package.json` files' dependency maps refuses a package that bears or declares the edition's name. Called for an install (the check off and on) and for a development tree. Refused as `edition-place` | RI-46 |
| The text | what each holds | RI-44 says a copy of the workspace is held only to the lockfile it carries (F42 open); RI-45 states the lockfile's source, the cost, the start-only scope and its open limit (F52); RI-46 says it holds the place and the name, not the bytes (F53); RI-18's count corrected (F58) | RI-18, RI-44 to RI-46 |

Decisions stated in the rules:
- **No load hook for a development tree.** Its source is not listed, and the check runs at start only (F54 logs what
  that leaves).
- **No cache of the result.** Measured on this repository (219 pinned packages, 13 MB of tarballs), the check costs a
  quarter to a third of a second per start, warm. A cache key the tree's writer could not forge would cost the same
  reads.
- **The lockfile is the tree's own.** It is not anchored. R6's pass showed what that leaves open (F42).

The ride-alongs were not trivial in files R6 touched, so F47, F49 and F51 stay on the Lows list.

### 14.2 Tests and red-proofs

- **`test/release/tree-check.test.ts`**: twelve tests on trees built by hand, with tarballs packed by npm and a cache
  laid out as npm's. The honest tree passes, and so does a package at the top by a name nothing declares. Each of
  these is refused by its message:
  - a file of other bytes, extra or missing;
  - another version, or a package not installed (an optional one may be absent);
  - a workspace link that leads elsewhere;
  - an unpinned package, nested or at the top under a declared name;
  - a cache that lacks the tarball, or holds a valid tarball of a changed package where the pinned one belongs.

  For the edition's place: the honest edition passes, and these are refused, each by its message: an edition that
  resolves elsewhere; one that is misnamed; one whose name a package of the tree declares or bears; and one that is
  the core.
- **`test/node/bundle.test.ts`**, through the real entry:
  - **F42:** a workspace copy holding a swapped package is refused at start with the check off, and the swapped
    code never runs; the honest copy starts as a development tree.
  - **F43:** a bundle written by hand with rule (j) skipped, whose edition takes the place of a package of the core's
    tree, is refused at start with the check off and on, by its name and by the package that declares it; the
    edition's code never runs.
  - In the source tree, an edition named as a package of the core's tree, or as the core, is refused at start.
- **The verifier's closure** (RI-18) lists the new module, which imports only node built-ins and the verifier's own
  modules.

### 14.3 Deletion rows

- **18 new rows**, each red by its own assertion with its stub applied (ids compared, not counts):
  - four over the start check's calls: one holding the source tree's install, and three holding where the edition
    sits (in a development tree, in an install with the check off, and in one with it on);
  - eight over the development tree's clauses;
  - six over the edition's place.

  A first set of 19 had one row that was only the sum of two others; it was dropped.
- **One older stub regenerated** where R6 moved its context. Every stub applies and builds in a scratch worktree.
- **Every row over a file R6 changed was run again after the last change to that file:**
  - 41 rows over the start check, the new module and their tests;
  - the 14 rows over the new module, after its last change, and again after the reduction;
  - the two rows whose test was renamed;
  - the older row CI's shard had missed (below), which is red.
- **The first CI run refused honest trees at baseline**, in deletion shards that ran test files which add and remove
  fixture packages at the top of the install. RI-45 listed the top then, and a fixture removed mid-read refused the
  tree (F57). It now reads the top by the names the lockfile declares only.

### 14.4 Adversarial pass

A fresh agent attacked R6's checks and re-checked R5's construction. It worked on its own copies of the tree, with
no link back into the worktree, and on loopback only. The builder reran every probe on the pushed head and reproduced
each one:
- **Medium (F52):** four installs in places RI-45 does not read, each starting with the check off and running planted
  code before the lockdown. They are one class: the check's model of where Node resolves is narrower than Node's.
- **Medium (F42, still open):** a workspace copy whose lockfile pins nothing starts, and changed code in
  the core's tree runs before the lockdown.
- **Lows:** F53 (the text, corrected), F54 (a replaced worker), and F55 (honest shapes refused; none occurs here).

What held, with evidence:
- A pinned package's own files are compared exactly; a link or other non-regular file inside one is refused.
- A poisoned cache achieves nothing, because a tarball is used only once its SHA-512 is the pin.
- Workspace links are compared by real path on both sides.
- Unpinned packages in a pinned package's or a workspace's dependency directory are refused, scoped names included.
- An unpinned package at the top under a declared name is refused.
- Tar entries that climb, absolute paths, duplicates and links match npm, or only refuse an honest tree. Since the
  tarball is pinned, a parsing difference cannot admit code.
- RI-46 in an install: an edition in an odd place, behind a link, or under another name is refused by the listing or by
  rule (j). In a development tree, an edition below the workspace is refused as not at its own name's place.
- R5's construction: an installed core cannot fall into the development branch. The load hooks with the check off are
  the same as with it on. The tree comparison is exact. Nothing new was found.

### 14.5 Reduction pass (diff)

A fresh agent read R6's diff with the four questions and made seven proposals, about 39 lines in all. Two were
applied, both in the new module's test, which now takes its temporary directories, its integrity and its cache path
from the shared helpers (−11 lines; its 14 rows rerun, each red). The other five are logged for the next round,
because each needs rows rerun or changes a message in a round that stops:
- the new module's own copies of a file-presence helper and a record test, in place of the release modules' ones;
- one string helper for the tar reader's two NUL trims;
- the start check's two ways of wrapping the new checks' refusals, folded into its existing step mechanism;
- one pack helper shared by the two test files.

The Windows cache path and the junction links were left alone.

`Reduction pass (diff): −11 lines net · 2 duplicates removed · 0 dead paths removed · 3 protected kept · 5 findings below`
(the five above).

### 14.6 Gates

- `node scripts/check.mjs` in a capped scope, on the stopped head: 22 steps, each exited 0. The suite passed 2,119
  tests in 136 files, with 7 skipped as declared. The coverage detector passed 21 of 21.
- Every row over a file R6 changed is red by its own assertion, ids compared (§14.3). Every R6 stub applies and builds.
- The leak gate is clean on the tree and the history. No changed file or commit message names a host, a person or a
  credential. The overlap check against the private notes found phrases R6's first text shared; each was reworded, and
  a second check finds none.
- `main` had not moved; the branch holds it.
- **CI on the first pushed head:** the typecheck of the core's own configuration failed on one test's type, on Linux
  and Windows, before any test ran; it was fixed. Five deletion shards failed at baseline (F57, fixed), and one older
  row missed for the same cause.
- **CI on the second pushed head:** every job passed but Windows, where two of the edition check's tests failed on the
  name of a package in the refusal's message (F59, fixed; the 14 rows over the module rerun, each red). CI's run on the
  stopped head is reported with the stop.

## 15. R7: development mode made explicit, with every channel saying so, on R6's stop

The gate ruled after R6's stop that development mode is no security boundary. Once the release check is off, nothing
the tree holds can vouch for it, and the trust anchor is whoever launches the node and writes its tree. So F42 and F52
are recorded as stated limits of the mode, RI-44 to RI-46 stay as its drift diagnostics, and the resolver-path
extension is not built. R7 builds the second layer: the mode is never reached by default, and every start in it says
so.

### 15.1 What was built

| Item | Class | Built | Rule |
|---|---|---|---|
| R7-0, CI's Windows leg | a test of RI-46 red on one platform | Fixed in R6 (F59): the edition check names a package by the root as given or as its real path; the check is unchanged. CI's Windows job on R6's stopped head ran both tests and passed them; neither is a declared skip | RI-46 |
| R7-1, an explicit setting | development mode by default | `CLEARSEAL_DEVELOPMENT=unsigned-tree`, required beside `RELEASE_INTEGRITY=off` by the one reader, for the entry and for `captureSettings`. Refused: any other value; the setting with the check on; with the check off, a manifest whose build block carries a signature; and on Linux, a node that is a systemd unit's main process. The repository's tests and the development harness set it by name | RI-20, RI-47 |
| R7-2, every channel | a development-mode start nobody sees | Before the first call: the row `development-mode { tree, start }`, which the store signs with a checkpoint at once (`AuditStore.checkpoint`); one stderr line through the seam's own writer; `/health`'s `mode`, `development` or `release`. The row replaces `release-integrity-off` | RI-21, RI-47, AU-23 |
| R7-3, the rules | what the mode is | RI-47 states the mode, the setting and why its name and value, the markers and what cannot be told apart, the channels, and that the mode is no boundary, with F42, F52 and F54 as stated limits. RI-44 to RI-46, the README's settings table and sample unit, the audit event table and the CHANGELOG follow | RI-44 to RI-47 |
| Ride-along F47 | a row that misnames the tree | An in-process start names where its core lies (`install`, `workspace` or `other`) and is refused for an installed core | RI-47 |
| Ride-along F54 | a replaced worker | Stated with RI-45's limits | RI-45 |

Decisions, with what was measured:
- **The setting's name and value.** One name under the core's own prefix, which no other tool sets, and one value
  that says what it admits. `NODE_ENV=development`, or a truthy word in a template, never turns it on.
- **The markers.** `INVOCATION_ID` and `JOURNAL_STREAM` were measured in an ordinary shell under a user session on
  the build host, and both were present, so they would refuse this repository's own runs. `SYSTEMD_EXEC_PID` equals
  the process's own id only when systemd ran node directly (measured with a transient unit, and with one that wraps
  node in a shell, where it differs). A signed build block is a release's: the repository's own manifest carries an
  empty one.
- **The checkpoint.** A row after the last checkpoint can be cut unnoticed (AU-12), so the store signs one at once.
  Under `AUDIT_STORE=seam-only` the row is a stderr line, and `/health` is the durable channel.
- **`SYSTEMD_`** joins the core's reserved prefixes, since the core now reads a variable under it (NODE-1).

### 15.2 Tests and red-proofs

- **`test/node/release-start.test.ts`**, through the entry on a tree installed by the recipe:
  - the check off without the setting, or with `1` or `true`, is refused by its message, with no development-mode
    channel; `captureSettings` refuses the same;
  - the setting is refused with the sample unit's settings (the check on) and with a signed manifest, through the
    entry; the reader refuses it where `SYSTEMD_EXEC_PID` is the process's own id, and admits another id;
  - a development-mode start with the store on: the row names `install` and `entry`, a checkpoint in the anchor
    covers it before any call, there is exactly one warning line, `/health` says `development`, there is no
    `release-verified` row, and `audit verify` finds nothing;
  - the honest signed tree's `/health` says `release`, with neither development-mode channel;
  - F47: a start in this process from the workspace names `workspace` and `in-process`, and an installed core
    imported in process is refused;
  - the README's sample unit sets neither `RELEASE_INTEGRITY` nor `CLEARSEAL_DEVELOPMENT`.
- **`test/audit/store.test.ts`**: `checkpoint()` signs every row so far at once, through the mirrored store too, and
  nothing when no row followed the last.
- **Every test that starts a node with the check off** sets the setting by name (17 test files and helpers, and the
  development harness). One test that showed changed code running under the check off now names an unsigned copy of
  the manifest.

### 15.3 Deletion rows

- **14 new rows**, all over the development setting, its refusals, its channels and the store's immediate
  checkpoint. The row for the old check-off row is replaced by the development-mode row, in `controls.json` and
  `rows.lock`.
- **Ten older stubs regenerated** where R7 moved their context, each one hunk. Two of the new stubs first failed to
  build (a comparison the compiler narrowed away) and were rewritten.
- **Every stub over a file R7 changed applies and builds** in a scratch worktree (217 stubs).
- **One older row named the test R7 replaced** (`release-health`). The coverage gate does not see a removed title;
  the row now names the development-mode test.
- **All 217 rows over a changed source file are red by their own assertions**, ids compared: six capped streams, on
  the head the rows were committed at. The coverage gate passed 21 of 21. CI's deletion shards ran every row on the
  pushed head and passed.

### 15.4 Adversarial pass

A fresh agent attacked R7 on its own dereferenced copies, loopback only, with four questions:
- reaching the mode without the setting;
- setting it under the documented release setup;
- a start in the mode without one of its channels;
- R5's and R6's release-on paths.

It found nothing at Critical, High or Medium. Its four Lows each claim less of RI-47's text than the text claimed, and
each needs code already in the node's process or an edit to the launcher's unit, the two trust anchors the ruling
names. The builder reran F60, F62 and F63 and reproduced each; F61 is F60's class. All four are stated, not fixed in
code, and the text now says what holds:
- F60: the in-process label and the installed-core refusal are diagnostics;
- F61: a caller's own settings skip the reader;
- F62: an object `prepare` did not make skips every channel;
- F63: the unit marker can be overridden in the unit's own environment, and is absent before systemd 248.

What held, with evidence:
- the setting's spellings (case on Linux, empty, padded, Windows name folding);
- the entry always runs the reader and labels only `install` or `workspace`;
- the signed-manifest check parses what the gate parses;
- every channel through the entry, with a file anchor and with the journal anchor and mirror, across two starts on
  one log that verifies clean;
- a failing anchor refuses start;
- old logs still verify.

On the release-on path, every R7 hunk adds a refusal or runs only with the check off. Nothing weakens a verified
start.

### 15.5 Reduction pass (diff)

A fresh agent read R7's diff with the four questions. It found nothing unused and no leftover, and made two
proposals that each save copies, not lines:
- one constant for the setting's name and value as the messages spell them (five copies);
- one helper for the core's directory, from the entry's URL (two copies).

Both touch lines the stubs anchor on, so both are logged for the next round; neither was applied.

`Reduction pass (diff): nothing to remove · 0 protected kept · 2 findings below` (the two above).

### 15.6 Gates

- `node scripts/check.mjs` in a capped scope, on the head that carries this section's text: 22 steps, each exited 0.
  The suite passed 2,123 tests in 136 files, with 7 skipped as declared.
- Rows and stubs as in §15.3. Lint and both typecheck configurations are inside that run.
- The leak gate is clean on the tree and the history. No changed file or commit message names a host, a person or a
  credential. The overlap check against the private notes found phrases in the first drafts of this section and of
  RI-47; each was reworded, and a second check finds none.
- `main` had not moved; the branch holds it.
- **CI on the first pushed head** (the code, the rows and the stubs): every job passed, the Windows leg and every
  deletion shard included. CI's run on the parked head is reported with the park.

## 16. R8: the supply check runs no edition code it has not cleared, and a network global hides in no position

The external red team found two classes in the supply check, which the architect confirmed (F64, Critical;
F65, High), and a Low (F66). The gate approved R8 to fix each at class level. The reproductions are private; the
committed tests rebuild each class from its description.

### 16.1 What was built

| Item | Class | Built | Rule |
|---|---|---|---|
| R8-1 | the check ran the edition it judged | No edition code runs while any finding stands, of any rule: `checkEdition` returns the static findings alone, and `checkBundle` judges the core's bytes and every static rule before the export check. The export check runs the edition as a node would: a child that locks itself down and imports it through the core's walk and one import, from a copy installed beside a copy of the core in a fresh scratch directory outside any checkout, with an empty environment, an empty working directory of its own, Node's permission model with reading only, and a time limit. The child reports the process it ran in, and the parent refuses a report that names another. The one-entry rules are now static, and a package name npm would not install is refused, so the copy lands at its own place | rule (k), RI-41 |
| R8-2, the boundary | a forbidden global in a position read as a name | `isReference` lists the positions that are names (a declaration's own name, a member's, an import's or export's, a label, a type position), each by its parent's kind and slot; any other identifier reads as a reference. A class's `extends` is a value | rule (c) |
| R8-2, the lockdown | a network global in edition code's reach | `lockDown` deletes `fetch`, `WebSocket`, `EventSource` and `XMLHttpRequest` (measured on Node 24.21), and `verifyLockdown` refuses a process where one is still reachable by `in`. The boundary's forbidden globals take the same list | NODE-11 |
| R8-3 | no time limit | A limit (60 s by default) and a kill signal; the edition is refused at the limit | rule (k) |

Decisions, with what was measured:
- **Where the child runs.** NODE-9 resolves an edition by name from the core's own location, so the child imports
  from a copy of the core (its package file, `dist`, `schemas`) and its pinned tree, about 11 ms to copy; the edition
  is copied beside it. An edition's `.ts` source is refused at load (NODE-9 loads JavaScript only), so the boundary's
  planted editions that the child must load are JavaScript now.
- **The environment.** Empty. On Windows the platform's process launcher adds the variables a process needs; those
  names, and only those, are allowed there.
- **The write grant.** Node's permission model with `--allow-fs-read=*` runs the lockdown and the hook unchanged
  (measured); a write is refused with the permission model's error.
- **The network globals.** Measured over every global name of an ES module: `fetch` and `WebSocket` are present,
  `EventSource` only under its flag, `XMLHttpRequest` in no release. The fetch data classes open nothing and stay.

### 16.2 Tests and red-proofs

- **`test/boundary/supply-boundary.test.ts`**, describe "R8-1, R8-3":
  - an edition that writes a file at import is refused by its static findings, and writes nothing;
  - the export check alone runs it without a write grant, and it is refused at its import;
  - an edition with only an export-level finding loads with frozen built-ins and is refused for its export;
  - the child holds none of the caller's variables, runs in its own directory and cannot write, and each refusal of
    a report that says otherwise;
  - a temporary directory inside a checkout runs nothing;
  - four names npm would not install are refused statically, with no export check;
  - an edition that keeps a timer running is refused at a 3 s limit, within a wall-clock bound.
- The planted editions the export check must load are JavaScript; a new table runs the export check alone over the
  report forgeries. 126 tests pass.
- **`test/boundary/references.test.ts`** (new): 71 value positions and 30 name positions, each first run under V8
  with a probe that counts reads and writes; then every forbidden name, `process` included (20), in every value
  position is named by the boundary, and none in a name position.
- **`test/node/network-globals.test.ts`** (new, loopback only): an edition whose network globals appear only in a
  class's heritage clause is named by the boundary, and its bundle is refused with no export check; installed from
  its bundle, signed and started by the core's entry with the release check on, it does not load, and the listener
  hears nothing.
- **`test/node/lockdown.test.ts`**: after the lockdown no network global is reachable; a process where one was fixed
  first, or sits on a prototype of the global object, is refused.

### 16.3 Deletion rows

- **21 new rows**: the lockdown's removal and its check; rule (c)'s heritage, declaration and member slots; no
  edition code under a finding, for an edition and for a bundle; the bundle's export check on its install; the
  child's lockdown, its import through the core's one import, its environment, working directory, write grant and
  time limit, and the parent's refusal of each; the scratch outside any checkout; the package name; the static
  one-entry rule; the report's process fields.
- **The bundle's export check had no test that failed without it** (found at review, before any push): R8 split the
  bundle's edition check into its static rules and a later export check, and the older row deletes only the first. A
  bundle whose edition's only fault is an undeclared export is now refused by its own test and row.
- **Seven older stubs rewritten** on the lines R8 changed; 50 more regenerated where R8 moved their context, each
  changed line as before and each removed line unique in its file. Every stub on `lockdown.ts` (33) applies and
  builds in a scratch worktree.
- **Three older rows renamed their tests**: their planted editions are now refused by a static rule before the
  child runs, so they name the export check's own tests. A fourth new row first missed: the probe let the
  lockdown's own refusal escape as an uncaught error, so the runner traced it outside the test; the probe now reports
  it as its result. The import row first named tests whose editions are clean: the hook judges only an admitted
  edition's files, so a child that bypassed the core's import loaded a clean edition the same way. It names the test
  where the hook refuses an undeclared built-in.
- **All 106 rows over a file R8 changed are red by their own assertions** (six capped streams, ids compared), and
  the four that missed, with every row on the changed lockdown test, were rerun red (19). The coverage gate passes
  21 of 21. The three rows added or changed last, and the time-limit row after its bound moved into `withinBound`,
  are red.

### 16.4 Adversarial pass

A fresh agent attacked R8 on an isolated copy of the code, loopback only, with three passes. It found nothing at
Critical, High or Medium, and three Lows:
- F67, reproduced by the builder: the dispatcher behind `fetch` stays on the global object under a symbol key. It is
  reachable only through the global object, which holds `process` too; NODE-11's text is narrowed to what holds;
- F68: a named pipe in a source directory blocks or crashes the static check, before any time limit;
- F69: the export check's test entry point does not check the name itself.

What held, with evidence:
- **The parse differential**: 86 variants, each run by the boundary and under V8 with a trap on every forbidden name,
  with no miss, rerun by the builder on the head; a positive control, the same harness with a checker that admits
  everything, flags the heritage case: identifier escapes, line terminators in comments, hashbang, HTML-like comments, static blocks,
  `using`, decorators, accessor fields, JSX in JavaScript, deferred imports, import attributes, labels, tagged
  templates, every heritage spelling, destructuring and loop targets, and regular expressions after every keyword
  that changes how a slash is read.
- **The checker**: it reads no configuration from the edition; the bundle's install wrote nothing outside its root
  under link, workspace, traversal and tarball-entry attacks; a forged report line is ignored, and the report cannot
  be poisoned through the built-ins.
- **The lockdown's reachability**, without the network globals: sweeps from every global an edition may name, their
  instances, and what the console's formatter hands a callback (about 16,000 objects) found no route to the global
  object, `process` or a dispatcher; rerun by the builder on the head's build, with the same count and no hit, and a path planted to the global object is found.

### 16.5 Reduction pass (diff)

A fresh agent read R8's diff with the four questions. Applied: the set of core values an edition may import, which
nothing read (rule (a) refuses every value import of the core), and the header sentence that described it. Not
applied, for the owner:
- the child's checks for a core value, a pin gate and a registry, which no edition can now hold (rule (a) and the
  load hook refuse every way in); unlabelled, so a second layer to label or let go;
- the empty environment constant, which could be a literal;
- the child's re-reading of the entry's file name, for a finding's label only;
- the kind names, listed in the boundary and again in the child (older than R8).

`Reduction pass (diff): −3 lines · 0 duplicates removed · 1 dead path removed · 0 protected kept · 4 findings below`
(the four above).

### 16.6 Gates

- `node scripts/check.mjs` in a capped scope on the head before this section's last edit: 22 steps, each exited 0.
  The suite passed 2,146 tests in 138 files, with 7 skipped as declared. Its first full run found F70.
- Rows and stubs as in §16.3. Lint and both typecheck configurations are inside that run.
- The leak gate is clean on the tree and the history. No changed file or commit message names a host, a person or a
  credential. The overlap check against the private notes found phrases in the first drafts of the rules and the
  tests; each was reworded, and a second check finds none.
- `main` had not moved; the branch holds it.

## 17. R9: one way edition code is loaded, and free names by allowlist

A further outside review of R8's parked head found that an edition the boundary admits reaches `process`, by way of
the global object, wherever it is imported in a process that has not run the lockdown, and that `pin approve` imports
it so (F71, Critical, confirmed by the architect). It is R8's Critical class a second time: a tool of the host's that
loads an edition by a road other than the node's. The gate approved a class-level redesign: this inventory first, then one loader, then a
stricter rule (c). The reproductions are private; the committed tests rebuild each class from its description.

### 17.0 Every place that runs or imports edition code (written before any R9 code changed)

"Edition code" here is any module an edition ships, or one that stands in for an edition: an edition package, a planted or hostile
fixture edition, and the teaching edition's own source. Measured by reading every `import(`, `require(`,
`createRequire`, `import.meta.resolve`, `Worker` and preload site in the tracked tree (the deletion stubs aside),
every static import of an edition's source, every script in `package.json`, both workflows, `scripts/` and the
documented commands. "Locked down" means `lockDown()` ran in that process before the import.

**Operator and node paths (shipped, or run on an operator's edition):**

| # | Where | What loads, by which path | Locked down | R9 |
|---|---|---|---|---|
| 1 | `node/cli.ts` (the entry, `clearseal-node`) | the configured edition, by name: `editionFilesFor`, then `lockDown()`, then `importEdition` | yes | stays: the node's process is locked down and calls the one import; the namespace check is added there |
| 2 | `node/edition-files.ts` `importEdition` | the edition's entry (`import(entry)`), after a probe import of its `package.json` that the hook must refuse | the caller's | **the one door**: the only `import(` of an edition anywhere; it refuses to run in a process that is not locked down |
| 3 | `pinning/cli.ts` `loadDefinitions` (`npm run pin -- diff/approve/verify`) | any module path given, by `import()` in the operator's process, with the operator's environment and working directory | **no** (F71) | **moves**: pin loads the edition through the core's child loader; only a plain-data description crosses back |
| 4 | `test/boundary/supply-boundary.ts` export check and `supply-boundary-child.ts` (`npm run boundary`, `checkEdition`, `checkBundle`) | the edition by name from a scratch copy, in a child that locks down and calls `importEdition` | yes (child) | **moves**: the child becomes the core's one child loader; the boundary judges the description it returns |
| 5 | `node/start.ts` `startNode`, `startNodeFromEnv` | nothing: it takes definitions its caller already holds | the caller's | stated: no import of its own; its callers are rows 9 to 12 |
| 6 | `release/cli.ts` `bundle` (`release/bundle-tool.ts`) | nothing of the edition runs: npm packs it with `--ignore-scripts` | n/a | stated: no import, held by the structural test |
| 7 | `release/start-check.ts` schema worker, `node/lockdown.ts` probe | core modules and a JSON probe | n/a | stated: no edition code |
| 8 | The documented install (`npm ci … --ignore-scripts`), the build (`tsc`) | install-time scripts are refused by rule (g) and not run; the build compiles, it runs nothing | n/a | stated |

**Tests, harnesses and tools that import edition code in their own process:**

| # | Where | What loads | Locked down | R9 |
|---|---|---|---|---|
| 9 | `packages/teaching/test/hostile.ts` line 77, `selfApprove` | each hostile edition's entry, by `import()`, to build its own manifest; the editions assign the process's environment at load | **no** | **moves**: the manifest is built from the test's own copy of the tool's data; the edition is no longer imported |
| 10 | `packages/teaching/test/node.ts`, `manifest.test.ts`, `exec-fixture.ts`, `one-writer.test.ts`, `writing.test.ts` | the teaching edition's own source (`../src/*.ts`), statically, for in-process nodes and the manifest drift test | no | stated: first-party source of this repository, reviewed with it; listed by the structural test |
| 11 | `packages/teaching/test/tour/tour.ts` (`npm run tour`), `spikes/2010-interop/probe.ts` | the teaching edition's source, through row 10's harness | no | stated as row 10 |
| 12 | `packages/core/test/pinning/cli.test.ts`, `node/start.test.ts` (pin) | test-written definitions modules, through row 3 | no | **moves** with row 3: the tests write edition packages and pin loads them through the child |
| 13 | `packages/core/test/node/edition-routes.test.ts` | the route and timeline probe fixtures, by `import()` | yes, in the test process | stated: first-party fixtures, imported after the lockdown on purpose to probe it; listed |
| 14 | `packages/core/test/node/module-kinds.test.ts` | test-written module-kind cases, by `import()`, to record the format Node gives each, then after the lockdown | partly | stated: their bodies are fixed constants the test writes; the test measures Node itself; listed |
| 15 | `packages/core/test/release/loads.test.ts` | the installed teaching edition's built entry, to record which files a start loads | no | stated: the first-party edition this repository builds; listed |
| 16 | `packages/core/test/fixtures/tools.ts`, `containment-tools.ts`, imported statically by the transport and containment tests | definitions modules, not editions (no package); their headers regenerate their manifests with `npm run pin` | no | **changes**: pin no longer loads a bare module, so the headers name a test-side regeneration that imports the fixture statically |
| 17 | Every test that starts the node's entry as a process with `CLEARSEAL_EDITION` (release, bundle, installed, lockdown, network-globals, teaching lockdown and p1-exit tests), `dev/as-harness/walkthrough.ts`, the bundle-offline job | the edition through row 1 | yes | stays: the node's path |
| 18 | `packages/core/test/node/edition-files.test.ts` | test-written editions, in children it starts with script text: each locks down, then `editionFilesFor` and `importEdition`; one calls `importEdition` without the lockdown and is refused by the hook probe | yes, but the one refused | stays: it tests the one door itself; the refusal without the lockdown becomes `importEdition`'s own |
| 19 | `packages/teaching/test/fixtures/lockdown-probe` | a fixture edition, through the node's entry (row 17) | yes | stays |

**Script text handed to a child node**, which a parser of this repository's files reads as a string, not a call:
`edition-files.test.ts` (row 18, the only one that loads an edition), `node/lockdown.test.ts`, `node/preload.test.ts`,
`containment/corrections.test.ts`, `boundary/install-time.test.ts`, `pinning/vectors.test.ts`,
`tooling/deletion-baseline.test.ts` and the release check's worker source (`release/start-check.ts`). The structural
test lists these files by name, so a new one is named before it passes, and states that it cannot read inside them.

**Workers:** the schema pool's worker (`transport/schema-pool.ts`, the release check's variant in
`release/start-check.ts`) and its tests run the core's schema worker, never edition code.

**Not edition code, read and set aside:** `dev/as-harness/server.ts` and `walkthrough.ts` (the identity provider and
the client library), `spikes/0100-protocol/probe.ts` and `spikes/2010-interop/probe.ts` (the protocol library), the
workflow scripts' tests (their own source as `data:` modules), `test/containment/*` (the harness and the cage),
`test/node/lockdown.test.ts`, `preload.test.ts` and `release-start.test.ts` (the core, test-written preloads),
`test/pinning/vectors.test.ts`, `scripts/*.mjs` (they spawn tests; none imports a module by a computed path), the
leak gate and the lint configuration, the packages' `build` scripts (they remove `dist` and run the compiler), and
provenance's `npm pack` (scripts disabled; it packs, it runs nothing).

**The documented commands that load an edition:** `npm run pin -- approve` (`node/RULES.md` NODE-1 and NODE-9's limits,
the teaching README's store section, `docs/canonical-form.md`'s regeneration note, the CHANGELOG's operator path),
`npm run boundary -- <bundle>` (README step 2, release RULES), the node's entry (README), and `npm run tour`. R9 moves
the first two onto the one loader and rewrites NODE-1 and the teaching README to say pin loads the edition the node's
way; the work orders under `docs/work-orders/` are history and stay as written.

**How "one loader" is read here (decision-needed, Confirm).** A node serves its handlers in its own process, so it
cannot take the edition back as plain data from a child. The one door is therefore `importEdition`: the only import of
an edition's entry in the repository, refusing to run in a process the lockdown has not locked down. The node's entry
calls it in its own locked-down process (row 1). Every other purpose (the export check, pin, any later tool) reaches it
only through the core's child loader: a child process that locks itself down as the export check's did, and whose one
authenticated report line is all that comes back, as data. So the node, the export check and pin load an edition by one function, under one lockdown,
and only the node keeps the values.

**What the structural test holds**, built from this list: every `import(` and `require(` in the repository (core,
command-line tools, scripts, teaching, spikes, harness) is read with the TypeScript parser. One whose specifier is a
string literal naming a built-in or a module of this repository that is no edition passes. Every other is listed by
file and count with its row above, and `importEdition`'s is the only one that may take an edition's path. A static
import of an edition's source is listed the same way (row 10). A new site fails the test until it is named.

### 17.1 What was built

| Item | Class | Built | Rule |
|---|---|---|---|
| R9-1, the loader | a road to edition code other than the node's (F71) | `loadEdition` (`node/edition-loader.ts`) runs `node/edition-child.ts` from a scratch copy of the core and the edition: locked down first, then `editionFilesFor` and `importEdition`, its purpose's work there, and one nonce-bound report line of plain data back. The export check's child moved into the core as its `exports` purpose; the boundary's own child is gone | NODE-12, rule (k) |
| R9-1, the one door | the same | `importEdition` runs `verifyLockdown()` first, so no process that is not locked down imports an edition; its hook probe, now after that check, is labelled belt-and-suspenders | NODE-12, NODE-9 |
| R9-1, pin | pin imported the edition unlocked, as the operator | `npm run pin` takes `--edition <package dir>` and loads through the loader in two phases: the schema's prefix first, then the definitions with the variables under that prefix alone. The parent parses the manifest before the child runs and writes only what it re-parses from the child's | NODE-1, NODE-12 |
| R9-1, the structural test | a new road added unseen | `test/node/one-door.test.ts`, from §17.0: every load site by file, count and row; the edition's entry in `importEdition` alone; static imports of the teaching edition's source; `createRequire`, `import.meta.resolve` and `Worker`; every file whose text a child runs | NODE-12 |
| R9-2 | a name the file does not bind, answered by an accessor on a prototype of the global object (F71) | Rule (c) binds every identifier with the TypeScript checker (one program per file, no library, the file a module). A name with no value binding in the file (a type, an interface, an ambient or JSDoc declaration, a body-less signature, a type-only import, `arguments` at the top) must be in `PERMITTED_GLOBALS`. A write to a global, a member of one or a prototype (assignment, compound, update, `delete`, destructuring and loop targets, the defining calls of `Object`, and `__defineGetter__`/`__defineSetter__`), and any `__proto__` write, is a finding | rule (c) |
| R9-3 | the thenable namespace (F72) | `importEdition` requires `util.types.isModuleNamespaceObject`; the boundary refuses a `then` export in every form, in every file | NODE-9, rule (c) |
| R9-4 | RT8-3 to RT8-5, F68, F69 | F73 to F75, F68, F69 as their rows say | NODE-12, rule (k) |
| hostile.ts:77 | the test runner imported hostile editions (F78) | the manifest from the test's own data | §17.0 row 9 |

Decisions, with what was measured:
- **One loader, two ways out** (§17.0's reading, Confirm). The node keeps the values in its own locked-down process;
  every tool gets data back from the child.
- **The read grant.** `--allow-fs-read=<install>` alone runs the lockdown, the walk, the hook and the import on Node
  24.21 (Linux, measured); `/proc/<parent>/environ` is refused, and the child reports whether it can read the install's
  parent. CI's Windows leg runs the same suites.
- **The permitted globals** (F76, Confirm). Every own property of the global object after the lockdown, less those that
  load code, reach the process or the global object, hide what they do, or reach another thread. Measured: the
  first-party editions and probes use 23 free names, all in the list. A test locks a child down and finds each name an
  own property of the global object.
- **The binder.** `getSymbolAtLocation` on a per-file program. A declaration counts only if V8 makes a binding of it in
  that file; the matrix below is the check.

### 17.2 Tests and red-proofs

- **`test/boundary/free-names.test.ts`** (new). 35 unbound uses and 17 bound ones are each run first under V8, in a
  child with no lockdown and an accessor on `Object.prototype` under the case's name. The boundary must name every case
  where the accessor fired and none where it did not. The cases include:
  - reads, writes, compound writes, updates, destructuring and loop targets;
  - escapes, class fields, computed keys and default parameters;
  - ambient, interface, type alias, type-only import, JSDoc typedef, global augmentation and body-less signature;
  - a block's function outside its block, and files with no import or export.

  A control shows no other rule names any case. The permitted list is held in a locked-down child. Every write form is
  refused; the alias limit and a fresh object pass.
- **`test/node/then-export.test.ts`** (new, loopback only):
  - 12 export forms are refused, and so is a `then` carried on by `export *`, where it is given;
  - the export check alone refuses a thenable by the namespace check;
  - signed and started by the core's entry with the release check on, the node refuses it;
  - the sibling-namespace limit is refused statically, and the export check judges the sibling's exports.
- **`test/node/one-door.test.ts`** (new). It holds §17.0's list. A planted computed import in core source fails it
  (measured).
- **`test/pinning/cli.test.ts`**:
  - the prototype-accessor edition reaches nothing under `pin approve`, and its control, the same edition imported
    with no lockdown, does reach `process`;
  - pin's child holds the edition's variables alone, runs outside any checkout, and cannot write;
  - an edition's escape sequence is printed escaped, and forges no line;
  - `--definitions` is refused, naming `--edition`.
- **`test/boundary/supply-boundary.test.ts`**:
  - RT8-4: a builder's accessor is a control, and a schema with `toJSON`, a `Map` or a class instance is no plain JSON;
  - F68: a named pipe at four places is refused by name, by the static rules and by the export check, each in a child
    with a time limit; the test skips on Windows, declared;
  - F69: the export check alone refuses four names;
  - the report and refusal tests carry the read grant.
- **`test/boundary/bundle.test.ts`**: the boundary's command prints an escape sequence, a forged summary line and a
  right-to-left mark escaped, with one summary line.
- **`test/node/edition-files.test.ts`**: without the lockdown the one import refuses to run, by `verifyLockdown`'s
  message.
- **`packages/teaching/test/lockdown.test.ts`**: the probe edition's only static findings are its writes to the
  built-ins (rule (c)'s second layer); the export check admits it, and the node serves it.

### 17.3 Deletion rows

- **New, 16:** the one import's lockdown check, its namespace check and the structural test; rule (c)'s unbound-name,
  global-write, `__proto__` and `then` rules; a special file in the boundary (and before any other rule) and in the
  loader; the loader's package-name check, read grant and read refusal; the built list's controls and the schema's
  plain-JSON check; pin's escaped output.
- **Moved, 18:** seven rows now name the core's child and eleven the loader, each stub rewritten. 30 stale stubs were
  regenerated in all, one hunk each, from the committed file.
- **Exempt, 1:** the hook probe after the lockdown check is labelled a second layer (`belt-and-suspenders:`), and its
  row is an exemption with that reason.
- **Results:** all 46 rows red by their own assertions. Two first missed because their stubs broke TypeScript's
  narrowing, so the copy did not build; both were rewritten to keep the types and are red. The 93 other rows over a
  file R9 changed are red on the new tree, ids compared (93 of 93). After the reduction (§17.5), four stubs whose context moved
  were regenerated, and the 122 rows over its files were run again (§17.6).

### 17.4 Adversarial pass

A fresh agent attacked R9's code head on an isolated copy, loopback only, in three passes: rule (c) against V8, the
loader and pin, and roads around the structural test. The builder reran each Medium-or-above reproduction on the
current head, and each reproduced (F82's eight write forms and F81's reach under the lockdown measured by the builder):
F79 to F82, the stop. Lows: F83 (the pass's report), and F84, which confirms F72's stated limit. Its
documentation items (NODE-12's text, NODE-9's old limit, the teaching README) were fixed in the commit after the head it
attacked.

What held, with evidence:
- **Rule (c):** of 25 resolution cases (catch, loop and switch scopes, labels, a block's function outside its block,
  static blocks, getters named like globals, `arguments`, default exports), 16 were named and 2 bound with no lookup;
  the 7 misses are F81's one shape across seven function forms. Every permitted global is an own property of the
  global object without the lockdown too. Write forms: 9 of 20 named; F82 is the rest.
- **The loader:** a child that would not end was killed at its limit; writing, spawning and a direct read outside the
  copy were refused. An edition that names `process` cannot pass the boundary, so the export check is not open by
  F79's road.
- **The structural test:** it lists every site in the tree as it says; planted computed imports and a bare
  `createRequire` fail it. No load of an edition outside the one import was found in the tree.

Positive controls: the oracle names each case's control variant; a direct write and a direct `defineProperty` are
named; with a plain list, pin's diff and manifest agree and the old manifest refuses the changed tool.

### 17.5 Reduction pass (diff)

A fresh agent read R9's diff with the four questions. Applied:
- the loader's copy of the `node_modules` walk, now the one in `edition-files.ts`;
- the core's package name and the tag fields, from their one home;
- the report marker, defined once;
- the boundary's copy of the unshipped list, and its time-limit alias;
- a one-line helper in the teaching test.

With them, the full check's two gaps and three stale texts:
- the core's environment inventory named the child's two reads;
- the structural walk skips a checkout nested inside the repository;
- the deletion runner's entry for the removed child, the export check's comment, and the two fixture headers, which
  now give a command that writes the committed manifests (measured, hash equal).

Not applied, for the owner:
- the prefix rule checked in the child as well as in pin;
- the kind names in the boundary and the child (older than R9);
- `--definitions` kept as a refusal that names `--edition`;
- the child's branch for an unknown purpose;
- the two harnesses that sign and start a node in `then-export` and `network-globals`.

`Reduction pass (diff): −5 lines net · 6 duplicates removed · 1 dead path removed · 2 protected kept · 5 findings
below` (the five above; the net count includes the inventory entry, the walk's skip and the headers).


### 17.6 Gates

- `node scripts/check.mjs` in a capped scope on the stopped head before this section: 22 steps, each exited 0. The
  suite passed 2,167 tests in 141 files, with 7 skipped as declared. Its first full run found the two gaps fixed in
  §17.5 (the environment inventory and a nested checkout in the structural walk).
- Every row over a file R9 changed is red by its own assertion, ids compared (§17.3): the 46 R9 rows, the 93 others,
  and the 122 over the reduction's files. Every stub applies. The coverage detector passed 21 of 21.
- The leak gate is clean on the tree and the history. No changed file or commit message names a host, a person or a
  credential. The overlap check against the private notes found phrases in the first drafts of the tests and the
  commit messages; each was reworded, and a second check finds none.
- `main` had not moved; the branch holds it. CI's run on the stopped head is reported with the stop.

## 18. R10: the loader checks what it loads, and pin reads the edition once

R9 stopped on its own adversarial pass (§17.4): pin's child loaded an edition no check had read (F79), and pin showed
one diff and wrote another manifest (F80); rule (c) bound a parameter's default to the body (F81) and its write check
missed forms (F82). The gate approved R10: the one loader becomes check-then-load, with the boundary's static rules
moved into the core; pin reads the edition once; F81 and F82 fixed in rule (c); and the permitted globals narrowed
(F76). It added one clause to the stopping rule: where the static rules miss a form, and a committed test proves
the lockdown refuses that same form, the miss is logged Low and does not stop the round; any other miss keeps its
severity.

### 18.0 What R10 changes in §17.0's list (written before any R10 code changed)

§17.0 stays the inventory; these rows change, and one is added. Measured on R9's stopped head.

| # | Where | R10 |
|---|---|---|
| 3, 12 | pin (`pinning/cli.ts`) through `loadEdition` | **changes**: `loadEdition` refuses a link or special file in the edition's tree, copies the tree, runs the static rules on that copy, hashes it, and spawns no child while any finding stands; the child loads only files with those hashes. The child returns one plain description of the definitions, and pin diffs and writes from that data alone |
| 4 | the export check (`checkEdition`, `npm run boundary`) through `loadEdition` | **changes** as row 3: the static rules run inside the loader, on the copy the child loads, not beside it |
| 1 | the node's entry, `importEdition` in its own process | **unchanged, stated (decision-needed, Confirm)**: no static check at start. On a release the edition's files are the bundle's, which the boundary checked before release and the signed listing and NODE-9's hashes hold at start; in development mode nothing checked them, as RI-47 states for the whole tree. A check at start would bring the parser into the node's process, before the release check's closure is judged |
| 18 | `test/node/edition-files.test.ts`, children given script text | **grows**: the tests proving the lockdown refuses a form the static rules also refuse (the gate's new clause), and the red-proofs that once reached an edition with findings through the export check or pin, run the edition in such a child: locked down, then `editionFilesFor` and `importEdition`. Test code only, listed by the structural test with row 18 |
| 9, 10, 13 to 17, 19 | | unchanged |

**The checker moves into the core.** The static rules (`checkSource` and what it reads) move from
`test/boundary/supply-boundary.ts` to the core's source, beside the loader. They read an edition's files and never
import them. Their parser (TypeScript, pinned exactly) becomes a runtime dependency of the core, imported only by the
checker, which neither the node's entry nor anything it reaches before the release check imports. The bundle rules and
`checkEdition` stay in the boundary's module, as callers of the loader.

**Added while R10 was built** (measured on its head; the structural test names each):

| # | Where | What loads | Locked down |
|---|---|---|---|
| 18a | `packages/core/test/node/locked-import.ts` | row 18's child as a helper for other suites: a test-written edition copied into the repository's `node_modules` for one run, then a child that locks down and calls `editionFilesFor` and `importEdition`. It proves the lockdown alone refuses a form the static rules refuse too, or miss (F77's limit) | yes |
| 18b | `packages/core/test/boundary/child-alone.ts` | the core's own child (`dist/node/edition-child.js`), started as the loader starts it, with the static rules' findings taken away: it proves the child's own layers (the report's nonce, one report required, the one import, the Proxy refusal, the permission model, the hold to the digests) on editions the rules refuse | yes (the child) |

Neither is reachable from any source file. `test/release/tree.ts`, the helper that builds the test release tree, now
copies the closure of the core's declared dependencies, not a list of its own: the parser is now one of them, so the
listing counts nine packages. Row 3's tests in `node/start.test.ts` now run pin as its own process (`npm
run pin`'s command), since that test's process has started nodes and is locked down.

### 18.1 What was built

| Item | Class | Built | Rule |
|---|---|---|---|
| R10-1, the checker in the core | an unchecked edition reached the child (F79) | The static rules (a) to (i) moved from `test/boundary/supply-boundary.ts` to `node/edition-check.ts`; `checkTree` returns the findings and the digest of every file it read. The parser, `typescript` 6.0.3, is the core's second runtime dependency, pinned exactly, imported by that file alone | NODE-12, rule (k) |
| R10-1, check then load | the same | `loadEdition` walks the tree and refuses a link as it refuses a special file, copies it, runs `checkTree` on the copy, returns the findings and starts nothing while any stands, and hands the child the digests; the child's walk must equal them (`heldToChecked`) before the lockdown and the import. The output of every child is read by one function, `childOutcome` | NODE-12 |
| R10-1, NODE-12 | the child was the edition's whole hold | NODE-12 states the static rules as the first layer and the child (lockdown, hook, permission model, nonce, time limit) as the second, and the node's own start as unchanged | NODE-12 |
| R10-2 | pin showed one list and wrote another (F80) | The child returns the hashed entries of the list, copied plainly and once; pin validates them, diffs the old manifest against them as data, and writes the manifest built from the same entries | NODE-1 |
| R10-3 | a parameter's default bound to the body (F81) | `seenFrom`: a declaration in a function's body does not bind a name used in that function's parameters | rule (c) |
| R10-4 | write forms the rule missed (F82) | The write rule reads through a comma, `call`, `apply` (a literal list), spread arguments (a literal array), a copied or destructured defining function (refused as `defining-alias`), a prototype through `constructor`, `__proto__` or `getPrototypeOf`, and an import of a built-in module as a global; a list or spread it cannot read is refused (`defining-call-unread`) | rule (c) |
| R10-5 | the permitted globals (F76) | 22 names, those the first-party editions use; how to add one is in the list's comment and NODE-12 | rule (c), NODE-12 |
| R10-6 | the structural test by spelling (F83) | Not built: reading load sites from the binder is a rewrite of the structural test, not a cheap change; F83 stays Low and logged | — |

Decisions, with what was measured:
- **The node's own start** runs no static rule (§18.0, Confirm). Measured: no file the node's entry reaches imports
  `edition-check.ts` or the parser; only the loader, the child-alone harness and the boundary's tests do.
- **What the child is handed.** The digests of the copy the rules read, by path; the child's walk must hold exactly
  those paths with those bytes, `package.json` included.
- **Tests that ran refused editions through the export check** now run them where the layer lives: the one import
  alone (`locked-import.ts`) or the child alone (`child-alone.ts`). The loader itself has no way to skip the rules.
- **The bundle check** no longer runs the edition's rules itself on the installed edition: the loader runs them on its
  copy first. It still starts no loader while the bundle has a finding of its own (rule (k)).

### 18.2 Tests and red-proofs

- **`test/boundary/free-names.test.ts`:**
  - nine F81 cases (declaration, expression, arrow, method, setter, constructor, async, generator, destructured
    parameter), each looked up on the prototype by V8 and named by the rule; three bound counterparts (an earlier
    parameter, a module binding, an enclosing function's) neither;
  - 16 write forms, each run under V8 with no lockdown to show it writes its target, and each refused;
  - F77's limit: eight forms through a binding, each writing under V8, none named, and each refused with a
    `TypeError` when imported locked down through the one import;
  - the list is exactly the 22 names; each of the 88 names R10 removed is named in one planted file, and the 22 pass.
- **`test/pinning/cli.test.ts`:**
  - the prototype-getter edition is refused by pin's static rules, writes nothing and no manifest; the lockdown alone
    holds the same edition;
  - an edition that names `process` is refused before any child, and a shipped link before anything is copied;
  - F80: a list whose own `map` answers differently on its first read, and a list that differs on every load
    (`crypto.randomUUID()`), each show the manifest pin writes; the first fails on R9's pin (measured on R9's head);
  - pin's child holds the edition's own variables alone: a tool built from them is pinned as the node would build it.
- **`test/boundary/supply-boundary.test.ts`:**
  - each edition the rules refuse is refused by the export check alone with the rules' own findings, and none runs;
  - the child alone, with no rule before it: F2, a guessed nonce, an undeclared built-in, a Proxy, a core value
    re-exported, and a write with no write grant, each refused by its own layer;
  - the child alone, handed digests that are not its copy's, loads nothing;
  - a report line an admitted edition prints with a guessed nonce is not read as the child's;
  - a link in the tree is refused by the loader before the copy.
- **`test/node/edition-files.test.ts`:** a walk is held to the recorded digests: another digest, a missing, an extra
  or a renamed path, and none at all are refused; the same set passes.
- **`test/node/then-export.test.ts`:** the thenable is refused by the static rule and runs none of it; the one import
  alone refuses it locked down; the sibling-namespace limit is refused statically, and the one import alone takes the
  sibling's namespace.
- **`test/boundary/bundle.test.ts`:** a bundle with a finding of its own runs no export check: an edition whose only
  fault is export-level shows none. **`test/release/sign.test.ts`:** the listing counts nine packages.
- **`packages/teaching/test/lockdown.test.ts`:** the loader refuses the probe edition by its static findings alone; the
  node still starts and serves it, locked down.

### 18.3 Deletion rows

- **New, 18:**
  - the loader's link refusal;
  - the hold to the checked digests, in the walk and in the child's call of it;
  - pin's single load and its plain copy;
  - the parameter scope;
  - each write form the rule now follows: a comma, `call`, `apply`, spread arguments, a built-in module's object,
    and a prototype through a member or through `getPrototypeOf`;
  - the two refusals of what it cannot read, and the two of a defining function taken as a value;
  - the narrowed list, whose stub adds one name back.
- **Moved, 26:** stubs that move with the static rules to `node/edition-check.ts`, unchanged but for the path.
- **Regenerated, 26:** one hunk each, from the committed file. Two first broke TypeScript's narrowing, so the copy did
  not build; both were rewritten to keep the types.
- **Retargeted:** the check-first row moved from the boundary to the loader. The child's own layers moved to tests that
  run the child alone (§18.2), which their rows now name: the nonce, the required report, the one import, the Proxy
  refusal, the permission model. Rows naming renamed tests were renamed with them, the titles diffed against R9's.
- **Removed, 1:** the bundle's own run of the edition's rules, which the loader now runs first. Its row and lock line
  went with it, and its test is named by the loader's check-first row. The bundle's gate on its own findings stays,
  with a new red-proof: a bundle with a finding of its own runs no export check on an edition whose only fault is
  export-level.
- **Results:** 155 rows over every file R10 changed. 151 were red at once; the four misses were the two stubs above
  and the two bundle rows, and each was fixed. Then 168 rows over the bundle's helper and every importer of the release
  tree were all red, ids compared, every stub applying. The coverage detector passed 21 of 21.

### 18.4 Adversarial pass

A fresh agent attacked R10's head on its own scratch copy, by probes that import the repository read-only, loopback
only. The builder reran every probe on the current head and rebuilt output, and each gave the pass's result: F85
(High), F86 and F87 (Medium). Low: F88. **The round stops on them** (§18.6).

What held, rerun by the builder:
- **Rule (c)'s names:** of 81 resolution cases (static blocks, class fields and computed keys, catch-parameter
  defaults, loop heads, `switch`, labels, `using`, 15 parameter-default shapes, and parser differentials: type
  arguments in a `.js` file, line terminators in comments, odd whitespace, hashbang, HTML-like comments, escapes), V8
  looked the name up in 72 and the rule named every one; none bound wrongly.
- **The lockdown's reach:** 617 objects reachable from the 22 permitted names and the two built-in modules an edition
  may import, every one frozen; of 532 setters among them, the only ones over shared state are F86's.
- **The node's start:** the static closure of the entry is 71 files and the modules a start loads are 495, none of
  them the checker or the parser.
- **The loader:** 17 shapes (a static finding, a link deep in the tree, a link under the edition's `node_modules`, a
  nested CommonJS scope, an uppercase extension, a declaration-file import, a `main` or `exports` target the rules did
  not read, a percent-escaped entry, a backslash specifier, a name of a built-in) were each refused at the stage
  expected, or loaded only checked bytes.
- **Pin on the honest path:** the diff and the manifest come from the same entries; a duplicate is shown and nothing
  is written; labels cannot collide. Even under F85 the shown diff equals the written manifest: what F85 breaks is
  that the entries are the edition's.

### 18.5 Reduction pass (diff)

A fresh agent read R10's diff with the four questions. **None was applied on the stopped head.** The largest cut merges
the test harness's child launch with the loader's, which F85's fix changes, and each cut needs the rows over its files
and the full check run again, so the list goes to R11 with the fix:
1. `test/boundary/child-alone.ts` repeats `loadEdition`'s setup and child launch line for line; one launch function
   shared by both (one more export of the loader, the owner's call) is about −20 lines and one mechanism.
2. `test/node/locked-import.ts` and `edition-files.test.ts`'s `inChild` write and start the same locked-down child; one
   helper with the working directory as a parameter is about −12 lines.
3. `runExportCheck` is an alias of `checkEdition`, kept for its callers' names: −3 lines.
4. `checkSource` is a one-line wrapper over `checkTree` that no source file calls; it can live with its test callers.
5. The boundary's re-export of the rules' names is used; dropping it touches ten files for −2 lines (only with 4).
6. `checkBundle`'s options parameter is passed by no caller.
7. The loader's re-export of the edition-name pattern has no importer (checked: the core's `index.ts` exports a
   different constant of the same name).

Unlabelled near-duplicates, for the owner: the edition-name pattern in the rules and the one in the release's name
check differ (length and one character), and nothing says whether on purpose.

`Reduction pass (diff): 0 lines removed on the stopped head · 7 findings below (to R11) · 0 protected touched`

### 18.6 Gates and the stop

- `node scripts/check.mjs` in a capped scope on the head before this section: 22 steps, each exited 0. The suite
  passed 2,184 tests in 141 files, with 7 skipped as declared.
- Every row over a file R10 changed is red by its own assertion, ids compared (§18.3). Every stub applies. The coverage
  detector passed 21 of 21.
- The leak gate is clean on the tree and the history. No changed file or commit message names a host, a person or a
  credential. The overlap check against the private notes found phrases in drafts of the source, the tests and two
  commit messages; each was reworded (one message by amending the unpushed commit), and a second check finds none.
- `main` had not moved (`26f9bfe`); the branch holds it.

**The stop.** R10's adversarial pass found a new High (F85) and two new Mediums (F86, F87), each rerun by the builder.
Under the kickoff's rule the round stops here and is not parked. Every other R10 item is built, tested and held by a
row. The questions for the gate:
1. **F85 (High).** Refuse, in the loader, the edition names that place its files on the core copy's resolution path,
   checked before anything is copied? Or install the core copy where no edition's files can be on that path? The
   builder recommends both: the refusal is one line, and the placement removes the class.
2. **F86 (Medium).** Should the lockdown delete the legacy `RegExp` statics (19 accessors), with a test that each is
   gone after the lockdown? Recommended. It is a lockdown change, NODE-3's to state.
3. **F87 (Medium by the clause).** Add the 27 measured forms to the committed limit test, which makes them Low under
   the gate's clause? Or restate rule (c)'s write check as covering writes named directly, with the lockdown the layer
   for every other form? Recommended: the tests, since the measurement exists, and the statement as well, because the
   pass shows the form space is open-ended.
4. **Confirm** §18.0's reading that the node's own start runs no static rule (unchanged from R9). The pass measured
   that the entry's closure reaches neither the checker nor the parser.

## 19. R11: the core and the edition resolve from separate roots

R10 stopped on its adversarial pass (§18.6). R11 closes F85 at its class (edition placement, last seen in R6's RI-46):
where an edition's files sit must never decide what the core resolves. It also removes the legacy `RegExp` statics
(F86), commits F87's forms to the lockdown's limit test, and refuses an import with a query or fragment statically (F88).

### 19.0 What R11 changes in §17.0's list (written before any R11 code changed)

§17.0 stays the inventory; these rows change. Measured on R10's stopped head (`1cb7f8f`).

| # | Where | R11 |
|---|---|---|
| 3, 4, 12 | pin and the export check, through `loadEdition` | **changes**: the edition's name is judged before anything is copied, against every name the core's tree holds, the core's own, a built-in's, and any name with a `node_modules` segment. The core and its tree are installed in a root of their own; the edition is copied into a second root, beside it, that no lookup from the core passes through. The child is given read access to the two roots only, and resolves the edition's name from inside the edition's root, through the one import |
| 1 | the node's entry, `importEdition` in its own process | **unchanged**: the edition is resolved from the core's own file, as npm installs it beside the core. Measured on R10's head: the bundle tool refuses both a scoped and an unscoped `node_modules` slot (RI-3), and an edition named as a package of the core's tree, before any bundle exists. Read: a node whose release check is off still lists its installed tree through the same refusal at start (RI-43). The release's refusals stay as the second layer of this path, and its first |
| 18a | `test/node/locked-import.ts` | **changes**: the test-written edition is copied into a scratch root of its own, no longer into the repository's `node_modules`, and resolved from there as the loader's child resolves it |
| 18b | `test/boundary/child-alone.ts` | **changes**: it calls the loader's own placement and launch, with the findings gate left out, instead of a copy of them (§18.5's first reduction) |
| 9, 10, 13 to 17, 19 | | unchanged |

**What the lockdown changes.** It removes the constructor's legacy match statics before it freezes, and its own check
refuses a process where `RegExp` holds any accessor but the species getter. Measured on R10's head: neither the core's
source, the teaching edition's, nor any package of the core's tree reads one.

**Confirm (decision-needed).** The class includes names in the core's scope, and the first-party editions are in that
scope. R11 refuses the core's own name and every name with a `node_modules` segment in any scope, and relies on the
separate roots for the rest of the scope: an edition named in the core's scope sits in the edition's root, where no
lookup from the core passes.

### 19.1 What was built

| Item | Class | Built | Rule |
|---|---|---|---|
| R11-1, the name before any copy | edition placement (F85; R6's RI-46) | One name rule, `nameRefusal` in the checker, read by the static rule (g) on any tree and by the loader before it makes its scratch directory: a name npm would not install; one with a segment ending in a dot or holding `~`, which a file system may read as another name; one with a `node_modules` segment; the core's own or any name its tree declares in a dependency map, optional and peer ones included (or one nested under such a name); a built-in's, with or without `node:`. The tree is checked before the built-ins, so a package that is both (the tree holds one) is named for the tree. Until the adversarial pass, the loader and rule (g) each held a copy, the tree was read through required dependencies only, and rule (g) admitted a built-in's or a `node_modules` name (§19.4) | NODE-12, rule (g) |
| R11-1, separate roots | the same | The scratch directory holds `core/` (the core and its tree) and `edition/` (the edition under `node_modules/<name>`), beside the child's empty working directory. No lookup Node makes from the core's files passes through `edition/`. The child is granted read access to the two roots only, and resolves the edition from `edition/`: `editionFilesFor(name, from)` walks from there, and the one import resolves the name from the same file. The lockdown's resolve hook gives that one resolution its parent (`editionParent`), keyed to `importEdition`'s own call; every other resolution keeps its own. In the node's own process `from` is the core's file, so nothing changes there | NODE-9, NODE-12 |
| R11-1, one placement and one start | §18.5's first two reductions | `placeEdition` and `runChild` are the loader's, exported; the child-alone harness calls them with the findings gate left out, and a structural test holds that nothing else names `runChild`. `locked-import.ts` places its edition in a scratch root of its own, no longer in the repository's `node_modules`, and is the one helper that starts a locked child for the edition-files tests | NODE-12 |
| R11-2 | process-wide match state (F86) | The lockdown deletes every own accessor of the `RegExp` constructor it captured at load but the species getter, ahead of the freeze, and its own check fails a process that still has one. Measured first: neither the core's source, the teaching edition's, nor any package of the core's tree reads one | NODE-3 |
| R11-3 | write forms the rule does not follow (F87) | The 29 forms, exactly as the pass ran them, in the committed limit test: each writes its target where no lockdown ran (measured per form, in a process of its own) and throws `TypeError` locked down. NODE-12 states the write check as writes it can name directly, every other form the lockdown's | NODE-3, NODE-12 |
| R11-4 | a read file loaded as a second module (F88) | A relative specifier carrying a query string or a fragment is a finding of rule (b); the load hook's refusal at load (NODE-9) stays | rule (b) |

Decisions, with what was measured:
- **The node's own start and the release path** keep their placement: npm installs the edition beside the core, and
  the one import resolves it from the core's file. Measured on R10's head, by running the bundle tool: an edition named
  with a `node_modules` segment, scoped or not, is refused by the release digest's slot rule (RI-3) before any bundle
  exists, and one named as a package of the core's tree by the tool's own name check. Read: a node with its release
  check off lists its installed tree through the same refusal at start (RI-43).
- **The class on R10's head, measured** with the table the new test ran then (56 names: the core's tree as its
  required dependencies give it, the core's own, every built-in's, `test`, two `node_modules` names, four case and
  look-alike spellings), each edition shipping a
  stand-in for every package of the core's tree. One was live: `@clearseal/node_modules`, whose stand-ins the core
  loaded. The core's tree's names were copied over the core's own dependencies and refused only because the merged
  copy failed the rules. The built-ins' names resolved to the built-in and were refused at load. The four spellings
  were refused by the name rule npm's names follow. On R11's head all 56 are refused at setup, before anything is
  copied, and so are the names the test's class has gained since: the tree's optional package, and four names a file
  system may read as another's.
- **The scope (§19.0, Confirm)** stands as written: the core's own name and every `node_modules` name in any scope are
  refused, and the rest of the core's scope is placed in the edition's root, where no lookup from the core passes.
- **An edition's import of the core** now finds nothing in the loader's child: the edition's root holds no core. The
  load hook's refusal of such an import is still proved in the node's own process (row 18's tests), where the core is
  beside the edition.

### 19.2 Tests and red-proofs

- **`test/boundary/placement.test.ts`** (new):
  - the name rule over the class, the core's tree read from the lockfile as the bundle tool reads it (a source apart
    from the rule): each name is refused at setup, with its reason, while the temporary
    directory the loader would use cannot be created, so a refusal after any copy would name that instead; and nothing
    is created;
  - each refusal names its reason, and a name outside the class (the teaching edition's) is admitted;
  - the separate roots, the name rule taken away: placed unjudged under each name of the core's tree, `fs`, `test`
    and two `node_modules` names, an edition shipping a stand-in for every package of the core's tree shadows none;
    the child's own report comes back (or, for a built-in's name, the one import's refusal of the built-in);
  - the separate roots, measured: a child that imports the loader's child's own modules from the placed core, with a
    resolve hook recording each resolution: every file lies in the core's root, none in the edition's, and a package
    of the core's tree is among them; and no directory Node's lookup reads from any directory of the core's root lies
    in or above the edition's root;
  - the edition's own paths: a link is refused at setup; a `main` or `exports` target that leads into the placed
    core's root is refused by its own finding (it leads out of the edition); an import of the edition's own name, or a
    subpath of it, is refused by its own finding, and with the rules taken away it shadows nothing. Each case names its
    finding: the stand-ins an edition here ships are findings of their own, so the stage alone would hold with the
    rule taken away (measured). Until the advisor's check before parking, this test asserted only the stage, and its
    escaping target stopped one directory short of the core's root.
- **`test/node/regexp-statics.test.ts`** (new): before the lockdown each of the 19 statics is an accessor; after it,
  none is, and the constructor holds only the species getter; the core's own patterns still match (groups, named
  groups, replacement by group, global matching, the approval route's shape); the check refuses a process where one
  static was fixed before the lockdown could delete it; and a locked-down edition that reads the last match through a
  literal's constructor, after the core matched a path holding a key, reads nothing and cannot write one.
- **`test/boundary/free-names.test.ts`:** the 29 forms the write rule does not follow, each measured writing where no
  lockdown ran, and each refused locked down (F87).
- **`test/boundary/supply-boundary.test.ts`:** rule (g) refuses an optional package of the core's tree, a built-in's
  name (one known only with its prefix too), a `node_modules` name and a short-name spelling, on any tree it judges.
  Two planted editions, an import carrying a query string and one
  carrying a fragment, each a finding (F88). The child-alone test of an edition that re-exports a core value now
  shows the edition's root holding no core.
- **`test/node/one-door.test.ts`:** `runChild` is named in the loader and the child-alone harness and nowhere else;
  the new test file is named with what its children run.
- **`test/boundary/child-alone.ts`:** the harness is now the loader's placement and start; `placedUnjudged` places an
  edition under its own name with the name rule taken away, by moving an admitted copy within the edition's root.

### 19.3 Deletion rows

- **New, 14:** the escape into the core's root and the self-reference (above); one for each name class the one rule refuses (the core's tree through every dependency map, a
  built-in's, a built-in known only with its prefix, a `node_modules` segment, a segment a file system may read as
  another name); the static rule's reading of the rule; the loader's refusal coming before its scratch directory; the
  separate roots (the stub puts the edition in the core's root, as R10 had it); the one import's resolution parent;
  the lockdown's removal of the statics, and its check; and the query and fragment refusal.
- **Retargeted, 4:** the rows that took away rule (g)'s name checks and the loader's now take away the one rule's lines
  and the loader's reading of it, and name the tests of both layers. The child-import row no longer names the
  re-export case: in the loader's child the separate roots now refuse that import first; the separate-roots row
  names it.
- **Regenerated, 19:** stubs whose lines or context R11 changed, one hunk each, from the committed files, each with its
  earlier change.
- **First run** (before the adversarial fixes): 150 rows, 147 red at once. Three missed for how their tests failed,
  not whether: a stub made the loader, the harness or a measuring child throw, or a message quoted a child's stack.
  The tests now fail by an assertion naming what was thrown; those rows and every row over the two test files were
  rerun, red.
- **Second run** (after the one name rule): 141 rows, every row touching a file the fixes changed or naming a test
  they changed, all red, ids compared, every stub applying. A third, after the self-reference and escape cases: the 13
  rows naming the placement test, all red. The coverage detector passed 21 of 21 after each run.

### 19.4 Adversarial

A fresh pass on `df61d0e` attacked placement on every path (the loader, the bundle tool, the bundle check, the release
digest, the node's own start with its check on and off), the resolution-parent swap, the `RegExp` statics and other
shared state, the write forms, and query, fragment and other specifier spellings. It ran each probe; I reran the one
that bears on R11's claim. After the fixes below it reran every placement probe on the new head.

**Placement: did the class come back?** No probe put an edition's code where the core resolves, on any path. The loader's
child was traced under the name rule taken away, with stand-ins for the whole core tree and a positive control: no
stand-in ran. The pass did find the class's *rule* incomplete (F89, F90). Neither had a load path: the separate roots
held in the loader, and the release check refused each in the node's own start. So I fixed both as gaps in the rule,
not a third recurrence of the class, and flag the ruling for the architect: if the gate reads an incomplete rule with
no load path as the class, this round should have stopped at F89.

| ID | Finding | Severity | Fix | Status |
|---|---|---|---|---|
| F89 | The core's tree had three definitions. The loader and rule (g) read required dependencies only; the bundle tool adds optional ones, the release check (RI-46) adds optional and peer ones. A pinned, installed optional package's name was admitted by the loader and by rule (g). The release check refused it in the node's own start; the separate roots held in the loader. The class test drew its names from the same set, so it could not see the gap. | Low (no load path) | One name rule (`nameRefusal`) read by rule (g) and the loader, over every name the tree declares in any dependency map, installed or not. The class test now takes the tree from the lockfile as the bundle tool reads it, with an optional package as its control. The tree's other definitions stay (the loader's install of the core, the bundle tool's pins, RI-46's walk): only the name rule reads the widest. | Fixed |
| F90 | Rule (g) admitted a built-in's name and a `node_modules` segment, which the loader refused. The loader turned its refusal into a finding, and the release check refused the slot. Both rules admitted a segment ending in a dot, which npm installs, and a file system may read as another name. | Low | The same one rule, which also refuses a segment ending in a dot or holding `~`, without predicting what a file system does with either. | Fixed |
| F91 | The release check's slot refusal stated that Node's ES resolver skips a directory named `node_modules`. Measured on Node 24.21: the ES lookup searches it as a `node_modules` of its own; CommonJS skips it. The refusal was right, its reason wrong. | Low (text) | The comment, the message, the test title and RI-3's red-proof now state the measured reason. | Fixed |
| F92 | In the node's own start, the release check's slot rule (RI-3) is the one layer against a `node_modules` slot; RI-46 walks into such a slot and admits it. Neither the node's start nor the bundle tool reads the new name rule: the start's name pattern admits a trailing dot (not `~`), and the bundle tool would build a bundle named `test` or with a trailing dot, which the bundle check then refuses through the loader. On Linux every case probed was refused; whether a trailing dot reaches another package's place on Windows is not measured. | Low (read, not run) | Not built: R11's brief keeps the release path's refusal as the second layer, and it holds. Backlog: have the bundle tool and RI-46 read the same rule. | Open; **Confirm (decision-needed)** below |
| F93 | The structural test that only the loader and the harness start the child matches the function's name; a computed member access would pass it. No shipped code reaches the function. | Low | Backlog, by the scope test. | Open |

**Confirm (decision-needed).** R11's aim is two resolution roots, one for the core and one for the edition. The
loader's child has them. The node's own start does not: npm installs the edition beside the core, and there the
release check's refusals (RI-3, RI-46, the digest) are what keep an edition's name out of the core's places (§19.0,
row 1, unchanged in R11 as written before any code). F92 is that path's gap.

What held, measured: the resolution parent applies only to the one import's own resolution; after the lockdown the
`RegExp` constructor keeps only the species getter, no reachable getter's value changed across matches, JSON, path,
URL, crypto and timer activity, and no shared mutable object is reachable; each write form probed was refused; a query
or fragment in an `exports` target, a re-export, an `imports` map entry, a self-reference and a conditional target are
each refused by the static rules, and by the child with the rules taken away. Two names (`con`, `nul`) are admitted
on every path; whether Windows reads them as devices in a package directory is not tested.

### 19.5 Reduction

A fresh agent ran the four questions over R11's diff; I checked each proposal against the tree.

- **Made:** the name rule held in two places (the loader and rule (g), with one message copied) is one function, and
  the loader's branch that could not fire after it is gone; the loader's re-export of the package-name pattern, which
  nothing imported, is gone; the test that names the statics carries its comment over the list. The loader's and the
  harness's own copies of placement and launch were made one in R11's first commit (§19.1).
- **Kept:** the static rule's and the loader's *readings* of the one rule are two layers, not two copies: rule (g)
  judges bundle and release trees the loader never places. The statics test lists the 19 by name, apart from the
  lockdown, which enumerates them; that is the test's own measurement.
- **Below, not made:** §18.5's three remaining items predate R11 and sit in test helpers that most rows read
  (an alias of the export check, a parameter of the bundle check nobody passes, a one-line wrapper of the walk used
  only by tests); and one output helper defined in two new tests. Each is a few lines.

**After the pass** (it ran on the round's first three commits, not on the later fixes), read by me, not made:
`declaredIn` in the checker and `declared` in the release tree check are two readers of the same dependency maps;
`treeNames` is a second walk beside `corePackages`; and the static rule's and the loader's readings of the one rule are
deliberate layers that carry no `belt-and-suspenders:` label. The owner labels them or lets them go.

Reduction pass (diff): net lines not separable (the merge and F89's walk are one commit: loader −16, checker +39, the walk and the new refusal included) · 2 duplicates removed · 1 dead path removed · 2 protected kept · 4 findings below

### 19.6 Gates

- `node scripts/check.mjs` on the source before the self-reference test: 22 steps, each exited 0; the main suite 2,202 tests in 143 files
  passed, 7 skipped as declared.
- Deletion rows: §19.3. The coverage detector: 21 of 21.
- The leak gate over the tree and the history; tsc and eslint over every changed file.
- CI on the pushed head: in the park report.

## 20. R12: the rules read as V8 reads, the lockdown holds on its own, and the entry checks the edition by the rules

A third outside review of R11's head (`a88e3af`) found three things. The architect confirmed the first:
- **F94, Critical:** the static rules parsed a file that neither imports nor exports as a script, though Node runs it as
  a module. So the rules and V8 could read one file as different code, and an edition hid a use of `process` from every
  rule.
- **F95, Medium:** the node's own start ran no static rule. Only an operator step that nothing verifies put an edition
  under them.
- **F96, Low:** the lockdown left `process` and the process-wide globals on the global object. Any miss of rule (c), or
  a start that skipped the rules, was the whole process.

The lockdown did not stop F94, because `process` survives it. The gate approved R12:
- the checker parses as Node loads, with a committed differential against V8;
- the lockdown holds without the checker;
- the entry checks the edition by the static rules;
- the bundle tool and the release check read the one name rule.

### 20.0 What R12 changes in §17.0's list (written before any lockdown or start code changed)

§17.0 stays the inventory. Measured on R11's head (`a88e3af`). R12's first commit, the parse, changes no load site.

| # | Where | R12 |
|---|---|---|
| 1 | the node's entry, `importEdition` in its own process | **changes**: once the release check has passed and ahead of the lockdown, the entry checks the edition's root, as its walk resolved it, by the static rules (`editionFilesFor`). Any finding refuses the start, and the walk is held to the digests the rules recorded (`heldToChecked`), as in the loader's child. The rules and their parser are imported only after the release check's verdict, so the closure the check judges first does not grow. No setting skips them: a switch that did would be the start without the rules, as configuration |
| 2 | `importEdition` | unchanged; after the lockdown there is no global `process`, and no process-wide global an edition does not need, to reach from the code it loads |
| 6 | the bundle tool | **changes**: no new load. It reads the one name rule, as rule (g) and the loader do, and so does the release check's edition walk (RI-46). The rule moves to a module with no parser, so neither the start nor the bundle tool imports the checker for it |
| 17, 19 | tests that start the entry on an edition the rules refuse (the teaching lockdown probe, the hostile editions, and test-written editions that name `process` or write a global) | **changes**: such a start is now refused by the rules. A test that used the entry to prove the lockdown on such an edition proves it with row 18a's helper instead (the lockdown and the one import, the rules taken away), and the entry's test asserts the refusal. The exact list is in "Added while R12 was built" below |
| 18a | `test/node/locked-import.ts` | **grows**: it now proves the lockdown holds alone. The outside review's edition, with the rules taken away, reaches no `process`: not by the bare name, not through the global object, and not by importing the built-in, declared or not |
| 18b | `test/boundary/child-alone.ts` | **grows**: the same edition in the loader's child, the findings taken away; a loopback listener receives nothing |
| 3, 4, 9, 10, 12 to 16 | | unchanged |

**What the lockdown changes.**
- It deletes the global `process`. Every core module imports `node:process` for the one it uses, and a
  lint rule holds that no core module names the global.
- It deletes the process-wide globals no edition needs: `SharedArrayBuffer`, `Atomics`, `WebAssembly`,
  `BroadcastChannel`, `navigator`, `WeakRef` and `FinalizationRegistry`. The permitted list (22 names) needs none of
  them. Whatever the core needs of one at run time it captures when its module loads.
- `verifyLockdown` fails if the global object still answers `in` for any of these names.
- Each name it keeps that the outside review listed is stated with why, after measurement.
- F67's premise ends here: "the global object also holds `process`". The global object still holds, under a symbol
  key, the dispatcher `fetch` used. Its descriptor and every own key of the global object after the new lockdown are
  measured, and each is closed or stated before the round parks.

**Where the node is proved without the rules.** The entry has no way to run without them. A red-proof "in the node"
therefore runs the node's own sequence in a child: the lockdown, then the one import, with the edition's files walked
and admitted as the entry walks them. That is row 18a's helper. The loader's child is proved by row 18b's harness.

**The child's network.** Node 24's permission model gives no control over the network. On the build host an unprivileged network
namespace is refused (`unshare` cannot write its user map: the kernel restricts unprivileged user namespaces). R12
states this as the limit on such hosts. Where the platform allows the namespace without privilege, it uses it and says
so; it never falls back silently. *As built, this last sentence did not stand:* no namespace is used anywhere (§20.1,
Confirm).

**Added while R12 was built** (each listed by the structural test, so a new site is named before it passes):

| # | Where | What loads | Locked down |
|---|---|---|---|
| 20 | `test/boundary/parse-goal.test.ts` | test-written files, each imported once in a child with an empty environment, to record how V8 runs it | **no**: the child is the oracle; its bodies are fixed constants the test writes, and a recording getter, not the network, is the canary |
| 21 | `test/node/lockdown-alone.test.ts` | the outside review's shape and the other roads, through row 18a and row 18b; the control imports the same entry where no lockdown ran | yes, but the control |
| 17, moved to 18a | the teaching lockdown probe, the H-1 editions, `network-globals`, `then-export`, `last-resort`, `release-start`'s NODE-7 and NODE-9, `supply-boundary`'s F2 and R8-1, the edition-files install shapes and NODE-10 | the entry's start of each now asserts the static rules' refusal, and the layer it proved is proved in the node's sequence with the rules taken away | yes |
| 22 | `test/node/cli.test.ts` | the rules' module (TypeScript is CommonJS) is imported before the test locks its own process down, as the entry imports it before the lockdown; and one child that starts a node on a test-written edition through the entry's module, with one read of the edition's entry changed, which the start refuses before any import | yes, and the child's start refuses before its lockdown |

### 20.1 What was built

| Item | Class | Built | Rule |
|---|---|---|---|
| R12-1 | the parse goal (F94) | `checkTree` parses each file with `setExternalModuleIndicator` forcing the module goal, which is how Node runs every file of an edition (`"type": "module"`, an extensionless file read as JavaScript). A file the parser still did not read as a module would be a finding (`module-goal`), labelled as the second layer it is | rule (f) |
| R12-2, the deleted globals | process-wide reach (F96) | Before the freeze the lockdown deletes `process`, `SharedArrayBuffer`, `Atomics`, `WebAssembly`, `BroadcastChannel`, `navigator`, `WeakRef` and `FinalizationRegistry` (`PROCESS_GLOBALS`), and its check fails if any is still found from the global object, by `in`. Every core module takes `process` by importing `node:process`; a lint rule over the core's source and over the tests names the list, and a test holds that the lint list is the lockdown's. The core's one sleep captures `Atomics` with the core's other captures (`containment/own.ts`) | NODE-3 |
| R12-2, the symbol bindings | the dispatcher (F67) | The lockdown deletes each configurable symbol-keyed binding of the global object but the tag, and gives each other one (Node's HTTP client keeps two, non-configurable) a frozen empty object, not writable. Its check fails if either holds anything else | NODE-11 |
| R12-2, what the deletion cost | | Node's own `fetch` reads the global `FinalizationRegistry` when it opens a connection to a new origin, so no fetch works in a locked-down process (measured). The core uses Node's modules; tests that call a node over HTTP from a process they locked down use a fetch over `node:http` (`test/fixtures/fetch-own.ts`). TypeScript's default host reads the process's directory; the rules' own program now answers the file's directory, so the rules run in a locked-down process too | NODE-3, NODE-11 |
| R12-3, the start | a start the rules never saw (F95) | After the release check, ahead of the lockdown, `node/cli.ts` runs `checkTree` over the edition as installed (`editionFilesFor`'s root); any finding refuses the start, naming the first, and no setting skips it. The walk is then held to the digests the rules recorded (`heldToChecked`), so a file that changes between the two reads refuses the start. The rules' module loads with the rest of the core after the check, so the parser is among the modules the check covers, and the closure evaluated before it does not grow by it (RI-18) | NODE-12 |
| R12-3, one name rule | F92's readers | `nameRefusal` moves to `node/edition-name.ts`, which holds no parser and imports only the strict JSON reader and the release digest's package name; the static rule (g), the loader, the bundle tool and the release check's edition walk (RI-46) read it. The bundle tool and RI-46 read it after their own checks, so each keeps its own refusal and its rows; each has a red-proof with names only the rule refuses (`fs`, `test`, a `~`) | RI-41, RI-46, NODE-12 |

Decisions, with what was measured:
- **Kept on the global object**, each read: `structuredClone`, `MessageChannel` and `MessagePort` (they reach no other
  thread), `Intl`, and `globalThis` and `global`. The permitted list (22 names) needs none of the deleted ones.
- **The core's runtime tree** reads none of the deleted names at run time (each shipped file scanned): `z-schema` and
  `punycode` name `process` in prose only, `safe-regex2` in its command-line tool and example, which the core never
  loads, and TypeScript only under the static rules, which run before the lockdown.
- **No setting skips the start's rules.** A test that proved a deeper layer through the entry on an edition the rules
  refuse now asserts the rules' refusal there, and proves the layer in the node's own sequence with no rule before it
  (row 18a's helper, or the same sequence from the repository for the install-shape test).
- **Confirm (decision-needed): the loader's child and the network.** The brief asks that the child get no network where
  no privilege is needed for it. Not built. On the build host an unprivileged network namespace is refused
  (user namespaces are restricted), and CI's one namespace job makes its namespace with `sudo`, so no runner in the
  matrix would exercise an unprivileged path: it would ship untested in a security path. The limit is stated in NODE-12.
  What holds the child's network today is the lockdown, now proven alone. Ruling needed: build it untested on the
  first platform that allows it, or keep the limit.
- **What the start's rules cost**, measured on the build host over the teaching edition as installed (17 files, three
  runs, built core): about 195 ms and 76 MiB to load the rules' module and its parser, and about 80 ms and 19 MiB to
  check, so about 280 ms more before the node listens and about 95 MiB more resident. The module stays loaded for the
  node's life; it is not evaluated before the release check's verdict.
- **Separate resolution roots for the entry**: left for a later design ruling, as the brief says.

### 20.2 Tests and red-proofs

- **`test/boundary/parse-goal.test.ts`** (new): 37 files that neither import nor export, over the class of the parse goal
  (top-level `await`, `await` before a regular expression, HTML-like comments, a hashbang, escapes, the reserved words
  of module code, and the same strict-mode errors nested in a function that never runs). A child imports each as V8 runs it, a getter on `Object.prototype` noting any lookup of the canary: every case that
  reaches the canary is refused by the rules; the review's shape names the canary itself; no file is left in the script
  goal, and a binding the module goal reads as such is no finding. Strict-mode words the parser does not report as
  syntax V8 refuses outright, so the class fails closed there.
- **`test/node/lockdown-alone.test.ts`** (new), a loopback listener recording every connection: the review's shape, the
  rules taken away, reaches the network from a child with no lockdown, and nothing in the node's sequence (a
  `ReferenceError` for `process`) or in the loader's child; every other road the global object offers (`globalThis` and
  `global`, the accessor's own getter, the dispatcher under its symbol) is live in the control and reaches nothing
  locked down, and no deleted name is left; an import of `node:process`, static, dynamic or declared, is refused by the
  load hook or the declaration check.
- **`test/node/lockdown.test.ts`:** the deleted names are gone after the lockdown, and its check refuses one fixed first
  or put on `Object.prototype`; the lint list equals the lockdown's; before the lockdown a dispatcher sits under a
  symbol, after it nothing does, and one fixed first is refused.
- **`test/node/cli.test.ts`:** a child whose second read of the entry (the rules') sees other bytes is refused at start.
- **`test/node/edition-files.test.ts`:** an edition the rules admit, which refuses to load unless the shared prototypes
  are already frozen, starts through the entry (the entry's own lockdown before the import); and a declaration
  outside the permitted built-ins, or none, is refused by the walk alone as well as at start.
- **`test/release/tree-check.test.ts`, `test/boundary/bundle.test.ts`:** names only the one rule refuses are refused by
  RI-46 and by the bundle tool.
- **Restated:** the install-shape test (each case refused at start by the rules' first finding on the installed tree, or
  by NODE-9 where they find nothing, and by NODE-9 in the node's sequence alone on every shape); NODE-10's entry test;
  network-globals, then-export and release-start's NODE-7 and NODE-9 starts (refused by the rules after a verified
  release check; their load layers' proofs are the module-kinds and install-shape tests); the last-resort start (its
  failure now raised through permitted globals); the teaching lockdown probe (refused at start; every route measured in
  the node's sequence, at import and in a call); the H-1 end-to-end test (each variant refused by the rules under both
  pin settings after the operator's manifest is read, and in the node's sequence alone by NODE-9 or by the missing
  `process`; with the pin check not strict, the pin layer is no longer reached through these editions, since the rules
  stop them first: it stays proven by the pinning tests and N4's start tests); the export check's child-alone F2 and R8-1 cases (each now stops at its first name, `process`).

### 20.3 Deletion rows

- **New, 9:** the module goal (rule (f)); the lockdown's deletion of `process` and the process-wide globals, and its
  check; its closing of the symbol-keyed bindings, and its check; the entry's static rules and its hold to their
  digests; the release check's edition walk and the bundle tool reading the one name rule. Each red by assertion.
- **Regenerated, 28:** stubs whose lines or context R12 changed (the lockdown's, the checker's, the start's import
  block, the tree check's and the bundle tool's), one hunk each from the committed files, each with its earlier change.
  The eight name-rule stubs now act on `node/edition-name.ts`, and their touches say so.
- **Retitled:** the rows whose tests R12 restated name the new titles (the install shapes, NODE-10's entry test, the
  network-globals lockdown test). The thenable's entry start was a second test of the same row's layer; it is the
  entry rows' now (`start-static-rules`), and the row keeps the lockdown's own test.
- **Exempt, 1:** the export check's report count (a child that ends with no authenticated report) was proven by an
  edition that exits before reporting. With `process` gone, no edition code can end the child early; an import that
  never settles ends it with a warning, which the child's exit check refuses first (measured). The count stays as a
  layer, with its reason in `exempt.json`. The nonce row keeps its other test.
- **First run:** every row whose stub, touched file or named test changed since R11's head: 861 rows in six streams.
  One stream (144 rows) stopped at its baseline: the start's digest red-proof writes a child script that imports the
  entry module, and the structural test wants such a file named; it is now. Of the 717 judged, 713 went red. Four did
  not:
  - two (`lockdown-globals`, `lockdown-network`) went red for the wrong reason, by the runner's reading: the
    lockdown's own check threw in the helper's child, and the assertion quoted the child's stack, whose frames the
    runner takes for the assertion's origin. The helper now returns a child's output without stack lines, for every
    caller;
  - `edition-builtins-start-refused` stayed green: the entry's rules refuse the same declaration first, with the same
    message. The test now also proves the walk's refusal in the node's sequence with no rule before it;
  - `systemd-settle-at-limit` stayed green under six streams' load; it is rerun alone.
- **Second run:** the first run's unjudged stream, the four, and every row over a file changed since: 169 rows, all
  judged, 168 red (`systemd-settle-at-limit` among them, so its first miss was load). One missed: `lockdown-entry`, the
  entry's own lockdown before the import. Its tests started the teaching probe through the entry, which the entry's
  rules now refuse before the lockdown, and proved the layer alone through a helper that locks down itself: nothing
  any longer showed the entry's own call. An edition the rules admit, which refuses to load unless the shared
  prototypes are already frozen, now has to start through the entry; the row names that test.
- **Third run:** every row over the edition walk's module or its test (28), after that test and the reduction below:
  in the park report. The coverage detector: 21 of 21.

### 20.4 Adversarial

A fresh read-only reviewer took R12's source diff against R11's head with the attacker an installed, signed and pinned
edition, and the brief to name call-time roads too (what the core hands a handler, errors and stacks, promises,
module namespaces, `structuredClone` and the channels). It ran no code; I measured each claim on Node 24.21.

| ID | Finding | Severity | Fix | Status |
|---|---|---|---|---|
| F97 | The lockdown deletes `navigator` but keeps the `Navigator` interface, whose `locks` getter might hand out the process-wide lock manager, no longer frozen. **Measured: refuted.** Every getter on `Navigator.prototype` reads a private field and throws `TypeError` on any other receiver; the constructor throws "Illegal constructor", directly, through `Reflect.construct`, and from a subclass. `LockManager` and `Lock` are not globals | — | None | Refuted |
| F98 | The deleted intrinsics are no longer reached by the deep freeze, so their prototypes stay writable if any other road reaches them. **Measured:** a walk of everything reachable from the global object after the lockdown (3,241 objects: values, prototypes, and each getter called on its own object) reaches none of the eight values or their prototypes | Low (no road found) | None: the deletion is the control, and the walk is its measurement | Stated |
| F99 | The bundle tool reads the name rule against the tree of the core it runs from, not that of the repository it bundles. Both are the same in every documented use; a name only the bundled core declares would be refused at that core's start (RI-46), not at bundle time | Low | The bundle tool passes the bundled repository's core. Not proven apart: every bundle test bundles the repository the tool runs from, so the two trees are one; the existing red-proof and row hold the call | Fixed |
| F100 | The format the rules judge reads a nested `package.json` the digests do not cover, so it is not held to the bytes the rules read | Low (hardening) | None: the load hook refuses any format but a module at load, against the bytes the walk held (NODE-7); the rules' verdict on format is a first layer | Stated |
| F101 | The symbol-keyed bindings are closed once, at the lockdown, and the global object is not frozen: a binding Node defined later would be neither closed nor refused | Low (hardening) | None: the two bindings Node defines are made read-only and not configurable, so they cannot be replaced; no other appeared in the measured start, call and fetch paths. Freezing the global object is NODE-11's open design question | Stated |

What held, as the reviewer read it and I spot-checked: the parser honours the module goal and reparses a top-level
`await`; every format but an ES module is refused by the rules and at load, so the forced goal opens no CommonJS
difference; no core module names the global `process`; `node:process` is refused by the declared list and by the
resolve hook without the rules; `heldToChecked` needs the walk's and the rules' digests equal, file for file, and the
load hook holds the bytes to the walk; a finding or a hold failure at start throws inside the entry's refusal path, so
the start fails closed; `nameRefusal` moved unchanged but for its core-directory argument and cache.

### 20.5 Reduction

A fresh agent ran the four questions over R12's diff; I checked each proposal against the tree.

- **Made:** the edition walk's module re-exported the walk's package lookup after it moved to the name module; nothing
  imported it there (every file grepped). Removed. The stack-line filter that one new test defined is now the child
  helper's, for every caller (§20.3).
- **Kept:** the list of deleted globals is in the lockdown, in the lint rule, and in the test that pins it, and the test
  compares the lint rule's list with the lockdown's: the lint configuration cannot import the lockdown's module, which
  acts when it loads, and the test's own list is its measurement, as R11 kept for the statics. The start's rules, the
  walk's declaration check, the load hook and the lockdown each refuse some of the same editions: they are layers, each
  now proven alone (§20.2, §20.3), not copies.
- **Below, not made:** five test files spawn a locked-down child the same way; a shared helper would save about ten
  lines, but the calls predate R12. §19.5's items stand.

Reduction pass (diff): −2 net · 1 duplicate removed · 1 dead path removed · 2 protected kept · 1 finding below

### 20.6 Gates

- `node scripts/check.mjs` on the parked source: in the park report.
- Deletion rows: §20.3. The coverage detector: 21 of 21.
- The leak gate over the tree and the history; tsc and eslint over every changed file.
- CI: the interim head (`0381437`) ran every job; Ubuntu's suite passed, and Windows' failed one control: both of the
  dispatcher's connections reached the listener there, but said nothing before they closed. The control now waits a
  second and counts a connection that said nothing as live, since it reached the listener. On the parked head's run
  Windows still heard two silent connections after the longer wait, so the child's exit cutting the request is not the
  cause; why the dispatcher writes no request there is not measured. Each still opened a connection from a process
  with no lockdown, which is what the control must show. CI on the parked head (`c2f763d`, run 51123339652): every
  job passed.

## 21. CSR-WO-3004a (R13): copies at the cage's native boundary, and frozen plain data back

A fourth outside review of R12's head found one class, call-time crossing, with two faces. The architect confirmed
both:
- **F102, High:** the cage gave a handler's own byte view to Node's asynchronous file reads and writes, and to a
  socket's write. That work keeps the view's address until it runs. A handler that freed the memory meanwhile, with
  the thread pool busy, made the core read and write memory that belonged to something else by then. The review
  showed another client's HTTP response landing in a file the cage wrote.
- **F103, Medium:** `stat` answered Node's own stat object. Its prototype is the one every type check in the process
  reads, the cage's own among them, and nothing froze it, so one call could make a later directory open pass the
  cage's check.

The gate ruled that R13 is a separate work order (`docs/work-orders/CSR-WO-3004a.md`) and pull request, and that no
release goes out before it lands.

### 21.0 What crosses, method by method (written before any R13 code changed)

§17.0 lists every place edition code loads. This table does the same for the cage: for each method, the bytes or objects it gives
Node's work and those it gives back to the handler. Measured on R12's merged head (`2030f22`) by reading
`containment/cage.ts`, `facade.ts`, `systemd.ts` and `own.ts`.

| Method | In, to native work, at `2030f22` | Out, to the handler, at `2030f22` | R13 |
|---|---|---|---|
| `open` | a path and a mode (strings, copied) | a frozen file facade; Node's errors as thrown | the facade and each method frozen; every error handed as SYS-21 says |
| file `read` | **the handler's view, as Node's read target** | the count, and the handler's own view | read into the cage's buffer, copied out once settled; a view detached or shrunk meanwhile is refused |
| file `write` | **the handler's view** | the count | copied into the cage's buffer when called |
| file `readFile` | the cage's chunks | **one buffer made by `Buffer.concat`** | each step reads into the cage's buffer; a fresh buffer out |
| file `writeFile` | **the handler's view** (or a string's bytes) | nothing | copied when called |
| file `stat` | nothing | **Node's stat object, its prototype shared with every type check** | a frozen record with no prototype: the type and the numbers |
| file `truncate`, `sync`, `close` | a count, or nothing | nothing; Node's errors | errors as SYS-21 |
| `replace` | **the handler's view** | nothing | copied when called |
| `list` | a path | a frozen array of strings | unchanged; errors as SYS-21 |
| `connect` | a host and a port (a non-string host reached a message's template) | a frozen socket facade | a non-string host or port is refused before anything is built from it |
| socket `write` | **the handler's view, to the socket's write queue** | nothing | copied when called |
| socket `read` | nothing | **Node's own chunk** | a copy of the chunk |
| socket `end`, `close` | nothing | nothing | errors as SYS-21 |
| `service` | a name (a non-string name reached a template) | a frozen handle; **`ServiceRefusal` unfrozen** | the handle's methods frozen; the class frozen at load and each refusal as made |
| `reached` | nothing | a copy of the records, not frozen | a frozen copy |
| the signal | nothing | a reason the core set, not frozen | the reason frozen (SYS-18 keeps the signal itself unfrozen) |
| every method's rejection | | **Node's errors, and the core's refusal classes, unfrozen** | the core's classes frozen; anything else copied into a fresh frozen `Error`, `TypeError` or `RangeError` |

**Measured before choosing** (Node 24.21, a write or a read queued behind four PBKDF2 jobs on the four-thread pool,
the memory freed in between; collections forced where a route needs one):
| Route that frees a view's memory | A direct write leaked | After the lockdown |
|---|---|---|
| `ArrayBuffer.prototype.transfer`, `transferToFixedLength` | yes: another buffer's bytes, or heap garbage | deleted (NODE-13) |
| `structuredClone` with a transfer list, the clone dropped | yes | still detaches |
| a `MessagePort`'s `postMessage` with a transfer list, the ports closed | yes | still detaches |
| a byte stream's `enqueue`, the stream cancelled | yes | still detaches |
| a BYOB reader's `read`, the reader cancelled | yes | still detaches |
| `resize(0)` on a resizable buffer | no: the step failed (`EFAULT`) | kept |
| a `CompressionStream`'s write | the write itself does not detach; zlib reads its chunk where it lies (F106) | deleted (F106) |

So deleting the two methods closes two of six routes. For the cage's own steps the copy closes every route that
frees a handler's memory, listed or not; it does not reach Node's own work that edition code calls directly (§21.4). Served by a node of the core's over HTTP, the unfixed cage wrote heap bytes into the file on each
`transfer` run, and in one run the process aborted on a double free.

### 21.1 What was built

| Item | Class | Built | Rule |
|---|---|---|---|
| R13-1, copy in and out | call-time crossing, in (F102) | Every byte native work is given is in a buffer the cage allocated: writes copy when called, reads copy out once settled. The handler's view is read through the getters `%TypedArray%.prototype` had at load and copied with its captured `set`, so no property it set and no species is read. A type only the cage's allocation and copies make (`CoreBytes`) is the only one the steps take, so the compiler holds the rule; a structural test names every method of the cage, a file and a connection, and what crosses | SYS-20 |
| R13-1, the second layer | | The lockdown deletes `ArrayBuffer.prototype.transfer` and `transferToFixedLength` (`DETACHING_METHODS`); its check refuses a process where either is reachable from the prototype | NODE-13 |
| R13-2, plain data out | call-time crossing, out (F103) | `stat` answers a frozen record with no prototype; the cage's own type checks read a mode's type bits; every result is frozen or a byte copy; the facades and every method frozen; every rejection handed as `handedError` (`containment/own.ts`) hands it | SYS-21 |
| R13-2, the second layer | | The lockdown freezes `fs.Stats`'s prototype, the base it shares with `BigIntStats`, `BigIntStats`'s, `fs.Dirent`'s, and the core's handed error classes with their prototypes; its check samples each | NODE-3 |
| F106, the second layer for Node's own work | call-time crossing, edition code's own calls | The lockdown deletes the globals that hand bytes to asynchronous native work uncopied (`UNCOPIED_BYTE_GLOBALS`: the compression streams); its check refuses a process where either is reachable | NODE-13 |
| F106, fail-closed (the gate's ruling) | | `GLOBAL_CLASSES` classes every name the global object holds after the lockdown as `copies`, `view-only` or `none`, with a fingerprint of its members; `verifyLockdown`, last, refuses a name not classed or a member set changed. The inventory test reads the table and measures each name classed as taking bytes | NODE-13 |
| F107 | | `handedError` passes an error through as made only when its prototype is one of the core's refusal classes, registered by `handedClass`; any other, frozen or not, is copied | SYS-21 |
| F108 | | The facade converts what its revocation hook throws (`heard`) | SYS-21 |
| The two Lows | | The global object staying extensible, measured and stated (F104, NODE-11); the static rules' time at start, measured and stated (F105, NODE-12) | |

Decisions, with what was measured:
- **Ruled (§21.4): the detaching routes the lockdown leaves stay; the consumers go.** `structuredClone` and a
  `MessagePort` with a transfer list, a byte stream's `enqueue` and a BYOB reader's `read` each still detach a buffer
  after the lockdown, and each freed memory under a direct write once its receiver was collected (measured with forced
  collection). The cage never gives native work a handler's memory (SYS-20), and after F106 no global the lockdown
  leaves hands Node's native work an edition's memory uncopied (measured, each, in the inventory).
- **What edition authors lose, stated (NODE-13):** compression of any kind (the compression streams are gone, and
  `node:zlib` was never importable); `ArrayBuffer.prototype.transfer` and `transferToFixedLength` (`slice`, or
  `structuredClone` with no transfer list, copies instead). A platform global a later Node adds, or a member it adds
  to a classed one, stops the start until it is measured and classed: the operator upgrading Node meets that before
  any edition does.
- **Confirm: the core's errors stay classes.** "Plain frozen errors" is built as: an error of the core's own refusal
  classes (`CageRevoked`, `CageForeign`, `ContainmentRefusal`, `ListTooLarge`, `ServiceRefusal`) is frozen as it is
  made, and each class and its prototype are frozen when the module loads, so a handler can still tell a refusal
  apart with `instanceof`, and the core's own checks read what they did. Every other error is copied into a fresh
  frozen language error with its message and its primitive `code`, `errno`, `syscall` and `path`. The lockdown
  freezes the classes again (proven with the load-time freeze taken away).
- **`resize` stays** (stated in NODE-13): a resizable buffer keeps its address reserved, so a step under one that
  shrank fails and touches nothing else.
- **API changes an edition sees:** `stat` answers `CageStat` (the file's `type` and Node's numeric fields), not Node's
  object; a socket's `read` answers a `Uint8Array` the cage made; a non-string host, port or service name is a
  `TypeError` before anything is built from it; a mode that is an object is recorded as `null`. The teaching edition
  reads `stat`'s `nlink` and needed no change.
- **Cost, stated:** a write holds a second copy of its bytes until it ends; a read uses the cage's buffer of the
  read's length for each step.
- **Removed, not a layer lost:** the base cage's `bytesOf` carried a `belt-and-suspenders:` label, because Node's write
  refused anything but a view or a string as well. Node no longer sees what the handler passed, so the cage's
  `TypeError` is now the only refusal; the label went with the code it described.

### 21.2 Tests and red-proofs

- **`test/containment/crossing.test.ts`** (new), with `crossing-child.ts` and `test/fixtures/crossing-tools.ts`:
  - a structural table of every method of the cage, a file and a connection, and what crosses each;
  - every native write and read step, spied through the cage's effects, is given none of the handler's buffers, and
    bytes changed after the call are not written;
  - a view detached, transferred, cloned or shrunk under a held read is refused when the step settles;
  - a connection's write is a copy (an 8 MiB write, the view changed after the call, against a loopback peer) and its
    read a copy;
  - the two reproductions, served by a node of the core's over HTTP in a child: on every detaching route the tools
    write and read only their own bytes; the stat taint reaches no prototype, and the cage still refuses a directory open;
  - the stat record; the type checks under a forged stat prototype, both ways; every error frozen (Node's copied,
    each core class frozen as it is made, a throwing revocation hook's error copied); a host, a port, a name or a mode
    that is no primitive runs nothing; a frozen error of a class not the core's, and a revocation hook's throw, handed
    as frozen copies (F107, F108); each read step at most 64 KiB; and a walk of everything the cage, its facades,
    results and errors give a handler.
- **`test/node/native-bytes.test.ts`** (new, F106): the inventory. In a locked-down child with no static rule, the
  libuv pool kept busy, each probe of a global the table classes as taking bytes is called, then after 0, 1, 5, 20 and
  60 turns its view is filled with other bytes (did it read later?) or detached by a transfer whose receiver is kept
  (did it hold the memory?). Every `copies` name answers as called at every delay; no `view-only` name answers the
  original bytes once the view is gone; every WebCrypto method is measured or named as taking no bytes. The control,
  with no lockdown, finds the compression stream reading later and holding the memory, so the measurement finds what
  it exists to find.
- **`test/node/lockdown.test.ts`:** NODE-13's deletion and its check; the compression streams' deletion and its check;
  the fail-closed check refusing a global no class names and a classed one with a member more; the stat prototypes and the core's errors frozen
  by the lockdown, the error classes with their own load-time freeze taken away, and the check refusing an unfrozen
  stat base or error class.
- **`test/containment/systemd.test.ts`:** the unit handle and its methods frozen, and every rejection of a call frozen.
- Against R12's head (a scratch worktree) the reproductions behaved as the outside review reported: heap bytes in the
  written file on each `transfer` run, one abort on a double free, file bytes in zeroed buffers on reads, and the
  directory open passing after the taint.

### 21.3 Deletion rows

Fifty-eight new rows, one per guard this round adds or changes: the copy in at each call that takes bytes (a write,
`writeFile`, `replace`, a connection's write, `bytesIn` itself), the read into the cage's own buffer, the copy out and
its refusal, `readFile`'s own buffer, a connection's read copy; each handed conversion (`handedError`'s identity, its
frozenness check and its frozen copy, `handedCall`'s rejection and freeze, the operation's entry and settle, the
facade's hook, the service handle's four sites); each class frozen as made and registered (`handedClass` for the cage's
and `ServiceRefusal`); `plainRecord`'s freeze and null prototype; the stat record; each type check by mode bits (the
open, the link check, the admission, the list); the facades' and the handle's freezes; the signal reason; `reached`;
the type guards (host, port, service name, mode); and the lockdown's deletions (the detaching methods, the compression
streams), its roots (the stat prototypes, the handed errors), its checks (detaching, compression, the stat and error
samples) and the fail-closed classification (a name not classed, members changed, a name on the global object's
prototypes, a self name, and the check itself). The step bound has a row per half (a read's and a write's loop).
Thirty stubs whose context moved were regenerated on the committed tree and read against their old ones; the
timer-facade row's stub now also takes the classification's fingerprint of the timer names, a later layer that
refuses the same start. Three rows found no assertion at first, each closed by a test: the link check on an exclusive
create, a directory refusal's reach frozen when made directly, and an unfrozen instance of a core class copied.
Assertions carrying a child's output now take its file URLs out, so a row reads the test's assertion, not the child's
stack. Run locally in six capped streams over every row whose stub touches a changed source file: 207 rows, every one
red by assertion, counted by id; then the 29 rows whose tests this branch changed though their stubs touch other files,
and the inventory's row again: 30, red; and after the reduction pass, the 98 rows over the lockdown and the three test
files it changed: red. The coverage gate passes.

### 21.4 Adversarial: the stop, the ruling, and two more passes

A fresh read-only reviewer took the source diff against R12's head, with the attacker a pinned edition after the
lockdown. It found no defect in the cage's copy or its plain data: every native step in `containment/` is given the
cage's bytes alone, and the copy runs before the first await with no handler code between the check and the set. Its
lead, measured, stopped the round (F106). The gate ruled option 1, made fail-closed, with F107 and F108 built, and
added that this is the last patch at this class: another route from edition memory into native asynchronous work is a
stop with a redesign question, not a further deletion.

| ID | Finding | Severity | Status |
|---|---|---|---|
| F106 | The copy closes the class for the cage's steps only. Node's own asynchronous work that edition code calls directly could still be handed the edition's own memory, and one such API copied nothing: queued behind a busy thread pool, then freed through a route NODE-13 leaves (§21.0), its output carried other objects' bytes in two of three runs on two routes, and a few bytes in one of three on a third (forced collection; after the lockdown). The static rules refused every name it needs; the lockdown alone did not | Medium | **Fixed**: the compression streams deleted, every global classed fail-closed, every one classed as taking bytes measured (§21.1, NODE-13) |
| F107 | `handedError` decided what passes uncopied by frozenness, not by class identity | Low (hardening) | **Fixed**: by prototype identity, registered with `handedClass` |
| F108 | The facade's methods threw what the revocation hook threw, unconverted | Low (hardening) | **Fixed**: `heard` converts it |
| F109 | The operation's settle and the step queue's start call the revocation hook in a promise callback with no catch: a hook that threw there would leave the handler's promise unsettled and end as an unhandled rejection. The hook is the core's own audit writer, which does not throw; the lines predate this round | Low (hardening, pre-existing) | Backlog: outside this round's class (the scope test); **fixed in round 2** (§22.1) |
| F110 | The inventory's first form passed a probe whose plain call answered nothing, as measured; two probes did exactly that (HKDF's info over its 1024-byte cap, a BYOB read sized after its view was taken) | Low | **Fixed**: a probe whose plain call refuses fails the inventory; both probes measure now |
| F111 | The fail-closed check read the global object's own names only: a name a later Node put on its prototype would pass | Low | **Fixed**: each prototype before `Object.prototype` may hold only its constructor; `global` and `globalThis` must be the global object |
| F112 | The `view-only` class cannot be told apart, by this measurement, from a native reader whose JavaScript refuses a detached view (the decompressing stream's pattern) | Low | Stated (NODE-13): it rests on the web streams being JavaScript in Node 24.21 |
| F113 | WebCrypto was measured on one algorithm per method and three byte parameters; the first statement of the limit called the unmeasured ones fixed in size, which an IV, a label and a signature are not | Low | **Fixed**: the IV, the counter, RSA-OAEP's label and `verify`'s signature measured, each copied at the call; other algorithms stated as assumed (NODE-13) |
| — | A connection's read hands the handler a value typed `CoreBytes`: harmless, since every inbound path copies again, but it weakens the type's claim | note | Kept as a note |

**The second pass (on the built fix, with the static rules taken away).** The reviewer went over every global the
lockdown leaves for a route from edition memory into asynchronous native work, including Blob and File parts and
`blob.stream()`, the fetch bodies, every WebCrypto method and algorithm parameter, `Buffer`, the decoders, the ports
and `structuredClone`, and any way back to zlib without the global name. It found none. Its hardening items: the
measurement's hazard rule could miss a native reader whose JavaScript refuses after a detach (built: each global
classed as copying must answer as called at every delay); WebCrypto's parameters (measured since, F113); F109.

**The third pass (on the fail-closed delta).** Symbol-keyed globals are held by NODE-11's check, accessors
fingerprint as such and are refused, and the fingerprint's inputs are captured or frozen. No `none` or `view-only`
entry hands a byte view to asynchronous native work. No new route: the stop in the ruling does not trigger. Its four
Lows are F110 to F113 above.

**The deletion runner's own find.** The runner builds the core before it runs a row; the loader's child runs that
build under the permission model, which disables the inspector, so the console facade holds fewer methods there and
the first table refused the child. A classed name may carry each fingerprint measured where the node runs, and the
console's carries two. The real tree's stale build had hidden it.

### 21.5 Reduction

The step queue's rejections went back to `errorOf`: every function a handler holds converts through `handedCall`, so
the queue's own conversion was a second copy of one mechanism. `handedCall`'s catch of a synchronous throw is labelled
`belt-and-suspenders:`. The base cage's labelled refusal in `bytesOf` went with the code it backed (§21.1). The
inventory's five class lists went: the test reads the lockdown's table, so the classification has one home. The
classification's own capture of `Object.hasOwn` went for the file's existing one, and the helper that takes a child's
file URLs out of an assertion's message is one fixture (`test/fixtures/child-output.ts`), not three copies.

The compression check in `verifyLockdown` is now a second copy of what the fail-closed check also refuses; the ruling
asks for it, so it stays, labelled `belt-and-suspenders:`.

Reduction pass (diff): −5 net in its own commit (the earlier two went in with the build, not counted apart) · 4
duplicates removed · 0 dead paths removed · 2 protected kept · 0 findings below

### 21.6 Gates

- tsc and eslint over every changed file: clean. `scripts/check.mjs` on the final source (node, typecheck, lint,
  build, the coverage gate and every suite, capped): 22 steps, each exited 0; 147 test files, 2235 tests passed, 7
  skipped as declared.
- The inventory and its control passed three times in parallel.
- Deletion rows: §21.3. The leak gate, `--tree` and `--history`: clean.
- CI: on the pull request.

## 22. CSR-WO-3004a round 2: a single check on each value a handler receives from the cage

A fifth outside review of PR 168's head (`e35de59`) found one Critical and one Low. The architect confirmed both:
- **F114, Critical:** a connection's `close` resolved with what its shut step returned, and a socket's destroy
  returns the live socket. A handler that awaited `close()` held Node's socket. It could reconnect it outside its
  domain, keep using it after its call ended, and reach the stream-handle prototypes every connection in the process
  shares. Through them another principal's traffic could be read and the audit stream's writes dropped. Neither the
  static rules nor the export check refuse such an edition, and the lockdown left those prototypes unfrozen. The defect
  is older than R13, and it is in the class SYS-21 was written to close: something live crossing back to a handler. The class
  has now recurred (a stat object in R13, a socket here), so the fix is one gate every value passes, not care in each
  method.
- **F115, Low:** prototypes reachable only from instances of the permitted globals' classes (a key's internals, a
  segmenter's iterators, a blob's handle, the web streams' readers and controllers) were left unfrozen.

The gate approved the round on PR 168, with its own stopping rule: a live connection, or any other live object, that
still reaches an edition after this round stops it with a redesign question, not another patch.

### 22.0 Every path a value takes to a handler (written before any round 2 code changed)

Read on `e35de59` in `containment/cage.ts`, `facade.ts`, `systemd.ts`, `own.ts` and `transport/dispatch.ts`. "Live"
means an object the core or Node still uses, or whose prototype others share.

| Path | Values handed | Live at `e35de59` |
|---|---|---|
| `#operation` (`open`, `replace`, `list`, `connect`, `service`) | a file or connection facade; nothing; a frozen array of names; the service effect's answer | **`service` hands whatever the effect answers, unchecked**; the rest are the core's |
| `handedCall` (the file's and the connection's methods) | records of counts; a copy of the bytes; a fresh buffer; a stat record; nothing | **`close` resolves with what the shut step settles with: a socket's destroy returns the socket (F114), and a file close that fails resolves with Node's error**; file `read` hands back the handler's own view as `buffer` |
| `#hold`'s close (`closed`) | what `shut()` settled with, on both arms | **yes, as above** |
| the service handle's `call` (`show`, `restart`, `journal`) | a frozen status; nothing; a frozen array of lines | no, but nothing checks it |
| `reached` (synchronous, through the facade) | a frozen copy of frozen records | no, but it passes none of the three paths above |
| the facades (file, connection, service handle, the cage itself) | frozen objects of frozen functions | no; the brief's admitted list does not name them |
| the facade over a cage the core did not build (an operator's cage factory, the reach harness's `makeCage`) | what that cage answers | that cage's own code; not the core's to vouch for |
| dispatch's context: the principal, the capabilities, the input responses, the request state, the signal | frozen copies; parsed JSON; the call's own `AbortSignal` | the signal is live by design (SYS-18: its controller is the core's, no handler holds it); timer handles come from the lockdown's timer facade (NODE-5) |

So the live crossings are two: `close` (both kinds of handle, both arms) and the service effect's answer. Every
other path hands core-built values, but none of them is checked as it is handed, so a later change could hand a live
one unseen. That is the gap the gate closes.

### 22.1 What was built

| Item | Class | Built | Rule |
|---|---|---|---|
| R2-1, the gate | something live crossing back to a handler (F114) | The core mints what it hands (`plainRecord`, `mintedRecord`, `mintedList`, `mintedFunction`, `mintedBytes` in `containment/own.ts`, registered in a `WeakSet` whose methods were captured at load). One check, `admitted`, passes only a primitive or a minted value: a byte copy the cage made, a frozen function, or a frozen record or array with no prototype but `null`, `Object.prototype` or `Array.prototype`, every own property a data property that passes in turn. It reads own descriptors only, so it runs nothing of the value's. It stands at `#operation`, in `handedCall` (every method of a file and a connection), at `reached`, and in the service handle's `call`. A refused value is never handed: the handler gets a frozen `CageWithheld` naming the operation, the node writes `cage-withheld`, and a service call's own row is refused with reason `withheld` | SYS-22 |
| R2-1, the close | F114 | Every close settles with nothing, on both arms of its shut step | SYS-22 |
| R2-1, the second layer | | The lockdown freezes the stream handles' prototypes: the TCP chain (the TCP handle, the stream wrap, the handle wrap, the async wrap), reached by a connection asked for and destroyed in one turn, so nothing is dialled; the pipe handle's own, from a connection to a path that is no string, refused before any socket is made; and a terminal's own where a standard stream is one; its check refuses a start where fewer than the TCP chain's four were reached or one is unfrozen | NODE-3 |
| R2-2 | F115 | `permittedInstances` builds instances of every class `GLOBAL_CLASSES` names (or `NO_INSTANCE` says why it makes none), and `instancePrototypes` walks from them (chains, own data values, getter answers, depth four); the lockdown freezes each prototype met, with its override accessors first | NODE-3 |
| F109 | | Where an operation or a handle's step settles after the end, what the revocation hook throws is converted (`#heard`, then `handedError`), and the handle is still shut | SYS-21 |

Decisions, with what was measured:
- **The facades are minted, not a fourth class.** The brief's admitted list is primitives, the core's frozen records
  and arrays, and byte copies; a facade is a frozen record of frozen functions the core built, so it is minted as a
  record, and its functions as functions. A frozen function is admitted only when minted: Node's own frozen functions
  are not.
- **Minted, not only frozen and plain.** Frozenness and a plain prototype are what a live object can also have (a
  frozen plain record holding a socket, §22.2), so the gate asks first whether the core made the value at all.
- **The stream handles, without `process.binding`.** The permission model refuses `process.binding`, and a test of
  the node's own connection would dial. A `net.Socket` asked to connect and destroyed in the same turn has its TCP
  handle at once and dials on the next tick, which never comes: measured with a counting loopback listener, zero
  connections, with and without the permission model. A connection to a path that is no string makes the pipe handle
  and is refused before any socket call (measured with strace), so the pipe's own prototype is frozen whatever the
  standard streams are; the test runs its child with them in files.
- **Where the sweep stops, stated (NODE-3).** It calls getters but not methods beyond the recipes, so a prototype
  only some other method's answer leads to is not reached; a prototype a fresh result makes for itself (a
  `URLPattern` match's groups) is that result's alone, met by no second build, and is not counted; the walk stops at
  depth four. A terminal's own prototype is reached only where a standard stream is a terminal, since no terminal
  handle can be made without one; its bases are always reached.
- **What edition authors lose, stated (SYS-22):** `CageFile.read` answers `{ bytesRead }` only; the `buffer` echo is
  gone (the handler holds its view already, and a view the handler passed in is no value the core built). The
  teaching edition does not read it. A `CageEffects.service` supplied to the core's own cage must answer a handle the
  core minted, or it is withheld; the package exports no mint (F116, §22.4).
- **Not gated, by design (SYS-22):** the cage facade's own methods forward what the cage behind it answers. For the
  core's cage that is gated already; a cage the core did not build is its own code. The signal (SYS-18) and the timer
  handles (NODE-5) are unchanged.
- **Observed, not this round's (backlog):** after the lockdown `Request.prototype.clone` and `Response.prototype.clone`
  throw, because Node's fetch uses `WeakRef`, a process-wide global the lockdown has deleted since R12-2
  (`PROCESS_GLOBALS`, on `main`). An honest edition that clones a request or a response breaks. It is older than this
  round and outside its class.

### 22.2 Tests and red-proofs

- **`test/containment/escape.test.ts`** (new), with `escape-child.ts` and `test/fixtures/escape-tools.ts`:
  - **the red-proof (F114):** a locked-down node of the core's serves two tools over HTTP in a child; a handler's
    `close` answers nothing, so nothing is reconnected outside the domain (an outside listener counts zero); a stream
    handle of the process's own cannot have its shared prototype replaced; and the refused reaches' rows still reach
    the audit stream;
  - a connection's and a file's close settle with nothing, a failing file close too, and nothing is withheld;
  - `#operation`: a service effect answering Node's socket, a stat object, a frozen plain object or a minted record
    holding a socket is withheld, with a frozen `CageWithheld` whose message names no value, heard as withheld; a
    minted handle passes;
  - `handedCall`: an answer the gate refuses is never handed; a withhold that throws is converted; a minted record
    passes as it is;
  - `admitted`, both ways: primitives and every mint pass; Node's objects, unminted frozen ones, an unminted byte view
    or function, a minted record holding an unminted value or a getter, one with another prototype, and an unfrozen
    minted one do not;
  - the systemd handle's call, given a track answering a socket: refused, reason `withheld`, nothing handed;
  - dispatch: a withheld value is the node's `cage-withheld` row, and the call goes on with the refusal;
  - the reach harness reports a withheld value as a red result naming the operation;
  - F109, at `#operation` and at a handle's step (the file still closed);
  - **the walk:** every method's answer, and every value it resolves with, passes the gate;
  - **the structural test:** every value the cage, its handles and the service handle answer passes the gate as it
    leaves.
- **`test/node/lockdown.test.ts`:** the stream chain frozen after the lockdown (TCP, the stream wrap, the handle wrap,
  the async wrap, and a pipe's own, in a child whose standard streams are files), and the check refusing an unfrozen
  shared stream prototype; the two
  tables cover `GLOBAL_CLASSES` exactly, disjoint; **the committed sweep** (`test/fixtures/instance-sweep.ts`, a walk
  of its own, not the lockdown's): over two separate builds of the instances, no prototype both reach is unfrozen
  after the lockdown, and in a process not locked down the same sweep finds 121, among them the blob's, the key's,
  the segmenter's, the byte stream's and the headers'.
- **`test/containment/crossing.test.ts`:** a file read answers its count alone. `corrections.test.ts` and
  `reach.test.ts`: their fake service effects now mint their handles, as the core's systemd binding does.
- The red-proof is the outside review's reproductions in committed form. With the close put back as it was at
  `e35de59` (the `cage-close-nothing` row's stub), it goes red by assertion.

### 22.3 Deletion rows

Eighteen new rows, one per guard this round adds: the close (both arms), the gate at `#operation`, in `handedCall`
and in the service handle's call, the service row's `withheld` reason, each of the gate's four refusals (unminted,
unfrozen, another prototype, an accessor), F109 at `#operation` and at a handle's step, the node's `cage-withheld`
row, the harness's withheld result, the stream prototypes' freeze, the pipe's reach and their check, the instance
prototypes' freeze, and the recipe table's coverage. Each went red by assertion with its stub applied, counted by id. Four missed at
first: the close's and `handedCall`'s first assertions printed a stack of the core's (the runner read its origin as
the core's) or a live socket, and now compare what settled, in words; the gate's frozenness refusal had no unfrozen
minted value to refuse, and now has one; the conversion of a withhold that throws can fail only by an unhandled
rejection, since no withhold the cage passes throws, so it is labelled `belt-and-suspenders:` and exempt with that
reason. Two more labelled layers are exempt with theirs: the gate on `reached`'s list, which the cage always mints,
and the lockdown's check that the TCP chain's four were reached at all.

Then every row whose stub touches a changed source file or whose tests this round changed: 298 rows, run in six
capped streams and counted by id. 261 went red as they stood. Thirty-five stubs no longer applied, since the code
under them moved; each was regenerated on the committed tree, 19 making the same change as before and 16 the same
deletion in the code's new form (a freeze now inside a mint, for instance), each read against its old one. Two rows
stayed green: the hidden intrinsics' freeze and the frozen globals' list. The instance freeze (F115) now also
reaches what each stub left unfrozen, so, as the timer-facade row did in §21.3, each stub also takes that later layer.
Six of the regenerated rows then missed, because the gate refused what each stub left unminted or unfrozen, so the
gate is now a second layer under them: four failed by a thrown `CageWithheld`, not an assertion, one stayed green and
one hung. Each of those stubs also takes the gate on its value's path (`#operation`, `handedCall` or `reached`), and
then goes red by assertion: the file facade not handed as Node's handle, `handedCall`'s frozen function, the stat
record, `plainRecord`'s freeze, `reached`'s freeze and the service handle's frozen methods. After the pipe's reach and the reduction, the 58 rows over the
lockdown and its tests and the 74 over `own.ts` and `lockdown.ts` ran again: red, every one. Every stub that touches a
changed source file (313) applies and typechecks in a scratch worktree. The coverage gate passes.

### 22.4 Adversarial: one pass of my own, one independent change review

**The stopping rule, as narrowed by the gate during this round.** A finding that needs a deliberately hostile
edition (code the operator installed acting against the core) no longer stops the round, whatever its severity, a
live object still crossing back included: it is a stated limit for a backlog work order (editions in their own
process). What still stops it: a High or Medium that a remote caller or an honestly written edition can trigger, or a
regression from round 2.

**My own pass, with the static rules taken away.** Every way a value leaves the cage was traced again on the built
code: the five operations, the twelve handle methods, `reached`, and the service handle's three calls. Each answer is
minted where it is made, and the gate reads own descriptors only, after the minted check, so it runs nothing of the
value's. A remote caller's arguments reach the new code only as the primitive strings of a reach record. The
lockdown's recipes dial nothing, read no file and leave nothing open (both ports closed, the pending read settled),
and add about 27 ms to a cold start, measured (18 ms building the instances, 9 ms walking them, 131 prototypes
reached). Request and response cloning is broken under the lockdown, but by R12-2's deletion of `WeakRef`, not by this round (§22.1).

**The change review.** A fresh read-only reviewer took the source diff against `e35de59`, with the attacker a remote
caller or a handler's code. It found no path that hands a live object back. Its one finding, and its hardening items:

| ID | Finding | Who can trigger it | Severity | Status |
|---|---|---|---|---|
| F116 | An answer from a `CageEffects.service` supplied to the core's own cage (`recordingCageFactory`, `RecordingCage`, the reach harness's `effects` option) is withheld unless the core minted it, and nothing the package exports mints. Every such call is refused, and the node's `cage-withheld` row names what is the operator's configuration. It fails closed; nothing leaks. The core's own effect, the systemd binding, mints its handle, so no shipped path is affected; only tests that stub a service | an honest edition author, in a harness test with a stubbed service | Low; a regression from round 2 | **Stated** (SYS-22: a supplied effect's service answer must be one the core minted). Not fixed: a mint exported to effect authors, or a step that rewraps a supplied handle, would move the gate's trust anchor (the mint registry) beyond the core and add scope. **For the gate:** the narrowed rule stops the round on a round 2 regression and names no severity; this is that one call |
| — | `verifyLockdown` checks the stream prototypes but none of those the instance sweep reaches: a recipe that stopped reaching one, or a freeze that did not take, would pass start; the committed sweep is the only check | — | hardening | Backlog |
| — | The pipe's and the terminal's own prototypes were reached only where a standard stream was one, and the systemd binding's children use pipes whatever those are | — | hardening | **Built for the pipe** (a connection to a path that is no string, no socket call; row `lockdown-pipe-prototype`); the terminal's stays stated, as no terminal handle can be made without one |
| — | The handler-facing facade forwards what the cage behind it answers, with no check of its own; over the core's cage a check there would be independent of the cage's | — | hardening | Stated by design (SYS-22) |
| — | If the audit hook throws inside the withheld path, the handler gets a frozen copy of that error, not `CageWithheld`, and a service call's row reads `spawn-failed`, as on the older revoked path | — | note | Kept as a note: only when the audit writer is failing |

**Split as the gate asked.**
- **(a) A remote caller or an honestly written edition:** no High or Medium. One Low, F116, which is a regression from
  round 2, stated and not fixed (above). Request and response cloning, older than this round, goes to the backlog.
- **(b) A deliberately hostile edition, stated limits for the backlog work order (editions in their own process):**
  - the instance sweep calls getters but not methods beyond its recipes and stops at depth four, so a shared prototype
    only another method's answer leads to may be left unfrozen and tainted by one edition against the core and the others;
  - a terminal handle's own prototype is not frozen where no standard stream is a terminal (its bases are);
  - a prototype a fresh result makes for itself (a `URLPattern` match's groups) is unfrozen, though no other object shares it;
  - every edition shares the core's heap, so any live object of the core's or Node's that a later change leaves
    reachable is reachable by all of them, and the gate holds only the cage's own paths;
  - the mint registry is the gate's trust anchor: the core must never mint a live or handler-mutable object other than
    a byte copy; an edition that could mint its own objects would gain nothing, since the gate stands
    only between the core and a handler.

  No live connection or other live object reaches an edition through the cage after this round (the red-proof, the
  walk and the structural test), so the gate's first stopping rule does not trigger.

### 22.5 Reduction

`plainRecord` froze and minted with its own copy of `mintedRecord`'s line; it now calls `mintedRecord`, so the
freeze-and-mint has one home. `streamHandlePrototypes` and `instancePrototypes` were exported with no user outside
the lockdown; they are module functions now. Protected and kept: the gate's frozenness refusal, `reached`'s gate,
`withheldBy`'s conversion and the lockdown's count of the TCP chain, each labelled `belt-and-suspenders:`; and the
test's own instance walk (`test/fixtures/instance-sweep.ts`), a second copy of the lockdown's on purpose, so that a
walk the lockdown shortened is not the one that checks it.

Reduction pass (diff): 0 net (3 lines changed, 2 exports dropped) · 1 duplicate removed · 2 unused exports removed ·
5 protected kept · 0 findings below

### 22.6 Gates

- tsc and eslint over every changed file: clean. `scripts/check.mjs` on the source before the reduction (node,
  typecheck, lint, build, the coverage gate and every suite, capped): 22 steps, each exited 0; 148 test files, 2250
  tests passed, 7 skipped as declared. After the reduction, which changed three lines: the 74 rows over the two files
  it touched, each with its baseline run first, and CI.
- Deletion rows: §22.3. The leak gate, `--tree` and `--history`: clean.
- CI: the first push failed one test on the Windows runner, the structural test, whose source path was a POSIX join
  of the directory's Windows path; it now reads the source by its module URL. Run 51254018829 on `212e7b2`: 33 jobs,
  each passed.

## 23. CSR-WO-3004a round 3: the cage's step split, as an honest edition meets it

A sixth outside review of PR 168's head (`11741e3`), on the narrowed brief, found one Medium within reach of an
honest edition, two Lows and two notes. The architect confirmed the Medium. The gate approved round 3 on PR 168 for
these five alone; the merge is the operator's. The cause is older than this work order: since R8 the cage splits every
file read and write into native steps of at most 64 KiB (`STEP_BYTES`), so that what lands after a call's end is
bounded by the cage. An honest edition meets that split in two places.

- **F117, Medium:** appends interleave. Several principals appending records larger than one step to one file
  through handles opened for append each had their record written as several native writes, and the steps of the
  different calls landed between one another: records mixed in every round the review ran, every call answered and
  audited `ok`. Node's own handle writes each record with one native write, and none mixed.
- **F118, Low:** a close waits for the step in flight, not the operation. A `writeFile` or a long `read` that a
  handler had not yet awaited when it closed the file, or when its call ended, lost every step after the one running,
  as a refusal the handler may never see.
- **F119, Low:** two byte types. A connection's `read` answered a plain `Uint8Array`, a file's `readFile` a `Buffer`,
  so ordinary code that decodes one with `toString` read the other's bytes as numbers.
- **F120, note:** a result refused for the size of its whole reply, though the result itself was under the cap, kept a
  tool-call row reading `ok`: the row was written before the reply was measured.
- **F121, note:** the errors a handler is handed are frozen, so code that adds a field to one throws.

The stopping rule stands as narrowed in §22.4: a High or Medium that a remote caller or an honestly written edition
can trigger stops the round; a finding that needs a deliberately hostile edition is a stated limit for the backlog
work order.

### 23.0 The plan (written before any round 3 code changed)

| Item | Finding | Built as | Red-proof |
|---|---|---|---|
| R3-1 | F117 | A file opened for append (any mode with `O_APPEND`) writes each `write` and `writeFile` as one native write of the cage's copy, after the step's check that the call is live; writes at a position on any other handle keep their steps, since each lands in its own range. An append is bounded before it is written, not by splitting: one longer than `APPEND_BYTES` (1 MiB, the default request body cap) is refused before anything is written. A short native write is never finished by a second one: the handler's call rejects, the cage records it, and dispatch fails the call with its own row (`cage-short-write`, naming the operation and both counts), whatever the handler did with the rejection | Six principals append records of 200,000 bytes to one file at once through the core's node, five rounds: every line is one caller's (fails on `212e7b2`, passes after); Node's own handle as the control. A native write that comes back short: the call fails, its row says so, and nothing more is appended. An append over the bound: refused, nothing written |
| R3-2 | F118 | The cage counts operations, not steps: a file's operation is in flight from its call until its last step settles. The handler's `close` lets every operation started on that file finish first, and the call's end (dispatch's wait, within the call's limit) for every operation of the cage; a step after the cage's revocation (the limit) is still refused, heard as now. SYS-14's text says what holds | A `writeFile` not awaited, then `close`: the whole file is written and the write resolves; a read in flight at `close`: it resolves with every byte; a `writeFile` not awaited when the handler returns: the whole file, the row `ok` |
| R3-3 | F119 | A connection's `read` answers a `Buffer` the cage made, as `readFile` does | Each answers a `Buffer`, and `toString("utf8")` reads the text |
| R3-4 | F120 | The tool-call row of a call that reaches its handler is written once the reply is measured, so a reply refused for its size has a row that says `result-over-cap` | A result under the cap whose reply is over it: answered 500, its row `result-over-cap`, never `ok` |
| F121 | F121 | Stated in the notes for edition authors (`containment/RULES.md`): wrap a handed error, do not mutate it | — |

Stated with R3-1: the guarantee is the kernel's on a local file system, which takes a write to a file opened for
append whole; on a network file system the cage cannot give it, and says so. An append's single write can land after the call's end
by up to its bound, not one step. **Decision for the architect:** the bound is a constant, the default body cap,
because the cage does not see the node's configured limits; an operator who raises the body cap does not raise it.

Passes: each item's red-proof as a committed test, run against `212e7b2` before it is built; deletion rows for every
guard added or changed; an adversarial pass, split as §22.4 is; a reduction pass; §23.1 onwards in §22's shape.

### 23.1 What was built

| Item | Finding | Built | Rule |
|---|---|---|---|
| R3-1 | F117 | `#openChecked` answers the flags its open was admitted with, and `#file` is told whether they carry `O_APPEND`. On such a file, `write` and `writeFile` are one native write of the cage's copy; one longer than `APPEND_BYTES` (1 MiB) is refused (`RangeError`) before anything is written. A native write that takes less is never followed by a second: the call rejects (`ESHORTWRITE`), the cage records it (`RecordingCage.shortWrites`), and dispatch, after the reaches, fails the call with a `cage-short-write` row naming the operation and both counts, then the call's own row (`short-write`), whatever the handler did with the rejection. Writes at a position on any other file keep their steps | SYS-14 |
| R3-2 | F118 | `#hold` counts a file's operations, not its steps: `operation` checks the call and the handler's close when it is called, counts itself busy and in flight until its last step settles, and its steps (`part`) check only that the call is live as each starts. The handler's close and dispatch's wait at the call's end therefore let an operation finish; at the limit the cage ends, and the operation's next step is refused as the node's `cage-revoked` | SYS-14 |
| R3-3 | F119 | A connection's `read` answers a `Buffer` the cage allocated (zeroed, never pooled), holding a copy of the chunk | SYS-20 |
| R3-4 | F120 | `runHandler` holds the tool-call row of a call answered with a result (`ok`, `tool-error`) in a map keyed by the request's own context; `dispatch` writes it once the reply is measured (`result-over-cap` when over the cap, after that row), and in its `finally` on every other exit. Every other outcome is written at once, as before | AUD |
| F121 | F121 | The notes for edition authors (`containment/RULES.md`, the new last section): appends, closes, byte types, frozen errors | — |

Decisions, with what was measured:
- **The append bound is a constant (decision for the architect).** The brief bounds an append by what the pinned
  schema admits, not by splitting. The cage sees neither the tool's schema nor the node's configured limits, so the
  bound is the default request body cap, 1 MiB: what one request can carry by default. Before this round an append of
  any length was written (in steps); an honest edition that appends more than 1 MiB at once is now refused, and the
  notes say to write such a record in appends of at most 1 MiB or as a positioned write. No test or example in the
  repository appends more than 1 MiB. The alternative is to pass the configured body cap into the cage factory.
- **On a file opened for append every write is an append.** Linux ignores the position of a write to such a file, and
  Node's own handle writes it at the end, so the one-write path is taken for every write on it, positioned or not.
- **What lands after a call's end.** An append's one write can land after the end by up to its bound, where a step
  could land by 64 KiB (SYS-14's limits say so).
- **The short write as a failed call, not a refusal of the cage.** It is recorded on the cage and read by dispatch
  after the reaches, as a refused reach is, so a handler that catches the rejection cannot answer `ok`.
- **The row after the reply.** A result refused for its shape after the handler answered (an unknown result type,
  say) keeps the row its handler's outcome gave, `ok`, as before this round: the same class as F120, outside this
  round's scope, a backlog item (F122). The new test holds that such a call still has exactly one row.

### 23.2 Tests and red-proofs

`packages/core/test/containment/steps.test.ts`, ten tests (two of them added for the change review, §23.4). Each red-proof was run against `212e7b2` before the
build and failed there by assertion:

| Test | On `212e7b2` | After |
|---|---|---|
| F117: six calls append records of 200,000 bytes to one file at once, five rounds, through a node of the core's; Node's own handle as the control | records mixed per round: 5, 1, 1, 1, 1 (control 0 in each) | 0 in each round |
| F117: a native write that comes back short (an effect taking half) | the call answered 200 | 500; one native write; the file holds what it took; rows `cage-short-write`, then `short-write` |
| F117: an append over the bound, and a positioned write of 3 MiB on a file not opened for append | the append was written | refused before writing; the positioned write runs in steps |
| F118: a `writeFile` not awaited, then `close`; a read in progress at `close` | the write rejected (`EBADF`) | both whole |
| F118: a `writeFile` not awaited when the handler returns | refused as `CageRevoked` | whole, the row `ok` |
| F119: a connection's `read` and a file's `readFile` | a plain `Uint8Array` | both `Buffer`s, `toString` reads the text |
| F120: a result under the cap whose reply is over it | the row `ok` | the row `result-over-cap` |
| F120: a result refused for its type after the handler | (new) | exactly one row |
| F124: a short append, caught, then a refused reach | (on `b3e88d1`) no `cage-short-write` row | the row, then `containment-refused` |
| F125: a short append, caught, then a wait on the signal past the limit | (on `b3e88d1`) the signal never aborted | aborted; `handler-timeout`; the short append's row |

Changed elsewhere:
- `call-bounds.test.ts`: R8's long read in progress when its handler returned now ends whole within the call (it was
  refused, the old behaviour this round corrects); a new test holds that a `writeFile` still running at the call's
  limit (native writes paced at 60 ms) starts no step after the call is answered, is refused as `cage-revoked`, and
  its file is closed. Measured: three native writes started by the answer, none after.
- `crossing.test.ts`: the socket read test tells a copy from Node's chunk by holding the chunk itself (put back on the
  socket with `unshift`, then overwritten after the read), since Node's chunks are `Buffer`s too.

### 23.3 Deletion rows

Thirteen new rows, one per guard this round adds:
- F117: `cage-append-one-write`, `cage-append-bound`, `cage-append-short`, `cage-short-recorded`,
  `dispatch-short-write`, `dispatch-short-write-row` (F124), `dispatch-short-write-limit` (F125).
- F118: `cage-operation-refused-at-end`.
- F119: `cage-socket-read-buffer`.
- F120: `dispatch-row-held`, `dispatch-row-over-cap`, `dispatch-row-flushed`.
- The job itself (§23.6): `deletion-baseline-own-limit`.

`cage-operation-refused-at-end` takes two layers: a step after the end is refused as it starts and, if it was in
flight, as it settles, and either alone stops the operation, so a stub deleting one leaves the limit test green
(measured: the row first written as `cage-step-checks-call`'s missed).

Rows regenerated:
- Two rows guard the operation's own counts and take its tests: `cage-file-close-waits-queue` (busy) and
  `cage-file-steps-waited` (in flight).
- Twenty-five stubs over moved code were regenerated from the committed tree, the two above among them.

Every row over `cage.ts`, `dispatch.ts` and `policy.ts`, and every row whose tests include a changed test file, was
rerun, 213 rows in all over three runs, six streams each, every row's baseline first: each went red by assertion,
compared by id. The rows over `dispatch.ts` and `steps.test.ts` ran again after the review's fixes and the reduction
(102 rows); a stream whose baseline met `reach.test.ts`'s fixed temporary path in another stream was rerun with every
such row in one stream.

### 23.4 Adversarial: one pass of my own, one independent change review

**My own pass.** Before the rows I checked:
- every path to the held row: `runHandler` is reached only through `dispatch`, and a request's context is its own;
- the new row's fields against the policy, which now declare a resource's, a template's and a prompt's subject as
  `containment-refused`'s do;
- that no test or example appends more than 1 MiB;
- that the limit tests drive a multi-step operation across the limit; none did, so one was added (§23.2), and its row
  showed the two layers (§23.3).

It found F122, older than this round: a backlog item.

**The change review.** A fresh read-only reviewer took the source diff against `212e7b2` (attackers: a remote caller,
an honest edition, a hostile edition). It found the held-row keying sound, the operation counts settling once on every
path, and the socket read's copy aliasing nothing. Its four findings, each Low:

| ID | Finding | Who can trigger it | Severity | Status |
|---|---|---|---|---|
| F123 | An append still running at its call's limit whose write was short is refused as `cage-revoked` with no `cage-short-write` row | an honest edition at its limit, with a full disk | Low | Stated (SYS-14) |
| F124 | A refused reach in the same call dropped the `cage-short-write` rows | an honest edition that catches both | Low | **Fixed**: the rows are written before the outcome is chosen, with a test |
| F125 | The short-write outcome was chosen before the limit's, so a handler waiting on its signal was never aborted and held its principal's slot | an honest edition at its limit, with a full disk | Low | **Fixed**: the limit and the node's stop keep their outcome, with a test |
| F126 | One native write is one libuv request, and libuv finishes a partial `write(2)` with a second | honest editions appending at once while the kernel takes part of a write | Low | Stated (SYS-14), as with Node's own handle |

The reviewer also confirmed F127, older than this round: a refused reach is chosen before the limit, so a call that
made one and then reached its limit does not abort its handler's signal. It is a backlog item.

**Split as the gate asked.**
- **(a) A remote caller or an honestly written edition:** no High or Medium, so nothing stops the round. Two Lows are
  fixed (F124, F125) and two stated (F123, F126). The bound on what lands after a call's end grows on files opened for
  append: one append of up to 1 MiB per file, where it was one step of 64 KiB. The bound itself (§23.1) refuses an
  honest edition's append over 1 MiB that the previous head wrote.
- **(b) A deliberately hostile edition, stated limits for the backlog work order:**
  - code in the node's process that replaces the `FileHandle` methods the cage calls is the in-process class SYS-14
    already states;
  - a short write can be hidden behind a refused reach no longer (F124), but an edition can still append short at its
    limit, where F123 applies.

### 23.5 Reduction

- `APPEND_BYTES` restated the default body cap; it now reads `DEFAULT_LIMITS.maxBodyBytes`.
- `dispatch` wrote the held row in two places on a reply sent; its `finally` is the one place now.
- The two rows planned for the operation's counts were the existing `cage-file-close-waits-queue` and
  `cage-file-steps-waited` over the moved guard; those were regenerated and the new pair dropped.
- Protected and kept: the closing check on entry, labelled `belt-and-suspenders:` (SYS-14).

Reduction pass (diff): −2 lines · 2 duplicates removed · 0 dead paths removed · 2 planned rows folded into existing
ones · 1 protected kept · 0 findings below

### 23.6 Gates

- tsc and eslint over every changed file: clean. Every package suite before the review's fixes: 149 files, 2259
  tests passed, 7 skipped as declared. After the fixes and the reduction: the containment, transport, audit and node
  suites; `scripts/check.mjs` (node, typecheck, lint, build, the coverage gate and every suite, capped): 22 steps, each
  exited 0; 149 test files, 2261 tests passed, 7 skipped as declared.
- Deletion rows: §23.3. The leak gate, `--tree` and `--history`: clean.
- CI on `f874fa2`, run 51272891851: 31 of 33 jobs passed. `control-deletion shard 1/22` timed out in its baseline
  (`BASELINE timed out after 240000 ms`), on the run and on the architect's re-run of that job; the aggregate job
  failed with it.
- **The shard's baseline, measured.** The cause was the runner, not a test:
  - Run as CI runs it, the shard's baseline is green in 99 s on both `f874fa2` and `212e7b2`, and the three files the
    round changed take 13.8, 1.9 and 2.6 s against 13.3, 1.9 and 2.6 s on `212e7b2`. That run is
    `control-deletion.mjs --shard 1/22` in clean checkouts with `npm ci --ignore-scripts`, the build,
    `NODE_DISABLE_COMPILE_CACHE=1`, and four cores.
  - On the hosted runners, between round 2's run and this one, every shard's baseline moved 0.68x to 1.50x, both ways.
  - The shard's 49 files slowed 1.40x to 1.67x each in the `test` job (252.5 s to 376.3 s), untouched files as much as
    the changed one.
  - The round's own test files passed in the other 21 shards' baselines.
  - The heaviest shard's baseline, 166 s in round 2, crossed the 240 s that a single row's tests run under.
- **The gate, as measured (the architect asked for the cause and accepted this on review).** A shard's baseline runs every test file of its rows in one process, so it has
  a limit of its own, `BASELINE_TIMEOUT_MS`, twice a row's, which stays 240 s. A hang still ends the shard. The change
  comes with a test, which fails on the old runner by assertion, and the row `deletion-baseline-own-limit`, which goes
  red with the other four rows over the runner.
- CI on the head: on the pull request, reported with the park.
