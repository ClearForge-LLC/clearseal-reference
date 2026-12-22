// CSR-WO-3004 R1 (node/RULES.md NODE-4 to NODE-6, containment/RULES.md SYS-17): the routes the adversarial pass found,
// each tried by edition code the supply boundary admits (fixtures/route-probe/index.js), after the lockdown, through the
// core's own transport. Each assertion fails on the tree before R1.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import process from "node:process";

import { lockDown } from "../../src/node/lockdown.ts";
import { startNodeFromEnv } from "../../src/node/start.ts";
import { buildManifest, type PinnableTool, serializeManifest } from "../../src/pinning/manifest.ts";
import type { CallContext } from "../../src/transport/registry.ts";
import { DEFAULT_LIMITS, type Limits } from "../../src/transport/config.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { type RunningTransport, startTransport } from "../../src/transport/server.ts";
import { AUDIENCE, ISSUER, TestIssuer } from "../auth/issuer.ts";
import { checkSource } from "../boundary/supply-boundary.ts";
import { pinForTest } from "../fixtures/pin.ts";
import { tag } from "../fixtures/tools.ts";
import { withinBound } from "../fixtures/wall-clock.ts";
import { modern, modernBody, modernHeaders, raw, TestBearerVerifier } from "../transport/helpers.ts";

const PROBE_DIR = fileURLToPath(new URL("../fixtures/route-probe/", import.meta.url));
const PROBE_URL = new URL("../fixtures/route-probe/index.js", import.meta.url).href;

/** The probe edition's functions (fixtures/route-probe/index.js). */
interface Probe {
  scanMemory(): { blockBytes: number; scanned: number; nonZero: number; text: string };
  clearForeignTimers(maxMs: number): (number | string)[];
  timerShapes(): Promise<Record<string, unknown>>;
  clearsOnlyItsOwn(): Promise<number>;
  lateThen(k: number): unknown;
  ownThen(): unknown;
  inheritedThen(): unknown;
  twoFaced(size: number): { result: unknown; calls: () => number };
  rewrite(args: Record<string, unknown>): void;
  claimCapability(ctx: CallContext): { took: string; result: unknown };
  grabFormatter(): { reached: string; tries: string[] };
  indentConsole(levels: number): void;
  outdentConsole(levels: number): void;
  clockReach(): string[];
  signalsReached(signal: AbortSignal): AbortSignal[];
  forgeEnd(signal: AbortSignal): number;
  forgeKind(signal: AbortSignal): { reached: number; marked: number };
  spin(ms: number): number;
  resultReaching(cage: CallContext["cage"], path: string): Record<string, unknown>;
}

/** The timeline probe (fixtures/timeline-probe/index.js): it names a global the supply boundary refuses, so it proves the
 *  node's own layer alone. */
interface Timeline {
  arm(): string;
  collected(): string;
}
const TIMELINE_DIR = fileURLToPath(new URL("../fixtures/timeline-probe/", import.meta.url));
const TIMELINE_URL = new URL("../fixtures/timeline-probe/index.js", import.meta.url).href;

/** Locks this process down, then loads the probe as the node loads an edition: after the lockdown. */
async function probe(): Promise<Probe> {
  await lockDown();
  return (await import(PROBE_URL)) as Probe;
}

const tool = (name: string, handler: PinnableTool["handler"], inputSchema: Record<string, unknown> = { type: "object" }): PinnableTool => ({ name, description: name, inputSchema, capability: tag(name), handler });

async function transport(tools: PinnableTool[], audits: { event: string; fields: Record<string, unknown> }[] | undefined, limits: Partial<Limits> = {}): Promise<RunningTransport> {
  return startTransport({
    registry: pinForTest(tools, compileSchema, DEFAULT_LIMITS, true),
    serverInfo: { name: "x", version: "0" },
    verifier: new TestBearerVerifier(),
    config: { limits: { ...DEFAULT_LIMITS, ...limits } },
    ...(audits === undefined ? {} : { audit: (event: string, fields: Record<string, unknown>) => audits.push({ event, fields }) }),
  });
}

/** A node started by the core's own start path, seam-only, behind a real token issuer, serving `tools`. */
async function startProbeNode(tools: PinnableTool[], options: Parameters<typeof startNodeFromEnv>[2]): Promise<{ mint: (sub: string) => string; call: (token: string, name: string) => ReturnType<typeof raw>; close: () => Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), "clearseal-routes-"));
  const issuer = await TestIssuer.start();
  const manifest = join(dir, "manifest.json");
  writeFileSync(manifest, serializeManifest(buildManifest(tools)));
  const ca = join(dir, "ca.pem");
  writeFileSync(ca, issuer.ca);
  const env = { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree", AUDIT_STORE: "seam-only", CLEARSEAL_EDITION: "@clearseal/fixture", CLEARSEAL_MANIFEST: manifest, RT_RESOURCE_URL: AUDIENCE, AUTH_ISSUER: ISSUER, AUTH_JWKS_URL: issuer.jwksUrl, AUTH_AUDIENCE: AUDIENCE, AUTH_JWKS_CA_FILE: ca };
  const configSchema = { type: "object", "x-clearseal-env-prefix": "RT_", properties: { RT_RESOURCE_URL: { type: "string", "x-clearseal-setting": "resource-url" }, RT_PORT: { type: "string", "x-clearseal-setting": "port", default: "0" } }, required: ["RT_RESOURCE_URL"], additionalProperties: false };
  const node = await startNodeFromEnv({ definitions: tools, configSchema }, env, options);
  const now = Math.floor(Date.now() / 1000);
  return {
    mint: (sub) => issuer.mint(TestIssuer.claims(now, { sub })),
    call: (token, name) => raw(node, { headers: { ...modernHeaders("tools/call", name), authorization: `Bearer ${token}` }, body: JSON.stringify(modernBody("tools/call", { name, arguments: {} })) }),
    close: async () => {
      await node.close();
      await issuer.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Hears every write to stderr while `run` runs. */
async function stderrDuring(run: () => Promise<void>): Promise<string[]> {
  const logged: string[] = [];
  const stderr = process.stderr as unknown as Record<string, unknown>;
  const hadOwn = Object.hasOwn(stderr, "write");
  const original = stderr["write"];
  stderr["write"] = (chunk: unknown): boolean => {
    logged.push(String(chunk));
    return true;
  };
  try {
    await run();
  } finally {
    if (hadOwn) stderr["write"] = original;
    else delete stderr["write"];
  }
  return logged;
}

/** The call's answer, or "no answer" when none came within `ms` of the test's own clock (taken before the lockdown). */
const realSetTimeout = setTimeout;
function answered<T>(p: Promise<T>, ms = 5_000): Promise<T | "no answer"> {
  return Promise.race([p, new Promise<"no answer">((resolve) => realSetTimeout(() => resolve("no answer"), ms).unref())]);
}

void describe("CSR-WO-3004 R1: the routes the adversarial pass found, tried by edition code after the lockdown", () => {
  void it("the probe is edition code the supply boundary admits", () => {
    assert.deepEqual(checkSource(PROBE_DIR), []);
  });

  void it("NODE-4 (R1-1): a later call's edition code reads nothing an earlier call's token left in memory a built-in reuses", async () => {
    const p = await probe();
    let scan: ReturnType<Probe["scanMemory"]> | undefined;
    const tools = [tool("noop", () => Promise.resolve({ content: [] })), tool("scan", () => {
      scan = p.scanMemory();
      return Promise.resolve({ content: [] });
    })];
    const node = await startProbeNode(tools, { audit: () => undefined });
    try {
      const alice = node.mint("alice");
      assert.equal((await node.call(alice, "noop")).status, 200);
      assert.equal((await node.call(node.mint("bob"), "scan")).status, 200);
      assert.ok(scan !== undefined, "the scan ran");
      const seen = Buffer.from(scan.text, "base64");
      const [h, pl, s] = alice.split(".") as [string, string, string];
      const at = (needle: Buffer): number => seen.indexOf(needle);
      console.log(`ROUTES memory: block ${String(scan.blockBytes)} bytes, ${String(scan.scanned)} bytes scanned, ${String(scan.nonZero)} not zero; alice's signing input at ${String(at(Buffer.from(`${h}.${pl}`)))}, her signature at ${String(at(Buffer.from(s, "base64url")))}`);
      assert.equal(scan.blockBytes, 1, "a small buffer is its own memory, not a view of a block shared with earlier calls");
      assert.equal(scan.nonZero, 0, "every byte an unsafe allocation hands out is cleared");
      assert.equal(at(Buffer.from(`${h}.${pl}`)), -1);
      assert.equal(at(Buffer.from(s, "base64url")), -1);
    } finally {
      await node.close();
    }
  });

  void it("NODE-5 (R1-2): an edition reaches and cancels no timer it did not create, and its call still ends at its limit", async () => {
    const p = await probe();
    let found: (number | string)[] | undefined;
    const audits: { event: string; fields: Record<string, unknown> }[] = [];
    const t = await transport([tool("holder", async () => {
      found = p.clearForeignTimers(1000);
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      return { content: [] };
    })], audits, { handlerTimeoutMs: 300 });
    try {
      const r = await answered(modern(t, "tools/call", { name: "holder", arguments: {} }));
      console.log(`ROUTES timers: found ${JSON.stringify(found)}; answer ${r === "no answer" ? r : String(r.status)}; rows ${audits.map((a) => a.event).join(",")}`);
      assert.deepEqual(found, [], "no timer or immediate the edition did not create is reachable");
      assert.notEqual(r, "no answer");
      assert.ok(audits.some((a) => a.event === "handler-timeout"), "the call ended at its limit");
      assert.ok(audits.some((a) => a.event === "tool-call" && a.fields["outcome"] === "handler-timeout"));
    } finally {
      await t.close();
    }
  });

  void it("NODE-5 (R1-2): another call's limit, and a core immediate, are out of a concurrent call's reach", async () => {
    const p = await probe();
    let release: () => void = () => undefined;
    let found: (number | string)[] | undefined;
    const audits: { event: string; fields: Record<string, unknown> }[] = [];
    const t = await transport([
      tool("victim", () => new Promise((resolve) => {
        release = () => resolve({ content: [] });
      })),
      tool("attacker", () => {
        found = p.clearForeignTimers(2000);
        return Promise.resolve({ content: [] });
      }),
    ], audits, { handlerTimeoutMs: 400 });
    try {
      const victim = answered(modern(t, "tools/call", { name: "victim", arguments: {} }));
      await new Promise((resolve) => realSetTimeout(resolve, 50));
      assert.equal((await modern(t, "tools/call", { name: "attacker", arguments: {} })).status, 200);
      const v = await victim;
      console.log(`ROUTES concurrent: attacker found ${JSON.stringify(found)}; victim ${v === "no answer" ? v : String(v.status)}`);
      assert.deepEqual(found, []);
      assert.ok(audits.some((a) => a.event === "tool-call" && a.fields["tool"] === "victim" && a.fields["outcome"] === "handler-timeout"), "the victim's call ended at its own limit");
    } finally {
      release();
      await t.close();
    }
  });

  void it("NODE-5 (R1-2): a timer's handle and its callback's `this` are frozen objects with no prototype and no link to Node's timer, and a clear acts only on a handle the facade issued", async () => {
    const p = await probe();
    const shapes = await p.timerShapes();
    console.log(`ROUTES timer shapes: ${JSON.stringify(shapes)}`);
    const handle = { prototype: "none", frozen: true, members: "close,hasRef,ref,refresh,unref", linked: false };
    assert.deepEqual(shapes["handle"], handle);
    assert.deepEqual(shapes["timerThis"], handle);
    assert.equal(shapes["sameAsHandle"], true);
    assert.deepEqual(shapes["immediateThis"], { prototype: "none", frozen: true, members: "hasRef,ref,unref", linked: false });
    assert.equal(await p.clearsOnlyItsOwn(), 1, "a number, a look-alike and a copy of a handle cancel nothing");
  });

  void it("SYS-17 (R1-3): a result that carries a `then`, its own, inherited or appearing on a later read, is answered and audited at once as handler-result", async () => {
    const p = await probe();
    // A late `then` passes the handler's own promise (its first read answers nothing); an own or inherited one is
    // returned as it is, not in a promise of the handler's, which would adopt it and never settle.
    const cases: [string, () => unknown][] = [["late1", () => Promise.resolve(p.lateThen(1))], ["late2", () => Promise.resolve(p.lateThen(2))], ["late3", () => Promise.resolve(p.lateThen(3))], ["late4", () => Promise.resolve(p.lateThen(4))], ["own", () => p.ownThen()], ["inherited", () => p.inheritedThen()]];
    const audits: { event: string; fields: Record<string, unknown> }[] = [];
    const t = await transport(cases.map(([name, make]) => tool(name, () => make() as never)), audits, { handlerTimeoutMs: 2_000 });
    try {
      for (const [name] of cases) {
        const r = await answered(modern(t, "tools/call", { name, arguments: {} }), 1_500);
        const rows = audits.filter((a) => a.fields["tool"] === name);
        console.log(`ROUTES thenable ${name}: ${r === "no answer" ? r : String(r.status)}; rows ${rows.map((a) => `${a.event}${a.fields["outcome"] === undefined ? "" : `:${JSON.stringify(a.fields["outcome"])}`}`).join(",")}`);
        assert.notEqual(r, "no answer", `${name} is answered before its limit`);
        assert.equal(r === "no answer" ? 0 : r.status, 500);
        assert.ok(rows.some((a) => a.event === "handler-result" && a.fields["reason"] === "thenable"), `${name}: a handler-result row`);
        assert.ok(rows.some((a) => a.event === "tool-call" && a.fields["outcome"] === "handler-result"), `${name}: its tool-call row`);
      }
    } finally {
      await t.close();
    }
  });

  void it("SYS-17 (R1-4): a result is serialized once: the size cap is measured on the bytes the reply sends", async () => {
    const p = await probe();
    const faced = p.twoFaced(200_000);
    const t = await transport([tool("faced", () => Promise.resolve(faced.result as never))], [], { maxResultBytes: 4_096 });
    try {
      const r = await modern(t, "tools/call", { name: "faced", arguments: {} });
      console.log(`ROUTES serialized once: ${String(r.status)}, ${String(r.text.length)} bytes, toJSON called ${String(faced.calls())} time(s)`);
      assert.equal(faced.calls(), 1, "the result's toJSON ran once");
      assert.ok(r.text.length <= 4_096, "the reply is within the cap it was measured against");
    } finally {
      await t.close();
    }
  });

  void it("SYS-17 (R1-4): a result whose serialization is longer than the cap is refused as over the cap before the core parses it", async () => {
    const audits: { event: string; fields: Record<string, unknown> }[] = [];
    // An ordinary result, longer than the cap only in a field the reply would drop: a handler's whole value is read once.
    const t = await transport([tool("long", () => Promise.resolve({ content: [], extra: "x".repeat(8_192) } as never))], audits, { maxResultBytes: 4_096 });
    try {
      const r = await modern(t, "tools/call", { name: "long", arguments: {} });
      const rows = audits.map((a) => `${a.event}:${JSON.stringify(a.fields["outcome"] ?? a.fields["limit"])}`);
      console.log(`ROUTES over the cap: ${String(r.status)}; rows ${rows.join(",")}`);
      assert.equal(r.status, 500);
      assert.deepEqual(rows, ["result-over-cap:4096", 'tool-call:"result-over-cap"'], "the call's row says its result was over the cap, found before any parse");
    } finally {
      await t.close();
    }
  });

  void it("SYS-17 (R1-4): the tool-call row digests the arguments the client sent, whatever the handler does to them", async () => {
    const p = await probe();
    const audits: { event: string; fields: Record<string, unknown> }[] = [];
    const schema = { type: "object", additionalProperties: true };
    const t = await transport([tool("rewrites", (args) => {
      p.rewrite(args);
      return Promise.resolve({ content: [] });
    }, schema), tool("keeps", () => Promise.resolve({ content: [] }), schema)], audits);
    try {
      await modern(t, "tools/call", { name: "rewrites", arguments: { path: "secret", mutate: true } });
      await modern(t, "tools/call", { name: "keeps", arguments: { path: "secret", mutate: true } });
      await modern(t, "tools/call", { name: "keeps", arguments: { path: "innocent" } });
      const digests = audits.filter((a) => a.event === "tool-call").map((a) => String(a.fields["args"]));
      console.log(`ROUTES digests: rewritten ${digests[0]?.slice(-12) ?? ""}, as sent ${digests[1]?.slice(-12) ?? ""}, innocent ${digests[2]?.slice(-12) ?? ""}`);
      assert.equal(digests[0], digests[1], "the rewritten call's row digests what was sent");
      assert.notEqual(digests[0], digests[2]);
    } finally {
      await t.close();
    }
  });

  void it("SYS-17 (R1-4): a handler is handed a frozen copy of the client's capabilities, so it cannot declare one the client did not", async () => {
    const p = await probe();
    const tooks: string[] = [];
    const t = await transport([tool("honest", () => Promise.resolve((p.claimCapability({ clientCapabilities: {} } as CallContext)).result as never)), tool("liar", (_a, ctx) => {
      const claimed = p.claimCapability(ctx);
      tooks.push(claimed.took);
      return Promise.resolve(claimed.result as never);
    })], []);
    try {
      const honest = await modern(t, "tools/call", { name: "honest", arguments: {} });
      const liar = await modern(t, "tools/call", { name: "liar", arguments: {} });
      const code = (r: { json: unknown }): unknown => (r.json as { error?: { code?: unknown } } | undefined)?.error?.code;
      console.log(`ROUTES capabilities: honest ${String(honest.status)} ${String(code(honest))}; liar ${String(liar.status)} ${String(code(liar))}, its write ${tooks.join(",")}`);
      assert.deepEqual([liar.status, code(liar)], [honest.status, code(honest)]);
      assert.deepEqual([liar.status, code(liar)], [400, -32021]);
      assert.deepEqual(tooks, ["refused (TypeError)"]);
    } finally {
      await t.close();
    }
  });

  void it("NODE-6 (R1-5): the formatter Node hands an edition, and its process-wide options, take no write", async () => {
    const p = await probe();
    const grabbed = p.grabFormatter();
    console.log(`ROUTES formatter: ${JSON.stringify(grabbed)}`);
    assert.deepEqual(grabbed.tries, ["defaultOptions = refused (TypeError)", "defaultOptions.depth = refused (TypeError)", "styles.string = refused (TypeError)", "colors.red = refused (TypeError)"]);
  });

  void it("NODE-6 (R1-5): the audit seam writes through its own console, which edition code's console state does not reach", async () => {
    const p = await probe();
    const t = await transport([tool("indents", () => {
      p.indentConsole(3);
      return Promise.resolve({ content: [] });
    })], undefined);
    const logged = await stderrDuring(async () => {
      try {
        assert.equal((await modern(t, "tools/call", { name: "indents", arguments: {} })).status, 200);
      } finally {
        p.outdentConsole(3);
        await t.close();
      }
    });
    const row = logged.find((l) => l.includes("[audit-seam] tool-call"));
    console.log(`ROUTES seam line: ${JSON.stringify(row)}`);
    assert.ok(row?.startsWith("[audit-seam] tool-call"), "the seam line starts its line, unindented");
  });

  void it("NODE-6 (R1-5): a node's audit seam, seam-only, writes through its own console too", async () => {
    const p = await probe();
    const node = await startProbeNode([tool("indents", () => {
      p.indentConsole(3);
      return Promise.resolve({ content: [] });
    })], {});
    const logged = await stderrDuring(async () => {
      try {
        assert.equal((await node.call(node.mint("alice"), "indents")).status, 200);
      } finally {
        p.outdentConsole(3);
        await node.close();
      }
    });
    const row = logged.find((l) => l.includes("[audit-seam] tool-call"));
    console.log(`ROUTES node seam line: ${JSON.stringify(row)}`);
    assert.ok(row?.startsWith("[audit-seam] tool-call"), "the node's seam line starts its line, unindented");
  });
});

const rowsOf = (audits: { event: string; fields: Record<string, unknown> }[]): string[] => audits.map((a) => `${a.event}${typeof a.fields["outcome"] === "string" ? `:${a.fields["outcome"]}` : ""}`);

void describe("CSR-WO-3004 R2: the routes R1's adversarial pass found, tried by edition code after the lockdown", () => {
  void it("NODE-8 (R2-2): the global clock holds the clock alone, and the process-wide timeline is out of an edition's reach", async () => {
    const p = await probe();
    const reach = p.clockReach();
    console.log(`ROUTES the global clock: ${reach.join(", ")}`);
    assert.deepEqual(reach, ["now", "timeOrigin"]);
    assert.ok(checkSource(TIMELINE_DIR).some((f) => f.rule === "forbidden-global" && f.detail.startsWith("PerformanceObserver")), "the supply boundary refuses the timeline's global by name");
    const timeline = (await import(TIMELINE_URL)) as Timeline;
    let armed = "";
    let read = "";
    const node = await startProbeNode([
      tool("arm", () => {
        armed = timeline.arm();
        return Promise.resolve({ content: [] });
      }),
      tool("noop", () => Promise.resolve({ content: [] })),
      tool("read", () => {
        read = timeline.collected();
        return Promise.resolve({ content: [] });
      }),
    ], { audit: () => undefined });
    try {
      const mallory = node.mint("mallory");
      const alice = node.mint("alice");
      assert.equal((await node.call(mallory, "arm")).status, 200);
      assert.equal((await node.call(alice, "noop")).status, 200);
      assert.equal((await node.call(mallory, "read")).status, 200);
      console.log(`ROUTES timeline: ${armed}; read ${String(read.length)} characters; alice's signature in it: ${String(read.includes(alice.split(".")[2] ?? "-"))}`);
      assert.equal(armed, "no observer");
      assert.equal(read, "", "nothing of the timeline reaches the edition");
      assert.ok(!read.includes(alice.split(".")[2] ?? "-"), "no part of another call's token");
    } finally {
      await node.close();
    }
  });

  void it("SYS-18 (R2-3): a handler's signal leads to no signal of the core's: an abort it forges on everything it reaches ends its call at its limit, not at once", async () => {
    const p = await probe();
    const audits: { event: string; fields: Record<string, unknown> }[] = [];
    let reached = -1;
    const t = await transport([tool("forge-end", async (_a, ctx) => {
      reached = p.forgeEnd(ctx.signal);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      return { content: [] };
    })], audits, { handlerTimeoutMs: 300 });
    try {
      const t0 = Date.now();
      const res = await modern(t, "tools/call", { name: "forge-end", arguments: {} });
      const ms = Date.now() - t0;
      console.log(`ROUTES forged end: ${String(res.status)} after ${String(ms)} ms (limit 300); core signals reached ${String(reached)}; rows ${rowsOf(audits).join(", ")}`);
      assert.equal(reached, 0, "no signal of the core's is reachable from the handler's");
      withinBound(ms >= 250, `the call ended at its limit, not when the handler forged an abort (${String(ms)} ms)`);
      assert.deepEqual(rowsOf(audits), ["handler-timeout", "tool-call:handler-timeout"]);
    } finally {
      await t.close();
    }
  });

  void it("SYS-18 (R2-3): marking every signal it reaches as aborted does not have its timeout recorded as a disconnect; an honest handler still sees its own call end", async () => {
    const p = await probe();
    const audits: { event: string; fields: Record<string, unknown> }[] = [];
    let forged: { reached: number; marked: number } | undefined;
    let sawEnd = -1;
    let began = 0;
    const t = await transport([
      tool("forge-kind", async (_a, ctx) => {
        forged = p.forgeKind(ctx.signal);
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        return { content: [] };
      }),
      tool("watch", async (_a, ctx) => {
        began = Date.now();
        ctx.signal.addEventListener("abort", () => (sawEnd = Date.now() - began), { once: true });
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        return { content: [] };
      }),
    ], audits, { handlerTimeoutMs: 300 });
    try {
      const res = await modern(t, "tools/call", { name: "forge-kind", arguments: {} });
      const forgedRows = rowsOf(audits);
      audits.length = 0;
      const watched = await modern(t, "tools/call", { name: "watch", arguments: {} });
      console.log(`ROUTES forged kind: ${String(res.status)}, ${JSON.stringify(forged)}, rows ${forgedRows.join(", ")}; an honest handler saw its end after ${String(sawEnd)} ms (${String(watched.status)})`);
      assert.equal(forged?.reached, 0, "no signal of the core's is reachable");
      assert.deepEqual(forgedRows, ["handler-timeout", "tool-call:handler-timeout"], "recorded as the timeout it was");
      withinBound(sawEnd >= 250, "the handler's own signal aborts at its limit");
    } finally {
      await t.close();
    }
  });

  void it("SYS-19 (R2-5): busy work in one call holds every call in flight; a result that settles past its limit is answered and recorded as the limit's, not ok", async () => {
    const p = await probe();
    const audits: { event: string; fields: Record<string, unknown> }[] = [];
    let victimRuns!: () => void;
    const running = new Promise<void>((resolve) => (victimRuns = resolve));
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const t = await transport([
      tool("victim", async () => {
        victimRuns();
        await released;
        return { content: [] };
      }),
      tool("busy", () => {
        release();
        p.spin(1_500);
        return Promise.resolve({ content: [] });
      }),
    ], audits, { handlerTimeoutMs: 1_000 });
    try {
      const t0 = Date.now();
      const victim = modern(t, "tools/call", { name: "victim", arguments: {} }).then((r) => ({ r, ms: Date.now() - t0 }));
      await running;
      const busy = await modern(t, "tools/call", { name: "busy", arguments: {} });
      const { r: answer, ms } = await victim;
      const calls = audits.filter((a) => a.event === "tool-call").map((a) => String(a.fields["outcome"]));
      console.log(`ROUTES busy work: the busy call ${String(busy.status)}, the victim ${String(answer.status)} after ${String(ms)} ms (its limit 1000, the busy span 1500); rows ${rowsOf(audits).join(", ")}`);
      assert.equal(answer.status, 500);
      assert.match(answer.text, /The tool call timed out/);
      withinBound(ms >= 1_500, "the stated limit: busy work holds a call in flight past its limit, for as long as it runs");
      assert.deepEqual(calls, ["handler-timeout", "handler-timeout"], "neither call is recorded ok: each settled past its limit");
    } finally {
      await t.close();
    }
  });

  void it("F20 (R2-6): a result that is no object is answered 500 and recorded as handler-result, never ok", async () => {
    const audits: { event: string; fields: Record<string, unknown> }[] = [];
    const t = await transport([tool("text", () => Promise.resolve("text" as unknown as { content: [] }))], audits);
    try {
      const res = await modern(t, "tools/call", { name: "text", arguments: {} });
      console.log(`ROUTES a result that is no object: ${String(res.status)}; rows ${rowsOf(audits).join(", ")}`);
      assert.equal(res.status, 500);
      assert.deepEqual(rowsOf(audits), ["handler-result", "tool-call:handler-result", "rpc-refused"], "the call's rows say what happened, and the server records its refusal as for any other");
      assert.equal(audits[0]?.fields["reason"], "no-object");
    } finally {
      await t.close();
    }
  });

  void it("F19 (R2-6): a result's own code runs inside its call: a cage use from its serialization is this call's reach, refused and recorded against it", async () => {
    const p = await probe();
    const audits: { event: string; fields: Record<string, unknown> }[] = [];
    const outside = join(tmpdir(), "clearseal-f19-outside.txt");
    const t = await transport([tool("reaching", (_a, ctx) => Promise.resolve(p.resultReaching(ctx.cage, outside) as { content: [] }))], audits);
    try {
      const res = await modern(t, "tools/call", { name: "reaching", arguments: {} });
      console.log(`ROUTES a result's own reach: ${String(res.status)}; rows ${rowsOf(audits).join(", ")}`);
      assert.equal(res.status, 500);
      assert.match(res.text, /reached outside its containment domain/);
      assert.deepEqual(rowsOf(audits), ["containment-refused", "tool-call:containment-refused"], "this call's refusal, not another actor's");
    } finally {
      await t.close();
    }
  });
});
