// CSR-WO-2001b: the red team's M4 and M5 on approval (approval/RULES.md APR-6, APR-11, APR-12). Only live
// records count, so one principal's finished history never refuses another; the limit a caller meets is
// its own live allowance; finished records are kept on a bound of their own; the live-record bound is a
// memory backstop refused as `capacity`. And a Rule-of-Two approval is decided by a delegate only for a
// tool the operator listed by its exact pinned tool_hash in APPROVAL_DELEGATE_CONTAINED.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ApprovalBook, type Call } from "../../src/approval/book.ts";
import { DelegationError, humanOnly } from "../../src/approval/policy.ts";
import { ApprovalConfigError, approvalFromEnv, DEFAULT_APPROVAL } from "../../src/approval/settings.ts";
import type { PinnableTool } from "../../src/pinning/manifest.ts";
import { DEFAULT_LIMITS } from "../../src/transport/config.ts";
import type { Tool } from "../../src/transport/registry.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { pinForTest, pinnedHash } from "../fixtures/pin.ts";
import { tag } from "../fixtures/tools.ts";
import { approvalOf, rig, tools } from "./harness.ts";

type Rows = { event: string; fields: Record<string, string | number> }[];

function book(over: Partial<ConstructorParameters<typeof ApprovalBook>[0]> = {}): { b: ApprovalBook; rows: Rows; advance: (ms: number) => void } {
  let t = 1_000;
  const rows: Rows = [];
  let n = 0;
  const b = new ApprovalBook({
    requestTtlMs: 1_000,
    grantTtlMs: 10_000_000,
    maxPending: DEFAULT_APPROVAL.maxPending,
    maxPendingPerPrincipal: DEFAULT_APPROVAL.maxPendingPerPrincipal,
    clock: () => t,
    onEvent: (event, fields) => rows.push({ event, fields }),
    secrets: { id: () => `req-${String(++n)}`, linkToken: () => `link-${String(n)}`, code: () => "CODE0000" },
    ...over,
  });
  return { b, rows, advance: (ms) => void (t += ms) };
}

const call = (principal: string, target: string): Call => ({ principal, tool: "deploy", digest: `d-${target}`, auditDigest: "hmac-sha256:k:x", humanOnly: false, argumentsJson: "{}" });

function opened(r: ReturnType<ApprovalBook["open"]>): { id: string; link: string; code: string } {
  assert.equal(r.kind, "pending", JSON.stringify(r));
  if (r.kind !== "pending" || r.secret === undefined) throw new Error("not a new request");
  return { id: r.id, link: r.secret.linkToken, code: r.secret.code };
}

void describe("CSR-WO-2001b M4: finished requests stop counting (APR-11, APR-12)", () => {
  void it("M4: 1,000 decisions by one principal, each declined or expired, never refuse another principal's request", () => {
    // The retention of a finished record (request + grant lifetime) is long here, so on the old count every
    // decided or expired record would still fill the table.
    const { b, advance } = book();
    for (let i = 0; i < 1_000; i++) {
      const o = opened(b.open(call("flood", String(i))));
      if (i % 2 === 0) assert.deepEqual(b.decideDelegated(o.id, "approver-1", "decline"), { kind: "decided" });
      else advance(1_000);
    }
    const other = b.open(call("someone-else", "x"));
    assert.equal(other.kind, "pending", `another principal is refused: ${JSON.stringify(other)}`);
  });

  void it("the limit a caller meets is its own live allowance: approved-unredeemed counts; a finished record frees a place", () => {
    const { b, rows } = book({ maxPendingPerPrincipal: 2 });
    const first = opened(b.open(call("a", "1")));
    opened(b.open(call("a", "2")));
    assert.deepEqual(b.decideDelegated(first.id, "approver-1", "approve"), { kind: "decided" });
    // One pending and one approved, not yet redeemed: both live.
    assert.deepEqual(b.open(call("a", "3")), { kind: "refused", reason: "too-many" });
    assert.equal(rows.filter((r) => r.event === "approval-refused" && r.fields["kind"] === "too-many").length, 1);
    assert.equal(b.open(call("b", "1")).kind, "pending", "another principal is not held by a's allowance");
    // Redeemed: finished, so a has a place again.
    assert.equal(b.redeem(first.id, call("a", "1")).kind, "granted");
    assert.equal(b.open(call("a", "3")).kind, "pending");
    // A repeat of a pending request still reuses it, at the allowance.
    const again = b.open(call("a", "2"));
    assert.ok(again.kind === "pending" && again.secret === undefined, "the pending repeat is reused, not refused");
  });

  void it("the finished bound: past APPROVAL_MAX_FINISHED the oldest finished record is dropped and its link is unknown; a live record is never dropped", () => {
    const { b } = book({ maxFinished: 2, maxPendingPerPrincipal: 10 });
    const live = opened(b.open(call("a", "live")));
    const done = [1, 2, 3].map((i) => opened(b.open(call("a", String(i)))));
    for (const d of done) assert.deepEqual(b.decideDelegated(d.id, "approver-1", "decline"), { kind: "decided" });
    // Three finished, two kept: the oldest is gone, and its replayed link names nothing.
    assert.deepEqual(b.describeLink(done[0]?.link ?? ""), { kind: "refused", reason: "unknown" });
    assert.deepEqual(b.describeLink(done[1]?.link ?? ""), { kind: "refused", reason: "link-used" });
    assert.deepEqual(b.describeLink(done[2]?.link ?? ""), { kind: "refused", reason: "link-used" });
    assert.equal(b.size, 3, "one live and two finished");
    assert.equal(b.stateOf(live.id), "pending", "the live record was never the one dropped");
  });

  void it("a live record is never dropped by the finished bound, even under an id a finished record had", () => {
    const ids = ["dup", "dup", "other"];
    let k = 0;
    const { b } = book({ maxFinished: 1, maxPendingPerPrincipal: 10, secrets: { id: () => ids[k++] ?? "spare", linkToken: () => `link-${String(k)}`, code: () => "CODE0000" } });
    assert.deepEqual(b.decideDelegated(opened(b.open(call("a", "1"))).id, "approver-1", "decline"), { kind: "decided" });
    opened(b.open(call("a", "2")));
    assert.deepEqual(b.decideDelegated(opened(b.open(call("a", "3"))).id, "approver-1", "decline"), { kind: "decided" });
    assert.equal(b.stateOf("dup"), "pending", "the live record under the reused id stays");
  });

  void it("the live-record bound, reached by many principals, refuses as capacity, not too-many, with one row a burst", () => {
    const { b, rows } = book({ maxPending: 3 });
    const held = ["p1", "p2", "p3"].map((p) => opened(b.open(call(p, "x"))));
    assert.deepEqual(b.open(call("p4", "x")), { kind: "refused", reason: "capacity" });
    assert.deepEqual(b.open(call("p5", "x")), { kind: "refused", reason: "capacity" });
    assert.deepEqual(
      rows.filter((r) => r.event === "approval-refused").map((r) => r.fields["kind"]),
      ["capacity"],
      "one row for the burst",
    );
    assert.deepEqual(b.decideDelegated(held[0]?.id ?? "", "approver-1", "decline"), { kind: "decided" });
    assert.equal(b.open(call("p4", "x")).kind, "pending", "a finished record frees the bound");
    assert.deepEqual(rows.find((r) => r.event === "approval-capacity-burst")?.fields, { refused: 2 });
  });
});

void describe("CSR-WO-2001b M5: containment lets a delegate decide only by a per-tool, pinned opt-in (APR-6)", () => {
  void it("deny by default: humanOnly is true for any Rule-of-Two obligation, whatever the containment domain", () => {
    const contained = tag("c", { capability_class: "state_change", untrusted_input_facing: true, elevated: true, containment_domain: ["host:queue.example.invalid:443"] });
    assert.equal(humanOnly(contained), true);
    assert.equal(humanOnly(tag("u", { capability_class: "state_change", untrusted_input_facing: true, elevated: true })), true);
    assert.equal(humanOnly(tag("d", { capability_class: "state_change", elevated: true })), false, "CAP-7 alone stays delegable");
  });

  void it("M5: a contained untrusted-input state_change tool with no opt-in is decided by a human only; a delegate is refused human-required", async () => {
    const r = await rig();
    try {
      const pending = approvalOf(await r.call("agent-1", "contain", "q"));
      assert.equal(pending.status, "pending");
      const d = await r.listener("POST", `/approval/requests/${pending.requestId ?? ""}`, { bearer: "approver:delegate-1", body: { decision: "approve" } });
      assert.equal(d.status, 403, d.text);
      assert.match(d.text, /human-required/);
      assert.deepEqual(r.entered, [], "nothing ran");
    } finally {
      await r.close();
    }
  });

  void it("with the operator's opt-in for that exact pinned tool, the delegate's decision stands", async () => {
    const r = await rig({ delegateContained: [{ name: "contain", hash: pinnedHash(tools([]), "contain") }] });
    try {
      const pending = approvalOf(await r.call("agent-1", "contain", "q"));
      const d = await r.listener("POST", `/approval/requests/${pending.requestId ?? ""}`, { bearer: "approver:delegate-1", body: { decision: "approve" } });
      assert.equal(d.status, 200, d.text);
      const ranReply = approvalOf(await r.call("agent-1", "contain", "q", pending.requestId));
      assert.equal(ranReply.status, undefined, "the call ran");
      assert.deepEqual(r.entered, ["contain q"]);
      // The other Rule-of-Two tool, not listed, stays human-only.
      const other = approvalOf(await r.call("agent-1", "publish", "p"));
      const refused = await r.listener("POST", `/approval/requests/${other.requestId ?? ""}`, { bearer: "approver:delegate-1", body: { decision: "approve" } });
      assert.equal(refused.status, 403);
    } finally {
      await r.close();
    }
  });

  void it("the opt-in's start checks: each entry must name an admitted tool, by its exact pinned hash, that containment discharges", () => {
    const fixture = (name: string, over: Parameters<typeof tag>[1]): PinnableTool => ({ name, description: `The ${name} fixture.`, inputSchema: { type: "object" }, capability: tag(name, over), handler: () => Promise.resolve({ content: [] }) });
    const set: (Tool | PinnableTool)[] = [
      fixture("contained", { capability_class: "state_change", untrusted_input_facing: true, elevated: true, containment_domain: ["host:queue.example.invalid:443"] }),
      fixture("plain", { capability_class: "state_change", elevated: true }),
      fixture("uncaged", { capability_class: "state_change", untrusted_input_facing: true, elevated: true }),
      fixture("trusted-contained", { capability_class: "state_change", elevated: true, containment_domain: ["host:queue.example.invalid:443"] }),
      fixture("empty-domain", { capability_class: "state_change", untrusted_input_facing: true, elevated: true, containment_domain: [] }),
      fixture("owned", { capability_class: "owned_state", untrusted_input_facing: true, elevated: true, recoverability_basis: "restored from the nightly snapshot", containment_domain: ["host:queue.example.invalid:443"] }),
    ];
    const build = (entries: { name: string; hash: string }[]): ReturnType<typeof pinForTest> => pinForTest(set, compileSchema, DEFAULT_LIMITS, true, { approvalBackend: "configured", delegateContained: entries });
    const hash = (name: string): string => pinnedHash(set, name);
    const good = build([{ name: "contained", hash: hash("contained") }]);
    assert.deepEqual(good.delegatedContained, [{ name: "contained", hash: hash("contained"), domain: ["host:queue.example.invalid:443"] }]);
    assert.equal(good.get("contained")?.approval?.humanOnly, false, "listed: a delegate may decide it");
    assert.equal(good.get("uncaged")?.approval?.humanOnly, true, "not listed: a human only");
    assert.equal(build([]).get("contained")?.approval?.humanOnly, true, "no opt-in: a human only");
    const refused = (entries: { name: string; hash: string }[], pattern: RegExp): void => {
      assert.throws(() => build(entries), (err: unknown) => err instanceof DelegationError && pattern.test(err.message), JSON.stringify(entries));
    };
    refused([{ name: "contained", hash: "0".repeat(64) }], /"contained": its pinned tool_hash is [0-9a-f]{64}, not the one listed/);
    refused([{ name: "contained", hash: hash("uncaged") }], /not the one listed/);
    refused([{ name: "Contained", hash: hash("contained") }], /"Contained": it names no admitted tool/);
    refused([{ name: "contain", hash: hash("contained") }], /"contain": it names no admitted tool/);
    refused([{ name: "plain", hash: hash("plain") }], /"plain": it is not untrusted_input_facing/);
    refused([{ name: "trusted-contained", hash: hash("trusted-contained") }], /not untrusted_input_facing/);
    refused([{ name: "uncaged", hash: hash("uncaged") }], /"uncaged": it pins no containment domain/);
    refused([{ name: "owned", hash: hash("owned") }], /"owned": it is owned_state, not state_change/);
    refused([{ name: "empty-domain", hash: hash("empty-domain") }], /"empty-domain": it pins no containment domain/);
    refused([{ name: "contained", hash: hash("contained") }, { name: "contained", hash: hash("contained") }], /names "contained" twice/);
    // CSR-WO-2001b M5b: a non-elevated untrusted state_change tool no longer registers at all, so its entry is
    // refused by the opt-in check, which runs first.
    const notElevated = fixture("not-elevated", { capability_class: "state_change", untrusted_input_facing: true, containment_domain: ["host:queue.example.invalid:443"] });
    assert.throws(() => pinForTest([notElevated], compileSchema, DEFAULT_LIMITS, true, { approvalBackend: "configured", delegateContained: [{ name: "not-elevated", hash: pinnedHash([notElevated], "not-elevated") }] }), (err: unknown) => err instanceof DelegationError && /"not-elevated": it is not elevated/.test(err.message));
  });

  void it("APPROVAL_DELEGATE_CONTAINED: a malformed entry or a tool named twice refuses start, naming it", () => {
    const hex = "ab".repeat(32);
    const refused = (value: string, pattern: RegExp): void => {
      assert.throws(() => approvalFromEnv({ APPROVAL_DELEGATE_CONTAINED: value }), (err: unknown) => err instanceof ApprovalConfigError && pattern.test(err.message), value);
    };
    for (const bad of ["contain", `contain@${hex.toUpperCase()}`, `contain@${hex.slice(1)}`, `@${hex}`, `contain@${hex},`, ` , contain@${hex}`, `contain:${hex}`]) refused(bad, /is not <tool name>@<tool_hash>/);
    refused(`contain@${hex}, contain@${"cd".repeat(32)}`, /names "contain" twice/);
    assert.deepEqual(approvalFromEnv({ APPROVAL_DELEGATE_CONTAINED: ` a@${hex} , b@${hex} ` }).delegateContained, [{ name: "a", hash: hex }, { name: "b", hash: hex }]);
    assert.deepEqual(approvalFromEnv({}).delegateContained, []);
  });

  void it("a trusted elevated arbitrary_exec tool is decided by a human only: a delegate is refused human-required, the confirm-URL decides", () => {
    const trustedExec: PinnableTool = { name: "run", description: "The run fixture.", inputSchema: { type: "object" }, capability: tag("run", { capability_class: "arbitrary_exec", elevated: true }), handler: () => Promise.resolve({ content: [] }) };
    assert.equal(humanOnly(trustedExec.capability), true);
    const registry = pinForTest([trustedExec], compileSchema, DEFAULT_LIMITS, true, { approvalBackend: "configured", execToolsForbidden: false });
    const human = registry.get("run")?.approval?.humanOnly;
    assert.equal(human, true, "the registry marks it human-only");
    const { b, rows } = book();
    const c: Call = { ...call("agent-1", "x"), tool: "run", humanOnly: human === true };
    const first = opened(b.open(c));
    assert.deepEqual(b.decideDelegated(first.id, "delegate-1", "approve"), { kind: "refused", reason: "human-required" });
    assert.equal(rows.filter((r) => r.event === "approval-decision-refused" && r.fields["kind"] === "human-required").length, 1);
    assert.ok(!("kind" in b.showByLink(first.link, first.code, "operator")), "shown");
    assert.deepEqual(b.decideByLink(first.link, first.code, "approve", "operator"), { kind: "decided" });
    assert.equal(b.redeem(first.id, c).kind, "granted");
  });

  void it("CAP-3 and arbitrary_exec are never delegable: no opt-in names one", () => {
    const exec: PinnableTool = { name: "run", description: "The run fixture.", inputSchema: { type: "object" }, capability: tag("run", { capability_class: "arbitrary_exec", untrusted_input_facing: true, elevated: true }), handler: () => Promise.resolve({ content: [] }) };
    assert.throws(() => pinForTest([exec], compileSchema, DEFAULT_LIMITS, true, { approvalBackend: "configured", execToolsForbidden: false, delegateContained: [{ name: "run", hash: pinnedHash([exec], "run") }] }), (err: unknown) => err instanceof DelegationError && /arbitrary_exec, which containment never discharges \(N7\)/.test(err.message));
  });
});
