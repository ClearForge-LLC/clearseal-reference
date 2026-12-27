// CSR-WO-3000 §2: the three service tools through the core's pin gate, registry, cage and transport, with the core's
// systemd binding running stub programs (FEEDBACK §0.6: no test here reaches a real unit). A unit off the list is
// refused before anything runs; a restart runs only for a unit on the restart list and only after the binding has
// shown it is that unit; the journal's bounds hold; each call is an audit row. Where systemd does not run, each test
// asserts the binding's refusal instead (SYS-2), as the core's own service tests do.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, describe, it } from "node:test";

import { humanOnly } from "../../core/src/approval/policy.ts";
import { ApprovalService } from "../../core/src/approval/service.ts";
import { MemoryNotifier } from "../../core/src/approval/notifier.ts";
import { DEFAULT_APPROVAL } from "../../core/src/approval/settings.ts";
import { windowEligible } from "../../core/src/ceiling/eligible.ts";
import { parseWindowPolicy, windowableTools } from "../../core/src/ceiling/policy.ts";
import { type CageFactory, type CagePolicy, recordingCageFactory, withService } from "../../core/src/containment/cage.ts";
import type { Domain } from "../../core/src/containment/domain.ts";
import { SERVICE_TIMEOUT_MS, type SystemdBinding, systemdService, vectorFor } from "../../core/src/containment/systemd.ts";
import type { PinnableTool } from "../../core/src/pinning/manifest.ts";
import { DEFAULT_LIMITS } from "../../core/src/transport/config.ts";
import { compileSchema } from "../../core/src/transport/schema.ts";
import { APPROVAL_META } from "../../core/src/transport/dispatch.ts";
import { startTransport } from "../../core/src/transport/server.ts";
import { pinForTest, pinnedHash } from "../../core/test/fixtures/pin.ts";
import { modern, TestBearerVerifier } from "../../core/test/transport/helpers.ts";
import { definitions } from "../src/index.ts";
import { cageFor, NOW, refusedHere, removeMade, SERVES, stubSystemd, toolNamed } from "./helpers.ts";

after(removeMade);

const READ = "web.service,big.service,alias.service,huge.service,killed.service";
const RESTART = "web.service,alias.service,slow.service,flaky.service,hung.service,broken.service,killed.service,declined.service,absent.service,denied.service,interactive.service,asked.service,reset.service,terminated.service,left.service,timedout.service,near.service,waited.service,nobus.service,oldbus.service,canceled.service,jobtimeout.service,collected.service,depfailed.service";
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
  return { callTool, approve, audits, sent: notifier.sent, close: () => t.close() };
}

// A registry that only reads its pinned entries opens no systemd binding: the core's default factory would.
const NO_BINDING = (d: Domain, p: CagePolicy): CageFactory => recordingCageFactory(d, p);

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
      assert.deepEqual(JSON.parse(r.text), { unit: "web.service", restart: "done", status: { id: "web.service", loadState: "loaded", activeState: "active", subState: "running", mainPid: 4242 } });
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

  void it("R1-4: a restart is a person's decision: its tag is Rule-of-Two, so a delegate never decides it (APR-6) and no window covers it (WIN-1)", async () => {
    const tools = definitions({ HOSTLINUX_RESTART_UNITS: RESTART });
    const tag = toolNamed(tools, "service.restart").capability;
    assert.equal(humanOnly(tag), true);
    assert.equal(windowEligible(tag), false);
    // The registry marks each of its approvals human-only, which the book holds a delegate's decision to (APR-6) ...
    assert.equal(pinForTest(tools, compileSchema, DEFAULT_LIMITS, true, { approvalBackend: "configured", cageFor: NO_BINDING }).get("service.restart")?.approval?.humanOnly, true);
    // ... unless the operator names it, by its exact pinned hash, in APPROVAL_DELEGATE_CONTAINED: APR-6's own opt-in
    // for a tool containment discharges, which a svc: domain is (FEEDBACK §10, a decision for the architect).
    const optIn = pinForTest(tools, compileSchema, DEFAULT_LIMITS, true, { approvalBackend: "configured", cageFor: NO_BINDING, delegateContained: [{ name: "service.restart", hash: pinnedHash(tools, "service.restart") }] });
    assert.equal(optIn.get("service.restart")?.approval?.humanOnly, false);
    // A window policy that names it refuses start (WIN-1, WIN-8).
    const policy = parseWindowPolicy(JSON.stringify({ v: 1, max_seconds: 600, idle_seconds: 300, principals: ["agent"], tools: ["service.restart"] }));
    assert.throws(() => windowableTools(policy, tools), /lists "service.restart", which no window may cover/);
    if (!SERVES) return refusedHere();
    const s = stubSystemd();
    const node = await serving(s.binding);
    try {
      const pending = await node.callTool("service.restart", { unit: "web.service" });
      assert.equal(pending.approval?.status, "pending", pending.text);
      assert.equal(node.sent[0]?.humanOnly, true, "the approver is told only a person may decide it");
    } finally {
      await node.close();
    }
  });

  void it("R1-5: a restart past the binding's limit answers issued, state unknown, and its row says issued, never refused", async () => {
    if (!SERVES) return refusedHere();
    const s = stubSystemd({ restart: 300 });
    const node = await serving(s.binding);
    try {
      const pending = await node.callTool("service.restart", { unit: "slow.service" });
      await node.approve(0);
      const r = await node.callTool("service.restart", { unit: "slow.service" }, pending.approval?.requestId);
      assert.equal(r.isError, false, r.text);
      assert.deepEqual(JSON.parse(r.text), { unit: "slow.service", restart: "issued", status: "unknown", note: "systemctl restart ran and had not finished in 8 s, so it was stopped; systemd may still be restarting the unit" });
    } finally {
      await node.close();
    }
    assert.deepEqual(node.audits.filter((a) => a["phase"] === "ended").map((a) => [a["op"], a["outcome"], a["reason"]]), [["restart", "issued", "timeout"]]);
  });

  /** One approved restart of `unit`: its answer, and its ended rows as [op, outcome, reason]. */
  const restarted = async (s: ReturnType<typeof stubSystemd>, unit: string): Promise<{ answer: unknown; ended: unknown[][]; exits: unknown[] }> => {
    const node = await serving(s.binding);
    try {
      const pending = await node.callTool("service.restart", { unit });
      await node.approve(0);
      const r = await node.callTool("service.restart", { unit }, pending.approval?.requestId);
      assert.equal(r.isError, false, r.text);
      const ended = node.audits.filter((a) => a["phase"] === "ended");
      return { answer: JSON.parse(r.text) as unknown, ended: ended.map((a) => [a["op"], a["outcome"], a["reason"]]), exits: ended.map((a) => a["exit"]) };
    } finally {
      await node.close();
    }
  };

  void it("R2-4: a restart systemctl ran that exited non-zero answers failed, with the state read after it, and its row says failed", async () => {
    if (!SERVES) return refusedHere();
    const { answer, ended } = await restarted(stubSystemd(), "broken.service");
    assert.deepEqual(answer, { unit: "broken.service", restart: "failed", status: { id: "broken.service", loadState: "loaded", activeState: "active", subState: "running", mainPid: 4242 }, note: "the restart ran and failed (systemctl restart exited 1)" });
    assert.deepEqual(ended, [["restart", "failed", "exit"], ["show", "ok", undefined]]);
  });

  void it("red-proof (CSR-WO-3006 L4): a restart systemd declined to queue answers declined, with systemd's reason and the state read after it, and its row says declined; one that ran and failed still answers failed, with its exit code", async () => {
    if (!SERVES) return refusedHere();
    const declined = await restarted(stubSystemd(), "declined.service");
    assert.deepEqual(declined.answer, { unit: "declined.service", restart: "declined", status: { id: "declined.service", loadState: "loaded", activeState: "active", subState: "running", mainPid: 4242 }, note: "systemd declined the restart and queued no job: Failed to restart declined.service: Unit declined.service is masked." });
    assert.deepEqual(declined.ended, [["restart", "declined", "declined"], ["show", "ok", undefined]]);
    assert.deepEqual(declined.exits, [1, undefined], "the row carries systemctl's exit code");
    const failed = await restarted(stubSystemd(), "broken.service");
    assert.deepEqual([(failed.answer as { restart?: unknown }).restart, failed.ended[0], failed.exits[0]], ["failed", ["restart", "failed", "exit"], 1]);
  });

  void it("red-proof (CSR-WO-3006 R1, L4): only systemd's own refusals read declined; a reply lost after the request, or any other words, answer issued, its outcome unknown", async () => {
    if (!SERVES) return refusedHere();
    const state = (unit: string): unknown => ({ id: unit, loadState: "loaded", activeState: "active", subState: "running", mainPid: 4242 });
    for (const [unit, why, code] of [["absent.service", "Unit absent.service not found.", 5], ["denied.service", "Access denied", 1], ["interactive.service", "Interactive authentication required.", 1], ["asked.service", "Access denied as the requested operation requires interactive authentication. However, interactive authentication has not been enabled by the calling program.", 1]] as const) {
      const r = await restarted(stubSystemd(), unit);
      assert.deepEqual(r.answer, { unit, restart: "declined", status: state(unit), note: `systemd declined the restart and queued no job: Failed to restart ${unit}: ${why}` }, unit);
      assert.deepEqual([r.ended[0], r.exits[0]], [["restart", "declined", "declined"], code], unit);
    }
    for (const [unit, said] of [["reset.service", "Failed to restart reset.service: Connection reset by peer"], ["terminated.service", "Failed to restart terminated.service: Connection terminated"], ["left.service", "Failed to restart left.service: Message recipient disconnected from message bus without replying"], ["timedout.service", "Failed to restart timedout.service: Connection timed out"], ["near.service", "Failed to restart near.service: Access denied, then the reply was lost"], ["waited.service", "Failed to wait for response: Connection reset by peer"], ["canceled.service", "Job for canceled.service canceled."], ["jobtimeout.service", "Job for jobtimeout.service timed out."], ["collected.service", "Queued job for collected.service was garbage collected."]] as const) {
      const r = await restarted(stubSystemd(), unit);
      assert.deepEqual(r.answer, { unit, restart: "issued", status: "unknown", note: `systemctl restart exited 1, and its words do not say whether systemd queued the job (${said}); systemd may still be restarting the unit` }, unit);
      assert.deepEqual([r.ended, r.exits], [[["restart", "issued", "unconfirmed"]], [1]], unit);
    }
  });

  void it("red-proof (CSR-WO-3006 R1, L4): a restart whose systemctl never reached systemd's bus answers unreached, with the state read after it, never failed", async () => {
    if (!SERVES) return refusedHere();
    const state = (unit: string): unknown => ({ id: unit, loadState: "loaded", activeState: "active", subState: "running", mainPid: 4242 });
    for (const [unit, said] of [["nobus.service", "Failed to connect to system scope bus via local transport: Connection refused"], ["oldbus.service", "Failed to connect to bus: No such file or directory"]] as const) {
      const r = await restarted(stubSystemd(), unit);
      assert.deepEqual(r.answer, { unit, restart: "unreached", status: state(unit), note: `systemctl could not reach systemd, so no restart was asked: ${said}` }, unit);
      assert.deepEqual([r.ended, r.exits], [[["restart", "unreached", "unreached"], ["show", "ok", undefined]], [1, undefined]], unit);
    }
  });

  void it("CSR-WO-3006 R1, L4: a dependency job's failure is systemd's report that the job failed, and reads failed", async () => {
    if (!SERVES) return refusedHere();
    const state = { id: "depfailed.service", loadState: "loaded", activeState: "active", subState: "running", mainPid: 4242 };
    const r = await restarted(stubSystemd(), "depfailed.service");
    assert.deepEqual(r.answer, { unit: "depfailed.service", restart: "failed", status: state, note: "the restart ran and failed (systemctl restart exited 1)" });
    assert.deepEqual(r.ended[0], ["restart", "failed", "exit"]);
  });

  void it("R2-6: a restart ended by a signal says so, and names service.status only where it serves the unit", async () => {
    if (!SERVES) return refusedHere();
    const { answer, ended } = await restarted(stubSystemd(), "killed.service");
    assert.deepEqual(answer, { unit: "killed.service", restart: "issued", status: "unknown", note: "systemctl restart ran and was ended by a signal; systemd may still be restarting the unit: service.status reads it" });
    assert.deepEqual(ended, [["restart", "issued", "signal"]]);
  });

  void it("R1-5: a restart and the shows around it fit within the call's handler limit", () => {
    // The show before it and systemctl restart (the binding's), and the show the tool reads after it: all three end
    // before the call's own limit would end the call, so a slow restart answers issued, never the call's timeout.
    // Configured limits, summed: no time is measured here.
    const limitsSummed = SERVICE_TIMEOUT_MS.show + SERVICE_TIMEOUT_MS.restart + SERVICE_TIMEOUT_MS.show;
    assert.ok(limitsSummed < DEFAULT_LIMITS.handlerTimeoutMs, `${String(limitsSummed)} ms against ${String(DEFAULT_LIMITS.handlerTimeoutMs)} ms`);
  });

  void it("R1-5: a show before the restart that outlasts its limit restarts nothing, and is a refusal, never issued", async () => {
    if (!SERVES) return refusedHere();
    const s = stubSystemd({ show: 300 });
    const node = await serving(s.binding);
    try {
      const pending = await node.callTool("service.restart", { unit: "hung.service" });
      await node.approve(0);
      const r = await node.callTool("service.restart", { unit: "hung.service" }, pending.approval?.requestId);
      assert.equal(r.isError, true, r.text);
      assert.doesNotMatch(r.text, /issued|outcome is unknown/);
    } finally {
      await node.close();
    }
    assert.deepEqual(s.argv(), [[...vectorFor("show", "hung.service")]], "shown, timed out, never restarted");
    assert.deepEqual(node.audits.filter((a) => a["phase"] === "ended").map((a) => [a["op"], a["outcome"], a["reason"]]), [["restart", "refused", "timeout"]]);
  });

  void it("R1-5: a restart done whose state cannot be read after it answers done, state unknown, never failed", async () => {
    if (!SERVES) return refusedHere();
    const s = stubSystemd();
    const node = await serving(s.binding);
    try {
      const pending = await node.callTool("service.restart", { unit: "flaky.service" });
      await node.approve(0);
      const r = await node.callTool("service.restart", { unit: "flaky.service" }, pending.approval?.requestId);
      assert.equal(r.isError, false, r.text);
      assert.deepEqual(JSON.parse(r.text), { unit: "flaky.service", restart: "done", status: "unknown", note: "the restart finished; its state could not be read after it" });
    } finally {
      await node.close();
    }
    assert.deepEqual(s.argv(), [[...vectorFor("show", "flaky.service")], [...vectorFor("restart", "flaky.service")], [...vectorFor("show", "flaky.service")]]);
  });

  void it("R1-6: a journal larger than the binding reads in one call (1 MiB) is the tool's refusal, naming the fix", async () => {
    if (!SERVES) return refusedHere();
    const s = stubSystemd();
    const node = await serving(s.binding);
    try {
      const r = await node.callTool("service.journal", { unit: "huge.service", lines: 1000 });
      assert.ok(r.isError, r.text);
      assert.equal(r.text, "The journal of huge.service for these bounds is larger than one read may be (1 MiB): ask for fewer lines or a shorter span.");
      const fewer = await node.callTool("service.journal", { unit: "huge.service", lines: 100 });
      assert.equal(fewer.isError, false, fewer.text.slice(0, 200));
      assert.equal((JSON.parse(fewer.text) as { lines: string[] }).lines.length, 100);
    } finally {
      await node.close();
    }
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
