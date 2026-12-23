# The node's start rules

Rules for `startNode` and the entry that no other subsystem owns. The release check's are in `release/RULES.md` (RI-*); the
operator's files are containment's CNT-12.

- **NODE-1** **Definitions built from settings, once, before the gate** (CSR-WO-3003 §5, the architect's F4).
  - An edition's `definitions` may be a function of its settings. `startNode` calls it once, after the edition's
    schema has validated its variables and before the pin gate hashes anything.
  - It is passed only the edition's own variables (its prefix), frozen. The core's settings stay the core's capture.
    So an edition's prefix may be none of the core's: every prefix of a variable the core reads or inspects is
    reserved (`CORE_PREFIXES`: `CLEARSEAL_`, `AUTH_`, `PIN_`, `EXEC_`, `AUDIT_`, `APPROVAL_`, `JOURNAL_`, `RATE_`,
    `RELEASE_`, `TRIPWIRE_`, `NODE_`, `LD_`, `DYLD_`, `OPENSSL_`, `SYSTEMD_`), and start is refused when the schema claims one.
    Before NODE-1 only the first four were reserved, which was enough while an edition received no variable at all.
    The change review found the gap (FEEDBACK §5).
  - What it returns must be a list. The list is copied and frozen, and every later read (the window book, the
    admission) reads that one list.
  - A static list still works. It is copied and frozen the same way, so a getter can no longer answer twice.
  - So the pinned definition is the one the settings built. A settings change that changes a definition is drift,
    and is refused under `PIN_STRICT`.
  - `npm run pin -- approve --edition <package dir>` builds the list the same way, from the environment it is run in,
    and loads the edition the node's way (NODE-12): in the core's locked-down child, through the one import, handed
    only the variables under the edition's own prefix. An operator runs pin under the node's environment. The child reads
    the edition's list once, into a plain copy, and hands back that copy's entries (each name with its hash) as data;
    pin builds the diff it shows and the manifest it writes from those same entries, so an edition whose list answers
    differently each time it is read cannot show one list and pin another (CSR-WO-3004 R10, FEEDBACK F80). The static
    rules run first, as for every load in the child (NODE-12).
  - The supply boundary checks the list the function builds with no variable set. A build under other settings is
    judged at start by the pin gate and the registry's exec refusal (N7).
  - Red-proofs (`test/node/start.test.ts`):
    - "called once, with the edition's own variables after its schema validated them, frozen; the node serves what it built"
    - "a settings change that changes a definition is drift: refused under the strict default"
    - "settings outside the schema refuse start before definitions is called; a build that is no list refuses start"
    - "pin approve builds the same list from the same environment, so the manifest it writes is the one the node admits"
    - (`test/pinning/cli.test.ts`) "red-proof R10 (F80): an edition whose list answers differently each time it is read
      shows the manifest pin writes, and no other"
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
  - **Closed by NODE-9 (CSR-WO-3004 R3; FEEDBACK F15 and F21, which share a cause):** a file of the edition that the supply
    boundary never checked loaded after the lockdown and reached `process`: by its kind (R1's pass, narrowed by NODE-7
    in R2), then on an install whose edition lies outside the dependency tree (R2's pass). Since R3 the node loads, of
    an edition, exactly the files the boundary's walk reads, with the bytes hashed at start, on every install shape, so
    every "only through `process`" in these rules and in `containment/RULES.md` holds for whatever the
    node runs of an edition.
  - Not covered here: `WebAssembly` compiles a module from bytes (measured by CSR-WO-3004's adversarial pass). That is
    not JavaScript from a string. Since R12-2 the lockdown deletes the global (NODE-3).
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
    own binding of the global object, the language's and Node's alike (`performance`, `crypto`, the web
    streams, `fetch` and its classes among them), except the global object itself and `console`; the
    intrinsics no global name holds (the iterator, generator and async function prototypes, `%TypedArray%`,
    `%ThrowTypeError%`); the Node prototypes the core relies on (`EventEmitter`, the diagnostics `Channel`,
    `ChildProcess` and its native handle's, `Timeout` and `Immediate`, `AsyncLocalStorage` and `AsyncResource`, the
    streams, `net.Socket` and `net.Server`, the HTTP server's, `FileHandle`, `Dir`, `Worker`); and the module objects
    of the two built-ins an edition may import, `node:path` (with `posix` and `win32`) and `node:url`, which are the
    core's too (Node's own `join` and `relative` call members of the path object, measured);
  - **freezes what a global's getters hand out** when it is shared: an object a getter answers again on a second read
    (`crypto.subtle`, whose methods the token library calls at each verification), measured over
    every getter on every global value's prototype chain;
  - **replaces `console`** with a frozen object holding the console's methods, each calling the console's own. Node's
    console keeps its streams behind setters its methods read at each call, and its getters hand out `process`'s own
    streams; the core writes its audit seam through it;
  - **fixes every global binding**: non-writable and non-configurable.
  - **deletes the constructor's legacy match statics** (CSR-WO-3004 R11, FEEDBACK F86): every own accessor of the `RegExp`
    constructor but the species getter, before the freeze. Each was process-wide state that every match writes and any
    code reads back (the last match and its parts, reached through a literal's `constructor` with no name at all); on
    Node 24.21 there are 19, and no file of the core or of its tree reads one (measured).
  - **deletes `process` and the process-wide globals** (CSR-WO-3004 R12-2, FEEDBACK F96), before the freeze:
    `PROCESS_GLOBALS` in `node/lockdown.ts`. With `process` on the global object, any reference a static rule missed
    was the whole process: it hands out every built-in module with no import for the load hook to judge. The core takes
    `process` by importing `node:process`, a lint rule over the core's source and the tests holds that, and an edition
    importing it is refused by the load hook unless it declared it, which the static rules refuse (NODE-10). Each other
    name is state shared across the process, or a way to make it, that no edition uses: `SharedArrayBuffer` and
    `Atomics` (memory shared between threads; the core's sleep captures `Atomics` when its module loads), `WebAssembly`
    (code compiled from bytes), `BroadcastChannel` (messages between threads), `navigator` (the host's identity and its
    process-wide locks), `WeakRef` and `FinalizationRegistry` (they read the collector's timing). Node's own fetch reads
    `FinalizationRegistry` when it opens a connection to a new origin, so no fetch works in a locked-down process
    (measured on Node 24.21); the core uses Node's modules. No package of the core's tree reads one at run time
    (measured over each file it ships): `z-schema` and `punycode` name `process` in prose only, `safe-regex2` in its
    command-line tool and its example, which the core never loads, and TypeScript only where the static rules reach
    it, which run before the lockdown (and, given the file's own directory for the current one, run locked down too).
    Kept, each read and named: `structuredClone`,
    `MessageChannel` and `MessagePort` (they reach no other thread; since CSR-WO-3004a each is known to detach a buffer
    it transfers, NODE-13's limit), `Intl`, and the global object's own two names, `globalThis` and `global`.
  - **freezes the stat prototypes and the core's handed errors** (CSR-WO-3004a R13-2): `fs.Stats`'s prototype and the
    base it shares with `BigIntStats`'s, `BigIntStats`'s, and `fs.Dirent`'s, through which every check of a file's type
    in the process reads (the cage's, the release re-check's, the audit store's); and the core's error classes a
    handler is handed, with their prototypes (containment/RULES.md SYS-21), which the core already froze when their
    modules loaded. The cage hands a handler none of the four prototypes (SYS-21); this is the second layer.
  - **freezes the stream handles' prototypes** (CSR-WO-3004a round 2, FEEDBACK F114): the TCP handle's prototype and its
    bases (the stream wrap, the handle wrap, the async wrap), which every connection, pipe and terminal of the process
    shares; the pipe handle's own; and a terminal's own where standard output or error is one. A live handle that reached edition
    code could otherwise replace the reads and writes of every other connection, the node's own clients' and the audit
    stream's included. The TCP chain is reached by a connection asked for and destroyed in the same turn: Node dials on
    the next tick, so nothing is dialled (measured with a counting loopback listener, with and without the permission
    model; `process.binding` is refused under it). The pipe handle comes from a connection to a path that is no string:
    Node makes the handle, then refuses the path before any socket is made (measured: no socket, connect or bind call,
    with and without the permission model). The cage hands a handler no handle (containment/RULES.md SYS-22); this is
    the second layer. **Limit, stated:** where neither standard stream is a terminal, a terminal's own prototype (its
    window-size and raw-mode methods) is not reached, since no terminal handle can be made without one; the bases it
    shares are.
  - **freezes the prototypes the permitted globals' instances lead to** (round 2, FEEDBACK F115): `permittedInstances`
    builds one or more instances of each class `GLOBAL_CLASSES` names, and objects their methods answer (a blob's
    stream, a segmenter's segments and their iterator, a byte stream's reader and request, the web iterators, keys of
    three algorithms), and `instancePrototypes` walks from each: its prototype chain, its own data values, and what each
    getter on the chain answers it, to a depth of four. Every prototype met is frozen, with its override accessors first.
    A name `GLOBAL_CLASSES` gains must be in `permittedInstances` or in `NO_INSTANCE`, with why (a committed test holds
    the two tables to cover it exactly). A sweep of the test's own, over two separate builds, finds no prototype both
    builds share unfrozen after the lockdown; the same sweep finds 121 in a process not locked down. It adds about
    27 ms to a cold start (measured: 18 ms building the instances, 9 ms walking them, 131 prototypes reached). **Limits,
    stated:**
    what a method answers is swept only where the recipes call it; a prototype a fresh result makes for itself (a
    `URLPattern` match's groups) is that result's alone and is not counted; the walk stops at depth four.
  - **closes the global object's symbol-keyed bindings** (R12-2): each configurable one but the tag is deleted, and each
    other holds an empty frozen object from then on. Node's HTTP client keeps its dispatcher there, under two
    non-configurable keys, once it has loaded; the dispatcher opens a connection with no global name (F67).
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
    bindings holds no value that can be rewritten and no setter; the `RegExp` constructor the core captured holds no
    accessor but the species getter (R11); no name of `PROCESS_GLOBALS` is reachable from the global object, by `in`;
    no symbol-keyed binding but the tag holds anything but that empty object (R12-2); the stat and directory-entry
    prototypes and the core's handed errors are frozen, and no name of `DETACHING_METHODS` is reachable from
    `ArrayBuffer.prototype` (CSR-WO-3004a, NODE-13); the stream handles' prototypes were reached, at least the TCP
    chain's four, and each is frozen (round 2). Start is refused otherwise
    (`LockdownError`). The
    check does not trust the walk: it reads the objects themselves. The additions beyond the work order's three groups
    (the module objects, what getters hand out, the console) are proven by the edition-shaped tests, not sampled.
  - **Limits.** `EventEmitter.prototype`'s capture-rejections default stays writable: it is a non-configurable,
    writable data property that Node's `EventEmitter.init` assigns on every new emitter, so neither an accessor nor a
    freeze can hold it without failing every emitter (measured). Its object is sealed with every other member made
    read-only. An edition that reached it could change only whether a new emitter routes an async listener's rejection
    to its `error` event, and it reaches no emitter's prototype without `process`, which the lockdown deletes. Code the operator loads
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
    prototypes and an async_hooks init hook are out of the edition's reach, at import or in a call". Since R12 those
    are proven in the node's sequence with no static rule before it; the entry's own lockdown before the import is
    proven by (`test/node/edition-files.test.ts`) "an edition the static rules admit, which refuses to load unless the
    process is already locked down, starts through the entry".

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
  - **Statically** (`node/edition-check.ts`, rule (h)): every file the boundary reads, every relative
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
    loaded before the lockdown (the launcher's trust, NODE-3's limits) is served as it was. Since CSR-WO-3004 R9, pin
    loads an edition the node's way, through the core's locked-down child (NODE-12), so no tool of this repository
    imports an edition without the lockdown. An edition reaches `node:module` (and so a hook of
    its own) only through `process`, which this rule and NODE-2 close. The static layer reads each `package.json` with
    the strict reader, so a key given twice (a shape Node and a lenient reader read apart, FEEDBACK F22) is a finding,
    not a guess; the hook judges Node's own answer either way.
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
    24.21), each kept, and why. Since R12-2 the lockdown deletes `BroadcastChannel`, `navigator`, `WebAssembly`,
    `Atomics`, `SharedArrayBuffer`, `WeakRef` and `FinalizationRegistry` (NODE-3). A process-wide registry the core
    never writes to, so it carries only what edition code put there: the object-URL registry behind
    `URL.createObjectURL`. Frozen and holding no other call's state: `crypto` and `crypto.subtle` (NODE-3). What an
    edition gives them and nothing else: `MessageChannel`, `structuredClone`, `queueMicrotask`, the encoders, streams
    and the fetch data classes. The timers are NODE-5's, `Buffer` NODE-4's.
    The names the boundary refuses (`process`, `global`, `globalThis` and the rest of its forbidden globals) stay its
    rule, as before; the network globals among them are NODE-11's too. Shared module state between calls is SYS-15's
    choice.
  - Red-proofs (`test/node/edition-routes.test.ts`): "NODE-8 (R2-2): the global clock holds the clock alone, and an
    the process-wide timeline is out of an edition's reach";
    (`test/node/lockdown.test.ts`) the check's, above.

- **NODE-9** **An edition loads exactly what the supply boundary's walk read, with the bytes hashed at start**
  (CSR-WO-3004 R3; FEEDBACK F15, F21, F24). F15 and F21 share a cause: a file of the edition loaded that the boundary
  never checked, first by its kind, then by its install shape. R3 closes the class by construction, not by another rule
  for another kind or shape.
  - **The list.** One walk (`node/edition-files.ts`, `editionWalk`): every file of the edition but its top-level
    `test/` and `node_modules/`, of the kinds the boundary reads, and no link
    followed. The supply boundary reads that walk's files (it imports it, the one copy). At start, before the lockdown,
    the entry finds the edition's package where Node's resolver finds it (the first `node_modules/<name>` above the
    core), takes its root by the kernel's real path, walks it, and hashes each file (`editionFilesFor`). The one import
    resolves the edition's name from the same place the walk looked from (`from`; R11, FEEDBACK F85): in the node, the
    core's own file, beside which npm installs the edition; in the loader's child, a file of the edition's own root
    (NODE-12). The lockdown's resolve hook gives that one resolution its parent, and no other. The list is the
    core's, computed from the tree it is about to import, never taken from anything the edition ships, and frozen. Cost,
    measured: the teaching edition's 16 files, 0.3 to 1.1 ms.
  - **The hook.** The lockdown's load hook (NODE-7's) holds every admitted list, after NODE-7 has judged the kind:
    - a module whose real path lies under an admitted edition's root is on its list, with no search or hash, loads as
      an ES module in JavaScript, and the bytes Node hands its evaluator have the listed SHA-256 (a file changed or
      added after the walk is refused, not read again);
    - an import from one of an edition's files lands on its own list or on a `node:` built-in the edition declared
      (NODE-10), nothing else (a file beside the package, another package, the core);
    - a module under a root that does not resolve to a real path is refused;
    - a `file:` URL named outright is judged before any resolver reads it: a verified release's hooks run inside the
      resolver, and where the kernel's real path is spelled otherwise than Node spells the release's root (a short name
      on Windows, measured on CI's runner), their refusal would come first and hide this rule's.
    Whatever the file's kind, extension or package field, and on every install shape: the dependency tree's own copy, a
    folder or linked install, the core's source tree, a signed release. The core's own modules, its dependencies and
    Node's built-ins keep their own rules: NODE-7's kinds, and on a verified release RI-32 and RI-33.
  - **The one import** (`importEdition`). It admits the list, then tries the hook: the edition's own `package.json`,
    which no walk reads, must be refused by this rule's error, or the start is refused. It resolves the edition by name,
    as Node does, refuses unless the entry is on the list (a `main` that leads out of the package is refused here; Node
    itself refuses an `exports` target that does), and imports it. On a verified release, every file of the list must
    first be in the signed listing with the same bytes, and so must the `package.json` read with it (NODE-10), or the
    start is refused as `release-refused`, reason `edition-unlisted`: the release check and the walk read the tree at
    two moments.
  - **Edition files are JavaScript** (FEEDBACK F24). Node runs a TypeScript module through its type stripper, a
    second reader the boundary does not model; an edition's files load as JavaScript ES modules only, so its code has
    one reader. The boundary still reads an edition's TypeScript sources; the node runs what the edition ships built.
    The core's own source tree keeps the TypeScript kind (NODE-7).
  - **No other route.** Measured: a module-loading flag (`--import`, `--require`, a loader, from `NODE_OPTIONS` or the
    command line) is refused at start (CSR-WO-1007c). A data file reaches no `require`: an ES module has none, and every
    other kind is NODE-7's refusal. A package `imports` map lands on a file, judged above, or on a built-in, which the
    hook admits like any `node:` import (the boundary refuses the `#` specifier statically). Links preserved
    (`--preserve-symlinks`, from the command line or `NODE_OPTIONS`, or `NODE_PRESERVE_SYMLINKS`) are refused at start
    (R3's adversarial pass): Node would name an edition's module by the path through its install link and follow that
    link afresh at each import, so a link retargeted after the walk would lead past the list. By reading: a worker or
    a loader of the edition's own needs `process` or a built-in the boundary refuses (`node:worker_threads`,
    `node:module`) in a file on the list, and the list is what loads: the boundary's static rules hold for every file
    the node runs of an edition. Which built-ins those files may import is NODE-10's, held by the hook too.
  - **What the import yields** (CSR-WO-3004 R9-3, FEEDBACK RT8-2) must be a module namespace
    (`util.types.isModuleNamespaceObject`), or the import is refused. An entry that exports `then` makes its namespace
    a thenable, which the import's own promise resolves through, so the importer would take whatever that `then`
    chose. The boundary refuses a `then` export in any form, in every file (rule (c)). The runtime check alone does not
    hold every case: a `then` that resolves with another module's namespace passes it, since that is one. The node
    then serves that module's exports, which the export check, importing the same way, also sees and judges.
  - **Limits.** A caller of
    `startNode` that imported the edition itself holds it to nothing here (NODE-3's limits): the rule holds on the
    entry. A module already in Node's cache is not loaded again. The list is keyed by the kernel's real path. The adversarial
    pass measured on Linux; CI's suite runs the tests on Windows too, where a path can be spelled two ways (a short
    name), and they pass there; no other case-insensitive file system was tried.
  - Red-proofs (`test/node/edition-files.test.ts`): "<shape>: the edition starts; an entry, an import or a file outside
    the edition that the walk did not read is refused at start, before it runs", for the dependency tree, a folder, a
    linked install and the source tree; "an empty list, another edition's list, and the right paths with other
    digests: each refuses the files of the edition itself; its own list loads it"; "a signed listing that does not hold a walked
    file with the same bytes refuses the import by the release's own refusal; one that does, admits it"; "the same path
    with new bytes, and a new path the entry imports, are refused at load, and neither runs"; "the setting that keeps
    an install link's path, under which a later import follows a retargeted link, is refused at start, by every
    spelling";
    (`test/node/release-start.test.ts`) "NODE-9 (CSR-WO-3004 R3): with the release check on, a listed and signed file
    the edition's walk does not read is refused at load, after the check, before it runs".

- **NODE-10** **An edition imports only the built-ins it declares** (CSR-WO-3004 R4; FEEDBACK F31, ruled in). Belt and
  suspenders: the supply boundary holds an edition's built-ins, and so, independently, does the load hook.
  - **The declaration.** An edition's `package.json` declares, in its `clearseal` block, the built-ins its files import:
    `"builtins": [...]`, present even when empty, of distinct `node:` names, each one the boundary allows an edition
    (`ALLOWED_BUILTINS`: `node:path`, `node:url`). One reading (`declaredBuiltins` in `node/edition-files.ts`) serves the
    boundary and the node. The teaching edition declares none.
  - **The boundary** (rule (i)) refuses an edition whose declaration fails that reading, and a file that imports a
    built-in the declaration does not name, as `builtin-undeclared`, beside its refusal of every built-in outside
    `ALLOWED_BUILTINS`.
  - **At start** the node reads the declaration from the bytes of the edition's `package.json` it hashes with the walk
    (`editionFilesFor`), refuses to start when the reading fails, and freezes the set together with the list; the tree
    is not read for it again. On a verified release that `package.json` must be in the signed listing with the same bytes
    (NODE-9's agreement).
  - **The hook** refuses, at resolution, any built-in an edition's file imports that its edition did not declare,
    whichever spelling the file used (Node resolves `path` and `node:path` alike to `node:path`), statically or by a
    dynamic import. For imports the two layers are independent: a gap in either is not a gap in both. **The limit**
    (R4's adversarial pass, FEEDBACK F33): the hook holds imports, not a function of `process` that hands out any
    built-in without an import; `process` is refused by the boundary alone (rule (c)), so for that one route there is
    one layer, as before R4.
  - **Not an edition's.** The core's own modules and its dependencies import what they import: they are the core's,
    held by NODE-7's kinds and, on a verified release, by RI-32 and RI-33. A test that needs code with a built-in an
    edition may not import (a writer that rewrites a file after the release check) puts it in a core module of the test
    tree, never in an edition; the edition fixtures declare theirs like any edition.
  - Red-proofs (`test/node/edition-files.test.ts`): "red-proof: through the entry, a file that imports a built-in its
    package.json does not declare is refused at load, by either spelling; declared, it starts"; "a declaration outside
    the built-ins an edition may import, or none at all, is refused at start, before the edition runs"; "the declared
    set is the one read at start: a package.json rewritten after the walk declares nothing more";
    (`test/boundary/supply-boundary.test.ts`) the declaration and the undeclared import, statically.

- **NODE-11** **No network global in an edition's reach** (CSR-WO-3004 R8-2). The supply boundary refuses the globals that
  open a network connection by name (rule (c)), and an edition that named one where the boundary read no reference (a
  class's heritage clause) held it: the class it declared inherits from that global, and hands it back as its
  prototype, so a tool whose class and domain allow it no reach at all reached the network with no cage seeing it. R8 fixes the class in two layers, each enough alone.
  - **The boundary** reads every identifier as a reference but in the positions it lists as names (a declaration's own
    name, a member's name, a label, an import's or export's name, or a type position no JavaScript file holds), so a
    position it never met is refused, not passed (`isReference` in `node/edition-check.ts`).
  - **The lockdown** deletes the network globals before it fixes the global bindings, so no edition code holds one by
    its name: `NETWORK_GLOBALS` in `node/lockdown.ts`, measured over every global name of an ES module on Node 24.21
    (`fetch` and `WebSocket`, and `EventSource`, which `--experimental-eventsource` defines; `XMLHttpRequest`, which no
    release of Node defines, so one that does is held too). The fetch data classes (`Request`, `Response`, `Headers`,
    `FormData`) open nothing, and stay. The boundary's forbidden globals take the same list. The check: none of them is
    reachable from the global object, by `in`, so one put on a prototype of the global object first is found too. Since
    R12-2 the global object holds neither `process` (NODE-3) nor the dispatcher `fetch` used, under a symbol key, which
    opened a connection with no global name (F67): the lockdown closes every symbol-keyed binding, and its check refuses
    a process where one still holds anything.
  - **New global names, stated** (CSR-WO-3004a; F101's open question). The global object is not frozen: after the
    lockdown edition code can add a global name, measured on Node 24.21, but replace, delete or redefine none it found: every binding is
    fixed, and every prototype on the global object's chain is frozen. A new name holds only what the edition put there,
    shared between its own calls as its module scope already is (SYS-15). It matters only to code that reads a global
    name nothing defined, at call time: the core captures what it reads when its modules load, and Node itself added no
    global name after the lockdown in the measured start, call and network paths. Freezing the global object, or
    refusing new names, is not built: a later Node that defines a global lazily would fail in a locked-down process.
  - **What uses them.** The core reaches the network through Node's modules (`node:https`, `node:http`, `node:net`), never
    these globals. The reach harness wraps them in its own process, which the lockdown does not run in; where a global
    is gone it wraps nothing. A test that locks its own process down and then calls the node over HTTP uses a fetch over
    `node:http` (`test/fixtures/fetch-own.ts`), since Node's own fetch reads a global the lockdown deletes.
  - Red-proofs (`test/boundary/references.test.ts`): "each value position reads or writes its identifier when it runs,
    and each listed name position never does"; "red-proof: every forbidden global, and process, in every value
    position, is named by the boundary in that file"; "no forbidden global, nor process, is named in a position the
    boundary lists as no reference"; (`test/node/network-globals.test.ts`) "the boundary names each network global in
    the heritage clause, and the bundle's check refuses the bundle without running any of its code"; "the lockdown:
    installed from its bundle, signed, and started by the core's entry with the release check on, the edition holds no
    network global, so it does not load, and reaches nothing"; (`test/node/lockdown.test.ts`) "NODE-11 (R8-2): after the
    lockdown no network global is defined, by any name the lockdown removes; the check refuses a process where one was
    fixed first, or sits on a prototype of the global object"; "NODE-11 (R12-2): after the lockdown every symbol-keyed
    binding of the global object but the tag holds nothing that opens a connection; the check refuses one fixed first".

- **NODE-12** **One function imports edition code** (CSR-WO-3004 R9; FEEDBACK F71, the R8 and R9 Criticals). Each was a
  second path that ran edition code outside the node's lockdown: the export check's own import (R8), then pin's
  (R9: an edition that defines an accessor on `Object.prototype` and reads it through a name it never binds reached the
  global object, and so `process`, in the operator's process).
  - **The one door** is `importEdition` (`node/edition-files.ts`). It refuses to run in a process `verifyLockdown()`
    does not pass, holds the edition to its walked list (NODE-9), and requires a module namespace back.
  - **The node** calls it in its own locked-down process (`node/cli.ts`). Its handlers run there, so it keeps the
    edition's values.
  - **Every other purpose** goes through the core's child loader, `loadEdition` (`node/edition-loader.ts`): the export
    check (`exports`) and pin (`pin`). It checks, then loads (CSR-WO-3004 R10, FEEDBACK F79):
    - it walks the edition's tree, and refuses an entry that is a link, as it refuses one that is no file or directory
      (F68), before anything is copied;
    - it judges the edition's name, before anything is copied (`nameRefusal` in `node/edition-name.ts`, the one name
      rule, which the static rule (g), the bundle tool and the release check's edition walk read too; R11, FEEDBACK
      F85; R12-3, F92): a name npm would not install (F69), the core's own or a package of
      its tree (every name it declares in any dependency map, optional ones included), a built-in module's, one with a
      `node_modules` segment, or one with a segment ending in a dot or holding `~` (which a file system may read as
      another name) is refused: each could put the edition where the core resolves, wherever npm installs an edition
      beside the core;
    - in a scratch directory outside any checkout, it installs a copy of the core and its tree in one root, and copies
      the edition into another, beside it (R11). No lookup Node makes from the core's files passes through the
      edition's root, so where the edition's files sit decides nothing the core resolves, whatever its name; the child
      resolves the edition from its own root (NODE-9). The name rule is this placement's first layer, the separate
      roots its second, and the release check's refusal of such a slot (RI-3) the node's own;
    - it runs the supply boundary's static rules on that copy (`checkTree` in `node/edition-check.ts`, which is core
      code), recording each file it reads by its digest; while any finding stands it returns the findings and starts
      nothing;
    - it hands the child those digests, and the child's walk must hold exactly those files with exactly those bytes
      (`heldToChecked` in `node/edition-files.ts`) before the lockdown and the import.
    The child (`node/edition-child.ts`) locks itself down, then calls `editionFilesFor` and `importEdition`, and does
    its purpose's work there. Only plain data crosses back, on the one report line that carries the nonce the child
    read from stdin. The child runs:
    - from that scratch install;
    - in an empty working directory of its own;
    - with exactly the variables its caller hands it (pin: those under the edition's prefix; the export check: none);
    - with no write grant, and read grants of the two roots alone (FEEDBACK RT8-3);
    - under a time limit, killed when it is reached.
    A report that says the child ran otherwise is refused.
  - **Two layers.** The static rules are the first: an edition that names `process`, a global off the permitted list
    below, or a write to the built-ins, never runs in the child. The child's own hold is the second, for what the rules
    cannot see: the lockdown (NODE-3), the load hook (NODE-9, NODE-10), Node's permission model (file system, child
    processes, workers, addons and WASI), the report's nonce, and the time limit. The permission model does not limit
    the network; locked down, edition code holds no network global (NODE-11). Each layer holds alone (R12-2, FEEDBACK
    F94): with the static rules taken away, an edition that names `process` reaches nothing, in the node or in the
    child, because the lockdown deleted it (NODE-3).
  - **The child's network.** The permission model does not cover it, and a network namespace of the child's own needs
    privilege the build host does not grant (user namespaces are restricted there, measured). The limit stands as
    stated: what limits the child's network is that, locked down, edition code holds no route to it (NODE-3, NODE-11),
    which the tests above prove with the static rules taken away.
  - **The entry checks the edition by the static rules** (R12-3, FEEDBACK F95). Once the release check has passed, and
    ahead of the lockdown, `node/cli.ts` runs `checkTree` over the edition as installed; a finding refuses the start, and no setting
    skips it. The files it then imports are held to the digests the rules recorded (`heldToChecked`), as in the child.
    The rules' module, and the parser with it, are imported only after the release check, so they are among the
    modules the check covers (RI-18). The edition's place is still the release check's (RI-3, RI-46); the node's start
    does not move the edition to roots of its own.
    **Their time is not bounded, stated** (CSR-WO-3004a). The rules read an edition the operator installed and the
    release check verified, before the node listens, so nothing a client sends reaches them; their time grows with the
    edition's size (measured on Node 24.21: about 0.1 s for the teaching edition's 17 files, about 1.5 s for one file of
    7 MB). A nesting deeper than the parser's stack throws, and the start is refused, as for a finding; in the loader's
    child the same throw is a refusal (`the static rules did not complete`). No time limit is added: a start that took
    too long would be the operator's own edition, refused nowhere else either.
  - **The permitted globals** (rule (c) of the static rules): an edition may name, as a global, only the names in
    `PERMITTED_GLOBALS` in `node/edition-check.ts`, the globals the first-party editions use (R10, FEEDBACK F76); every
    other is a finding. Adding one is a change to that list and nowhere else, and its request shows:
    - why the edition needs it, and cannot do without it;
    - that it grants nothing the rules forbid or the lockdown takes away: it loads no code, reaches neither the process nor the global
      object, hides nothing the edition does, and reaches no other thread or process-wide state;
    - a test in `test/boundary/free-names.test.ts` that names it (the list's test fails until it does), beside that
      suite's check, in a locked-down child, that each permitted name is an own property of the global object.
  - **The write rule's limit.** Rule (c) refuses a write to a global, a member of one, a prototype or a built-in module's
    object, following each form to its target: a defining function called directly, by `call` or `apply`, through a
    comma or with spread arguments, or under an alias it can read; a prototype reached through an instance. It reads no
    binding's value, so a built-in held in a binding, an array or a parameter is not followed: the lockdown is that
    form's layer, and `test/boundary/free-names.test.ts` shows it refusing each such form, locked down (NODE-3).
    Stated whole (R11, FEEDBACK F87): the write check reads writes it can name directly, in the forms above; every other
    form (a computed member name, an operator or a call that hands the built-in back, a receiver set by `call`, `apply`
    or `super`) is the lockdown's, and the same test shows the lockdown refusing each form found so far.
  - **Held by** `test/node/one-door.test.ts`, built from FEEDBACK §17.0's list. It reads every source file of the
    repository with the TypeScript parser, and lists by file, count and row each load of a computed or edition
    specifier. The load of an edition's entry must be `importEdition`'s. The test also lists the static imports of the
    teaching edition's source, and every file whose text a child runs. A new site fails it until it is named.
  - Red-proofs (`test/pinning/cli.test.ts`):
    - "red-proof: an edition that reaches the global object through a prototype getter, wherever no lockdown ran, is
      refused by pin's static rules, and none of its code runs", and "and the lockdown alone holds the same edition";
    - "red-proof R10 (F79): pin refuses an edition the static rules refuse before any child runs, and a link in its tree
      before anything is copied";
    - "pin's child holds only the edition's own variables, runs in a directory of its own outside any checkout, and
      cannot write: its report says so, and pin goes on only then".
  - Red-proofs (`test/boundary/supply-boundary.test.ts`): "red-proof R10: the export check alone checks first: …" (one
    for each edition the static rules refuse), and "red-proof A5: a symbolic link in an edition's tree".
  - Red-proofs (`test/node/edition-files.test.ts`): "CSR-WO-3004 R9 (NODE-12): without the lockdown, the one import
    refuses to run, and the edition never runs"; "red-proof: a walk is held to the digests the static rules recorded:
    …".
  - Red-proofs (`test/boundary/free-names.test.ts`): "red-proof R10-5 (F76): the list is the globals the first-party
    editions use; …"; "each form writes the built-ins where no lockdown ran, and the rule refuses each"; "the stated
    limit: a built-in held in a binding is not followed; …".
  - Red-proofs (`test/node/then-export.test.ts`): the static refusal, the one import alone, the node alone, and the
    limit.
  - Red-proofs (`test/node/lockdown-alone.test.ts`, R12-2): "the outside review's shape reaches no process in the
    node's sequence or the loader's child, though it reaches the network with no lockdown"; "no other road the global
    object offers reaches the process or the network once locked down, and no deleted global is left"; "the built-in
    itself is held by the load hook: …". (`test/boundary/parse-goal.test.ts`, R12-1): the rules parse each file as a
    module, as V8 runs it, and the differential over the parse-goal class.
  - Red-proofs (`test/boundary/placement.test.ts`, R11): "red-proof the name rule over the class: …"; "red-proof the
    separate roots, the name rule taken away: …"; "red-proof the separate roots, measured: …"; "the edition's own paths:
    …". (`test/node/regexp-statics.test.ts`, NODE-3): "… after it, none is, …", "red-proof: the lockdown's check
    refuses a process where a static remains, …", "red-proof F86: …". (`test/boundary/free-names.test.ts`): "R11
    (F87): each form the write rule does not follow writes where no lockdown ran, and the lockdown refuses each
    (NODE-3)".
- **NODE-13** **No method that frees a buffer's memory at once** (CSR-WO-3004a R13-1). The lockdown deletes
  `ArrayBuffer.prototype.transfer` and `transferToFixedLength` (`DETACHING_METHODS` in `node/lockdown.ts`) before the
  freeze, and `verifyLockdown` refuses a process where either is still reachable from the prototype, by `in`. Each
  detaches a buffer and releases its memory at once, so memory edition code held could be freed under work Node had
  already been given its address for; measured on Node 24.21, with a write queued behind a full thread pool, the file
  then held another buffer's bytes. No file of the core or of its tree calls either; Node's own streams use their
  captures. The cage never gives native work memory a handler holds (containment/RULES.md SYS-20): this is the second
  layer, and the cage's copy holds without it.
  - **Limits, stated (measured on Node 24.21, each collection forced):** four more routes detach a buffer and free its
    memory once the new owner is collected: a `structuredClone` with a transfer list, a `MessagePort`'s `postMessage`
    with one, a byte stream's `enqueue` and a BYOB reader's `read`, each followed by dropping the receiver or cancelling
    the stream. Node's web streams transfer through captures the lockdown cannot delete. The copy (SYS-20) closes them
    for the cage's own steps only. **What else frees memory under native work, closed on the other side (FEEDBACK F106):**
    edition code with the static rules taken away could queue its own memory on asynchronous work of Node's own that
    copies nothing, then free it through one of these routes, so Node read memory other objects owned by then
    (measured). The lockdown deletes every global that hands bytes to such work uncopied, `UNCOPIED_BYTE_GLOBALS`: the
    compression streams, whose chunks zlib reads where they lie, on the thread pool. `verifyLockdown` refuses a process
    where either is reachable from the global object, by `in`. No file of the core or of its tree uses either.
  - **Fail-closed on every global (F106, the gate's ruling):** `GLOBAL_CLASSES` (`node/lockdown.ts`) classes each
    name the global object holds after the lockdown: `copies` (it takes a byte view and copies it, or reads it whole,
    at the call), `view-only` (it holds a view only in JavaScript and reads it later through the live view, the web
    streams) or `none` (it hands no byte view to asynchronous native work), with a fingerprint of its members: its
    own keys and those of its `prototype` (a constructor) or of its prototype (any other object). `verifyLockdown`,
    last of its checks, refuses a process holding a name the table does not class or a classed name whose members
    differ, so a Node that adds a global, or a member to one, stops the start until the name is measured and classed.
    The inventory (`test/node/native-bytes.test.ts`) reads the table and measures every name classed as taking bytes,
    in a locked-down process with no static rule, under a busy thread pool. A name so classed that no probe answers
    for fails it. Each `copies` name reads its bytes as called at every delay; no `view-only` name answers the original
    bytes once the view is gone. Each runs from a file: a script given with `-e` sees every built-in module as a global,
    which the check refuses as unclassed.
  - **What this takes away from edition authors, stated:** no compression or decompression at all, since
    `CompressionStream` and `DecompressionStream` are gone and `node:zlib` was never importable;
    `ArrayBuffer.prototype.transfer` and `transferToFixedLength` are gone too (`slice`, or `structuredClone` with no
    transfer list, copies instead). A platform global a later Node adds is unavailable until it is measured and
    classed, and so is a later Node whose classed globals gained a member: the start is refused, not the global hidden.
  - **Limits of the classification, stated:** the fingerprint reads two levels of names, a global's own and its
    prototype's. A built-in reachable only deeper (an object a method returns, its prototype's prototype) can change
    without changing it, and no start compares Node's version, so a Node other than the pinned one (24.21.0) is held
    to the table only at those two levels. WebCrypto is measured on one algorithm for each method that takes bytes (HMAC,
    AES-GCM, AES-CTR, PBKDF2, HKDF, ML-KEM, RSA-OAEP), and on its byte parameters: a PBKDF2 salt, HKDF's info, AES-GCM's
    IV and additional data, AES-CTR's counter, RSA-OAEP's label and the signature `verify` is given, each copied at the
    call (measured). Its other algorithms are not measured: that Node copies their inputs as it does these is assumed.
    The `view-only` class rests on the web streams being JavaScript in Node 24.21 (assumed, not measured): the
    measurement cannot tell a JavaScript reader that refuses a detached view from a native one that does, as the decompressing stream
    did. A probe whose plain call answers nothing fails the inventory, so a probe that only refuses measures no
    class. A resizable buffer's `resize` stays: shrinking one keeps its address reserved, so a cage step under it
    fails (`EFAULT`) and reads or writes nothing else (measured); the static rules pass an edition that makes one,
    through a buffer's `constructor`. Several permitted globals start asynchronous work (the blob store's reads,
    WebCrypto's jobs, the fetch bodies); each copies its input at the call (measured).
  - Red-proofs (`test/node/lockdown.test.ts`): "NODE-13 (CSR-WO-3004a R13-1): after the lockdown neither ArrayBuffer
    method that frees memory at once is defined; the check refuses a process where one was fixed first", "NODE-3
    (CSR-WO-3004a R13-2): after the lockdown no write reaches the stat prototypes or the core's errors, a directory
    still stats as one, the lockdown freezes the error classes with their own freeze taken away, and the check refuses
    a process whose stat base or an error class was left unfrozen", "NODE-13 (CSR-WO-3004a F106): after the lockdown
    neither compression stream is a global; the check refuses a process where one was fixed first, or sits on a
    prototype of the global object", "NODE-13 (CSR-WO-3004a F106, fail-closed): the check refuses a process holding a
    global the lockdown does not class, a classed one whose members are not those classed, a name on the global
    object's prototypes, or a self name that is not the global object, and a process as Node makes it passes". (`test/node/native-bytes.test.ts`, F106): "the inventory: every global name after
    the lockdown is classed, the compression streams are gone, and every global that takes bytes copies them or reads
    only the live view", and its control, "… where no lockdown ran, the same measurement finds the compression stream
    holding the memory under native work, …".
