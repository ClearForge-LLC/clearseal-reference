// CSR-WO-3004a round 2 (FEEDBACK F114, containment/RULES.md SYS-22): a single check on every path by which a value
// reaches a handler from the cage. It admits primitives and what the core minted (frozen records and arrays of admitted values, frozen
// functions, copies of bytes made by the cage); every other value is withheld, with a frozen refusal and the node's row. Every
// close settles with nothing. The cage's layer is proven here in a process that is not locked down; the lockdown's
// second layer (the stream handles' prototypes frozen) in the locked child below and in node/lockdown.test.ts.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, Stats, writeFileSync } from "node:fs";
import { open as openFile, type FileHandle } from "node:fs/promises";
import { type AddressInfo, createServer, type Server, Socket } from "node:net";
import { join } from "node:path/posix";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { after, before, describe, it } from "node:test";

import { randomBytes } from "node:crypto";

import { type CageEffects, cagePolicy, CageRevoked, CageWithheld, RecordingCage, recordingCageFactory, type RevokedUse } from "../../src/containment/cage.ts";
import { parseDomain } from "../../src/containment/domain.ts";
import { runReachHarness } from "../../src/containment/harness.ts";
import { admitted, handedCall, mintedBytes, mintedFunction, mintedList, mintedRecord, plainRecord } from "../../src/containment/own.ts";
import { DEFAULT_LIMITS } from "../../src/transport/config.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { startTransport } from "../../src/transport/server.ts";
import { unlinked } from "../fixtures/child-output.ts";
import { pinForTest } from "../fixtures/pin.ts";
import { tag } from "../fixtures/tools.ts";
import { modern, TestBearerVerifier } from "../transport/helpers.ts";
import { cleanEnv } from "../node/process.ts";
import { scratchBase } from "../fixtures/tmp.ts";

// A domain root is a POSIX path, on Windows too (the current drive), as the other containment suites make it.
const DIR = mkdtempSync(`${scratchBase()}/clearseal-escape-`);
const ROOT = join(DIR, "root");
mkdirSync(ROOT, { recursive: true });
writeFileSync(join(ROOT, "a.txt"), "a regular file\n");

let echo: Server;
let PORT = 0;
before(async () => {
  echo = createServer((s) => s.on("data", (d) => s.write(d)).on("error", () => undefined));
  PORT = await new Promise((resolve) => echo.listen(0, "127.0.0.1", () => resolve((echo.address() as AddressInfo).port)));
});
after(() => {
  echo.close();
  rmSync(DIR, { recursive: true, force: true });
});

const policy = cagePolicy("state_change");
/** fs.Stats, whose constructor Node's types mark private (deprecated), for a stat object the core did not mint. */
const StatsOwn = Stats as unknown as new () => Stats;
/** A cage over the root and the echo peer, with `effects` over the default ones and `heard` hearing the node's hook. */
const cageWith = (effects: Partial<CageEffects>, heard: RevokedUse[] = [], hook?: (use: RevokedUse) => void): RecordingCage =>
  new RecordingCage(
    parseDomain([`fs:${ROOT}`, `host:localhost:${String(PORT)}`, "svc:web.service"]),
    { open: (p, f) => openFile(p, f), connect: (h, port) => new Promise((resolve, reject) => {
      const s = new Socket();
      s.once("error", reject).connect(port, "127.0.0.1", () => resolve(s));
    }), service: () => Promise.resolve(mintedRecord({})), ...effects },
    undefined,
    undefined,
    policy,
    undefined,
    hook ?? ((use) => heard.push(use)),
  );
const settled = (p: Promise<unknown>): Promise<unknown> => p.then((v) => ({ resolved: v }), (e: unknown) => ({ rejected: e }));
/** What a promise settled with, in words: an assertion over it prints no stack or live object of the core's. */
const told = (p: Promise<unknown>): Promise<string> => p.then(
  (v) => `resolved ${v === null || (typeof v !== "object" && typeof v !== "function") ? String(v) : String((v as { constructor?: { name?: unknown } }).constructor?.name)}`,
  (e: unknown) => `rejected ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`,
);

void describe("CSR-WO-3004a round 2 (SYS-22): the gate", () => {
  void it("red-proof (F114): served by a locked-down node of the core's over HTTP, a handler's close answers nothing, so nothing is reconnected outside the domain; a handle of the process's own cannot replace the reads and writes every stream handle shares, and the refused reaches' rows still reach the audit stream", async () => {
    const root = join(DIR, "child");
    mkdirSync(root, { recursive: true });
    const child = spawn(process.execPath, ["--disallow-code-generation-from-strings", join(import.meta.dirname, "escape-child.ts"), root], { env: cleanEnv(), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (c: Buffer) => (out += c.toString()));
    child.stderr.on("data", (c: Buffer) => (err += c.toString()));
    const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
    const lines = out.split("\n").filter((l) => l !== "");
    console.log(`ESCAPE through dispatch, exit ${String(code)}:\n${lines.join("\n")}`);
    assert.equal(code, 0, unlinked(out.slice(-400) + err.slice(-400)));
    assert.ok(lines.includes("RESULT escape_close 200 socket close answered nothing; file close answered nothing; nothing to use"), unlinked(out));
    for (const name of ["readStart", "writeUtf8String", "writeLatin1String", "writeBuffer", "writev", "isStreamBase", "connect"]) assert.ok(lines.includes(`LAYER ${name} refused TypeError`), `${name}: ${unlinked(out)}`);
    assert.ok(lines.includes("ECHO still served"), "the frozen prototypes still serve the handle");
    assert.equal(lines.at(-1), "OUTSIDE 0", "no connection reached the port no domain names");
    const refusedRows = err.split("\n").filter((l) => l.startsWith("[audit-seam] containment-refused ") && l.includes('"tool":"escape_control"'));
    assert.equal(refusedRows.length, 2, "both refused reaches' rows reached the audit stream, the one after the replacement attempts too");
  });

  void it("a connection's close and a file's close settle with nothing, and so does a file close that fails, so a handler is handed neither Node's socket nor Node's error", async () => {
    const failing = (p: string, f: number): Promise<FileHandle> =>
      openFile(p, f).then((h) => Object.create(h, { close: { value: () => h.close().then(() => Promise.reject(new Error("the close failed"))) } }) as FileHandle);
    const heard: RevokedUse[] = [];
    const cage = cageWith({ open: failing }, heard);
    const conn = await cage.connect("localhost", PORT);
    await conn.write("hello\n");
    const file = await cage.open(join(ROOT, "a.txt"), "r");
    const answers = { socket: await told(conn.close()), file: await told(file.close()) };
    assert.deepEqual(answers, { socket: "resolved undefined", file: "resolved undefined" });
    assert.deepEqual(heard, [], "nothing withheld: the close itself answers nothing");
  });

  void it("#operation: a service effect that answers anything the core did not mint (Node's socket, a stat object, a plain object) is withheld: the handler gets a frozen CageWithheld, the node's hook hears it as withheld, and a minted handle passes", async () => {
    for (const [name, value] of [["a socket", new Socket()], ["a stat object", new StatsOwn()], ["a plain object", Object.freeze({})], ["a minted record holding a socket", mintedRecord({ s: new Socket() })]] as const) {
      const heard: RevokedUse[] = [];
      const got = await settled(cageWith({ service: () => Promise.resolve(value) }, heard).service("web.service"));
      const reason = (got as { rejected?: unknown }).rejected;
      assert.ok(reason instanceof CageWithheld && Object.isFrozen(reason), `${name}: ${String(reason)}`);
      assert.ok(!reason.message.includes("Socket") && !reason.message.includes("Stats"), "the message names the operation, never the value");
      assert.deepEqual(heard, [{ kind: "svc", op: "service", withheld: true }], name);
    }
    const handle = mintedRecord({ unit: "web.service", show: mintedFunction(() => Promise.resolve(mintedRecord({ id: "web.service" }))) });
    assert.equal((await settled(cageWith({ service: () => Promise.resolve(handle) }).service("web.service")) as { resolved?: unknown }).resolved, handle);
  });

  void it("handedCall: a method's answer the gate refuses is never handed; the call rejects with the withhold's error, and a withhold that throws is converted", async () => {
    const withheld = new CageWithheld({ kind: "fs", op: "read" });
    const live = handedCall(() => Promise.resolve(new Socket()), () => withheld);
    const got = await settled(live());
    assert.ok((got as { rejected?: unknown }).rejected === withheld, `the withhold's own error, not ${await told(live())}`);
    const thrown = await Promise.race([settled(handedCall(() => Promise.resolve(new Socket()), () => {
      throw new Error("the hook threw");
    })()), new Promise((resolve) => setTimeout(() => resolve({ hung: true }), 3000))]);
    const reason = (thrown as { rejected: unknown }).rejected;
    assert.ok(reason instanceof Error && Object.isFrozen(reason) && reason.message === "the hook threw", "a frozen copy of what the withhold threw");
    const record = plainRecord({ n: 1 });
    assert.equal(((await settled(handedCall(() => Promise.resolve(record), () => withheld)())) as { resolved?: unknown }).resolved, record, "a minted record passes as it is");
  });

  void it("admitted: a primitive and what the core minted pass; Node's objects, an unminted object, an unfrozen minted one, a minted one holding an unminted value or a getter, and an object with another prototype do not", () => {
    const getter = Object.create(null) as object;
    Object.defineProperty(getter, "x", { get: () => 1, enumerable: true });
    const yes = { undefined, null: null, number: 1, string: "s", record: plainRecord({ a: 1, b: "x" }), list: mintedList(["a", "b"]), nested: mintedRecord({ l: mintedList([plainRecord({ a: 1 })]) }), fn: mintedFunction(() => 1), bytes: mintedBytes(new Uint8Array(4)) };
    const no = {
      socket: new Socket(),
      stats: new StatsOwn(),
      frozen: Object.freeze({ a: 1 }),
      array: Object.freeze([1]),
      bytes: new Uint8Array(4),
      fn: Object.freeze(() => 1),
      holdsSocket: mintedRecord({ s: new Socket() }),
      getter: mintedRecord(getter),
      prototype: mintedRecord(Object.create(Stats.prototype) as object),
      // No mint but mintedBytes leaves what it mints unfrozen, and that one takes bytes alone: the gate refuses one a
      // later mint might leave unfrozen.
      unfrozen: mintedBytes({ a: 1 } as unknown as Uint8Array),
    };
    assert.deepEqual(Object.entries(yes).filter(([, v]) => !admitted(v)).map(([k]) => k), [], "admitted");
    assert.deepEqual(Object.entries(no).filter(([, v]) => admitted(v)).map(([k]) => k), [], "refused");
  });

  void it("systemd: a handle's call whose answer the gate refuses is refused, its row's reason is withheld, and the value never reaches the caller", async () => {
    // The binding's own call, given a track that answers a live value: no program runs.
    const { SystemdBinding } = await import("../../src/containment/systemd.ts");
    const calls: { op: string; phase: string; outcome?: string; reason?: string }[] = [];
    const unit = Reflect.apply(Reflect.get(SystemdBinding.prototype, "unit") as (...a: unknown[]) => unknown, Object.create(SystemdBinding.prototype) as object, ["web.service", policy, (c: (typeof calls)[number]) => calls.push(c), undefined, () => Promise.resolve(new Socket())]) as { show: () => Promise<unknown> };
    const got = (await settled(unit.show())) as { rejected?: unknown };
    assert.ok(got.rejected instanceof CageWithheld && Object.isFrozen(got.rejected), String(got.rejected));
    assert.deepEqual(calls.map((c) => `${c.op} ${c.phase} ${String(c.outcome)} ${String(c.reason)}`), ["show ended refused withheld"]);
  });

  void it("dispatch: a value withheld from a call's handler is the node's cage-withheld row, and the call goes on with the refusal", async () => {
    const effects: CageEffects = { open: (p, f) => openFile(p, f), connect: () => Promise.reject(new Error("no")), service: () => Promise.resolve(new Socket()) };
    const audits: string[] = [];
    const tool = { name: "keeps_unit", description: "Asks for a unit.", inputSchema: { type: "object" }, capability: tag("keeps_unit", { capability_class: "state_change", containment_domain: ["svc:web.service"] }), handler: async (_a: unknown, ctx: { cage: { service: (n: string) => Promise<unknown> } }) => {
      const got = await ctx.cage.service("web.service").then(() => "handed", (e: unknown) => (e instanceof CageWithheld ? "withheld" : String(e)));
      return { content: [{ type: "text" as const, text: got }] };
    } };
    const t = await startTransport({ registry: pinForTest([tool], compileSchema, DEFAULT_LIMITS, true, { cageFor: (d, p) => recordingCageFactory(d, p, effects) }), serverInfo: { name: "x", version: "0" }, verifier: new TestBearerVerifier(), requestStateKey: randomBytes(32), config: { limits: DEFAULT_LIMITS }, audit: (e, f) => audits.push(`${e} ${JSON.stringify(f)}`) });
    try {
      const res = await modern(t, "tools/call", { name: "keeps_unit", arguments: {} });
      const text = (res.json as { result?: { content?: { text?: string }[] } } | undefined)?.result?.content?.[0]?.text;
      assert.equal(text, "withheld");
    } finally {
      await t.close();
    }
    assert.deepEqual(audits.filter((a) => a.startsWith("cage-")), ['cage-withheld {"kind":"svc","op":"service"}'], audits.join(", "));
  });

  void it("the reach harness reports a withheld value as a red result naming the operation", async () => {
    const [verdict] = await runReachHarness(
      [{ name: "keeps", domain: ["svc:web.service"], capabilityClass: "state_change", corpus: [{}], handler: async (_a, ctx) => {
        await ctx.cage.service("web.service").catch(() => undefined);
        return { content: [] };
      } }],
      { effects: { open: (p, f) => openFile(p, f), connect: () => Promise.reject(new Error("no")), service: () => Promise.resolve(new Socket()) } },
    );
    assert.ok(verdict !== undefined && verdict.undeclared.some((o) => o.sink === "service, withheld: not a value the core built"), JSON.stringify(verdict));
  });

  void it("F109 (#operation): an operation that settles after the end, with a revocation hook that throws, rejects with a frozen copy of what the hook threw", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const cage = cageWith({ open: (p, f) => held.then(() => openFile(p, f)) }, [], () => {
      throw new Error("the hook threw");
    });
    const pending = settled(cage.open(join(ROOT, "a.txt"), "r"));
    RecordingCage.revoke(cage);
    release();
    const got = (await Promise.race([pending, new Promise((resolve) => setTimeout(() => resolve({ hung: true }), 3000))])) as { rejected?: unknown };
    assert.ok(got.rejected instanceof Error && Object.isFrozen(got.rejected) && got.rejected.message === "the hook threw" && !(got.rejected instanceof CageRevoked), JSON.stringify(got));
  });

  void it("F109 (#hold): a file step that settles after the end, with a revocation hook that throws, rejects with a frozen copy, and the file is still closed", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let closed = 0;
    const slow = (p: string, f: number): Promise<FileHandle> =>
      openFile(p, f).then((h) => Object.create(h, {
        read: { value: (...a: unknown[]) => held.then(() => Reflect.apply(Reflect.get(h, "read") as (...b: unknown[]) => unknown, h, a)) },
        close: { value: () => h.close().then(() => void (closed += 1)) },
      }) as FileHandle);
    let throwing = false;
    const cage = cageWith({ open: slow }, [], () => {
      if (throwing) throw new Error("the hook threw");
    });
    const file = await cage.open(join(ROOT, "a.txt"), "r");
    const pending = settled(file.read(new Uint8Array(4)));
    await new Promise((resolve) => setImmediate(resolve));
    throwing = true;
    RecordingCage.revoke(cage);
    release();
    const got = (await Promise.race([pending, new Promise((resolve) => setTimeout(() => resolve({ hung: true }), 3000))])) as { rejected?: unknown };
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(got.rejected instanceof Error && Object.isFrozen(got.rejected) && got.rejected.message === "the hook threw", JSON.stringify(got));
    assert.equal(closed, 1, "the handle is shut after the step, though the hook threw");
  });

  void it("walk: every method's answer, and every value it resolves with, passes the gate", async () => {
    const cage = cageWith({});
    const answers: [string, unknown][] = [];
    const file = await cage.open(join(ROOT, "walk.txt"), "w+");
    answers.push(["open", file]);
    answers.push(["write", await file.write("abc")]);
    answers.push(["write bytes", await file.write(new Uint8Array(3), 0, 3, 3)]);
    answers.push(["read", await file.read(new Uint8Array(6), 0, 6, 0)]);
    answers.push(["readFile", await file.readFile()]);
    answers.push(["readFile text", await file.readFile("utf8")]);
    answers.push(["writeFile", await file.writeFile("x")]);
    answers.push(["stat", await file.stat()]);
    answers.push(["truncate", await file.truncate(1)]);
    answers.push(["sync", await file.sync()]);
    answers.push(["file close", await file.close()]);
    answers.push(["replace", await cage.replace(join(ROOT, "replaced.txt"), new Uint8Array(2))]);
    answers.push(["list", await cage.list(ROOT)]);
    const conn = await cage.connect("localhost", PORT);
    answers.push(["connect", conn]);
    answers.push(["socket write", await conn.write("hi")]);
    answers.push(["socket read", await conn.read()]);
    answers.push(["socket end", await conn.end()]);
    answers.push(["socket close", await conn.close()]);
    answers.push(["service", await cage.service("web.service")]);
    answers.push(["reached", cage.reached()]);
    assert.deepEqual(answers.filter(([, v]) => !admitted(v)).map(([k]) => k), [], "every answer admitted");
    assert.equal(answers.length, 20);
  });

  void it("structural: every value the cage, its handles and the service handle answer passes the gate on its way out", () => {
    // From the module's URL, as the other structural tests read the source: a POSIX join of the directory's Windows path
    // with parent steps resolves outside the package there.
    const src = (f: string): string => readFileSync(fileURLToPath(new URL(`../../src/containment/${f}`, import.meta.url)), "utf8");
    const cage = src("cage.ts");
    const own = src("own.ts");
    const systemd = src("systemd.ts");
    // The cage's methods: each but `reached` (synchronous, gated itself) answers through #operation.
    for (const m of ["open", "replace", "list", "connect", "service"]) assert.match(cage, new RegExp(`\\n  ${m}\\([^)]*\\): Promise<[^\\n]*> \\{\\n(?:    //[^\\n]*\\n)*    return this\\.#operation\\(`), m);
    assert.match(cage, /\n {2}reached\(\): readonly Reach\[\] \{[\s\S]*?if \(!admitted\(list\)\) throw[\s\S]*?\n {2}\}\n/);
    // #operation resolves only what the gate admits.
    const operation = cage.slice(cage.indexOf("  #operation<T>("), cage.indexOf("  #hold("));
    assert.deepEqual(operation.match(/resolve\([^)]*\)/g), ["resolve(value)"]);
    assert.match(operation, /if \(admitted\(value\)\) resolve\(value\);\n\s*else reject\(handedError\(this\.#withheld\(use\)\)\);/);
    // Every method of a file or a connection is a handedCall, each with its withhold; handedCall resolves only what the gate admits.
    const methods = cage.match(/methods\["\w+"\] = [a-zA-Z]+\(/g) ?? [];
    assert.ok(methods.length === 12 && methods.every((m) => m.endsWith("= handedCall(")), methods.join(" "));
    assert.equal((cage.match(/, this\.#withhold\("(fs|net)", "\w+"\)\)/g) ?? []).length, 12);
    const hc = own.slice(own.indexOf("export function handedCall"), own.indexOf("function withheldBy"));
    assert.deepEqual(hc.match(/resolve\([^)]*\)/g), ["resolve(value)"]);
    assert.match(hc, /if \(admitted\(value\)\) resolve\(value\);/);
    // The close answers nothing on either arm.
    assert.match(cage, /thenOwn\(PromiseOwn\.resolve\(shut\(\)\), \(\) => done\(\), \(\) => done\(\)\);/);
    // The service handle's call resolves only after the gate.
    const call = systemd.slice(systemd.indexOf("    const call = <T>("), systemd.indexOf("    // SYS-21 (R13-2): the handle and each of its methods frozen."));
    assert.deepEqual(call.match(/\bresolve\([^)]*\)/g), ["resolve(value)"]);
    assert.match(call, /if \(!admitted\(value\)\) \{\n\s*refused\(new CageWithheld\(/);
  });
});
