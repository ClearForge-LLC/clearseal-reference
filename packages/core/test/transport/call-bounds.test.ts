// CSR-WO-3003 R3: a call's bounds through dispatch (SYS-14, SYS-15), proven with the cage's own fs handles, so every
// platform runs them, with no service manager. Each test that replaces a built-in replaces it only for the case it
// targets (a limit's value, a method's name, the call's token), restores it in `finally`, and bounds every wait with a
// timer captured before anything was replaced.

import assert from "node:assert/strict";
import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import { pbkdf2, randomBytes } from "node:crypto";
import { closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { type FileHandle, open as openFile } from "node:fs/promises";
import { type AddressInfo, connect as netConnect, createServer, type Socket } from "node:net";
import { describe, it } from "node:test";
import { MessageChannel, receiveMessageOnPort } from "node:worker_threads";
import process from "node:process";

import { type Cage, type CageEffects, type CageFile, recordingCageFactory } from "../../src/containment/cage.ts";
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
import { scratchBase } from "../fixtures/tmp.ts";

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
  const base = mkdtempSync(`${scratchBase()}/clearseal-r3-`);
  const inside = `${base}/inside`;
  mkdirSync(inside);
  writeFileSync(`${inside}/f.txt`, "ORIGINAL");
  writeFileSync(`${base}/secret.txt`, "SECRET");
  return { inside, file: `${inside}/f.txt`, outside: `${base}/secret.txt`, done: () => rmSync(base, { recursive: true, force: true }) };
}

const fsTag = (scope: string, p: Place) => tag(scope, { containment_domain: [`fs:${p.inside}`] });

/** SYS-14 (CSR-WO-3004 item 5): a call's limit, short beside busyPool's hold. */
const LIMIT_MS = 150;
/** Every thread of the pool kept busy for several times LIMIT_MS, so a step of the cage's that needs one (an open, a
 *  write, a stat, a directory's read) waits past the call's limit. */
function busyPool(jobs = 8): Promise<void> {
  let left = jobs;
  return new Promise((done) => {
    for (let i = 0; i < jobs; i++) {
      pbkdf2("p", "s", 3_000_000, 32, "sha256", () => {
        if (--left === 0) done();
      });
    }
  });
}
/** The call's own outcome: ended at its limit, by its row. */
function endedAtLimit(status: number, audits: string[], tool: string): void {
  assert.equal(status, 500, "the call ended at its limit");
  assert.ok(audits.some((a) => a.startsWith(`handler-timeout {"tool":"${tool}"`)), audits.join(", "));
}

async function node(tools: PinnableTool[], audits: string[], limits: Partial<Limits> = {}, verifier: Verifier = new TestBearerVerifier(), effects?: CageEffects): Promise<RunningTransport> {
  return startTransport({ registry: pinForTest(tools, compileSchema, DEFAULT_LIMITS, true, effects === undefined ? {} : { cageFor: (d, p) => recordingCageFactory(d, p, effects) }), serverInfo: { name: "x", version: "0" }, verifier, requestStateKey: randomBytes(32), config: { limits: { ...DEFAULT_LIMITS, ...limits } }, audit: (e, f) => audits.push(`${e} ${JSON.stringify(f)}`) });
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

  void it("R3, item 5: a replace still in flight at its call's limit is refused before its rename: the file is whole, no temporary file is left, and the use is the node's cage-revoked row", async () => {
    const p = place();
    let late: Promise<string> = Promise.resolve("never started");
    const replacer: PinnableTool = { name: "replacer", description: "Replaces a file.", inputSchema: { type: "object" }, capability: tag("replacer", { capability_class: "state_change", containment_domain: [`fs:${p.inside}`] }), handler: (_a, ctx) => {
      // The replace's steps after its first check wait for the pool, past the call's limit.
      void busyPool();
      late = ctx.cage.replace(p.file, new Uint8Array(4 << 20).fill(0x41)).then(() => "replaced", nameOf);
      return late.then(text);
    } };
    const audits: string[] = [];
    const t = await node([replacer], audits, { handlerTimeoutMs: LIMIT_MS });
    let outcome: string;
    let status: number;
    try {
      status = (await modern(t, "tools/call", { name: "replacer", arguments: {} })).status;
      outcome = await within(late, 10_000, "unsettled");
    } finally {
      await t.close();
    }
    const content = readFileSync(p.file, "utf8");
    const left = readdirSync(p.inside);
    p.done();
    console.log(`R3 replace at its call's limit: ${outcome}; the file ${content === "ORIGINAL" ? "whole" : "replaced"}; in the directory: ${left.join(", ")}`);
    endedAtLimit(status, audits, "replacer");
    assert.equal(outcome, "CageRevoked", "the replace was refused once its call had ended");
    assert.equal(content, "ORIGINAL", "the file was never replaced");
    assert.deepEqual(left, ["f.txt"], "no temporary file is left");
    assert.ok(audits.includes('cage-revoked {"kind":"fs","op":"replace"}'), audits.join(", "));
  });
  void it("R9, item 5: an open in w still in flight at its call's limit truncates nothing: the file is whole, and the open is the node's cage-revoked row", async () => {
    const p = place();
    let late: Promise<string> = Promise.resolve("never started");
    const opener: PinnableTool = { name: "opener_r9", description: "Opens a file in w.", inputSchema: { type: "object" }, capability: tag("opener_r9", { capability_class: "state_change", containment_domain: [`fs:${p.inside}`] }), handler: (_a, ctx) => {
      // The open's checks, and the truncation after them, wait for the pool, past the call's limit.
      void busyPool();
      late = ctx.cage.open(p.file, "w").then(() => "opened", nameOf);
      return late.then(text);
    } };
    const audits: string[] = [];
    const t = await node([opener], audits, { handlerTimeoutMs: LIMIT_MS });
    let outcome: string;
    let status: number;
    try {
      status = (await modern(t, "tools/call", { name: "opener_r9", arguments: {} })).status;
      outcome = await within(late, 10_000, "unsettled");
    } finally {
      await t.close();
    }
    const content = readFileSync(p.file, "utf8");
    p.done();
    console.log(`R9 an open in w at its call's limit: ${outcome}; the file holds "${content}"`);
    endedAtLimit(status, audits, "opener_r9");
    assert.equal(content, "ORIGINAL", "the file was not truncated after the call ended");
    assert.equal(outcome, "CageRevoked", "the open was refused once its call had ended");
    assert.ok(audits.includes('cage-revoked {"kind":"fs","op":"open"}'), audits.join(", "));
  });
  void it("R9, item 5: a list still in flight at its call's limit answers nothing, and is the node's cage-revoked row", async () => {
    const p = place();
    let late: Promise<string> = Promise.resolve("never started");
    const lister: PinnableTool = { name: "lister_r9", description: "Lists a directory.", inputSchema: { type: "object" }, capability: tag("lister_r9", { containment_domain: [`fs:${p.inside}`] }), handler: (_a, ctx) => {
      // The directory's open and read wait for the pool, past the call's limit.
      void busyPool();
      late = ctx.cage.list(p.inside).then((names) => `answered ${JSON.stringify(names)}`, nameOf);
      return late.then(text);
    } };
    const audits: string[] = [];
    const t = await node([lister], audits, { handlerTimeoutMs: LIMIT_MS });
    let outcome: string;
    let status: number;
    try {
      status = (await modern(t, "tools/call", { name: "lister_r9", arguments: {} })).status;
      outcome = await within(late, 10_000, "unsettled");
    } finally {
      await t.close();
    }
    p.done();
    console.log(`R9 a list at its call's limit: ${outcome}`);
    endedAtLimit(status, audits, "lister_r9");
    assert.equal(outcome, "CageRevoked", "the list gave no answer once its call had ended");
    assert.ok(audits.includes('cage-revoked {"kind":"fs","op":"list"}'), audits.join(", "));
  });
  void it("R9, item 5: a list still in flight at its call's limit that then fails is refused, not its error, and is the node's cage-revoked row", async () => {
    const p = place();
    let late: Promise<string> = Promise.resolve("never started");
    const lister: PinnableTool = { name: "lister_gone_r9", description: "Lists a missing directory.", inputSchema: { type: "object" }, capability: tag("lister_gone_r9", { containment_domain: [`fs:${p.inside}`] }), handler: (_a, ctx) => {
      // The directory's open waits for the pool, and fails, past the call's limit.
      void busyPool();
      late = ctx.cage.list(`${p.inside}/missing`).then((names) => `answered ${JSON.stringify(names)}`, nameOf);
      return late.then(text);
    } };
    const audits: string[] = [];
    const t = await node([lister], audits, { handlerTimeoutMs: LIMIT_MS });
    let outcome: string;
    let status: number;
    try {
      status = (await modern(t, "tools/call", { name: "lister_gone_r9", arguments: {} })).status;
      outcome = await within(late, 10_000, "unsettled");
    } finally {
      await t.close();
    }
    p.done();
    console.log(`R9 a failing list at its call's limit: ${outcome}`);
    endedAtLimit(status, audits, "lister_gone_r9");
    assert.equal(outcome, "CageRevoked", "the list's late failure reached its caller as itself");
    assert.ok(audits.includes('cage-revoked {"kind":"fs","op":"list"}'), audits.join(", "));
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

void describe("CSR-WO-3003 R8: a call's handler holds only the cage's facade over a file or a connection (SYS-14)", () => {
  type Writer = { write: (s: string, at?: number) => Promise<unknown> };
  // Started inside a promise chain, so a write that throws at once is an outcome like one that rejects.
  const kept = async (w: Writer | undefined, at?: number): Promise<string> => (w === undefined ? "never kept" : Promise.resolve().then(() => w.write("LATE", at)).then(() => "written", nameOf));
  /** A copy of `held` made by transfer, or the error's name. */
  const copied = (held: unknown): unknown => {
    try {
      return structuredClone(held, { transfer: [held as never] });
    } catch (err) {
      return nameOf(err);
    }
  };
  const posted = (held: unknown): unknown => {
    const { port1, port2 } = new MessageChannel();
    try {
      port1.postMessage(held, [held as never]);
      return receiveMessageOnPort(port2)?.message as unknown;
    } catch (err) {
      return nameOf(err);
    } finally {
      port1.close();
      port2.close();
    }
  };

  void it("R7: a file a call kept, used after its call was answered, is refused, writes nothing, and is the node's cage-revoked row", async () => {
    const p = place();
    let file: Writer | undefined;
    const tool: PinnableTool = { name: "keeper_r7", description: "Keeps its file.", inputSchema: { type: "object" }, capability: tag("keeper_r7", { capability_class: "state_change", containment_domain: [`fs:${p.inside}`] }), handler: async (_a, ctx) => {
      file = await ctx.cage.open(p.file, "r+");
      return text("kept");
    } };
    const audits: string[] = [];
    const t = await node([tool], audits);
    let late: string;
    try {
      assert.equal((await modern(t, "tools/call", { name: "keeper_r7", arguments: {} })).status, 200);
      late = await kept(file, 0);
    } finally {
      await t.close();
    }
    const after = readFileSync(p.file, "utf8");
    p.done();
    console.log(`R7 a call's kept file, used after the call → ${late}; the file holds "${after}"`);
    assert.equal(late, "CageRevoked", "refused as the call's own cage end");
    assert.equal(after, "ORIGINAL", "nothing was written");
    assert.ok(audits.includes('cage-revoked {"kind":"fs","op":"write"}'), audits.join(", "));
  });

  void it("R8: through dispatch, a copy made by transfer, a stream, and the prototype's write while a long read is in flight write nothing after the call; the read, waited for, ends within the call (round 3), and the file's own late write is the node's cage-revoked row", async () => {
    const p = place();
    writeFileSync(p.file, Buffer.concat([Buffer.from("ORIGINAL"), Buffer.alloc(16 << 20, 0x2e)]));
    const attempts: string[] = [];
    const uses: (() => Promise<string>)[] = [];
    let reading: Promise<string> = Promise.resolve("never started");
    const tool: PinnableTool = { name: "routes_r8", description: "Tries every route to keep its file.", inputSchema: { type: "object" }, capability: tag("routes_r8", { capability_class: "state_change", containment_domain: [`fs:${p.inside}`] }), handler: async (_a, ctx) => {
      for (const route of [copied, posted]) {
        const copy = route(await ctx.cage.open(p.file, "r+"));
        attempts.push(typeof copy === "string" ? copy : "a copy");
        if (typeof copy !== "string") uses.push(() => kept(copy as Writer, 0));
      }
      const streamed = (await ctx.cage.open(p.file, "r+")) as unknown as Record<string, unknown>;
      const make = streamed["createWriteStream"];
      attempts.push(typeof make === "function" ? "stream made" : "no stream");
      if (typeof make === "function") {
        const stream = (make as (o: object) => NodeJS.WritableStream & { removeAllListeners: (e: string) => unknown }).call(streamed, { start: 0, autoClose: false });
        stream.removeAllListeners("close");
        uses.push(() => new Promise((resolve) => {
          stream.on("error", (err: Error) => { resolve(err.name); });
          stream.write("LATE", (err) => { resolve(err ? err.name : "written"); });
        }));
      }
      const file = await ctx.cage.open(p.file, "r+");
      reading = file.readFile().then(() => "read whole", nameOf);
      const write = (Object.getPrototypeOf(file) as Record<string, unknown> | null)?.["write"];
      attempts.push(typeof write === "function" ? "prototype write" : "no prototype");
      if (typeof write === "function") uses.push(() => kept({ write: (s, at) => (write as (s: string, at?: number) => Promise<unknown>).call(file, s, at) }, 0));
      uses.push(() => kept(file, 0));
      return text("kept");
    } };
    const audits: string[] = [];
    const t = await node([tool], audits);
    let outcome: string[];
    let read: string;
    try {
      assert.equal((await modern(t, "tools/call", { name: "routes_r8", arguments: {} })).status, 200);
      outcome = await Promise.all(uses.map((u) => u()));
      read = await within(reading, 5000, "unsettled");
    } finally {
      await t.close();
    }
    const head = readFileSync(p.file).subarray(0, 8).toString("utf8");
    p.done();
    console.log(`R8 routes to a call's kept file: ${JSON.stringify(attempts)}; the late uses → ${JSON.stringify(outcome)}; the long read → ${read}; the file begins "${head}"`);
    assert.equal(head, "ORIGINAL", "nothing was written after the call, by any route");
    assert.deepEqual(attempts, ["DataCloneError", "DataCloneError", "no stream", "no prototype"], "no copy, stream or prototype to reach");
    assert.deepEqual(outcome, ["CageRevoked"], "the file's own write is refused");
    // Round 3 (F118): the read the handler had not awaited is the call's own, waited for to its last step; an operation
    // still running at the call's limit is refused (the item 5 limit tests below).
    assert.equal(read, "read whole", "the read in flight when the handler returned ends within the call");
    assert.ok(audits.includes('cage-revoked {"kind":"fs","op":"write"}'), audits.join(", "));
    assert.ok(!audits.some((a) => a.startsWith('cage-revoked {"kind":"fs","op":"readFile"')), audits.join(", "));
  });

  void it("R8: through dispatch, a copy of a connection made by transfer sends nothing after the call; the connection's own late write is the node's cage-revoked row", async () => {
    let got = "";
    const conns: Socket[] = [];
    const server = createServer((c) => {
      conns.push(c);
      c.on("error", () => undefined);
      c.on("data", (d: Buffer) => {
        got += d.toString("utf8");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    // The cage judges the name; the effect connects to the loopback address alone.
    const effects: CageEffects = { open: (path, flags) => openFile(path, flags), service: () => Promise.reject(new Error("no service in this test")), connect: (_host, p) => new Promise((resolve, reject) => {
      const c = netConnect({ host: "127.0.0.1", port: p });
      c.once("connect", () => { resolve(c); });
      c.once("error", reject);
    }) };
    const attempts: string[] = [];
    const uses: (() => Promise<string>)[] = [];
    const tool: PinnableTool = { name: "socket_r8", description: "Tries to keep a copy of its connection.", inputSchema: { type: "object" }, capability: tag("socket_r8", { capability_class: "state_change", containment_domain: [`host:peer.test:${String(port)}`] }), handler: async (_a, ctx) => {
      for (const route of [copied, posted]) {
        const sock = await ctx.cage.connect("peer.test", port);
        const copy = route(sock);
        attempts.push(typeof copy === "string" ? copy : "a copy");
        if (typeof copy !== "string") {
          (copy as Socket).on("error", () => undefined);
          uses.push(() => new Promise((resolve) => {
            (copy as Socket).write("LATE", (err) => { resolve(err ? err.name : "written"); });
          }));
        }
        await sock.write("EARLY");
        uses.push(() => kept(sock));
      }
      return text("kept");
    } };
    const audits: string[] = [];
    const t = await node([tool], audits, {}, new TestBearerVerifier(), effects);
    let outcome: string[];
    try {
      assert.equal((await modern(t, "tools/call", { name: "socket_r8", arguments: {} })).status, 200);
      outcome = await Promise.all(uses.map((u) => u()));
      await new Promise((r) => realSetTimeout(r, 50));
    } finally {
      await t.close();
      for (const c of conns) c.destroy();
      await new Promise<void>((resolve) => server.close(() => { resolve(); }));
    }
    console.log(`R8 routes to a call's kept connection: ${JSON.stringify(attempts)}; the late uses → ${JSON.stringify(outcome)}; the peer got "${got}"`);
    assert.equal(got, "EARLYEARLY", "only what was sent during the call arrived");
    assert.deepEqual(attempts, ["DataCloneError", "DataCloneError"], "no copy to reach");
    assert.deepEqual(outcome, ["CageRevoked", "CageRevoked"]);
    assert.ok(audits.includes('cage-revoked {"kind":"net","op":"write"}'), audits.join(", "));
  });

  void it("R8, item 5: through dispatch, a write still queued at its call's limit lands in its own file and no other, is refused, and is the node's cage-revoked row", async () => {
    const p = place();
    const other = `${p.inside}/other.txt`;
    writeFileSync(other, "UNTOUCHED");
    let pending: Promise<string> = Promise.resolve("never started");
    const tool: PinnableTool = { name: "queued_r8", description: "Writes behind a busy pool.", inputSchema: { type: "object" }, capability: tag("queued_r8", { capability_class: "state_change", containment_domain: [`fs:${p.inside}`] }), handler: async (_a, ctx) => {
      const file = await ctx.cage.open(p.file, "r+");
      // The write waits in its queue for the pool, past the call's limit.
      void busyPool();
      pending = kept(file, 0);
      return pending.then(text);
    } };
    const audits: string[] = [];
    const t = await node([tool], audits, { handlerTimeoutMs: LIMIT_MS });
    let outcome: string;
    let status: number;
    try {
      status = (await modern(t, "tools/call", { name: "queued_r8", arguments: {} })).status;
      // The next open in the process: had the descriptor been closed under the write, this could take its number.
      const next = openSync(other, "r+");
      outcome = await within(pending, 20_000, "unsettled");
      closeSync(next);
    } finally {
      await t.close();
    }
    const [own, theirs] = [readFileSync(p.file, "utf8"), readFileSync(other, "utf8")];
    p.done();
    console.log(`R8 a write queued at the call's limit → ${outcome}; the file holds "${own}", the next file opened holds "${theirs}"`);
    endedAtLimit(status, audits, "queued_r8");
    assert.equal(theirs, "UNTOUCHED", "the queued write landed in no other file");
    assert.equal(outcome, "CageRevoked", "the write that settled after the end is refused");
    assert.equal(own, "LATEINAL", "the one bounded step in flight at the end landed in its own file (a stated limit)");
    assert.ok(audits.includes('cage-revoked {"kind":"fs","op":"write"}'), audits.join(", "));
  });
  void it("R8: tool B writes nothing into tool A's domain through what A kept from its call: the copy was never made, and B's write through A's file is refused and is the node's cage-revoked row", async () => {
    const p = place();
    const theirs = p.file;
    const mine = mkdtempSync(`${scratchBase()}/clearseal-r8-b-`);
    let copy: unknown;
    let file: Writer | undefined;
    const a: PinnableTool = { name: "domain_a", description: "Keeps what it can of its file.", inputSchema: { type: "object" }, capability: tag("domain_a", { capability_class: "state_change", containment_domain: [`fs:${p.inside}`] }), handler: async (_x, ctx) => {
      copy = copied(await ctx.cage.open(theirs, "r+"));
      file = await ctx.cage.open(theirs, "r+");
      return text("kept");
    } };
    const used: string[] = [];
    const b: PinnableTool = { name: "domain_b", description: "Writes through what A kept.", inputSchema: { type: "object" }, capability: tag("domain_b", { capability_class: "state_change", containment_domain: [`fs:${mine}`] }), handler: async () => {
      used.push(typeof copy === "string" ? copy : await kept(copy as Writer, 0));
      used.push(await kept(file, 0));
      return text("done");
    } };
    const audits: string[] = [];
    const t = await node([a, b], audits);
    try {
      assert.equal((await modern(t, "tools/call", { name: "domain_a", arguments: {} })).status, 200);
      assert.equal((await modern(t, "tools/call", { name: "domain_b", arguments: {} })).status, 200);
    } finally {
      await t.close();
    }
    const content = readFileSync(theirs, "utf8");
    p.done();
    rmSync(mine, { recursive: true, force: true });
    console.log(`R8 tool B through what tool A kept → ${JSON.stringify(used)}; A's file holds "${content}"; rows: ${audits.filter((x) => x.startsWith("cage-")).join(", ")}`);
    assert.equal(content, "ORIGINAL", "nothing reached A's domain from B's call");
    assert.deepEqual(used, ["DataCloneError", "CageRevoked"], "the copy was never made; A's file is refused to B");
    assert.ok(audits.includes('cage-revoked {"kind":"fs","op":"write"}'), audits.join(", "));
  });
});

/** Opens as the cage's default does, after `delay` settles, and returns a handle whose `stat` answers `stat`'s
 *  replacement when given (a test's file type), or the real one, calling `after(n)` once the n-th has settled. */
function effectsWith(open: { delay?: () => Promise<void>; stat?: () => unknown; after?: (n: number) => void }): CageEffects {
  return {
    open: async (path, flags) => {
      await open.delay?.();
      const handle = await openFile(path, flags);
      const real = handle.stat.bind(handle) as (o?: unknown) => Promise<unknown>;
      let n = 0;
      Object.defineProperty(handle, "stat", { value: async (o?: unknown) => {
        const answer = open.stat === undefined ? await real(o) : open.stat();
        open.after?.(++n);
        return answer;
      } });
      return handle;
    },
    connect: () => Promise.reject(new Error("no network in this test")),
    service: () => Promise.reject(new Error("no service in this test")),
  };
}
/** What a FIFO's stat answers. */
const fifoStat = (): unknown => ({ isFile: () => false, isDirectory: () => false, isFIFO: () => true, isSocket: () => false, isCharacterDevice: () => false, isBlockDevice: () => false, isSymbolicLink: () => false });
/** The call's own row, and every row after it. */
const fromCallRow = (audits: string[], tool: string): string[] => audits.slice(audits.findIndex((a) => a.startsWith(`tool-call {"tool":"${tool}"`)));

void describe("CSR-WO-3004 item 5: dispatch waits for its cage's operations in flight, within the call's limit (SYS-14)", () => {
  void it("SYS-14 (item 5): operations a handler did not await are waited for and are its call's: a replace, an open in w, a list and a queued write have landed when the call is answered, and no row follows the call's own", async () => {
    const p = place();
    const truncated = `${p.inside}/w.txt`;
    writeFileSync(truncated, "WHOLE");
    const queued = `${p.inside}/q.txt`;
    writeFileSync(queued, "ORIGINAL");
    const outcomes: string[] = [];
    const settle = (name: string) => (value: unknown): void => {
      outcomes.push(`${name}: ${value instanceof Error ? value.name : "ok"}`);
    };
    const tool: PinnableTool = { name: "leaver", description: "Starts four operations and returns.", inputSchema: { type: "object" }, capability: tag("leaver", { capability_class: "state_change", containment_domain: [`fs:${p.inside}`] }), handler: async (_a, ctx) => {
      const file = await ctx.cage.open(queued, "r+");
      // Every operation below waits for the pool, so each is still in flight when the handler returns.
      void busyPool();
      void file.write("LATE", 0).then(settle("write"), settle("write"));
      void ctx.cage.replace(p.file, new TextEncoder().encode("NEW")).then(settle("replace"), settle("replace"));
      void ctx.cage.open(truncated, "w").then(settle("open"), settle("open"));
      void ctx.cage.list(p.inside).then(settle("list"), settle("list"));
      return text("returned");
    } };
    const audits: string[] = [];
    const t = await node([tool], audits);
    let status: number;
    let atAnswer: string[];
    try {
      status = (await modern(t, "tools/call", { name: "leaver", arguments: {} })).status;
      atAnswer = [readFileSync(p.file, "utf8"), readFileSync(truncated, "utf8"), readFileSync(queued, "utf8"), [...outcomes].sort().join(", ")];
      await new Promise((r) => realSetTimeout(r, 300));
    } finally {
      await t.close();
    }
    p.done();
    console.log(`ITEM5 left in flight, at the answer: ${JSON.stringify(atAnswer)}; rows from the call's: ${fromCallRow(audits, "leaver").join(" | ")}`);
    assert.equal(status, 200, audits.join(", "));
    assert.deepEqual(atAnswer, ["NEW", "", "LATEINAL", "list: ok, open: ok, replace: ok, write: ok"], "each landed, and was answered, before the call was");
    assert.equal(fromCallRow(audits, "leaver").length, 1, `no row after the call's own: ${audits.join(", ")}`);
    assert.ok(audits.some((a) => a.startsWith('tool-call {"tool":"leaver","outcome":"ok"')), audits.join(", "));
  });

  void it("SYS-14 (item 5): a file's write its handler did not await, alone in flight, is waited for and lands before the call is answered", async () => {
    const p = place();
    let outcome = "never started";
    const tool: PinnableTool = { name: "writer_left", description: "Starts a write and returns.", inputSchema: { type: "object" }, capability: tag("writer_left", { capability_class: "state_change", containment_domain: [`fs:${p.inside}`] }), handler: async (_a, ctx) => {
      const file = await ctx.cage.open(p.file, "r+");
      // The write waits for the pool, so it is still queued when the handler returns.
      void busyPool();
      void file.write("LATE", 0).then(() => (outcome = "written"), (err: unknown) => (outcome = nameOf(err)));
      return text("returned");
    } };
    const audits: string[] = [];
    const t = await node([tool], audits);
    let status: number;
    let atAnswer: string[];
    try {
      status = (await modern(t, "tools/call", { name: "writer_left", arguments: {} })).status;
      atAnswer = [readFileSync(p.file, "utf8"), outcome];
    } finally {
      await t.close();
    }
    p.done();
    console.log(`ITEM5 a write left in flight, at the answer: ${JSON.stringify(atAnswer)}`);
    assert.equal(status, 200, audits.join(", "));
    assert.deepEqual(atAnswer, ["LATEINAL", "written"], "the write landed, and was answered, before the call was");
    assert.ok(!audits.some((a) => a.startsWith("cage-revoked ")), audits.join(", "));
  });

  void it("SYS-14 (item 5): a refusal an operation the handler did not await meets is its call's: the call is containment-refused and the refusal's row comes before the call's", async () => {
    const p = place();
    // The open's descriptor turns out to be a FIFO 50 ms after the handler returned.
    const effects = effectsWith({ delay: () => new Promise((r) => realSetTimeout(r, 50)), stat: fifoStat });
    const tool: PinnableTool = { name: "late_refusal", description: "Starts an open and returns.", inputSchema: { type: "object" }, capability: tag("late_refusal", { containment_domain: [`fs:${p.inside}`] }), handler: (_a, ctx) => {
      void ctx.cage.open(p.file, "r").catch(() => undefined);
      return Promise.resolve(text("returned"));
    } };
    const audits: string[] = [];
    const t = await node([tool], audits, {}, undefined, effects);
    let status: number;
    try {
      status = (await modern(t, "tools/call", { name: "late_refusal", arguments: {} })).status;
      await new Promise((r) => realSetTimeout(r, 200));
    } finally {
      await t.close();
    }
    p.done();
    console.log(`ITEM5 a refusal met after the handler returned: ${audits.join(" | ")}`);
    assert.equal(status, 500, "the call failed by its containment");
    assert.ok(audits.some((a) => a.startsWith('tool-call {"tool":"late_refusal","outcome":"containment-refused"')), audits.join(", "));
    const refused = audits.findIndex((a) => a.startsWith("containment-refused "));
    assert.ok(refused !== -1 && refused < audits.findIndex((a) => a.startsWith("tool-call ")), `the refusal's row comes first: ${audits.join(", ")}`);
    assert.equal(fromCallRow(audits, "late_refusal").length, 1, `no row after the call's own: ${audits.join(", ")}`);
  });

  void it("SYS-14 (item 5): a refusal an operation meets after its call ended at its limit is the node's cage-revoked row, never a containment-refused row after the call's own", async () => {
    const p = place();
    let release = (): void => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const effects = effectsWith({ delay: () => gate, stat: fifoStat });
    let late: Promise<string> = Promise.resolve("never started");
    const tool: PinnableTool = { name: "past_limit", description: "Opens behind a gate.", inputSchema: { type: "object" }, capability: tag("past_limit", { containment_domain: [`fs:${p.inside}`] }), handler: (_a, ctx) => {
      late = ctx.cage.open(p.file, "r").then(() => "opened", nameOf);
      return late.then(text);
    } };
    const audits: string[] = [];
    const t = await node([tool], audits, { handlerTimeoutMs: LIMIT_MS }, undefined, effects);
    let status: number;
    let outcome: string;
    try {
      status = (await modern(t, "tools/call", { name: "past_limit", arguments: {} })).status;
      release();
      outcome = await within(late, 5000, "unsettled");
    } finally {
      await t.close();
    }
    p.done();
    console.log(`ITEM5 a refusal met after the limit: ${outcome}; ${audits.join(" | ")}`);
    endedAtLimit(status, audits, "past_limit");
    assert.equal(outcome, "CageRevoked");
    assert.ok(!audits.some((a) => a.startsWith("containment-refused ")), `no containment-refused row: ${audits.join(", ")}`);
    assert.ok(audits.includes('cage-revoked {"kind":"fs","op":"open"}'), audits.join(", "));
  });

  void it("SYS-14 (item 5): a call whose handler returned while an operation it started never settles is answered at its limit, and the operation's late outcome is the node's cage-revoked row", async () => {
    const p = place();
    let release = (): void => undefined;
    const gate = new Promise<void>((r) => (release = r));
    let late: Promise<string> = Promise.resolve("never started");
    const tool: PinnableTool = { name: "left_open", description: "Starts an open behind a gate and returns.", inputSchema: { type: "object" }, capability: tag("left_open", { containment_domain: [`fs:${p.inside}`] }), handler: (_a, ctx) => {
      late = ctx.cage.open(p.file, "r").then(() => "opened", nameOf);
      return Promise.resolve(text("returned"));
    } };
    const audits: string[] = [];
    const t = await node([tool], audits, { handlerTimeoutMs: LIMIT_MS }, undefined, effectsWith({ delay: () => gate }));
    let status: number | string;
    let outcome: string;
    try {
      status = await within(modern(t, "tools/call", { name: "left_open", arguments: {} }).then((r) => r.status), 3000, "unanswered at 3 s");
      release();
      outcome = await within(late, 5000, "unsettled");
    } finally {
      release();
      await t.close();
    }
    p.done();
    console.log(`ITEM5 an operation that never settles: the call ${String(status)}; the open ${outcome}`);
    assert.equal(status, 500, "the call was answered at its limit");
    assert.ok(audits.some((a) => a.startsWith('handler-timeout {"tool":"left_open"')), audits.join(", "));
    assert.equal(outcome, "CageRevoked", "the open that landed after the end was refused");
    assert.ok(audits.includes('cage-revoked {"kind":"fs","op":"open"}'), audits.join(", "));
  });

  void it("SYS-14 (round 3, F118): a writeFile the handler did not await, still running at its call's limit, starts no step after the call is answered: it is refused as the node's cage-revoked, and its file is closed", async () => {
    const p = place();
    const STEP = 65536;
    const total = 10 * STEP;
    let started = 0;
    let closes = 0;
    // Each native write waits 60 ms first, so the call's limit (150 ms) lands with the operation part done.
    const effects: CageEffects = { ...effectsWith({}), open: (path, flags) => openFile(path, flags).then((h) => Object.create(h, {
      write: { value: async (b: Uint8Array, o: number, l: number, at: number | null) => {
        started += 1;
        await new Promise((resolve) => realSetTimeout(resolve, 60));
        return h.write(b, o, l, at);
      } },
      close: { value: () => {
        closes += 1;
        return h.close();
      } },
    }) as FileHandle) };
    let late: Promise<string> = Promise.resolve("never started");
    const tool: PinnableTool = { name: "long_write", description: "Starts a long write and returns.", inputSchema: { type: "object" }, capability: tag("long_write", { capability_class: "state_change", containment_domain: [`fs:${p.inside}`] }), handler: async (_a, ctx) => {
      const f = await ctx.cage.open(p.file, "w");
      late = f.writeFile(new Uint8Array(total)).then(() => "written", nameOf);
      return text("returned");
    } };
    const audits: string[] = [];
    const t = await node([tool], audits, { handlerTimeoutMs: LIMIT_MS }, undefined, effects);
    let status: number;
    let startedAtAnswer: number;
    let outcome: string;
    try {
      status = (await modern(t, "tools/call", { name: "long_write", arguments: {} })).status;
      startedAtAnswer = started;
      outcome = await within(late, 5000, "unsettled");
      await new Promise((resolve) => realSetTimeout(resolve, 200));
    } finally {
      await t.close();
    }
    const size = readFileSync(p.file).length;
    p.done();
    console.log(`F118 a write running at its call's limit: the call ${String(status)}; native writes started ${String(startedAtAnswer)} by the answer, ${String(started)} in all; the file ${String(size)} of ${String(total)} bytes; the write ${outcome}`);
    assert.equal(status, 500, "answered at its limit");
    assert.ok(audits.some((a) => a.startsWith('handler-timeout {"tool":"long_write"')), audits.join(", "));
    assert.ok(startedAtAnswer > 0 && startedAtAnswer < total / STEP, "the limit landed with the operation part done");
    assert.equal(started, startedAtAnswer, "no step started after the call was answered");
    assert.ok(size <= started * STEP && size < total, "only the steps started before the answer");
    assert.equal(outcome, "CageRevoked");
    assert.ok(audits.includes('cage-revoked {"kind":"fs","op":"writeFile"}'), audits.join(", "));
    assert.equal(closes, 1, "the file was closed once its step settled");
  });

  void it("SYS-14 (item 5): a paced replace or open in w whose call reaches its limit at each of the operation's steps never changes the file after the call's end, in 30 trials", async () => {
    const linux = process.platform === "linux";
    // The stats each operation's checks make before its destructive step: the open's (two on Linux, one elsewhere),
    // then for a replace the temporary file's own (three on Linux, two elsewhere).
    const steps = { replace: linux ? 5 : 3, open: linux ? 2 : 1 };
    const landed = { replace: 0, open: 0 };
    for (let trial = 0; trial < 30; trial++) {
      const op = trial % 2 === 0 ? "replace" : "open";
      const at = (Math.floor(trial / 2) % steps[op]) + 1;
      const p = place();
      // The pool is kept busy from the at-th stat on, so every step after it waits past the call's limit.
      let held: Promise<void> = Promise.resolve();
      const effects = effectsWith({ after: (n) => {
        if (n === at) held = busyPool(4);
      } });
      let late: Promise<string> = Promise.resolve("never started");
      const tool: PinnableTool = { name: "paced", description: "Replaces or truncates a file.", inputSchema: { type: "object" }, capability: tag("paced", { capability_class: "state_change", containment_domain: [`fs:${p.inside}`] }), handler: (_a, ctx) => {
        late = (op === "replace" ? ctx.cage.replace(p.file, new TextEncoder().encode("NEW")) : ctx.cage.open(p.file, "w")).then(() => "done", nameOf);
        return late.then(text);
      } };
      const audits: string[] = [];
      const t = await node([tool], audits, { handlerTimeoutMs: LIMIT_MS }, undefined, effects);
      let atAnswer: string;
      let outcome: string;
      try {
        await modern(t, "tools/call", { name: "paced", arguments: {} });
        atAnswer = readFileSync(p.file, "utf8");
        outcome = await within(late, 10_000, "unsettled");
      } finally {
        await t.close();
      }
      const after = readFileSync(p.file, "utf8");
      const left = readdirSync(p.inside);
      p.done();
      if (atAnswer !== "ORIGINAL") landed[op] += 1;
      // The next trial starts with the pool free.
      await held;
      assert.equal(after, atAnswer, `trial ${String(trial)} (${op}, the pool held from stat ${String(at)}): the file changed after the call's end (${outcome})`);
      assert.deepEqual(left, ["f.txt"], `trial ${String(trial)}: no temporary file is left`);
      assert.ok(!audits.some((a) => a.startsWith("containment-refused ")), audits.join(", "));
    }
    console.log(`ITEM5 paced probe: of 15 replaces ${String(landed.replace)} landed before their call's end, of 15 opens in w ${String(landed.open)}; none after`);
    assert.ok(landed.replace > 0 && landed.open > 0, "the probe reached each destructive step before the end in some trial");
  });

  void it("SYS-14 (item 5): a file's truncate grows it by at most one step's bytes", async () => {
    const p = place();
    let outcome = "";
    const tool: PinnableTool = { name: "grower", description: "Truncates a file longer.", inputSchema: { type: "object" }, capability: tag("grower", { capability_class: "state_change", containment_domain: [`fs:${p.inside}`] }), handler: async (_a, ctx) => {
      const file: CageFile = await ctx.cage.open(p.file, "r+");
      const step = 65536;
      const size = 8;
      outcome = await file.truncate(size + step + 1).then(() => "grown past a step", nameOf);
      await file.truncate(size + step);
      await file.truncate(2);
      await file.close();
      return text("returned");
    } };
    const audits: string[] = [];
    const t = await node([tool], audits);
    let status: number;
    try {
      status = (await modern(t, "tools/call", { name: "grower", arguments: {} })).status;
    } finally {
      await t.close();
    }
    const content = readFileSync(p.file, "utf8");
    p.done();
    console.log(`ITEM5 a truncate past one step: ${outcome}; the file after: "${content}"`);
    assert.equal(status, 200, audits.join(", "));
    assert.equal(outcome, "RangeError", "a truncate growing a file by more than a step is refused");
    assert.equal(content, "OR", "within a step, and shrinking, it truncates");
  });
});

void describe("CSR-WO-3004 item 6: code shared between calls, and the call's token (SYS-15)", () => {
  /** Two tools sharing one queue, as code shared between calls in one edition would: the first call starts the queue's
   *  pump (a timer, so the pump carries the first call's token) and holds until released; the second puts `job` on it
   *  and answers with the job's outcome. */
  function sharedQueue(p: Place, job: (ctx: { cage: Cage }, kept: Cage | undefined) => () => Promise<string>): { tools: PinnableTool[]; release: () => void; started: Promise<void> } {
    const jobs: (() => Promise<void>)[] = [];
    let kept: Cage | undefined;
    let release = (): void => undefined;
    const held = new Promise<void>((r) => (release = r));
    let markStarted = (): void => undefined;
    const started = new Promise<void>((r) => (markStarted = r));
    const first: PinnableTool = { name: "pump", description: "Runs the shared queue.", inputSchema: { type: "object" }, capability: tag("pump", { capability_class: "state_change", containment_domain: [`fs:${p.inside}/a`] }), handler: async (_a, ctx) => {
      kept = ctx.cage;
      const timer = setInterval(() => {
        const next = jobs.shift();
        if (next !== undefined) void next();
      }, 5);
      markStarted();
      await held;
      clearInterval(timer);
      return text("pumped");
    } };
    const second: PinnableTool = { name: "submit", description: "Puts a job on the shared queue.", inputSchema: { type: "object" }, capability: tag("submit", { capability_class: "state_change", containment_domain: [`fs:${p.inside}/b`] }), handler: (_a, ctx) =>
      new Promise((resolve) => {
        const run = job(ctx, kept);
        jobs.push(() => run().then((outcome) => resolve(text(outcome))));
      }) };
    return { tools: [first, second], release, started };
  }
  async function twoCalls(p: Place, job: (ctx: { cage: Cage }, kept: Cage | undefined) => () => Promise<string>): Promise<{ outcome: string; first: number; audits: string[] }> {
    mkdirSync(`${p.inside}/a`);
    mkdirSync(`${p.inside}/b`);
    const q = sharedQueue(p, job);
    const audits: string[] = [];
    const t = await node(q.tools, audits);
    let outcome: string;
    let firstStatus: number;
    try {
      const first = modern(t, "tools/call", { name: "pump", arguments: {} });
      await q.started;
      const r = await modern(t, "tools/call", { name: "submit", arguments: {} });
      outcome = String((JSON.parse(r.text) as { result?: { content?: { text?: string }[] } }).result?.content?.[0]?.text);
      q.release();
      firstStatus = (await first).status;
    } finally {
      q.release();
      await t.close();
    }
    return { outcome, first: firstStatus, audits };
  }

  void it("SYS-15 (item 6): an honest queue shared between calls that runs each job in its submitter's context serves each call through its own cage", async () => {
    const p = place();
    const { outcome, first, audits } = await twoCalls(p, (ctx) => AsyncResource.bind(() => ctx.cage.replace(`${p.inside}/b/out.txt`, new TextEncoder().encode("B")).then(() => "written", nameOf)));
    const written = readFileSync(`${p.inside}/b/out.txt`, "utf8");
    p.done();
    console.log(`ITEM6 a bound job on a shared queue: ${outcome}`);
    assert.equal(outcome, "written");
    assert.equal(written, "B");
    assert.equal(first, 200, "the first call is unaffected");
    assert.ok(!audits.some((a) => a.startsWith("cage-foreign ")), audits.join(", "));
  });

  void it("SYS-15 (item 6): a naive queue shared between calls runs a later call's job under the first call's token, where the later call's own cage refuses it (cage-foreign) and nothing is reached", async () => {
    const p = place();
    const { outcome, first, audits } = await twoCalls(p, (ctx) => () => ctx.cage.replace(`${p.inside}/b/out.txt`, new TextEncoder().encode("B")).then(() => "written", nameOf));
    const left = readdirSync(`${p.inside}/b`);
    p.done();
    console.log(`ITEM6 a job on a naive shared queue: ${outcome}`);
    assert.equal(outcome, "CageForeign", "the job's use of its own call's cage, under another call's token, is refused");
    assert.deepEqual(left, [], "nothing was written");
    assert.ok(audits.includes('cage-foreign {"kind":"fs","op":"replace"}'), audits.join(", "));
    assert.equal(first, 200, "the first call is unaffected");
  });

  void it("SYS-15 (item 6): a hostile queue that runs a later call's job through the first call's cage acts as the first call, only inside the first call's domain, and the later call's domain is not reached", async () => {
    const p = place();
    const { outcome, first, audits } = await twoCalls(p, (_ctx, kept) => () => {
      if (kept === undefined) return Promise.resolve("no cage kept");
      return kept.replace(`${p.inside}/b/out.txt`, new TextEncoder().encode("B")).then(() => "written into b", (err: unknown) => (err instanceof Error ? err.name : String(err)));
    });
    const left = readdirSync(`${p.inside}/b`);
    p.done();
    console.log(`ITEM6 a hostile job through the first call's cage: ${outcome}; ${audits.filter((a) => /^(containment-refused|cage-) /.test(a)).join(" | ")}`);
    assert.equal(outcome, "ContainmentRefusal", "the first call's cage refuses the later call's domain");
    assert.deepEqual(left, [], "nothing was written into the later call's domain");
    assert.ok(audits.some((a) => a.startsWith('containment-refused {"tool":"pump"')), "the refusal is the first call's, in its own row");
    assert.equal(first, 500, "and it fails the first call, as its own undeclared reach");
  });
});
