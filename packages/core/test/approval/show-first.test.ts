// CSR-WO-2017 §1.5 (approval/RULES.md APR-38): on the confirm-URL, a decision is refused until that link's `show`
// was served, so APR-17's "sees the whole call or decides nothing" is true of what happened. The refusal is by name,
// spends nothing, is not a wrong code, and the decision's row records that the show preceded it.

import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { ApprovalBook, MAX_WRONG_CODES } from "../../src/approval/book.ts";
import { rig } from "./harness.ts";

const pastes: string[] = [];
after(() => {
  console.log(pastes.join("\n"));
});
const tokenOf = (link: string): string => link.split("/").pop() ?? "";

void describe("CSR-WO-2017 §1.5: the confirm-URL decides only after show (APR-38)", () => {
  void it("APR-38: a decision before the show is refused not-shown, spends nothing and is no wrong code; after the show it decides, and its row says so", async () => {
    const r = await rig();
    try {
      await r.call("alice", "deploy", "prod");
      const n = r.notifier.sent[0];
      assert.ok(n !== undefined);
      const post = (decision: string): ReturnType<typeof r.listener> => r.listener("POST", `/approval/link/${tokenOf(n.link)}`, { body: { code: n.code, decision } });
      // More refusals than the wrong codes that burn a link: none counts as one.
      for (let i = 0; i <= MAX_WRONG_CODES; i++) {
        const early = await post(i % 2 === 0 ? "approve" : "decline");
        assert.deepEqual([early.status, early.json], [409, { error: "not-shown" }], `decision ${String(i + 1)} before the show`);
      }
      const refused = r.of("approval-decision-refused");
      assert.equal(refused.length, MAX_WRONG_CODES + 1, "one row each");
      assert.ok(refused.every((f) => f["kind"] === "not-shown" && f["via"] === "human"), JSON.stringify(refused));
      assert.equal((await post("show")).status, 200, "the whole call, with the code");
      const decided = await post("approve");
      assert.deepEqual([decided.status, decided.json], [200, { decided: "approve" }], "the link was neither spent nor burned");
      const approved = r.of("approval-approved");
      assert.equal(approved.length, 1);
      assert.equal(approved[0]?.["shown"], 1, "the decision's row records that the show preceded it");
      assert.equal(approved[0]?.["via"], "human");
      pastes.push(`SHOW-FIRST ${String(MAX_WRONG_CODES + 1)} decisions before the show → 409 not-shown, one row each, the link live; show → 200; approve → ${String(decided.status)}, approval-approved ${JSON.stringify(approved[0])}`);
    } finally {
      await r.close();
    }
  });

  void it("APR-38: a wrong code before the show still counts, and five burn the link", async () => {
    const r = await rig();
    try {
      await r.call("alice", "deploy", "prod");
      const n = r.notifier.sent[0];
      assert.ok(n !== undefined);
      for (let i = 0; i < MAX_WRONG_CODES; i++) assert.equal((await r.listener("POST", `/approval/link/${tokenOf(n.link)}`, { body: { code: "WRONGCOD", decision: "approve" } })).status, 403);
      const burned = await r.listener("POST", `/approval/link/${tokenOf(n.link)}`, { body: { code: n.code, decision: "show" } });
      assert.deepEqual([burned.status, burned.json], [410, { error: "link-burned" }]);
    } finally {
      await r.close();
    }
  });

  void it("APR-38: a delegated approver's view already carries the call, so its decision needs no show", async () => {
    const r = await rig();
    try {
      await r.call("alice", "deploy", "prod");
      const id = r.notifier.sent[0]?.requestId ?? "";
      const decided = await r.listener("POST", `/approval/requests/${id}`, { bearer: "approver:bob", body: { decision: "approve" } });
      assert.equal(decided.status, 200);
      assert.ok(!("shown" in (r.of("approval-approved")[0] ?? {})), "no shown field on a delegated decision");
    } finally {
      await r.close();
    }
  });

  void it("APR-38: a show whose view cannot be built is not counted, so the decision after it is still refused", () => {
    const b = new ApprovalBook({ requestTtlMs: 60_000, grantTtlMs: 60_000, maxPending: 10, maxPendingPerPrincipal: 3, clock: () => 1_000, onEvent: () => undefined, secrets: { id: () => "req-1", linkToken: () => "link-1", code: () => "CODE0001" } });
    // Not a call the transport writes: its shape cannot be stated (APR-36), so no view of it goes out.
    b.open({ principal: "alice", tool: "deploy", digest: "d", auditDigest: "hmac-sha256:k:x", humanOnly: false, argumentsJson: '{"bogus":1}' });
    assert.throws(() => b.showByLink("link-1", "CODE0001", "operator"));
    assert.deepEqual(b.decideByLink("link-1", "CODE0001", "approve", "operator"), { kind: "refused", reason: "not-shown" });
  });
});
