// CSR-WO-3000 §2, end to end: a node of this edition run as the operator runs it, the core's own `clearseal-node` entry
// under its lockdown flags, with the journal audit backend (FEEDBACK §0.3): AUDIT_ANCHOR_SINK=stdout-journal and
// AUDIT_JOURNAL_MIRROR=on, its standard output a connected Unix socket that JOURNAL_STREAM names, as systemd connects
// one. A caller with a valid token reads, lists and creates under the root; `..` never reaches a handler; a planted
// link leading outside is refused; and the journal the node wrote verifies its own log with the core's audit CLI.
// Linux's: the journal anchor is; skipped elsewhere, as declared (scripts/declared-skips.mjs).

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { fstatSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import process from "node:process";
import { after, before, describe, it } from "node:test";

import { runAudit } from "../../core/src/audit/cli.ts";
import { ANCHOR_PREFIX, ROW_PREFIX } from "../../core/src/audit/journal.ts";
import { LOCKDOWN_FLAGS } from "../../core/src/node/lockdown.ts";
import { buildManifest, serializeManifest } from "../../core/src/pinning/manifest.ts";
import { type AuditKit, auditKit } from "../../core/test/audit/keys.ts";
import { AUDIENCE, ISSUER, TestIssuer } from "../../core/test/auth/issuer.ts";
import { ONLY_LINUX } from "../../core/test/fixtures/platform.ts";
import { definitions } from "../src/index.ts";
import { freshRoot, removeMade } from "./helpers.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");
const NODE_ENTRY = join(REPO, "packages", "core", "src", "node", "cli.ts");
const now = (): number => Math.floor(Date.now() / 1000);

let issuer: TestIssuer | undefined;
let journal: Server | undefined;
let child: ChildProcess | undefined;
let kit: AuditKit;
let root = "";
let outside = "";
let port = 0;
/** Everything the node wrote to its standard output: what the journal received. */
let received = "";
let stderr = "";

/** A modern-era MCP call to the node, as a conforming client sends it, with a valid token. */
function callTool(name: string, args: Record<string, unknown>): Promise<{ status: number; json: { result?: { isError?: boolean; content?: { text: string }[] }; error?: { code: number; message: string } } }> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} } } });
  const headers = { accept: "application/json, text/event-stream", "content-type": "application/json", "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": name, authorization: `Bearer ${(issuer as TestIssuer).mint(TestIssuer.claims(now()))}` };
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method: "POST", path: "/mcp", headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) as never }));
    });
    req.on("error", reject);
    req.end(body);
  });
}
const textOf = (r: Awaited<ReturnType<typeof callTool>>): string => (r.json.result?.content ?? []).map((c) => c.text).join("");

/** Starts the node, its journal socket and its issuer: on Linux only, where the tests that use them run. */
async function startNode(): Promise<void> {
  issuer = await TestIssuer.start();
  ({ root, outside } = freshRoot());
  writeFileSync(`${root}/notes.txt`, "hello");
  writeFileSync(`${outside}/secret.txt`, "SECRET");
  symlinkSync(`${outside}/secret.txt`, `${root}/leak`);
  const caFile = `${outside}/../issuer-ca.pem`;
  writeFileSync(caFile, issuer.ca);
  // The manifest pins the definitions this node's settings build: the root is part of the pinned contract.
  const manifest = `${outside}/../manifest.json`;
  writeFileSync(manifest, serializeManifest(buildManifest(definitions({ HOSTLINUX_ROOT: root }))));
  kit = auditKit();
  // The journal's end of the stream: a Unix socket the node's standard output is connected to.
  journal = createServer((conn: Socket) => conn.on("data", (c: Buffer) => (received += c.toString("utf8"))));
  const path = `${outside}/../journal.sock`;
  await new Promise<void>((r) => journal?.listen(path, r));
  const stream = connect(path);
  await once(stream, "connect");
  const st = fstatSync((stream as unknown as { _handle: { fd: number } })._handle.fd, { bigint: true });
  const env: Record<string, string> = {
    PATH: process.env["PATH"] ?? "",
    HOSTLINUX_RESOURCE_URL: AUDIENCE, HOSTLINUX_HOST: "127.0.0.1", HOSTLINUX_PORT: "0", HOSTLINUX_ROOT: root,
    AUTH_ISSUER: ISSUER, AUTH_JWKS_URL: issuer.jwksUrl, AUTH_AUDIENCE: AUDIENCE, AUTH_JWKS_CA_FILE: caFile,
    RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree",
    CLEARSEAL_EDITION: "@clearseal/host-linux", CLEARSEAL_MANIFEST: manifest,
    ...kit.env,
    AUDIT_ANCHOR_SINK: "stdout-journal", AUDIT_JOURNAL_MIRROR: "on", AUDIT_CHECKPOINT_ROWS: "1",
    JOURNAL_STREAM: `${String(st.dev)}:${String(st.ino)}`,
  };
  delete env["AUDIT_ANCHOR"];
  child = spawn(process.execPath, [...LOCKDOWN_FLAGS, NODE_ENTRY], { env, stdio: ["ignore", stream, "pipe"] });
  stream.destroy();
  child.stderr?.on("data", (c: Buffer) => (stderr += c.toString("utf8")));
  for (const deadline = Date.now() + 20_000; Date.now() < deadline && child.exitCode === null; await new Promise((r) => setTimeout(r, 20))) {
    const m = /clearseal-node listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(received);
    if (m !== null) {
      port = Number(m[1]);
      break;
    }
  }
  assert.ok(port > 0, `the node did not start:\n${stderr}\n${received}`);
}

before(async () => {
  if (ONLY_LINUX === false) await startNode();
});

after(async () => {
  child?.kill();
  journal?.close();
  await issuer?.close();
  removeMade();
});

void describe("CSR-WO-3000: a node of this edition, end to end, on the journal anchor", () => {
  void it("a caller with a valid token reads host state, and reads, lists and creates under the root", { skip: ONLY_LINUX }, async () => {
    const host = await callTool("host.status", {});
    assert.equal(host.json.result?.isError, undefined, textOf(host));
    assert.ok((JSON.parse(textOf(host)) as { uptime_seconds: number }).uptime_seconds > 0);
    assert.equal(textOf(await callTool("file.read", { path: "notes.txt" })), "hello");
    assert.deepEqual(JSON.parse(textOf(await callTool("file.create", { path: "made.txt", text: "made" }))), { created: "made.txt" });
    assert.equal(readFileSync(`${root}/made.txt`, "utf8"), "made");
    assert.deepEqual(JSON.parse(textOf(await callTool("dir.list", {}))), { path: "", names: ["leak", "made.txt", "notes.txt"] });
  });

  void it("'..' and an absolute path are refused before the handler; a planted link leading outside is refused by the cage", { skip: ONLY_LINUX }, async () => {
    for (const path of ["../outside/secret.txt", "/etc/passwd"]) {
      const r = await callTool("file.read", { path });
      // The pinned schema refuses it at dispatch, before the handler: in this protocol era, a tool execution error.
      assert.ok(r.json.result?.isError === true && /^Invalid arguments for tool file\.read: \/path fails not$/.test(textOf(r)), JSON.stringify(r.json));
    }
    const leak = await callTool("file.read", { path: "leak" });
    assert.deepEqual(leak.json.error, { code: -32603, message: "The tool reached outside its containment domain (file system)" }, JSON.stringify(leak.json));
    assert.doesNotMatch(JSON.stringify(leak.json), /SECRET/);
  });

  void it("the node's journal carries every row as its log holds it, and its checkpoints verify the log (AU-28, AU-29)", { skip: ONLY_LINUX }, async () => {
    child?.kill();
    if (child !== undefined && child.exitCode === null) await once(child, "exit");
    const mirrored = received.split("\n").filter((l) => l.startsWith(ROW_PREFIX)).map((l) => l.slice(ROW_PREFIX.length));
    const log = readFileSync(kit.log, "utf8").trimEnd().split("\n");
    assert.deepEqual(mirrored, log);
    const events = log.map((l) => (JSON.parse(l) as { event: string }).event);
    console.log(`HOSTLINUX journal: ${String(log.length)} row(s) [${[...new Set(events)].join(", ")}], ${String(received.split("\n").filter((l) => l.startsWith(ANCHOR_PREFIX)).length)} checkpoint line(s)`);
    const exported = `${outside}/../journal-export.txt`;
    writeFileSync(exported, received);
    const out: string[] = [];
    const code = runAudit(["verify", "--log", kit.log, "--anchor-journal", exported, "--keys", kit.keysFile], (l) => out.push(l), (l) => out.push(l));
    console.log(`HOSTLINUX verify (exit ${String(code)}):\n${out.join("\n")}`);
    assert.equal(code, 0, out.join("\n"));
  });
});
