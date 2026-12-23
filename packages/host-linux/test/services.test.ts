// CSR-WO-3000 §2: the three service tools through the core's pin gate, registry, cage and transport, with the core's
// systemd binding running stub programs (FEEDBACK §0.6: no test here reaches a real unit). A unit off the list is
// refused before anything runs; a restart runs only for a unit on the restart list and only after the binding has
// shown it is that unit; the journal's bounds hold; each call is an audit row. Where systemd does not run, each test
// asserts the binding's refusal instead (SYS-2), as the core's own service tests do.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, describe, it } from "node:test";

import { ApprovalService } from "../../core/src/approval/service.ts";
import { MemoryNotifier } from "../../core/src/approval/notifier.ts";
import { DEFAULT_APPROVAL } from "../../core/src/approval/settings.ts";
import { recordingCageFactory, withService } from "../../core/src/containment/cage.ts";
import { type SystemdBinding, systemdService, vectorFor } from "../../core/src/containment/systemd.ts";
import type { PinnableTool } from "../../core/src/pinning/manifest.ts";
import { DEFAULT_LIMITS } from "../../core/src/transport/config.ts";
import { compileSchema } from "../../core/src/transport/schema.ts";
import { APPROVAL_META } from "../../core/src/transport/dispatch.ts";
import { startTransport } from "../../core/src/transport/server.ts";
import { pinForTest } from "../../core/test/fixtures/pin.ts";
import { modern, TestBearerVerifier } from "../../core/test/transport/helpers.ts";
import { definitions } from "../src/index.ts";
import { cageFor, NOW, refusedHere, removeMade, SERVES, stubSystemd, toolNamed } from "./helpers.ts";

after(removeMade);

const READ = "web.service,big.service,alias.service";
const RESTART = "web.service,alias.service";
const SINCE = (seconds: number): number => Math.floor(NOW / 1000) - seconds;

/** A node's registry and transport over the edition's tools, with the stub binding behind every cage, and an approval
 *  service with its listener on loopback, since service.restart is elevated (CAP-7). */
async function serving(binding: SystemdBinding, tools: readonly PinnableTool[] = definitions({ HOSTLINUX_UNITS: READ, HOSTLINUX_RESTART_UNITS: RESTART })) {
  const audits: Record<string, unknown>[] = [];
  const audit = (e: string, f: Record<string, unknown>): void => {
    if (e === "service-call") audits.push(f);
  };
  const notifier = new MemoryNotifier();
  const approval = new ApprovalService({ settings: { ...DEFAULT_APPROVAL, backend: "listener", host: "127.0.0.1", port: 0 }, notifier, clock: () => Date.now(), audit, listens: true });
  const registry = pinForTest(tools, compileSchema, DEFAULT_LIMITS, true, { approvalBackend: "configured", cageFor: (d, p) => recordingCageFactory(d, p, withService(systemdService(binding, p, d.services))) });
  const t = await startTransport({ registry, serverInfo: { name: "host-linux-test", version: "0" }, verifier: new TestBearerVerifier(), requestStateKey: randomBytes(32), approval, audit });
  const callTool = async (name: string, args: Record<string, unknown>, requestId?: string): Promise<{ isError: boolean; text: string; status: number; approval?: { status?: string; requestId?: string } }> => {
    const r = await modern(t, "tools/call", { name, arguments: args }, requestId === undefined ? {} : { meta: { [APPROVAL_META]: { requestId } } });
    const body = JSON.parse(r.text) as { result?: { isError?: boolean; content?: { text: string }[]; _meta?: Record<string, unknown> }; error?: { message: string } };
    if (body.error !== undefined) return { isError: true, text: body.error.message, status: r.status };
    const pending = body.result?._meta?.[APPROVAL_META] as { status?: string; requestId?: string } | undefined;
    return { isError: body.result?.isError === true, text: (body.result?.content ?? []).map((c) => c.text).join(""), status: r.status, ...(pending === undefined ? {} : { approval: pending }) };
  };
  /** Approves the n-th request through its confirm link, as the person the notifier reached: shown first (APR-38). */
  const approve = async (index: number): Promise<void> => {
    const n = notifier.sent[index];
    assert.ok(n !== undefined && t.approvalUrl !== undefined, "the approver was notified");
    const token = n.link.split("/").pop() ?? "";
    for (const decision of ["show", "approve"]) {
      const res = await fetch(`${t.approvalUrl}/approval/link/${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: n.code, decision }) });
      assert.equal(res.status, 200, await res.text());
    }
  };
  return { callTool, approve, audits, close: () => t.close() };
}

void describe("CSR-WO-3000 §2: the service tools, through the pin gate and the core's binding", () => {
  void it("service.status shows a unit on the read list, by the binding's own fixed vector", async () => {
    if (!SERVES) return refusedHere();
    const s = stubSystemd();
    const node = await serving(s.binding);
    try {
      const r = await node.callTool("service.status", { unit: "web.service" });
      assert.equal(r.isError, false, r.text);
      assert.deepEqual(JSON.parse(r.text), { unit: "web.service", status: { id: "web.service", loadState: "loaded", activeState: "active", subState: "running", mainPid: 4242 } });
    } finally {
      await node.close();
    }
    assert.deepEqual(s.argv(), [[...vectorFor("show", "web.service")]]);
    assert.deepEqual(node.audits.map((a) => [a["tool"], a["op"], a["unit"], a["outcome"]]), [["service.status", "show", "web.service", "ok"]]);
  });

  void it("service.journal asks the binding for its defaults, or the caller's bounds, and answers the lines", async () => {
    if (!SERVES) return refusedHere();
    const s = stubSystemd();
    const node = await serving(s.binding);
    try {
      const r = await node.callTool("service.journal", { unit: "web.service" });
      assert.deepEqual(JSON.parse(r.text), { unit: "web.service", lines: ["2026-12-23T10:00:00+00:00 host web[1]: one", "2026-12-23T10:00:01+00:00 host web[1]: two"] });
      assert.equal((await node.callTool("service.journal", { unit: "web.service", lines: 1000, since_seconds: 604800 })).isError, false);
    } finally {
      await node.close();
    }
    assert.deepEqual(s.argv(), [[...vectorFor("journal", "web.service", { lines: 100, since: SINCE(3600) })], [...vectorFor("journal", "web.service", { lines: 1000, since: SINCE(604800) })]]);
  });

  void it("service.journal refuses an answer that would not fit in a result, naming the fix, rather than cut it short", async () => {
    if (!SERVES) return refusedHere();
    const s = stubSystemd();
    const node = await serving(s.binding);
    try {
      const big = await node.callTool("service.journal", { unit: "big.service", lines: 1000 });
      assert.ok(big.isError && /larger than a result may be \(\d+ bytes once escaped\): ask for fewer lines or a shorter span\.$/.test(big.text), big.text);
      const fewer = await node.callTool("service.journal", { unit: "big.service", lines: 500 });
      assert.equal(fewer.isError, false, fewer.text.slice(0, 200));
      assert.equal((JSON.parse(fewer.text) as { lines: string[] }).lines.length, 500);
    } finally {
      await node.close();
    }
  });

  void it("out-of-range journal bounds are refused at the schema, and nothing runs", async () => {
    if (!SERVES) return refusedHere();
    const s = stubSystemd();
    const node = await serving(s.binding);
    try {
      for (const args of [{ lines: 0 }, { lines: 1001 }, { since_seconds: 0 }, { since_seconds: 604801 }, { lines: "10" }]) {
        const r = await node.callTool("service.journal", { unit: "web.service", ...args });
        assert.ok(r.isError, JSON.stringify(args));
      }
    } finally {
      await node.close();
    }
    assert.deepEqual(s.argv(), []);
  });

  void it("a unit off the list, a case or suffix variant, another instance of a listed template, or an option is refused before anything runs", async () => {
    if (!SERVES) return refusedHere();
    const s = stubSystemd();
    const node = await serving(s.binding, definitions({ HOSTLINUX_UNITS: READ, HOSTLINUX_RESTART_UNITS: "web.service,app@i_1.service" }));
    try {
      for (const unit of ["db.service", "big.service", "Web.service", "web.service.d", "web", "app@i_2.service", "app@.service", "app.service", "--now", "web.service --now", "../web.service"]) {
        for (const tool of ["service.restart", "service.status"]) {
          if (tool === "service.status" && unit === "big.service") continue;
          const r = await node.callTool(tool, { unit });
          assert.ok(r.isError, `${tool} ${unit}: ${r.text}`);
        }
      }
    } finally {
      await node.close();
    }
    assert.deepEqual(s.argv(), [], "nothing spawned");
  });

  void it("past the schema, the handler refuses an off-list unit; past the handler, the cage refuses it (SYS-1); nothing runs", async () => {
    if (!SERVES) return refusedHere();
    const s = stubSystemd();
    const restart = toolNamed(definitions({ HOSTLINUX_RESTART_UNITS: "web.service" }), "service.restart");
    await assert.rejects(restart.handler({ unit: "db.service" }, { cage: cageFor(restart, s.binding) } as never), /not a unit this tool may name/);
    await assert.rejects(cageFor(restart, s.binding).service("db.service"), /db\.service/);
    assert.deepEqual(s.argv(), []);
  });

  void it("service.restart waits for a person's approval, nothing run; approved, it shows the unit, restarts it and shows it again, once; the read tools cannot restart (SYS-10)", async () => {
    if (!SERVES) return refusedHere();
    const s = stubSystemd();
    const node = await serving(s.binding);
    try {
      const pending = await node.callTool("service.restart", { unit: "web.service" });
      assert.equal(pending.approval?.status, "pending", pending.text);
      assert.deepEqual(s.argv(), [], "nothing ran before the approval");
      await node.approve(0);
      const r = await node.callTool("service.restart", { unit: "web.service" }, pending.approval.requestId);
      assert.equal(r.isError, false, r.text);
      assert.deepEqual(JSON.parse(r.text), { unit: "web.service", restarted: true, status: { id: "web.service", loadState: "loaded", activeState: "active", subState: "running", mainPid: 4242 } });
      assert.equal((await node.callTool("service.restart", { unit: "web.service" }, pending.approval.requestId)).approval?.status, "used", "one approval, one restart");
    } finally {
      await node.close();
    }
    assert.deepEqual(s.argv(), [[...vectorFor("show", "web.service")], [...vectorFor("restart", "web.service")], [...vectorFor("show", "web.service")]]);
    const status = toolNamed(definitions({ HOSTLINUX_UNITS: "web.service" }), "service.status");
    const handle = (await cageFor(status, s.binding).service("web.service")) as { restart(): Promise<void> };
    await assert.rejects(handle.restart(), /refused/);
    assert.equal(s.argv().length, 3, "the read tool's restart never ran");
  });

  void it("a unit on the restart list that systemd names otherwise (an alias) is refused even when approved, and never restarted (SYS-8)", async () => {
    if (!SERVES) return refusedHere();
    const s = stubSystemd();
    const node = await serving(s.binding);
    try {
      const pending = await node.callTool("service.restart", { unit: "alias.service" });
      await node.approve(0);
      const r = await node.callTool("service.restart", { unit: "alias.service" }, pending.approval?.requestId);
      assert.ok(r.isError, r.text);
    } finally {
      await node.close();
    }
    assert.deepEqual(s.argv(), [[...vectorFor("show", "alias.service")]], "shown, refused, never restarted");
    assert.deepEqual(node.audits.map((a) => [a["tool"], a["op"], a["unit"], a["outcome"], a["reason"]]), [["service.restart", "restart", "alias.service", "refused", "unit-differs"]]);
  });
});
