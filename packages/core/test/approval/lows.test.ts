// CSR-WO-2012: the red team's lows on approval (approval/RULES.md). Each test is one item's repro or new
// behaviour, failing on 0840823 and passing after. Every address is loopback.

import assert from "node:assert/strict";
import dns from "node:dns";
import { createServer as createHttpServer, request } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { describe, it, mock } from "node:test";
import process from "node:process";

import { type Notification, NotifyError, WebhookNotifier } from "../../src/approval/notifier.ts";
import { ApprovalConfigError, approvalFromEnv } from "../../src/approval/settings.ts";
import { selfSigned } from "../auth/cert.ts";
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

void describe("CSR-WO-2012 L9: a live link's GET says less", () => {
  void it("L9: GET on a live link shows the arguments' digest and size, never the arguments; the code shows them and decides nothing", async () => {
    const r = await rig();
    try {
      const secret = "target-with-a-secret-looking-value";
      assert.equal(approvalOf(await r.call("agent-1", "deploy", secret)).status, "pending");
      const n = r.notifier.sent[0];
      if (n === undefined) throw new Error("no notification");
      const token = n.link.split("/").pop() ?? "";
      const read = await r.listener("GET", `/approval/link/${token}`);
      assert.equal(read.status, 200);
      assert.doesNotMatch(read.text, new RegExp(secret), "the GET never carries the arguments");
      const brief = (read.json as { request: Record<string, unknown> }).request;
      assert.equal(brief["arguments"], undefined);
      assert.match(String(brief["argumentsDigest"]), /^hmac-sha256:/, "the keyed digest the audit carries, never an unkeyed one a link holder could brute-force");
      assert.ok(Number(brief["argumentsBytes"]) > secret.length);
      const wrong = await r.listener("POST", `/approval/link/${token}`, { body: { code: "WRONG000", decision: "show" } });
      assert.equal(wrong.status, 403);
      assert.doesNotMatch(wrong.text, new RegExp(secret));
      const full = await r.listener("POST", `/approval/link/${token}`, { body: { code: n.code, decision: "show" } });
      assert.equal(full.status, 200);
      assert.match(full.text, new RegExp(secret), "with the code, the whole call");
      assert.equal((await r.listener("POST", `/approval/link/${token}`, { body: { code: n.code, decision: "approve" } })).status, 200, "reading spent nothing: the link still decides");
    } finally {
      await r.close();
    }
  });
});

const NOTE: Notification = { requestId: "req-1", tool: "deploy", requester: "agent-1", link: "https://approve.example.invalid/approval/link/x", code: "CODE0000", humanOnly: false, expiresInSeconds: 60 };

void describe("CSR-WO-2012 L9: the webhook's TLS is verified explicitly", () => {
  void it("L9: with NODE_TLS_REJECT_UNAUTHORIZED=0 in the environment, a webhook on an untrusted certificate is still refused", async () => {
    const cert = selfSigned();
    const server = createHttpsServer({ key: cert.keyPem, cert: cert.certPem }, (_req, res) => res.end("ok"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const before = process.env["NODE_TLS_REJECT_UNAUTHORIZED"];
    const warn = process.emitWarning.bind(process);
    process.emitWarning = () => undefined;
    process.env["NODE_TLS_REJECT_UNAUTHORIZED"] = "0";
    try {
      await assert.rejects(new WebhookNotifier(`https://127.0.0.1:${String((server.address() as AddressInfo).port)}/hook`).notify(NOTE), (err: unknown) => err instanceof NotifyError && err.message === "unreachable");
    } finally {
      if (before === undefined) delete process.env["NODE_TLS_REJECT_UNAUTHORIZED"];
      else process.env["NODE_TLS_REJECT_UNAUTHORIZED"] = before;
      process.emitWarning = warn;
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

void describe("CSR-WO-2012 L12: the delivery connects to the checked address", () => {
  // Only addresses every OS has: the target on 127.0.0.1 and a decoy on ::1, on the same port. The guard's
  // lookup gave 127.0.0.1 (the checked address the delivery is handed); any later lookup of the name, which
  // is Node's dns.lookup unless the delivery is pinned, answers with the decoy.
  void it("L12: pinned to the checked address, a delivery connects there, not to wherever the name resolves, and keeps the name in Host", async () => {
    const reached = { target: "", decoy: "" };
    const target = createHttpServer((req, res) => {
      reached.target = req.headers.host ?? "";
      req.resume();
      res.end("ok");
    });
    const decoy = createHttpServer((req, res) => {
      reached.decoy = req.headers.host ?? "";
      req.resume();
      res.end("ok");
    });
    // The decoy takes the target's port on ::1; if another process holds it there, try a fresh port.
    let port = 0;
    for (let attempt = 0; attempt < 5 && port === 0; attempt++) {
      await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
      const candidate = (target.address() as AddressInfo).port;
      const bound = await new Promise<boolean>((resolve) => {
        decoy.once("error", () => resolve(false));
        decoy.listen(candidate, "::1", () => resolve(true));
      });
      if (bound) port = candidate;
      else await new Promise((resolve) => target.close(resolve));
    }
    assert.notEqual(port, 0, "a port free on both 127.0.0.1 and ::1");
    const laterLookups = mock.method(dns, "lookup", (_name: string, options: unknown, callback?: unknown) => {
      const done = (typeof options === "function" ? options : callback) as (...args: unknown[]) => void;
      if (typeof options === "object" && options !== null && (options as { all?: boolean }).all === true) done(null, [{ address: "::1", family: 6 }]);
      else done(null, "::1", 6);
    });
    try {
      const hook = new WebhookNotifier(`http://hooks.example.invalid:${String(port)}/hook`);
      await assert.doesNotReject(hook.notify(NOTE, "127.0.0.1"), "delivered");
      assert.equal(reached.decoy, "", "the name was not resolved again: the decoy it would give was never reached");
      assert.equal(reached.target, `hooks.example.invalid:${String(port)}`, "connected to the checked address, the name kept in Host");
    } finally {
      laterLookups.mock.restore();
      await new Promise((resolve) => decoy.close(resolve));
      await new Promise((resolve) => target.close(resolve));
    }
  });
});
