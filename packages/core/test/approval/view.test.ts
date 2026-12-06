// CSR-WO-2013 §1.3 (approval/RULES.md APR-32; -2005 red team F6): the approver's view escapes the blank
// look-alikes and marks the letters a word borrows from another script. Shown through the helper, on the
// approval listener's pages (the link and a delegated approver), and in both notifiers (APR-19's paths).
// Plain ASCII text is byte for byte unchanged.

import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it, mock } from "node:test";

import { ApprovalBook } from "../../src/approval/book.ts";
import { type Notification, StderrNotifier, WebhookNotifier } from "../../src/approval/notifier.ts";
import { SCRIPTS, visible } from "../../src/approval/visible.ts";
import { approvalOf, rig } from "./harness.ts";

const hex = (cp: number): string => cp.toString(16).toUpperCase().padStart(4, "0");
const tokenOf = (link: string): string => link.split("/").pop() ?? "";

/** Every space separator but U+0020, from the Unicode this Node carries, and the two §0 Q3 found blank. */
const BLANKS: readonly number[] = [...Array.from({ length: 0x110000 }, (_, cp) => cp).filter((cp) => cp !== 0x20 && /^\p{Zs}$/u.test(String.fromCodePoint(cp))), 0x2800, 0xfffc];

/** Each mixed-script case APR-32 names, and how it is shown. */
const MIXED: readonly (readonly [string, string, string])[] = [
  ["a Cyrillic а (U+0430) in a Latin word", "\u0430dmin", "\\u{0430}dmin"],
  ["two Cyrillic letters in a Latin word", "p\u0430yp\u0430l", "p\\u{0430}yp\\u{0430}l"],
  ["a tie of two scripts: every letter outside Latin", "ab\u0430\u0431", "ab\\u{0430}\\u{0431}"],
  ["a Latin letter in a Cyrillic word: the word's own script is Cyrillic", "\u0434\u0430\u043Dn\u044B\u0435", "\u0434\u0430\u043D\\u{006E}\u044B\u0435"],
  ["a combining mark does not split the word", "\u0430\u0301dmin", "\\u{0430}\u0301dmin"],
  ["a zero-width joiner does not split the word, and is escaped itself", "a\u200D\u0430dmin", "a\\u{200D}\\u{0430}dmin"],
];

/** Single-script words that stay as they are. */
const UNCHANGED: readonly string[] = ["café", "данные", "Ελλάδα", "日本語", "naïve façade", "x2 y3"];

const TEXT_WITH_EACH = `pay${String.fromCodePoint(...BLANKS)} to \u0430dmin and p\u0430yp\u0430l`;

void describe("APR-32: blank look-alikes and mixed-script words (CSR-WO-2013 §1.3)", () => {
  void it("APR-32: every space separator but U+0020, U+2800 and U+FFFC is shown as a visible escape", () => {
    assert.ok(BLANKS.length >= 18, `the separators found: ${String(BLANKS.length)}`);
    for (const cp of BLANKS) assert.equal(visible(`a${String.fromCodePoint(cp)}b`), `a\\u{${hex(cp)}}b`, `U+${hex(cp)}`);
  });

  void it("APR-32: a letter from outside its word's script is shown as a visible escape; single-script words are unchanged", () => {
    for (const [name, text, shown] of MIXED) assert.equal(visible(text), shown, name);
    for (const text of UNCHANGED) assert.equal(visible(text), text, text);
  });

  void it("APR-32: a compatibility form of a letter or digit is shown as a visible escape (-2013 adversarial 2)", () => {
    const cp = String.fromCodePoint;
    // Mathematical monospace a, fullwidth p and a, script small l, the Kelvin sign, Roman numeral fifty, superscript two.
    const cases: readonly (readonly [string, string])[] = [
      [`p${cp(0x1d68a)}ypal`, "p\\u{1D68A}ypal"],
      [`${cp(0xff50, 0xff41)}ypal`, "\\u{FF50}\\u{FF41}ypal"],
      [`pay${cp(0x2113)}al`, "pay\\u{2113}al"],
      [`${cp(0x212a)}ey`, "\\u{212A}ey"],
      [`pay${cp(0x216c)}al`, "pay\\u{216C}al"],
      [`m${cp(0xb2)}`, "m\\u{00B2}"],
    ];
    for (const [text, shown] of cases) assert.equal(visible(text), shown, shown);
  });

  void it("APR-32: private-use and unassigned code points are shown as visible escapes, and do not split a word (-2013 adversarial 3)", () => {
    const cp = String.fromCodePoint;
    assert.equal(visible(`${cp(0x430, 0xe000)}dmin`), "\\u{0430}\\u{E000}dmin");
    assert.equal(visible(`${cp(0x430, 0x378)}dmin`), "\\u{0430}\\u{0378}dmin", "U+0378 is unassigned");
  });

  void it("APR-32: an escaped blank between letters does not split the word, so a borrowed letter beside it is marked (-2013 adversarial 3)", () => {
    const cp = String.fromCodePoint;
    assert.equal(visible(`${cp(0x430, 0xa0)}dmin`), "\\u{0430}\\u{00A0}dmin");
    assert.equal(visible(`${cp(0x430, 0x2800)}dmin`), "\\u{0430}\\u{2800}dmin");
  });

  void it("APR-32: a JSON escape between two single-script words does not join them into one mixed word", () => {
    const cyrillic = String.fromCodePoint(0x434, 0x430, 0x43d, 0x43d, 0x44b, 0x435);
    for (const sep of ["\n", "\t", '"']) {
      const json = JSON.stringify({ note: `${cyrillic}${sep}world` });
      assert.equal(visible(json), json.replaceAll("\\", "\\u{005C}"), JSON.stringify(sep));
    }
  });

  void it("APR-29 amended: a backslash look-alike is shown as a visible escape, so it cannot pass for one the helper wrote (-2013 adversarial 8)", () => {
    for (const code of [0xff3c, 0xfe68, 0x2216, 0x29f5, 0x29f9, 0x2572]) {
      assert.equal(visible(`${String.fromCodePoint(code)}u{0430}`), `\\u{${hex(code)}}u{0430}`, `U+${hex(code)}`);
    }
  });

  void it("APR-32: plain ASCII text is byte for byte unchanged", () => {
    const printable = Array.from({ length: 0x5f }, (_, i) => String.fromCharCode(0x20 + i))
      .filter((c) => c !== "\\")
      .join("");
    assert.equal(visible(printable), printable);
    const call = '{"target":"prod-eu-1","note":"deploy v1.2.3 at 10:00, then run `make check` ~ ok?"}';
    assert.equal(visible(call), call);
  });

  void it("the script list is complete for this Node: every code point with a script matches one listed", () => {
    const listed = new RegExp(`^[${SCRIPTS.map((s) => `\\p{scx=${s}}`).join("")}]$`, "u");
    const noScript = /^[\p{scx=Zyyy}\p{scx=Zinh}\p{sc=Zzzz}]$/u;
    const missed: string[] = [];
    for (let cp = 0; cp < 0x110000; cp++) {
      const c = String.fromCodePoint(cp);
      if (!listed.test(c) && !noScript.test(c)) missed.push(`U+${hex(cp)}`);
    }
    assert.deepEqual(missed.slice(0, 20), []);
  });

  void it("APR-32: shown escaped on the listener's pages, by link and to a delegated approver, never raw", async () => {
    const r = await rig();
    try {
      const pending = approvalOf(await r.call("alice", "deploy", TEXT_WITH_EACH));
      assert.equal(pending.status, "pending");
      const n = r.notifier.sent[0];
      assert.ok(n !== undefined);
      const byLink = await r.listener("POST", `/approval/link/${tokenOf(n.link)}`, { body: { code: n.code, decision: "show" } });
      const byId = await r.listener("GET", `/approval/requests/${pending.requestId ?? ""}`, { bearer: "approver:bob" });
      for (const [label, res] of [["link", byLink], ["delegated", byId]] as const) {
        assert.equal(res.status, 200, label);
        const shown = (res.json as { request: { arguments: string } }).request.arguments;
        for (const cp of BLANKS) assert.ok(shown.includes(`\\u{${hex(cp)}}`), `${label}: U+${hex(cp)} shown`);
        assert.ok(shown.includes("\\u{0430}dmin") && shown.includes("p\\u{0430}yp\\u{0430}l"), `${label}: the borrowed letters shown`);
        assert.equal(/[\u0430\u00A0\u2800\uFFFC\u3000]/u.test(res.text), false, `${label}: none raw in the response`);
      }
    } finally {
      await r.close();
    }
  });

  void it("APR-32: the requester is shown escaped in the book's view", () => {
    let n = 0;
    const book = new ApprovalBook({ requestTtlMs: 60_000, grantTtlMs: 60_000, maxPending: 10, maxPendingPerPrincipal: 3, clock: () => 1_000, onEvent: () => undefined, secrets: { id: () => `req-${String(++n)}`, linkToken: () => `link-${String(n)}`, code: () => "CODE0000" } });
    const o = book.open({ principal: "\u0430lice\u00A0", tool: "deploy", digest: "d", auditDigest: "hmac-sha256:k:x", humanOnly: false, argumentsJson: "{}" });
    assert.equal(o.kind, "pending");
    assert.equal(book.describe(o.kind === "pending" ? o.id : "")?.requester, "\\u{0430}lice\\u{00A0}");
  });

  const notice: Notification = Object.freeze({ requestId: "req-1", tool: "deploy\u2800", requester: "\u0430dmin\u3000ops", link: "http://127.0.0.1:3031/approval/link/link-1", code: "CODE0001", humanOnly: false, expiresInSeconds: 600 });

  void it("APR-32: the stderr notifier shows the requester and the tool escaped", async () => {
    const written: string[] = [];
    const write = mock.method(process.stderr, "write", (chunk: string | Uint8Array): boolean => {
      written.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return true;
    });
    try {
      await new StderrNotifier().notify(notice);
    } finally {
      write.mock.restore();
    }
    const out = written.join("");
    assert.ok(out.includes("\\u{0430}dmin\\u{3000}ops"), out);
    assert.ok(out.includes("deploy\\u{2800}"), out);
  });

  void it("APR-32: the webhook body carries the requester and the tool escaped", async () => {
    let body = "";
    const server = createHttpServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        body = Buffer.concat(chunks).toString("utf8");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      await new WebhookNotifier(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}/hook`).notify(notice);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    const sent = JSON.parse(body) as Notification;
    assert.equal(sent.requester, "\\u{0430}dmin\\u{3000}ops");
    assert.equal(sent.tool, "deploy\\u{2800}");
  });
});
