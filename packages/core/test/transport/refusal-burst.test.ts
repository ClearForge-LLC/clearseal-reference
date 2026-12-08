// CSR-WO-2018 §1.1 (rate-limit/RULES.md RL-1, RL-11, RL-12; auth/CHECKS.md G4): a flood of refused requests writes
// a bounded, small number of rows, through a real JSON-lines store, and `audit verify` passes over the log.
// The flood: 300 requests without a token, 300 to an unknown path, and 1,000 calls from one principal whose
// budget is 300 (the clock is frozen, so nothing refills: 300 served, 700 refused).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { keyedDigester } from "../../src/audit/digest.ts";
import { signerFromPem } from "../../src/audit/signer.ts";
import { JsonLinesStore, MemoryAnchor } from "../../src/audit/store.ts";
import { verifyAudit } from "../../src/audit/verify.ts";
import { loadPinnedRegistry } from "../../src/pinning/registry.ts";
import { DEFAULT_LIMITS } from "../../src/transport/config.ts";
import { ValidationPool } from "../../src/transport/schema-pool.ts";
import { startTransport } from "../../src/transport/server.ts";
import { auditKit } from "../audit/keys.ts";
import { definitions } from "../fixtures/tools.ts";
import { FIXTURE_MANIFEST, modernBody, modernHeaders, raw, TestBearerVerifier } from "./helpers.ts";
import { ApprovalService } from "../../src/approval/service.ts";
import { MemoryNotifier } from "../../src/approval/notifier.ts";
import { DEFAULT_APPROVAL } from "../../src/approval/settings.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { pinForTest } from "../fixtures/pin.ts";
import { ApproverVerifier, tools } from "../approval/harness.ts";
import { PrincipalVerifier } from "./principals.ts";

interface Row {
  event: string;
  principal: string;
  fields: Record<string, string | number>;
}

void describe("a flood of refused requests writes a bounded number of rows", () => {
  void it("300 without a token, 300 to an unknown path, 1,000 from one principal over its budget", async () => {
    const kit = auditKit();
    const anchor = new MemoryAnchor();
    const store = new JsonLinesStore({ log: kit.log, anchor, digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: 100, checkpointMs: 3_600_000 });
    const pool = new ValidationPool({ workers: 1, timeoutMs: DEFAULT_LIMITS.validationTimeoutMs, onEvent: (event, fields) => store.append(event, fields) });
    const registry = loadPinnedRegistry(FIXTURE_MANIFEST, definitions, { compile: pool.compile, limits: DEFAULT_LIMITS, strict: true });
    const t = await startTransport({ registry, serverInfo: { name: "@clearseal/core", version: "0.0.0" }, verifier: new TestBearerVerifier(), validationPool: pool, monotonic: () => 0, audit: (event, fields) => store.append(event, fields), argumentDigest: store.digester.args });
    const body = JSON.stringify(modernBody("tools/list"));
    const noToken = { ...modernHeaders("tools/list") };
    delete noToken["authorization"];
    const statuses = new Map<number, number>();
    const count = (status: number): void => {
      statuses.set(status, (statuses.get(status) ?? 0) + 1);
    };
    for (let i = 0; i < 300; i += 25) {
      const batch = await Promise.all(Array.from({ length: 25 }, () => raw(t, { headers: noToken, body })));
      batch.forEach((r) => count(r.status));
    }
    for (let i = 0; i < 300; i += 25) {
      const batch = await Promise.all(Array.from({ length: 25 }, () => raw(t, { path: "/nope", headers: noToken, body })));
      batch.forEach((r) => count(r.status));
    }
    for (let i = 0; i < 1000; i++) count((await raw(t, { headers: modernHeaders("tools/list"), body })).status);
    await t.close();
    await store.close();
    const text = readFileSync(kit.log, "utf8");
    const rows = text.trimEnd().split("\n").map((l) => JSON.parse(l) as Row);
    const byEvent = new Map<string, number>();
    for (const r of rows) byEvent.set(`${r.event} by ${r.principal}`, (byEvent.get(`${r.event} by ${r.principal}`) ?? 0) + 1);
    console.log(`FLOOD statuses ${JSON.stringify([...statuses].sort())}; rows ${String(rows.length)}, ${String(Buffer.byteLength(text))} bytes, checkpoints ${String(anchor.text().trimEnd().split("\n").filter((l) => l !== "").length)}: ${JSON.stringify([...byEvent])}`);
    assert.deepEqual([...statuses].sort(), [[200, 300], [401, 300], [404, 300], [429, 700]]);
    // The bound, stated: three rows. The principal's first refusal is its own row; its other 699 are one row for it;
    // the 600 refusals nothing verified stands behind are one row, tallied by reason.
    assert.deepEqual(
      rows.map((r) => `${r.event} by ${r.principal} ${JSON.stringify(r.fields)}`),
      [
        `rate-limited by test-principal {"retryAfterS":1}`,
        `unauthenticated-burst by unauthenticated {"count":600,"reasons":"not-found:300,refused:300","windowS":60}`,
        `rate-limited-burst by test-principal {"count":699,"reasons":"budget:699","windowS":60}`,
      ],
    );
    const report = verifyAudit(readFileSync(kit.log), anchor.text(), kit.allowlist);
    assert.deepEqual(report.findings, [], "audit verify finds nothing");
    assert.equal(report.exitCode, 0, "audit verify exits 0");
  });

  void it("RL-11: a principal's counted refusals are written before the rows its next admitted call causes, approval rows included", async () => {
    let now = 1_000;
    const rows: string[] = [];
    const audit = (event: string, fields: Record<string, string | number | readonly string[]>): void => {
      if (fields["principal"] === "alice") rows.push(event === "rate-limited-burst" ? `${event} ${String(fields["count"])}` : event);
    };
    const service = new ApprovalService({ settings: { ...DEFAULT_APPROVAL, backend: "listener", port: 0 }, notifier: new MemoryNotifier(), clock: () => now, audit, listens: true, delegatedVerifier: new ApproverVerifier() });
    const t = await startTransport({ registry: pinForTest(tools([]), compileSchema, DEFAULT_LIMITS, true, { approvalBackend: "configured" }), serverInfo: { name: "@clearseal/core", version: "0.0.0" }, verifier: new PrincipalVerifier(), monotonic: () => now, approval: service, audit, rateLimit: { burst: 1, refillPerMinute: 60, maxPrincipals: 10 } });
    const call = (tool: string): Promise<{ status: number }> => raw(t, { headers: { ...modernHeaders("tools/call", tool), authorization: "Bearer as:alice" }, body: JSON.stringify(modernBody("tools/call", { name: tool, arguments: { target: "x" } })) });
    try {
      assert.equal((await call("read")).status, 200);
      for (let i = 0; i < 4; i++) assert.equal((await call("read")).status, 429);
      now += 1_000; // one token back; the window is still open
      await call("deploy");
      assert.deepEqual(rows.slice(0, 4), ["tool-call", "rate-limited", "rate-limited-burst 3", "approval-requested"], "the counted refusals precede the approval row the next call causes");
    } finally {
      await t.close();
    }
  });
});
