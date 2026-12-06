// CSR-WO-2005 §3.1, §3.2: the three new tools through a real teaching node, with its approval listener.
// notes.append creates and never overwrites; notes.publish runs only on a person's approval, or a
// delegate's when the operator lists its exact hash; notes.replace runs once per approval. And the §1.2
// write discipline: a hard link planted in either root is refused before anything is truncated, and the
// link's target is byte for byte unchanged; a symlink, a FIFO and a directory are refused by the cage.
// The Windows behaviour is measured and printed (WINDOWS-MEASURE lines; README, known limits).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";

import { parseDomain, recordingCageFactory, cagePolicy, type Cage } from "@clearseal/core";

import { overwrite } from "../src/write.ts";
import { APPROVAL_AUDIENCE, approvalOf, cleanup, decideAsDelegate, decideByLink, definitionsFor, mcp, type Node, notesRoot, pin, publishRootOf, redeeming, type Reply, startNode, TestIssuer } from "./node.ts";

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
const textOf = (r: Reply): string => ((r.json as { result?: { content?: { text?: string }[] } } | undefined)?.result?.content ?? []).map((c) => c.text ?? "").join("");
const isError = (r: Reply): boolean => (r.json as { result?: { isError?: boolean } } | undefined)?.result?.isError === true;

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

  void it("APR-17 bounds what an approver is shown: 15 KB of text is asked for, 17 KB is refused as too-large", async () => {
    // The pinned schema takes 64 KiB, but a call over 16 KiB serialized cannot be shown whole, so it
    // cannot be approved (approval/RULES.md APR-17; README, notes.replace).
    const small = await call(live(), "notes.replace", { name: "today.md", text: "a".repeat(15_000) }, fresh());
    assert.equal(approvalOf(small)?.status, "pending", small.text);
    assert.equal((await decideByLink(approvalOf(small)?.requestId ?? "", "decline")).status, 200);
    const large = await call(live(), "notes.replace", { name: "today.md", text: "a".repeat(17_000) }, fresh());
    assert.equal(approvalOf(large)?.status, "too-large", large.text);
  });
});

void describe("notes.publish (Rule-of-Two: a person decides, unless the operator lists its hash)", () => {
  void it("without approval it does not run: nothing is published", async () => {
    const r = await call(live(), "notes.publish", { name: "today.md" }, fresh());
    assert.equal(approvalOf(r)?.status, "pending", r.text);
    assert.equal(existsSync(`${published}/today.md`), false);
    assert.equal((await decideByLink(approvalOf(r)?.requestId ?? "", "decline")).status, 200);
  });

  void it("with a person's approval it publishes the note's exact bytes, and replaces an earlier copy", async () => {
    const bytes = Buffer.from([0x68, 0x69, 0x00, 0xff, 0x0a]);
    writeFileSync(`${root}/bytes.md`, bytes);
    const first = await approved("notes.publish", { name: "bytes.md" });
    assert.equal(isError(first.run), false, first.run.text);
    assert.deepEqual(readFileSync(`${published}/bytes.md`), bytes);
    writeFileSync(`${root}/bytes.md`, "shorter\n");
    const second = await approved("notes.publish", { name: "bytes.md" });
    assert.equal(isError(second.run), false, second.run.text);
    assert.equal(readFileSync(`${published}/bytes.md`, "utf8"), "shorter\n");
  });

  void it("a delegate's decision is refused (human-required), and nothing is published", async () => {
    const r = await call(live(), "notes.publish", { name: "today.md" }, fresh());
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
      const first = await call(optedIn, "notes.publish", { name: "delegated-publish.md" }, sub);
      const id = approvalOf(first)?.requestId ?? "";
      const decided = await decideAsDelegate(optedIn.t, id, delegateToken());
      assert.equal(decided.status, 200, decided.text);
      const run = await call(optedIn, "notes.publish", { name: "delegated-publish.md" }, sub, id);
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

void describe("§1.2: no writing tool truncates or writes through a planted link", () => {
  void it("a hard link planted in the notes root: notes.replace refuses, and the link's target is byte for byte unchanged", async () => {
    const target = plantOutside("replace-target.md");
    try {
      linkSync(target, `${root}/hard.md`);
    } catch (err) {
      console.log(`WINDOWS-MEASURE platform=${process.platform} hard link not creatable (${String((err as { code?: unknown }).code)})`);
      return;
    }
    const { run } = await approved("notes.replace", { name: "hard.md", text: "THROUGH THE LINK\n" });
    console.log(`WINDOWS-MEASURE platform=${process.platform} notes.replace over a planted hard link: ${String(run.status)} ${textOf(run)}`);
    assert.equal(isError(run), true);
    assert.match(textOf(run), /The note hard\.md has more than one link, so it is not overwritten\./);
    assert.ok(!textOf(run).includes("outside"), "the refusal never names the link's target");
    assert.equal(readFileSync(target, "utf8"), ORIGINAL);
  });

  void it("a hard link planted in the publish root: notes.publish refuses, and the link's target is byte for byte unchanged", async () => {
    const target = plantOutside("publish-target.md");
    try {
      linkSync(target, `${published}/today.md`);
    } catch (err) {
      console.log(`WINDOWS-MEASURE platform=${process.platform} hard link not creatable (${String((err as { code?: unknown }).code)})`);
      return;
    }
    try {
      const { run } = await approved("notes.publish", { name: "today.md" });
      console.log(`WINDOWS-MEASURE platform=${process.platform} notes.publish over a planted hard link: ${String(run.status)} ${textOf(run)}`);
      assert.equal(isError(run), true);
      assert.match(textOf(run), /The published copy of today\.md has more than one link, so it is not overwritten\./);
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
    const { run } = await approved("notes.publish", { name: "source-link.md" });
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
      const publish = await approved("notes.publish", { name: "today.md" });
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

  void it("a FIFO is refused without blocking, and a directory is refused", { skip: POSIX ? false : "no FIFO on Windows" }, async () => {
    execFileSync("mkfifo", [`${root}/fifo.md`]);
    mkdirSync(`${root}/dir.md`);
    const t0 = performance.now();
    const fifo = await approved("notes.replace", { name: "fifo.md", text: "x" });
    const dir = await approved("notes.replace", { name: "dir.md", text: "x" });
    for (const r of [fifo.run, dir.run]) {
      assert.equal(r.status, 500, r.text);
      assert.match(r.text, /reached outside its containment domain/);
    }
    assert.ok(performance.now() - t0 < 5_000, "refused at once, never waited on");
    assert.ok(live().lines.some((l) => l.startsWith('containment-refused {"tool":"notes.replace","kind":"fs"') && l.includes('"fileType":"fifo"')));
    assert.ok(live().lines.some((l) => l.startsWith('containment-refused {"tool":"notes.replace","kind":"fs"') && l.includes('"fileType":"directory"')));
  });
});

void describe("known limit: the write discipline cannot see a link removed after the open (README, known limits)", () => {
  void it("a hard link whose name in the root is removed between the cage's open and the check is written through", { skip: POSIX ? false : "measured on POSIX" }, async () => {
    // The racer's move, made deterministic: the root's name is removed right after the cage opened it, so
    // the handle's file has one link left, and that link is outside the root. nlink is 1, and the check
    // passes. Asserted so that a change in the limit is seen. Closing it needs a write that never touches
    // an existing file in place (a new file renamed over the note), which the core's cage does not offer.
    const target = plantOutside("race-target.md");
    linkSync(target, `${root}/race.md`);
    const real = recordingCageFactory(parseDomain([`fs:${root}`]), cagePolicy("state_change"))();
    const racing: Cage = {
      open: async (path, mode) => {
        const handle = await real.open(path, mode);
        unlinkSync(`${root}/race.md`);
        return handle;
      },
      connect: (host, port) => real.connect(host, port),
      service: (name) => real.service(name),
      reached: () => real.reached(),
    };
    const done = await overwrite(racing, `${root}/race.md`, Buffer.from("THROUGH THE LINK\n"));
    console.log(`KNOWN-LIMIT platform=${process.platform} a hard link removed after the open: ${done}, target now ${JSON.stringify(readFileSync(target, "utf8"))}`);
    assert.equal(done, "replaced");
    assert.equal(readFileSync(target, "utf8"), "THROUGH THE LINK\n");
  });
});
