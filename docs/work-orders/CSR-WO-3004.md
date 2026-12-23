# CSR-WO-3004 — Edition lockdown

> **Status: merged `2030f22` (PR #167, 2026-12-22) on the gate's ruling, after twelve rounds and their outside reviews; its thirteenth round ran as `CSR-WO-3004a` (merged `ec7ec6c`).** Earlier status, kept for the record: built with its R1, then stopped at R1's flag-and-stop; parked for the gate and the external red team. Started on the gate's go of
> 2026-12-20, after the outside review of `v0.3.0-rc.1`. It stopped twice, on item 8 and on edition routes its
> adversarial pass found the lockdown does not close. The gate ruled on 2026-12-21: item 8 is built in `CSR-WO-3000`,
> because `Delegate=yes` on the release unit is no new privilege; the routes are fixed in R1 (below). R1's own
> adversarial pass found routes in older code (the supply boundary, a global the lockdown leaves in reach, the
> handler's context, the process model), one of them Critical; the question is in the PR's FEEDBACK. The gate ruled
> (2026-12-18): merge #163, then this work order, before `CSR-WO-3000` (amended). `-3003`'s FEEDBACK §18 lists the
> items it inherits under F40.
>
> **Security-critical.** It changes how every edition is loaded and what the node's own process lets edition code
> touch. The architect reviews it, and an external red team runs before merge.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main`. **Branch:** `wo/CSR-WO-3004`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session. **Phase:** P3 (core work before the
Linux edition).

**Grounds:**
- `CSR-WO-3003`'s FEEDBACK (PR #163, §9–§18): the in-process edition class, F21, F29–F56; `containment/RULES.md`
  ("Code in the node's process" and the stated limits), SYS-5, SYS-13–SYS-15; `audit/RULES.md` AU-32, AU-33;
  `auth/CHECKS.md` G6.
- `test/boundary/supply-boundary.ts` (what an edition's source may name), `node/start.ts`, `node/cli.ts`,
  `pinning/registry.ts`, `containment/own.ts`, `containment/call.ts`, `transport/dispatch.ts`.
- `docs/northstar.md` N5, N7; `docs/architecture.md` §5 (*Where OS primitives live*).

## Why

An edition runs in the node's process. The supply boundary already keeps `process`, `Function`, `eval`, `globalThis`,
`Proxy`, `Reflect`, dynamic `import()`, computed members and every built-in module but `node:path` and `node:url` out of
its source. Two routes remain, and every member of the stated in-process class goes through one of them:

1. **Code from strings.** A function constructor is still reachable by an ordinary member name, and from it the
   process object and every built-in module.
2. **Shared built-ins.** Edition code can replace or add properties on the objects the core and Node share with it:
   prototype methods, global functions, and inherited properties that Node's own constructors read or assign
   through.

The fixes so far capture what the core uses at load and check shapes at the moment of use. They narrow each route;
they cannot close a route the edition still holds. This work order closes the two routes at the node's start, so the
captures become a second layer, not the only one.

## Build

### 1. No code from strings

The node runs with code generation from strings disallowed (V8's `--disallow-code-generation-from-strings`, or the
equivalent the builder measures). `startNode` checks it before the first edition import, by trying it, and refuses to
start if code can be made from a string. The release's unit and the documented start line carry the flag. The
supply boundary's runtime child runs the same way.

Test: edition-shaped code that passes the static boundary and tries every way it can reach a function constructor
(plain, async, generator) or a string-taking timer to make code from a string: each throws, and the node never reaches
a built-in module.

### 2. Frozen intrinsics before the first edition import

Before `startNode` imports any edition, the core freezes, deeply and from its own captured `Object.freeze`:
- the JavaScript intrinsics reachable from the global object (constructors, their prototypes, iterator and
  async-iterator prototypes, `%TypedArray%`, `Error` types, `JSON`, `Math`, `Atomics`, `Intl` as present);
- the Node prototypes the core relies on: `EventEmitter`, the diagnostics `Channel`, `ChildProcess` and its native
  handle's prototype, `Timeout`, `AsyncLocalStorage`, the stream prototypes, `Buffer`, `URL`, `AbortController`,
  `AbortSignal`;
- the global object's own bindings the core or Node reads at call time (`setTimeout`, `clearTimeout`,
  `setImmediate`, `queueMicrotask`, `Promise`, `AbortSignal`, …): non-writable and non-configurable.

Measure before choosing the mechanism: Node's `--frozen-intrinsics` (experimental; say what it covers and what it
does not) against a core-owned walk. Measure the override mistake (an assignment to an inherited frozen name, such as
`toString`, throwing in strict code) against the core, its dependencies and the reference editions; fix the core's own
cases, and list a dependency's case as a flag-and-stop. `startNode` verifies the freeze (a sample of each group is
frozen) and refuses to import an edition otherwise.

Test: each known reproduction of the class (the list is given to the builder privately), written as edition code
that passes the static boundary, now fails at the edition's import or is inert. The node's own suite passes under the
freeze.

### 3. The stated limits, re-read

For each member of the in-process class in `containment/RULES.md`, `audit/RULES.md` and `auth/CHECKS.md`: closed by
1 or 2 (name the test), or still open with the reason (code the operator loads with the node, such as a dependency's
own module scope or an agent loaded with `--require`, is outside an edition's boundary). The load-time captures and
the shape checks of R2 and R3 stay, as labelled layers with their rows. Rewrite the stated-limits section to say
exactly what remains.

### 4. `defaultCageFor` (F-N5)

`pinning/registry.ts`'s `defaultCageFor` builds a live effect for any domain its caller passes. Restrict it to
domains the node admitted at the pin gate, or stop exporting it from the package entry. Test. Do both, first: a
domain no admitted tool declares is refused before any effect is built, and the package entry no longer names it.

### 5. A cage's operations in flight at its call's end (F40)

The gate kept F40 a stated limit through `-3003` and placed its build here. `-3003`'s FEEDBACK §18 lists what reaches
past a call's end today (SYS-14's limits): work queued on the thread pool ahead of the end finishing after it, within
the call's own domain, and the fixes the re-tests proposed.

Dispatch waits for its cage's operations in flight, within the call's limit, before it reads the reaches and ends
the cage. An operation still in flight at the limit is the limit's case (the call fails; the operation's late
outcome is `cage-revoked`). No `containment-refused` row of a call is written after that call's `ok` row. Test with
the paced replace probe: no landing after the end in 30 trials.

### 6. The call token across shared code (F33)

A call's token follows Node's async resources, not the call, so shared code (a flusher, a queue) runs a later call's
closure under the earlier call's token. Decide and build one, and state the choice: the cage is the per-call object
and every operation goes through the call's own cage (the token is a second check), or shared code is given no cage.
Test both an honest shared queue and a hostile one.

### 7. One verifier helper (F44, F49)

The node's and the delegated approver's verifier calls share one adopt, deadline, race and clear helper (and one
`TIMED_OUT`), with its rows retired and replaced as `rows.lock` requires.

### 8. A process left in the child's group (F46)

After `CSR-WO-3003` R4, the binding kills the child's group only while the child is unreaped, so a process the child
left in its group and that outlives it is not killed at the limit or the cap (the call still settles). Hold the group
by something that cannot be reused: a cgroup per call where the platform gives one to an unprivileged process, or the
spawn moved into a helper process started before any edition loads. Measure both; build the one that needs no new
privilege; flag and stop if neither does. Test with a stub that leaves a process in its group and exits.

**Ruled (R1):** built in `CSR-WO-3000`. Here it stays a stated limit (SYS-7).

### 9. The limit timer's fields (R4-7)

Under item 2 the timer's prototype is frozen and an inherited accessor cannot be added; confirm with the timer
reproduction, and keep `timerHolds` as a labelled layer.

### 10. A request state's expiry

A request state whose expiry is not a finite number is refused, never left open forever; the rule says so beside
MR-4 and MR-5.

### 11. The validation queue's bound

A job waits in the validation queue no longer than an absolute bound drawn from the pool's limits, and a pool left
with no worker refuses every queued and later job at once.

### 12. Test limits, and CI's push trigger

The binding's tests give a child that answers a limit its instrumentation meets, and CI runs a push only on `main`,
under the same check names.

### 13. The README's status

The README's status line says which phases are built and which is in progress.

### 14. The tags in the CHANGELOG

The CHANGELOG lists each existing tag beside its commit, without moving an entry, and this work order's entry.

### R1. The routes the adversarial pass found

- **R1-1.** Memory a built-in reuses between calls is turned off before the freeze, and the start check verifies it.
- **R1-2.** An edition reaches and cancels no timer it did not create: the timer globals are a facade that hands out
  opaque handles and clears only its own.
- **R1-3.** No core promise resolves with a handler's value, and a result that carries a `then` is refused with its row.
- **R1-4.** A handler's result, arguments and the client's capabilities are read once, inside the call.
- **R1-5.** A built-in module's export an edition is handed is frozen with its options, and the audit seam has a writer
  of its own.

### R2. The routes R1's adversarial pass found

Ruled by the gate after R1's stop: fixed inside this work order.
- **R2-1.** The node loads only the module kinds the supply boundary models: an allowlist, refused statically by the
  boundary and at load by a hook the lockdown holds, checked at start.
- **R2-2.** The process-wide timeline is out of an edition's reach: its globals removed at load and named in the
  boundary, the global clock holding the clock alone, the core on its own clock; the other process-wide globals swept.
- **R2-3.** A handler's abort signal is its own, aborted one way by dispatch and linked to no signal of the core's.
- **R2-4.** Input responses are copied when the request is read, and the handler is handed the frozen copy.
- **R2-5.** A last resort answers and records every running call, records the node's stop, checkpoints the store and
  exits; busy work is stated as the in-process limit, with one process for each edition named as the remedy.
- **R2-6.** A result is read inside its call's context; the shared objects left writable are frozen; a result that is
  no object is recorded as what it is.

R2's adversarial pass found one install shape where R2-1's allowlist is still incomplete: a flag-and-stop with the
gate's question (FEEDBACK F21).

### R3. The edition's files, by construction

Ruled by the gate after R2's stop: F21 is fixed inside this work order, structurally, since it and F15 share a cause.
- **R3-1.** The node loads, of an edition, exactly the files the supply boundary's walk read, by real path and with
  the bytes hashed at start, on every install shape: the dependency tree, a folder or linked install, the source tree,
  a signed release. Every other load of an edition is refused. The list is the core's, from one walk the boundary
  shares, made at start before the lockdown and frozen.
- **R3-2.** On a verified release, the signed listing and the list must agree, or start is refused.
- **R3-3.** Tests through the real entry on each shape; the hook fed an empty list, another edition's list and other
  digests; files changed or added after the walk; deletion rows for each layer.
- **R3-4.** F22: each `package.json` is read with the strict reader. F24: the last resort holds from before the
  edition is imported.
- **R3-5.** An adversarial pass against the construction and a reduction pass, reported in FEEDBACK §11.

R3's adversarial pass found one High at install time, outside the construction and older than R3: a flag-and-stop
with the gate's question (FEEDBACK F29).

### R4. Install time, and the declared built-ins

Ruled by the gate after R3's stop: F29 is fixed inside this work order on both sides, and F31 is ruled in.
- **R4-1.** Every documented install runs no install-time code, with scripts disabled by a setting a copy keeps,
  measured to need no install script anywhere in the trees it installs.
- **R4-2.** The supply boundary reads every install-time route an edition declares or brings and refuses any by an
  allowlist; where it cannot see the contents, it refuses the edition.
- **R4-3.** Each edition and test fixture declares its built-ins, a subset of the boundary's; the boundary refuses a
  declaration outside it and an undeclared import, and the node's hook refuses an undeclared built-in, from a set read
  at start and frozen.
- **R4-4.** The reproduction tested with the documented install and with a plain one; red-proofs and deletion rows
  for each layer; adversarial and reduction passes, reported in FEEDBACK §12.

R4's passes found three Highs in the install-time class. Two are fixed in R4. The third, an install by name from a
registry, which follows the registry's copy of an edition's fields, is stated as RI-40's limit: a flag-and-stop with
the gate's question (FEEDBACK F34).

### R5. Where installs come from

Ruled by the gate after R4's stop: install-path findings recurred, so R5 is a class-level redesign of where installs
come from, not another rule over package fields.
- **R5-1.** One checked bundle is the only install source: the core, the edition, every package of the tree pinned by
  version and integrity, and their tarballs, with a manifest listing each file and its digest. The documented install
  is offline from the bundle's tarballs, from its lockfile, with scripts disabled and no resolution; CI runs it with
  the network off (RI-41, RI-42).
- **R5-2.** Start verifies the installed tree against the bundle, with release integrity on and off, before the
  lockdown, and refuses a package that is missing, extra or different (RI-43, RI-44).
- **R5-3.** The supply boundary takes the bundle as its input and refuses an unchecked package, install-time code
  anywhere in the tree, and a package by a name of the core's tree that is not the core's (rule (j)).
- **R5-4.** The F34 and F39 reproductions against a loopback registry; a package swapped, added or removed after
  install; the documented install on every install shape with the network off; the boundary's refusals; deletion rows
  for each layer. F40's three Lows ride along.
- **R5-5.** An adversarial pass on every way into the installed tree, then a reduction pass, reported in FEEDBACK §13.

## Tests

Every new control has a red-proof (red on the base by its own assertion) and a deletion row; the coverage detector
stays green. Every reproduction named in items 1 and 2 is a committed test written as edition code that passes the
static supply boundary. The node starts and serves the reference editions under the lockdown on Linux and Windows.

## Scope fence

- No edition package, no install script (those are `-3000` amended and `-3001`).
- No out-of-process helper for the binding unless item 3 shows an edition route to `async_hooks` or a spawn-time
  accessor that 1 and 2 do not close: then flag and stop with the measurement.
- No new native dependency; no production host; stubs only for any service.

## Flag-and-stop

Stop and say so when:
- a dependency of the core or a reference edition cannot run under frozen intrinsics without a change upstream;
- code from strings cannot be refused on a supported platform or start path;
- edition code that passes the static boundary still reaches a built-in module or alters a shared prototype after 1
  and 2;
- item 6 would change a tool's observable behaviour.

## Adversarial and reduction passes

A fresh subagent attacks the lockdown as a hostile edition that passes the static boundary: every route in the
stated limits, plus anything new the freeze might miss (accessors on frozen objects, well-known symbols, engine hooks,
finalization callbacks, module namespaces, the override case). Then a
reduction pass sized to the diff. Report both in FEEDBACK. The external red team follows before merge.

## Kickoff prompt

`/goal`:
> The node refuses code generation from strings and freezes the JavaScript intrinsics, the Node prototypes the core relies on and the global bindings it reads, verified by startNode before the first edition import; every stated in-process route is closed by a committed edition-shaped test or restated with its reason; defaultCageFor is restricted; a process left in the child's group is held by something that cannot be reused; dispatch waits for in-flight cage operations within the limit; the call token's shared-code case is decided and built; the two verifier calls share one helper; every control has a deletion row. Parked as one unmerged PR from wo/CSR-WO-3004 with CI green, or stopped at a flag-and-stop with the question in FEEDBACK.

Kickoff:
- Sync from live `main` (with #163 merged) and branch `wo/CSR-WO-3004`.
- Read `CSR-WO-3003`'s FEEDBACK §9–§18 and the stated limits, the private reproduction list, then this WO.
- Build items 1 to 9; run the adversarial subagent and a reduction pass; report both in FEEDBACK.
- Report the PR link and the green run. Do not merge: an external red team runs first.
