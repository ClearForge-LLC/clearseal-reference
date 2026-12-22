// CSR-WO-2003 §1.6 (approval/RULES.md APR-30, APR-31, and the four checks the -2001 red team did not run):
// the webhook's address guard, one retry with backoff, a request state swapped on a live node, the
// timing of the code comparison (recorded), clock jumps (in windows.test.ts, WIN-24) and memory at the
// 1,000-pending cap.

import assert from "node:assert/strict";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { after, describe, it } from "node:test";
import process from "node:process";

import { ApprovalBook, type Call } from "../../src/approval/book.ts";
import { MemoryNotifier, type Notification, type Notifier, NotifyError } from "../../src/approval/notifier.ts";
import { ApprovalService } from "../../src/approval/service.ts";
import { DEFAULT_APPROVAL } from "../../src/approval/settings.ts";
import { blockedAddress, GuardedWebhookNotifier, webhookHostBlocked } from "../../src/approval/webhook-guard.ts";
import { captureSettings, SettingsError } from "../../src/node/settings.ts";
import { buildManifest, serializeManifest } from "../../src/pinning/manifest.ts";
import { PinGate } from "../../src/pinning/gate.ts";
import { PinnedRegistry } from "../../src/pinning/registry.ts";
import { DEFAULT_LIMITS } from "../../src/transport/config.ts";
import { APPROVAL_META } from "../../src/transport/dispatch.ts";
import { argumentsDigest, sealState } from "../../src/transport/request-state.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { startTransport } from "../../src/transport/server.ts";
import { approvalOf, ran } from "../approval/harness.ts";
import { modernBody, modernHeaders, raw } from "../transport/helpers.ts";
import { RawPrincipalVerifier, windowTools } from "./harness.ts";
import { DOCUMENTATION_V6, METADATA_URL, METADATA_V4, PRIVATE_V4, REFUSED_ADDRESSES, UNIQUE_LOCAL_URL } from "./reserved-addresses.ts";
import { withinBound } from "../fixtures/wall-clock.ts";

const pastes: string[] = [];
after(() => {
  console.log(pastes.join("\n"));
});

const NOTIFICATION: Notification = { requestId: "req-1", tool: "deploy", requester: "agent-a", link: "https://approve.example.invalid/approval/link/x", code: "CODE0001", humanOnly: false, expiresInSeconds: 600 };

/** A notifier that records each attempt and fails the first `failures` of them. */
class Flaky implements Notifier {
  attempts = 0;
  readonly failures: number;
  constructor(failures: number) {
    this.failures = failures;
  }
  notify(): Promise<void> {
    this.attempts++;
    return this.attempts <= this.failures ? Promise.reject(new NotifyError("status-500")) : Promise.resolve();
  }
}

const call = (over: Partial<Call> = {}): Call => ({ principal: "agent-a", tool: "deploy", digest: "d".repeat(64), auditDigest: "keyed", humanOnly: false, argumentsJson: "{}", ...over });

void describe("CSR-WO-2003 §1.6 the approval subsystem's carried items", () => {
  void it("APR-30: link-local, metadata, loopback, private and reserved addresses are refused, in every spelling; a public one is not", () => {
    const refused = [...REFUSED_ADDRESSES, "not-an-address"];
    for (const a of refused) assert.equal(blockedAddress(a), true, a);
    assert.equal(blockedAddress(DOCUMENTATION_V6), false, "a public IPv6 address");
    assert.equal(webhookHostBlocked(METADATA_URL), true);
    assert.equal(webhookHostBlocked(UNIQUE_LOCAL_URL), true);
    assert.equal(webhookHostBlocked("https://hooks.example.invalid/hook"), false, "a name is checked when it is resolved, at each delivery");
    pastes.push(`WEBHOOK guard refuses: ${refused.join(", ")}`);
  });

  void it("APR-30: a webhook whose name resolves to a refused address is not sent to; one that resolves to public addresses is", async () => {
    // CSR-WO-2012 L12: the guard hands the delivery the address it checked.
    const inner = { sent: [] as { n: Notification; address: string | undefined }[], notify(n: Notification, address?: string): Promise<void> { this.sent.push({ n, address }); return Promise.resolve(); } };
    const to = (addresses: string[]): GuardedWebhookNotifier => new GuardedWebhookNotifier("https://hooks.example.invalid/hook", inner, () => Promise.resolve(addresses));
    await assert.rejects(to([METADATA_V4]).notify(NOTIFICATION), (err: unknown) => err instanceof NotifyError && err.message === "private-address");
    await assert.rejects(to([DOCUMENTATION_V6, PRIVATE_V4]).notify(NOTIFICATION), (err: unknown) => err instanceof NotifyError && err.message === "private-address", "any one refused address refuses");
    await assert.rejects(to([]).notify(NOTIFICATION), (err: unknown) => err instanceof NotifyError && err.message === "private-address");
    assert.equal(inner.sent.length, 0, "nothing was sent");
    await to([DOCUMENTATION_V6]).notify(NOTIFICATION);
    assert.equal(inner.sent.length, 1);
    assert.equal(inner.sent[0]?.address, DOCUMENTATION_V6, "delivered to the checked address");
    await assert.rejects(new GuardedWebhookNotifier("https://[::1]:1/hook", inner).notify(NOTIFICATION), (err: unknown) => err instanceof NotifyError && err.message === "private-address", "a literal is refused without a lookup");
  });

  void it("APR-30: a refused literal refuses start unless APPROVAL_WEBHOOK_ALLOW_PRIVATE=true; anything but true or false refuses", () => {
    const env = { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree", CLEARSEAL_EDITION: "x", CLEARSEAL_MANIFEST: "/nonexistent/m.json", AUDIT_STORE: "seam-only", AUTH_ISSUER: "https://issuer.example.invalid", AUTH_JWKS_URL: "https://issuer.example.invalid/jwks", AUTH_AUDIENCE: "https://mcp.example.invalid/mcp", APPROVAL_BACKEND: "listener", APPROVAL_NOTIFIER: "webhook", APPROVAL_WEBHOOK_URL: METADATA_URL };
    assert.throws(() => captureSettings(env), (err: unknown) => err instanceof SettingsError && /APPROVAL_WEBHOOK_URL names a link-local, metadata, loopback or private address/.test(err.message));
    assert.equal(captureSettings({ ...env, APPROVAL_WEBHOOK_ALLOW_PRIVATE: "true" }).webhookAllowPrivate, true);
    assert.throws(() => captureSettings({ ...env, APPROVAL_WEBHOOK_ALLOW_PRIVATE: "yes" }), (err: unknown) => err instanceof SettingsError && /must be true or false/.test(err.message));
    assert.equal(captureSettings({ ...env, APPROVAL_WEBHOOK_URL: "https://hooks.example.invalid/hook" }).webhookAllowPrivate, false);
    // Adversarial L5: the guard is the webhook notifier's; a URL no notifier uses refuses nothing, as on main.
    assert.equal(captureSettings({ ...env, APPROVAL_NOTIFIER: "stderr" }).webhookAllowPrivate, false);
    assert.equal(captureSettings({ ...env, APPROVAL_BACKEND: "none", APPROVAL_NOTIFIER: "" }).webhookAllowPrivate, false);
  });

  void it("APR-31: a failed notification is tried once more after a backoff; then it is notified, or audited as failed once", async () => {
    for (const [failures, expected] of [
      [1, { attempts: 2, notified: 1, failed: 0 }],
      [2, { attempts: 2, notified: 0, failed: 1 }],
      [0, { attempts: 1, notified: 1, failed: 0 }],
    ] as const) {
      const rows: string[] = [];
      const notifier = new Flaky(failures);
      const service = new ApprovalService({ settings: { ...DEFAULT_APPROVAL, backend: "listener" }, notifier, clock: () => 1_000, audit: (e) => rows.push(e), listens: false, notifyRetryMs: 20 });
      const started = Date.now();
      await service.gate(call(), undefined);
      await new Promise((resolve) => setTimeout(resolve, 120));
      assert.deepEqual({ attempts: notifier.attempts, notified: rows.filter((r) => r === "approval-notified").length, failed: rows.filter((r) => r === "approval-notify-failed").length }, expected, `${String(failures)} failures`);
      if (failures > 0) withinBound(Date.now() - started >= 20, "the retry waited its backoff");
    }
    pastes.push("NOTIFY one failure → retried, notified; two → one notify-failed row after two attempts; none → one attempt");
  });

  void it("§1.6.3: a request state swapped between the approval and the re-invocation, on a live node, does not redeem", async () => {
    const key = new Uint8Array(32).fill(7);
    const entered: string[] = [];
    const tools = windowTools(entered);
    const gate = PinGate.load(serializeManifest(buildManifest(tools)));
    const notifier = new MemoryNotifier();
    const service = new ApprovalService({ settings: { ...DEFAULT_APPROVAL, backend: "listener", port: 0 }, notifier, clock: () => 1_000, audit: () => undefined, listens: true });
    const t = await startTransport({ registry: new PinnedRegistry(gate.admit(tools), { compile: compileSchema, limits: DEFAULT_LIMITS, strict: true, approvalBackend: "configured" }), serverInfo: { name: "@clearseal/core", version: "0.0.0" }, verifier: new RawPrincipalVerifier(), requestStateKey: key, approval: service, audit: () => undefined });
    try {
      const binding = { principal: "agent-a", method: "tools/call", tool: "deploy", args: argumentsDigest({ target: "prod" }) };
      const stateA = sealState(key, binding, { step: "A" }, Date.now(), 600_000);
      const stateB = sealState(key, binding, { step: "B" }, Date.now(), 600_000);
      const send = (requestState: string, requestId?: string): ReturnType<typeof raw> =>
        raw(t, { headers: { ...modernHeaders("tools/call", "deploy"), authorization: `Bearer raw:${Buffer.from("agent-a").toString("base64url")}` }, body: JSON.stringify(modernBody("tools/call", { name: "deploy", arguments: { target: "prod" }, requestState }, requestId === undefined ? {} : { [APPROVAL_META]: { requestId } })) });
      const pending = await send(stateA);
      const id = approvalOf(pending).requestId ?? "";
      assert.equal(approvalOf(pending).status, "pending", pending.text);
      const n = notifier.sent[0];
      await fetch(`${t.approvalUrl ?? ""}/approval/link/${n?.link.split("/").pop() ?? ""}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: n?.code, decision: "show" }) });
      const res = await fetch(`${t.approvalUrl ?? ""}/approval/link/${n?.link.split("/").pop() ?? ""}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: n?.code, decision: "approve" }) });
      assert.equal(res.status, 200);
      const swapped = await send(stateB, id);
      assert.equal(approvalOf(swapped).status, "wrong-arguments", swapped.text);
      assert.deepEqual(entered, [], "the swapped state ran nothing");
      const same = await send(stateA, id);
      assert.ok(ran(same), same.text);
      pastes.push(`APPROVAL requestState swapped on a live node → ${String(approvalOf(swapped).status)}; the approved state → ran`);
    } finally {
      await t.close();
    }
  });

  void it("§1.6.3: memory at the 1,000-pending cap is bounded, and refusals past it retain nothing", () => {
    setFlagsFromString("--expose-gc");
    const gc = runInNewContext("gc") as () => void;
    // Each call's text its own flat 16 KB string: a shared prefix would be one rope, and measure nothing.
    const own = (i: number): string => Buffer.alloc(16_000, 97 + (i % 26)).toString("latin1") + String(i);
    let n = 0;
    const book = new ApprovalBook({ requestTtlMs: 600_000, grantTtlMs: 300_000, maxPending: 1_000, maxPendingPerPrincipal: 3, clock: () => 1_000, onEvent: () => undefined, secrets: { id: () => `req-${String(++n)}`, linkToken: () => `link-${String(n)}`, code: () => "CODE0001" } });
    gc();
    const start = process.memoryUsage().heapUsed;
    for (let i = 0; i < 1_000; i++) assert.equal(book.open(call({ principal: `p-${String(i)}`, digest: `${String(i)}`.padStart(64, "0"), argumentsJson: own(i) })).kind, "pending");
    gc();
    const full = process.memoryUsage().heapUsed;
    for (let i = 0; i < 10_000; i++) assert.equal(book.open(call({ principal: `q-${String(i)}`, digest: `${String(i)}`.padStart(64, "1"), argumentsJson: own(i) })).kind, "refused");
    gc();
    const after = process.memoryUsage().heapUsed;
    assert.equal(book.size, 1_000);
    const mb = (b: number): number => Math.round((b / 1_048_576) * 10) / 10;
    assert.ok(full - start < 48 * 1_048_576, `1,000 requests of 16 KB held ${String(mb(full - start))} MB`);
    assert.ok(after - full < 8 * 1_048_576, `10,000 refusals retained ${String(mb(after - full))} MB`);
    pastes.push(`APPROVAL memory: 1,000 pending 16 KB requests → +${String(mb(full - start))} MB; 10,000 refused past the cap → +${String(mb(after - full))} MB; table ${String(book.size)}`);
  });
});
