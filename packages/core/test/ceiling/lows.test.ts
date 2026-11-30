// CSR-WO-2012: the red team's lows on the ceiling (ceiling/RULES.md). Each test is one item's repro or new
// behaviour, failing on 0840823 and passing after. Every address is loopback.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MAX_POLICY_SECONDS, parseWindowPolicy, WindowPolicyError } from "../../src/ceiling/policy.ts";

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
