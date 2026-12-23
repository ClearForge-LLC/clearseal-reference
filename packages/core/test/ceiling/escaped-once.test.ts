// CSR-WO-2013c item 1 (the external red team's N5; approval/RULES.md APR-19, APR-29): each field of a window
// notification is escaped exactly once on every path. The notification is built from the proposal as made, and
// the notifier escapes it. Escaping the window's view a second time would show U+202E as `\u{005C}u{202E}`,
// which APR-29 tells the approver to read as a backslash the proposer typed.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it, mock } from "node:test";
import process from "node:process";

import { type Notification, StderrNotifier, WebhookNotifier } from "../../src/approval/notifier.ts";
import { POLICY, windowRig } from "./harness.ts";

const RLO = String.fromCodePoint(0x202e);
const ONCE = "\\u{202E}";
const TWICE = "\\u{005C}u{202E}";

/** What the stderr notifier writes for this notification. */
async function stderrOf(n: Notification): Promise<string> {
  const written: string[] = [];
  const write = mock.method(process.stderr, "write", (chunk: string | Uint8Array): boolean => {
    written.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  });
  try {
    await new StderrNotifier().notify(n);
  } finally {
    write.mock.restore();
  }
  return written.join("");
}

/** The body the webhook notifier posts for this notification, received on a loopback server. */
async function webhookBodyOf(n: Notification): Promise<string> {
  let body = "";
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      body = Buffer.concat(chunks).toString("utf8");
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await new WebhookNotifier(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}/hook`).notify(n);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  return body;
}

void describe("CSR-WO-2013c item 1: a window notification is escaped exactly once on every path", () => {
  void it("N5: a U+202E in the principal and in the purpose reaches stderr and the webhook escaped once, never escaped twice", async () => {
    const principal = `agent-${RLO}x`;
    const r = await windowRig({ policy: Object.freeze({ ...POLICY, principals: Object.freeze([...POLICY.principals, principal]) }) });
    try {
      const p = await r.propose({ principal, tools: ["deploy"], purpose: `maintenance ${RLO} tonight`, seconds: 600 });
      assert.equal(p.status, 202, p.text);
      await new Promise((resolve) => setImmediate(resolve));
      const n = r.notifier.sent[0];
      assert.ok(n !== undefined && n.kind === "window");
      const line = await stderrOf(n);
      const body = await webhookBodyOf(n);
      const sent = JSON.parse(body) as Notification;
      for (const [label, text] of [
        ["stderr", line],
        ["webhook tool", sent.tool],
        ["webhook purpose", sent.purpose ?? ""],
      ] as const) {
        assert.ok(text.includes(ONCE), `${label}: ${text}`);
        assert.equal(text.includes(TWICE), false, `${label} is escaped twice: ${text}`);
        assert.equal(text.includes(RLO), false, `${label}: raw U+202E`);
      }
      assert.ok(line.includes(`agent-${ONCE}x`) && line.includes(`maintenance ${ONCE} tonight`), line);
    } finally {
      await r.close();
    }
  });
});
