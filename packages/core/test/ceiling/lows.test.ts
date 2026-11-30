// CSR-WO-2012: the red team's lows on the ceiling (ceiling/RULES.md). Each test is one item's repro or new
// behaviour, failing on 0840823 and passing after. Every address is loopback.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MAX_POLICY_SECONDS, parseWindowPolicy, WindowPolicyError } from "../../src/ceiling/policy.ts";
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
