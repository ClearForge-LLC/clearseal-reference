// CSR-WO-3004 R2-5 (containment/RULES.md SYS-19): an edition's uncaught failure reaches the node's process. Run the way
// an operator runs it (its entry, an installed edition, a store), the node then refuses each running call through that
// call's own path, records each, records its own stop and why, closes its store under a checkpoint, and exits with 1.
// Every running call is answered and recorded as what happened to it.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { request as httpRequest, Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import process from "node:process";

import { verifyAudit } from "../../src/audit/verify.ts";
import { LOCKDOWN_FLAGS } from "../../src/node/lockdown.ts";
import { buildManifest, type PinnableTool, serializeManifest } from "../../src/pinning/manifest.ts";
import { DEFAULT_LIMITS } from "../../src/transport/config.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { type RunningTransport, startTransport } from "../../src/transport/server.ts";
import { AUDIENCE, ISSUER, TestIssuer } from "../auth/issuer.ts";
import { auditKit } from "../audit/keys.ts";
import { pinForTest } from "../fixtures/pin.ts";
import { tag } from "../fixtures/tools.ts";
import { modern, modernBody, modernHeaders, raw, type Reply, TestBearerVerifier } from "../transport/helpers.ts";
import { cleanEnv, ENTRY_SOURCE, REPO } from "./process.ts";

const SCOPE = "@clearseal-last-resort-test";
const INSTALLED = join(REPO, "node_modules", SCOPE);
const DIR = mkdtempSync(join(tmpdir(), "clearseal-last-resort-"));
const NAMES = ["victim", "fails", "rejects"] as const;
const tools: PinnableTool[] = NAMES.map((name) => ({ name, description: name, inputSchema: { type: "object" }, capability: tag(name), handler: () => Promise.resolve({ content: [] }) }));
const configSchema = { type: "object", "x-clearseal-env-prefix": "LR_", properties: { LR_RESOURCE_URL: { type: "string", "x-clearseal-setting": "resource-url" }, LR_PORT: { type: "string", "x-clearseal-setting": "port", default: "0" } }, required: ["LR_RESOURCE_URL"], additionalProperties: false };

/** The edition: `victim` runs until something stops it; `fails` and `rejects` wait until it runs, then fail outside any
 *  call, the first by a throw in a timer's callback, the second by a rejection nothing handles. */
const EDITION = `const capability = (name) => (${JSON.stringify(tag("x"))});
let started;
const victimRuns = new Promise((resolve) => (started = resolve));
const tool = (name, handler) => ({ name, description: name, inputSchema: { type: "object" }, capability: { ...capability(name), scope: name }, handler });
export const definitions = [
  tool("victim", () => {
    started();
    return new Promise(() => undefined);
  }),
  tool("fails", async () => {
    await victimRuns;
    setTimeout(() => {
      throw new Error("an edition's failure");
    }, 0);
    return { content: [] };
  }),
  tool("rejects", async () => {
    await victimRuns;
    void Promise.reject(new Error("an edition's rejection"));
    return { content: [] };
  }),
];
export const configSchema = ${JSON.stringify(configSchema)};
`;

let issuer: TestIssuer;
let base: Record<string, string>;

before(async () => {
  const manifest = join(DIR, "manifest.json");
  writeFileSync(manifest, serializeManifest(buildManifest(tools)));
  mkdirSync(join(INSTALLED, "edition"), { recursive: true });
  writeFileSync(join(INSTALLED, "edition", "index.js"), EDITION);
  writeFileSync(join(INSTALLED, "edition", "package.json"), JSON.stringify({ name: `${SCOPE}/edition`, version: "0.0.0", private: true, type: "module", exports: { ".": { default: "./index.js" } }, clearseal: { builtins: [] } }));
  // F24 (R3): the same edition, whose definitions are built by a function the node calls as it starts, and which leaves
  // a failure of its own behind, so it lands while the node starts.
  // R12-3: the entry checks the edition by the static rules, so the failure is raised through globals they permit: a listener's
  // throw, which Node reports as uncaught on its next tick, before the node listens (measured).
  mkdirSync(join(INSTALLED, "starting"), { recursive: true });
  writeFileSync(join(INSTALLED, "starting", "index.js"), EDITION.replace("export const definitions = [", "const list = [").replace("export const configSchema", `export const definitions = () => {\n  const signal = AbortSignal.abort();\n  signal.addEventListener("failure", () => {\n    throw new Error("an edition's failure while the node starts");\n  });\n  signal.dispatchEvent(new Event("failure"));\n  return list;\n};\nexport const configSchema`));
  writeFileSync(join(INSTALLED, "starting", "package.json"), JSON.stringify({ name: `${SCOPE}/starting`, version: "0.0.0", private: true, type: "module", exports: { ".": { default: "./index.js" } }, clearseal: { builtins: [] } }));
  issuer = await TestIssuer.start();
  const ca = join(DIR, "ca.pem");
  writeFileSync(ca, issuer.ca);
  base = { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree", CLEARSEAL_EDITION: `${SCOPE}/edition`, CLEARSEAL_MANIFEST: manifest, AUDIT_STORE: "jsonl", LR_RESOURCE_URL: AUDIENCE, LR_PORT: "0", AUTH_ISSUER: ISSUER, AUTH_JWKS_URL: issuer.jwksUrl, AUTH_AUDIENCE: AUDIENCE, AUTH_JWKS_CA_FILE: ca };
});
after(async () => {
  await issuer.close();
  rmSync(DIR, { recursive: true, force: true });
  rmSync(INSTALLED, { recursive: true, force: true });
});

interface Run {
  port: number;
  exited: Promise<number | null>;
  stderr: () => string;
}

/** Starts the entry as its own process and waits until it listens. */
function startEntry(env: Record<string, string>): Promise<Run> {
  const child = spawn(process.execPath, [...LOCKDOWN_FLAGS, ENTRY_SOURCE], { env: cleanEnv(env), cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  const exited = new Promise<number | null>((resolve) => child.on("close", (code) => resolve(code)));
  child.stderr.on("data", (c: Buffer) => (err += c.toString()));
  return new Promise((resolve, reject) => {
    child.stdout.on("data", (c: Buffer) => {
      out += c.toString();
      const m = /listening on http:\/\/127\.0\.0\.1:(\d+)\//.exec(out);
      if (m !== null) resolve({ port: Number(m[1]), exited, stderr: () => err });
    });
    void exited.then((code) => reject(new Error(`the entry exited (${String(code)}) before it listened: ${err}`)));
  });
}

/** A call's answer, or status 0 when its connection ended with none: what a node that died unanswering gives. */
function call(run: Run, token: string, name: string): Promise<Reply> {
  return raw({ port: run.port } as RunningTransport, { headers: { ...modernHeaders("tools/call", name), authorization: `Bearer ${token}` }, body: JSON.stringify(modernBody("tools/call", { name, arguments: {} })) }).catch((err: unknown) => ({ status: 0, text: String(err) }) as Reply);
}

void describe("CSR-WO-3004 R2-5: the node's last resort, through the entry, with a store", () => {
  for (const [failing, cls] of [["fails", "uncaught-exception"], ["rejects", "unhandled-rejection"]] as const) {
    void it(`SYS-19: an edition's ${cls.replace("-", " ")} outside any call: the call in flight is answered and recorded, the node records the class, checkpoints its store and exits non-zero`, async () => {
      const kit = auditKit();
      try {
        const run = await startEntry({ ...base, ...kit.env });
        const now = Math.floor(Date.now() / 1000);
        const alice = issuer.mint(TestIssuer.claims(now, { sub: "alice" }));
        const mallory = issuer.mint(TestIssuer.claims(now, { sub: "mallory" }));
        const victim = call(run, alice, "victim");
        const failed = await call(run, mallory, failing);
        const answer = await victim;
        const code = await run.exited;
        const log = readFileSync(kit.log, "utf8");
        const rows = log.split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as { event?: string; principal?: string; fields?: Record<string, unknown> });
        const report = verifyAudit(log, readFileSync(kit.anchor, "utf8"), kit.allowlist);
        console.log(`LAST RESORT ${cls}: ${failing} ${String(failed.status)}; the victim ${String(answer.status)} ${answer.text.slice(0, 160)}; exit ${String(code)}; rows ${rows.map((r) => [r.event, r.fields?.["outcome"], r.fields?.["class"]].filter((x) => typeof x === "string").join(":")).join(", ")}; verify ${JSON.stringify(report).slice(0, 200)}`);
        assert.equal(failed.status, 200, "the failing call itself had settled");
        assert.equal(answer.status, 503, "the call in flight is answered");
        assert.match(answer.text, /The node stopped before the tool call finished/);
        assert.equal(code, 1, "the node exits non-zero");
        const events = rows.map((r) => r.event);
        assert.ok(events.includes("node-last-resort"), "the node's row");
        assert.equal(rows.find((r) => r.event === "node-last-resort")?.fields?.["class"], cls, "naming the class");
        assert.ok(events.includes("handler-crashed"), "the call's own row");
        const victimRows = rows.filter((r) => r.event === "tool-call" && r.principal === "alice");
        assert.equal(victimRows.length, 1, "one tool-call row for the call in flight");
        assert.equal(victimRows[0]?.fields?.["outcome"], "handler-crashed", "and it says what happened, not ok");
        assert.equal(report.ok, true, "the store verifies");
        assert.equal(report.unanchored, 0, "every row is under a checkpoint: the store was checkpointed before the exit");
      } finally {
        rmSync(kit.dir, { recursive: true, force: true });
      }
    });
  }
});

void describe("CSR-WO-3004 R3 (F24): the last resort holds from before the edition loads", () => {
  void it("SYS-19: an edition's failure while the node starts is the last resort's: the node records the class, with no call in flight, checkpoints its store and exits non-zero", async () => {
    const kit = auditKit();
    try {
      const child = spawn(process.execPath, [...LOCKDOWN_FLAGS, ENTRY_SOURCE], { env: cleanEnv({ ...base, ...kit.env, CLEARSEAL_EDITION: `${SCOPE}/starting` }), cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
      let output = "";
      child.stdout.on("data", (c: Buffer) => (output += c.toString()));
      child.stderr.on("data", (c: Buffer) => (output += c.toString()));
      const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
      const log = readFileSync(kit.log, "utf8");
      const rows = log.split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as { event?: string; fields?: Record<string, unknown> });
      const report = verifyAudit(log, readFileSync(kit.anchor, "utf8"), kit.allowlist);
      const resort = rows.find((r) => r.event === "node-last-resort");
      console.log(`LAST RESORT at start: exit ${String(code)}; rows ${rows.map((r) => r.event).join(", ")}; verify ${JSON.stringify(report).slice(0, 200)}`);
      // The node's output carries the edition's own stack, so it is printed, never put in an assertion's message.
      console.log(`LAST RESORT at start, output:\n${output}`);
      assert.equal(code, 1, "the node exits non-zero");
      assert.ok(!/listening on/.test(output), "it never listened as started");
      assert.deepEqual(resort?.fields, { class: "uncaught-exception", inFlight: 0 }, "the node's row, naming the class");
      assert.equal(report.ok, true, "the store verifies");
      assert.equal(report.unanchored, 0, "every row is under a checkpoint: the store was checkpointed before the exit");
    } finally {
      rmSync(kit.dir, { recursive: true, force: true });
    }
  });

  void it("SYS-19: a call that reaches the main listener before the transport has started (its approval listener still starting) is answered 503 and tallied, and no handler runs", async () => {
    const { ApprovalService } = await import("../../src/approval/service.ts");
    const { MemoryNotifier } = await import("../../src/approval/notifier.ts");
    const { DEFAULT_APPROVAL } = await import("../../src/approval/settings.ts");
    const audits: { event: string; fields: Record<string, unknown> }[] = [];
    let ran = false;
    const echo: PinnableTool = { name: "echo", description: "echo", inputSchema: { type: "object" }, capability: tag("echo"), handler: () => {
      ran = true;
      return Promise.resolve({ content: [] });
    } };
    const service = new ApprovalService({ settings: { ...DEFAULT_APPROVAL, backend: "listener", port: 0 }, notifier: new MemoryNotifier(), clock: () => 0, audit: () => undefined, listens: true });
    // The window, made deterministic: the second listener (the approval one) binds only once a call to the first (the
    // main one, already listening) has been answered.
    const listen = Reflect.get(HttpServer.prototype, "listen") as (this: HttpServer, ...args: unknown[]) => HttpServer;
    const servers: HttpServer[] = [];
    let during: Promise<Reply> | undefined;
    Object.defineProperty(HttpServer.prototype, "listen", { configurable: true, writable: true, value: function (this: HttpServer, ...args: unknown[]): HttpServer {
      servers.push(this);
      if (servers.length === 1) return Reflect.apply<HttpServer, unknown[], HttpServer>(listen, this, args);
      const port = ((servers[0] as HttpServer).address() as AddressInfo).port;
      during = raw({ port } as RunningTransport, { headers: modernHeaders("tools/call", "echo"), body: JSON.stringify(modernBody("tools/call", { name: "echo", arguments: {} })) });
      void during.finally(() => {
        Reflect.apply(listen, servers[1], args);
      });
      return this;
    } });
    let t: RunningTransport | undefined;
    try {
      t = await startTransport({ registry: pinForTest([echo], compileSchema, DEFAULT_LIMITS, true, { approvalBackend: "configured" }), serverInfo: { name: "x", version: "0" }, verifier: new TestBearerVerifier(), approval: service, audit: (event, fields) => audits.push({ event, fields }) });
    } finally {
      Reflect.deleteProperty(HttpServer.prototype, "listen");
    }
    try {
      const reply = await (during as Promise<Reply>);
      assert.equal(reply.status, 503);
      assert.equal(ran, false, "no handler ran");
      assert.equal((await modern(t, "tools/call", { name: "echo", arguments: {} })).status, 200, "once started, the node serves");
    } finally {
      await t.close();
    }
    // The refusal comes before authentication, so its row is the window's unauthenticated tally, written when the window
    // closes (RL-11), at the latest on close.
    const tally = audits.find((a) => a.event === "unauthenticated-burst")?.fields["reasons"];
    console.log(`STARTING the refusal's tally ${String(tally)}`);
    assert.match(String(tally), /(^|,)node-starting:1(,|$)/, "the call has its row");
  });
});

void describe("CSR-WO-3004 R2-5: the transport's stop, for a request whose handler has not started", () => {
  void it("SYS-19: a request still reading its body is answered after the grace, with its own row; a handler in flight is stopped through its call's path; nothing new is taken", async () => {
    const audits: { event: string; fields: Record<string, unknown> }[] = [];
    let victimRuns!: () => void;
    const running = new Promise<void>((resolve) => (victimRuns = resolve));
    const victimTool: PinnableTool = { name: "victim", description: "victim", inputSchema: { type: "object" }, capability: tag("victim"), handler: () => {
      victimRuns();
      return new Promise(() => undefined);
    } };
    const t = await startTransport({ registry: pinForTest([victimTool], compileSchema, DEFAULT_LIMITS, true), serverInfo: { name: "x", version: "0" }, verifier: new TestBearerVerifier(), audit: (event, fields) => audits.push({ event, fields }) });
    try {
      const victim = modern(t, "tools/call", { name: "victim", arguments: {} });
      await running;
      // A request whose body never ends: authenticated and counted, its handler never reached. Unanswered 3 s after the
      // stop, it is status 0, so a stop that leaves it open fails here by assertion.
      const partial = new Promise<{ status: number | undefined }>((resolve, reject) => {
        setTimeout(() => resolve({ status: 0 }), 3_000).unref();
        const body = JSON.stringify(modernBody("tools/call", { name: "victim", arguments: {} }));
        const req = httpRequest({ host: "127.0.0.1", port: t.port, method: "POST", path: "/mcp", headers: { ...modernHeaders("tools/call", "victim"), "content-length": String(body.length + 10) } }, (res) => {
          res.resume();
          resolve({ status: res.statusCode });
        });
        req.on("error", reject);
        req.write(body);
      });
      while (t.inFlight() < 2) await new Promise((resolve) => setTimeout(resolve, 10));
      await t.stop(200);
      const [v, p] = await Promise.all([victim, partial]);
      const late = await modern(t, "tools/call", { name: "victim", arguments: {} }).then((r) => String(r.status), (err: unknown) => (err instanceof Error ? (err as { code?: string }).code ?? err.name : "error"));
      const rows = audits.map((a) => [a.event, a.fields["outcome"], a.fields["reason"]].filter((x) => typeof x === "string").join(":"));
      console.log(`STOP the handler in flight ${String(v.status)}; the request reading its body ${String(p.status)}; a request after the stop ${late}; rows ${rows.join(", ")}`);
      assert.equal(v.status, 503);
      assert.equal(p.status, 503);
      assert.ok(rows.includes("handler-crashed") && rows.includes("tool-call:handler-crashed"), "the handler's call writes its own rows");
      assert.ok(rows.includes("http-refused:node-stopping"), "the open request has its row");
      assert.notEqual(late, "200", "nothing new is served");
    } finally {
      await t.close();
    }
  });
});
