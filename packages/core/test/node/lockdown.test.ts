// CSR-WO-3004 items 1 and 2 (node/RULES.md NODE-2, NODE-3): the node's lockdown, from the core's side. The test runner
// starts every test process with V8's refusal of code from strings (scripts/test.mjs), as every start of the node
// carries it; this file starts a node in its own process, so the process is locked down from that start on, and the
// assertions after it read what any edition loaded later would find. The edition-shaped reproductions are in
// packages/teaching/test/lockdown.test.ts.

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { ChildProcess, spawnSync } from "node:child_process";
import diagnostics from "node:diagnostics_channel";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duplex, PassThrough, Readable, Transform, Writable } from "node:stream";
import { after, before, describe, it } from "node:test";

import { NETWORK_GLOBALS } from "../../src/node/lockdown.ts";
import { startNodeFromEnv } from "../../src/node/start.ts";
import { buildManifest, type PinnableTool, serializeManifest } from "../../src/pinning/manifest.ts";
import { AUDIENCE, ISSUER, TestIssuer } from "../auth/issuer.ts";
import { tag } from "../fixtures/tools.ts";
import { cleanEnv, ENTRY_SOURCE, REPO, startProcess, TEACHING_CONFIG } from "./process.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-lockdown-"));
const configSchema = {
  type: "object",
  "x-clearseal-env-prefix": "LDT_",
  properties: { LDT_RESOURCE_URL: { type: "string", "x-clearseal-setting": "resource-url" }, LDT_PORT: { type: "string", "x-clearseal-setting": "port", default: "0" } },
  required: ["LDT_RESOURCE_URL"],
  additionalProperties: false,
};
const pinned: PinnableTool[] = [{ name: "echo", description: "an echo", inputSchema: { type: "object" }, capability: tag("echo"), handler: () => Promise.resolve({ content: [] }) }];
let issuer: TestIssuer;
let env: NodeJS.ProcessEnv;

before(async () => {
  issuer = await TestIssuer.start();
  const manifest = join(DIR, "manifest.json");
  writeFileSync(manifest, serializeManifest(buildManifest(pinned)));
  const ca = join(DIR, "ca.pem");
  writeFileSync(ca, issuer.ca);
  env = { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree", AUDIT_STORE: "seam-only", CLEARSEAL_EDITION: "@clearseal/fixture", CLEARSEAL_MANIFEST: manifest, LDT_RESOURCE_URL: AUDIENCE, AUTH_ISSUER: ISSUER, AUTH_JWKS_URL: issuer.jwksUrl, AUTH_AUDIENCE: AUDIENCE, AUTH_JWKS_CA_FILE: ca };
});
after(async () => {
  await issuer.close();
  rmSync(DIR, { recursive: true, force: true });
});

/** A node started in this process; a start that throws is this test's failed assertion, naming the error. */
async function started(edition: Parameters<typeof startNodeFromEnv>[0]): Promise<Awaited<ReturnType<typeof startNodeFromEnv>>> {
  let error: unknown;
  const node = await startNodeFromEnv(edition, env, { audit: () => undefined }).catch((err: unknown) => {
    error = err;
    return undefined;
  });
  assert.ok(node !== undefined, `the node started: ${String(error)}`);
  return node;
}

/** Whether `obj` holds against edition code: frozen, or, for EventEmitter.prototype, sealed with every member read-only
 *  but Node's capture-rejections default (NODE-3's stated limit). */
function locked(obj: object): boolean {
  if (Object.isFrozen(obj)) return true;
  if (obj !== EventEmitter.prototype || Object.isExtensible(obj)) return false;
  return Reflect.ownKeys(obj).every((k) => {
    const d = Object.getOwnPropertyDescriptor(obj, k) as PropertyDescriptor;
    return d.configurable === false && (!("value" in d) || d.writable === false || (typeof k === "symbol" && k.description === "kCapture"));
  });
}

const objects = (list: [string, unknown][]): [string, object][] => list.map(([name, obj]) => [name, obj as object]);

/** One sample from each group the lockdown holds, as an edition could reach it, by name. */
function groups(): { intrinsics: [string, object][]; node: [string, object][]; globals: string[] } {
  const proto = Object.getPrototypeOf as (o: unknown) => object;
  const timer = setTimeout(() => undefined, 1_000_000);
  clearTimeout(timer);
  const asyncGen = async function* (): AsyncGenerator<number> {
    yield await Promise.resolve(1);
  };
  const asyncFn = async (): Promise<number> => {
    return await Promise.resolve(0);
  };
  const handle = (new ChildProcess() as unknown as { _handle: object | null })._handle;
  return {
    intrinsics: objects([
      ["Object.prototype", Object.prototype], ["Function.prototype", proto(() => 0)], ["Array.prototype", Array.prototype], ["String.prototype", String.prototype],
      ["RegExp.prototype", RegExp.prototype], ["Promise", Promise], ["Promise.prototype", Promise.prototype], ["Map.prototype", Map.prototype],
      ["WeakMap.prototype", WeakMap.prototype], ["Set.prototype", Set.prototype], ["%IteratorPrototype%", proto(proto([][Symbol.iterator]()))],
      ["%ArrayIteratorPrototype%", proto([][Symbol.iterator]())], ["%AsyncIteratorPrototype%", proto(proto(proto(asyncGen())))], ["%TypedArray%", proto(Uint8Array)],
      ["%TypedArray%.prototype", proto(Uint8Array.prototype)], ["Error.prototype", Error.prototype], ["TypeError", TypeError], ["JSON", JSON], ["Math", Math],
      ["Atomics", Atomics], ["Intl", Intl], ["Intl.DateTimeFormat.prototype", Intl.DateTimeFormat.prototype], ["%AsyncFunction.prototype%", proto(asyncFn)],
    ]),
    node: objects([
      ["EventEmitter.prototype", EventEmitter.prototype], ["EventEmitter", EventEmitter], ["the diagnostics Channel's prototype", proto(diagnostics.channel("lockdown-test"))],
      ["ChildProcess.prototype", ChildProcess.prototype], ...(handle === null ? [] : [["the child's native handle's prototype", proto(handle)] as [string, unknown]]),
      ["Timeout.prototype", proto(timer)], ["AsyncLocalStorage.prototype", AsyncLocalStorage.prototype], ["Readable.prototype", Readable.prototype],
      ["Writable.prototype", Writable.prototype], ["Duplex.prototype", Duplex.prototype], ["Transform.prototype", Transform.prototype], ["PassThrough.prototype", PassThrough.prototype],
      ["Buffer", Buffer], ["Buffer.prototype", Buffer.prototype], ["URL.prototype", URL.prototype], ["AbortController.prototype", AbortController.prototype],
      ["AbortSignal", AbortSignal], ["AbortSignal.prototype", AbortSignal.prototype], ["EventTarget.prototype", EventTarget.prototype],
    ]),
    globals: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "clearImmediate", "queueMicrotask", "Promise", "AbortSignal", "AbortController", "Buffer", "URL", "crypto", "Object", "Array", "Function", "Reflect", "JSON"],
  };
}

/** The names in each group that would still hold an edition's change. */
function open(): string[] {
  const g = groups();
  const out: string[] = [];
  for (const [name, obj] of [...g.intrinsics, ...g.node]) if (!locked(obj)) out.push(name);
  for (const name of g.globals) {
    const d = Object.getOwnPropertyDescriptor(globalThis, name);
    if (d === undefined || d.configurable !== false || ("value" in d && d.writable !== false)) out.push(`the global ${name}`);
  }
  // NODE-11: the network globals are gone, not fixed.
  for (const name of NETWORK_GLOBALS) if (name in globalThis) out.push(`the network global ${name}`);
  return out;
}

void describe("CSR-WO-3004: the node's lockdown (NODE-2, NODE-3)", () => {
  void it("NODE-3: a test process the lockdown froze still reports a failed assertion to the runner as an assertion", () => {
    // Node's error serializer names an error's class by its prototype's `constructor` descriptor; the deletion job and
    // every red-proof read a failure's kind from it. First in this file, while this process is not yet locked down, so
    // its own failure reaches the runner as an assertion either way.
    const dir = mkdtempSync(join(tmpdir(), "clearseal-lockdown-runner-"));
    try {
      const file = join(dir, "locked.test.mjs");
      writeFileSync(file, `import assert from "node:assert/strict";\nimport { it } from "node:test";\nimport { lockDown } from ${JSON.stringify(new URL("../../src/node/lockdown.ts", import.meta.url).href)};\nit("fails", async () => { await lockDown(); assert.equal(1, 2); });\n`);
      const runner = `import { run } from "node:test";\nconst s = run({ files: [${JSON.stringify(file)}], execArgv: ["--disallow-code-generation-from-strings"] });\ns.on("test:fail", (e) => { if (e.nesting === 0) console.log(JSON.stringify({ type: e.details.error.failureType, code: e.details.error.cause?.code })); });\ns.on("data", () => {});`;
      // A file, not -e: run() hands its own process's options to the test's, and -e would run this runner there again.
      const runnerFile = join(dir, "runner.mjs");
      writeFileSync(runnerFile, runner);
      const r = spawnSync(process.execPath, [runnerFile], { encoding: "utf8", env: { PATH: process.env["PATH"] ?? "" } });
      console.log(`LOCKDOWN a failed assertion from a locked process: ${r.stdout.trim()}`);
      assert.deepEqual(JSON.parse(r.stdout.trim() || "null"), { type: "testCodeFailure", code: "ERR_ASSERTION" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  void it("NODE-2 (item 1): clearseal-node started without --disallow-code-generation-from-strings refuses to start, naming the flag", async () => {
    const node = await startProcess(process.execPath, [ENTRY_SOURCE], cleanEnv({ ...TEACHING_CONFIG }), { cwd: REPO });
    await node.stop();
    console.log(`LOCKDOWN without the flag: ${node.output.trim().split("\n").filter((l) => l.startsWith("clearseal-node")).join(" | ")}; exit ${String(node.code)}`);
    assert.equal(node.url, undefined, `a node started though a string can become code: ${node.output}`);
    assert.match(node.output, /LockdownError: a string can still become code in this process: start clearseal-node with --disallow-code-generation-from-strings/);
  });

  void it("NODE-3 (item 2): startNode locks its process down before it reads the edition: every group is frozen or fixed when the edition's definitions are first read", async () => {
    let atFirstRead: string[] | undefined;
    const edition = {
      get definitions(): PinnableTool[] {
        atFirstRead ??= open();
        return pinned;
      },
      configSchema,
    };
    const node = await started(edition);
    await node.close();
    console.log(`LOCKDOWN at the edition's first read, still open: ${JSON.stringify(atFirstRead)}`);
    assert.deepEqual(atFirstRead, [], "a group an edition could still change when its code first ran");
    assert.deepEqual(open(), []);
  });

  void it("NODE-3: under the lockdown an assignment to an inherited name lands on the object itself, and Node's emitters, streams and timers still serve", async () => {
    // Ordered after a start, so this process is locked down (the test above, or this one's own start).
    const node = await started({ definitions: pinned, configSchema });
    await node.close();
    const o: Record<string, unknown> = {};
    o["toString"] = (): string => "own";
    assert.ok(Object.hasOwn(o, "toString"), "the override accessor defines the name on the object");
    assert.equal(`${o as unknown as string}`, "own");
    const e = new EventEmitter();
    let heard = 0;
    e.on("x", () => heard++);
    e.emit("x");
    assert.equal(heard, 1);
    const chunks: string[] = [];
    await new Promise<void>((resolve) => {
      const r = Readable.from(["a", "b"]);
      r.on("data", (c: string) => chunks.push(c));
      r.on("end", resolve);
    });
    assert.deepEqual(chunks, ["a", "b"]);
    await new Promise((resolve) => setTimeout(resolve, 1));
    // Node's web streams assign `constructor` on an internal stream whose prototype only the walk reaches (fetch tees a
    // request's body this way).
    const bytes = new ReadableStream({ type: "bytes", start: (c) => {
      c.enqueue(new Uint8Array([1]));
      c.close();
    } });
    assert.doesNotThrow(() => bytes.tee(), "a byte stream tees under the lockdown");
    // A prototype with no constructor of its own, the array iterator's: its `next` is overridden on an iterator.
    const iterator = [1][Symbol.iterator]() as unknown as Record<string, unknown>;
    assert.doesNotThrow(() => {
      iterator["next"] = () => ({ done: true, value: undefined });
    }, "an assignment to an iterator's inherited next lands on the iterator");
    assert.ok(Object.hasOwn(iterator, "next"));
    assert.throws(() => {
      (Array.prototype as unknown as Record<string, unknown>)["probe"] = 1;
    }, TypeError);
  });

  void it("NODE-3: a process the lockdown has not frozen is refused before an edition import, and so is one where a string can still become code", () => {
    const script = `import { verifyLockdown } from ${JSON.stringify(new URL("../../src/node/lockdown.ts", import.meta.url).href)};\ntry { verifyLockdown(); console.log("passed"); } catch (e) { console.log(e.name + ": " + e.message); }`;
    const run = (flags: string[]): string => {
      const r = spawnSync(process.execPath, [...flags, "--input-type=module", "-e", script], { encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout.trim();
    };
    const unfrozen = run(["--disallow-code-generation-from-strings"]);
    const strings = run([]);
    console.log(`LOCKDOWN verify, flag on and nothing frozen → ${unfrozen}; flag off → ${strings}`);
    assert.match(unfrozen, /^LockdownError: the node's process is not locked down/);
    assert.match(strings, /^LockdownError: a string can still become code/);
  });

  /** Locks a fresh process down after `before`, and says how it went. Code the operator loaded before the entry is the
   *  launcher's trust (NODE-3's limits); here it stands in for a lockdown step that did not take, which the check must
   *  catch whatever the lockdown believed it did. */
  const lockdownAfter = (before: string): string => {
    const lockdown = JSON.stringify(new URL("../../src/node/lockdown.ts", import.meta.url).href);
    const script = `${before}\nconst { lockDown } = await import(${lockdown});\ntry { await lockDown(); console.log("passed"); } catch (e) { console.log(e.name + ": " + e.message); }`;
    const r = spawnSync(process.execPath, ["--disallow-code-generation-from-strings", "--input-type=module", "-e", script], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };

  void it("NODE-3: the check does not trust the walk: a lockdown whose freeze did nothing, or a global binding it could not fix, is refused", () => {
    const run = lockdownAfter;
    const unfrozen = run("Object.freeze = (o) => o;");
    const unfixed = run("let q = queueMicrotask; Object.defineProperty(globalThis, 'queueMicrotask', { get: () => q, set: (v) => { q = v; }, configurable: false });");
    console.log(`LOCKDOWN a freeze that did nothing → ${unfrozen}; a global the walk could not fix → ${unfixed}`);
    assert.match(unfrozen, /^LockdownError: Object\.prototype is not frozen/);
    assert.match(unfixed, /^LockdownError: the global queueMicrotask can still be replaced/);
  });

  void it("NODE-4 to NODE-6 (R1): the check refuses a process whose unsafe allocations are not cleared, whose timer global is not the facade, or whose formatter is not frozen", () => {
    const allocator = lockdownAfter("Object.defineProperty(Buffer, 'allocUnsafe', { value: Buffer.allocUnsafe, writable: false, configurable: false });");
    const pool = lockdownAfter("Object.defineProperty(Buffer, 'poolSize', { value: 8192, writable: false, configurable: false });");
    const timer = lockdownAfter("Object.defineProperty(globalThis, 'setTimeout', { value: setTimeout, writable: false, configurable: false });");
    const formatter = lockdownAfter("const { inspect } = await import('node:util'); const freeze = Object.freeze; Object.freeze = (o) => (o === inspect ? o : freeze(o));");
    console.log(`LOCKDOWN an allocator fixed first → ${allocator}; the pool fixed on → ${pool}; a timer global fixed first → ${timer}; the formatter left unfrozen → ${formatter}`);
    assert.match(allocator, /^LockdownError: a built-in can still hand out memory an earlier call used/);
    assert.match(pool, /^LockdownError: a built-in can still hand out memory an earlier call used/);
    assert.match(timer, /^LockdownError: the global setTimeout is not the timer facade/);
    assert.match(formatter, /^LockdownError: node:util's inspect or its default options are not frozen/);
  });

  void it("NODE-7 and NODE-8 (R2): the check refuses a process whose module-kind hook refused nothing, or whose timeline globals are still there", () => {
    const hook = lockdownAfter("const m = await import('node:module'); m.default.registerHooks = () => ({ deregister() {} }); m.syncBuiltinESMExports();");
    const observer = lockdownAfter("Object.defineProperty(globalThis, 'PerformanceObserver', { value: PerformanceObserver, writable: false, configurable: false });");
    const clock = lockdownAfter("Object.defineProperty(globalThis, 'performance', { value: performance, writable: false, configurable: false });");
    console.log(`LOCKDOWN a hook that holds nothing → ${hook}; the observer fixed first → ${observer}; the timeline fixed first → ${clock}`);
    assert.match(hook, /^LockdownError: the module kinds are not held/);
    assert.match(observer, /^LockdownError: the global PerformanceObserver is still defined/);
    assert.match(clock, /^LockdownError: the global performance is not the clock/);
  });

  void it("NODE-11 (R8-2): after the lockdown no network global is defined, by any name the lockdown removes; the check refuses a process where one was fixed first, or sits on a prototype of the global object", () => {
    const after = lockdownAfter(`const names = ${JSON.stringify([...NETWORK_GLOBALS])};\nawait (async () => { const { lockDown } = await import(${JSON.stringify(new URL("../../src/node/lockdown.ts", import.meta.url).href)}); try { await lockDown(); } catch (e) { console.log(e.name + ": " + e.message); } console.log("left " + JSON.stringify(names.filter((n) => n in globalThis))); })();`);
    const fixed = lockdownAfter("Object.defineProperty(globalThis, 'fetch', { value: fetch, writable: false, configurable: false });");
    const inherited = lockdownAfter("Object.prototype.WebSocket = WebSocket;");
    console.log(`LOCKDOWN the network globals after the lockdown → ${after}; fetch fixed first → ${fixed}; WebSocket on a prototype → ${inherited}`);
    assert.match(after, /^left \[\]/, "the lockdown leaves no network global");
    assert.match(fixed, /^LockdownError: the global fetch is still defined: edition code could open a network connection outside its cage/);
    assert.match(inherited, /^LockdownError: the global WebSocket is still defined/);
  });

  void it("F20 (R2-6): the timer handles' shared methods, the formatter's stylize functions and the clock's function are frozen", () => {
    const lockdown = JSON.stringify(new URL("../../src/node/lockdown.ts", import.meta.url).href);
    const script = `const { lockDown } = await import(${lockdown});\nawait lockDown();\nconst { inspect } = await import("node:util");\nconst handed = [];\nconst o = { [inspect.custom]: (d, options) => { handed.push(options.stylize); return ""; } };\ninspect(o); inspect(o, { colors: true });\nconst t = setTimeout(() => undefined, 0); clearTimeout(t); const i = setImmediate(() => undefined); clearImmediate(i);\nconsole.log(JSON.stringify({ timeout: [t.ref, t.unref, t.hasRef, t.refresh, t.close].every(Object.isFrozen), immediate: [i.ref, i.unref, i.hasRef].every(Object.isFrozen), stylize: handed.length === 2 && handed.every(Object.isFrozen), clock: Object.isFrozen(performance.now) }));`;
    const r = spawnSync(process.execPath, ["--disallow-code-generation-from-strings", "--input-type=module", "-e", script], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    console.log(`LOCKDOWN shared functions frozen: ${r.stdout.trim()}`);
    assert.deepEqual(JSON.parse(r.stdout.trim()), { timeout: true, immediate: true, stylize: true, clock: true });
  });

});

