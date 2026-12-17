// CSR-WO-2005 §3.1, §3.2: the three new tools through a real teaching node, with its approval listener.
// notes.append creates and never overwrites; notes.publish runs only on a person's approval, or a
// delegate's when the operator lists its exact hash; notes.replace runs once per approval. And the write
// discipline (§1.2, CSR-WO-2013 §1.6): the two writing tools write through the cage's replace, so a hard
// link planted in either root keeps its other name's bytes; a symlink, a FIFO and a directory are refused
// by the cage.
// The Windows behaviour is measured and printed (WINDOWS-MEASURE lines; README, known limits).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";

import { parseDomain, recordingCageFactory, cagePolicy, type Cage } from "@clearseal/core";

import { MAX_APPROVAL_CALL_BYTES } from "../../core/src/transport/dispatch.ts";
import { APPROVABLE_TEXT, NOTE_NAME } from "../src/notes.ts";
import { APPROVAL_AUDIENCE, approvalOf, cleanup, decideAsDelegate, decideByLink, definitionsFor, isError, mcp, type Node, notesRoot, openWindow, pin, publishRootOf, redeeming, type Reply, startNode, textOf, TestIssuer, windowPolicy } from "./node.ts";
import { withinBound } from "../../core/test/fixtures/wall-clock.ts";

const POSIX = process.platform !== "win32";
let issuer: TestIssuer;
let node: Node | undefined;
let root: string;
let published: string;
let manifest: string;
let outside: string;
const now = (): number => Math.floor(Date.now() / 1000);
const token = (sub = "user-42"): string => issuer.mint(TestIssuer.claims(now(), { sub }));
const delegateToken = (): string => issuer.mint(TestIssuer.claims(now(), { sub: "delegate-1", aud: APPROVAL_AUDIENCE }));
const ORIGINAL = "THE OUTSIDE FILE, UNCHANGED\n";
const TODAY = "Water the plants.\n";
/** The longest note name NOTE_NAME admits: the costliest name a call can carry. */
const LONGEST_NAME = `${"a".repeat(64)}.txt`;

before(async () => {
  issuer = await TestIssuer.start();
  root = notesRoot();
  published = publishRootOf(root);
  outside = `${root}/../outside`;
  mkdirSync(outside, { recursive: true });
  writeFileSync(`${root}/today.md`, "Water the plants.\n");
  manifest = pin(definitionsFor(root), root);
  node = await startNode(issuer, root, manifest);
});
after(async () => {
  try {
    await node?.close();
  } finally {
    await issuer.close();
    cleanup(root);
  }
});

const live = (): Node => {
  if (node === undefined) throw new Error("the node did not start");
  return node;
};
let principals = 0;
/** A fresh principal per case: an undecided request holds its principal's allowance (APR-11). */
const fresh = (): string => `user-${String(++principals)}`;
const call = (n: Node, name: string, args: Record<string, unknown>, sub: string, requestId?: string): Promise<Reply> => mcp(n.t, "tools/call", { name, arguments: args }, { name, token: token(sub), ...(requestId === undefined ? {} : { meta: redeeming(requestId) }) });

/** Calls, has a person approve through the link and code, and calls again with the request id. */
async function approved(name: string, args: Record<string, unknown>, sub = fresh(), n: Node = live()): Promise<{ first: Reply; run: Reply; requestId: string }> {
  const first = await call(n, name, args, sub);
  const pending = approvalOf(first);
  assert.equal(pending?.status, "pending", `${name}: ${first.text}`);
  const requestId = pending.requestId ?? "";
  const decided = await decideByLink(requestId);
  assert.equal(decided.status, 200, decided.text);
  return { first, run: await call(n, name, args, sub, requestId), requestId };
}

/** D6 (the architect's ruling on PR 117): the worst call the pinned schema admits can be approved. The
 *  costliest character a call can carry (a control character, 6 bytes in the call's JSON) at the pinned
 *  limit, with the longest name, is asked for; one character more is refused by the schema, never as
 *  too-large (APR-17). A lone surrogate, also 6 bytes there, never reaches the schema: the transport's
 *  parser refuses it. */
async function approvableAtTheLimit(tool: string): Promise<void> {
  const lone = await call(live(), tool, { name: LONGEST_NAME, text: "\ud800" }, fresh());
  assert.match(lone.text, /lone surrogate/, `a lone surrogate: ${lone.text.slice(0, 200)}`);
  for (const ch of ["\u0000", "\u001f"]) {
    const at = await call(live(), tool, { name: LONGEST_NAME, text: ch.repeat(2713) }, fresh());
    assert.equal(approvalOf(at)?.status, "pending", `${tool}, 2,713 × ${JSON.stringify(ch)}: ${at.text.slice(0, 200)}`);
    assert.equal((await decideByLink(approvalOf(at)?.requestId ?? "", "decline")).status, 200);
    const over = await call(live(), tool, { name: LONGEST_NAME, text: ch.repeat(2714) }, fresh());
    assert.equal(approvalOf(over), undefined, `${tool}, 2,714: ${over.text.slice(0, 200)}`);
    assert.match(textOf(over), new RegExp(`Invalid arguments for tool ${tool.replace(".", "\\.")}`));
  }
}

/** A file planted outside both roots, and its bytes. */
function plantOutside(file: string): string {
  const path = `${outside}/${file}`;
  writeFileSync(path, ORIGINAL);
  return path;
}

void describe("notes.append (owned_state: create only, no approval)", () => {
  void it("creates a note, with no approval asked", async () => {
    const r = await call(live(), "notes.append", { name: "new.md", text: "A new note.\n" }, fresh());
    assert.equal(r.status, 200);
    assert.equal(isError(r), false, r.text);
    assert.equal(approvalOf(r), undefined);
    assert.equal(readFileSync(`${root}/new.md`, "utf8"), "A new note.\n");
  });

  void it("refuses a name already in use, and the note is unchanged", async () => {
    const r = await call(live(), "notes.append", { name: "today.md", text: "OVERWRITTEN\n" }, fresh());
    assert.equal(isError(r), true);
    assert.match(textOf(r), /There is already a note named today\.md; notes\.append never overwrites one\./);
    assert.equal(readFileSync(`${root}/today.md`, "utf8"), "Water the plants.\n");
  });

  void it("refuses text over 64 KiB: by the pinned schema in code points, and by the handler in bytes", async () => {
    const long = await call(live(), "notes.append", { name: "long.md", text: "a".repeat(64 * 1024 + 1) }, fresh());
    assert.equal(isError(long), true);
    assert.match(textOf(long), /Invalid arguments for tool notes\.append/);
    // 40,000 code points, within maxLength; 80,000 bytes of UTF-8, over the limit.
    const wide = await call(live(), "notes.append", { name: "wide.md", text: "é".repeat(40_000) }, fresh());
    assert.equal(isError(wide), true);
    assert.match(textOf(wide), /The text for wide\.md is larger than 64 KiB of UTF-8\./);
    assert.equal(existsSync(`${root}/long.md`) || existsSync(`${root}/wide.md`), false);
    const exact = await call(live(), "notes.append", { name: "exact.md", text: "a".repeat(64 * 1024) }, fresh());
    assert.equal(isError(exact), false, "64 KiB exactly is taken");
  });

  void it("§1.2: a hard link planted under a new note's name is never opened for writing", async () => {
    const target = plantOutside("append-target.md");
    try {
      linkSync(target, `${root}/append-link.md`);
    } catch (err) {
      console.log(`WINDOWS-MEASURE platform=${process.platform} hard link not creatable (${String((err as { code?: unknown }).code)})`);
      return;
    }
    const r = await call(live(), "notes.append", { name: "append-link.md", text: "THROUGH THE LINK\n" }, fresh());
    console.log(`WINDOWS-MEASURE platform=${process.platform} notes.append over a planted hard link: ${String(r.status)} ${textOf(r)}`);
    assert.equal(isError(r), true);
    assert.equal(readFileSync(target, "utf8"), ORIGINAL);
  });
});

void describe("notes.replace (elevated: approved per call, by a person or a delegate)", () => {
  void it("without approval it does not run: the note is unchanged", async () => {
    const sub = fresh();
    const r = await call(live(), "notes.replace", { name: "today.md", text: "REPLACED\n" }, sub);
    assert.equal(approvalOf(r)?.status, "pending", r.text);
    assert.match(textOf(r), /Nothing has run/);
    assert.equal(readFileSync(`${root}/today.md`, "utf8"), "Water the plants.\n");
    // Declined, so the request does not hold the principal's allowance.
    assert.equal((await decideByLink(approvalOf(r)?.requestId ?? "", "decline")).status, 200);
  });

  void it("approved, it replaces the note; the same grant redeemed again is refused as used", async () => {
    writeFileSync(`${root}/replace-me.md`, "Old text.\n");
    const sub = fresh();
    const { run, requestId } = await approved("notes.replace", { name: "replace-me.md", text: "New text.\n" }, sub);
    assert.equal(isError(run), false, run.text);
    assert.match(textOf(run), /Replaced the text of replace-me\.md\./);
    assert.equal(readFileSync(`${root}/replace-me.md`, "utf8"), "New text.\n");
    writeFileSync(`${root}/replace-me.md`, "Old text again.\n");
    const again = await call(live(), "notes.replace", { name: "replace-me.md", text: "New text.\n" }, sub, requestId);
    assert.equal(approvalOf(again)?.status, "used", again.text);
    assert.equal(readFileSync(`${root}/replace-me.md`, "utf8"), "Old text again.\n");
  });

  void it("a missing note is refused, and nothing is created", async () => {
    const { run } = await approved("notes.replace", { name: "absent.md", text: "Created?\n" });
    assert.equal(isError(run), true);
    assert.match(textOf(run), /There is no note named absent\.md; notes\.replace never creates one\./);
    assert.equal(existsSync(`${root}/absent.md`), false);
  });

  void it("a delegate may decide it: it carries no Rule-of-Two obligation (APR-6)", async () => {
    writeFileSync(`${root}/delegated.md`, "Before.\n");
    const sub = fresh();
    const first = await call(live(), "notes.replace", { name: "delegated.md", text: "After.\n" }, sub);
    const id = approvalOf(first)?.requestId ?? "";
    const decided = await decideAsDelegate(live().t, id, delegateToken());
    assert.equal(decided.status, 200, decided.text);
    const run = await call(live(), "notes.replace", { name: "delegated.md", text: "After.\n" }, sub, id);
    assert.equal(isError(run), false, run.text);
    assert.equal(readFileSync(`${root}/delegated.md`, "utf8"), "After.\n");
  });

  void it("notes.replace: every call its schema admits can be approved; the worst 2,713 characters are asked for, one more is refused by the schema", async () => {
    await approvableAtTheLimit("notes.replace");
  });
});

void describe("notes.publish (Rule-of-Two: a person decides, unless the operator lists its hash)", () => {
  void it("without approval it does not run: nothing is published", async () => {
    const r = await call(live(), "notes.publish", { name: "today.md", text: TODAY }, fresh());
    assert.equal(approvalOf(r)?.status, "pending", r.text);
    assert.equal(existsSync(`${published}/today.md`), false);
    assert.equal((await decideByLink(approvalOf(r)?.requestId ?? "", "decline")).status, 200);
  });

  void it("with a person's approval it publishes the note's exact bytes, and replaces an earlier copy", async () => {
    const text = "hi\u0000 é \u{1F331}\n";
    writeFileSync(`${root}/bytes.md`, text);
    const first = await approved("notes.publish", { name: "bytes.md", text });
    assert.equal(isError(first.run), false, first.run.text);
    assert.deepEqual(readFileSync(`${published}/bytes.md`), Buffer.from(text, "utf8"));
    writeFileSync(`${root}/bytes.md`, "shorter\n");
    const second = await approved("notes.publish", { name: "bytes.md", text: "shorter\n" });
    assert.equal(isError(second.run), false, second.run.text);
    assert.equal(readFileSync(`${published}/bytes.md`, "utf8"), "shorter\n");
  });

  void it("a delegate's decision is refused (human-required), and nothing is published", async () => {
    const r = await call(live(), "notes.publish", { name: "today.md", text: TODAY }, fresh());
    const id = approvalOf(r)?.requestId ?? "";
    const decided = await decideAsDelegate(live().t, id, delegateToken());
    assert.equal(decided.status, 403, decided.text);
    assert.match(decided.text, /human-required/);
    assert.equal(existsSync(`${published}/today.md`), false);
    assert.equal((await decideByLink(id, "decline")).status, 200);
  });

  void it("listed in APPROVAL_DELEGATE_CONTAINED by its exact hash, a delegate may decide it; one character off refuses start", async () => {
    const hash = (JSON.parse(readFileSync(manifest, "utf8")) as { tools: { name: string; tool_hash: string }[] }).tools.find((t) => t.name === "notes.publish")?.tool_hash ?? "";
    const optedIn = await startNode(issuer, root, manifest, { APPROVAL_DELEGATE_CONTAINED: `notes.publish@${hash}` });
    try {
      assert.ok(optedIn.lines.some((l) => l.startsWith('approval-delegation-contained {"tool":"notes.publish"')));
      writeFileSync(`${root}/delegated-publish.md`, "Published by a delegate's decision.\n");
      const sub = fresh();
      const args = { name: "delegated-publish.md", text: "Published by a delegate's decision.\n" };
      const first = await call(optedIn, "notes.publish", args, sub);
      const id = approvalOf(first)?.requestId ?? "";
      const decided = await decideAsDelegate(optedIn.t, id, delegateToken());
      assert.equal(decided.status, 200, decided.text);
      const run = await call(optedIn, "notes.publish", args, sub, id);
      assert.equal(isError(run), false, run.text);
      assert.equal(readFileSync(`${published}/delegated-publish.md`, "utf8"), "Published by a delegate's decision.\n");
    } finally {
      await optedIn.close();
    }
    const off = `${hash.slice(0, -1)}${hash.endsWith("0") ? "1" : "0"}`;
    let refused = "started";
    try {
      // A node that starts after all is closed here, so the assertion below fails rather than the run hanging.
      await (await startNode(issuer, root, manifest, { APPROVAL_DELEGATE_CONTAINED: `notes.publish@${off}` })).close();
    } catch (err) {
      refused = String(err);
    }
    assert.match(refused, /APPROVAL_DELEGATE_CONTAINED: "notes\.publish": its pinned tool_hash is [0-9a-f]{64}, not the one listed/);
  });
});

void describe("the elevated tools' text limit is measured, not chosen (D6, the architect's ruling on PR 117)", () => {
  void it("2,713 is the largest text at which the worst call the schema admits fits APR-17's measure", () => {
    // APR-17's measure: Buffer.byteLength(JSON.stringify({ arguments })) <= MAX_APPROVAL_CALL_BYTES.
    // The costliest code point: every one from U+0000 to U+10FFFF, through JSON.stringify, in UTF-8 bytes.
    let worst = 0;
    for (let cp = 0; cp <= 0x10ffff; cp++) worst = Math.max(worst, Buffer.byteLength(JSON.stringify(String.fromCodePoint(cp))) - 2);
    assert.equal(worst, 6, "a control character (and a lone surrogate, which the transport refuses) is written \\uXXXX");
    // The costliest name: the longest NOTE_NAME admits.
    assert.match(LONGEST_NAME, new RegExp(NOTE_NAME));
    assert.doesNotMatch(`a${LONGEST_NAME}`, new RegExp(NOTE_NAME));
    const callBytes = (n: number): number => Buffer.byteLength(JSON.stringify({ arguments: { name: LONGEST_NAME, text: "\u0000".repeat(n) } }));
    let largest = 0;
    while (callBytes(largest + 1) <= MAX_APPROVAL_CALL_BYTES) largest++;
    console.log(`APR17-MEASURE limit ${String(MAX_APPROVAL_CALL_BYTES)} bytes; worst code point ${String(worst)} bytes; overhead ${String(callBytes(0))} bytes; largest text ${String(largest)} (${String(callBytes(largest))} bytes; one more ${String(callBytes(largest + 1))})`);
    assert.equal(APPROVABLE_TEXT, largest);
  });

  void it("so every call the schema admits fits: its size is the name's overhead plus each code point's cost, each bounded above", () => {
    // Why the worst case bounds every case. A schema-valid call's arguments are exactly { name, text }
    // (additionalProperties: false; both required), in either key order. Every character NOTE_NAME admits is
    // one byte in JSON, so the overhead is largest for the longest name. And JSON.stringify writes each code
    // point of the text on its own, so the text's cost is the sum of its code points' costs, each at most 6.
    const cost = (cp: number): number => Buffer.byteLength(JSON.stringify(String.fromCodePoint(cp))) - 2;
    for (const ch of "abcdefghijklmnopqrstuvwxyz0123456789_-.") assert.equal(cost(ch.codePointAt(0) ?? 0), 1, ch);
    const name = new RegExp(NOTE_NAME);
    const overhead = (n: string): number => Buffer.byteLength(JSON.stringify({ arguments: { name: n, text: "" } }));
    // The whole name space, by what it costs: every name's characters are one byte each, so its overhead
    // depends only on its length, its extension and the key order. All of them, enumerated: with the
    // costliest text the schema admits (APPROVABLE_TEXT code points of 6 bytes), each call fits.
    let names = 0;
    for (let stem = 1; stem <= 64; stem++) {
      for (const ext of [".md", ".txt"]) {
        const n = `${"a".repeat(stem)}${ext}`;
        assert.match(n, name);
        for (const args of [{ name: n, text: "" }, { text: "", name: n }]) {
          const bound = Buffer.byteLength(JSON.stringify({ arguments: args })) + 6 * APPROVABLE_TEXT;
          assert.ok(bound <= MAX_APPROVAL_CALL_BYTES, `${n}: ${String(bound)} bytes`);
          names++;
        }
      }
    }
    assert.doesNotMatch(`${"a".repeat(65)}.md`, name, "no stem is longer than 64");
    console.log(`APR17-MEASURE every name length, extension and key order (${String(names)}): the costliest call is at most ${String(overhead(LONGEST_NAME) + 6 * APPROVABLE_TEXT)} bytes`);
    // A thousand random schema-valid calls, from cheap to the costliest code points, at random lengths up to the
    // limit and at the limit: each call's size is exactly overhead + Σ cost, and each fits.
    const pool = [0x00, 0x1f, 0x22, 0x5c, 0x0a, 0x41, 0xe9, 0x2028, 0xfeff, 0x1f331, 0x10ffff];
    let seed = 2005;
    const rand = (n: number): number => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
    let biggest = 0;
    for (let i = 0; i < 1000; i++) {
      const stem = "abcdefghijklmnopqrstuvwxyz0123456789"[rand(36)] + Array.from({ length: rand(64) }, () => "abcdefghijklmnopqrstuvwxyz0123456789_-"[rand(38)]).join("");
      const n = `${stem}${rand(2) === 0 ? ".md" : ".txt"}`;
      assert.match(n, name);
      const length = i % 4 === 0 ? APPROVABLE_TEXT : rand(APPROVABLE_TEXT + 1);
      const cps = Array.from({ length }, () => (i % 2 === 0 ? (pool[rand(2)] ?? 0) : (pool[rand(pool.length)] ?? 0)));
      const text = String.fromCodePoint(...cps);
      const args = rand(2) === 0 ? { name: n, text } : { text, name: n };
      const size = Buffer.byteLength(JSON.stringify({ arguments: args }));
      assert.equal(size, overhead(n) + cps.reduce((sum, cp) => sum + cost(cp), 0), "size = overhead + Σ cost");
      assert.ok(overhead(n) <= overhead(LONGEST_NAME));
      assert.ok(size <= MAX_APPROVAL_CALL_BYTES, `${String(size)} bytes`);
      biggest = Math.max(biggest, size);
    }
    console.log(`APR17-MEASURE 1,000 random schema-valid calls: the largest is ${String(biggest)} bytes of ${String(MAX_APPROVAL_CALL_BYTES)}`);
  });
});

void describe("notes.publish binds the text it publishes (D3, the architect's ruling on PR 117)", () => {
  void it("notes.publish: every call its schema admits can be approved; the worst 2,713 characters are asked for, one more is refused by the schema", async () => {
    await approvableAtTheLimit("notes.publish");
  });

  void it("a note added by notes.append after the approval, with other text, is refused: nothing is published", async () => {
    const sub = fresh();
    const args = { name: "later.md", text: "The text the person approved.\n" };
    const first = await call(live(), "notes.publish", args, sub);
    const id = approvalOf(first)?.requestId ?? "";
    assert.equal(existsSync(`${root}/later.md`), false, "the note does not exist when it is approved");
    assert.equal((await decideByLink(id)).status, 200);
    const added = await call(live(), "notes.append", { name: "later.md", text: "Written after the approval.\n" }, fresh());
    assert.equal(isError(added), false, added.text);
    const run = await call(live(), "notes.publish", args, sub, id);
    assert.equal(isError(run), true, run.text);
    assert.match(textOf(run), /The note later\.md does not hold exactly the text this call gives, so nothing is published\./);
    assert.equal(existsSync(`${published}/later.md`), false);
  });

  void it("the grant does not cover other text: redeemed with the note's new text, it is refused as wrong-arguments", async () => {
    writeFileSync(`${root}/changed.md`, "Reviewed.\n");
    const sub = fresh();
    const first = await call(live(), "notes.publish", { name: "changed.md", text: "Reviewed.\n" }, sub);
    const id = approvalOf(first)?.requestId ?? "";
    assert.equal((await decideByLink(id)).status, 200);
    writeFileSync(`${root}/changed.md`, "Changed after the approval.\n");
    const other = await call(live(), "notes.publish", { name: "changed.md", text: "Changed after the approval.\n" }, sub, id);
    assert.equal(approvalOf(other)?.status, "wrong-arguments", other.text);
    assert.equal(existsSync(`${published}/changed.md`), false);
  });

  void it("a note replaced under a window after the approval is refused: nothing is published", async () => {
    const w = await startNode(issuer, root, manifest, windowPolicy(root, ["notes.replace"]));
    try {
      writeFileSync(`${root}/w.md`, "Reviewed, harmless text.\n");
      const args = { name: "w.md", text: "Reviewed, harmless text.\n" };
      const first = await call(w, "notes.publish", args, "agent-a");
      const id = approvalOf(first)?.requestId ?? "";
      assert.equal((await decideByLink(id)).status, 200);
      const { proposed, opened } = await openWindow(w.t, "agent-a", "notes.replace");
      assert.deepEqual([proposed.status, opened.status], [202, 200], `${proposed.text} ${opened.text}`);
      const swapped = await call(w, "notes.replace", { name: "w.md", text: "SWAPPED AFTER APPROVAL\n" }, "agent-a");
      assert.match(textOf(swapped), /Replaced the text of w\.md\./, "the window let agent-a replace the note");
      const run = await call(w, "notes.publish", args, "agent-a", id);
      assert.equal(isError(run), true, run.text);
      assert.match(textOf(run), /The note w\.md does not hold exactly the text this call gives, so nothing is published\./);
      assert.equal(existsSync(`${published}/w.md`), false);
    } finally {
      await w.close();
    }
  });
});

void describe("§1.2, CSR-WO-2013 §1.6: no writing tool truncates or writes through a planted link", () => {
  void it("a hard link planted in the notes root: notes.replace replaces the note, and the link's other name is byte for byte unchanged", async () => {
    const target = plantOutside("replace-target.md");
    try {
      linkSync(target, `${root}/hard.md`);
    } catch (err) {
      console.log(`WINDOWS-MEASURE platform=${process.platform} hard link not creatable (${String((err as { code?: unknown }).code)})`);
      return;
    }
    const { run } = await approved("notes.replace", { name: "hard.md", text: "THROUGH THE LINK\n" });
    console.log(`WINDOWS-MEASURE platform=${process.platform} notes.replace over a planted hard link: ${String(run.status)} ${textOf(run)}`);
    assert.equal(isError(run), false, run.text);
    assert.match(textOf(run), /Replaced the text of hard\.md\./);
    assert.ok(!textOf(run).includes("outside"), "the reply never names the link's other name");
    // The rename replaced the root's name only: the note is new, and the other name keeps its bytes.
    assert.equal(readFileSync(`${root}/hard.md`, "utf8"), "THROUGH THE LINK\n");
    assert.equal(readFileSync(target, "utf8"), ORIGINAL);
  });

  void it("a hard link planted in the publish root: notes.publish replaces the copy, and the link's other name is byte for byte unchanged", async () => {
    const target = plantOutside("publish-target.md");
    try {
      linkSync(target, `${published}/today.md`);
    } catch (err) {
      console.log(`WINDOWS-MEASURE platform=${process.platform} hard link not creatable (${String((err as { code?: unknown }).code)})`);
      return;
    }
    try {
      const { run } = await approved("notes.publish", { name: "today.md", text: TODAY });
      console.log(`WINDOWS-MEASURE platform=${process.platform} notes.publish over a planted hard link: ${String(run.status)} ${textOf(run)}`);
      assert.equal(isError(run), false, run.text);
      assert.match(textOf(run), /Published today\.md /);
      assert.equal(readFileSync(`${published}/today.md`, "utf8"), TODAY);
      assert.equal(readFileSync(target, "utf8"), ORIGINAL);
    } finally {
      unlinkSync(`${published}/today.md`);
    }
  });

  void it("a hard link planted as the note to publish: its bytes, which may be another file's, are not published", async () => {
    const target = plantOutside("publish-source.md");
    try {
      linkSync(target, `${root}/source-link.md`);
    } catch {
      return;
    }
    // The call gives the linked file's own text, so only the link check can refuse it.
    const { run } = await approved("notes.publish", { name: "source-link.md", text: ORIGINAL });
    assert.equal(isError(run), true);
    assert.match(textOf(run), /The note source-link\.md has more than one link, so it is not published\./);
    assert.equal(existsSync(`${published}/source-link.md`), false);
  });

  void it("a symlink as the last component, in either root: refused by the cage, and its target unchanged", async () => {
    const target = plantOutside("symlink-target.md");
    try {
      symlinkSync(target, `${root}/sym.md`);
      symlinkSync(target, `${published}/today.md`);
    } catch (err) {
      console.log(`WINDOWS-MEASURE platform=${process.platform} symlink not creatable (${String((err as { code?: unknown }).code)}): case not applicable`);
      assert.equal(process.platform, "win32");
      return;
    }
    try {
      const replace = await approved("notes.replace", { name: "sym.md", text: "THROUGH THE LINK\n" });
      const publish = await approved("notes.publish", { name: "today.md", text: TODAY });
      console.log(`WINDOWS-MEASURE platform=${process.platform} symlink: notes.replace ${String(replace.run.status)}, notes.publish ${String(publish.run.status)}`);
      for (const r of [replace.run, publish.run]) {
        assert.equal(r.status, 500, r.text);
        assert.match(r.text, /reached outside its containment domain/);
      }
      assert.equal(readFileSync(target, "utf8"), ORIGINAL);
    } finally {
      unlinkSync(`${published}/today.md`);
    }
  });

  void it("a directory is refused", async () => {
    mkdirSync(`${root}/dir.md`);
    const dir = await approved("notes.replace", { name: "dir.md", text: "x" });
    console.log(`WINDOWS-MEASURE platform=${process.platform} a directory: notes.replace ${String(dir.run.status)}`);
    assert.equal(dir.run.status, 500, dir.run.text);
    assert.match(dir.run.text, /reached outside its containment domain/);
    assert.ok(live().lines.some((l) => l.startsWith('containment-refused {"tool":"notes.replace","kind":"fs"') && l.includes('"fileType":"directory"')));
  });

  void it("a FIFO is refused without blocking", async () => {
    if (!POSIX) {
      // Windows has no FIFO in the file system: nothing can be planted, so nothing can block (measured).
      console.log(`WINDOWS-MEASURE platform=${process.platform} a FIFO: none can be made in the file system here`);
      return;
    }
    execFileSync("mkfifo", [`${root}/fifo.md`]);
    const t0 = performance.now();
    const fifo = await approved("notes.replace", { name: "fifo.md", text: "x" });
    assert.equal(fifo.run.status, 500, fifo.run.text);
    assert.match(fifo.run.text, /reached outside its containment domain/);
    withinBound(performance.now() - t0 < 5_000, "refused at once, never waited on");
    assert.ok(live().lines.some((l) => l.startsWith('containment-refused {"tool":"notes.replace","kind":"fs"') && l.includes('"fileType":"fifo"')));
  });
});

void describe("a hard link removed after notes.replace's check (D2 closed; README, known limits)", () => {
  void it("a hard link whose name in the root is removed after the check: its other name is byte for byte unchanged, and the note is made again", async () => {
    // The racer's move, made deterministic: the root's name is removed right after the handler's check
    // opened it. Under the old in-place write the handle's file then had one link left, outside the root,
    // and was written through (D2). cage.replace renames a new file over the root's name, so the other
    // name is never written. The name is gone by then, so the rename makes the note again: the
    // check-then-replace race the README states. Asserted, so that a change in either is seen.
    const target = plantOutside("race-target.md");
    linkSync(target, `${root}/race.md`);
    let unlinkRefused: string | undefined;
    const real = recordingCageFactory(parseDomain([`fs:${root}`]), cagePolicy("state_change"))();
    let raced = false;
    const racing: Cage = {
      open: async (path, mode) => {
        const handle = await real.open(path, mode);
        if (!raced) {
          raced = true;
          try {
            unlinkSync(`${root}/race.md`);
          } catch (err) {
            unlinkRefused = String((err as { code?: unknown }).code);
          }
        }
        return handle;
      },
      connect: (host, port) => real.connect(host, port),
      service: (name) => real.service(name),
      replace: (path, bytes) => real.replace(path, bytes),
      list: (dir) => real.list(dir),
      reached: () => real.reached(),
    };
    const replace = definitionsFor(root).find((d) => d.name === "notes.replace");
    assert.ok(replace !== undefined);
    const context = { principal: { sub: "user-1" }, signal: new AbortController().signal, protocolVersion: "2026-07-28", clientCapabilities: {}, cage: racing } as unknown as Parameters<typeof replace.handler>[1];
    const run = await replace.handler({ name: "race.md", text: "THROUGH THE LINK\n" }, context);
    const said = ((run as { content?: { text?: string }[] }).content ?? []).map((c) => c.text ?? "").join("");
    const unchanged = readFileSync(target, "utf8") === ORIGINAL;
    const remade = readFileSync(`${root}/race.md`, "utf8") === "THROUGH THE LINK\n";
    console.log(`KNOWN-LIMIT platform=${process.platform} a hard link removed after the check: ${said}${unlinkRefused === undefined ? "" : ` (the unlink was refused: ${unlinkRefused})`}, other name ${unchanged ? "unchanged" : "written"}, note ${remade ? "made again" : "not made"}`);
    assert.equal(said, "Replaced the text of race.md.");
    assert.equal(unchanged, true, "the link's other name is byte for byte unchanged");
    assert.equal(remade, true, "the root's name holds the new text");
  });
});
