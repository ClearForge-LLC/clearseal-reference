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
// calls (NODE-4), timers an edition did not create (NODE-5), and a built-in module's export with its process-wide
// options (NODE-6). Each is closed here, before the freeze, and checked by verifyLockdown.
//
// R2 adds two: a kind of module whose run-time rules the supply boundary does not model, which the node refuses to load
// after the lockdown (NODE-7), and the process-wide performance timeline, of which edition code keeps only the clock
// (NODE-8).
//
// R8 adds one: the globals that open a network connection, which the lockdown deletes, so an edition that names one
// where the supply boundary misreads the name holds nothing (NODE-11).
//
// CSR-WO-3004a adds one, behind the cage's copies (containment/RULES.md SYS-20): the two ArrayBuffer methods that free a
// buffer's memory at once, which the lockdown deletes (NODE-13); and it adds to the roots the objects whose prototypes the
// cage's checks share with Node, and the core's errors a handler is handed (NODE-3, SYS-21).
//
// What this is not: code the operator loads with the node (a dependency's own module scope, an agent loaded with a
// preload flag, which the entry refuses) runs before this, and anything it changed first is frozen as it left it.
// The captures of CSR-WO-3003 R2 and R3 (containment/own.ts) stay, as a second, labelled layer.

import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import { ChildProcess } from "node:child_process";
import diagnostics from "node:diagnostics_channel";
import { EventEmitter } from "node:events";
import { Dirent, lstatSync, Stats } from "node:fs";
import { opendir, open } from "node:fs/promises";
import { IncomingMessage, OutgoingMessage, Server as HttpServer, ServerResponse } from "node:http";
import { Server as NetServer, Socket } from "node:net";
import pathModule, { dirname } from "node:path";
import processModule from "node:process";
import { Duplex, PassThrough, Readable, Stream, Transform, Writable } from "node:stream";
import urlModule, { fileURLToPath } from "node:url";
import { inspect } from "node:util";
import { registerHooks } from "node:module";
import { Worker } from "node:worker_threads";

// Imported for its load: the core's own captures (the limit timers among them) are read before lockDown replaces a
// timer global, whatever imports this module first (NODE-5).
import { monotonicNowOwn, OwnWeakMap } from "../containment/own.ts";
import { CAGE_ERRORS } from "../containment/cage.ts";
import { ServiceRefusal } from "../containment/systemd.ts";
import { editionParent, judgeEditionLoad, judgeEditionResolve, LockdownError } from "./edition-files.ts";

export { LockdownError } from "./edition-files.ts";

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
const bufferAllocOwn = getOwnPropertyDescriptor(Buffer, "alloc")?.value as (size: number) => Buffer;
/** NODE-3 (R11): the RegExp constructor and its species key, as this module found them. */
const RegExpOwn: object = RegExp;
const speciesKey: symbol = Symbol.species;

/** NODE-2: the flags every start of the node carries (the installed command's `#!` line, the release's unit, the
 *  documented start line, and every test that starts one): V8 refuses to make code from a string. */
export const LOCKDOWN_FLAGS: readonly string[] = Object.freeze(["--disallow-code-generation-from-strings"]);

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
/** NODE-3 (round 2): the stream handles' prototypes as the lockdown froze them, for verifyLockdown. */
let streamHandles: readonly object[] = [];
function streamPrototypes(): object[] {
  const found = streamHandlePrototypes();
  streamHandles = found;
  return found;
}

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
 * NODE-4 (CSR-WO-3004 R1-1): no memory a built-in reuses between calls, which can hold an earlier call's credentials
 * (measured). The pool is turned off, and both unsafe allocators answer cleared memory, for Node's own callers too
 * (measured: the pool off alone is not enough). Done before the freeze, which then holds them.
 */
function zeroedAlloc(size: number): Buffer {
  return applyOwn(bufferAllocOwn as (...a: unknown[]) => unknown, Buffer, [size]) as Buffer;
}
const zeroedAllocators = freeze({ allocUnsafe: zeroedAlloc, allocUnsafeSlow: zeroedAlloc });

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
 * NODE-5 (CSR-WO-3004 R1-2): an edition reaches and cancels no timer it did not create. The six timer globals are a
 * facade: each set hands out an opaque handle (frozen, prototype-less; only the facade holds Node's timer behind it)
 * and calls its callback with the handle as `this`; a clear does nothing but on a handle the facade issued.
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

/** A timeout or an interval, by the captured function that sets it. */
function timeoutOf(setOwn: (fn: () => void, ms: number) => NodeJS.Timeout, callback: unknown, delay: unknown, args: unknown[]): object {
  const fn = callbackOf(callback, "timer");
  const handle = handleOf(timeoutHandleMethods);
  timeouts.set(handle, setOwn(() => applyOwn(fn, handle, args), delay as number));
  return handle;
}

/** Node clears a timeout or an interval by either clear, so one function serves both names. */
function clearTimer(handle: unknown): void {
  const t = isObjectLike(handle) ? timeouts.get(handle) : undefined;
  if (t !== undefined) clearTimeoutOwn(t);
}

const timerFacade = freeze({
  setTimeout(callback: unknown, delay?: unknown, ...args: unknown[]): object {
    return timeoutOf(setTimeoutOwn, callback, delay, args);
  },
  setInterval(callback: unknown, delay?: unknown, ...args: unknown[]): object {
    return timeoutOf(setIntervalOwn, callback, delay, args);
  },
  setImmediate(callback: unknown, ...args: unknown[]): object {
    const fn = callbackOf(callback, "immediate");
    const handle = handleOf(immediateHandleMethods);
    immediates.set(handle, setImmediateOwn(() => applyOwn(fn, handle, args)));
    return handle;
  },
  clearTimeout: clearTimer,
  clearInterval: clearTimer,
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
 * NODE-7 (CSR-WO-3004 R2-1): the module formats the supply boundary models, the one list (the boundary imports it). After
 * the lockdown this thread loads these and Node's built-ins, nothing else: every other format Node can give a file runs
 * under run-time rules the boundary does not read.
 */
export const MODULE_FORMATS: readonly string[] = freeze(["module", "module-typescript"]);

/** Whether the load hook was tried in this thread and refused a module of another kind. */
let kindsHeld = false;

/** NODE-7's own probe: a module of another kind (JSON), from a `data:` URL, so no file is read. */
const KIND_PROBE = "data:application/json,0";

/** NODE-7: a module of `format` is served only if it is one the boundary models, or a built-in. */
function judgeKind(url: string, format: unknown): void {
  if (format === "builtin") return;
  for (let i = 0; i < MODULE_FORMATS.length; i++) if (format === MODULE_FORMATS[i]) return;
  throw new LockdownError(`${url} loads as ${String(format)}: after the lockdown the node loads only ES modules and Node's built-ins, the kinds the supply boundary models (node/RULES.md NODE-7)`);
}

/**
 * NODE-7: a load hook that refuses any module whose format, as Node itself chose it for the file it resolved, is not one
 * the boundary models. Judged on Node's own answer, so no extension, package field, file header or syntax decides it
 * apart from Node. Registered before the first edition import, by the core, in the core's own thread; an edition reaches
 * no module API to remove it. A module of another format refused here is never evaluated.
 * NODE-9 (CSR-WO-3004 R3): the same hook holds an admitted edition's files to its list (node/edition-files.ts), after
 * NODE-7's judgement of the kind, so a module of another kind is refused by NODE-7's name wherever it lies. A verified
 * release's hooks run inside `nextResolve` and `nextLoad`, so their refusals keep their own reasons.
 */
function holdModuleKinds(): void {
  registerHooks({
    // The start check's probe is resolved and judged here, before any hook registered earlier sees it: a verified
    // release's own hooks (RI-32, RI-33) refuse every module they did not list, a `data:` URL among them, by their own
    // error. The probe is always refused below, whoever imports it.
    resolve: (specifier, context, nextResolve) => {
      if (specifier === KIND_PROBE) return { url: KIND_PROBE, format: "json", shortCircuit: true };
      // NODE-9: a `file:` URL named outright (the edition check's probe) is judged before any resolver reads it. A verified
      // release's hooks run inside nextResolve and refuse a path outside its root as Node spells it; where the kernel's
      // real path is spelled otherwise (a short name on Windows), their refusal would come first and hide this rule's.
      if (specifier.startsWith("file:")) judgeEditionResolve(specifier, context.parentURL);
      // NODE-9 (R11): the one import's resolution of an edition's name, from the file its walk resolved it from.
      const parentURL = editionParent(specifier, context.parentURL);
      const resolved = nextResolve(specifier, parentURL === context.parentURL ? context : { ...context, parentURL });
      judgeEditionResolve(resolved.url, context.parentURL);
      return resolved;
    },
    load: (url, context, nextLoad) => {
      if (url === KIND_PROBE) judgeKind(url, "json");
      const loaded = nextLoad(url, context);
      judgeKind(url, loaded.format);
      judgeEditionLoad(url, loaded.format, loaded.source);
      return loaded;
    },
  });
}

/** NODE-7: tried, never inferred from the registration: the probe, a module of another kind, is refused by this thread's
 *  hook, by name, or the hold is not counted. */
async function moduleKindsRefused(): Promise<boolean> {
  try {
    const json: string = KIND_PROBE;
    await import(json, { with: { type: "json" } });
    return false;
  } catch (err) {
    return err instanceof LockdownError;
  }
}

/** NODE-8 (CSR-WO-3004 R2-2): the timeline globals the lockdown removes. Each reads or builds entries on the process-wide
 *  performance timeline, which Node fills from every call. */
const TIMELINE_GLOBALS = freeze(["Performance", "PerformanceEntry", "PerformanceMark", "PerformanceMeasure", "PerformanceObserver", "PerformanceObserverEntryList", "PerformanceResourceTiming"] as const);

/** NODE-8: what the global `performance` becomes: the clock, over the core's own capture, and nothing of the timeline. */
const clockFacade = freeze({ __proto__: null, now: freeze((): number => monotonicNowOwn()), timeOrigin: performance.timeOrigin } as unknown as { now: () => number; timeOrigin: number });

/** NODE-11 (CSR-WO-3004 R8-2): the globals that open a network connection, measured over every global name in an ES module
 *  on Node 24.21: `fetch` and `WebSocket`, and `EventSource`, which `--experimental-eventsource` defines. No release of
 *  Node defines `XMLHttpRequest`; it is named so that one that does is held too. The fetch data classes (`Request`,
 *  `Response`, `Headers`, `FormData`) open nothing. The core reaches the network through Node's modules (`node:https`,
 *  `node:http`, `node:net`), never these. */
export const NETWORK_GLOBALS: readonly string[] = freeze(["fetch", "WebSocket", "EventSource", "XMLHttpRequest"]);

/** NODE-11: deletes the network globals, before fixGlobals fixes the global bindings. */
function removeNetwork(): void {
  const g = globalThis as Record<string, unknown>;
  for (let i = 0; i < NETWORK_GLOBALS.length; i++) {
    try {
      delete g[NETWORK_GLOBALS[i] as string];
    } catch {
      // A binding fixed before the node ran: refused by verifyLockdown.
    }
  }
}

/**
 * NODE-13 (CSR-WO-3004a R13-1): the ArrayBuffer methods that detach a buffer and release its memory at once, so memory
 * edition code held could be freed under work Node had already been given its address for. Measured on Node 24.21 with a
 * write queued behind a full thread pool: after `transfer(0)` or `transferToFixedLength(0)` the file held another
 * buffer's bytes. No file of the core or its tree calls either. Deleted before the freeze; verifyLockdown refuses a
 * process where either remains. The cage never gives native work a handler's memory (SYS-20): this is the second layer.
 */
export const DETACHING_METHODS: readonly string[] = freeze(["transfer", "transferToFixedLength"]);
const arrayBufferPrototype = ArrayBuffer.prototype as unknown as Record<string, unknown>;

/**
 * NODE-13 (CSR-WO-3004a, FEEDBACK F106): the globals that hand the bytes they are given to asynchronous native work
 * without copying them first, so memory edition code freed after the call (through a route that cannot be deleted, such
 * as a transfer list) would be read by Node on the thread pool. Measured on Node 24.21 over every global the lockdown
 * leaves (`test/node/native-bytes.test.ts`): the compression streams (zlib reads each chunk where it lies, later); every
 * other global that takes bytes copies them at the call or reads them only through the live view. No file of the core
 * or of its tree uses either. Deleted before the walk; verifyLockdown refuses a process where either remains.
 * belt-and-suspenders: GLOBAL_CLASSES classes neither, so the fail-closed check would refuse a remaining one as
 * unclassed too; this check names it, and the gate's ruling on F106 asks for it.
 */
export const UNCOPIED_BYTE_GLOBALS: readonly string[] = freeze(["CompressionStream", "DecompressionStream"]);

/**
 * NODE-13 (CSR-WO-3004a F106, the gate's ruling): every own string-keyed name the global object holds after the
 * lockdown, in one of three classes, with a fingerprint of its members (globalMembers). Fail-closed: verifyLockdown
 * refuses a process that holds a name not here, or a classed name whose members differ, so a Node that adds a global or
 * a member to one stops the start until it is measured and classed.
 * - `copies`: takes a byte view and copies it, or reads it in full, before the call returns: measured, each, by
 *   `test/node/native-bytes.test.ts`.
 * - `view-only`: holds a byte view only in JavaScript and reads it later through the live view, never handing its memory
 *   to native work: measured there too (the web streams).
 * - `none`: hands no byte view to asynchronous native work: the language's own, text, events, timers, the clock, the
 *   console facade.
 * The global object's own two names (`globalThis`, `global`) are classed with no fingerprint: their members are this list.
 * A name whose members differ where the node runs is classed with each fingerprint measured there: the console facade
 * holds the inspector's methods only where the inspector runs, so not in the loader's child under the permission model.
 * UNCOPIED_BYTE_GLOBALS are deleted, and so are absent from it.
 */
export const GLOBAL_CLASSES: Readonly<Record<string, readonly [GlobalClass, ...string[]]>> = freeze(classes({
  Blob: ["copies", "d4e5f1d5555b46e9"], Buffer: ["copies", "a52a4a4eee5c6153"],
  Crypto: ["copies", "b88f0562fde06a47"], File: ["copies", "a42ff9bd3cb8ef1a"],
  FormData: ["copies", "400fac0154e5979e"], MessageChannel: ["copies", "8651f22b4db61c4f"],
  MessagePort: ["copies", "5bd73f53d6f98b6a"], Request: ["copies", "ea39f525baf8e6b1"],
  Response: ["copies", "f2baac3ab49b2407"], SubtleCrypto: ["copies", "680ce954c1bc9178"],
  TextDecoder: ["copies", "57e11afcf06702fc"], crypto: ["copies", "5b9b4a5c1e5a30af"],
  structuredClone: ["copies", "40fa8596080b3904"],
  ReadableByteStreamController: ["view-only", "018f2ce274553943"], ReadableStream: ["view-only", "bb7b68c0f8d77a23"],
  ReadableStreamBYOBReader: ["view-only", "24f64067601ebbe8"],
  ReadableStreamBYOBRequest: ["view-only", "10c9442b7712935f"],
  ReadableStreamDefaultController: ["view-only", "f340a7e2ed8c5ab8"],
  ReadableStreamDefaultReader: ["view-only", "24f64067601ebbe8"],
  TextDecoderStream: ["view-only", "41054d0436e53872"], TransformStream: ["view-only", "246f9a79077aa6bc"],
  TransformStreamDefaultController: ["view-only", "86ed549894ce820b"],
  WritableStream: ["view-only", "45b5aa9e8e9e6ca4"],
  WritableStreamDefaultController: ["view-only", "d86d281834dcfb12"],
  WritableStreamDefaultWriter: ["view-only", "69d4a725730460a4"],
  AbortController: ["none", "781fb6b81a2c8a0e"], AbortSignal: ["none", "9f1650707315a313"],
  AggregateError: ["none", "a3a5ce7840b58a40"], Array: ["none", "f27abafba887a4a7"],
  ArrayBuffer: ["none", "eea1e22038c2ea49"], AsyncDisposableStack: ["none", "b0abe6cd15045374"],
  BigInt: ["none", "ce9f8c3f2c8920ee"], BigInt64Array: ["none", "bc8fe755dacbc30c"],
  BigUint64Array: ["none", "bc8fe755dacbc30c"], Boolean: ["none", "906837b3abbd546c"],
  ByteLengthQueuingStrategy: ["none", "c298feeee67c801c"], CloseEvent: ["none", "650aeca476a6aafd"],
  CountQueuingStrategy: ["none", "c298feeee67c801c"], CryptoKey: ["none", "31ed175078a594cd"],
  CustomEvent: ["none", "6078bf90cf593696"], DOMException: ["none", "e1e581f47c786b49"],
  DataView: ["none", "5d43e55f243477ad"], Date: ["none", "59fdda2db75e3f69"],
  DisposableStack: ["none", "8c54becd8b1804cf"], Error: ["none", "75fa401a25e599e9"],
  EvalError: ["none", "a3a5ce7840b58a40"], Event: ["none", "84d6d291736f7749"],
  EventTarget: ["none", "8e8d7215c94cfce4"], Float16Array: ["none", "bc8fe755dacbc30c"],
  Float32Array: ["none", "bc8fe755dacbc30c"], Float64Array: ["none", "bc8fe755dacbc30c"],
  Function: ["none", "630d1c9e4de6115c"], Headers: ["none", "46b7bd2abfe90bd0"], Infinity: ["none", "number"],
  Int16Array: ["none", "bc8fe755dacbc30c"], Int32Array: ["none", "bc8fe755dacbc30c"],
  Int8Array: ["none", "bc8fe755dacbc30c"], Intl: ["none", "016f8f96143d44bc"],
  Iterator: ["none", "7bac2d7122097580"], JSON: ["none", "d23ea29f413ab9d0"], Map: ["none", "7d0b39d76da6a36d"],
  Math: ["none", "0e5fe513050cf734"], MessageEvent: ["none", "fc2422e1cab5c222"], NaN: ["none", "number"],
  Navigator: ["none", "3759ad5e2ef432a0"], Number: ["none", "e012619f6140d891"],
  Object: ["none", "92cc363c29c99415"], Promise: ["none", "de964d3be1c6767f"], Proxy: ["none", "92472944b439fdb2"],
  RangeError: ["none", "a3a5ce7840b58a40"], ReferenceError: ["none", "a3a5ce7840b58a40"],
  Reflect: ["none", "d8a215feab2f91ed"], RegExp: ["none", "9abd51260c4a8d2a"], Set: ["none", "21073b8fa82fe76a"],
  String: ["none", "cd4696b46297544a"], SuppressedError: ["none", "a3a5ce7840b58a40"],
  Symbol: ["none", "ef33d9d6808b72cf"], SyntaxError: ["none", "a3a5ce7840b58a40"],
  TextEncoder: ["none", "25632ae5c9b477aa"], TextEncoderStream: ["none", "8dea9fc7be33b0ed"],
  TypeError: ["none", "a3a5ce7840b58a40"], URIError: ["none", "a3a5ce7840b58a40"], URL: ["none", "2d385fcd29be3cd3"],
  URLPattern: ["none", "6fbe98b15ddd5c22"], URLSearchParams: ["none", "1c32205a7f9d5c1e"],
  Uint16Array: ["none", "bc8fe755dacbc30c"], Uint32Array: ["none", "bc8fe755dacbc30c"],
  Uint8Array: ["none", "bc8fe755dacbc30c"], Uint8ClampedArray: ["none", "bc8fe755dacbc30c"],
  WeakMap: ["none", "2e2abfc4a216cb8c"], WeakSet: ["none", "566df9f0ee193293"], atob: ["none", "40fa8596080b3904"],
  btoa: ["none", "40fa8596080b3904"], clearImmediate: ["none", "429fc5f59829fa98"],
  clearInterval: ["none", "40fa8596080b3904"], clearTimeout: ["none", "40fa8596080b3904"],
  console: ["none", "7c78f67674b52d78", "5492cc632ba1cdbf"], decodeURI: ["none", "429fc5f59829fa98"],
  decodeURIComponent: ["none", "429fc5f59829fa98"], encodeURI: ["none", "429fc5f59829fa98"],
  encodeURIComponent: ["none", "429fc5f59829fa98"], escape: ["none", "429fc5f59829fa98"],
  eval: ["none", "429fc5f59829fa98"], global: ["none", ""], globalThis: ["none", ""],
  isFinite: ["none", "429fc5f59829fa98"], isNaN: ["none", "429fc5f59829fa98"],
  parseFloat: ["none", "429fc5f59829fa98"], parseInt: ["none", "429fc5f59829fa98"],
  performance: ["none", "e3b6ef54f6b0b6f9"], queueMicrotask: ["none", "40fa8596080b3904"],
  setImmediate: ["none", "429fc5f59829fa98"], setInterval: ["none", "429fc5f59829fa98"],
  setTimeout: ["none", "429fc5f59829fa98"], undefined: ["none", "undefined"], unescape: ["none", "429fc5f59829fa98"],
}));
export type GlobalClass = "copies" | "view-only" | "none";
const SELF_NAMES: readonly string[] = freeze(["globalThis", "global"]);

/** The table as a record with no prototype, so no name an edition could add to Object.prototype reads as classed. */
function classes(table: Record<string, readonly [GlobalClass, ...string[]]>): Record<string, readonly [GlobalClass, ...string[]]> {
  const out = { __proto__: null } as unknown as Record<string, readonly [GlobalClass, ...string[]]>;
  const keys = ownKeys(table);
  for (let i = 0; i < keys.length; i++) out[keys[i] as string] = freeze(table[keys[i] as string] as readonly [GlobalClass, ...string[]]);
  return out;
}
const sortOwn = Array.prototype.sort;
const joinOwn = Array.prototype.join;

/** The own keys of an object, as names: a symbol by its description. */
function keyNames(o: object, into: string[]): void {
  const keys = ownKeys(o);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i] as string | symbol;
    into[into.length] = typeof k === "symbol" ? `@@${k.description ?? ""}` : k;
  }
}

/** NODE-13: a fingerprint of a global's members: its own keys, and those of its `prototype` (a constructor) or of its
 *  prototype (an instance), sorted, as the first 16 hex of their SHA-256. An accessor binding is fingerprinted by kind. */
export function globalMembers(name: string): string {
  const d = getOwnPropertyDescriptor(globalThis, name);
  if (d === undefined) return "absent";
  if (!hasOwn(d, "value")) return "accessor";
  const value: unknown = d.value;
  if ((typeof value !== "object" && typeof value !== "function") || value === null) return typeof value;
  const names: string[] = [];
  keyNames(value, names);
  names[names.length] = "|";
  const below: unknown = typeof value === "function" ? (getOwnPropertyDescriptor(value, "prototype")?.value as unknown) : getPrototypeOf(value);
  if ((typeof below === "object" || typeof below === "function") && below !== null) keyNames(below, names);
  applyOwn(sortOwn as (...a: unknown[]) => unknown, names, []);
  return createHash("sha256").update(applyOwn(joinOwn as (...a: unknown[]) => unknown, names, [","]) as string).digest("hex").slice(0, 16);
}

/**
 * NODE-3 (CSR-WO-3004a round 2, FEEDBACK F115): the globals GLOBAL_CLASSES classes that make no instance of their own
 * to sweep, each with why. Every other classed name has instances in permittedInstances, so a name GLOBAL_CLASSES
 * gains is in one table or the other (test/node/lockdown.test.ts holds the two to cover it exactly).
 */
export const NO_INSTANCE: Readonly<Record<string, string>> = freeze({
  __proto__: null,
  Infinity: "a number",
  NaN: "a number",
  undefined: "undefined",
  JSON: "a namespace, frozen as a root",
  Math: "a namespace, frozen as a root",
  Reflect: "a namespace, frozen as a root",
  global: "the global object",
  globalThis: "the global object",
  Navigator: "its constructor refuses every call, and the lockdown deletes navigator",
  atob: "a function", btoa: "a function", clearImmediate: "a function", clearInterval: "a function", clearTimeout: "a function",
  decodeURI: "a function", decodeURIComponent: "a function", encodeURI: "a function", encodeURIComponent: "a function", escape: "a function",
  eval: "a function", isFinite: "a function", isNaN: "a function", parseFloat: "a function", parseInt: "a function",
  queueMicrotask: "a function", setImmediate: "a function", setInterval: "a function", setTimeout: "a function",
  structuredClone: "a function", unescape: "a function",
} as unknown as Record<string, string>);

/** NODE-3 (round 2, F115): one or more instances of each classed global's class, and objects its methods answer, built
 *  as edition code could build them: the sweep's starting points. Nothing here dials, listens, reads a file or keeps
 *  the process alive (the ports are closed, the pending read settled). */
export async function permittedInstances(): Promise<Record<string, unknown[]>> {
  const g = globalThis as unknown as Record<string, new (...a: unknown[]) => Record<string, (...a: unknown[]) => unknown>>;
  const make = (name: string, ...args: unknown[]): Record<string, (...a: unknown[]) => unknown> => new (g[name] as new (...a: unknown[]) => Record<string, (...a: unknown[]) => unknown>)(...args);
  const call = (o: unknown, m: string, ...args: unknown[]): unknown => applyOwn((o as Record<string, (...a: unknown[]) => unknown>)[m] as (...a: unknown[]) => unknown, o, args);
  const out = { __proto__: null } as unknown as Record<string, unknown[]>;
  const put = (name: string, ...values: unknown[]): void => {
    out[name] = values;
  };
  const blob = make("Blob", ["x"]);
  put("Blob", blob, call(blob, "stream"), call(blob, "slice", 0, 1));
  put("File", make("File", ["x"], "f"));
  const form = make("FormData");
  call(form, "append", "a", "b");
  put("FormData", form, call(form, "entries"));
  const channel = make("MessageChannel");
  put("MessageChannel", channel);
  put("MessagePort", channel["port1"], channel["port2"]);
  const request = make("Request", "http://x.invalid/", { method: "POST", body: "x" });
  put("Request", request, request["body"], request["headers"], request["signal"]);
  const response = make("Response", "x");
  put("Response", response, response["body"], response["headers"]);
  put("TextDecoder", make("TextDecoder"));
  put("TextEncoder", make("TextEncoder"));
  let defaultController: unknown;
  const stream = make("ReadableStream", { start: (c: unknown) => void (defaultController = c) });
  put("ReadableStream", stream, call(make("ReadableStream"), "values"), (call(make("ReadableStream"), "tee") as unknown[])[0]);
  put("ReadableStreamDefaultReader", call(stream, "getReader"));
  put("ReadableStreamDefaultController", defaultController);
  let byteController: Record<string, unknown> | undefined;
  const bytes = make("ReadableStream", { type: "bytes", start: (c: Record<string, unknown>) => void (byteController = c) });
  const byob = call(bytes, "getReader", { mode: "byob" });
  const read = call(byob, "read", new Uint8Array(4)) as Promise<unknown>;
  const byobRequest = byteController?.["byobRequest"];
  put("ReadableByteStreamController", byteController);
  put("ReadableStreamBYOBReader", byob);
  put("ReadableStreamBYOBRequest", byobRequest);
  call(byteController, "close");
  call(byobRequest, "respond", 0);
  await read.then(() => undefined, () => undefined);
  put("TextDecoderStream", make("TextDecoderStream"));
  put("TextEncoderStream", make("TextEncoderStream"));
  let transformController: unknown;
  const transform = make("TransformStream", { start: (c: unknown) => void (transformController = c) });
  put("TransformStream", transform, transform["readable"], transform["writable"]);
  put("TransformStreamDefaultController", transformController);
  let writableController: unknown;
  const writable = make("WritableStream", { start: (c: unknown) => void (writableController = c) });
  put("WritableStream", writable);
  put("WritableStreamDefaultController", writableController);
  put("WritableStreamDefaultWriter", call(writable, "getWriter"));
  const abort = make("AbortController");
  put("AbortController", abort);
  put("AbortSignal", abort["signal"], call(g["AbortSignal"], "any", [abort["signal"]]), call(g["AbortSignal"], "abort"));
  const errors = ["Error", "EvalError", "RangeError", "ReferenceError", "SyntaxError", "TypeError", "URIError", "DOMException"];
  for (let i = 0; i < errors.length; i++) put(errors[i] as string, make(errors[i] as string, "m"));
  put("AggregateError", make("AggregateError", [], "m"));
  put("SuppressedError", make("SuppressedError", 1, 2, "m"));
  put("DisposableStack", make("DisposableStack"));
  put("AsyncDisposableStack", make("AsyncDisposableStack"));
  put("ByteLengthQueuingStrategy", make("ByteLengthQueuingStrategy", { highWaterMark: 1 }));
  put("CountQueuingStrategy", make("CountQueuingStrategy", { highWaterMark: 1 }));
  const subtle = crypto.subtle;
  put("CryptoKey", await subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, true, ["sign"]), (await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])).privateKey, await subtle.generateKey({ name: "AES-GCM", length: 128 }, true, ["encrypt"]));
  put("Crypto", crypto);
  put("crypto", crypto);
  put("SubtleCrypto", subtle);
  const events = ["Event", "CustomEvent", "MessageEvent", "CloseEvent"];
  for (let i = 0; i < events.length; i++) put(events[i] as string, make(events[i] as string, "e"));
  put("EventTarget", make("EventTarget"));
  const headers = make("Headers", { a: "b" });
  put("Headers", headers, call(headers, "entries"));
  const url = make("URL", "http://x.invalid/?a=b");
  put("URL", url, url["searchParams"]);
  const params = make("URLSearchParams", "a=b");
  put("URLSearchParams", params, call(params, "entries"));
  const pattern = make("URLPattern", { pathname: "/a" });
  put("URLPattern", pattern, call(pattern, "exec", "http://x.invalid/a"));
  put("Buffer", Buffer.from("x"), Buffer.from("x").entries());
  const map = new Map([[1, 2]]);
  const set = new Set([1]);
  put("Map", map, map.entries());
  put("Set", set, set.values());
  put("WeakMap", new WeakMap());
  put("WeakSet", new WeakSet());
  put("Promise", PromiseOwn.resolve(1));
  put("Proxy", new Proxy({}, {}));
  put("RegExp", /a/g, "a".matchAll(/a/g));
  put("String", make("String", "a"));
  put("Number", make("Number", 1));
  put("Boolean", make("Boolean", true));
  put("Symbol", Symbol("s"));
  put("BigInt", 1n);
  put("Date", new Date(0));
  const memory = new ArrayBuffer(8);
  put("ArrayBuffer", memory, make("ArrayBuffer", 8, { maxByteLength: 16 }));
  put("DataView", new DataView(memory));
  const typed = ["BigInt64Array", "BigUint64Array", "Float16Array", "Float32Array", "Float64Array", "Int16Array", "Int32Array", "Int8Array", "Uint16Array", "Uint32Array", "Uint8Array", "Uint8ClampedArray"];
  for (let i = 0; i < typed.length; i++) {
    const t = make(typed[i] as string, 1);
    put(typed[i] as string, t, call(t, "entries"));
  }
  put("Array", [1], [1].entries());
  put("Function", function named(): void {}, async (): Promise<void> => {}, function* generator(): Generator<number> {
    yield 1;
  });
  put("Object", {});
  put("Iterator", call(g["Iterator"], "from", [1]));
  const intl = Intl as unknown as Record<string, new (...a: unknown[]) => Record<string, (...a: unknown[]) => unknown>>;
  const segmenter = new (intl["Segmenter"] as new (...a: unknown[]) => Record<string, (...a: unknown[]) => unknown>)("en", { granularity: "word" });
  const segments = call(segmenter, "segment", "a b") as Record<PropertyKey, unknown>;
  const fromIntl: unknown[] = [segmenter, segments, applyOwn(segments[Symbol.iterator] as () => unknown, segments, []), call(segments, "containing", 0)];
  const constructors = ["Collator", "NumberFormat", "DateTimeFormat", "PluralRules", "RelativeTimeFormat", "ListFormat", "DurationFormat"];
  for (let i = 0; i < constructors.length; i++) {
    const C = intl[constructors[i] as string];
    if (typeof C === "function") fromIntl[fromIntl.length] = new C("en");
  }
  fromIntl[fromIntl.length] = new (intl["DisplayNames"] as new (...a: unknown[]) => unknown)("en", { type: "region" });
  fromIntl[fromIntl.length] = new (intl["Locale"] as new (...a: unknown[]) => unknown)("en");
  put("Intl", ...fromIntl);
  put("console", globalThis.console);
  put("performance", performance);
  call(channel["port1"], "close");
  call(channel["port2"], "close");
  return out;
}

/** NODE-3 (round 2, F115): every prototype reachable from `made`: each instance's prototype chain, its own data values,
 *  and what each getter on its chain answers it, to a depth of four. Getters only, never a method: what a method
 *  answers is in the recipes above, or not swept (a stated limit). */
export function instancePrototypes(made: Record<string, unknown[]>): object[] {
  const prototypes: object[] = [];
  const isPrototype = new Set<object>();
  const seen = new Set<object>();
  const names = ownKeys(made);
  for (let n = 0; n < names.length; n++) {
    const values = made[names[n] as string] as unknown[];
    const pending: [object, number][] = [];
    for (let i = 0; i < values.length; i++) if (isObjectLike(values[i])) pending[pending.length] = [values[i] as object, 0];
    for (let i = 0; i < pending.length; i++) {
      const [o, depth] = pending[i] as [object, number];
      if (seen.has(o) || depth > 4) continue;
      seen.add(o);
      for (let p = getPrototypeOf(o) as object | null; p !== null; p = getPrototypeOf(p) as object | null) {
        if (!isPrototype.has(p)) {
          isPrototype.add(p);
          prototypes[prototypes.length] = p;
        }
        const keys = ownKeys(p);
        for (let k = 0; k < keys.length; k++) {
          const getter: unknown = (getOwnPropertyDescriptor(p, keys[k] as PropertyKey) as { get?: unknown } | undefined)?.get;
          if (typeof getter !== "function") continue;
          try {
            const v: unknown = applyOwn(getter as () => unknown, o, []);
            if (isObjectLike(v)) pending[pending.length] = [v, depth + 1];
          } catch {
            // A getter that refuses this receiver answers nothing to sweep.
          }
        }
      }
      const own = ownKeys(o);
      for (let k = 0; k < own.length; k++) {
        const d = getOwnPropertyDescriptor(o, own[k] as PropertyKey);
        if (d !== undefined && hasOwn(d, "value") && isObjectLike(d.value)) pending[pending.length] = [d.value, depth + 1];
      }
    }
  }
  return prototypes;
}

/** NODE-13: every name the global object holds that GLOBAL_CLASSES does not class as it is, with why. */
export function unclassedGlobals(): string[] {
  const out: string[] = [];
  const keys = ownKeys(globalThis);
  for (let i = 0; i < keys.length; i++) {
    const name = keys[i];
    if (typeof name !== "string") continue;
    if (!hasOwn(GLOBAL_CLASSES, name)) {
      out[out.length] = `${name} (not classed)`;
      continue;
    }
    if (name === SELF_NAMES[0] || name === SELF_NAMES[1]) {
      const d = getOwnPropertyDescriptor(globalThis, name);
      if (d === undefined || !hasOwn(d, "value") || d.value !== globalThis) out[out.length] = `${name} (not the global object)`;
      continue;
    }
    const members = globalMembers(name);
    const entry = GLOBAL_CLASSES[name] as readonly [GlobalClass, ...string[]];
    let known = false;
    for (let j = 1; j < entry.length; j++) if (entry[j] === members) known = true;
    if (!known) out[out.length] = `${name} (members ${members}, classed with ${entry[1] as string})`;
  }
  // A bare name resolves through the global object's prototypes too: each one before Object.prototype (a frozen
  // intrinsic, the language's) holds nothing but its constructor.
  for (let p: unknown = getPrototypeOf(globalThis); p !== null && p !== Object.prototype; p = getPrototypeOf(p)) {
    const inherited = ownKeys(p as object);
    for (let i = 0; i < inherited.length; i++) {
      const name = inherited[i] as string | symbol;
      if (name !== "constructor") out[out.length] = `${typeof name === "symbol" ? `@@${name.description ?? ""}` : name} (on a prototype of the global object)`;
    }
  }
  return out;
}

function removeDetaching(): void {
  for (let i = 0; i < DETACHING_METHODS.length; i++) {
    try {
      delete arrayBufferPrototype[DETACHING_METHODS[i] as string];
    } catch {
      // One fixed before the node ran: refused by verifyLockdown.
    }
  }
  const g = globalThis as Record<string, unknown>;
  for (let i = 0; i < UNCOPIED_BYTE_GLOBALS.length; i++) {
    try {
      delete g[UNCOPIED_BYTE_GLOBALS[i] as string];
    } catch {
      // A binding fixed before the node ran: refused by verifyLockdown.
    }
  }
}

/**
 * NODE-3 (CSR-WO-3004 R11, FEEDBACK F86): the legacy match statics, process-wide state every regular expression's match
 * writes and any code reads back (the last match and its parts, through `/x/.constructor` with no name at all). Each is
 * an accessor on the constructor; measured on Node 24.21 there are 19 (`input` and `$_`, `lastMatch` and `$&`,
 * `lastParen` and `$+`, `leftContext` and `` $` ``, `rightContext` and `$'`, `$1` to `$9`), each configurable, and no
 * file of the core or of its tree reads one. Every own accessor of the constructor but the species getter is deleted,
 * before the freeze; one a later Node adds is deleted too.
 */
function removeLegacyStatics(): void {
  const keys = ownKeys(RegExpOwn);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i] as PropertyKey;
    const d = getOwnPropertyDescriptor(RegExpOwn, key);
    if (key === speciesKey || d === undefined || hasOwn(d, "value")) continue;
    try {
      delete (RegExpOwn as Record<PropertyKey, unknown>)[key];
    } catch {
      // One made non-configurable before the node ran: refused by verifyLockdown.
    }
  }
}

/** NODE-3: the constructor's own accessors but the species getter, by name: none once the lockdown has run. */
function legacyStatics(): string[] {
  const left: string[] = [];
  const keys = ownKeys(RegExpOwn);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i] as PropertyKey;
    const d = getOwnPropertyDescriptor(RegExpOwn, key);
    if (key !== speciesKey && d !== undefined && !hasOwn(d, "value")) left[left.length] = String(key);
  }
  return left;
}

/**
 * NODE-3 (CSR-WO-3004 R12-2, FEEDBACK F96): the globals the lockdown deletes so that it holds without the supply
 * boundary's rules. `process` hands out every built-in module (`getBuiltinModule`) with no import for the load hook to
 * judge; every core module imports node:process instead, and Node's own modules hold their own reference. The others are
 * process-wide state no edition needs and the permitted list does not name: memory shared between threads and a blocking
 * wait (`SharedArrayBuffer`, `Atomics`), code compiled from bytes (`WebAssembly`), a channel to every thread by name
 * (`BroadcastChannel`), the process-wide lock manager (`navigator`), and garbage-collection timing (`WeakRef`,
 * `FinalizationRegistry`). Measured on Node 24.21: each is a configurable own binding of the global object.
 */
export const PROCESS_GLOBALS: readonly string[] = freeze(["process", "SharedArrayBuffer", "Atomics", "WebAssembly", "BroadcastChannel", "navigator", "WeakRef", "FinalizationRegistry"]);
/** The same names, for the walk, which skips one a process fixed before the lockdown could delete it: the check then
 *  refuses that process by the name, where freezing `process` would fail on what it holds. */
const PROCESS_GLOBAL_SET: ReadonlySet<string> = new Set(PROCESS_GLOBALS);

/** NODE-3 (R12-2): what a symbol-keyed binding of the global object holds once the lockdown has run. */
const INERT: object = freeze({ __proto__: null });
const toStringTagKey: symbol = Symbol.toStringTag;

/** NODE-3 (R12-2): deletes PROCESS_GLOBALS, before the walk, which then never reaches them. */
function removeProcessGlobals(): void {
  const g = globalThis as Record<string, unknown>;
  for (let i = 0; i < PROCESS_GLOBALS.length; i++) {
    try {
      delete g[PROCESS_GLOBALS[i] as string];
    } catch {
      // A binding fixed before the node ran: refused by verifyLockdown.
    }
  }
}

/**
 * NODE-11 (R12-2, FEEDBACK F67): the global object's symbol-keyed bindings, which the name walk never reads. Measured on
 * Node 24.21 there are two besides the tag, each the dispatcher `fetch` used (an agent that opens connections), each
 * non-configurable and writable. Each is deleted where it can be, and otherwise made to hold an inert object, fixed.
 */
function closeSymbolBindings(): void {
  const keys = ownKeys(globalThis);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (typeof key !== "symbol" || key === toStringTagKey) continue;
    const d = getOwnPropertyDescriptor(globalThis, key);
    try {
      if (d?.configurable === true) delete (globalThis as Record<symbol, unknown>)[key];
      else if (d !== undefined && hasOwn(d, "value") && d.writable === true) defineProperty(globalThis, key, { __proto__: null, value: INERT, writable: false } as PropertyDescriptor);
    } catch {
      // Refused by verifyLockdown.
    }
  }
}

/** NODE-11 (R12-2): the global object's symbol-keyed bindings but the tag that hold anything but the inert object, fixed. */
function openSymbolBindings(): string[] {
  const left: string[] = [];
  const keys = ownKeys(globalThis);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (typeof key !== "symbol" || key === toStringTagKey) continue;
    const d = getOwnPropertyDescriptor(globalThis, key);
    if (d === undefined || !hasOwn(d, "value") || d.value !== INERT || d.writable !== false || d.configurable !== false) left[left.length] = String(key);
  }
  return left;
}

/** Removes the timeline globals and puts the clock in place of `performance`, before fixGlobals fixes the binding. */
function reduceTimeline(): void {
  const g = globalThis as Record<string, unknown>;
  for (let i = 0; i < TIMELINE_GLOBALS.length; i++) {
    try {
      delete g[TIMELINE_GLOBALS[i] as string];
    } catch {
      // A binding fixed before the node ran: refused by verifyLockdown.
    }
  }
  try {
    defineProperty(g, "performance", { __proto__: null, value: clockFacade, writable: true, enumerable: getOwnPropertyDescriptor(g, "performance")?.enumerable === true, configurable: true } as PropertyDescriptor);
  } catch {
    // Refused by verifyLockdown.
  }
}

/** F20 (R2-6): the functions the formatter hands every custom inspection as `options.stylize`, one per colour mode,
 *  shared by every caller: reached by asking once in each mode, so the walk freezes them. */
function inspectStylizers(): object[] {
  const out: object[] = [];
  const asking = { [inspect.custom]: (_depth: unknown, options: { stylize?: unknown }): string => {
    if (typeof options.stylize === "function") out[out.length] = options.stylize;
    return "";
  } };
  inspect(asking);
  inspect(asking, { colors: true });
  return out;
}

/**
 * NODE-6 (CSR-WO-3004 R1-5): the formatter (`node:util`'s `inspect`) reaches edition code without an import. It is
 * frozen with what it holds, and so are its default options, behind an accessor the walk does not follow, so no edition
 * changes how the process formats values.
 */
function inspectOptions(): object {
  return (getOwnPropertyDescriptor(inspect, "defaultOptions")?.get as () => object)();
}

/** The global bindings that are not frozen: the global object itself (no edition can name it, and Node defines on it),
 *  and `console`, which is replaced by a facade. `process` is deleted (R12-2). */
const UNFROZEN_GLOBALS: ReadonlySet<string> = new Set(["globalThis", "global", "console"]);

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

/**
 * NODE-3 (CSR-WO-3004a round 2, FEEDBACK F114): the stream handles' prototypes, which every connection, pipe and
 * terminal of the process shares: a live handle that reached edition code could otherwise replace a read or a write
 * for all of them. The TCP chain comes from a connection asked for and destroyed in the same turn, before Node dials
 * (it dials on the next tick; measured with a counting loopback listener: none). Its bases (the stream wrap, the
 * handle wrap and the async wrap) are the pipe's and the terminal's too. A pipe's own comes from a connection to a path
 * that is no string: Node makes the pipe handle, then refuses the path before any socket is made (measured with
 * strace: no socket, connect or bind call, with and without the permission model). A terminal's own prototype comes
 * from standard output or error where one is a terminal; where neither is, it is not reached (a stated limit: no
 * terminal handle can be made without one).
 */
export function streamHandlePrototypes(): object[] {
  const out: object[] = [];
  const add = (handle: unknown): void => {
    for (let p = isObjectLike(handle) ? (getPrototypeOf(handle) as object | null) : null; p !== null && p !== Object.prototype; p = getPrototypeOf(p) as object | null) {
      let held = false;
      for (let i = 0; i < out.length; i++) if (out[i] === p) held = true;
      if (!held) out[out.length] = p;
    }
  };
  const probe = new Socket() as unknown as { connect: (o: { port: number; host: string }) => unknown; destroy: () => unknown; _handle: unknown };
  probe.connect({ port: 9, host: "127.0.0.1" });
  const tcp = probe._handle;
  probe.destroy();
  add(tcp);
  const pipeProbe = new Socket() as unknown as { connect: (o: { path: unknown }) => unknown; destroy: () => unknown; _handle: unknown };
  try {
    pipeProbe.connect({ path: 1 });
  } catch {
    // ERR_INVALID_ARG_TYPE, thrown once the pipe handle exists: what the probe is for.
  }
  const pipe = pipeProbe._handle;
  pipeProbe.destroy();
  add(pipe);
  add((processModule.stdout as unknown as { _handle?: unknown })._handle);
  add((processModule.stderr as unknown as { _handle?: unknown })._handle);
  return out;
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
  // NODE-3 (CSR-WO-3004a R13-2): a stat result's prototype and the base it shares with the big-integer one, and a
  // directory entry's, which every check of a file's type in the process reads through; and the core's errors a handler
  // is handed (containment/RULES.md SYS-21), whose classes the core already froze at load.
  const statPrototypes: object[] = [Stats.prototype, getPrototypeOf(Stats.prototype) as object, getPrototypeOf(lstatSync(here, { bigint: true })) as object, Dirent.prototype];
  const handedErrors: object[] = [...CAGE_ERRORS, ServiceRefusal];
  // The two built-in modules an edition may import (the supply boundary's ALLOWED_BUILTINS): their module objects are
  // shared with the core, and Node's own join and relative call members of the path object (measured).
  const modules: object[] = [pathModule, pathModule.posix, pathModule.win32, urlModule, inspect, inspectOptions(), ...inspectStylizers()];
  const constructors: object[] = [
    EventEmitter, ChildProcess, AsyncLocalStorage, AsyncResource, Stream, Readable, Writable, Duplex, Transform, PassThrough,
    Buffer, URL, URLSearchParams, AbortController, AbortSignal, EventTarget, Event, Socket, NetServer, HttpServer, IncomingMessage,
    OutgoingMessage, ServerResponse, Worker,
  ];
  const prototypes: object[] = [getPrototypeOf(timeout) as object, getPrototypeOf(immediate) as object, fileHandlePrototype, dirPrototype, channelPrototype, ...statPrototypes, ...streamPrototypes()];
  if (handle !== null && handle !== undefined) prototypes[prototypes.length] = getPrototypeOf(handle) as object;
  for (let i = 0; i < constructors.length; i++) {
    const c = constructors[i] as { prototype?: unknown };
    if (isObjectLike(c.prototype)) prototypes[prototypes.length] = c.prototype;
  }
  return { prototypes, roots: [...modules, ...constructors, ...prototypes, ...handedErrors] };
}

function intrinsicRoots(): { prototypes: object[]; roots: object[] } {
  const g = globalThis as Record<string, unknown>;
  const roots: object[] = [];
  const prototypes: object[] = [];
  const names = globalNames();
  for (let i = 0; i < names.length; i++) {
    if (UNFROZEN_GLOBALS.has(names[i] as string) || PROCESS_GLOBAL_SET.has(names[i] as string)) continue;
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
    removeDetaching();
    removeLegacyStatics();
    removeProcessGlobals();
    const intrinsics = intrinsicRoots();
    const node = await nodeRoots();
    // NODE-3 (round 2, F115): the prototypes only instances of the permitted globals' classes lead to.
    const reached = instancePrototypes(await permittedInstances());
    for (let i = 0; i < intrinsics.prototypes.length; i++) enableOverrides(intrinsics.prototypes[i] as object);
    for (let i = 0; i < node.prototypes.length; i++) enableOverrides(node.prototypes[i] as object);
    for (let i = 0; i < intrinsics.roots.length; i++) deepFreeze(intrinsics.roots[i]);
    for (let i = 0; i < node.roots.length; i++) deepFreeze(node.roots[i]);
    for (let i = 0; i < reached.length; i++) {
      enableOverrides(reached[i] as object);
      deepFreeze(reached[i]);
    }
    freezeHandedOut(intrinsics.roots);
    deepFreeze(timerFacade);
    // F20 (R2-6): the methods all timer handles share, frozen with what they hold.
    deepFreeze(timeoutHandleMethods);
    deepFreeze(immediateHandleMethods);
    installTimerFacade();
    reduceTimeline();
    removeNetwork();
    closeSymbolBindings();
    defineProperty(globalThis, "console", { __proto__: null, value: consoleFacade(consoleOwn), writable: true, enumerable: false, configurable: true } as PropertyDescriptor);
    const globals = fixGlobals(globalNames());
    holdModuleKinds();
    kindsHeld = await moduleKindsRefused();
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
    // NODE-3 (R13-2): what the cage's type checks read through, and the core's errors a handler is handed.
    sample("fs.Stats.prototype", Stats.prototype), sample("StatsBase.prototype", getPrototypeOf(Stats.prototype)), sample("fs.Dirent.prototype", Dirent.prototype),
    ...CAGE_ERRORS.map((c) => sample(c.name, c)), sample("ServiceRefusal", ServiceRefusal),
  ];
  for (let i = 0; i < samples.length; i++) {
    const [name, obj] = samples[i] as [string, object];
    if (!isLocked(obj)) throw new LockdownError(`${name} is not frozen (node/RULES.md NODE-3)`);
  }
  // NODE-3 (round 2, F114): the stream handles' prototypes, each frozen, and the TCP chain's three bases among them.
  // belt-and-suspenders: Node 24.21 always gives the TCP chain's four (measured, node/lockdown.test.ts); this refuses a
  // Node whose connection asked for and destroyed gives no handle, rather than freezing nothing unseen.
  if (streamHandles.length < 4) throw new LockdownError("the stream handles' prototypes were not reached: a live handle could replace every connection's reads and writes (node/RULES.md NODE-3)");
  for (let i = 0; i < streamHandles.length; i++) {
    const p = streamHandles[i] as object;
    if (!isLocked(p)) throw new LockdownError(`a stream handle's prototype (${String((p as { constructor?: { name?: unknown } }).constructor?.name)}) is not frozen: a live handle could replace every connection's reads and writes (node/RULES.md NODE-3)`);
  }
  const statics = legacyStatics();
  if (statics.length > 0) throw new LockdownError(`RegExp still holds ${statics.slice(0, 4).join(", ")}: every regular expression's match would be readable by an edition, the core's own included (node/RULES.md NODE-3)`);
  for (let i = 0; i < UNCOPIED_BYTE_GLOBALS.length; i++) if ((UNCOPIED_BYTE_GLOBALS[i] as string) in globalThis) throw new LockdownError(`the global ${UNCOPIED_BYTE_GLOBALS[i] as string} is still defined: edition code could free memory under native work it handed bytes to (node/RULES.md NODE-13)`);
  for (let i = 0; i < DETACHING_METHODS.length; i++) if ((DETACHING_METHODS[i] as string) in arrayBufferPrototype) throw new LockdownError(`ArrayBuffer.prototype.${DETACHING_METHODS[i] as string} is still defined: edition code could free memory under work the core handed Node (node/RULES.md NODE-13)`);
  if (!bufferReuseClosed()) throw new LockdownError("a built-in can still hand out memory an earlier call used: the buffer pool is on or an unsafe allocation is not cleared (node/RULES.md NODE-4)");
  for (let i = 0; i < TIMER_GLOBALS.length; i++) {
    const name = TIMER_GLOBALS[i] as (typeof TIMER_GLOBALS)[number];
    if ((globalThis as Record<string, unknown>)[name] !== timerFacade[name]) throw new LockdownError(`the global ${name} is not the timer facade: an edition could reach a timer it did not create (node/RULES.md NODE-5)`);
  }
  if (!isLocked(inspect) || !isLocked(inspectOptions())) throw new LockdownError("node:util's inspect or its default options are not frozen (node/RULES.md NODE-6)");
  if (!kindsHeld) throw new LockdownError("the module kinds are not held: a module the supply boundary does not model could load after the lockdown (node/RULES.md NODE-7)");
  for (let i = 0; i < TIMELINE_GLOBALS.length; i++) if (hasOwn(globalThis, TIMELINE_GLOBALS[i] as string)) throw new LockdownError(`the global ${TIMELINE_GLOBALS[i] as string} is still defined: an edition could read the process-wide timeline (node/RULES.md NODE-8)`);
  // NODE-3 (R12-2): by `in`, so a name an earlier module put on a prototype of the global object is found too.
  for (let i = 0; i < PROCESS_GLOBALS.length; i++) if ((PROCESS_GLOBALS[i] as string) in globalThis) throw new LockdownError(`the global ${PROCESS_GLOBALS[i] as string} is still defined: edition code could reach the process or process-wide state without importing anything (node/RULES.md NODE-3)`);
  const symbols = openSymbolBindings();
  if (symbols.length > 0) throw new LockdownError(`the global object still holds ${symbols.slice(0, 4).join(", ")}: an edition that reaches it could open a connection outside its cage (node/RULES.md NODE-11)`);
  // NODE-11: by `in`, so a name an earlier module put on a prototype of the global object is found too.
  for (let i = 0; i < NETWORK_GLOBALS.length; i++) if ((NETWORK_GLOBALS[i] as string) in globalThis) throw new LockdownError(`the global ${NETWORK_GLOBALS[i] as string} is still defined: edition code could open a network connection outside its cage (node/RULES.md NODE-11)`);
  if ((globalThis as Record<string, unknown>)["performance"] !== clockFacade) throw new LockdownError("the global performance is not the clock: an edition could read the process-wide timeline (node/RULES.md NODE-8)");
  for (const name of ["setImmediate", "setTimeout", "clearTimeout", "queueMicrotask", "Promise", "AbortSignal", "performance"]) {
    const d = getOwnPropertyDescriptor(globalThis, name);
    // An accessor the walk could not fix (one made non-configurable before it) holds only without a setter.
    if (d === undefined || d.configurable !== false || (hasOwn(d, "value") ? d.writable !== false : d.set !== undefined)) throw new LockdownError(`the global ${name} can still be replaced (node/RULES.md NODE-3)`);
  }
  // Last, so each check above refuses with its own reason first (F106, the gate's ruling): fail-closed on every name.
  const unclassed = unclassedGlobals();
  if (unclassed.length > 0) throw new LockdownError(`a global the lockdown does not class: ${unclassed.join(", ")}: measure what it does with a byte view and class it (node/RULES.md NODE-13)`);
}
