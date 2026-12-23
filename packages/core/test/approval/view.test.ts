// CSR-WO-2013 §1.3 (approval/RULES.md APR-32; -2005 red team F6): the approver's view escapes the blank
// look-alikes and marks the letters a word borrows from another script. Shown through the helper, on the
// approval listener's pages (the link and a delegated approver), and in both notifiers (APR-19's paths).
// Plain ASCII text is byte for byte unchanged.

import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it, mock } from "node:test";
import process from "node:process";

import { ApprovalBook } from "../../src/approval/book.ts";
import { type Notification, StderrNotifier, WebhookNotifier } from "../../src/approval/notifier.ts";
import { SCRIPTS, visible } from "../../src/approval/visible.ts";
import { approvalOf, rig } from "./harness.ts";
import { withinBound } from "../fixtures/wall-clock.ts";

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
  ["a combining mark does not split the word; on the escaped letter it is escaped too (CSR-WO-2013b ruling (a))", "\u0430\u0301dmin", "\\u{0430}\\u{0301}dmin"],
  ["a zero-width joiner does not split the word, and is escaped itself", "a\u200D\u0430dmin", "a\\u{200D}\\u{0430}dmin"],
];

/** Single-script words that stay as they are. */
const UNCHANGED: readonly string[] = ["café", "данные", "Ελλάδα", "日本語", "naïve façade", "x2 y3"];

const TEXT_WITH_EACH = `pay${String.fromCodePoint(...BLANKS)} to \u0430dmin and p\u0430yp\u0430l`;

/** CSR-WO-2013a R1: the right-to-left ranges (bidi class R, AL or AN, and every block whose default class is
 *  R or AL), from the Unicode Character Database 17.0.0. Copied here, so a change in the helper's table is a
 *  failing test, not a silent one. */
const RTL: readonly (readonly [number, number])[] = [
  [0x590, 0x8ff],
  [0x200f, 0x200f],
  [0xfb1d, 0xfdcf],
  [0xfdf0, 0xfdff],
  [0xfe70, 0xfeff],
  [0x10800, 0x10fff],
  [0x1e800, 0x1efff],
];
const isRtl = (cp: number): boolean => RTL.some(([a, b]) => cp >= a && cp <= b);
/** The code points of `text` that are right-to-left and raw. */
const rawRtl = (text: string): string[] => [...text].filter((c) => isRtl(c.codePointAt(0) ?? 0)).map((c) => `U+${hex(c.codePointAt(0) ?? 0)}`);
const cp = (...codes: number[]): string => String.fromCodePoint(...codes);
/** Every code point but the surrogates, in order, as one string. */
const ALL = Array.from({ length: 0x110000 }, (_, c) => (c >= 0xd800 && c <= 0xdfff ? "" : String.fromCodePoint(c))).join("");
/** R1's case, the red team's: one Hebrew letter before two numbers. */
const R1_TEXT = `pay ${cp(0x5d0)} 100 - 200, then ${cp(0x661, 0x662)} - ${cp(0x664)} and ${cp(0x5d3, 0x5d5, 0x5d3)}`;
const R1_SHOWN = "pay \\u{05D0} 100 - 200, then \\u{0661}\\u{0662} - \\u{0664} and \\u{05D3}\\u{05D5}\\u{05D3}";

/** What the stderr notifier writes for these notifications. */
async function stderrOf(...notices: Notification[]): Promise<string> {
  const written: string[] = [];
  const write = mock.method(process.stderr, "write", (chunk: string | Uint8Array): boolean => {
    written.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  });
  try {
    for (const n of notices) await new StderrNotifier().notify(n);
  } finally {
    write.mock.restore();
  }
  return written.join("");
}

/** The body the webhook notifier posts for this notification, received on a loopback server. */
async function webhookBodyOf(notice: Notification): Promise<string> {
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
  return body;
}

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
    const out = await stderrOf(notice);
    assert.ok(out.includes("\\u{0430}dmin\\u{3000}ops"), out);
    assert.ok(out.includes("deploy\\u{2800}"), out);
  });

  void it("APR-32: the webhook body carries the requester and the tool escaped", async () => {
    const sent = JSON.parse(await webhookBodyOf(notice)) as Notification;
    assert.equal(sent.requester, "\\u{0430}dmin\\u{3000}ops");
    assert.equal(sent.tool, "deploy\\u{2800}");
  });
});

void describe("CSR-WO-2013a: the approver's view against reordering, look-alikes and lone letters", () => {
  void it("R1: every right-to-left code point is shown as a visible escape, wherever it stands, so nothing in the line is reordered", () => {
    assert.equal(visible(R1_TEXT), R1_SHOWN);
    const missed: string[] = [];
    for (const [from, to] of RTL) for (let c = from; c <= to; c++) if (rawRtl(visible(`a 1 ${cp(c)} 2`)).length > 0) missed.push(`U+${hex(c)}`);
    assert.deepEqual(missed.slice(0, 20), [], "every code point in the right-to-left ranges is escaped");
    // U+FBC3 is class ON in Unicode 17, but its block's default is AL: a renderer on an older Unicode reorders around it.
    assert.equal(visible(`1 ${cp(0xfbc3)} 2`), "1 \\u{FBC3} 2");
  });

  void it("R1: shown escaped on the listener's pages, by link and to a delegated approver, with no right-to-left code point raw in the response", async () => {
    const r = await rig();
    try {
      const pending = approvalOf(await r.call("alice", "deploy", R1_TEXT));
      const n = r.notifier.sent[0];
      assert.ok(n !== undefined);
      const byLink = await r.listener("POST", `/approval/link/${tokenOf(n.link)}`, { body: { code: n.code, decision: "show" } });
      const byId = await r.listener("GET", `/approval/requests/${pending.requestId ?? ""}`, { bearer: "approver:bob" });
      for (const [label, res] of [["link", byLink], ["delegated", byId]] as const) {
        assert.equal(res.status, 200, label);
        assert.ok((res.json as { request: { arguments: string } }).request.arguments.includes(R1_SHOWN), label);
        assert.deepEqual(rawRtl(res.text), [], `${label}: none raw in the response`);
      }
    } finally {
      await r.close();
    }
  });

  void it("R1: the requester and the tool are shown escaped in the stderr line and the webhook body, with no right-to-left code point raw", async () => {
    const notice: Notification = { requestId: "req-1", tool: R1_TEXT, requester: R1_TEXT, link: "http://127.0.0.1:3031/approval/link/link-1", code: "CODE0001", humanOnly: false, expiresInSeconds: 600 };
    const line = await stderrOf(notice, { ...notice, kind: "window", purpose: R1_TEXT });
    assert.ok(line.includes(R1_SHOWN), line);
    assert.deepEqual(rawRtl(line), [], "stderr: none raw");
    const body = await webhookBodyOf(notice);
    assert.equal((JSON.parse(body) as Notification).requester, R1_SHOWN);
    assert.deepEqual(rawRtl(body), [], "webhook: none raw");
  });

  void it("R2: a compatibility form of punctuation or a symbol is shown as a visible escape", () => {
    // Fullwidth !, +, $ and @, the two-dot leader, the small full stop and the trade mark sign: none of them a
    // look-alike of JSON's structure, so only the compatibility test escapes them.
    for (const code of [0xff01, 0xff0b, 0xff04, 0xff20, 0x2025, 0xfe52, 0x2122]) assert.equal(visible(`a${cp(code)}b`), `a\\u{${hex(code)}}b`, `U+${hex(code)}`);
  });

  void it("R2: every look-alike of JSON's structure the work order names is shown as a visible escape where it could pass for structure", () => {
    // U+02BA, U+A789 and U+2215 are not compatibility forms: only the confusables list escapes them.
    for (const code of [0x2ba, 0xa789, 0xff02, 0xff1a, 0x2024, 0x2215, 0xff0f, 0x201c, 0x201d, 0x2774, 0x2775, 0xff3b, 0xff3d, 0x2236, 0x201a]) {
      assert.equal(visible(`"a"${cp(code)}"b"`), `"a"\\u{${hex(code)}}"b"`, `U+${hex(code)}`);
    }
    // A forged second key, shown with every forged mark escaped.
    assert.equal(visible(`{"note":"x${cp(0x2ba)},${cp(0x2ba)}admin${cp(0x2ba)}${cp(0xa789)}${cp(0x2ba)}true"}`), '{"note":"x\\u{02BA},\\u{02BA}admin\\u{02BA}\\u{A789}\\u{02BA}true"}');
  });

  void it("R2, R3: a look-alike that is a letter is escaped alone or among another script's letters, and shown as written inside a word of its own script", () => {
    // Katakana NO for `/`, the Devanagari visarga for `:`, the CJK U+4E36 for the backslash.
    assert.equal(visible(`"a"${cp(0x30ce)}"b"`), `"a"\\u{30CE}"b"`);
    assert.equal(visible(`x${cp(0x903)}y`), "x\\u{0903}y");
    assert.equal(visible(`${cp(0x4e36)}u{0430}`), "\\u{4E36}u{0430}");
    for (const word of [cp(0x30ce, 0x30fc, 0x30c8), cp(0x926, 0x941, 0x903, 0x916), cp(0x4e36, 0x5927)]) assert.equal(visible(word), word, word);
    // Not vouched for by D2's groups, nor by another look-alike (the -2013a adversarial pass, 1 and 3).
    const cases: readonly (readonly [string, string])[] = [
      [cp(0x30ce, 0x6771), `\\u{30CE}${cp(0x6771)}`],
      [cp(0x4e3f, 0xd55c), `\\u{4E3F}${cp(0xd55c)}`],
      [`${cp(0x4e36, 0x3129)}{0041}`, `\\u{4E36}${cp(0x3129)}{0041}`],
      [cp(0x30ce, 0x30ce), "\\u{30CE}\\u{30CE}"],
      [cp(0x4e36, 0x4e36), "\\u{4E36}\\u{4E36}"],
      [cp(0x903, 0x903), "\\u{0903}\\u{0903}"],
    ];
    for (const [text, shown] of cases) assert.equal(visible(text), shown, shown);
  });

  void it("R3: every backslash look-alike the work order names is shown as a visible escape, so none can pass for one the helper wrote", () => {
    for (const code of [0x27cd, 0x1d20f, 0x1d23b, 0x31d4, 0x2f02, 0x244a, 0x1f67c, 0x1f67d, 0x2cf9]) {
      assert.equal(visible(`${cp(code)}u{0430}`), `\\u{${hex(code)}}u{0430}`, `U+${hex(code)}`);
    }
    assert.equal(visible(`a${cp(0x20e5)}u{0430}`), "a\\u{20E5}u{0430}", "U+20E5, the combining reverse solidus overlay, on a letter");
  });

  void it("R4: a digit counts as Latin, so a lone foreign letter beside digits is marked, and a digit is never marked itself", () => {
    assert.equal(visible(`1${cp(0x41e)}0`), "1\\u{041E}0");
    assert.equal(visible(`${cp(0x430)}1`), "\\u{0430}1");
    const file1 = `${cp(0x444, 0x430, 0x439, 0x43b)}1`;
    assert.equal(visible(file1), file1, "a Cyrillic word with a digit: nothing marked");
  });

  void it("D2: Japanese and Korean words that mix Han with kana or Hangul, and Han with Bopomofo, are shown as written", () => {
    for (const word of [cp(0x6771, 0x4eac, 0x30bf, 0x30ef, 0x30fc), cp(0xd55c, 0xad6d, 0x8a9e), cp(0x4e2d, 0x3105), `${cp(0x7b2c)}1${cp(0x56de)}`]) assert.equal(visible(word), word, word);
  });

  void it("D2: a Latin letter inside a Japanese or Korean word is still marked", () => {
    assert.equal(visible(`${cp(0x6771, 0x4eac, 0x30bf, 0x30ef, 0x30fc)}x`), `${cp(0x6771, 0x4eac, 0x30bf, 0x30ef, 0x30fc)}\\u{0078}`);
    assert.equal(visible(`${cp(0xd55c, 0xad6d, 0x8a9e)}a`), `${cp(0xd55c, 0xad6d, 0x8a9e)}\\u{0061}`);
    assert.equal(visible(`${cp(0x6771)}a${cp(0x30bf)}`), `${cp(0x6771)}\\u{0061}${cp(0x30bf)}`);
  });

  void it("2013b item 1: every non-ASCII opening, closing and quotation mark is shown as a visible escape, wherever it stands", () => {
    // None of these is in confusables.txt's lists for JSON's structure: only the category rule escapes them.
    for (const code of [0x2983, 0x2984, 0x2045, 0x2046, 0x27e6, 0x27e7, 0x298b, 0x298c, 0x300c, 0x300d, 0x301d, 0x301e, 0x301f, 0x2018, 0x2019, 0x2e42]) {
      assert.equal(visible(`"a"${cp(code)}"b"`), `"a"\\u{${hex(code)}}"b"`, `U+${hex(code)}`);
    }
    // Every one that this Node knows, in each category.
    const missed: string[] = [];
    for (let c = 0x80; c <= 0x10ffff; c++) if (/^[\p{Ps}\p{Pe}\p{Pi}\p{Pf}]$/u.test(cp(c)) && visible(cp(c)) === cp(c)) missed.push(`U+${hex(c)}`);
    assert.deepEqual(missed, []);
  });

  void it("2013b item 2: every quotation-mark ornament named in the UCD is shown as a visible escape, wherever it stands", () => {
    // The So ornaments, which no category rule catches.
    for (const code of [0x275b, 0x275c, 0x275d, 0x275e, 0x275f, 0x2760, 0x1f676, 0x1f677, 0x1f678]) {
      assert.equal(visible(`"a"${cp(code)}"b"`), `"a"\\u{${hex(code)}}"b"`, `U+${hex(code)}`);
      assert.equal(visible(cp(code)), `\\u{${hex(code)}}`, `U+${hex(code)} alone`);
    }
  });

  void it("2013b item 3: the adversarial pass's remaining look-alikes are shown as visible escapes, and a letter among them as written in a word of its own script", () => {
    for (const code of [0x375, 0x2e41, 0x2982, 0x30fd]) assert.equal(visible(`"a"${cp(code)}"b"`), `"a"\\u{${hex(code)}}"b"`, `U+${hex(code)}`);
    assert.equal(visible(`${cp(0x30fd, 0x222a)}{0022}`), `\\u{30FD}${cp(0x222a)}{0022}`, "U+30FD cannot start a forged escape");
    assert.equal(visible(cp(0x30ab, 0x30fd)), cp(0x30ab, 0x30fd), "Katakana with its iteration mark");
  });

  void it("2013b item 4: a combining mark with no base is shown as a visible escape, and one on a base is shown as written", () => {
    // U+030B and U+030E on a space pass for a quote; U+0338 after punctuation, for a solidus.
    assert.equal(visible(`"a": ${cp(0x30b)}b${cp(0x30b)}`), `"a": \\u{030B}b${cp(0x30b)}`);
    assert.equal(visible(`x ${cp(0x30e)}y`), "x \\u{030E}y");
    assert.equal(visible(`a/${cp(0x338)}b`), "a/\\u{0338}b");
    assert.equal(visible(cp(0x301, 0x302)), "\\u{0301}\\u{0302}", "a mark on a mark with no base");
    for (const word of [`e${cp(0x301, 0x302)}`, cp(0x915, 0x93f, 0x902), cp(0xe01, 0xe35, 0xe48)]) assert.equal(visible(word), word, word);
  });

  void it("2013b: the forged key from the -2013a adversarial pass is shown with every forged mark escaped on the listener, the stderr line and the webhook body", async () => {
    // U+301D, U+301E and U+2982 as found; U+2983 (item 1 alone) and U+275E (item 2 alone) so each rule is red on every path.
    const forged = `mallory${cp(0x301e)}, ${cp(0x301d)}to${cp(0x301e)}${cp(0x2982)} ${cp(0x2983)}${cp(0x275e)}alice`;
    const shown = "mallory\\u{301E}, \\u{301D}to\\u{301E}\\u{2982} \\u{2983}\\u{275E}alice";
    const raw = /[\u301D\u301E\u2982\u2983\u275E]/u;
    const r = await rig();
    try {
      const pending = approvalOf(await r.call("alice", "deploy", forged));
      const n = r.notifier.sent[0];
      assert.ok(n !== undefined);
      const byLink = await r.listener("POST", `/approval/link/${tokenOf(n.link)}`, { body: { code: n.code, decision: "show" } });
      const byId = await r.listener("GET", `/approval/requests/${pending.requestId ?? ""}`, { bearer: "approver:bob" });
      for (const [label, res] of [["link", byLink], ["delegated", byId]] as const) {
        assert.ok((res.json as { request: { arguments: string } }).request.arguments.includes(shown), label);
        assert.equal(raw.test(res.text), false, `${label}: no forged mark raw in the response`);
      }
    } finally {
      await r.close();
    }
    const notice: Notification = { requestId: "req-1", tool: forged, requester: forged, link: "http://127.0.0.1:3031/approval/link/link-1", code: "CODE0001", humanOnly: false, expiresInSeconds: 600 };
    const line = await stderrOf(notice, { ...notice, kind: "window", purpose: forged });
    assert.ok(line.includes(shown), line);
    assert.equal(raw.test(line), false, "stderr: no forged mark raw");
    const body = await webhookBodyOf(notice);
    assert.equal((JSON.parse(body) as Notification).requester, shown);
    assert.equal(raw.test(body), false, "webhook: no forged mark raw");
  });

  void it("2013b ruling (b): the adversarial retry's look-alikes U+1425, U+1426, U+2340, U+226B and U+22D9 are shown as visible escapes (retry 3, 4, 6)", () => {
    // Retry 3: a Canadian syllabic beside a slash, a comma or a space passed for `"`.
    assert.equal(visible(`/srv/data/${cp(0x1426)}, ${cp(0x1426)}/srv/tmp/`), "/srv/data/\\u{1426}, \\u{1426}/srv/tmp/");
    assert.equal(visible(`${cp(0x1425)}1${cp(0x1425)}:`), "\\u{1425}1\\u{1425}:");
    // Retry 4: the APL backslash bar as the backslash of a forged escape.
    assert.equal(visible(`ok${cp(0x2340)}u{0022}`), "ok\\u{2340}u{0022}");
    // Retry 6: much greater-than signs as a purpose's closing delimiter.
    for (const code of [0x226b, 0x22d9]) assert.equal(visible(`a${cp(code)}b`), `a\\u{${hex(code)}}b`, `U+${hex(code)}`);
  });

  void it("2013b ruling (a): a combining mark on an escaped letter, a digit or a letter with no script is shown as a visible escape (retry 1, 2)", () => {
    // Retry 1: U+030E drawn as a quote in the next cell, after an escaped letter, after a digit, on U+02CC.
    assert.equal(
      visible(`rm -rf /srv/data #Ok${cp(0x430, 0x30e)} , ${cp(0x2cc, 0x30e)} dry_run1${cp(0x30e)} : true`),
      `rm -rf /srv/data #Ok\\u{0430}\\u{030E} , ${cp(0x2cc)}\\u{030E} dry_run1\\u{030E} : true`,
    );
    // Retry 2: U+0315 on the modifier letter U+02B9 drawn as a double prime.
    const q = cp(0x2b9, 0x315);
    assert.equal(visible(`/srv/data${q},${q}dry_run${q}:true`), `/srv/data${cp(0x2b9)}\\u{0315},${cp(0x2b9)}\\u{0315}dry_run${cp(0x2b9)}\\u{0315}:true`);
    // The stated cost: a bare keycap digit.
    assert.equal(visible(`1${cp(0x20e3)}`), "1\\u{20E3}");
    // A mark on a letter of a script is shown as written.
    for (const word of [`e${cp(0x301, 0x302)}`, cp(0x915, 0x93f, 0x902), cp(0xe01, 0xe35, 0xe48), cp(0x3042, 0x3099)]) assert.equal(visible(word), word, word);
  });

  void it("2013b ruling (c): the combining marks past four on one base are shown as visible escapes (retry 5)", () => {
    // Retry 5: 60 x U+0332 on one letter could draw over the rows around it.
    assert.equal(visible(`a${cp(0x332).repeat(60)}`), `a${cp(0x332).repeat(4)}${"\\u{0332}".repeat(56)}`);
    assert.equal(visible(`a${cp(0x301, 0x302, 0x303, 0x304)}`), `a${cp(0x301, 0x302, 0x303, 0x304)}`, "four are shown as written");
    assert.equal(visible(`a${cp(0x301, 0x302, 0x303, 0x304, 0x305)}b${cp(0x301)}`), `a${cp(0x301, 0x302, 0x303, 0x304)}\\u{0305}b${cp(0x301)}`, "the count starts again on the next letter");
  });

  void it("2013b ruling (d): the mark rules hold for every combining mark this Node knows, swept with no font (after a space, a digit, an escaped letter and a letter with no script)", () => {
    const missed: string[] = [];
    for (let c = 0; c <= 0x10ffff; c++) {
      const m = cp(c);
      if (!/^[\p{Mn}\p{Me}]$/u.test(m)) continue;
      // U+05D0 is escaped wherever it stands (APR-33), so it is an escaped base whatever the mark's script.
      for (const before of [" ", "1", cp(0x5d0), cp(0x2b9)]) {
        const shown = visible(`x${before}${m}`);
        if (shown.includes(m)) missed.push(`U+${hex(c)} after U+${hex(before.codePointAt(0) ?? 0)}`);
      }
    }
    assert.deepEqual(missed.slice(0, 20), []);
  });

  void it("2013c item 3: a letter look-alike is vouched for only by a raw letter of its word, never by a mark or an escaped code point (N4)", () => {
    // U+30CE with U+3099 (a mark), U+FF70 (escaped as a compatibility form) before U+30CE, and the visarga with U+0951 (a mark).
    assert.equal(visible(`"${cp(0x30ce, 0x3099)}"`), `"\\u{30CE}\\u{3099}"`, "and the mark on it, by ruling (a)");
    assert.equal(visible(`"${cp(0xff70, 0x30ce)}"`), `"\\u{FF70}\\u{30CE}"`);
    assert.equal(visible(cp(0x903, 0x951)), `\\u{0903}\\u{0951}`, "and the mark on it, by ruling (a)");
    // Japanese and Devanagari words with the look-alike are still shown as written.
    for (const word of [cp(0x30ce, 0x30fc, 0x30c8), cp(0x926, 0x941, 0x903, 0x916)]) assert.equal(visible(word), word, word);
  });

  void it("2015 §1.3 item 2: a letter vouches for a look-alike only if it resolves to one script or one augmented set", () => {
    // U+02BC MODIFIER LETTER APOSTROPHE has seven scripts: it no longer vouches for the visarga, alone or with
    // another of its kind (the spot-check's second Low).
    assert.equal(visible(`"${cp(0x2bc, 0x903)}"`), `"${cp(0x2bc)}\\u{0903}"`);
    assert.equal(visible(`"${cp(0x2bc, 0x2bc, 0x903)}"`), `"${cp(0x2bc, 0x2bc)}\\u{0903}"`);
    // U+30FC (Hiragana and Katakana: one set, Jpan) still vouches inside ノー, and a Devanagari letter for the visarga.
    for (const word of [cp(0x30ce, 0x30fc), cp(0x3042, 0x30fc, 0x30ce), cp(0x926, 0x903), cp(0x2bc, 0x926, 0x903)]) assert.equal(visible(`"${word}"`), `"${word}"`, word);
  });

  void it("2015a item 5: Han never vouches for a Katakana look-alike, so U+30CE is escaped in 丸ノ内 and shown as written beside Katakana (F6)", () => {
    assert.equal(visible(cp(0x4e38, 0x30ce, 0x5185)), `${cp(0x4e38)}\\u{30CE}${cp(0x5185)}`);
    for (const word of [cp(0x30ce, 0x30fc), cp(0x30a2, 0x30ce)]) assert.equal(visible(word), word, word);
  });

  void it("2015 §1.3 item 2, the measured cost: the 18 letters that no longer vouch, each of several scripts no augmented set unites", () => {
    const tests = SCRIPTS.map((s) => [s, new RegExp(`^\\p{scx=${s}}$`, "u")] as const);
    const sets: Readonly<Record<string, readonly string[]>> = { Hani: ["Hanb", "Jpan", "Kore"], Hira: ["Jpan"], Kana: ["Jpan"], Hang: ["Kore"], Bopo: ["Hanb"] };
    const stopped: string[] = [];
    for (let c = 0x80; c < 0x110000; c++) {
      if (!/^\p{L}$/u.test(cp(c))) continue;
      const scripts = tests.filter(([, re]) => re.test(cp(c))).map(([x]) => x);
      if (scripts.length > 1 && !["Hanb", "Jpan", "Kore"].some((g) => scripts.every((x) => sets[x]?.includes(g) === true))) stopped.push(`U+${hex(c)}`);
    }
    assert.deepEqual(stopped, ["U+02BC", "U+02C7", "U+02C9", "U+02CA", "U+02CB", "U+02CD", "U+0374", "U+0640", "U+1CE9", "U+1CEA", "U+1CEB", "U+1CF2", "U+1CF3", "U+1CF5", "U+1CF6", "U+A8F3", "U+A9CF", "U+FDF2"]);
  });

  void it("no two listed scripts are one script under two names (Miao is Plrd's long name)", () => {
    // Each script's code points, as a count and a hash of all of them: two names for one script hold the same.
    const seen = new Map<string, string>();
    for (const s of SCRIPTS) {
      const re = new RegExp(`\\p{scx=${s}}`, "gu");
      let count = 0;
      let hash = 0;
      for (const m of ALL.matchAll(re)) {
        count += 1;
        hash = (Math.imul(hash, 31) + (m[0].codePointAt(0) ?? 0)) | 0;
      }
      const held = `${String(count)}:${String(hash)}`;
      assert.equal(seen.get(held), undefined, `${s} and ${seen.get(held) ?? ""}`);
      seen.set(held, s);
    }
  });

  void it("2013c item 4: U+1420 CANADIAN SYLLABICS FINAL GRAVE is shown as a visible escape where it could pass for structure (N6)", () => {
    assert.equal(visible(`"a"${cp(0x1420)}"b"`), `"a"\\u{1420}"b"`);
    assert.equal(visible(`/srv/data/${cp(0x1420)}, x`), "/srv/data/\\u{1420}, x");
  });

  void it("the worst 16 KB input is shown in under 200 ms, each measured on its first run, with code points no earlier view has seen [wall-clock]", () => {
    // Every code point distinct and unseen, so the per-code-point memory of scripts is cold, as a caller can
    // keep it (the -2013a adversarial pass, 8). 5,460 three-byte code points are 16,380 bytes.
    const run = (from: number, every?: string): string =>
      Array.from({ length: 5_460 }, (_, i) => (every !== undefined && i % 7 === 6 ? every : cp(from + i))).join("");
    const inputs = [run(0x5000), run(0xb000, "x"), cp(0x30ce) + run(0x6600, cp(0x430)), run(0x3400, "1")];
    let worst = 0;
    for (const text of inputs) {
      const started = performance.now();
      visible(text);
      worst = Math.max(worst, performance.now() - started);
    }
    console.log(`VIEW-TIMING worst of ${String(inputs.length)} cold 16 KB inputs: ${worst.toFixed(1)} ms`);
    withinBound(worst < 200, `${worst.toFixed(1)} ms`);
  });
});
