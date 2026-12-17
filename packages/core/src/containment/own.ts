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

const reflectApply = Reflect.apply;

/** Calls `fn` with `self` as `this` and `args`, without looking anything up on `fn` or `self`. */
export const applyOwn: <R>(fn: (...args: never[]) => R, self: unknown, args: readonly unknown[]) => R = reflectApply as never;

export const freezeOwn: <T>(value: T) => Readonly<T> = Object.freeze;
const objectCreate = Object.create;
const reflectGet = Reflect.get;
/** A built-in method read once, at load, from `owner`. Never called unbound: always through applyOwn, with the
 *  receiver given (SYS-13). */
export function methodOf<F extends (...args: never[]) => unknown>(owner: object, key: PropertyKey): F {
  return reflectGet(owner, key) as F;
}
const defineProperty = Object.defineProperty;

const preventExtensions = Object.preventExtensions;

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
export function sealOwn(target: object): void {
  preventExtensions(target);
}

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
export const isSafeIntegerOwn = Number.isSafeInteger;
export const floorOwn = Math.floor;
export const dateNowOwn = Date.now;
export const NumberOwn = Number;
export const StringOwn = String;
export const PromiseOwn = Promise;
const promiseThen = methodOf<(this: Promise<unknown>, ok: (value: never) => void, err: (reason: unknown) => void) => Promise<unknown>>(Promise.prototype, "then");
/** `promise.then(onFulfilled, onRejected)` through the captured method: the handlers are attached to the promise
 *  itself, whatever its `then` or `constructor` has been made to be. */
export function thenOwn<T>(promise: Promise<T>, onFulfilled: (value: T) => void, onRejected: (reason: unknown) => void): void {
  void applyOwn(promiseThen, promise, [onFulfilled, onRejected]);
}

const promiseResolve = methodOf<(this: PromiseConstructor, value: undefined) => Promise<undefined>>(Promise, "resolve");
/** A promise already fulfilled with undefined, made by the captured constructor and resolve (R2). */
export function resolvedOwn(): Promise<undefined> {
  return applyOwn(promiseResolve, PromiseOwn, [undefined]);
}
const promiseReject = methodOf<(this: PromiseConstructor, reason: Error) => Promise<never>>(Promise, "reject");
/** A promise rejected with `reason`, by the captured constructor and reject (R2). */
export function rejectedOwn(reason: Error): Promise<never> {
  return applyOwn(promiseReject, PromiseOwn, [reason]);
}
/** The first of two promises to settle, through the captured `then`: never Promise.race, which iterates its argument
 *  and looks up `resolve` and `then` at call time (R2). */
export function raceOwn<T>(a: Promise<T>, b: Promise<T>): Promise<T> {
  return new PromiseOwn<T>((resolve, reject) => {
    thenOwn(a, resolve, reject);
    thenOwn(b, resolve, reject);
  });
}
export const AbortControllerOwn = AbortController;
const abortSignalAny = methodOf<(this: typeof AbortSignal, signals: AbortSignal[]) => AbortSignal>(AbortSignal, "any");
const AbortSignalOwn = AbortSignal;
/** AbortSignal.any of two signals, captured (R2). */
export function anySignalOwn(a: AbortSignal, b: AbortSignal): AbortSignal {
  return applyOwn(abortSignalAny, AbortSignalOwn, [[a, b]]);
}
const abortMethod = methodOf<(this: AbortController, reason?: unknown) => void>(AbortController.prototype, "abort");
/** controller.abort(reason), captured (R2). */
export function abortOwn(controller: AbortController, reason: unknown): void {
  applyOwn(abortMethod, controller, [reason]);
}
const addListener = methodOf<(this: EventTarget, type: string, listener: () => void, options: { once: boolean }) => void>(EventTarget.prototype, "addEventListener");
/** target.addEventListener(type, listener, { once: true }), captured (R2). */
export function onceOwn(target: EventTarget, type: string, listener: () => void): void {
  const options = nullObject<{ once: boolean }>();
  options.once = true;
  applyOwn(addListener, target, [type, listener, options]);
}

const ErrorOwn = Error;
/** A rejection reason as an Error: an Error as it is, anything else wrapped. (`instanceof` reads
 *  Function.prototype[Symbol.hasInstance], which no code can replace: it is neither writable nor configurable.) */
export function errorOf(reason: unknown): Error {
  return reason instanceof ErrorOwn ? reason : new ErrorOwn(StringOwn(reason));
}
