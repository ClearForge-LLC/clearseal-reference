// The node's lockdown (CSR-WO-3004 items 1 and 2, and its R1; node/RULES.md NODE-2 to NODE-6). An edition runs in the node's
// process. The supply boundary keeps `process`, `Function`, `eval`, `globalThis`, `Proxy`, `Reflect`, dynamic `import()`
// and every built-in module but `node:path` and `node:url` out of its source, which leaves two routes, and every member
// of the in-process class goes through one of them:
//
//   1. code from strings: a function constructor is reachable by an ordinary member name (`.constructor` of any
//      function), and from it `process` and every built-in module;
//   2. shared built-ins: the objects the core and Node share with edition code (prototype methods, global functions,
//      inherited properties Node's own constructors assign through) can be replaced or added to.
//
// This module closes both before the first edition import. Route 1 is V8's own refusal: the node runs with
// `--disallow-code-generation-from-strings`, which can only be given on the command line or in NODE_OPTIONS (a flag set
// at run time with v8.setFlagsFromString does not reach the running context: measured on Node 24.21.0), so the core
// tries it here and refuses to start when a string still becomes code. Route 2 is a deep freeze, from the core's own
// captured Object.freeze, of the JavaScript intrinsics and of the Node prototypes the core relies on, and the global
// object's own bindings made non-writable and non-configurable.
//
// The override mistake. Freezing an object makes an assignment to an inherited name throw in strict code (and fail
// silently in sloppy code), so `this._events = …` inside Node's EventEmitter, or `o.toString = …` anywhere, would
// break. Before freezing a prototype, each of its own configurable data properties becomes an accessor whose getter
// answers the same value and whose setter, for any receiver but the prototype itself, defines the name on the receiver
// (Node's own `--frozen-intrinsics` does the same for the intrinsics, internal/freeze_intrinsics.js). The accessor is
// frozen with the prototype, so nothing can replace it. Node's `--frozen-intrinsics` is not used: it is experimental,
// covers the JavaScript intrinsics only (EventEmitter, Timeout and the global bindings stay writable under it, as
// measured), and is a command-line flag the core cannot verify more cheaply than its own walk.
//
// Three more routes go through shared state that is not a prototype (CSR-WO-3004 R1): memory a built-in reuses between
// calls (NODE-4), timers an edition did not create (NODE-5), and a built-in module's export Node hands to edition code,
// with its process-wide options (NODE-6). Each is closed here, before the freeze, and checked by verifyLockdown.
//
// What this is not: code the operator loads with the node (a dependency's own module scope, an agent loaded with a
// preload flag, which the entry refuses) runs before this, and anything it changed first is frozen as it left it.
// The captures of CSR-WO-3003 R2 and R3 (containment/own.ts) stay, as a second, labelled layer.

import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import { Buffer } from "node:buffer";
import { ChildProcess } from "node:child_process";
import diagnostics from "node:diagnostics_channel";
import { EventEmitter } from "node:events";
import { opendir, open } from "node:fs/promises";
import { IncomingMessage, OutgoingMessage, Server as HttpServer, ServerResponse } from "node:http";
import { Server as NetServer, Socket } from "node:net";
import pathModule, { dirname } from "node:path";
import { Duplex, PassThrough, Readable, Stream, Transform, Writable } from "node:stream";
import urlModule, { fileURLToPath } from "node:url";
import { inspect } from "node:util";
import { Worker } from "node:worker_threads";

// Imported for its load: the core's own captures (the limit timers among them) are read before lockDown replaces a
// timer global, whatever imports this module first (NODE-5).
import { OwnWeakMap } from "../containment/own.ts";

// Captured at load: the walk never calls a method a caller could have replaced before it ran.
const freeze = Object.freeze;
const isFrozen = Object.isFrozen;
const getPrototypeOf = Object.getPrototypeOf;
const getOwnPropertyDescriptors = Object.getOwnPropertyDescriptors;
const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
const defineProperty = Object.defineProperty;
const hasOwn = Object.hasOwn;
const preventExtensions = Object.preventExtensions;
const isExtensible = Object.isExtensible;
const ownKeys = Reflect.ownKeys;
const applyOwn: (target: (...a: unknown[]) => unknown, thisArg: unknown, args: readonly unknown[]) => unknown = Reflect.apply;
const consoleOwn: object = console;
const ERROR_PROTOTYPES: ReadonlySet<object> = new Set<object>([Error, EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError, AggregateError].map((c) => c.prototype));
const FunctionCtor = Function;
const PromiseOwn = Promise;
const setTimeoutOwn = setTimeout;
const clearTimeoutOwn = clearTimeout;
const setImmediateOwn = setImmediate;
const clearImmediateOwn = clearImmediate;
const setIntervalOwn = setInterval;
const clearIntervalOwn = clearInterval;
const bufferAllocOwn = Buffer.alloc;

/** NODE-2: the flags every start of the node carries (the installed command's `#!` line, the release's unit, the
 *  documented start line, and every test that starts one): V8 refuses to make code from a string. */
export const LOCKDOWN_FLAGS: readonly string[] = Object.freeze(["--disallow-code-generation-from-strings"]);

/** NODE-2: the node refuses to start, naming why, when a string can still become code. */
export class LockdownError extends Error {
  override name = "LockdownError";
}

/** NODE-2: true when a string can no longer become code in this process. Tried, never inferred from a flag's name. */
export function codeFromStringsRefused(): boolean {
  try {
    FunctionCtor("return 1");
    return false;
  } catch (err) {
    return err instanceof EvalError;
  }
}

/** Every object `freeze` reached, so a second lockdown walks nothing twice. */
const frozen = new WeakSet<object>();
/** Each override accessor's getter, and the value it answers: the walk freezes the value too. */
const overridden = new WeakMap<object, unknown>();

/** Whether `obj` is its constructor's prototype: the walk gives such an object override accessors before freezing it,
 *  whichever root reached it (Node's own internal classes among them, measured on its web streams). */
function isPrototypeObject(obj: object): boolean {
  const d = getOwnPropertyDescriptor(obj, "constructor");
  if (d === undefined || !hasOwn(d, "value") || typeof d.value !== "function") return false;
  return getOwnPropertyDescriptor(d.value, "prototype")?.value === obj;
}

/** NODE-3: what each group's sample is, for the check before an edition import. */
interface Groups {
  intrinsics: readonly object[];
  node: readonly object[];
  globals: readonly string[];
}

let groups: Groups | undefined;

function isObjectLike(value: unknown): value is object {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

/** The derived-override accessor: same value on read; a write through any receiver but `owner` defines the name on that
 *  receiver, as an assignment to an unfrozen prototype would have. */
function enableOverride(owner: object, key: PropertyKey, descriptor: PropertyDescriptor): void {
  // An error prototype's `constructor` stays a data property: Node's error serializer (which carries a failed test's
  // assertion to the runner) names an error's class by that descriptor, so an accessor there turns every error into a
  // plain one (measured). Elsewhere it is an override like any member: Node's own web streams assign it on an instance.
  if (!hasOwn(descriptor, "value") || descriptor.configurable !== true || (key === "constructor" && ERROR_PROTOTYPES.has(owner))) return;
  const value: unknown = descriptor.value;
  // Method shorthand: functions with no `prototype` of their own, so the walk finds no new prototype in an accessor.
  const pair = getOwnPropertyDescriptors({
    get(): unknown {
      return value;
    },
    set(this: unknown, next: unknown): void {
      if (this === owner || !isObjectLike(this)) throw new TypeError(`Cannot assign to read only property '${String(key)}' of a frozen built-in`);
      if (hasOwn(this, key)) {
        (this as Record<PropertyKey, unknown>)[key] = next;
        return;
      }
      defineProperty(this, key, { __proto__: null, value: next, writable: true, enumerable: true, configurable: true } as PropertyDescriptor);
    },
  });
  const get = pair.get?.value as () => unknown;
  const set = pair.set?.value as (next: unknown) => void;
  overridden.set(get, value);
  defineProperty(owner, key, { __proto__: null, get, set, enumerable: descriptor.enumerable === true, configurable: true } as PropertyDescriptor);
}

function enableOverrides(prototype: object): void {
  if (!isExtensible(prototype)) return;
  const descriptors = getOwnPropertyDescriptors(prototype);
  const keys = ownKeys(descriptors);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i] as PropertyKey;
    enableOverride(prototype, key, descriptors[key as string] as PropertyDescriptor);
  }
}

/** The one member Node assigns through that no accessor can stand in for: EventEmitter.prototype's capture-rejections
 *  default, a writable, non-configurable data property, which EventEmitter.init assigns on every new emitter (measured on
 *  Node 24.21.0: freezing it fails every emitter, stdout's included). Its object is sealed with every other member made
 *  read-only, and this one left writable (NODE-3's limit). Found by its description, so another Node's shape is frozen
 *  whole. */
const KEPT_WRITABLE: readonly (readonly [object, symbol])[] = (() => {
  const symbols = Object.getOwnPropertySymbols(EventEmitter.prototype);
  for (let i = 0; i < symbols.length; i++) {
    const sym = symbols[i] as symbol;
    const d = getOwnPropertyDescriptor(EventEmitter.prototype, sym);
    if (sym.description === "kCapture" && d !== undefined && hasOwn(d, "value") && d.writable === true && d.configurable === false) return freeze([freeze([EventEmitter.prototype, sym] as [object, symbol])]);
  }
  return freeze([]);
})();

/** Object.freeze, except for KEPT_WRITABLE's member: there, every other own property is made read-only and
 *  non-configurable and the object non-extensible. */
function freezeOne(obj: object): void {
  for (let i = 0; i < KEPT_WRITABLE.length; i++) {
    const [owner, kept] = KEPT_WRITABLE[i] as readonly [object, symbol];
    if (owner !== obj) continue;
    const keys = ownKeys(obj);
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k] as PropertyKey;
      if (key === kept) continue;
      const d = getOwnPropertyDescriptor(obj, key) as PropertyDescriptor;
      defineProperty(obj, key, hasOwn(d, "value") ? ({ __proto__: null, writable: false, configurable: false } as PropertyDescriptor) : ({ __proto__: null, configurable: false } as PropertyDescriptor));
    }
    preventExtensions(obj);
    return;
  }
  freeze(obj);
}

/** Whether `obj` is frozen, or sealed as freezeOne leaves KEPT_WRITABLE's member's object. */
function isLocked(obj: object): boolean {
  if (isFrozen(obj)) return true;
  for (let i = 0; i < KEPT_WRITABLE.length; i++) {
    const [owner, kept] = KEPT_WRITABLE[i] as readonly [object, symbol];
    if (owner !== obj || isExtensible(obj)) continue;
    const keys = ownKeys(obj);
    for (let k = 0; k < keys.length; k++) {
      const d = getOwnPropertyDescriptor(obj, keys[k] as PropertyKey) as PropertyDescriptor;
      if (d.configurable !== false || (keys[k] !== kept && hasOwn(d, "value") && d.writable !== false)) return false;
    }
    return true;
  }
  return false;
}

/** Freezes `root` and everything reachable from it through own properties (values and accessors) and prototypes. */
function deepFreeze(root: unknown): void {
  const pending: object[] = [];
  const enqueue = (value: unknown): void => {
    if (!isObjectLike(value) || frozen.has(value)) return;
    frozen.add(value);
    pending[pending.length] = value;
  };
  enqueue(root);
  for (let i = 0; i < pending.length; i++) {
    const obj = pending[i] as object;
    // belt-and-suspenders: the listed prototypes got their override accessors before the walk; the walk reaches many more
    // (437 counted, measured), any of which Node's own code may assign through on an instance, so each gets them too.
    if (isPrototypeObject(obj)) enableOverrides(obj);
    freezeOne(obj);
    enqueue(getPrototypeOf(obj));
    const descriptors = getOwnPropertyDescriptors(obj);
    const keys = ownKeys(descriptors);
    for (let k = 0; k < keys.length; k++) {
      const d = descriptors[keys[k] as string] as PropertyDescriptor;
      const { value, get, set } = d as { value?: unknown; get?: unknown; set?: unknown };
      if (hasOwn(d, "value")) enqueue(value);
      else {
        enqueue(get);
        enqueue(set);
        if (isObjectLike(get) && overridden.has(get)) enqueue(overridden.get(get));
      }
    }
  }
}

/** The hidden intrinsics, reached from values only the language makes. */
function hiddenIntrinsics(): object[] {
  const proto = getPrototypeOf;
  const generator = function* (): Generator<number> {
    yield 1;
  };
  const asyncGenerator = async function* (): AsyncGenerator<number> {
    yield await PromiseOwn.resolve(1);
  };
  const asyncFunction = async (): Promise<void> => {
    // A value of its kind only.
  };
  const out: object[] = [
    proto(generator) as object, // %GeneratorFunction.prototype%
    proto(asyncGenerator) as object, // %AsyncGeneratorFunction.prototype%
    proto(asyncFunction) as object, // %AsyncFunction.prototype%
    proto(generator()) as object, // %GeneratorPrototype% (via the instance's prototype chain)
    proto(proto(asyncGenerator())) as object, // %AsyncGeneratorPrototype%
    proto(proto(proto(asyncGenerator()))) as object, // %AsyncIteratorPrototype%
    proto([][Symbol.iterator]()) as object, // %ArrayIteratorPrototype%
    proto(proto([][Symbol.iterator]())) as object, // %IteratorPrototype%
    proto(""[Symbol.iterator]()) as object, // %StringIteratorPrototype%
    proto(new Map()[Symbol.iterator]()) as object, // %MapIteratorPrototype%
    proto(new Set()[Symbol.iterator]()) as object, // %SetIteratorPrototype%
    proto("a".matchAll(/a/g)) as object, // %RegExpStringIteratorPrototype%
    proto(Uint8Array) as object, // %TypedArray%
    (getOwnPropertyDescriptor(FunctionCtor.prototype, "caller") as { get?: object } | undefined)?.get ?? {}, // %ThrowTypeError%
  ];
  // %IteratorHelperPrototype% and %WrapForValidIteratorPrototype%, where the engine has them.
  const iteratorCtor = (globalThis as Record<string, unknown>)["Iterator"] as { from?: (it: unknown) => object } | undefined;
  if (typeof iteratorCtor?.from === "function") out[out.length] = proto(iteratorCtor.from({ next: () => ({ done: true, value: undefined }) })) as object;
  const arrayIterator = [][Symbol.iterator]() as unknown as { map?: (f: (x: unknown) => unknown) => object };
  if (typeof arrayIterator.map === "function") out[out.length] = proto(arrayIterator.map((x) => x)) as object;
  return out;
}

/**
 * NODE-4 (CSR-WO-3004 R1-1): no memory a built-in reuses between calls. Node hands out small buffers as views of one
 * shared block (its pool), and an unsafe allocation as memory that is not cleared, which can hold what an earlier
 * buffer held: an earlier call's credentials among it (measured: with the pool off, unsafe allocations still met an
 * earlier buffer's bytes thousands of times in a run; zero-filled, never). So the pool is turned off and both unsafe
 * allocators answer cleared memory. Node's own code reads them on `Buffer` at each call, so it allocates cleared memory
 * too. Done before the freeze, which then holds them.
 */
const zeroedAllocators = freeze({
  allocUnsafe(size: number): Buffer {
    return applyOwn(bufferAllocOwn as (...a: unknown[]) => unknown, Buffer, [size]) as Buffer;
  },
  allocUnsafeSlow(size: number): Buffer {
    return applyOwn(bufferAllocOwn as (...a: unknown[]) => unknown, Buffer, [size]) as Buffer;
  },
});

/** Each step that fails (code loaded before the node fixed the member first) is left to verifyLockdown to refuse. */
function closeBufferReuse(): void {
  try {
    Buffer.poolSize = 0;
  } catch {
    // Refused by verifyLockdown.
  }
  const names = ["allocUnsafe", "allocUnsafeSlow"] as const;
  for (let i = 0; i < names.length; i++) {
    const name = names[i] as (typeof names)[number];
    const d = getOwnPropertyDescriptor(Buffer, name);
    try {
      defineProperty(Buffer, name, { __proto__: null, value: zeroedAllocators[name], writable: true, enumerable: d?.enumerable === true, configurable: true } as PropertyDescriptor);
    } catch {
      // Refused by verifyLockdown.
    }
  }
}

/** Whether NODE-4 holds: the pool off and both unsafe allocators cleared, on a frozen `Buffer`. */
function bufferReuseClosed(): boolean {
  return Buffer.poolSize === 0 && Buffer.allocUnsafe === zeroedAllocators.allocUnsafe && Buffer.allocUnsafeSlow === zeroedAllocators.allocUnsafeSlow && isLocked(Buffer);
}

/**
 * NODE-5 (CSR-WO-3004 R1-2): an edition reaches and cancels no timer it did not create. Node keeps every timer and
 * immediate on lists shared by the process, each object linked to its neighbours, so a timer object an edition holds
 * leads to the core's own. The timer globals an edition can name are replaced by a facade: each hands out an opaque
 * handle (frozen, no prototype, no link to Node's object, which only the facade holds), calls its callback with the
 * handle as `this`, never Node's object, and each clear acts only on a handle it issued; anything else is ignored.
 * A handle's own methods (`ref`, `unref`, `hasRef`, `refresh`, `close`; an immediate's first three) act on the timer
 * behind it and answer the handle, so Node's own code and the core's, which call them on what `setTimeout` returns,
 * run unchanged. The core's call limits keep the timers they captured at load (containment/own.ts), never handed out.
 * `queueMicrotask` hands out nothing and is unchanged.
 */
const timeoutPrototype = (() => {
  const t = setTimeoutOwn(() => undefined, 0);
  clearTimeoutOwn(t);
  return getPrototypeOf(t) as Record<string, (...a: unknown[]) => unknown>;
})();
const immediatePrototype = (() => {
  const i = setImmediateOwn(() => undefined);
  clearImmediateOwn(i);
  return getPrototypeOf(i) as Record<string, (...a: unknown[]) => unknown>;
})();
const timerMethodOwn = (prototype: Record<string, (...a: unknown[]) => unknown>, name: string): ((...a: unknown[]) => unknown) => getOwnPropertyDescriptor(prototype, name)?.value as (...a: unknown[]) => unknown;
const refTimeoutOwn = timerMethodOwn(timeoutPrototype, "ref");
const unrefTimeoutOwn = timerMethodOwn(timeoutPrototype, "unref");
const hasRefTimeoutOwn = timerMethodOwn(timeoutPrototype, "hasRef");
const refreshTimeoutOwn = timerMethodOwn(timeoutPrototype, "refresh");
const refImmediateOwn = timerMethodOwn(immediatePrototype, "ref");
const unrefImmediateOwn = timerMethodOwn(immediatePrototype, "unref");
const hasRefImmediateOwn = timerMethodOwn(immediatePrototype, "hasRef");

/** Node's timer behind each handle the facade issued. Only the facade reads it. */
const timeouts = new OwnWeakMap<object, NodeJS.Timeout>();
const immediates = new OwnWeakMap<object, NodeJS.Immediate>();

const timeoutHandleMethods = freeze({
  ref(this: object): object {
    const t = timeouts.get(this);
    if (t !== undefined) applyOwn(refTimeoutOwn, t, []);
    return this;
  },
  unref(this: object): object {
    const t = timeouts.get(this);
    if (t !== undefined) applyOwn(unrefTimeoutOwn, t, []);
    return this;
  },
  hasRef(this: object): boolean {
    const t = timeouts.get(this);
    return t !== undefined && applyOwn(hasRefTimeoutOwn, t, []) === true;
  },
  refresh(this: object): object {
    const t = timeouts.get(this);
    if (t !== undefined) applyOwn(refreshTimeoutOwn, t, []);
    return this;
  },
  close(this: object): object {
    const t = timeouts.get(this);
    if (t !== undefined) clearTimeoutOwn(t);
    return this;
  },
});
const immediateHandleMethods = freeze({
  ref(this: object): object {
    const i = immediates.get(this);
    if (i !== undefined) applyOwn(refImmediateOwn, i, []);
    return this;
  },
  unref(this: object): object {
    const i = immediates.get(this);
    if (i !== undefined) applyOwn(unrefImmediateOwn, i, []);
    return this;
  },
  hasRef(this: object): boolean {
    const i = immediates.get(this);
    return i !== undefined && applyOwn(hasRefImmediateOwn, i, []) === true;
  },
});

/** A frozen handle with no prototype whose members are `methods`. */
function handleOf(methods: Readonly<Record<string, unknown>>): object {
  const handle = { __proto__: null } as unknown as Record<string, unknown>;
  const keys = ownKeys(methods);
  for (let i = 0; i < keys.length; i++) handle[keys[i] as string] = methods[keys[i] as string];
  return freeze(handle);
}

function callbackOf(callback: unknown, kind: string): (...a: unknown[]) => unknown {
  if (typeof callback !== "function") throw new TypeError(`The ${kind} callback must be a function`);
  return callback as (...a: unknown[]) => unknown;
}

const timerFacade = freeze({
  setTimeout(callback: unknown, delay?: unknown, ...args: unknown[]): object {
    const fn = callbackOf(callback, "timer");
    const handle = handleOf(timeoutHandleMethods);
    timeouts.set(handle, setTimeoutOwn(() => applyOwn(fn, handle, args), delay as number));
    return handle;
  },
  setInterval(callback: unknown, delay?: unknown, ...args: unknown[]): object {
    const fn = callbackOf(callback, "timer");
    const handle = handleOf(timeoutHandleMethods);
    timeouts.set(handle, setIntervalOwn(() => applyOwn(fn, handle, args), delay as number));
    return handle;
  },
  setImmediate(callback: unknown, ...args: unknown[]): object {
    const fn = callbackOf(callback, "immediate");
    const handle = handleOf(immediateHandleMethods);
    immediates.set(handle, setImmediateOwn(() => applyOwn(fn, handle, args)));
    return handle;
  },
  clearTimeout(handle: unknown): void {
    const t = isObjectLike(handle) ? timeouts.get(handle) : undefined;
    if (t !== undefined) clearTimeoutOwn(t);
  },
  clearInterval(handle: unknown): void {
    const t = isObjectLike(handle) ? timeouts.get(handle) : undefined;
    if (t !== undefined) clearIntervalOwn(t);
  },
  clearImmediate(handle: unknown): void {
    const i = isObjectLike(handle) ? immediates.get(handle) : undefined;
    if (i !== undefined) clearImmediateOwn(i);
  },
});
const TIMER_GLOBALS = freeze(["setTimeout", "setInterval", "setImmediate", "clearTimeout", "clearInterval", "clearImmediate"] as const);

/** Puts the facade's functions in place of the timer globals, before fixGlobals fixes them. */
function installTimerFacade(): void {
  const g = globalThis as Record<string, unknown>;
  for (let i = 0; i < TIMER_GLOBALS.length; i++) {
    const name = TIMER_GLOBALS[i] as (typeof TIMER_GLOBALS)[number];
    const d = getOwnPropertyDescriptor(g, name);
    try {
      defineProperty(g, name, { __proto__: null, value: timerFacade[name], writable: true, enumerable: d?.enumerable === true, configurable: true } as PropertyDescriptor);
    } catch {
      // A binding fixed before the node ran: refused by verifyLockdown.
    }
  }
}

/**
 * NODE-6 (CSR-WO-3004 R1-5): Node hands `node:util`'s `inspect` to an object's custom inspect method whenever the
 * console formats it, so edition code holds it without importing the module. It is frozen with what it holds, and so is
 * the options object its `defaultOptions` accessor answers (Node keeps it behind the accessor, out of the walk's reach),
 * so no edition changes how the process formats values.
 */
function inspectOptions(): object {
  return (getOwnPropertyDescriptor(inspect, "defaultOptions")?.get as () => object)();
}

/** The global bindings that are not frozen: the global object itself (no edition can name it, and Node defines on it),
 *  `process` (no edition can name it, and Node writes its state on it), and `console`, which is replaced by a facade. */
const UNFROZEN_GLOBALS: ReadonlySet<string> = new Set(["globalThis", "global", "process", "console"]);

/** Every own string-named binding of the global object, the language's and Node's alike. */
function globalNames(): string[] {
  const out: string[] = [];
  const keys = ownKeys(globalThis);
  for (let i = 0; i < keys.length; i++) if (typeof keys[i] === "string") out[out.length] = keys[i] as string;
  return out;
}

/**
 * NODE-3: the global `console`, as a frozen object with no prototype holding the console's methods, each calling the
 * console's own. Node's console keeps its streams behind setters (`_stdout`, `_stderr`) that its methods read at each
 * call, and its getters hand out `process`'s own streams; the core writes its audit seam through it. So an edition holds
 * the methods and nothing else: no stream, no setter, and no `Console` to build another console from.
 */
function consoleFacade(real: object): object {
  const facade = { __proto__: null } as unknown as Record<string, unknown>;
  const keys = ownKeys(real);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (typeof key !== "string" || key === "Console" || key[0] === "_") continue;
    const method = getOwnPropertyDescriptor(real, key)?.value as unknown;
    if (typeof method !== "function") continue;
    facade[key] = (...args: unknown[]): unknown => applyOwn(method as (...a: unknown[]) => unknown, real, args);
  }
  deepFreeze(facade);
  return facade;
}

/** Makes each named own binding of the global object non-configurable and, when it holds a value, non-writable. A
 *  name the global does not hold is skipped. A lazy binding (an accessor Node defines, such as `fetch`) keeps its
 *  getter, now fixed. */
function fixGlobals(names: readonly string[]): string[] {
  const fixed: string[] = [];
  const g = globalThis as Record<string, unknown>;
  for (let i = 0; i < names.length; i++) {
    const name = names[i] as string;
    const d = getOwnPropertyDescriptor(g, name);
    if (d === undefined) continue;
    if (hasOwn(d, "value")) {
      // A lazy accessor already resolved is a value now; a value is read once, so the fixed binding holds it.
      defineProperty(g, name, { __proto__: null, value: d.value as unknown, writable: false, enumerable: d.enumerable === true, configurable: false } as PropertyDescriptor);
    } else if (d.configurable === true) {
      // Resolved first, so the binding is a value no later definition can change.
      const value = g[name];
      defineProperty(g, name, { __proto__: null, value, writable: false, enumerable: d.enumerable === true, configurable: false } as PropertyDescriptor);
    }
    fixed[fixed.length] = name;
  }
  return fixed;
}

/** The Node prototypes and constructors the core relies on, and the instances whose prototypes Node keeps private. */
async function nodeRoots(): Promise<{ prototypes: object[]; roots: object[] }> {
  const timeout = setTimeoutOwn(() => undefined, 0);
  clearTimeoutOwn(timeout);
  const immediate = setImmediateOwn(() => undefined);
  clearImmediateOwn(immediate);
  const child = new ChildProcess() as unknown as { _handle: object | null };
  const handle = child._handle;
  const here = fileURLToPath(import.meta.url);
  const file = await open(here, "r");
  const fileHandlePrototype = getPrototypeOf(file) as object;
  await file.close();
  const dir = await opendir(dirname(here));
  const dirPrototype = getPrototypeOf(dir) as object;
  await dir.close();
  const channelPrototype = getPrototypeOf(diagnostics.channel("clearseal:lockdown")) as object;
  // The two built-in modules an edition may import (the supply boundary's ALLOWED_BUILTINS): their module objects are
  // shared with the core, and Node's own join and relative call members of the path object (measured).
  const modules: object[] = [pathModule, pathModule.posix, pathModule.win32, urlModule, inspect, inspectOptions()];
  const constructors: object[] = [
    EventEmitter, ChildProcess, AsyncLocalStorage, AsyncResource, Stream, Readable, Writable, Duplex, Transform, PassThrough,
    Buffer, URL, URLSearchParams, AbortController, AbortSignal, EventTarget, Event, Socket, NetServer, HttpServer, IncomingMessage,
    OutgoingMessage, ServerResponse, Worker,
  ];
  const prototypes: object[] = [getPrototypeOf(timeout) as object, getPrototypeOf(immediate) as object, fileHandlePrototype, dirPrototype, channelPrototype];
  if (handle !== null && handle !== undefined) prototypes[prototypes.length] = getPrototypeOf(handle) as object;
  for (let i = 0; i < constructors.length; i++) {
    const c = constructors[i] as { prototype?: unknown };
    if (isObjectLike(c.prototype)) prototypes[prototypes.length] = c.prototype;
  }
  return { prototypes, roots: [...modules, ...constructors, ...prototypes] };
}

function intrinsicRoots(): { prototypes: object[]; roots: object[] } {
  const g = globalThis as Record<string, unknown>;
  const roots: object[] = [];
  const prototypes: object[] = [];
  const names = globalNames();
  for (let i = 0; i < names.length; i++) {
    if (UNFROZEN_GLOBALS.has(names[i] as string)) continue;
    const value = g[names[i] as string];
    if (!isObjectLike(value) || value === globalThis) continue;
    roots[roots.length] = value;
    const p = (value as { prototype?: unknown }).prototype;
    if (isObjectLike(p)) prototypes[prototypes.length] = p;
  }
  const hidden = hiddenIntrinsics();
  for (let i = 0; i < hidden.length; i++) {
    roots[roots.length] = hidden[i] as object;
    prototypes[prototypes.length] = hidden[i] as object;
  }
  const intl = g["Intl"] as Record<string, { prototype?: unknown }> | undefined;
  if (intl !== undefined) for (const k of ownKeys(intl)) if (typeof k === "string" && isObjectLike(intl[k]?.prototype)) prototypes[prototypes.length] = intl[k].prototype;
  return { prototypes, roots };
}

/**
 * NODE-3: what a getter hands out when it is read from a global's value, frozen too: an object such a getter answers
 * again on a second read is shared by every caller (`crypto.subtle`, whose methods a token library calls at each
 * verification; `navigator.locks`), measured. Each such object is read from in turn. A getter that refuses its
 * receiver, or answers a new object each time, hands out nothing shared.
 */
function freezeHandedOut(receivers: readonly unknown[]): void {
  const pending: object[] = [];
  const seen = new WeakSet<object>();
  for (let i = 0; i < receivers.length; i++) if (isObjectLike(receivers[i])) pending[pending.length] = receivers[i] as object;
  for (let i = 0; i < pending.length; i++) {
    const receiver = pending[i] as object;
    if (seen.has(receiver)) continue;
    seen.add(receiver);
    for (let o: object | null = receiver; o !== null; o = getPrototypeOf(o) as object | null) {
      const descriptors = getOwnPropertyDescriptors(o);
      const keys = ownKeys(descriptors);
      for (let k = 0; k < keys.length; k++) {
        const { get } = descriptors[keys[k] as string] as { get?: unknown };
        if (typeof get !== "function") continue;
        let first: unknown;
        let second: unknown;
        try {
          first = applyOwn(get as () => unknown, receiver, []);
          second = applyOwn(get as () => unknown, receiver, []);
        } catch {
          continue;
        }
        if (!isObjectLike(first) || first !== second) continue;
        deepFreeze(first);
        pending[pending.length] = first;
      }
    }
  }
}

/**
 * NODE-2 and NODE-3: locks the node's process down before an edition is imported: freezes the JavaScript intrinsics and
 * the Node prototypes the core relies on, fixes the global bindings, then checks (verifyLockdown), refusing with
 * LockdownError when a string can still become code or a group is not frozen. Idempotent: a second call walks nothing
 * already frozen and checks again.
 */
export async function lockDown(): Promise<void> {
  if (groups === undefined) {
    closeBufferReuse();
    const intrinsics = intrinsicRoots();
    const node = await nodeRoots();
    for (let i = 0; i < intrinsics.prototypes.length; i++) enableOverrides(intrinsics.prototypes[i] as object);
    for (let i = 0; i < node.prototypes.length; i++) enableOverrides(node.prototypes[i] as object);
    for (let i = 0; i < intrinsics.roots.length; i++) deepFreeze(intrinsics.roots[i]);
    for (let i = 0; i < node.roots.length; i++) deepFreeze(node.roots[i]);
    freezeHandedOut(intrinsics.roots);
    deepFreeze(timerFacade);
    installTimerFacade();
    defineProperty(globalThis, "console", { __proto__: null, value: consoleFacade(consoleOwn), writable: true, enumerable: false, configurable: true } as PropertyDescriptor);
    const globals = fixGlobals(globalNames());
    groups = freeze({ intrinsics: freeze(intrinsics.roots), node: freeze(node.roots), globals: freeze(globals) });
  }
  verifyLockdown();
}

/** NODE-3: throws LockdownError unless a string cannot become code, and a sample of each group (the intrinsics, the
 *  Node prototypes, the global bindings) is frozen or fixed. The check before an edition import. */
export function verifyLockdown(): void {
  if (!codeFromStringsRefused()) throw new LockdownError("a string can still become code in this process: start clearseal-node with --disallow-code-generation-from-strings (node/RULES.md NODE-2)");
  const g = groups;
  if (g === undefined) throw new LockdownError("the node's process is not locked down: the built-ins are not frozen (node/RULES.md NODE-3)");
  const sample = (name: string, obj: unknown): [string, object] => [name, obj as object];
  const samples: [string, object][] = [
    sample("Object.prototype", Object.prototype), sample("Function.prototype", FunctionCtor.prototype), sample("Array.prototype", Array.prototype),
    sample("Promise", Promise), sample("Promise.prototype", Promise.prototype), sample("%IteratorPrototype%", getPrototypeOf(getPrototypeOf([][Symbol.iterator]()))),
    sample("EventEmitter.prototype", EventEmitter.prototype), sample("ChildProcess.prototype", ChildProcess.prototype),
    sample("AsyncLocalStorage.prototype", AsyncLocalStorage.prototype), sample("Readable.prototype", Readable.prototype), sample("Buffer.prototype", Buffer.prototype),
    sample("AbortSignal", AbortSignal), sample("performance", performance),
  ];
  for (let i = 0; i < samples.length; i++) {
    const [name, obj] = samples[i] as [string, object];
    if (!isLocked(obj)) throw new LockdownError(`${name} is not frozen (node/RULES.md NODE-3)`);
  }
  if (!bufferReuseClosed()) throw new LockdownError("a built-in can still hand out memory an earlier call used: the buffer pool is on or an unsafe allocation is not cleared (node/RULES.md NODE-4)");
  for (let i = 0; i < TIMER_GLOBALS.length; i++) {
    const name = TIMER_GLOBALS[i] as (typeof TIMER_GLOBALS)[number];
    if ((globalThis as Record<string, unknown>)[name] !== timerFacade[name]) throw new LockdownError(`the global ${name} is not the timer facade: an edition could reach a timer it did not create (node/RULES.md NODE-5)`);
  }
  if (!isLocked(inspect) || !isLocked(inspectOptions())) throw new LockdownError("node:util's inspect or its default options are not frozen (node/RULES.md NODE-6)");
  for (const name of ["setImmediate", "setTimeout", "clearTimeout", "queueMicrotask", "Promise", "AbortSignal", "performance"]) {
    const d = getOwnPropertyDescriptor(globalThis, name);
    // An accessor the walk could not fix (one made non-configurable before it) holds only without a setter.
    if (d === undefined || d.configurable !== false || (hasOwn(d, "value") ? d.writable !== false : d.set !== undefined)) throw new LockdownError(`the global ${name} can still be replaced (node/RULES.md NODE-3)`);
  }
}
