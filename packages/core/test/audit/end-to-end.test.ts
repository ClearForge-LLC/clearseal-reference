// CSR-WO-2017 §1.1 item 3 (audit/RULES.md AU-26): end to end through the real store, not the seam. Each test writes
// through a JSON-lines store (shapeRow, then the log on disk), reads the rows back, and runs `audit verify` over the
// log and its anchor. A row is right only if it carries its own event name, its principal, and every field bare
// under its own name: no `unlisted` field, and no keyed digest on a field whose kind is not a digest.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import process from "node:process";

import { keyedDigester, DIGEST_FORM } from "../../src/audit/digest.ts";
import { EVENTS } from "../../src/audit/policy.ts";
import { signerFromPem } from "../../src/audit/signer.ts";
import { JsonLinesStore, MemoryAnchor } from "../../src/audit/store.ts";
import { verifyAudit } from "../../src/audit/verify.ts";
import { PURPOSE_LABEL, WindowBook } from "../../src/ceiling/windows.ts";
import { captureSettings } from "../../src/node/settings.ts";
import { PreparedNode, startNode } from "../../src/node/start.ts";
import { buildManifest, type PinnableTool, serializeManifest } from "../../src/pinning/manifest.ts";
import { signMessage } from "../../src/provenance/signer.ts";
import { ProvenanceVerifier } from "../../src/provenance/verify.ts";
import type { Alert } from "../../src/provenance/envelope.ts";
import { AUDIENCE, ISSUER, TestIssuer } from "../auth/issuer.ts";
import { pinnedHash } from "../fixtures/pin.ts";
import { tag } from "../fixtures/tools.ts";
import { CHANNEL, entry, fixtureSigner, KID, NOW, SENDER } from "../provenance/fixture.ts";
import { modern } from "../transport/helpers.ts";
import { windowRig } from "../ceiling/harness.ts";
import { auditKit, type AuditKit } from "./keys.ts";

/** A fetch that still serves once this process is locked down (node/RULES.md NODE-11). */
import { fetch } from "../fixtures/fetch-own.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-audit-e2e-"));
const pastes: string[] = [];
let issuer: TestIssuer;
let base: Record<string, string>;

const make = (name: string, capability: ReturnType<typeof tag>): PinnableTool => ({ name, description: `The ${name} fixture.`, inputSchema: { type: "object", properties: { target: { type: "string" } } }, capability, handler: () => Promise.resolve({ content: [{ type: "text", text: `${name} ran` }] }) });
const configSchema = {
  type: "object",
  "x-clearseal-env-prefix": "E2E_",
  properties: { E2E_RESOURCE_URL: { type: "string", "x-clearseal-setting": "resource-url" }, E2E_PORT: { type: "string", "x-clearseal-setting": "port", default: "0" } },
  required: ["E2E_RESOURCE_URL"],
  additionalProperties: false,
};

before(async () => {
  issuer = await TestIssuer.start();
  const ca = join(DIR, "ca.pem");
  writeFileSync(ca, issuer.ca);
  base = { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree", CLEARSEAL_EDITION: "@clearseal-e2e/edition", E2E_RESOURCE_URL: AUDIENCE, AUTH_ISSUER: ISSUER, AUTH_JWKS_URL: issuer.jwksUrl, AUTH_AUDIENCE: AUDIENCE, AUTH_JWKS_CA_FILE: ca, APPROVAL_BACKEND: "listener", APPROVAL_LISTENER_PORT: "0" };
});
after(async () => {
  await issuer.close();
  rmSync(DIR, { recursive: true, force: true });
  console.log(pastes.join("\n"));
});

interface Row {
  seq: number;
  event: string;
  principal: string;
  fields: Record<string, string | number>;
}

const rowsOf = (kit: AuditKit): Row[] => readFileSync(kit.log, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l) as Row);

/** The row is its own event's, by its principal, with exactly these fields, each bare (AU-6, AU-26). `match` holds
 *  the fields whose value the test knows; the rest need only be present and bare. */
function byName(row: Row | undefined, event: string, principal: string, fields: readonly string[], match: Record<string, string | number | RegExp> = {}): void {
  assert.ok(row !== undefined, `a ${event} row`);
  assert.equal(row.event, event, "written by its own name, never unlisted");
  assert.equal(row.principal, principal, `${event}: its principal`);
  assert.ok(!("unlisted" in row.fields), `${event}: no unlisted field (${JSON.stringify(row.fields)})`);
  assert.deepEqual(Object.keys(row.fields).sort(), [...fields].sort(), `${event}: its fields`);
  const rule = EVENTS[event];
  for (const [k, v] of Object.entries(row.fields)) {
    const kind = rule?.fields[k];
    if (kind !== "argdigest" && kind !== "digest") assert.ok(typeof v !== "string" || !DIGEST_FORM.test(v), `${event}.${k} is bare, not a keyed digest`);
  }
  for (const [k, want] of Object.entries(match)) {
    if (want instanceof RegExp) assert.match(String(row.fields[k]), want, `${event}.${k}`);
    else assert.equal(row.fields[k], want, `${event}.${k}`);
  }
}

/** `audit verify` over the log and the anchor the store wrote: clean. */
function verified(kit: AuditKit, anchorText: string | Buffer): void {
  const report = verifyAudit(readFileSync(kit.log), anchorText, kit.allowlist);
  assert.deepEqual(report.findings, [], "audit verify finds nothing");
  assert.equal(report.exitCode, 0, "audit verify exits 0");
}

void describe("CSR-WO-2017 §1.1: windows, delegation and provenance, end to end through the store (AU-26)", () => {
  void it("a window proposed, opened, used and closed: every row by name, and a refused proposal's burst row", async () => {
    const kit = auditKit();
    const deploy = make("deploy", tag("deploy", { capability_class: "state_change", elevated: true }));
    const manifest = join(DIR, "window-manifest.json");
    writeFileSync(manifest, serializeManifest(buildManifest([deploy])));
    const policyBytes = JSON.stringify({ v: 1, max_seconds: 3600, idle_seconds: 900, principals: ["user-42"], tools: ["deploy"] });
    const policy = join(DIR, "window-policy.json");
    writeFileSync(policy, policyBytes);
    const policySha = createHash("sha256").update(policyBytes).digest("hex");
    const purpose = "Planned maintenance";
    const lines: string[] = [];
    const write = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: string | Uint8Array, ...rest: unknown[]): boolean => {
      lines.push(String(chunk));
      return (write as (c: string | Uint8Array, ...r: unknown[]) => boolean)(chunk, ...rest);
    });
    const env = { ...base, ...kit.env, CLEARSEAL_MANIFEST: manifest, CLEARSEAL_WINDOW_POLICY: policy, CLEARSEAL_WINDOW_POLICY_SHA256: policySha };
    const prepared = PreparedNode.prepare(captureSettings(env), { stderrIsTerminal: () => true });
    let t;
    try {
      t = await startNode({ definitions: [deploy], configSchema }, prepared);
      // A proposal with no purpose: refused, counted into APR-22's burst row, written when the listener closes.
      const junk = await fetch(`${t.approvalUrl ?? ""}/approval/windows`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ principal: "user-42", tools: ["deploy"], purpose: "", seconds: 600 }) });
      assert.equal(junk.status, 400);
      const proposed = await fetch(`${t.approvalUrl ?? ""}/approval/windows`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ principal: "user-42", tools: ["deploy"], purpose, seconds: 600 }) });
      assert.equal(proposed.status, 202);
      await new Promise((resolve) => setImmediate(resolve));
      const m = /open (\S+) and enter the code (\S+) within/.exec(lines.find((l) => l.includes("a window for user-42 over deploy")) ?? "");
      assert.ok(m !== null, "the notification");
      const decide = (decision: string): Promise<Response> => fetch(m[1] ?? "", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: m[2], decision }) });
      assert.equal((await decide("approve")).status, 200);
      const token = issuer.mint(TestIssuer.claims(Math.floor(Date.now() / 1000)));
      const reply = await modern(t, "tools/call", { name: "deploy", arguments: { target: "prod" } }, { headers: { authorization: `Bearer ${token}` } });
      assert.equal((reply.json as { result?: { isError?: boolean } }).result?.isError, undefined, "deploy ran under the window");
      assert.equal((await decide("close")).status, 200);
    } finally {
      process.stderr.write = write;
      if (t === undefined) await prepared.close();
      else await t.close();
    }
    const rows = rowsOf(kit);
    const named = (event: string): Row | undefined => rows.find((r) => r.event === event);
    assert.deepEqual(rows.filter((r) => r.event === "unlisted" || r.principal === "unattributed"), [], "no row is unlisted or unattributed");
    // WIN-20 (CSR-WO-2018 §1.3): the purpose under the store's own digest key, never a bare hash.
    const purposeDigest = keyedDigester(kit.digestKid, kit.digestKey).value(PURPOSE_LABEL, purpose);
    const peer = /^127\.0\.0\.1:\d+$/;
    const window = /^w[0-9a-f]{24}$/;
    const approver = captureSettings(env).approval.humanApprover;
    const windowBase = { window, tools: "deploy", purpose: purposeDigest, policy: policySha };
    byName(named("window-policy-loaded"), "window-policy-loaded", "node", ["path", "sha256"], { path: policy, sha256: policySha });
    byName(named("approval-approver-default"), "approval-approver-default", "node", ["approver"], { approver });
    // WIN-20 (CSR-WO-2017a): what the unauthenticated proposer caused is by unauthenticated, for user-42.
    byName(named("window-requested"), "window-requested", "unauthenticated", ["for", "window", "tools", "purpose", "policy", "seconds", "proposer"], { ...windowBase, for: "user-42", seconds: 600, proposer: peer });
    byName(named("window-notified"), "window-notified", "unauthenticated", ["for", "window", "policy"], { for: "user-42", window, policy: policySha });
    byName(named("window-opened"), "window-opened", "user-42", ["window", "tools", "purpose", "policy", "opener", "proposer", "seconds", "idleSeconds"], { ...windowBase, opener: approver, proposer: peer, seconds: 600, idleSeconds: 900 });
    byName(named("approval-window-ran"), "approval-window-ran", "user-42", ["tool", "args", "window", "opener", "purpose", "policy"], { tool: "deploy", window, opener: approver, purpose: purposeDigest, policy: policySha });
    byName(named("tool-call"), "tool-call", "user-42", ["tool", "outcome", "args"], { tool: "deploy", outcome: "ok" });
    byName(named("approval-unauthenticated-burst"), "approval-unauthenticated-burst", "unauthenticated", ["count", "windowS", "reasons"], { count: 1, reasons: "purpose-required:1" });
    byName(named("window-closed"), "window-closed", "user-42", ["window", "tools", "purpose", "policy", "reason", "opener"], { ...windowBase, reason: "operator", opener: approver });
    // One window, the same id on every row of its life.
    const ids = new Set(rows.filter((r) => typeof r.fields["window"] === "string").map((r) => r.fields["window"]));
    assert.equal(ids.size, 1, "one window id across its rows");
    // The ran row precedes the call's own row: the window is recorded before the handler runs (WIN-20).
    assert.ok((named("approval-window-ran")?.seq ?? Infinity) < (named("tool-call")?.seq ?? -1));
    verified(kit, readFileSync(kit.anchor));
    pastes.push(`WINDOW end to end: ${rows.map((r) => `${String(r.seq)} ${r.event} by ${r.principal} {${Object.keys(r.fields).join(",")}}`).join(" | ")}; audit verify exit 0`);
  });

  void it("WIN-20: rows an unauthenticated proposer causes are by unauthenticated, for the window's principal; after a person decides, by the principal", async () => {
    const kit = auditKit();
    const anchor = new MemoryAnchor();
    const store = new JsonLinesStore({ log: kit.log, anchor, digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: 1000, checkpointMs: 3_600_000 });
    let now = 1_000;
    let n = 0;
    const book = new WindowBook({ policy: { v: 1, maxSeconds: 3600, idleSeconds: 900, principals: ["user-42"], tools: ["deploy"] }, policySha256: "b".repeat(64), windowable: new Set(["deploy"]), requestTtlMs: 600_000, proposalTtlMs: 120_000, humanApprover: "operator", clock: () => now, onEvent: (event, fields) => store.append(event, fields), secrets: { id: () => `w${String(++n)}`, linkToken: () => `link-${String(n)}`, code: () => `CODE000${String(n)}` } });
    const propose = (): { secret: { linkToken: string; code: string } } => {
      const r = book.propose(Buffer.from(JSON.stringify({ principal: "user-42", tools: ["deploy"], purpose: "Planned maintenance", seconds: 600 })), "127.0.0.1:5000");
      assert.equal(r.kind, "proposed");
      return r;
    };
    const first = propose();
    book.decideByLink(first.secret.linkToken, "WRONG000", "approve");
    now += 120_000;
    book.decideByLink(first.secret.linkToken, first.secret.code, "approve");
    const second = propose();
    assert.equal(book.decideByLink(second.secret.linkToken, second.secret.code, "approve").kind, "decided");
    assert.equal(book.decideByLink(second.secret.linkToken, second.secret.code, "close").kind, "decided");
    await store.close();
    const rows = rowsOf(kit);
    const by = rows.map((r) => `${r.event}${r.event === "window-decision-refused" ? `:${String(r.fields["kind"])}` : ""} by ${r.principal}${r.fields["for"] === undefined ? "" : ` for ${String(r.fields["for"])}`}`);
    assert.deepEqual(by, [
      "window-requested by unauthenticated for user-42",
      "window-decision-refused:wrong-code by unauthenticated for user-42",
      "window-expired by unauthenticated for user-42",
      "window-decision-refused:link-expired by unauthenticated for user-42",
      "window-requested by unauthenticated for user-42",
      "window-opened by user-42",
      "window-closed by user-42",
    ]);
    for (const r of rows) assert.ok(!("unlisted" in r.fields), `${r.event}: no unlisted field`);
    verified(kit, anchor.text());
    pastes.push(`WIN-20 proposer rows: ${by.join(" | ")}; audit verify exit 0`);
  });

  void it("WIN-20: a delegated approver's attempt on a pending proposal is a row by that approver, for the window's principal", async () => {
    const kit = auditKit();
    const anchor = new MemoryAnchor();
    const store = new JsonLinesStore({ log: kit.log, anchor, digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: 1000, checkpointMs: 3_600_000 });
    const r = await windowRig({ onRow: (event, fields) => store.append(event, fields) });
    try {
      const p = await r.propose({ principal: "agent-a", tools: ["deploy"], purpose: "Planned maintenance", seconds: 60 });
      const id = String((p.json as { proposed: { window: string } }).proposed.window);
      assert.equal((await r.listener("POST", `/approval/requests/${id}`, { bearer: "approver:bob", body: { decision: "approve" } })).status, 403);
    } finally {
      await r.close();
    }
    await store.close();
    const rows = rowsOf(kit);
    // Before a person decides, agent-a did nothing: the row is bob's, and agent-a is only the subject.
    byName(rows.find((row) => row.event === "window-refused"), "window-refused", "bob", ["kind", "window", "policy", "for"], { kind: "human-required", for: "agent-a" });
    assert.deepEqual(rows.filter((row) => row.principal === "agent-a").map((row) => row.event), [], "no row names agent-a as having done anything");
    verified(kit, anchor.text());
    pastes.push(`WIN-20 delegated attempt: ${rows.map((row) => `${row.event} by ${row.principal}${row.fields["for"] === undefined ? "" : ` for ${String(row.fields["for"])}`}`).join(" | ")}; audit verify exit 0`);
  });

  void it("a delegated listing at start is a row by name", async () => {
    const kit = auditKit();
    const contained = make("contained", tag("contained", { capability_class: "state_change", untrusted_input_facing: true, elevated: true, containment_domain: ["host:queue.example.invalid:443"] }));
    const manifest = join(DIR, "delegation-manifest.json");
    writeFileSync(manifest, serializeManifest(buildManifest([contained])));
    const hash = pinnedHash([contained], "contained");
    const prepared = PreparedNode.prepare(captureSettings({ ...base, ...kit.env, CLEARSEAL_MANIFEST: manifest, APPROVAL_DELEGATE_CONTAINED: `contained@${hash}` }), { stderrIsTerminal: () => true });
    const t = await startNode({ definitions: [contained], configSchema }, prepared);
    await t.close();
    const rows = rowsOf(kit);
    assert.deepEqual(rows.filter((r) => r.event === "unlisted" || r.principal === "unattributed"), [], "no row is unlisted or unattributed");
    byName(rows.find((r) => r.event === "approval-delegation-contained"), "approval-delegation-contained", "node", ["tool", "hash", "domain"], { tool: "contained", hash, domain: "host:queue.example.invalid:443" });
    verified(kit, readFileSync(kit.anchor));
    pastes.push(`DELEGATION end to end: approval-delegation-contained by node {tool, hash, domain}; audit verify exit 0`);
  });

  void it("every event in the table, each field of its kind, is written by name and bare through the store", async () => {
    const kit = auditKit();
    const anchor = new MemoryAnchor();
    const store = new JsonLinesStore({ log: kit.log, anchor, digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: 1000, checkpointMs: 3_600_000 });
    const sample: Record<string, string | number> = { code: "a-code", errname: "TypeError", int: 7, tool: "deploy", tools: "deploy,notes.read", method: "tools/call", hex64: "a".repeat(64), config: "/srv/clearseal/x.json", argdigest: store.digester.args({ a: 1 }), digest: "anything", principal: "user-42", varname: "name", peer: "[::1]:40000", tally: "malformed:2,too-many:1" };
    const events = Object.entries(EVENTS);
    for (const [event, rule] of events) store.append(event, { ...(rule.principal === "node" ? {} : { principal: "user-42" }), ...Object.fromEntries(Object.entries(rule.fields).map(([k, kind]) => [k, sample[kind] ?? ""])) });
    await store.close();
    const rows = rowsOf(kit);
    assert.equal(rows.length, events.length);
    for (const [i, [event, rule]] of events.entries()) {
      const row = rows[i];
      const digested = Object.entries(rule.fields).filter(([, kind]) => kind === "digest").map(([k]) => k);
      byName(row, event, rule.principal === "node" ? "node" : "user-42", Object.keys(rule.fields));
      for (const [k, kind] of Object.entries(rule.fields)) if (kind !== "digest") assert.equal(row?.fields[k], sample[kind], `${event}.${k} written as given`);
      for (const k of digested) assert.match(String(row?.fields[k]), DIGEST_FORM, `${event}.${k} is always a digest`);
    }
    verified(kit, anchor.text());
    pastes.push(`TABLE end to end: ${String(events.length)} events, every field of its kind bare by name (digest-kind fields digested); audit verify exit 0`);
  });

  void it("a provenance accept and a refuse are rows by name", async () => {
    const kit = auditKit();
    const anchor = new MemoryAnchor();
    const store = new JsonLinesStore({ log: kit.log, anchor, digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: 1000, checkpointMs: 3_600_000 });
    const verifier = new ProvenanceVerifier<Alert>({ allowlist: [entry()], audit: (event, fields) => store.append(event, fields) });
    const wire = await signMessage<Alert>({ sender_id: SENDER, issued_at: NOW, nonce: "AAAABBBBCCCCDDDD", payload: { severity: "info", text: "all clear" } }, fixtureSigner);
    assert.equal(verifier.verify(wire, CHANNEL, NOW).accepted, true);
    // The same message again: a replay, refused at the signature gate once its sender and kid are known.
    assert.equal(verifier.verify(wire, CHANNEL, NOW).accepted, false);
    await store.close();
    const rows = rowsOf(kit);
    assert.deepEqual(rows.filter((r) => r.event === "unlisted" || r.principal === "unattributed"), [], "no row is unlisted or unattributed");
    byName(rows.find((r) => r.event === "provenance-accepted"), "provenance-accepted", "node", ["sender", "kid", "effect"], { sender: SENDER, kid: KID, effect: "info" });
    byName(rows.find((r) => r.event === "provenance-refused"), "provenance-refused", "node", ["gate", "check", "sender", "kid"], { gate: "signature", check: "replay", sender: SENDER, kid: KID });
    verified(kit, anchor.text());
    pastes.push(`PROVENANCE end to end: provenance-accepted by node {sender, kid, effect}; provenance-refused by node {gate, check, sender, kid}; audit verify exit 0`);
  });
});
