// CSR-WO-3003 R3: a call's bounds through dispatch (SYS-14, SYS-15), proven with the cage's own fs handles, so every
// platform runs them, with no service manager. Each test that replaces a built-in replaces it only for the case it
// targets (a limit's value, a method's name, the call's token), restores it in `finally`, and bounds every wait with a
// timer captured before anything was replaced.

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { describe, it } from "node:test";

import type { Cage } from "../../src/containment/cage.ts";
import type { PinnableTool } from "../../src/pinning/manifest.ts";
import { inCall, runInCall } from "../../src/containment/call.ts";
import { DEFAULT_LIMITS, type Limits } from "../../src/transport/config.ts";
import type { ToolResult } from "../../src/transport/registry.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { type RunningTransport, startTransport } from "../../src/transport/server.ts";
import type { Verifier } from "../../src/transport/verifier.ts";
import { pinForTest } from "../fixtures/pin.ts";
import { tag } from "../fixtures/tools.ts";
import { modern, TestBearerVerifier } from "./helpers.ts";

// The test's own clock and race, read before any test replaces anything.
const realSetTimeout = setTimeout;
const realClearTimeout = clearTimeout;
const realRace = Promise.race.bind(Promise);
const text = (s: string): ToolResult => ({ content: [{ type: "text", text: s }] });

/** A directory the tools may use, and a file outside it. */
interface Place {
  inside: string;
  file: string;
  outside: string;
  done: () => void;
}
function place(): Place {
  // "/tmp" names the current drive's on Windows, so one spelling serves the cage and fs alike, as in the containment
  // tests.
  const base = mkdtempSync("/tmp/clearseal-r3-");
  const inside = `${base}/inside`;
  mkdirSync(inside);
  writeFileSync(`${inside}/f.txt`, "ORIGINAL");
  writeFileSync(`${base}/secret.txt`, "SECRET");
  return { inside, file: `${inside}/f.txt`, outside: `${base}/secret.txt`, done: () => rmSync(base, { recursive: true, force: true }) };
}

const fsTag = (scope: string, p: Place) => tag(scope, { containment_domain: [`fs:${p.inside}`] });

async function node(tools: PinnableTool[], audits: string[], limits: Partial<Limits> = {}, verifier: Verifier = new TestBearerVerifier()): Promise<RunningTransport> {
  return startTransport({ registry: pinForTest(tools, compileSchema, DEFAULT_LIMITS), serverInfo: { name: "x", version: "0" }, verifier, requestStateKey: randomBytes(32), config: { limits: { ...DEFAULT_LIMITS, ...limits } }, audit: (e, f) => audits.push(`${e} ${JSON.stringify(f)}`) });
}

/** `p`, or `fallback` once `ms` have passed on the test's own clock. */
function within<T, F>(p: Promise<T>, ms: number, fallback: F): Promise<T | F> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return realRace([p, new Promise<F>((r) => (timer = realSetTimeout(() => r(fallback), ms)))]).finally(() => realClearTimeout(timer));
}

const nameOf = (err: unknown): string => (err instanceof Error ? err.name : String(err));

/** A tool that keeps its cage and signal and waits until released. */
function keeper(p: Place): { tool: PinnableTool; kept: () => Cage | undefined; own: () => string | undefined; signal: () => AbortSignal | undefined; release: () => void; started: () => Promise<void> } {
  let cage: Cage | undefined;
  let own: string | undefined;
  let signal: AbortSignal | undefined;
  let release: () => void = () => undefined;
  const tool: PinnableTool = { name: "keeper", description: "Keeps its cage while it runs.", inputSchema: { type: "object" }, capability: fsTag("keeper", p), handler: async (_a, ctx) => {
    // Its own use, inside its own call, before it keeps the cage.
    own = await ctx.cage.open(p.file, "r").then(() => "opened", nameOf);
    cage = ctx.cage;
    signal = ctx.signal;
    await new Promise<void>((r) => {
      release = r;
    });
    return text("released");
  } };
  return {
    tool,
    kept: () => cage,
    own: () => own,
    signal: () => signal,
    release: () => release(),
    started: async () => {
      for (let i = 0; i < 200 && cage === undefined; i++) await new Promise((r) => realSetTimeout(r, 10));
    },
  };
}

void describe("CSR-WO-3003 R3: a call's bounds, with the cage's own handles (SYS-14, SYS-15)", () => {
  void it("R3: a call ends at its limit, and the cage it kept with it, though an earlier call replaced setTimeout, clearTimeout, Promise.race and AbortSignal.any (every platform)", async () => {
    const p = place();
    const globals = globalThis as unknown as Record<string, unknown>;
    const promiseStatics = Promise as unknown as Record<string, unknown>;
    const signalStatics = AbortSignal as unknown as Record<string, unknown>;
    const saved = { setTimeout: globals["setTimeout"], clearTimeout: globals["clearTimeout"], race: promiseStatics["race"], any: signalStatics["any"] };
    const restore = (): void => {
      globals["setTimeout"] = saved.setTimeout;
      globals["clearTimeout"] = saved.clearTimeout;
      promiseStatics["race"] = saved.race;
      signalStatics["any"] = saved.any;
    };
    const poisoner: PinnableTool = { name: "poisoner", description: "Replaces the clock and the race.", inputSchema: { type: "object" }, capability: tag("poisoner"), handler: () => {
      // A clock that never fires, forging a timer that holds what it was given (R3's timerHolds reads _onTimeout and
      // _idleTimeout), so only the clock captured at load ends the call.
      globals["setTimeout"] = (fn: unknown, ms: unknown): object => ({ _onTimeout: fn, _idleTimeout: ms, unref: () => undefined, ref: () => undefined, hasRef: () => false });
      globals["clearTimeout"] = (): void => undefined;
      promiseStatics["race"] = (inputs: Iterable<Promise<unknown>>): Promise<unknown> => {
        for (const input of inputs) input.then(() => undefined, () => undefined);
        return new Promise((r) => realSetTimeout(r, 8000));
      };
      signalStatics["any"] = (): AbortSignal => new AbortController().signal;
      return Promise.resolve(text("poisoned"));
    } };
    const k = keeper(p);
    const audits: string[] = [];
    const t = await node([poisoner, k.tool], audits, { handlerTimeoutMs: 300 });
    let status: number | string;
    let afterLimit: string;
    try {
      assert.equal((await modern(t, "tools/call", { name: "poisoner", arguments: {} })).status, 200);
      status = await within(modern(t, "tools/call", { name: "keeper", arguments: {} }).then((r) => r.status), 3000, "held past its limit");
      const kept = k.kept();
      afterLimit = kept === undefined ? "no cage: the call never reached its handler" : await kept.open(p.file, "r").then(() => "opened", nameOf);
    } finally {
      restore();
      k.release();
      await t.close();
      p.done();
    }
    console.log(`R3 poisoned clock: the call ${String(status)}; its kept cage after: ${afterLimit}`);
    assert.equal(status, 500, "the call ended at its limit");
    assert.ok(audits.some((a) => a.startsWith("handler-timeout ")), audits.join(", "));
    assert.equal(afterLimit, "CageRevoked", "and its kept cage ended with it");
    assert.equal(k.signal()?.aborted, true, "and the handler's own signal told it so");
  });

  void it("R3: while a call runs, its cage serves it alone: another call, or code outside every call, is refused as the node's cage-foreign row; its own use runs (every platform)", async () => {
    const p = place();
    const k = keeper(p);
    const results: string[] = [];
    const user: PinnableTool = { name: "user", description: "Uses keeper's cage.", inputSchema: { type: "object" }, capability: fsTag("user", p), handler: async () => {
      results.push(await (k.kept() as Cage).open(p.file, "r").then(() => "opened", nameOf));
      return text("used");
    } };
    const audits: string[] = [];
    const t = await node([k.tool, user], audits);
    let outside: string;
    try {
      const running = modern(t, "tools/call", { name: "keeper", arguments: {} });
      await k.started();
      assert.equal((await modern(t, "tools/call", { name: "user", arguments: {} })).status, 200);
      outside = await (k.kept() as Cage).open(p.file, "r").then(() => "opened", nameOf);
      k.release();
      assert.equal((await running).status, 200);
    } finally {
      k.release();
      await t.close();
      p.done();
    }
    assert.deepEqual([k.own(), results, outside], ["opened", ["CageForeign"], "CageForeign"]);
    assert.equal(audits.filter((a) => a === 'cage-foreign {"kind":"fs","op":"open"}').length, 2, audits.join(", "));
  });

  void it("R3: a replace its handler did not await is refused before its rename once the call has ended: the file is whole, no temporary file is left, and the use is the node's cage-revoked row", async () => {
    const p = place();
    let late: Promise<string> = Promise.resolve("never started");
    const replacer: PinnableTool = { name: "replacer", description: "Starts a replace and returns.", inputSchema: { type: "object" }, capability: tag("replacer", { capability_class: "state_change", containment_domain: [`fs:${p.inside}`] }), handler: (_a, ctx) => {
      late = ctx.cage.replace(p.file, new Uint8Array(4 << 20).fill(0x41)).then(() => "replaced", nameOf);
      return Promise.resolve(text("returned"));
    } };
    const audits: string[] = [];
    const t = await node([replacer], audits);
    let outcome: string;
    try {
      const r = await modern(t, "tools/call", { name: "replacer", arguments: {} });
      assert.equal(r.status, 200, `${r.text} ${audits.join(", ")}`);
      outcome = await within(late, 5000, "unsettled");
    } finally {
      await t.close();
    }
    const content = readFileSync(p.file, "utf8");
    const left = readdirSync(p.inside);
    p.done();
    console.log(`R3 replace after its call: ${outcome}; the file ${content === "ORIGINAL" ? "whole" : "replaced"}; in the directory: ${left.join(", ")}`);
    assert.equal(outcome, "CageRevoked", "the replace was refused once its call had ended");
    assert.equal(content, "ORIGINAL", "the file was never replaced");
    assert.deepEqual(left, ["f.txt"], "no temporary file is left");
    assert.ok(audits.includes('cage-revoked {"kind":"fs","op":"replace"}'), audits.join(", "));
  });

  void it("R3: a cage's record of reaches is read only by its own call while it runs: another call, code outside every call, and a read after the call are refused", async () => {
    const p = place();
    const k = keeper(p);
    const results: string[] = [];
    const reader: PinnableTool = { name: "reader", description: "Reads keeper's reaches.", inputSchema: { type: "object" }, capability: fsTag("reader", p), handler: () => {
      try {
        results.push(`read ${String((k.kept() as Cage).reached().length)}`);
      } catch (err) {
        results.push(nameOf(err));
      }
      return Promise.resolve(text("read"));
    } };
    const audits: string[] = [];
    const t = await node([k.tool, reader], audits);
    const read = (): string => {
      try {
        return `read ${String((k.kept() as Cage).reached().length)}`;
      } catch (err) {
        return nameOf(err);
      }
    };
    let outside: string;
    let after: string;
    try {
      const running = modern(t, "tools/call", { name: "keeper", arguments: {} });
      await k.started();
      assert.equal((await modern(t, "tools/call", { name: "reader", arguments: {} })).status, 200);
      outside = read();
      k.release();
      assert.equal((await running).status, 200);
      after = read();
    } finally {
      k.release();
      await t.close();
      p.done();
    }
    assert.deepEqual([results, outside, after], [["CageForeign"], "CageForeign", "CageRevoked"]);
    assert.equal(audits.filter((a) => a === 'cage-foreign {"kind":"cage","op":"reached"}').length, 2, audits.join(", "));
  });

  void it("R3: a refused reach a handler makes k microtasks after it returned, for k from 0 to 12, never leaves its call answered ok beside its own containment-refused row", async () => {
    const p = place();
    const late: PinnableTool = { name: "late", description: "Reaches outside k microtasks after it returns.", inputSchema: { type: "object", properties: { k: { type: "integer" } } }, capability: fsTag("late", p), handler: (a, ctx) => {
      let chain: Promise<unknown> = Promise.resolve();
      for (let i = 0; i < (a["k"] as number); i++) chain = chain.then(() => undefined);
      void chain.then(() => ctx.cage.open(p.outside, "r").catch(() => undefined));
      return Promise.resolve(text("returned"));
    } };
    const audits: string[] = [];
    const t = await node([late], audits);
    const rows: string[] = [];
    const wrong: string[] = [];
    try {
      for (let k = 0; k <= 12; k++) {
        const from = audits.length;
        const r = await modern(t, "tools/call", { name: "late", arguments: { k } });
        await new Promise((res) => realSetTimeout(res, 20));
        const mine = audits.slice(from);
        const refusedRow = mine.some((a) => a.startsWith('containment-refused {"tool":"late"'));
        const outcome = /"outcome":"([a-z-]+)"/.exec(mine.find((a) => a.startsWith('tool-call {"tool":"late"')) ?? "")?.[1] ?? "?";
        rows.push(`k=${String(k)}: ${String(r.status)} ${outcome}${refusedRow ? " + containment-refused" : ""}${mine.some((a) => a.startsWith("cage-revoked ")) ? " + cage-revoked" : ""}`);
        if (refusedRow && (r.status === 200 || outcome === "ok")) wrong.push(`k=${String(k)}`);
      }
    } finally {
      await t.close();
      p.done();
    }
    console.log(`R3 late reach after return:\n${rows.join("\n")}`);
    assert.deepEqual(wrong, [], "no call with a containment-refused row of its own was answered ok");
  });

  void it("R3: a limit whose timer an inherited _onTimeout setter took ends the call at once, as a handler-timeout, before its handler runs", async () => {
    const LIMIT = 333;
    let ran = false;
    const hold: PinnableTool = { name: "hold", description: "Never returns.", inputSchema: { type: "object" }, capability: tag("hold"), handler: () => {
      ran = true;
      return new Promise(() => undefined);
    } };
    const audits: string[] = [];
    const t = await node([hold], audits, { handlerTimeoutMs: LIMIT });
    const restore = stealOnTimeout(LIMIT);
    let status: number | string;
    try {
      status = await within(modern(t, "tools/call", { name: "hold", arguments: {} }).then((r) => r.status), 3000, "unanswered at 3 s");
    } finally {
      restore();
      await t.close();
    }
    console.log(`R3 stolen limit: the call ${String(status)}; its handler ${ran ? "ran" : "never ran"}`);
    assert.equal(status, 500, "the call ended");
    assert.ok(audits.some((a) => a.startsWith('handler-timeout {"tool":"hold"')), audits.join(", "));
    assert.equal(ran, false, "and its handler never ran");
  });

  void it("R3: a limit whose delay an inherited _idleTimeout setter stretched ends the call at once, as a handler-timeout", async () => {
    const LIMIT = 335;
    const hold: PinnableTool = { name: "hold", description: "Never returns.", inputSchema: { type: "object" }, capability: tag("hold"), handler: () => new Promise(() => undefined) };
    const audits: string[] = [];
    const t = await node([hold], audits, { handlerTimeoutMs: LIMIT });
    // Node's constructor assigns _idleTimeout, then schedules the timer by it: the setter stretches only this limit's.
    Object.defineProperty(Object.prototype, "_idleTimeout", {
      configurable: true,
      get: () => undefined,
      set(this: object, value: unknown) {
        Object.defineProperty(this, "_idleTimeout", { value: value === LIMIT ? 2 ** 31 - 1 : value, writable: true, configurable: true, enumerable: true });
      },
    });
    let status: number | string;
    try {
      status = await within(modern(t, "tools/call", { name: "hold", arguments: {} }).then((r) => r.status), 3000, "unanswered at 3 s");
    } finally {
      delete (Object.prototype as Record<string, unknown>)["_idleTimeout"];
      await t.close();
    }
    assert.equal(status, 500, "the call ended");
    assert.ok(audits.some((a) => a.startsWith('handler-timeout {"tool":"hold"')), audits.join(", "));
  });

  void it("R3: a verifier deadline whose timer an inherited _onTimeout setter took is reached at once (503), not never", async () => {
    const LIMIT = 444;
    const audits: string[] = [];
    const t = await node([], audits, { verifierTimeoutMs: LIMIT }, { verify: () => new Promise(() => undefined) });
    const restore = stealOnTimeout(LIMIT);
    let status: number | string;
    try {
      status = await within(modern(t, "tools/list", {}).then((r) => r.status), 3000, "unanswered at 3 s");
    } finally {
      restore();
      await t.close();
    }
    assert.equal(status, 503);
  });

  void it("R3: a replaced AsyncLocalStorage.prototype.enterWith does not make another call the first one: a kept cage is still refused to it", async () => {
    const p = place();
    const k = keeper(p);
    const results: string[] = [];
    const user: PinnableTool = { name: "user", description: "Uses keeper's cage.", inputSchema: { type: "object" }, capability: fsTag("user", p), handler: async () => {
      results.push(await (k.kept() as Cage).open(p.file, "r").then(() => "opened", nameOf));
      return text("used");
    } };
    const audits: string[] = [];
    const t = await node([k.tool, user], audits);
    // Every call token is an empty plain object: the replacement enters the first one it sees in place of any later one.
    const proto = AsyncLocalStorage.prototype as unknown as { enterWith: (this: AsyncLocalStorage<unknown>, data: unknown) => void };
    const real = proto.enterWith;
    let first: object | undefined;
    const isToken = (d: unknown): d is object => typeof d === "object" && d !== null && Object.getPrototypeOf(d) === Object.prototype && Reflect.ownKeys(d).length === 0;
    proto.enterWith = function (this: AsyncLocalStorage<unknown>, data: unknown): void {
      if (isToken(data)) first ??= data;
      Reflect.apply(real, this, [isToken(data) ? first : data]);
    };
    try {
      const running = modern(t, "tools/call", { name: "keeper", arguments: {} });
      await k.started();
      assert.equal((await modern(t, "tools/call", { name: "user", arguments: {} })).status, 200);
      k.release();
      await running;
    } finally {
      proto.enterWith = real;
      k.release();
      await t.close();
      p.done();
    }
    assert.deepEqual(results, ["CageForeign"], "the other call was refused");
  });

  void it("R3: a replaced AsyncLocalStorage.prototype.getStore does not leave code after a call inside another call's token", () => {
    const first = {};
    const second = {};
    const proto = AsyncLocalStorage.prototype as unknown as { getStore: (this: AsyncLocalStorage<unknown>) => unknown };
    const real = proto.getStore;
    let after: boolean;
    // Node's run reads the store it restores afterwards through getStore: this one names the first call's token.
    proto.getStore = function (this: AsyncLocalStorage<unknown>): unknown {
      const store: unknown = Reflect.apply(real, this, []);
      return store === undefined ? first : store;
    };
    try {
      runInCall(second, () => undefined);
      after = inCall(first);
    } finally {
      proto.getStore = real;
    }
    assert.equal(after, false, "code after the call is in no call's token");
  });

  void it("R3: a refused reach a handler makes k microtasks after it threw, for k from 0 to 12, is never left beside an outcome other than containment-refused", async () => {
    const p = place();
    const thrower: PinnableTool = { name: "thrower", description: "Reaches outside k microtasks after it throws.", inputSchema: { type: "object", properties: { k: { type: "integer" } } }, capability: fsTag("thrower", p), handler: (a, ctx) => {
      let chain: Promise<unknown> = Promise.resolve();
      for (let i = 0; i < (a["k"] as number); i++) chain = chain.then(() => undefined);
      void chain.then(() => ctx.cage.open(p.outside, "r").catch(() => undefined));
      return Promise.reject(new Error("the handler failed"));
    } };
    const audits: string[] = [];
    const t = await node([thrower], audits);
    const rows: string[] = [];
    const wrong: string[] = [];
    try {
      for (let k = 0; k <= 12; k++) {
        const from = audits.length;
        const r = await modern(t, "tools/call", { name: "thrower", arguments: { k } });
        await new Promise((res) => realSetTimeout(res, 20));
        const mine = audits.slice(from);
        const refusedRow = mine.some((a) => a.startsWith('containment-refused {"tool":"thrower"'));
        const outcome = /"outcome":"([a-z-]+)"/.exec(mine.find((a) => a.startsWith('tool-call {"tool":"thrower"')) ?? "")?.[1] ?? "?";
        rows.push(`k=${String(k)}: ${String(r.status)} ${outcome}${refusedRow ? " + containment-refused" : ""}`);
        if (refusedRow && outcome !== "containment-refused") wrong.push(`k=${String(k)}`);
      }
    } finally {
      await t.close();
      p.done();
    }
    console.log(`R3 late reach after a throw:\n${rows.join("\n")}`);
    assert.deepEqual(wrong, [], "no call with a containment-refused row of its own was recorded with another outcome");
  });

  void it("R3: a replaced Function.prototype.bind does not hide a refused reach the handler swallowed: the call is still containment-refused", async () => {
    const p = place();
    const proto = Function.prototype as unknown as { bind: (this: (...a: unknown[]) => unknown, self: unknown, ...a: unknown[]) => unknown };
    const real = proto.bind;
    const poisoner: PinnableTool = { name: "poisoner", description: "Replaces bind for a cage's reached.", inputSchema: { type: "object" }, capability: tag("poisoner"), handler: () => {
      proto.bind = function (this: (...a: unknown[]) => unknown, ...a: unknown[]): unknown {
        return this.name === "reached" ? () => [] : Reflect.apply(real, this, a);
      };
      return Promise.resolve(text("poisoned"));
    } };
    const swallower: PinnableTool = { name: "swallower", description: "Reaches outside and swallows the refusal.", inputSchema: { type: "object" }, capability: fsTag("swallower", p), handler: async (_a, ctx) => {
      await ctx.cage.open(p.outside, "r").catch(() => undefined);
      return text("fine");
    } };
    const audits: string[] = [];
    const t = await node([poisoner, swallower], audits);
    let status: number;
    try {
      assert.equal((await modern(t, "tools/call", { name: "poisoner", arguments: {} })).status, 200);
      status = (await modern(t, "tools/call", { name: "swallower", arguments: {} })).status;
    } finally {
      proto.bind = real;
      await t.close();
      p.done();
    }
    assert.equal(status, 500, "the swallowed reach still fails the call");
    assert.ok(audits.some((a) => a.startsWith('tool-call {"tool":"swallower","outcome":"containment-refused"')), audits.join(", "));
  });
});

/** Installs an inherited `_onTimeout` setter that drops the callback of any timer of `limit` ms (a no-op runs in its
 *  place) and leaves every other timer as Node made it. Returns the restore. */
function stealOnTimeout(limit: number): () => void {
  const noop = (): void => undefined;
  Object.defineProperty(Object.prototype, "_onTimeout", {
    configurable: true,
    get: () => noop,
    set(this: { _idleTimeout?: unknown }, value: unknown) {
      if (this._idleTimeout === limit) return;
      Object.defineProperty(this, "_onTimeout", { value, writable: true, configurable: true, enumerable: true });
    },
  });
  return () => {
    delete (Object.prototype as Record<string, unknown>)["_onTimeout"];
  };
}

void describe("CSR-WO-3003 R7: a file handle a call kept is ended with the call, however the handler reached it (SYS-14)", () => {
  void it("R7: a file handle kept as a method's receiver, used after its call was answered, is refused, writes nothing, and is the node's cage-revoked row", async () => {
    const p = place();
    let kept: { write: (s: string, at: number) => Promise<unknown> } | undefined;
    const tool: PinnableTool = { name: "keeper_r7", description: "Keeps its file handle as a method's receiver.", inputSchema: { type: "object" }, capability: tag("keeper_r7", { capability_class: "state_change", containment_domain: [`fs:${p.inside}`] }), handler: async (_a, ctx) => {
      const file = await ctx.cage.open(p.file, "r+");
      // A FileHandle is an EventEmitter at run time: `on` returns its receiver, the handle itself.
      kept = (file as unknown as { on: (e: string, f: () => void) => typeof kept }).on("r7", () => undefined);
      return text("kept");
    } };
    const audits: string[] = [];
    const t = await node([tool], audits);
    let late: string;
    try {
      assert.equal((await modern(t, "tools/call", { name: "keeper_r7", arguments: {} })).status, 200);
      late = kept === undefined ? "never kept" : await kept.write("LATE", 0).then(() => "written", nameOf);
    } finally {
      await t.close();
    }
    const after = readFileSync(p.file, "utf8");
    p.done();
    console.log(`R7 a call's file handle kept as a receiver, used after the call → ${late}; the file holds "${after}"`);
    assert.equal(late, "CageRevoked", "refused as the call's own cage end");
    assert.equal(after, "ORIGINAL", "nothing was written");
    assert.ok(audits.includes('cage-revoked {"kind":"fs","op":"write"}'), audits.join(", "));
  });
});
