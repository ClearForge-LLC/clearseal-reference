// SYS-15 (CSR-WO-3003 R2): which call is running. Dispatch runs each handler inside its call's token, and a cage and
// every handle it gave are bound to that token: a use from any other call, or from outside every call, is refused
// (CageForeign), whenever it happens. AsyncLocalStorage carries the token through the handler's own promises, timers
// and callbacks; its two methods are read once, at load (SYS-13), so a later replacement of them changes nothing here.
//
// The limit (RULES.md SYS-15): in-process code can carry a call's context to another call. A handler that wraps a
// function with AsyncResource.bind or AsyncLocalStorage.snapshot and hands it on lets another call run it inside the
// first call's token, and that use is then the first call's.

import { AsyncLocalStorage } from "node:async_hooks";
import { applyOwn, methodOf } from "./own.ts";

const calls = new AsyncLocalStorage<object>();
const run = methodOf<(this: AsyncLocalStorage<object>, token: object, fn: () => unknown) => unknown>(AsyncLocalStorage.prototype, "run");
const getStore = methodOf<(this: AsyncLocalStorage<object>) => object | undefined>(AsyncLocalStorage.prototype, "getStore");

/** Runs `fn` as the call `token` names: everything it starts carries the token. */
export function runInCall<T>(token: object, fn: () => T): T {
  return applyOwn(run, calls, [token, fn]) as T;
}

/** Whether the code running now is the call `token` names. */
export function inCall(token: object): boolean {
  return applyOwn(getStore, calls, []) === token;
}
