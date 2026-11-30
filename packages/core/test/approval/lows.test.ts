// CSR-WO-2012: the red team's lows on approval (approval/RULES.md). Each test is one item's repro or new
// behaviour, failing on 0840823 and passing after. Every address is loopback.

import assert from "node:assert/strict";
import { request } from "node:http";
import { describe, it } from "node:test";

import { ApprovalConfigError, approvalFromEnv } from "../../src/approval/settings.ts";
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

/** A raw request to the approval listener, which may carry a header twice. */
function raw(url: string, method: string, headers: Record<string, string | string[]>): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

void describe("CSR-WO-2012 L10: a duplicate Authorization on the approval listener", () => {
  void it("L10: two Authorization headers are a 400, as on the main listener, and counted", async () => {
    const r = await rig();
    try {
      const url = `${r.t.approvalUrl ?? ""}/approval/requests/req-unknown`;
      const twice = await raw(url, "GET", { authorization: ["Bearer approver:alice", "Bearer approver:bob"] });
      assert.deepEqual([twice.status, JSON.parse(twice.body)], [400, { error: "duplicate-authorization" }]);
      r.service.flushUnauthenticated();
      assert.equal(r.of("approval-unauthenticated-burst")[0]?.["count"], 1);
      const once = await raw(url, "GET", { authorization: "Bearer approver:alice" });
      assert.equal(once.status, 404, "one header is read as before");
    } finally {
      await r.close();
    }
  });
});

void describe("CSR-WO-2012 L9: the public URL", () => {
  void it("L9: an http APPROVAL_PUBLIC_URL is refused unless its host is loopback; https is accepted anywhere", () => {
    for (const ok of ["http://127.0.0.1:3031", "http://127.9.8.7", "http://[::1]:3031/base", "http://localhost:3031", "https://approve.example.invalid/base"]) assert.equal(approvalFromEnv({ APPROVAL_PUBLIC_URL: ok }).publicUrl, ok.replace(/\/+$/, ""), ok);
    for (const bad of ["http://approve.example.invalid", "http://localhost.example.invalid", "http://127.0.0.1.example.invalid", "http://[::2]"]) {
      assert.throws(() => approvalFromEnv({ APPROVAL_PUBLIC_URL: bad }), (err: unknown) => err instanceof ApprovalConfigError && /must be https unless its host is loopback/.test(err.message), bad);
    }
  });
});
