// Test harness: a real teaching node, started by the core's startNode exactly as the edition's bin/
// starts it (CSR-WO-1007 §1.2), against the core's in-process test issuer over loopback HTTPS. The one
// difference is the definitions and the manifest: the committed ones pin /srv/clearseal/teaching/notes
// and /srv/clearseal/teaching/published, so a test builds the edition's definitions for temporary roots
// (toolsFor, the list the exported definitions come from) and writes an approved manifest for them (the
// pinForTest pattern), because the roots are part of the pinned contract. On Windows a POSIX-style path
// names a directory on the current drive (CSR-WO-1004 §1.3).
//
// CSR-WO-2005 §1.6: the edition pins elevated tools, so every node here has an approval listener
// (APPROVAL_BACKEND=listener, CAP-7) on a free loopback port, and a delegated approvers' audience. The
// stderr notifier's lines are what a person reads; `notification` reads them the same way. A node is
// configured by an environment object of its own: process.env is never changed.

import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import process from "node:process";

import { buildManifest, type PinnableTool, type RunningTransport, serializeManifest, startNodeFromEnv as coreStartNode } from "@clearseal/core";

import { type AuditKit, auditKit } from "../../core/test/audit/keys.ts";
import { AUDIENCE, ISSUER, TestIssuer } from "../../core/test/auth/issuer.ts";
import { configSchema } from "../src/index.ts";
import { toolsFor } from "../src/tools.ts";

/** A fetch that still serves once this process is locked down (node/RULES.md NODE-11). */
import { fetch } from "../../core/test/fixtures/fetch-own.ts";
import { scratchBase } from "../../core/test/fixtures/tmp.ts";

export { AUDIENCE, ISSUER, TestIssuer };

/** The audience a delegated approver's token is minted for: never the node's own (APR-9). */
export const APPROVAL_AUDIENCE = "https://approver.example.invalid/approval";

/** A fresh notes root, as a POSIX path (the `fs:` grammar is POSIX-only), with its publish root beside it. */
export function notesRoot(): string {
  const base = `${scratchBase()}/clearseal-teaching-${randomBytes(6).toString("hex")}`;
  mkdirSync(`${base}/notes`, { recursive: true });
  mkdirSync(`${base}/published`, { recursive: true });
  return `${base}/notes`;
}

/** The publish root beside a notes root. */
export const publishRootOf = (root: string): string => `${posix.dirname(root)}/published`;

/** Writes an approved manifest pinning these definitions beside the notes root, and returns its path. */
export function pin(definitions: PinnableTool[], root: string, name = "teaching-test-manifest"): string {
  const file = `${root}/../${name}.json`;
  writeFileSync(file, serializeManifest(buildManifest(definitions)));
  return file;
}

export interface Node {
  t: RunningTransport;
  lines: string[];
  /** The node's own audit store: a real JSON-lines log and file anchor (CSR-WO-2002). */
  kit: AuditKit;
  close(): Promise<void>;
}

/** Every audit kit a started (or refused) node was given, in order: the canary scans all of them. */
export const kits: AuditKit[] = [];

/** Every temporary directory this harness made besides the roots (the issuer's CA, each audit kit's keys
 *  and log): the tour removes them all. */
export const temporaries: string[] = [];

/** The AUTH_* settings for the test issuer, its CA written to a file of its own. */
export function authEnv(issuer: TestIssuer): Record<string, string> {
  const caDir = mkdtempSync(join(tmpdir(), "clearseal-teaching-ca-"));
  temporaries.push(caDir);
  const caFile = join(caDir, "issuer-ca.pem");
  writeFileSync(caFile, issuer.ca);
  return { AUTH_ISSUER: ISSUER, AUTH_JWKS_URL: issuer.jwksUrl, AUTH_AUDIENCE: AUDIENCE, AUTH_JWKS_CA_FILE: caFile };
}

/** Starts a teaching node through the core's startNodeFromEnv, configured by an environment of its own:
 *  the edition's definitions for this root (or the ones given), and the manifest pinned for them. A deployed node starts through
 *  `clearseal-node`, which captures the settings before it imports the edition (CSR-WO-1007b); this
 *  harness holds the definitions already, so it captures and starts in one step. The entry's ordering is
 *  proven by the H-1 clause in p1-exit.test.ts and by core/test/node/cli.test.ts. */
export async function startNode(issuer: TestIssuer, root: string, manifest: string, extra: Record<string, string | undefined> = {}, definitions: PinnableTool[] = definitionsFor(root), validationWorkerUrl?: () => URL): Promise<Node> {
  // Each node its own store: two nodes appending one log would interleave two chains.
  const kit = auditKit();
  temporaries.push(kit.dir);
  const vars: Record<string, string | undefined> = {
    ...process.env,
    TEACHING_RESOURCE_URL: AUDIENCE,
    TEACHING_HOST: "127.0.0.1",
    TEACHING_PORT: "0",
    ...authEnv(issuer),
    RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree",
    CLEARSEAL_EDITION: "@clearseal/teaching",
    CLEARSEAL_MANIFEST: manifest,
    PIN_STRICT: undefined,
    AUDIT_STORE: undefined,
    APPROVAL_BACKEND: "listener",
    APPROVAL_LISTENER_HOST: "127.0.0.1",
    APPROVAL_LISTENER_PORT: "0",
    APPROVAL_AUDIENCE,
    ...kit.env,
    ...extra,
  };
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(vars)) if (v !== undefined) env[k] = v;
  const lines: string[] = [];
  kits.push(kit);
  // APR-40: the test runner's standard error is a pipe; this harness reads the stderr notifier's lines (`notification`)
  // as the person at the node's terminal would, so it says the terminal is there.
  const t = await coreStartNode({ definitions, configSchema }, env, { audit: (e, f) => lines.push(`${e} ${JSON.stringify(f)}`), stderrIsTerminal: () => true, ...(validationWorkerUrl === undefined ? {} : { validationWorkerUrl }) });
  return { t, lines, kit, close: () => t.close() };
}

/** Removes every temporary directory the harness made so far (keys and CAs included), and no root. */
export function removeTemporaries(): void {
  for (const dir of temporaries.splice(0)) rmSync(dir, { recursive: true, force: true });
}

/** Removes a test's roots, and every temporary directory the harness made so far. */
export function cleanup(root: string): void {
  rmSync(dirname(root), { recursive: true, force: true });
  removeTemporaries();
}

export interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
  json: unknown;
}

let id = 1;
/** A modern-era MCP request to the node, as a conforming client sends it. */
export function mcp(t: Pick<RunningTransport, "port">, method: string, params: Record<string, unknown>, opts: { token?: string; headers?: Record<string, string>; name?: string; id?: string | number; meta?: Record<string, unknown> } = {}): Promise<Reply> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: opts.id ?? id++, method, params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {}, ...opts.meta } } });
  const headers: Record<string, string> = {
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    "mcp-protocol-version": "2026-07-28",
    "mcp-method": method,
    ...(opts.name === undefined ? {} : { "mcp-name": opts.name }),
    ...(opts.token === undefined ? {} : { authorization: `Bearer ${opts.token}` }),
    ...opts.headers,
  };
  return new Promise((resolve, reject) => {
    // A fresh connection per request: a pooled keep-alive socket the server has since closed would
    // reset the next request after a long pause in a suite.
    const req = httpRequest({ host: "127.0.0.1", port: t.port, method: "POST", path: "/mcp", headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json: unknown;
        try {
          json = JSON.parse(text) as unknown;
        } catch {
          json = undefined;
        }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json });
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}

/** The definitions a test pins: the four tools for its own roots. */
export function definitionsFor(root: string): PinnableTool[] {
  return toolsFor(root, publishRootOf(root));
}

/** A tool result's text, joined. */
export const textOf = (r: Reply): string => ((r.json as { result?: { content?: { text?: string }[] } } | undefined)?.result?.content ?? []).map((c) => c.text ?? "").join("");

/** Whether a tool result is a tool execution error. */
export const isError = (r: Reply): boolean => (r.json as { result?: { isError?: boolean } } | undefined)?.result?.isError === true;

/** The approval state a tool result carries in `_meta["clearseal/approval"]`, if any (approval/RULES.md). */
export function approvalOf(r: Reply): { status?: string; requestId?: string; kind?: string } | undefined {
  const result = (r.json as { result?: { _meta?: Record<string, unknown> } } | undefined)?.result;
  return result?._meta?.["clearseal/approval"] as { status?: string; requestId?: string; kind?: string } | undefined;
}

/** The `_meta` a re-invocation carries to redeem a grant. */
export const redeeming = (requestId: string): Record<string, unknown> => ({ "clearseal/approval": { requestId } });

// What the stderr notifier wrote: the lines a person reads. Kept from the moment this module loads, and
// still written to stderr.
const approvalLines: string[] = [];
const write = process.stderr.write.bind(process.stderr);
process.stderr.write = ((chunk: string | Uint8Array, ...rest: unknown[]): boolean => {
  const text = String(chunk);
  if (text.startsWith("[approval] ")) approvalLines.push(text);
  return (write as (c: string | Uint8Array, ...r: unknown[]) => boolean)(chunk, ...rest);
});

/** The link and code the stderr notifier delivered for this request (or for the one line that carries
 *  `match`, such as a window proposal's): what a person reads. Waits up to two seconds for the line,
 *  since the notifier runs after the pending answer is built. */
export async function notification(requestId: string, match = `(request ${requestId}`): Promise<{ link: string; code: string; line: string }> {
  for (const deadline = Date.now() + 2_000; Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 10))) {
    const line = approvalLines.find((l) => l.includes(match));
    const m = line === undefined ? null : /open (\S+) and enter the code (\S+) within/.exec(line);
    if (line !== undefined && m !== null) return { link: m[1] ?? "", code: m[2] ?? "", line: line.trimEnd() };
  }
  throw new Error(`no approval notification carrying ${match}`);
}

/** The settings for a ceiling window policy over these tools, for agent-a and agent-b, written beside the
 *  roots and pinned by the SHA-256 of its bytes (WIN-6). */
export function windowPolicy(root: string, tools: readonly string[]): Record<string, string> {
  const path = `${posix.dirname(root)}/window-policy-${tools.join("-")}.json`;
  writeFileSync(path, JSON.stringify({ v: 1, max_seconds: 3600, idle_seconds: 900, principals: ["agent-a", "agent-b"], tools }));
  return { CLEARSEAL_WINDOW_POLICY: path, CLEARSEAL_WINDOW_POLICY_SHA256: createHash("sha256").update(readFileSync(path)).digest("hex") };
}

/** Proposes a window for one principal over one tool on the approval listener, and has a person open it
 *  through the link and code: the proposal's answer, and the person's. */
export async function openWindow(t: RunningTransport, principal: string, tool: string): Promise<{ proposed: { status: number; text: string }; opened: { status: number; text: string } }> {
  const res = await fetch(`${t.approvalUrl ?? ""}/approval/windows`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ principal, tools: [tool], purpose: "A window for a test", seconds: 600 }) });
  const proposed = { status: res.status, text: await res.text() };
  if (proposed.status !== 202) return { proposed, opened: { status: 0, text: "not proposed" } };
  return { proposed, opened: await decideByLink("", "approve", `a window for ${principal} over ${tool}`) };
}

/** A person's decision, through the link and code the notifier delivered (APR-8). */
export async function decideByLink(requestId: string, decision: "approve" | "decline" = "approve", match?: string): Promise<{ status: number; text: string }> {
  const { link, code } = await notification(requestId, match);
  // APR-38: on a request's link the person reads the whole call first (a window's link shows it on GET).
  if (requestId !== "") await fetch(link, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, decision: "show" }) });
  const res = await fetch(link, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, decision }) });
  return { status: res.status, text: await res.text() };
}

/** A delegated approver's decision, with a token for the approval audience (APR-9). */
export async function decideAsDelegate(t: RunningTransport, requestId: string, token: string, decision: "approve" | "decline" = "approve"): Promise<{ status: number; text: string }> {
  const res = await fetch(`${t.approvalUrl ?? ""}/approval/requests/${encodeURIComponent(requestId)}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ decision }) });
  return { status: res.status, text: await res.text() };
}
