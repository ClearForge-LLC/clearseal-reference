# The node's start rules

Rules for `startNode` and the entry that no other subsystem owns. The release check's are in `release/RULES.md` (RI-*); the
operator's files are containment's CNT-12.

- **NODE-1** **Definitions built from settings, once, before the gate** (CSR-WO-3003 §5, the architect's F4).
  - An edition's `definitions` may be a function of its settings. `startNode` calls it once, after the edition's
    schema has validated its variables and before the pin gate hashes anything.
  - It is passed only the edition's own variables (its prefix), frozen. The core's settings stay the core's capture.
    So an edition's prefix may be none of the core's: every prefix of a variable the core reads or inspects is
    reserved (`CORE_PREFIXES`: `CLEARSEAL_`, `AUTH_`, `PIN_`, `EXEC_`, `AUDIT_`, `APPROVAL_`, `JOURNAL_`, `RATE_`,
    `RELEASE_`, `TRIPWIRE_`, `NODE_`, `LD_`, `DYLD_`, `OPENSSL_`), and start is refused when the schema claims one.
    Before NODE-1 only the first four were reserved, which was enough while an edition received no variable at all.
    The change review found the gap (FEEDBACK §5).
  - What it returns must be a list. The list is copied and frozen, and every later read (the window book, the
    admission) reads that one list.
  - A static list still works. It is copied and frozen the same way, so a getter can no longer answer twice.
  - So the pinned definition is the one the settings built. A settings change that changes a definition is drift,
    and is refused under `PIN_STRICT`.
  - `npm run pin -- approve` builds the list the same way, from the environment it is run in. An operator pins with
    the node's environment.
  - The supply boundary checks the list the function builds with no variable set. A build under other settings is
    judged at start by the pin gate and the registry's exec refusal (N7).
  - Red-proofs (`test/node/start.test.ts`):
    - "called once, with the edition's own variables after its schema validated them, frozen; the node serves what it built"
    - "a settings change that changes a definition is drift: refused under the strict default"
    - "settings outside the schema refuse start before definitions is called; a build that is no list refuses start"
    - "pin approve builds the same list from the same environment, so the manifest it writes is the one the node admits"
    - "an edition's schema may not claim the core's own variables' prefix" and "CSR-WO-3003: the reserved prefixes cover
      every upper-case variable name the core's source quotes"
- **NODE-2** **No code from strings** (CSR-WO-3004 item 1). An edition runs in the node's process, and a function
  constructor is reachable from any function value by an ordinary member name (`.constructor`), so code made from a
  string would reach `process` and from it every built-in module.
  - The node runs with V8's `--disallow-code-generation-from-strings`. It can only be given on the command line or in
    `NODE_OPTIONS`: set at run time (`v8.setFlagsFromString`) it does not reach the running context (measured on Node
    24.21.0). So every start carries it: the installed command's `#!` line (`#!/usr/bin/env -S node …`, which npm's
    Windows shim also reads), the README's start line and sample unit, `npm run tour`, the supply boundary's export
    check, and every test start (`LOCKDOWN_FLAGS`, `node/lockdown.ts`; the test runner sets it for every test process).
  - The core checks it by trying it, never by reading a flag: before the first edition import (the entry) and at
    `startNode`'s first line, a string is handed to the function constructor, and a node in which it becomes code does
    not start (`LockdownError`, naming the flag).
  - With it, the plain, async, generator and async-generator function constructors all throw `EvalError`, as do `eval`
    and indirect `eval`; a string passed to a timer is refused by Node itself (`ERR_INVALID_ARG_TYPE`).
  - Not covered: `node:vm` contexts make code from strings by their own option. An edition reaches `node:vm` only
    through `process`, which this closes.
  - **Narrowed by NODE-7 (CSR-WO-3004 R2-1; R1's adversarial pass, its FEEDBACK F15):** a kind of edition file whose
    run-time rules the supply boundary does not model reached `process` after the lockdown. Since R2 the node loads
    only the kinds the boundary models. **Open (R2's adversarial pass, FEEDBACK F21; the gate's question):** on an
    install whose edition lies outside the dependency tree (a linked or folder install, as a development tree runs
    one), a file of the edition that the boundary never reads still loads and reaches `process`. A signed release tree does
    not load it (measured with the release check on; RI-8 refuses a link). Until the gate rules, every "only through `process`" in these rules and in
    `containment/RULES.md` holds for the files the boundary reads, and on a release tree.
  - Not covered: `WebAssembly` compiles a module from bytes (measured by CSR-WO-3004's adversarial pass). That is not
    JavaScript from a string, and a module reaches only the imports the edition hands it, so it gives an edition no
    reach it did not have.
  - Red-proofs: "NODE-2 (item 1): clearseal-node started without --disallow-code-generation-from-strings refuses to
    start, naming the flag", "NODE-3: a process the lockdown has not frozen is refused before an edition import, and so
    is one where a string can still become code" (`test/node/lockdown.test.ts`); "NODE-2 (item 1): edition code makes
    no code from a string, by any function constructor, at import or in a call, and reaches no built-in module"
    (`packages/teaching/test/lockdown.test.ts`); "the built entry's first line is #!/usr/bin/env -S node with the
    lockdown flag, and npm installs it as the command" (`test/node/installed.test.ts`).
- **NODE-3** **Frozen built-ins before the first edition import** (CSR-WO-3004 item 2). `lockDown()`
  (`node/lockdown.ts`) runs in the entry before the edition's import, and at `startNode`'s first line, before any of
  the edition's values is read. From the core's own captures (read when the module loads), it:
  - **freezes deeply** everything reachable through own properties, accessors and prototypes from: the value of every
    own binding of the global object, the language's and Node's alike (`performance`, `crypto`, `navigator`, the web
    streams, `fetch` and its classes among them), except the global object itself, `process` and `console`; the
    intrinsics no global name holds (the iterator, generator and async function prototypes, `%TypedArray%`,
    `%ThrowTypeError%`); the Node prototypes the core relies on (`EventEmitter`, the diagnostics `Channel`,
    `ChildProcess` and its native handle's, `Timeout` and `Immediate`, `AsyncLocalStorage` and `AsyncResource`, the
    streams, `net.Socket` and `net.Server`, the HTTP server's, `FileHandle`, `Dir`, `Worker`); and the module objects
    of the two built-ins an edition may import, `node:path` (with `posix` and `win32`) and `node:url`, which are the
    core's too (Node's own `join` and `relative` call members of the path object, measured);
  - **freezes what a global's getters hand out** when it is shared: an object a getter answers again on a second read
    (`crypto.subtle`, whose methods the token library calls at each verification; `navigator.locks`), measured over
    every getter on every global value's prototype chain;
  - **replaces `console`** with a frozen object holding the console's methods, each calling the console's own. Node's
    console keeps its streams behind setters its methods read at each call, and its getters hand out `process`'s own
    streams; the core writes its audit seam through it;
  - **fixes every global binding**: non-writable and non-configurable.
  - **The override mistake:** before a prototype is frozen (any object the walk reaches that is its constructor's
    `prototype`), each of its own configurable data properties becomes an accessor that answers the same value and,
    for any receiver but the prototype, defines the name on the receiver, as Node's own `--frozen-intrinsics` does.
    So `this._events = …` in Node's emitters, `stream.constructor = …` in Node's web streams, and `o.toString = …`
    anywhere still work. One exception, measured: an error prototype's `constructor` stays a frozen data property,
    because Node's error serializer names an error's class by that descriptor, and a test process's failed assertion
    would otherwise reach the runner as a plain error. Code that assigns `constructor` on an object below an error
    prototype (the pre-class `X.prototype = Object.create(Error.prototype); X.prototype.constructor = X`) throws;
    no runtime dependency of the core or the teaching edition does (measured).
  - **Measured before choosing:** Node's `--frozen-intrinsics` (experimental) freezes the JavaScript intrinsics only;
    `EventEmitter.prototype`, `Timeout`'s prototype and the global bindings stay writable under it. Under the core's own
    walk the whole suite runs, every test process with code from strings refused and every test that starts a node in
    its process locked down from then on. No dependency needed an upstream change (no flag-and-stop). The walk takes
    about 15 ms.
  - **The check** (`verifyLockdown`), before the edition is read: a string cannot become code (NODE-2); a sample of the
    JavaScript intrinsics, of the Node prototypes and of the global objects is frozen; and a sample of the global
    bindings holds no value that can be rewritten and no setter. Start is refused otherwise (`LockdownError`). The
    check does not trust the walk: it reads the objects themselves. The additions beyond the work order's three groups
    (the module objects, what getters hand out, the console) are proven by the edition-shaped tests, not sampled.
  - **Limits.** `EventEmitter.prototype`'s capture-rejections default stays writable: it is a non-configurable,
    writable data property that Node's `EventEmitter.init` assigns on every new emitter, so neither an accessor nor a
    freeze can hold it without failing every emitter (measured). Its object is sealed with every other member made
    read-only. An edition that reached it could change only whether a new emitter routes an async listener's rejection
    to its `error` event, and it reaches no emitter's prototype without `process` (NODE-2). Code the operator loads
    with the node (a dependency's own module scope, which runs when the core imports it; an agent loaded with a
    preload flag, which the entry refuses) runs before the lockdown, and whatever it changed first is frozen as it left
    it. The console facade's methods share the console's own state (its group indentation, its counters and timers)
    among editions; since NODE-6 the core's audit seam writes through a console of its own. The reach harness (`containment/harness.ts`) shims Node's own routes out, so it runs in a
    process no node has started in (the tour runs its step in a process of its own).
  - Red-proofs (`test/node/lockdown.test.ts`): "NODE-3 (item 2): startNode locks its process down before it reads the
    edition: every group is frozen or fixed when the edition's definitions are first read", "NODE-3: under the
    lockdown an assignment to an inherited name lands on the object itself, and Node's emitters, streams and timers
    still serve", "NODE-3: the check does not trust the walk: a lockdown whose freeze did nothing, or a global binding
    it could not fix, is refused", "NODE-3: a test process the lockdown froze still reports a failed assertion to the
    runner as an assertion"; (`packages/teaching/test/lockdown.test.ts`) "NODE-3 (item 2): edition code replaces no
    shared method, Promise or AbortSignal static, global function, or member of the built-in modules it may import, at
    import or in a call", "NODE-3 (item 2): the console, the clock, the random source and the shared WebCrypto behind
    the global names are frozen, and the console reaches no stream", "NODE-3 (items 2 and 9): edition code adds no
    accessor to Object.prototype or to a timer's prototype, at import or in a call" and "NODE-3 (item 2): Node's own
    prototypes and an async_hooks init hook are out of the edition's reach, at import or in a call".

Since CSR-WO-3004 R1, three routes through shared state that is not a prototype are closed the same way: before the
freeze, by `lockDown()`, and checked by `verifyLockdown`, which refuses the start when one did not take. A step that
cannot be taken (code loaded before the node fixed the member first) is left to the check. Each red-proof is edition
code the supply boundary admits (`test/fixtures/route-probe/`), run after the lockdown, and fails on the tree before R1.

- **NODE-4** **No memory a built-in reuses between calls** (CSR-WO-3004 R1-1). Such memory can hold what an earlier
  call's buffers held, its credentials among it (measured). Before the freeze the buffer pool is turned off
  (`Buffer.poolSize = 0`), and both unsafe allocators answer cleared memory (`Buffer.alloc`), Node's own callers
  included. The check: the pool is off and both allocators are the
  cleared ones on a frozen `Buffer`. **Cost** (FEEDBACK §9): a small buffer from a string takes about 1 µs instead of
  about 50 ns; a call through the transport took about 2 to 12 µs more (3 to 20%).
  - Red-proofs (`test/node/edition-routes.test.ts`): "NODE-4 (R1-1): a later call's edition code reads nothing an
    earlier call's token left in memory a built-in reuses"; (`test/node/lockdown.test.ts`) "NODE-4 to NODE-6 (R1): the
    check refuses a process whose unsafe allocations are not cleared, whose timer global is not the facade, or whose
    formatter is not frozen".
- **NODE-5** **An edition reaches and cancels no timer it did not create** (CSR-WO-3004 R1-2). A timer an edition
  held led to the core's own, the call's limit among them. The six timer globals (`setTimeout`, `setInterval`,
  `setImmediate` and the three clears) are a facade. Each set hands out a handle: a frozen, prototype-less object from
  which Node's timer cannot be reached; only the facade holds the timer. A callback is called with the handle as
  `this`, never Node's timer. Clearing anything but a handle the facade issued does nothing. A handle's own methods (`ref`, `unref`,
  `hasRef`, `refresh`, `close`; an immediate's first three) act on the timer behind it and answer the handle, so Node's
  code and the core's, which call them on what `setTimeout` returns, run unchanged. The core's call limits keep the
  timers they captured at load (`containment/own.ts`, which `lockdown.ts` imports so that its captures come first);
  they are never handed out. `queueMicrotask` hands out nothing and is unchanged. The check: each of the six globals is
  the facade's.
  - Red-proofs (`test/node/edition-routes.test.ts`): "NODE-5 (R1-2): an edition reaches and cancels no timer it did not
    create, and its call still ends at its limit", "NODE-5 (R1-2): another call's limit, and a core immediate, are out
    of a concurrent call's reach", "NODE-5 (R1-2): a timer's handle and its callback's `this` are frozen objects with no
    prototype and no link to Node's timer, and a clear acts only on a handle the facade issued"; the check's, above.
- **NODE-6** **A built-in module's export an edition is handed, and the audit seam's writer** (CSR-WO-3004 R1-5).
  The formatter (`node:util`'s `inspect`) reaches edition code without an import. It is frozen with what it holds,
  and so are its default options, which sit behind an accessor the walk does not follow: no edition changes how the
  process formats values. The core's audit seam (the transport's default sink and a seam-only node's) writes through
  a console of its own on stderr, made when the core loads, so no state an edition gives the global console reaches a
  seam line. The check: the formatter and its options are frozen.
  - **Limit.** On a seam-only node, edition code writes to the same stderr through the global console, so it can write
    a line that looks like a seam line. With an audit store, the store is the record and stderr is not.
  - Red-proofs (`test/node/edition-routes.test.ts`): "NODE-6 (R1-5): the formatter Node hands an edition, and its
    process-wide options, take no write", "NODE-6 (R1-5): the audit seam writes through its own console, which edition
    code's console state does not reach", "NODE-6 (R1-5): a node's audit seam, seam-only, writes through its own
    console too"; the check's, above.

Since CSR-WO-3004 R2, two more routes are closed the same way, each at two layers: the supply boundary refuses the
edition before it is installed, and the lockdown holds the node's process whatever the boundary admitted.

- **NODE-7** **The node loads only the module kinds the supply boundary models** (CSR-WO-3004 R2-1, FEEDBACK F15).
  The boundary reads an edition's ES modules and Node's built-ins it may import. Node loads other kinds of file too,
  each with its own run-time rules, and one of them reached `process` after the lockdown. The rule is an allowlist:
  what is not a modelled kind is refused.
  - **Statically** (`test/boundary/supply-boundary.ts`, rule (h)): every file the boundary reads, every relative
    import target, the package's entry (`main`) and every exports target is judged by the kind Node would load it as
    (`nodeFormat`: its extension, then the nearest `package.json`'s `type` inside the edition, then the file's first
    bytes), and refused (`module-kind`) unless that kind is an ES module. A file whose kind Node decides by its syntax
    is refused too: the boundary does not guess. The boundary's kinds are
    compared with the formats Node 24.21 reports for the same files (`test/node/module-kinds.test.ts`).
  - **At load** (`node/lockdown.ts`, `holdModuleKinds`): before the freeze, the lockdown registers a load hook
    (`module.registerHooks`) that refuses every module whose format is neither an ES module (`MODULE_FORMATS`) nor a
    built-in (`LockdownError`, naming NODE-7). The hook sees the format Node chose for the file it actually resolved,
    links followed, and it sees a `require` too. **Where it sits, measured:** in the entry, after the
    release listing check and before the edition's import; at `startNode`, at its first line. A verified release
    registers its own hooks first (RI-32, RI-33), so the core's runs before them on each module and hands on to them:
    an unlisted file is the release's refusal, and a listed file of another kind is NODE-7's, after the check and
    before it runs (measured on a signed tree). Registering it earlier would change nothing (the core's own modules
    are ES modules); later, the edition's own import would come first.
  - **The check:** `verifyLockdown` tries a kind the hook must refuse, and the start is refused unless the import
    fails with the hook's `LockdownError`. It does not read whether a hook is registered. The probe is resolved and
    judged by the core's hook alone: a verified release's hooks refuse every module they did not list by their own
    error, and before that was so every verified start was refused (found by R2's deletion baseline, fixed in R2).
  - **Limits.** A module already in Node's cache is not loaded again, so the hook never sees it: a module the operator
    loaded before the lockdown (the launcher's trust, NODE-3's limits) is served as it was. `pin approve` and
    `pin diff` (`pinning/cli.ts`) import the edition without the lockdown: they are the operator's tools, run on the
    edition the operator is about to approve, never by the node. An edition reaches `node:module` (and so a hook of
    its own) only through `process`, which this rule and NODE-2 close. The static layer reads one malformed shape of a
    package's `package.json` otherwise than Node does (FEEDBACK F22, Low): the hook still refuses what it misreads.
  - Red-proofs (`test/node/module-kinds.test.ts`): "the static layer: the supply boundary refuses every case, by the
    rule that reads its kind", "the static reading of a file's kind is the format Node itself gives it…", "the load
    layer: after the lockdown the node refuses to import each case, with no static check run, before any of it is
    evaluated"; (`test/node/lockdown.test.ts`)
    "NODE-7 and NODE-8 (R2): the check refuses a process whose module-kind hook refused nothing, or whose timeline
    globals are still there"; (`test/node/release-start.test.ts`) "NODE-7 (CSR-WO-3004 R2-1): with the release check
    on, a listed and signed module of a kind the boundary does not model is refused at load, after the check, before it
    runs", and every verified start there.
- **NODE-8** **No process-wide timeline in an edition's reach** (CSR-WO-3004 R2-2, FEEDBACK F16). Node's performance
  timeline records what the whole process does, every call's network requests among it, and a global reported it to
  edition code. Before the freeze the lockdown deletes the timeline's globals (`TIMELINE_GLOBALS`, its classes) and
  puts behind the global `performance` a frozen object with the clock alone (`now`, itself frozen, and `timeOrigin`). The core's own
  clocks (the rate limiter, the schema pool, dispatch's limit) read `performance.now` through its capture at load
  (`containment/own.ts`, `monotonicNowOwn`), never the global. The supply boundary names the same globals among its
  forbidden ones, a labelled second layer. The check: none of them is defined, and the global `performance` is the
  clock.
  - **The other process-wide globals**, swept over every global name left after the lockdown (measured on Node
    24.21), each kept, and why. Process-wide registries the core never writes to, so they carry only what edition
    code put there: `BroadcastChannel` (one name reaches every channel of that name in the process), `navigator.locks`
    and the object-URL registry behind `URL.createObjectURL`. Platform constants: the rest of `navigator`. Frozen
    and holding no other call's state: `crypto` and `crypto.subtle` (NODE-3). What an edition gives them and nothing
    else: `MessageChannel`, `structuredClone`, `queueMicrotask`, `WebAssembly` (NODE-2), `Atomics` and
    `SharedArrayBuffer`, the encoders, streams and the fetch data classes. The timers are NODE-5's, `Buffer` NODE-4's.
    The names the boundary refuses (`process`, `global`, `globalThis`, `fetch`, `WebSocket` and the rest of its
    forbidden globals) stay its rule, as before. Shared module state between calls is SYS-15's choice.
  - Red-proofs (`test/node/edition-routes.test.ts`): "NODE-8 (R2-2): the global clock holds the clock alone, and an
    the process-wide timeline is out of an edition's reach";
    (`test/node/lockdown.test.ts`) the check's, above.
