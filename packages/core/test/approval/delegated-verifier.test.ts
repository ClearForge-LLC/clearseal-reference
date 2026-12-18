// CSR-WO-3003 R3: the delegated approver's verifier (approval/service.ts verifyDelegated) answers as the node's own
// does: its answer is adopted (a verdict, a native promise or a thenable), and its 5 s bound runs on a clock and a race
// captured at load, so a handler that replaced setTimeout or Promise.race cannot hold an approver's request.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MemoryNotifier } from "../../src/approval/notifier.ts";
import { ApprovalService } from "../../src/approval/service.ts";
import { DEFAULT_APPROVAL } from "../../src/approval/settings.ts";
import type { Verifier } from "../../src/transport/verifier.ts";

const service = (verify: () => unknown): ApprovalService =>
  new ApprovalService({ settings: { ...DEFAULT_APPROVAL, backend: "listener", host: "127.0.0.1", port: 0 }, notifier: new MemoryNotifier(), clock: () => 1_000, audit: () => undefined, listens: true, delegatedVerifier: { verify } as unknown as Verifier });
const good = { ok: true, principal: { id: "approver-1" } };

void describe("R3: the delegated approver's verifier", () => {
  void it("a thenable, a plain verdict and a native promise are each taken as the verdict", async () => {
    const thenable = { then: (resolve: (v: unknown) => void): void => resolve(good) };
    for (const verify of [() => thenable, () => good, () => Promise.resolve(good)]) {
      // A rejection is an outcome too, so the comparison, not the throw, decides.
      assert.deepEqual(await service(verify).verifyDelegated({}).catch((err: unknown) => `rejected: ${(err as Error).name}`), good);
    }
  });

  void it("one that never answers is timed out at 5 s, though setTimeout and Promise.race were replaced when it was asked", async () => {
    const realSetTimeout = setTimeout;
    const globals = globalThis as unknown as Record<string, unknown>;
    const statics = Promise as unknown as Record<string, unknown>;
    const savedTimeout = globals["setTimeout"];
    const savedRace = statics["race"];
    const s = service(() => new Promise(() => undefined));
    let asked: Promise<unknown>;
    // Replaced only while the service is asked: its 5 s clock never fires, and its race never settles. The clock
    // forges a timer that holds what it was given (R3's timerHolds reads _onTimeout and _idleTimeout), so only the
    // clock captured at load ends the wait.
    globals["setTimeout"] = (fn: () => void, ms: number): unknown => (ms === 5_000 ? { _onTimeout: fn, _idleTimeout: ms, unref: () => undefined, ref: () => undefined, hasRef: () => false } : Reflect.apply(realSetTimeout, globalThis, [fn, ms]));
    statics["race"] = (): Promise<never> => new Promise(() => undefined);
    try {
      asked = s.verifyDelegated({});
    } finally {
      globals["setTimeout"] = savedTimeout;
      statics["race"] = savedRace;
    }
    const outcome = await new Promise<unknown>((resolve) => {
      const bound = realSetTimeout(() => {
        resolve("no answer within 7 s");
      }, 7_000);
      asked.then(
        (v) => {
          clearTimeout(bound);
          resolve(v);
        },
        (err: unknown) => {
          clearTimeout(bound);
          resolve(err);
        },
      );
    });
    assert.equal(outcome, "timeout");
  });

  void it("one whose 5 s timer an inherited _onTimeout setter took is timed out at once, not never", async () => {
    const noop = (): void => undefined;
    const s = service(() => new Promise(() => undefined));
    let asked: Promise<unknown>;
    // Only while the service is asked: a timer of 5 s gets a no-op in place of its callback.
    Object.defineProperty(Object.prototype, "_onTimeout", {
      configurable: true,
      get: () => noop,
      set(this: { _idleTimeout?: unknown }, value: unknown) {
        if (this._idleTimeout === 5_000) return;
        Object.defineProperty(this, "_onTimeout", { value, writable: true, configurable: true, enumerable: true });
      },
    });
    try {
      asked = s.verifyDelegated({});
    } finally {
      delete (Object.prototype as Record<string, unknown>)["_onTimeout"];
    }
    const outcome = await new Promise<unknown>((resolve) => {
      const bound = setTimeout(() => {
        resolve("no answer within 7 s");
      }, 7_000);
      asked.then(
        (v) => {
          clearTimeout(bound);
          resolve(v);
        },
        (err: unknown) => {
          clearTimeout(bound);
          resolve(err);
        },
      );
    });
    assert.equal(outcome, "timeout");
  });
});
