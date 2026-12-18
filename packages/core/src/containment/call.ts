// SYS-15 (CSR-WO-3003 R2): which call is running. Dispatch runs each handler inside its call's token, and a cage and
// every handle it gave are bound to that token: a use from any other call, or from outside every call, is refused
// (CageForeign), whenever it happens. AsyncLocalStorage carries the token through the handler's own promises, timers
// and callbacks; its two methods are read once, at load (SYS-13), so a later replacement of them changes nothing here.
//
// The limit (RULES.md SYS-15): the token follows async resources, not the call. A timer, queue, pooled socket or emitter
// made during a call, and a function wrapped with AsyncResource.bind or AsyncLocalStorage.snapshot, run later callbacks
// inside that call's token, so code shared between calls can run another call's closure as the first call's.

import { AsyncLocalStorage } from "node:async_hooks";
import { applyOwn, fixOwn, methodOf } from "./own.ts";

const calls = new AsyncLocalStorage<object>();
const run = methodOf<(this: AsyncLocalStorage<object>, token: object, fn: () => unknown) => unknown>(AsyncLocalStorage.prototype, "run");
const getStore = methodOf<(this: AsyncLocalStorage<object>) => object | undefined>(AsyncLocalStorage.prototype, "getStore");
// R3: Node's run looks up this.getStore and this.enterWith at each call. Both are fixed on this store's own instance,
// read at load, so a replaced AsyncLocalStorage.prototype method never decides which call is running.
fixOwn(calls, "getStore", getStore);
fixOwn(calls, "enterWith", methodOf<(this: AsyncLocalStorage<object>, token: object | undefined) => void>(AsyncLocalStorage.prototype, "enterWith"));

/** Runs `fn` as the call `token` names: everything it starts carries the token. */
export function runInCall<T>(token: object, fn: () => T): T {
  return applyOwn(run, calls, [token, fn]) as T;
}

/** Whether the code running now is the call `token` names. */
export function inCall(token: object): boolean {
  return applyOwn(getStore, calls, []) === token;
}
