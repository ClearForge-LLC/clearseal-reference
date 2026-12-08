// CSR-WO-2017 §1.6 (approval/RULES.md APR-39): the approval listener refuses a browser's cross-origin request as
// the main listener does. An Origin, when present, must be the listener's own, and a POST body must be JSON, which a
// page on another origin cannot send without a CORS preflight that the listener never answers. Each check has its
// own test, and the cross-origin `text/plain` window proposal is refused whichever one stands.

import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { windowRig } from "../ceiling/harness.ts";

const pastes: string[] = [];
after(() => {
  console.log(pastes.join("\n"));
});

const PROPOSAL = JSON.stringify({ principal: "agent-a", tools: ["deploy"], purpose: "Planned maintenance", seconds: 600 });
const FOREIGN = "https://attacker.example";

void describe("CSR-WO-2017 §1.6: the approval listener refuses cross-origin browser requests (APR-39)", () => {
  void it("APR-39: an Origin that is not the listener's own is refused 403 on every route, before any work; its own is served", async () => {
    const r = await windowRig();
    try {
      const url = r.t.approvalUrl ?? "";
      const foreign = await fetch(`${url}/approval/windows`, { method: "POST", headers: { "content-type": "application/json", origin: FOREIGN }, body: PROPOSAL });
      assert.deepEqual([foreign.status, await foreign.json()], [403, { error: "origin-not-allowed" }]);
      const read = await fetch(`${url}/approval/link/anything`, { headers: { origin: FOREIGN } });
      assert.equal(read.status, 403, "a GET with a foreign Origin too");
      assert.equal(r.notifier.sent.length, 0, "nothing proposed, nobody notified");
      const own = await fetch(`${url}/approval/windows`, { method: "POST", headers: { "content-type": "application/json", origin: new URL(url).origin }, body: PROPOSAL });
      assert.equal(own.status, 202, "the listener's own origin is served");
      assert.equal(r.notifier.sent.length, 1);
      pastes.push(`CROSS-ORIGIN JSON proposal from ${FOREIGN} → ${String(foreign.status)}; a GET with it → ${String(read.status)}; from its own origin → ${String(own.status)}`);
    } finally {
      await r.t.close();
    }
  });

  void it("APR-39: a POST body that is not application/json is refused 415, before any work", async () => {
    const r = await windowRig();
    try {
      const url = r.t.approvalUrl ?? "";
      for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x"]) {
        const res = await fetch(`${url}/approval/windows`, { method: "POST", headers: { "content-type": type }, body: PROPOSAL });
        assert.deepEqual([res.status, await res.json()], [415, { error: "content-type" }], type);
      }
      assert.equal(r.notifier.sent.length, 0, "nothing proposed, nobody notified");
      const json = await fetch(`${url}/approval/windows`, { method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: PROPOSAL });
      assert.equal(json.status, 202);
    } finally {
      await r.t.close();
    }
  });

  void it("APR-39: a text/plain window proposal with a foreign Origin, as a page on another origin sends one, proposes nothing", async () => {
    const r = await windowRig();
    try {
      const res = await fetch(`${r.t.approvalUrl ?? ""}/approval/windows`, { method: "POST", headers: { "content-type": "text/plain;charset=UTF-8", origin: FOREIGN }, body: PROPOSAL });
      assert.ok(res.status === 403 || res.status === 415, `refused: ${String(res.status)}`);
      assert.equal(r.notifier.sent.length, 0, "nobody notified");
      assert.deepEqual(r.of("window-requested"), [], "no proposal");
      pastes.push(`CROSS-ORIGIN text/plain proposal from ${FOREIGN} → ${String(res.status)}, nothing proposed`);
    } finally {
      await r.t.close();
    }
  });
});
