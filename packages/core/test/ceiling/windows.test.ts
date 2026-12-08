// CSR-WO-2003 §1.3, §1.4 (ceiling/RULES.md WIN-1, WIN-10, WIN-11, WIN-19, WIN-21…WIN-24): the window book
// driven directly, so each honour-time and time check is reached on its own, behind no other layer.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, describe, it } from "node:test";

import { ApprovalBook, type Call } from "../../src/approval/book.ts";
import type { WindowPolicy } from "../../src/ceiling/policy.ts";
import { DIGEST_FORM, keyedDigester } from "../../src/audit/digest.ts";
import { PURPOSE_LABEL, WindowBook } from "../../src/ceiling/windows.ts";

const pastes: string[] = [];
after(() => {
  console.log(pastes.join("\n"));
});

const POLICY: Readonly<WindowPolicy> = Object.freeze({ v: 1, maxSeconds: 3600, idleSeconds: 60, principals: Object.freeze(["agent-a", "agent-b"]), tools: Object.freeze(["deploy", "restart"]) });

/** A digester under a fixed test key, so a row's purpose digest can be computed here (WIN-20, CSR-WO-2018 §1.3). */
const DIGESTER = keyedDigester("test-digest", Buffer.from("0123456789abcdefghijklmnopqrstuvwxyzABCDEF"));

function book(opts: { windowable?: string[]; policy?: Readonly<WindowPolicy>; purposeDigest?: (purpose: string) => string } = {}): { b: WindowBook; rows: { event: string; fields: Record<string, string | number> }[]; clock: { now: number } } {
  const clock = { now: 1_000 };
  const rows: { event: string; fields: Record<string, string | number> }[] = [];
  let n = 0;
  const b = new WindowBook({
    policy: opts.policy ?? POLICY,
    policySha256: "ab".repeat(32),
    windowable: new Set(opts.windowable ?? ["deploy", "restart"]),
    requestTtlMs: 600_000,
    proposalTtlMs: 120_000,
    humanApprover: "operator",
    clock: () => clock.now,
    onEvent: (event, fields) => rows.push({ event, fields }),
    purposeDigest: opts.purposeDigest ?? ((purpose) => DIGESTER.value(PURPOSE_LABEL, purpose)),
    secrets: { id: () => `w${String(++n)}`, linkToken: () => `wlink-${String(n)}`, code: () => `WCODE00${String(n)}` },
  });
  return { b, rows, clock };
}

/** The network peer a proposal came from: loopback only in tests (CSR-WO-2003a §1.8). */
const PEER = "127.0.0.1:50000";

function proposal(body: Record<string, unknown>): Buffer {
  return Buffer.from(JSON.stringify({ principal: "agent-a", tools: ["deploy"], purpose: "Planned maintenance", seconds: 600, ...body }));
}

/** Proposes and approves, returning the window id and its link. */
function open(b: WindowBook, body: Record<string, unknown> = {}): { id: string; token: string; code: string } {
  const p = b.propose(proposal(body), PEER);
  assert.equal(p.kind, "proposed", JSON.stringify(p));
  if (p.kind !== "proposed") throw new Error("refused");
  const d = b.decideByLink(p.secret.linkToken, p.secret.code, "approve");
  assert.deepEqual(d, { kind: "decided", state: "open" });
  return { id: p.id, token: p.secret.linkToken, code: p.secret.code };
}

function call(over: Partial<Call> = {}): Call {
  return { principal: "agent-a", tool: "deploy", digest: "d".repeat(64), auditDigest: "keyed", humanOnly: false, argumentsJson: "{}", ...over };
}

void describe("CSR-WO-2003 the window book", () => {
  void it("WIN-11: a proposal opens nothing; only the link and its code, approving, open it", () => {
    const { b } = book();
    const p = b.propose(proposal({}), PEER);
    assert.equal(p.kind, "proposed");
    if (p.kind !== "proposed") return;
    assert.equal(b.honour(call()), undefined, "a proposal is not a window");
    assert.deepEqual(b.decideByLink(p.secret.linkToken, "WRONG000", "approve"), { kind: "refused", reason: "wrong-code" });
    assert.equal(b.honour(call()), undefined, "a wrong code opens nothing");
    assert.deepEqual(b.decideByLink("not-a-link", p.secret.code, "approve"), { kind: "refused", reason: "unknown" });
    assert.deepEqual(b.decideByLink(p.secret.linkToken, p.secret.code, "approve"), { kind: "decided", state: "open" });
    assert.deepEqual(b.honour(call()), { window: p.id, opener: "operator" });
  });

  void it("WIN-11: five wrong codes burn the link, and the right code then opens nothing; a proposal expires", () => {
    const { b, rows, clock } = book();
    const p = b.propose(proposal({}), PEER);
    if (p.kind !== "proposed") throw new Error("refused");
    for (let i = 0; i < 5; i++) b.decideByLink(p.secret.linkToken, "WRONG000", "approve");
    assert.deepEqual(b.decideByLink(p.secret.linkToken, p.secret.code, "approve"), { kind: "refused", reason: "link-burned" });
    assert.equal(rows.filter((r) => r.event === "window-decision-refused" && r.fields["kind"] === "link-burned").length, 2, "the burn's own row, and the refused try after it");
    assert.equal(b.honour(call()), undefined);
    const q = b.propose(proposal({ principal: "agent-b" }), PEER);
    if (q.kind !== "proposed") throw new Error("refused");
    clock.now += 600_000;
    assert.deepEqual(b.decideByLink(q.secret.linkToken, q.secret.code, "approve"), { kind: "refused", reason: "link-expired" });
  });

  void it("WIN-1 (the honour layer alone): a human-only call is never honoured, though its window lists the tool", () => {
    const { b } = book();
    open(b);
    assert.equal(b.honour(call({ humanOnly: true })), undefined);
    assert.ok(b.honour(call()) !== undefined, "the same call, not human-only, is honoured");
  });

  void it("WIN-10 (the honour layer alone): a windowable tool the window does not list is not honoured", () => {
    const { b } = book();
    open(b, { tools: ["deploy"] });
    assert.equal(b.honour(call({ tool: "restart" })), undefined);
    assert.ok(b.honour(call({ tool: "deploy" })) !== undefined);
  });

  void it("WIN-10: a tool outside the windowable set is not honoured, whatever a window lists", () => {
    const { b } = book({ windowable: ["deploy"] });
    open(b, { tools: ["deploy"] });
    assert.equal(b.honour(call({ tool: "restart" })), undefined);
  });

  void it("WIN-19 (the honour layer alone): the principal is compared byte for byte", () => {
    const { b } = book();
    open(b);
    for (const other of ["agent-b", "Agent-A", "AGENT-A", "agent-a\u200B", " agent-a", "agent-a ", "ａｇｅｎｔ-ａ"]) assert.equal(b.honour(call({ principal: other })), undefined, JSON.stringify(other));
    assert.ok(b.honour(call()) !== undefined);
  });

  void it("WIN-20: an honoured call is audited before it runs: principal, tool, keyed digest, window, opener, purpose and policy", () => {
    const { b, rows } = book();
    const { id } = open(b);
    b.honour(call());
    const ran = rows.filter((r) => r.event === "approval-window-ran");
    assert.equal(ran.length, 1);
    assert.deepEqual(ran[0]?.fields, { principal: "agent-a", tool: "deploy", args: "keyed", window: id, opener: "operator", purpose: DIGESTER.value(PURPOSE_LABEL, "Planned maintenance"), policy: "ab".repeat(32) });
    pastes.push(`WINDOW ran row: ${JSON.stringify(ran[0]?.fields)}`);
  });

  void it("WIN-20 (CSR-WO-2018 §1.3): the purpose is the audit's keyed digest: equal under one key, different under another, never the bare SHA-256", () => {
    const purposeOf = (b: { rows: { event: string; fields: Record<string, string | number> }[] }): string => String(b.rows.find((r) => r.event === "window-requested")?.fields["purpose"]);
    const first = book();
    open(first.b);
    const again = book();
    open(again.b);
    const other = book({ purposeDigest: (purpose) => keyedDigester("test-digest", Buffer.from("a different key, also 32 bytes or more")).value(PURPOSE_LABEL, purpose) });
    open(other.b);
    assert.match(purposeOf(first), DIGEST_FORM);
    assert.equal(purposeOf(first), purposeOf(again), "the same purpose under the same key: rows correlate");
    assert.notEqual(purposeOf(first), purposeOf(other), "under another key the digest differs: without the key, nothing to compare a guess against");
    assert.ok(!purposeOf(first).includes(createHash("sha256").update("Planned maintenance").digest("hex")), "never the bare SHA-256, which a dictionary reverses");
    for (const r of first.rows) assert.ok(!JSON.stringify(r.fields).includes("Planned maintenance"), `${r.event}: never the purpose's text`);
  });

  void it("WIN-21: a window lasts its seconds on the monotonic clock: just before, honoured; at, closed and not", () => {
    const { b, rows, clock } = book({ policy: { ...POLICY, idleSeconds: 3600 } });
    open(b, { seconds: 60 });
    clock.now += 59_999;
    assert.ok(b.honour(call()) !== undefined, "just before expiry");
    clock.now += 1;
    assert.equal(b.honour(call()), undefined, "at expiry");
    assert.deepEqual(rows.filter((r) => r.event === "window-closed").map((r) => r.fields["reason"]), ["expired"]);
  });

  void it("WIN-22: no honoured call for idle_seconds closes it; an honoured call refreshes it, never past expiry", () => {
    const { b, rows, clock } = book();
    open(b, { seconds: 150 });
    clock.now += 59_000;
    assert.ok(b.honour(call()) !== undefined, "inside the idle timeout");
    clock.now += 59_000;
    assert.ok(b.honour(call()) !== undefined, "refreshed by the last call");
    clock.now += 31_000;
    assert.ok(b.honour(call()) !== undefined, "refreshed again: 149 s in");
    clock.now += 1_000;
    assert.equal(b.honour(call()), undefined, "150 s: expiry wins over the fresh idle timer");
    const { b: b2, rows: rows2, clock: clock2 } = book();
    open(b2, { seconds: 600 });
    clock2.now += 60_000;
    assert.equal(b2.honour(call()), undefined, "idle for 60 s");
    assert.deepEqual(rows2.filter((r) => r.event === "window-closed").map((r) => r.fields["reason"]), ["idle"]);
    assert.deepEqual(rows.filter((r) => r.event === "window-closed").map((r) => r.fields["reason"]), ["expired"]);
  });

  void it("WIN-23: the person closes it early with the same link and code; a new book (a restart) has no window", () => {
    const { b, rows } = book();
    const w = open(b);
    assert.deepEqual(b.decideByLink(w.token, "WRONG000", "close"), { kind: "refused", reason: "wrong-code" });
    assert.ok(b.honour(call()) !== undefined, "a wrong code closes nothing");
    assert.deepEqual(b.decideByLink(w.token, w.code, "close"), { kind: "decided", state: "closed" });
    assert.equal(b.honour(call()), undefined);
    assert.deepEqual(rows.filter((r) => r.event === "window-closed").map((r) => r.fields["reason"]), ["operator"]);
    assert.deepEqual(b.decideByLink(w.token, w.code, "approve"), { kind: "refused", reason: "link-used" }, "a closed window does not reopen");
    const { b: restarted } = book();
    assert.equal(restarted.openCount, 0);
    assert.equal(restarted.honour(call()), undefined);
  });

  void it("WIN-23 (adversarial M1): five wrong codes on an open window's link close the window: a burned link fails closed", () => {
    const { b, rows } = book();
    const p = b.propose(proposal({}), PEER);
    if (p.kind !== "proposed") throw new Error("refused");
    for (let i = 0; i < 4; i++) b.decideByLink(p.secret.linkToken, "WRONG000", "approve");
    assert.deepEqual(b.decideByLink(p.secret.linkToken, p.secret.code, "approve"), { kind: "decided", state: "open" }, "four typos, then the right code, opens it");
    assert.deepEqual(b.decideByLink(p.secret.linkToken, "WRONG000", "close"), { kind: "refused", reason: "wrong-code" });
    assert.equal(b.honour(call()), undefined, "the fifth wrong code burned the link, and the window closed with it");
    assert.deepEqual(rows.filter((r) => r.event === "window-closed").map((r) => r.fields["reason"]), ["link-burned"]);
    assert.deepEqual(b.decideByLink(p.secret.linkToken, p.secret.code, "close"), { kind: "refused", reason: "link-burned" });
  });

  void it("WIN-23: close is refused on a proposal not yet open; approve is refused on an open window", () => {
    const { b } = book();
    const p = b.propose(proposal({}), PEER);
    if (p.kind !== "proposed") throw new Error("refused");
    assert.deepEqual(b.decideByLink(p.secret.linkToken, p.secret.code, "close"), { kind: "refused", reason: "not-open" });
    b.decideByLink(p.secret.linkToken, p.secret.code, "approve");
    assert.deepEqual(b.decideByLink(p.secret.linkToken, p.secret.code, "approve"), { kind: "refused", reason: "decided" });
  });

  void it("WIN-16 (the book alone): one pending proposal and one open window per principal; another principal is never blocked", () => {
    const { b } = book();
    const p1 = b.propose(proposal({}), PEER);
    if (p1.kind !== "proposed") throw new Error("refused");
    assert.deepEqual(b.propose(proposal({ tools: ["restart"] }), PEER), { kind: "refused", reason: "too-many" }, "a second pending proposal for agent-a");
    assert.equal(b.propose(proposal({ principal: "agent-b" }), PEER).kind, "proposed", "agent-b is not blocked by agent-a's proposal");
    assert.deepEqual(b.decideByLink(p1.secret.linkToken, p1.secret.code, "approve"), { kind: "decided", state: "open" });
    assert.deepEqual(b.propose(proposal({ tools: ["restart"] }), PEER), { kind: "refused", reason: "window-open" }, "agent-a has an open window");
    assert.equal(b.honour(call({ tool: "restart" })), undefined, "two windows' union is never reached: the second was never proposed");
  });

  void it("WIN-24 (§1.6.3, CSR-WO-2012 I3): a wall-clock jump back or within the ceiling changes no window or grant; one past the window's wall-clock ceiling only closes it", () => {
    const realNow = Date.now;
    try {
      const { b, clock } = book({ policy: { ...POLICY, idleSeconds: 3600 } });
      open(b, { seconds: 60 });
      const approvals = new ApprovalBook({ requestTtlMs: 600_000, grantTtlMs: 60_000, maxPending: 10, maxPendingPerPrincipal: 3, clock: () => clock.now, onEvent: () => undefined, secrets: { id: () => "req-1", linkToken: () => "link-1", code: () => "CODE0001" } });
      const o = approvals.open(call());
      if (o.kind !== "pending" || o.secret === undefined) throw new Error("no request");
      approvals.showByLink(o.secret.linkToken, o.secret.code, "operator");
      approvals.decideByLink(o.secret.linkToken, o.secret.code, "approve", "operator");
      for (const jump of [-86_400_000, -10 * 365 * 86_400_000, 30_000]) {
        Date.now = (): number => realNow() + jump;
        assert.ok(b.honour(call()) !== undefined, `the window holds under a ${String(jump)} ms jump`);
        assert.equal(approvals.stateOf("req-1"), "approved", `the grant holds under a ${String(jump)} ms jump`);
      }
      // I3: past opened + seconds + idle_seconds on the wall clock, the window closes; it is never extended.
      Date.now = (): number => realNow() + 86_400_000;
      assert.equal(b.honour(call()), undefined, "a forward jump past the ceiling closes the window");
      assert.equal(approvals.stateOf("req-1"), "approved", "and changes no grant");
      Date.now = realNow;
      clock.now += 60_000;
      assert.equal(approvals.stateOf("req-1"), "expired", "the grant ends on the monotonic clock");
      pastes.push("WINDOW wall-clock jumps of -1 d, -10 y and +30 s: window and grant unchanged; +1 d closes the window (I3) and leaves the grant; the grant ends on the monotonic clock");
    } finally {
      Date.now = realNow;
    }
  });
});

void describe("CSR-WO-2003a a held slot expires soon and names its proposer (WIN-16, WIN-17, red-team M2)", () => {
  void it("WIN-16: a proposal undecided for its lifetime expires with one row, and the principal's slot is free again", () => {
    const { b, rows, clock } = book();
    const p = b.propose(proposal({}), PEER);
    assert.equal(p.kind, "proposed");
    clock.now += 119_999;
    assert.deepEqual(b.propose(proposal({}), "127.0.0.2:50001"), { kind: "refused", reason: "too-many" }, "held until its lifetime ends");
    clock.now += 1;
    const again = b.propose(proposal({}), "127.0.0.2:50001");
    assert.equal(again.kind, "proposed", "the slot is free at exactly the proposal lifetime, not the request lifetime");
    assert.equal(rows.filter((r) => r.event === "window-expired").length, 1);
    assert.equal(rows.find((r) => r.event === "window-expired")?.fields["phase"], "proposal");
    if (p.kind === "proposed") assert.deepEqual(b.describeLink(p.secret.linkToken), { kind: "refused", reason: "link-expired" }, "the expired link stays refused");
  });

  void it("WIN-17: the proposer's address is frozen into the proposal, on the view and on window-requested and window-opened", () => {
    const { b, rows } = book();
    const p = b.propose(proposal({}), "[::1]:50002");
    assert.equal(p.kind, "proposed");
    if (p.kind !== "proposed") return;
    assert.equal(p.view.proposer, "unauthenticated, from [::1]:50002");
    assert.equal(p.view.expiresInSeconds, 120, "the view counts down the proposal lifetime");
    b.decideByLink(p.secret.linkToken, p.secret.code, "approve");
    assert.equal(rows.find((r) => r.event === "window-requested")?.fields["proposer"], "[::1]:50002");
    assert.equal(rows.find((r) => r.event === "window-opened")?.fields["proposer"], "[::1]:50002");
  });

  void it("WIN-17: a proposal without a peer address is refused, never shown as unknown", () => {
    const { b, rows } = book();
    assert.deepEqual(b.propose(proposal({}), undefined), { kind: "refused", reason: "no-peer" });
    assert.deepEqual(b.propose(proposal({}), ""), { kind: "refused", reason: "no-peer" });
    assert.deepEqual(rows, []);
  });
});
