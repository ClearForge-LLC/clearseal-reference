// CSR-WO-2012: the red team's lows on approval (approval/RULES.md). Each test is one item's repro or new
// behaviour, failing on 0840823 and passing after. Every address is loopback.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { approvalOf, rig } from "./harness.ts";

void describe("CSR-WO-2012 §1.21: the capacity next step", () => {
  void it("§1.21: a call refused at the live-record bound tells the caller the node is at capacity and to try later", async () => {
    const r = await rig({ settings: { maxPending: 1 } });
    try {
      assert.equal(approvalOf(await r.call("agent-1", "deploy", "a")).status, "pending");
      const refused = await r.call("agent-2", "deploy", "b");
      assert.equal(approvalOf(refused).status, "capacity");
      assert.match(refused.text, /The node is at its approval capacity; try again later\./);
    } finally {
      await r.close();
    }
  });
});
