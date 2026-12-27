// CSR-WO-3004a round 3 (FEEDBACK §23, containment/RULES.md SYS-14, SYS-20): the cage's step split as an honestly
// written edition meets it. An append is one native write, so appends from several calls never interleave (F117), and
// a short one fails the call with a row of its own; a close and a call's end let each operation started before them
// run to its end (F118); a connection's read answers the byte type a file's readFile does (F119); and a reply
// refused for its size has a tool-call row that says so (F120).
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { type FileHandle, open as openFile } from "node:fs/promises";
import { type AddressInfo, createServer, type Server, Socket } from "node:net";
import { after, before, describe, it } from "node:test";
import { join } from "node:path/posix";

import { type CageEffects, cagePolicy, RecordingCage, recordingCageFactory } from "../../src/containment/cage.ts";
import { parseDomain } from "../../src/containment/domain.ts";
import { DEFAULT_RATE_LIMIT } from "../../src/rate-limit/limiter.ts";
import { mintedRecord } from "../../src/containment/own.ts";
import type { PinnableTool } from "../../src/pinning/manifest.ts";
import { DEFAULT_LIMITS, type Limits } from "../../src/transport/config.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { type RunningTransport, startTransport } from "../../src/transport/server.ts";
import { pinForTest } from "../fixtures/pin.ts";
import { tag } from "../fixtures/tools.ts";
import { modern, TestBearerVerifier } from "../transport/helpers.ts";
import { scratchBase } from "../fixtures/tmp.ts";

// A domain root is a POSIX path, on Windows too (the current drive), as the other containment suites make it.
const DIR = mkdtempSync(`${scratchBase()}/clearseal-steps-`);
const ROOT = join(DIR, "root");
mkdirSync(ROOT, { recursive: true });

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

/** The core's own cage over the root and the echo peer, with `effects` over the real ones. */
const cageWith = (effects: Partial<CageEffects> = {}): RecordingCage =>
  new RecordingCage(
    parseDomain([`fs:${ROOT}`, `host:localhost:${String(PORT)}`]),
    { open: (p, f) => openFile(p, f), connect: (_h, port) => new Promise((resolve, reject) => {
      const s = new Socket();
      s.once("error", reject).connect(port, "127.0.0.1", () => resolve(s));
    }), service: () => Promise.resolve(mintedRecord({})), ...effects },
    undefined,
    undefined,
    cagePolicy("state_change"),
  );

const told = (p: Promise<unknown>): Promise<string> => p.then(
  (v) => `resolved ${typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)}`,
  (e: unknown) => `rejected ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`,
);

/** A node of the core's serving `tools` over HTTP, with each audit row as `event json`. */
async function node(tools: PinnableTool[], audits: string[], effects?: CageEffects, limits: Partial<Limits> = {}): Promise<RunningTransport> {
  return startTransport({
    registry: pinForTest(tools, compileSchema, DEFAULT_LIMITS, true, effects === undefined ? {} : { cageFor: (d, p) => recordingCageFactory(d, p, effects) }),
    serverInfo: { name: "x", version: "0" },
    verifier: new TestBearerVerifier(),
    requestStateKey: randomBytes(32),
    config: { limits: { ...DEFAULT_LIMITS, ...limits } },
    // Six calls of one principal at once: over the default of four in flight, under half the node's cap.
    rateLimit: { ...DEFAULT_RATE_LIMIT, maxInFlightPerPrincipal: 8 },
    audit: (e, f) => audits.push(`${e} ${JSON.stringify(f)}`),
  });
}

type Ctx = { cage: RecordingCage };
const ANY_ARGS = { type: "object", additionalProperties: true };
const textOf = (res: { json?: unknown }): string | undefined => (res.json as { result?: { content?: { text?: string }[] } } | undefined)?.result?.content?.[0]?.text;

/** The records of `path` that mix bytes of several callers. */
function mixed(path: string): number {
  const lines = readFileSync(path, "utf8").split("\n").filter((l) => l !== "");
  return lines.filter((l) => !/^(.)\1*$/.test(l)).length;
}

/** Effects whose file's native write takes half of what it is given, as a full disk or a size limit would; `writes`
 *  counts the native writes. */
function halfWrites(): { effects: CageEffects; writes: () => number } {
  let writes = 0;
  return {
    effects: {
      open: (p, f) => openFile(p, f).then((h) => Object.create(h, { write: { value: (b: Uint8Array, o: number, l: number, pos: number | null) => {
        writes += 1;
        return h.write(b, o, Math.floor(l / 2), pos);
      } } }) as FileHandle),
      connect: () => Promise.reject(new Error("no connection in this test")),
      service: () => Promise.reject(new Error("no service in this test")),
    },
    writes: () => writes,
  };
}

/** The rows a test reads: each event, and for a tool-call row its outcome. */
const rowsOf = (audits: string[], events: string[]): string[] => audits.filter((a) => events.includes(a.slice(0, a.indexOf(" ")))).map((a) => {
  const [event, json] = [a.slice(0, a.indexOf(" ")), JSON.parse(a.slice(a.indexOf(" ") + 1)) as Record<string, unknown>];
  return event === "tool-call" ? `tool-call ${String(json["outcome"])}` : event === "cage-short-write" ? `${event} ${String(json["tool"])} ${String(json["op"])} ${String(json["wrote"])} of ${String(json["asked"])}` : event;
});

const RECORD = 200_000;
const CALLERS = ["a", "b", "c", "d", "e", "f"];

void describe("CSR-WO-3004a round 3: the cage's steps, as an honest edition meets them", () => {
  void it("red-proof (F117): six calls appending records of 200,000 bytes to one file at once through a node of the core's: no record mixes two callers' bytes in any round, as with Node's own handle", async () => {
    const audits: string[] = [];
    const tool: PinnableTool = { name: "append_record", description: "Appends one record.", inputSchema: ANY_ARGS, capability: tag("append_record", { capability_class: "state_change", containment_domain: [`fs:${ROOT}`] }), handler: async (args: Record<string, unknown>, ctx: Ctx) => {
      const f = await ctx.cage.open(join(ROOT, String(args["file"])), "a");
      try {
        const { bytesWritten } = await f.write(String(args["who"]).repeat(RECORD) + "\n");
        return { content: [{ type: "text" as const, text: String(bytesWritten) }] };
      } finally {
        await f.close();
      }
    } } as unknown as PinnableTool;
    const t = await node([tool], audits);
    const cage: number[] = [];
    const control: number[] = [];
    try {
      for (let round = 0; round < 5; round++) {
        const file = `log-${String(round)}.txt`;
        const answers = await Promise.all(CALLERS.map((who) => modern(t, "tools/call", { name: "append_record", arguments: { file, who } })));
        assert.deepEqual(answers.map(textOf), CALLERS.map(() => String(RECORD + 1)), "every call answered its whole record");
        cage.push(mixed(join(ROOT, file)));
        const path = join(ROOT, `control-${String(round)}.txt`);
        await Promise.all(CALLERS.map(async (who) => {
          const f = await openFile(path, "a");
          try {
            await f.write(who.repeat(RECORD) + "\n");
          } finally {
            await f.close();
          }
        }));
        control.push(mixed(path));
      }
    } finally {
      await t.close();
    }
    console.log(`STEPS records mixing several callers' bytes, per round: through the cage ${cage.join(",")}; Node's own handle ${control.join(",")}`);
    assert.deepEqual(control, [0, 0, 0, 0, 0], "Node's own handle mixes no record here (the control)");
    assert.deepEqual(cage, [0, 0, 0, 0, 0], "no record mixed through the cage");
    assert.equal(audits.filter((a) => a.startsWith("tool-call ") && a.includes('"outcome":"ok"')).length, 30);
  });

  void it("F117: a native write to a file opened for append that comes back short fails the call, whatever the handler does with it: the row says so, and nothing more is appended", async () => {
    const audits: string[] = [];
    const path = join(ROOT, "short.txt");
    const { effects, writes } = halfWrites();
    const tool: PinnableTool = { name: "append_short", description: "Appends, and catches what the write answers.", inputSchema: ANY_ARGS, capability: tag("append_short", { capability_class: "state_change", containment_domain: [`fs:${ROOT}`] }), handler: async (_a: unknown, ctx: Ctx) => {
      const f = await ctx.cage.open(path, "a");
      const got = await told(f.write("x".repeat(100_000)));
      await f.close();
      return { content: [{ type: "text" as const, text: got }] };
    } } as unknown as PinnableTool;
    const t = await node([tool], audits, effects);
    let status: number;
    try {
      status = (await modern(t, "tools/call", { name: "append_short", arguments: {} })).status;
    } finally {
      await t.close();
    }
    assert.equal(status, 500, "the call failed, though the handler caught the rejection");
    assert.equal(writes(), 1, "one native write, never a second for the rest");
    assert.equal(readFileSync(path).length, 50_000, "what the one write took, and nothing more");
    assert.deepEqual(rowsOf(audits, ["cage-short-write", "tool-call"]), ["cage-short-write append_short write 50000 of 100000", "tool-call short-write"]);
  });

  void it("F117 (review, F124): a short append's row is written though a refused reach of the same call decides its outcome", async () => {
    const audits: string[] = [];
    const path = join(ROOT, "short-then-reach.txt");
    const tool = { name: "short_reach", description: "Appends short, then reaches outside its domain.", inputSchema: ANY_ARGS, capability: tag("short_reach", { capability_class: "state_change", containment_domain: [`fs:${ROOT}`] }), handler: async (_a: unknown, ctx: Ctx) => {
      const f = await ctx.cage.open(path, "a");
      await told(f.write("x".repeat(1000)));
      await f.close();
      await told(ctx.cage.open(join(DIR, "outside.txt"), "w"));
      return { content: [{ type: "text" as const, text: "caught both" }] };
    } } as unknown as PinnableTool;
    const t = await node([tool], audits, halfWrites().effects);
    let status: number;
    try {
      status = (await modern(t, "tools/call", { name: "short_reach", arguments: {} })).status;
    } finally {
      await t.close();
    }
    assert.equal(status, 500);
    assert.deepEqual(rowsOf(audits, ["cage-short-write", "tool-call"]), ["cage-short-write short_reach write 500 of 1000", "tool-call containment-refused"]);
  });

  void it("F117 (review, F125): a call that appended short and then holds past its limit is the limit's: its signal is aborted, its outcome handler-timeout, and the short append still has its row", async () => {
    const audits: string[] = [];
    const path = join(ROOT, "short-then-wait.txt");
    let aborted = false;
    const tool = { name: "short_wait", description: "Appends short, then waits on its signal.", inputSchema: ANY_ARGS, capability: tag("short_wait", { capability_class: "state_change", containment_domain: [`fs:${ROOT}`] }), handler: async (_a: unknown, ctx: Ctx & { signal: AbortSignal }) => {
      const f = await ctx.cage.open(path, "a");
      await told(f.write("x".repeat(1000)));
      await f.close();
      await new Promise<void>((resolve) => ctx.signal.addEventListener("abort", () => {
        aborted = true;
        resolve();
      }));
      return { content: [{ type: "text" as const, text: "stopped" }] };
    } } as unknown as PinnableTool;
    const t = await node([tool], audits, halfWrites().effects, { handlerTimeoutMs: 200 });
    let status: number;
    try {
      status = (await modern(t, "tools/call", { name: "short_wait", arguments: {} })).status;
      for (let i = 0; i < 50 && !aborted; i++) await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      await t.close();
    }
    assert.equal(status, 500);
    assert.ok(aborted, "the handler's signal was aborted at its limit");
    assert.deepEqual(rowsOf(audits, ["cage-short-write", "tool-call", "handler-timeout"]), ["cage-short-write short_wait write 500 of 1000", "handler-timeout", "tool-call handler-timeout"]);
  });

  void it("F117: an append longer than its bound is refused before anything is written; a write at a position on a file not opened for append still runs in steps", async () => {
    const path = join(ROOT, "bound.txt");
    const cage = cageWith();
    const f = await cage.open(path, "a");
    const refused = await told(f.write(new Uint8Array(1024 * 1024 + 1)));
    const taken = await told(f.write(new Uint8Array(1024 * 1024)));
    await f.close();
    assert.match(refused, /^rejected RangeError: /);
    assert.equal(taken, `resolved {"bytesWritten":${String(1024 * 1024)}}`);
    assert.equal(readFileSync(path).length, 1024 * 1024, "the refused append wrote nothing");
    const g = await cageWith().open(join(ROOT, "positioned.txt"), "w");
    assert.equal(await told(g.write(new Uint8Array(3 * 1024 * 1024), 0, 3 * 1024 * 1024, 0)), `resolved {"bytesWritten":${String(3 * 1024 * 1024)}}`);
    await g.close();
  });

  void it("red-proof (F118): a close lets every operation started on the file run to its end: a writeFile not awaited is written whole and resolves, and a read in progress reads every byte", async () => {
    const text = "x".repeat(240_000);
    const cage = cageWith();
    const f = await cage.open(join(ROOT, "close-write.txt"), "w");
    const write = told(f.writeFile(text));
    await f.close();
    assert.equal(await write, "resolved undefined");
    assert.equal(readFileSync(join(ROOT, "close-write.txt")).length, text.length);
    const g = await cage.open(join(ROOT, "close-write.txt"), "r");
    const into = new Uint8Array(text.length);
    const read = told(g.read(into, 0, into.length, 0));
    await g.close();
    assert.equal(await read, `resolved {"bytesRead":${String(text.length)}}`);
    assert.ok(into.every((b) => b === 0x78), "every byte read");
    assert.equal(await told(g.read(new Uint8Array(1))), "rejected Error: the handle was closed", "an operation after the close is refused");
  });

  void it("red-proof (F118): a writeFile a handler did not await when it returned is written whole before its call's end, and the call's row is ok", async () => {
    const audits: string[] = [];
    const path = join(ROOT, "unawaited.txt");
    let written: Promise<string> | undefined;
    const tool: PinnableTool = { name: "write_late", description: "Starts a write and returns.", inputSchema: ANY_ARGS, capability: tag("write_late", { capability_class: "state_change", containment_domain: [`fs:${ROOT}`] }), handler: async (_a: unknown, ctx: Ctx) => {
      const f = await ctx.cage.open(path, "w");
      // Not awaited by the handler; the test reads what it settled with once the call is over.
      written = told(f.writeFile("y".repeat(240_000)));
      return { content: [{ type: "text" as const, text: "started" }] };
    } } as unknown as PinnableTool;
    const t = await node([tool], audits);
    try {
      assert.equal(textOf(await modern(t, "tools/call", { name: "write_late", arguments: {} })), "started");
    } finally {
      await t.close();
    }
    assert.equal(await written, "resolved undefined");
    assert.equal(readFileSync(path).length, 240_000, "the whole file");
    assert.deepEqual(audits.filter((a) => a.startsWith("cage-") || a.startsWith("tool-call ")).map((a) => a.split(" ")[0] + (a.startsWith("tool-call ") ? ` ${String((JSON.parse(a.slice(10)) as { outcome: string }).outcome)}` : "")), ["tool-call ok"]);
  });

  void it("red-proof (F119): a connection's read answers a Buffer the cage made, as a file's readFile does, so toString reads the text", async () => {
    writeFileSync(join(ROOT, "text.txt"), "héllo");
    const cage = cageWith();
    const conn = await cage.connect("localhost", PORT);
    await conn.write("héllo");
    const chunk = await conn.read();
    await conn.close();
    const f = await cage.open(join(ROOT, "text.txt"), "r");
    const whole = await f.readFile();
    await f.close();
    assert.ok(Buffer.isBuffer(chunk) && Buffer.isBuffer(whole), "both are Buffers");
    assert.equal(chunk.toString("utf8"), "héllo");
    assert.equal(whole.toString("utf8"), "héllo");
  });

  void it("red-proof (F120): a result under the cap whose whole reply is over it is answered 500, and its tool-call row says result-over-cap, never ok", async () => {
    const audits: string[] = [];
    const cap = 2_000;
    const tool: PinnableTool = { name: "near_cap", description: "Answers a result just under the cap.", inputSchema: ANY_ARGS, capability: tag("near_cap", { capability_class: "read_only", containment_domain: [] }), handler: () => Promise.resolve({ content: [{ type: "text", text: "z".repeat(cap - 60) }] }) };
    const t = await node([tool], audits, undefined, { maxResultBytes: cap });
    let status: number;
    try {
      status = (await modern(t, "tools/call", { name: "near_cap", arguments: {} })).status;
    } finally {
      await t.close();
    }
    assert.equal(status, 500);
    const rows = audits.filter((a) => a.startsWith("result-over-cap ") || a.startsWith("tool-call ")).map((a) => a.startsWith("tool-call ") ? `tool-call ${String((JSON.parse(a.slice(10)) as { outcome: string }).outcome)}` : a.split(" ")[0]);
    assert.deepEqual(rows, ["result-over-cap", "tool-call result-over-cap"]);
  });

  void it("F120: a call refused after its handler answered, for a reason other than its size, still has exactly one tool-call row", async () => {
    const audits: string[] = [];
    const tool = { name: "odd_result", description: "Answers a result of a type no era knows.", inputSchema: ANY_ARGS, capability: tag("odd_result", { capability_class: "read_only", containment_domain: [] }), handler: () => Promise.resolve({ resultType: "odd", content: [] }) } as unknown as PinnableTool;
    const t = await node([tool], audits);
    let status: number;
    try {
      status = (await modern(t, "tools/call", { name: "odd_result", arguments: {} })).status;
    } finally {
      await t.close();
    }
    assert.equal(status, 500);
    assert.equal(audits.filter((a) => a.startsWith('tool-call {"tool":"odd_result"')).length, 1, audits.join(", "));
  });
});
