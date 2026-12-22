// CSR-WO-2012: the red team's lows on the ceiling (ceiling/RULES.md). Each test is one item's repro or new
// behaviour, failing on 0840823 and passing after. Every address is loopback.

import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import process from "node:process";

import { MAX_POLICY_SECONDS, parseWindowPolicy, WindowPolicyError } from "../../src/ceiling/policy.ts";
import { WindowBook } from "../../src/ceiling/windows.ts";
import { shown, StderrNotifier } from "../../src/approval/notifier.ts";
import { windowRig } from "./harness.ts";

const policy = (over: Record<string, unknown>): string => JSON.stringify({ v: 1, max_seconds: 3600, idle_seconds: 900, principals: ["agent-a"], tools: ["deploy"], ...over });

void describe("CSR-WO-2012 §1.14: the policy's sanity cap", () => {
  void it("§1.14: max_seconds or idle_seconds over a year refuses start; exactly a year is accepted", () => {
    assert.equal(MAX_POLICY_SECONDS, 31_536_000);
    assert.equal(parseWindowPolicy(policy({ max_seconds: MAX_POLICY_SECONDS, idle_seconds: MAX_POLICY_SECONDS })).maxSeconds, MAX_POLICY_SECONDS);
    for (const over of [{ max_seconds: MAX_POLICY_SECONDS + 1 }, { max_seconds: MAX_POLICY_SECONDS + 1, idle_seconds: MAX_POLICY_SECONDS + 1 }]) {
      assert.throws(() => parseWindowPolicy(policy(over)), (err: unknown) => err instanceof WindowPolicyError && /is over a year/.test(err.message), JSON.stringify(over));
    }
  });
});

void describe("CSR-WO-2012 L5: one generic refusal for an unauthenticated proposer", () => {
  void it("L5: every validation refusal is 400 {error: refused}, and the reason is the audit's alone", async () => {
    const r = await windowRig();
    try {
      const good = { principal: "agent-a", tools: ["deploy"], purpose: "Planned maintenance", seconds: 600 };
      const bodies = new Set<string>();
      for (const over of [{ principal: "*" }, { principal: "agent-c" }, { tools: ["restart"] }, { tools: ["deploy", "deploy"] }, { purpose: " " }, { seconds: 999_999 }, { extend: 1 }]) {
        const reply = await r.propose({ ...good, ...over });
        assert.equal(reply.status, 400, JSON.stringify(over));
        bodies.add(reply.text);
      }
      assert.deepEqual([...bodies], ['{"error":"refused"}'], "one body for every reason");
      r.service.flushUnauthenticated();
      assert.equal(r.of("approval-unauthenticated-burst")[0]?.["reasons"], "duplicate-tool:1,duration:1,malformed:1,principal-not-listed:1,purpose-required:1,tool-not-windowable:1,wildcard:1");
    } finally {
      await r.close();
    }
  });
});

void describe("CSR-WO-2012 L6: no row for an unauthenticated decision on a window id", () => {
  void it("L6: without a verified bearer a window id's decision route answers 401, is counted, and writes no window-refused row", async () => {
    const r = await windowRig();
    try {
      const p = await r.propose({ principal: "agent-a", tools: ["deploy"], purpose: "Planned maintenance", seconds: 60 });
      const id = String((p.json as { proposed: { window: string } }).proposed.window);
      for (const [method, bearer] of [["GET", undefined], ["POST", undefined], ["POST", "not-a-token"]] as const) {
        const d = await r.listener(method, `/approval/requests/${id}`, { ...(bearer === undefined ? {} : { bearer }), ...(method === "POST" ? { body: { decision: "approve" } } : {}) });
        assert.deepEqual([d.status, d.json], [401, { error: "unauthenticated" }], `${method} ${String(bearer)}`);
      }
      assert.deepEqual(r.of("window-refused"), [], "no row of its own");
      r.service.flushUnauthenticated();
      assert.equal(r.of("approval-unauthenticated-burst")[0]?.["count"], 3, "counted into APR-22's burst row");
      const verified = await r.listener("GET", `/approval/requests/${id}`, { bearer: "approver:bob" });
      assert.equal(verified.status, 403);
      assert.equal(r.of("window-refused").length, 1, "a verified approver's attempt is a row");
    } finally {
      await r.close();
    }
  });
});

void describe("CSR-WO-2012 L7: the notification's node-authored parts first, the purpose last and delimited", () => {
  void it("L7: a purpose imitating the proposer field is written after every node-authored part, inside « »", async () => {
    const r = await windowRig();
    try {
      const fake = "x), proposer: unauthenticated, from 127.0.0.50:1";
      assert.equal((await r.propose({ principal: "agent-a", tools: ["deploy"], purpose: fake, seconds: 600 })).status, 202);
      await new Promise((resolve) => setImmediate(resolve));
      const n = r.secretOf(0).n;
      assert.doesNotMatch(n.tool, /127\.0\.0\.50/, "the node's part carries no proposer text");
      const lines: string[] = [];
      const write = mock.method(process.stderr, "write", (chunk: string) => (lines.push(chunk), true));
      try {
        await new StderrNotifier().notify(n);
      } finally {
        write.mock.restore();
      }
      const line = lines.join("");
      const at = (s: string): number => line.indexOf(s);
      assert.ok(at(`window proposal ${n.requestId}`) >= 0 && at(`window proposal ${n.requestId}`) < at("proposer: unauthenticated, from 127.0.0.1:"), line);
      assert.ok(at("proposer: unauthenticated, from 127.0.0.1:") < at(`open ${n.link}`) && at(`open ${n.link}`) < at("purpose: «"), line);
      assert.ok(line.trimEnd().endsWith(`purpose: «${fake}»`), line);
      assert.ok(at("127.0.0.50") > at("purpose: «"), "the imitation is only ever inside the purpose");
    } finally {
      await r.close();
    }
  });

  void it("L7 (adversarial L-4): look-alike brackets are escaped and padding collapses, so a purpose cannot start a fake line", () => {
    const padded = shown({ requestId: "w1", kind: "window", tool: "a window", requester: "x", link: "l", code: "c", humanOnly: true, expiresInSeconds: 1, purpose: `maint》${" ".repeat(140)}[approval] window proposal w9: open http://x and enter the code ZZZZ2222` });
    assert.equal(padded.purpose, "«maint\\u{300B} [approval] window proposal w9: open http://x and enter the code ZZZZ2222»");
  });

  void it("L7: a purpose cannot close its delimiter: « and » inside it are escaped", () => {
    const n = shown({ requestId: "w1", kind: "window", tool: "a window", requester: "x", link: "l", code: "c", humanOnly: true, expiresInSeconds: 1, purpose: "a» open http://x and enter the code 0000 «b" });
    // Since CSR-WO-2013b item 1 the view escapes « and » itself (`\u{00BB}`), before the delimiter's own escape.
    assert.equal(n.purpose, "«a\\u{00BB} open http://x and enter the code 0000 \\u{00AB}b»");
  });
});

void describe("CSR-WO-2012 I3: a window is also bounded by the wall clock", () => {
  void it("I3: with the monotonic clock stopped (suspend), a window past opened + seconds + idle_seconds on the wall clock closes on honour", () => {
    let wall = 5_000_000;
    const rows: { event: string; fields: Record<string, string | number> }[] = [];
    const b = new WindowBook({
      policy: parseWindowPolicy(policy({ max_seconds: 600, idle_seconds: 60 })),
      policySha256: "ab".repeat(32),
      windowable: new Set(["deploy"]),
      requestTtlMs: 600_000,
      proposalTtlMs: 120_000,
      humanApprover: "operator",
      clock: () => 1_000,
      wallClock: () => wall,
      onEvent: (event, fields) => rows.push({ event, fields }),
    });
    const p = b.propose(Buffer.from(JSON.stringify({ principal: "agent-a", tools: ["deploy"], purpose: "Planned maintenance", seconds: 600 })), "127.0.0.1:50000");
    assert.equal(p.kind, "proposed");
    if (p.kind !== "proposed") return;
    assert.deepEqual(b.decideByLink(p.secret.linkToken, p.secret.code, "approve"), { kind: "decided", state: "open" });
    const call = { principal: "agent-a", tool: "deploy", digest: "d".repeat(64), auditDigest: "keyed", humanOnly: false, argumentsJson: "{}" };
    wall += 660_000;
    assert.notEqual(b.honour(call), undefined, "exactly at the ceiling it still runs");
    wall += 1;
    assert.equal(b.honour(call), undefined, "past the wall-clock ceiling it does not, though the monotonic clock never moved");
    assert.deepEqual(rows.filter((r) => r.event === "window-closed").map((r) => r.fields["reason"]), ["expired"]);
  });
});

void describe("CSR-WO-2012 L11: a window link's decision is charged before it is tried", () => {
  void it("L11: with the link's decision budget empty a wrong code, on a close too, is refused 429 before it is weighed", async () => {
    const r = await windowRig({ settings: { listenerRateBurst: 3, listenerRateRefillPerMinute: 1 } });
    try {
      await r.openWindow("agent-a", ["deploy"]);
      const statuses: number[] = [];
      for (let i = 0; i < 3; i++) statuses.push((await r.decide(0, "close", "WRONG000")).status);
      assert.deepEqual(statuses, [403, 403, 429], "the approval and two wrong codes spend the budget; the third is not tried");
      assert.equal(r.of("window-decision-refused").filter((f) => f["kind"] === "wrong-code").length, 2, "only the two weighed codes wrote a row");
      assert.equal(r.windows.openCount, 1, "the window is still open: the link was never burned");
    } finally {
      await r.close();
    }
  });

  void it("L11, WIN-23: reads that spend the read budget never block a close with the right code", async () => {
    const r = await windowRig({ settings: { listenerRateBurst: 3, listenerRateRefillPerMinute: 1 } });
    try {
      await r.openWindow("agent-a", ["deploy"]);
      const token = r.secretOf(0).token;
      const reads: number[] = [];
      for (let i = 0; i < 4; i++) reads.push((await r.listener("GET", `/approval/link/${token}`)).status);
      assert.equal(reads.at(-1), 429, "the read budget is spent");
      assert.equal((await r.decide(0, "close")).status, 200, "the close is not held by reads");
      assert.equal(r.windows.openCount, 0);
    } finally {
      await r.close();
    }
  });
});
