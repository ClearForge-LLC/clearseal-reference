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
    with the core's writes. The reach harness (`containment/harness.ts`) shims Node's own routes out, so it runs in a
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
