// The built-ins the containment path calls, captured once, when the core loads (CSR-WO-3003 R1).
//
// Edition code runs in the node's own process and may replace any built-in it can reach: a prototype's method
// (Array.prototype.includes, Array.prototype[Symbol.iterator], WeakMap.prototype.get, …), a global (setTimeout,
// Object.freeze) or a property an inherited lookup would find (Object.prototype.LD_PRELOAD, an index setter on
// Array.prototype). The checks between a unit name and a spawn must not be steerable that way, so they call only what
// is captured here. This module is imported by the core's containment modules, which the core's entry loads before it
// imports any edition (the entry is the core's, -1007b), so every capture below is the original.
//
// The discipline, wherever a check feeds a spawn:
// - a method is called through `applyOwn` with its captured function, never looked up on the receiver;
// - an array is made by a literal (own data properties, defined, never set) and never iterated, spread or searched by
//   a prototype method; a list is walked by index, comparing with `===`;
// - an object handed to Node or to a check has a null prototype, so nothing is inherited;
// - a string is read by index and `.length` (a primitive's own), compared with `===`, and joined with `+`.

import { types } from "node:util";
import { isUint8Array } from "node:util/types";

const reflectApply = Reflect.apply;

/** CSR-WO-3004 R12-2: a blocking sleep of `ms` milliseconds, over a buffer and `Atomics.wait` captured here, since the
 *  lockdown deletes both globals (node/RULES.md NODE-3) and the lockdown's own module loads this one first. The audit
 *  journal waits between retries of a full stream with it. */
const sleeper = new Int32Array(new SharedArrayBuffer(4));
const atomicsWait = Atomics.wait;
export const sleepOwn = (ms: number): void => {
  atomicsWait(sleeper, 0, 0, ms);
};

/** Calls `fn` with `self` as `this` and `args`, without looking anything up on `fn` or `self`. */
export const applyOwn: <R>(fn: (...args: never[]) => R, self: unknown, args: readonly unknown[]) => R = reflectApply as never;

export const freezeOwn: <T>(value: T) => Readonly<T> = Object.freeze;
/** Object.freeze for a function, keeping its type: a frozen function is still called as it was. */
export const freezeFnOwn: <F extends (...a: never[]) => unknown>(fn: F) => F = Object.freeze;
const objectCreate = Object.create;
const reflectGet = Reflect.get;
/** A built-in method read once, at load, from `owner`. Never called unbound: always through applyOwn, with the
 *  receiver given (SYS-13). */
export function methodOf<F extends (...args: never[]) => unknown>(owner: object, key: PropertyKey): F {
  return reflectGet(owner, key) as F;
}
const defineProperty = Object.defineProperty;

/** Defines `key` on `target` as an enumerable data property no one can write, delete or redefine (R2). */
export function fixOwn(target: object, key: string, value: unknown): void {
  const descriptor = nullObject<PropertyDescriptor>();
  descriptor.value = value;
  descriptor.writable = false;
  descriptor.enumerable = true;
  descriptor.configurable = false;
  defineProperty(target, key, descriptor);
}

/** Defines `key` on `target` as a property that takes one write (the first, passed through `settle`) and ignores every
 *  later one. */
export function writeOnceOwn(target: object, key: string, initial: unknown, settle: (next: unknown) => unknown): void {
  let value = initial;
  let written = false;
  const descriptor = nullObject<PropertyDescriptor>();
  descriptor.get = () => value;
  descriptor.set = (next: unknown) => {
    if (written) return;
    written = true;
    value = settle(next);
  };
  descriptor.enumerable = true;
  descriptor.configurable = false;
  defineProperty(target, key, descriptor);
}

const ownKeys = Reflect.ownKeys;
/** Fixes every own property `target` has now (each keeps its value), as fixOwn does. */
export function fixAllOwn(target: object): void {
  const keys = ownKeys(target);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i] as string;
    fixOwn(target, key, reflectGet(target, key));
  }
}

/** Object.preventExtensions, captured: no property can be added afterwards. */
export const sealOwn: (target: object) => void = Object.preventExtensions;

/** An object with no prototype: nothing is inherited, and no setter runs on assignment. */
export function nullObject<T extends object>(): T {
  return objectCreate(null) as T;
}

/** Appends `value` to `list` by defining the index, so no setter on Array.prototype runs. */
export function appendOwn<T>(list: T[], value: T): void {
  const descriptor = nullObject<PropertyDescriptor>();
  descriptor.value = value;
  descriptor.writable = true;
  descriptor.enumerable = true;
  descriptor.configurable = true;
  defineProperty(list, list.length, descriptor);
}

/** Whether `list` holds `value`, walked by index with `===`. */
export function holdsOwn<T>(list: readonly T[], value: T): boolean {
  for (let i = 0; i < list.length; i++) if (list[i] === value) return true;
  return false;
}

const stringSlice = methodOf<(this: string, start: number, end?: number) => string>(String.prototype, "slice");
/** `text.slice(start, end)`, through the captured method. */
export function sliceOwn(text: string, start: number, end?: number): string {
  return applyOwn(stringSlice, text, end === undefined ? [start] : [start, end]);
}

const regexpExec = methodOf<(this: RegExp, text: string) => RegExpExecArray | null>(RegExp.prototype, "exec");
/** Whether `pattern` matches `text`, through the captured exec (never the pattern's own, or a replaced test). */
export function matchesOwn(pattern: RegExp, text: string): boolean {
  return applyOwn(regexpExec, pattern, [text]) !== null;
}

const weakMapGet = methodOf<(this: WeakMap<object, unknown>, key: object) => unknown>(WeakMap.prototype, "get");
const weakMapSet = methodOf<(this: WeakMap<object, unknown>, key: object, value: unknown) => unknown>(WeakMap.prototype, "set");
const weakMapDelete = methodOf<(this: WeakMap<object, unknown>, key: object) => boolean>(WeakMap.prototype, "delete");
/** A WeakMap whose methods are the captured ones. */
const WeakMapOwn = WeakMap;
export class OwnWeakMap<K extends object, V> {
  readonly #map = new WeakMapOwn<K, V>();
  get(key: K): V | undefined {
    return applyOwn(weakMapGet, this.#map, [key]) as V | undefined;
  }
  set(key: K, value: V): void {
    applyOwn(weakMapSet, this.#map, [key, value]);
  }
  delete(key: K): void {
    applyOwn(weakMapDelete, this.#map, [key]);
  }
}
freezeOwn(OwnWeakMap.prototype);

export const setTimeoutOwn = setTimeout;
export const clearTimeoutOwn = clearTimeout;
const descriptorOf = Object.getOwnPropertyDescriptor;
const hasOwnOwn = Object.hasOwn;
/** The longest delay Node keeps; outside 1 to this, Node runs the timer after 1 ms. */
const TIMEOUT_MAX = 2 ** 31 - 1;

/** R3: whether Node's timer holds `fn` and `ms` as it was asked. Node's Timeout constructor assigns `_idleTimeout` and
 *  `_onTimeout` to the new timer, so an inherited setter for either (on Object.prototype) takes the assignment and
 *  steers or drops the limit. Each must be an own data field holding what setTimeout was given.
 *  belt-and-suspenders: since CSR-WO-3004 (items 2 and 9) a node's process has Object.prototype and the timer's
 *  prototype frozen before the first edition import, so no such setter can be added (node/RULES.md NODE-3; the
 *  teaching edition's lockdown test adds none). This check stays for a process the lockdown has not run in. */
export function timerHolds(timer: object, fn: unknown, ms: number): boolean {
  const onTimeout = descriptorOf(timer, "_onTimeout");
  const idle = descriptorOf(timer, "_idleTimeout");
  return onTimeout !== undefined && hasOwnOwn(onTimeout, "value") && onTimeout.value === fn && idle !== undefined && hasOwnOwn(idle, "value") && idle.value === (ms >= 1 && ms <= TIMEOUT_MAX ? ms : 1);
}
export const isSafeIntegerOwn = Number.isSafeInteger;
export const floorOwn = Math.floor;
export const dateNowOwn = Date.now;
export const NumberOwn = Number;
export const StringOwn = String;
export const PromiseOwn = Promise;
export const queueMicrotaskOwn = queueMicrotask;
/** Whether a value is one of the engine's own promises: a brand check that reads nothing on the value. */
export const isPromiseOwn: (value: unknown) => value is Promise<unknown> = types.isPromise;
export const jsonStringifyOwn: (value: unknown, replacer?: (this: unknown, key: string, value: unknown) => unknown) => string | undefined = JSON.stringify;
export const jsonParseOwn: (text: string) => unknown = JSON.parse;
export const structuredCloneOwn: <T>(value: T) => T = structuredClone;
const promiseThen = methodOf<(this: Promise<unknown>, ok: (value: never) => void, err: (reason: unknown) => void) => Promise<unknown>>(Promise.prototype, "then");
/** `promise.then(onFulfilled, onRejected)` through the captured method: the handlers are attached to the promise
 *  itself, whatever its `then` or `constructor` has been made to be. */
export function thenOwn<T>(promise: Promise<T>, onFulfilled: (value: T) => void, onRejected: (reason: unknown) => void): void {
  void applyOwn(promiseThen, promise, [onFulfilled, onRejected]);
}

/** The first of two promises to settle, through the captured `then`: never Promise.race, which iterates its argument
 *  and looks up `resolve` and `then` at call time (R2). */
export function raceOwn<T>(a: Promise<T>, b: Promise<T>): Promise<T> {
  return new PromiseOwn<T>((resolve, reject) => {
    thenOwn(a, resolve, reject);
    thenOwn(b, resolve, reject);
  });
}
const AbortControllerOwn = AbortController;
const controllerAbort = methodOf<(this: AbortController, reason: unknown) => void>(AbortController.prototype, "abort");
const controllerSignal = (descriptorOf(AbortController.prototype, "signal") as { get: (this: AbortController) => AbortSignal }).get;
/** SYS-18 (CSR-WO-3004 R2-3): a signal of the handler's own, and the core's function that aborts it. The signal comes
 *  from a controller no handler holds, and the core never listens to it or reads it, so whatever a handler does to it
 *  reaches only the handler. */
export function handedSignalOwn(): { readonly signal: AbortSignal; readonly abort: (reason: Error) => void } {
  const controller = new AbortControllerOwn();
  // R13-2: the reason the handler reads from its signal is frozen, as every error it is handed.
  return freezeOwn({ signal: applyOwn(controllerSignal, controller, []), abort: (reason: Error) => applyOwn(controllerAbort, controller, [freezeOwn(reason)]) });
}

const performanceOwn = performance;
const performanceNow = methodOf<(this: typeof performance) => number>(performance, "now");
/** The monotonic clock, captured at load (NODE-8): the core's clocks read this, never the global, which the lockdown
 *  reduces to a clock over this same capture. */
export function monotonicNowOwn(): number {
  return applyOwn(performanceNow, performanceOwn, []);
}

/** A deep copy of `value` with every object in it frozen: what a handler is handed of the caller's own values, so what
 *  the core reads of them after the handler is what the caller sent (SYS-17). */
export function frozenCopyOwn<T>(value: T): T {
  const copy = structuredCloneOwn(value);
  const pending: unknown[] = [copy];
  for (let i = 0; i < pending.length; i++) {
    const v = pending[i];
    if ((typeof v !== "object" || v === null) && typeof v !== "function") continue;
    freezeOwn(v);
    const keys = ownKeys(v);
    for (let k = 0; k < keys.length; k++) appendOwn(pending, reflectGet(v, keys[k] as PropertyKey));
  }
  return copy;
}

const ErrorOwn = Error;
/** A rejection reason as an Error: an Error as it is, anything else wrapped. (`instanceof` reads
 *  Function.prototype[Symbol.hasInstance], which no code can replace: it is neither writable nor configurable.) */
export function errorOf(reason: unknown): Error {
  return reason instanceof ErrorOwn ? reason : new ErrorOwn(StringOwn(reason));
}

const TypeErrorOwn = TypeError;
const RangeErrorOwn = RangeError;
const isFrozenOwn = Object.isFrozen;
const prototypeOfOwn = Object.getPrototypeOf;
/** The fields of a Node error a handler may read, each copied only when it is an own data property of a primitive type. */
const HANDED_FIELDS: readonly (readonly [string, string])[] = freezeOwn([freezeOwn(["code", "string"] as const), freezeOwn(["errno", "number"] as const), freezeOwn(["syscall", "string"] as const), freezeOwn(["path", "string"] as const)]);

/** SYS-21 (FEEDBACK F107): the prototypes of the core's own refusal classes, the only errors handedError hands as made. */
const HANDED_PROTOTYPES: object[] = [];

/** SYS-21: registers one of the core's refusal classes, once, as its module loads: the class and its prototype frozen,
 *  and the prototype the one handedError passes an instance of through. */
export function handedClass<C extends abstract new (...a: never[]) => Error>(c: C): C {
  freezeOwn(c.prototype);
  freezeOwn(c);
  appendOwn(HANDED_PROTOTYPES, c.prototype as object);
  return c;
}

/** An own data property's value, never a getter's. */
function dataOf(owner: object, key: string): unknown {
  const d = descriptorOf(owner, key);
  return d !== undefined && hasOwnOwn(d, "value") ? d.value : undefined;
}

/**
 * CSR-WO-3004a R13-2 (containment/RULES.md SYS-21): what a handler is handed in place of an error. An error the core made
 * and froze, whose prototype is that of one of the core's refusal classes (handedClass: the cage's refusals, a service
 * refusal), is handed as it is, so a handler and the core's own checks can tell one apart; frozenness alone admits
 * nothing (F107). Anything else, a Node error above all, which Node may still hold
 * and whose prototype is Node's, is copied: a new frozen TypeError, RangeError or Error, with its message and the
 * primitive fields in HANDED_FIELDS. Nothing of the original is reachable from the copy.
 */
export function handedError(reason: unknown): Error {
  if (reason instanceof ErrorOwn && isFrozenOwn(reason) && holdsOwn(HANDED_PROTOTYPES, prototypeOfOwn(reason) as object)) return reason;
  const Kind = reason instanceof TypeErrorOwn ? TypeErrorOwn : reason instanceof RangeErrorOwn ? RangeErrorOwn : ErrorOwn;
  const message = reason instanceof ErrorOwn ? dataOf(reason, "message") : StringOwn(reason);
  const copy = new Kind(typeof message === "string" ? message : "");
  if (reason instanceof ErrorOwn) {
    for (let i = 0; i < HANDED_FIELDS.length; i++) {
      const [key, type] = HANDED_FIELDS[i] as readonly [string, string];
      const value = dataOf(reason, key);
      if (typeof value === type) fixOwn(copy, key, value);
    }
  }
  return freezeOwn(copy);
}

/** R13-2, SYS-22: `fn` as a handler calls it: a new promise each call, settling with what `fn` settles with once the gate
 *  admits it (`admitted`), and an error only as handedError hands it, whether `fn` threw or rejected. A value the gate
 *  refuses is never handed: the call rejects with what `withhold` answers, which hears the refusal first. The promise
 *  `fn` returned never reaches the caller. */
export function handedCall<A extends unknown[], R>(fn: (...args: A) => Promise<R>, withhold: () => Error): (...args: A) => Promise<R> {
  // The function a handler holds is frozen too, as the facade that holds it, and is one the core minted.
  return mintedFunction((...args: A): Promise<R> =>
    new PromiseOwn<R>((resolve, reject) => {
      let running: Promise<R>;
      // belt-and-suspenders: every function the cage wraps is async or returns a promise its own code rejects, so none
      // throws as it is called; one that did would otherwise reject this promise with what it threw, unconverted.
      try {
        running = applyOwn(fn as unknown as (...a: never[]) => Promise<R>, undefined, args);
      } catch (err) {
        reject(handedError(err));
        return;
      }
      thenOwn(running, (value) => {
        if (admitted(value)) resolve(value);
        else reject(handedError(withheldBy(withhold)));
      }, (reason) => {
        reject(handedError(reason));
      });
    }));
}

/** What `withhold` answers, or what it threw: either way an error to hand, never a throw out of a settle. */
function withheldBy(withhold: () => Error): unknown {
  // belt-and-suspenders: no withhold the cage passes throws (#withheld hears the hook through #heard, which catches);
  // this converts one that did, so the method still settles.
  try {
    return withhold();
  } catch (err) {
    return err;
  }
}

/** R13-2: a frozen record with no prototype holding `fields`, what the cage hands a handler in place of an object of its
 *  own or Node's. SYS-22: one the core minted, so the gate admits it when every field is admitted too. */
export function plainRecord<T extends object>(fields: T): Readonly<T> {
  const record = nullObject<Record<string, unknown>>();
  const keys = ownKeys(fields);
  for (let i = 0; i < keys.length; i++) fixOwn(record, keys[i] as string, reflectGet(fields, keys[i] as PropertyKey));
  return minted(freezeOwn(record)) as Readonly<T>;
}

// SYS-22 (CSR-WO-3004a round 2, FEEDBACK F114): the gate every value the cage hands a handler passes. The core mints
// what it hands (the functions below); the gate admits a primitive, or something minted: a frozen record or array
// whose every property is a data property the gate admits, a frozen function, or a copy of bytes the cage made. Any other value
// (Node's own objects above all, whatever path brought one) is refused. The registry is captured at load.
const WeakSetOwn = WeakSet;
const weakSetAdd = methodOf<(this: WeakSet<object>, value: object) => unknown>(WeakSet.prototype, "add");
const weakSetHas = methodOf<(this: WeakSet<object>, value: object) => boolean>(WeakSet.prototype, "has");
const MINTED = new WeakSetOwn<object>();
const objectPrototype = Object.prototype;
const arrayPrototype = Array.prototype;
const isArrayOwn = Array.isArray;

function minted<T extends object>(value: T): T {
  applyOwn(weakSetAdd, MINTED, [value]);
  return value;
}

/** SYS-22: `list` frozen and minted: an array the core built, for the gate. */
export function mintedList<T>(list: T[]): readonly T[] {
  return minted(freezeOwn(list));
}

/** SYS-22: `record` frozen and minted: an object the core built of data properties (a facade of minted functions, a
 *  record of primitives). The gate still reads every property of it. */
export function mintedRecord<T extends object>(record: T): Readonly<T> {
  return minted(freezeOwn(record));
}

/** SYS-22: `fn` frozen and minted: a function a facade holds. */
export function mintedFunction<F extends (...a: never[]) => unknown>(fn: F): F {
  return minted(freezeFnOwn(fn));
}

/** SYS-22: `bytes`, a copy the cage made and holds no reference to, minted: the one kind of object the gate admits
 *  unfrozen, since a byte array with elements cannot be frozen. */
export function mintedBytes<T extends Uint8Array>(bytes: T): T {
  return minted(bytes);
}

/** SYS-22: whether the gate admits `value`. Never throws, and runs nothing of the value's: it reads own descriptors
 *  only, never a getter, and the minted check comes first. */
export function admitted(value: unknown): boolean {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) return true;
  const pending: unknown[] = [value];
  const seen = new WeakSetOwn<object>();
  for (let i = 0; i < pending.length; i++) {
    const v = pending[i];
    if (v === null || (typeof v !== "object" && typeof v !== "function")) continue;
    if (!applyOwn(weakSetHas, MINTED, [v])) return false;
    if (applyOwn(weakSetHas, seen, [v])) continue;
    applyOwn(weakSetAdd, seen, [v]);
    if (isUint8Array(v)) continue;
    // belt-and-suspenders: every mint but mintedBytes freezes what it mints, so a minted object is frozen here; this
    // refuses one a later mint left unfrozen.
    if (!isFrozenOwn(v)) return false;
    if (typeof v === "function") continue;
    const proto = prototypeOfOwn(v) as unknown;
    if (proto !== null && proto !== (isArrayOwn(v) ? arrayPrototype : objectPrototype)) return false;
    const keys = ownKeys(v);
    for (let k = 0; k < keys.length; k++) {
      const d = descriptorOf(v, keys[k] as PropertyKey);
      if (d === undefined || !hasOwnOwn(d, "value")) return false;
      appendOwn(pending, d.value);
    }
  }
  return true;
}
