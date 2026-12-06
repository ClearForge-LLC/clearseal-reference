// The architect's ruling on PR 117, fix round 2 (F1): two approved writes to one path never interleave.
// Without src/write.ts's `serialised`, two calls that both truncate and then both write leave the
// shorter text followed by the tail of the longer one, a copy neither approval covered; and a publish
// that compared before another publish wrote can write a copy the note no longer holds.
//
// Proven two ways. First, deterministically: the handlers run against the core's cage wrapped so that
// each handle's own truncate, writeFile and close wait for a named moment in the other call. Where the
// code lets the two calls interleave, the gates force the interleaving above, every time. Where the lock
// holds the second call back, its moment never comes, the first call's gate gives up after PATIENCE_MS,
// and the calls run one after the other. Second, concurrently, on a real node over HTTP: rounds of two
// calls at once, and every copy must be exactly one approved text.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";

import { cagePolicy, parseDomain, type Cage, type PinnableTool, recordingCageFactory } from "@clearseal/core";

import { APPROVABLE_TEXT } from "../src/notes.ts";
import { approvalOf, cleanup, decideByLink, definitionsFor, isError, mcp, type Node, notesRoot, openWindow, pin, publishRootOf, redeeming, type Reply, startNode, TestIssuer, textOf, windowPolicy } from "./node.ts";

type Context = Parameters<PinnableTool["handler"]>[1];
type Result = Awaited<ReturnType<PinnableTool["handler"]>>;

/** How long a gate waits for the other call's moment before it lets its own call go on. Only a call the
 *  lock holds back is waited on this long; an interleaving the code allows arrives in milliseconds. */
const PATIENCE_MS = 1_000;

/** A longer approved text and a shorter one: B over A leaves A's tail if the two writes interleave. */
const A = `${"Approved text A, the longer one. ".repeat(30)}\n`;
const B = "Approved text B.\n";

let root: string;
let published: string;

/** Named moments in one run, each marked once; a gate waits for one, or for PATIENCE_MS. */
class Moments {
  readonly #moments = new Map<string, { reached: Promise<void>; mark: () => void }>();
  #of(name: string): { reached: Promise<void>; mark: () => void } {
    let m = this.#moments.get(name);
    if (m === undefined) {
      let mark = (): void => undefined;
      const reached = new Promise<void>((resolve) => (mark = resolve));
      m = { reached, mark };
      this.#moments.set(name, m);
    }
    return m;
  }
  mark(name: string): void {
    this.#of(name).mark();
  }
  /** True when the moment came, false when PATIENCE_MS ran out first. */
  wait(name: string): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const patience = new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), PATIENCE_MS)));
    return Promise.race([this.#of(name).reached.then(() => true), patience]).finally(() => clearTimeout(timer));
  }
}

/** The core's cage for the notes and publish roots, wrapped: each handle opened for writing `target`
 *  (mode r+ or wx) is w1, w2, … in the order opened, and each opened to read `source` is r1, r2, ….
 *  A handle's truncate, writeFile and close mark `<role>.<op>:begun`, wait for the moment
 *  `gates["<role>.<op>"]` names (if any), run, and mark `<role>.<op>`. */
function gatedCage(m: Moments, target: string, source: string, gates: Record<string, string>): Cage {
  const real = recordingCageFactory(parseDomain([`fs:${root}`, `fs:${published}`]), cagePolicy("state_change"))();
  let writes = 0;
  let reads = 0;
  return {
    open: async (path, mode) => {
      const handle = await real.open(path, mode);
      const role = path === target && (mode === "r+" || mode === "wx") ? `w${String(++writes)}` : path === source && mode === "r" ? `r${String(++reads)}` : undefined;
      if (role === undefined) return handle;
      m.mark(`${role}.open`);
      return new Proxy(handle, {
        get(h, prop) {
          const value: unknown = Reflect.get(h, prop, h);
          if (typeof value !== "function") return value;
          if (prop !== "truncate" && prop !== "writeFile" && prop !== "close") return (value as (...a: unknown[]) => unknown).bind(h);
          return async (...args: unknown[]) => {
            const op = `${role}.${prop}`;
            m.mark(`${op}:begun`);
            const gate = gates[op];
            if (gate !== undefined) await m.wait(gate);
            const out = await (value as (...a: unknown[]) => Promise<unknown>).apply(h, args);
            m.mark(op);
            return out;
          };
        },
      });
    },
    connect: (host, port) => real.connect(host, port),
    service: (name) => real.service(name),
    replace: (path, bytes) => real.replace(path, bytes),
    reached: () => real.reached(),
  };
}

const tool = (name: string): PinnableTool => {
  const t = definitionsFor(root).find((d) => d.name === name);
  assert.ok(t !== undefined, name);
  return t;
};
const context = (cage: Cage): Context => ({ principal: { sub: "user-1" }, signal: new AbortController().signal, protocolVersion: "2026-07-28", clientCapabilities: {}, cage }) as unknown as Context;
const said = (r: Result): string => ((r as { content?: { text?: string }[] }).content ?? []).map((c) => c.text ?? "").join("");
/** What a copy holds, said plainly: which approved text, or the hybrid's length and tail. */
const describeBytes = (text: string): string => (text === A ? "exactly A" : text === B ? "exactly B" : text === B + A.slice(B.length) ? `B followed by the tail of A (${String(text.length)} characters): a hybrid` : JSON.stringify(text.slice(0, 80)));

before(() => {
  root = notesRoot();
  published = publishRootOf(root);
});
after(() => {
  cleanup(root);
});

void describe("F1, deterministic: the gates force the interleaving wherever the code allows it", () => {
  // Both calls truncate, then A writes, then the shorter B writes at offset 0.
  const interleave = { "w1.writeFile": "w2.truncate", "w2.writeFile": "w1.writeFile" };

  void it("notes.replace: two approved replaces of one note never interleave; the note is the later text, whole", async () => {
    const note = `${root}/replace-race.md`;
    writeFileSync(note, "Before either replace.\n");
    const m = new Moments();
    const cage = gatedCage(m, note, note, interleave);
    const replace = tool("notes.replace");
    const first = replace.handler({ name: "replace-race.md", text: A }, context(cage));
    assert.equal(await m.wait("w1.open"), true, "the first replace opened the note");
    const second = replace.handler({ name: "replace-race.md", text: B }, context(cage));
    const results = (await Promise.all([first, second])).map(said);
    assert.deepEqual(results, ["Replaced the text of replace-race.md.", "Replaced the text of replace-race.md."]);
    const now = readFileSync(note, "utf8");
    assert.equal(now, B, `the note holds ${describeBytes(now)}`);
  });

  void it("notes.publish: the note swapped between two approved publishes' compares, both writing over a copy, never interleave; the copy is the later text, whole", async () => {
    const note = `${root}/publish-race.md`;
    const copy = `${published}/publish-race.md`;
    writeFileSync(note, A);
    writeFileSync(copy, "An earlier copy.\n");
    const m = new Moments();
    const cage = gatedCage(m, copy, note, interleave);
    const publish = tool("notes.publish");
    const first = publish.handler({ name: "publish-race.md", text: A }, context(cage));
    assert.equal(await m.wait("w1.open"), true, "the first publish compared and opened the copy");
    writeFileSync(note, B);
    const second = publish.handler({ name: "publish-race.md", text: B }, context(cage));
    const results = (await Promise.all([first, second])).map(said);
    assert.deepEqual(results, [`Published publish-race.md (${String(A.length)} bytes).`, `Published publish-race.md (${String(B.length)} bytes).`]);
    const now = readFileSync(copy, "utf8");
    assert.equal(now, B, `the copy holds ${describeBytes(now)}`);
  });

  void it("notes.publish: a create racing an overwrite of the same copy never interleaves; the copy is the later text, whole", async () => {
    const note = `${root}/create-race.md`;
    const copy = `${published}/create-race.md`;
    writeFileSync(note, A);
    const m = new Moments();
    // A creates the copy (wx: no truncate); B finds it there and writes over it.
    const cage = gatedCage(m, copy, note, interleave);
    const publish = tool("notes.publish");
    const first = publish.handler({ name: "create-race.md", text: A }, context(cage));
    assert.equal(await m.wait("w1.open"), true, "the first publish created the copy");
    writeFileSync(note, B);
    const second = publish.handler({ name: "create-race.md", text: B }, context(cage));
    const results = (await Promise.all([first, second])).map(said);
    assert.deepEqual(results, [`Published create-race.md (${String(A.length)} bytes).`, `Published create-race.md (${String(B.length)} bytes).`]);
    const now = readFileSync(copy, "utf8");
    assert.equal(now, B, `the copy holds ${describeBytes(now)}`);
  });

  void it("notes.publish: a publish held between its compare and its write never writes a copy the note no longer holds", async () => {
    // Why the read and the compare sit inside the lock: A compares, B compares and publishes, then A
    // writes. No hybrid, but the copy would be A while the note, and the later approval, say B.
    const note = `${root}/stale-race.md`;
    const copy = `${published}/stale-race.md`;
    writeFileSync(note, A);
    const m = new Moments();
    const cage = gatedCage(m, copy, note, { "r1.close": "second.done" });
    const publish = tool("notes.publish");
    const first = publish.handler({ name: "stale-race.md", text: A }, context(cage));
    assert.equal(await m.wait("r1.close:begun"), true, "the first publish read and compared the note");
    writeFileSync(note, B);
    const second = publish.handler({ name: "stale-race.md", text: B }, context(cage)).finally(() => m.mark("second.done"));
    const results = (await Promise.all([first, second])).map(said);
    assert.deepEqual(results, [`Published stale-race.md (${String(A.length)} bytes).`, `Published stale-race.md (${String(B.length)} bytes).`]);
    const now = readFileSync(copy, "utf8");
    assert.equal(now, readFileSync(note, "utf8"), `the copy holds ${describeBytes(now)}, the note B`);
  });
});

void describe("F1, concurrent: two calls at once on a real node, over HTTP", () => {
  let issuer: TestIssuer;
  let node: Node | undefined;
  const ROUNDS = 400;
  const now = (): number => Math.floor(Date.now() / 1000);
  const call = (name: string, args: Record<string, unknown>, sub: string, requestId?: string): Promise<Reply> => {
    if (node === undefined) throw new Error("the node did not start");
    return mcp(node.t, "tools/call", { name, arguments: args }, { name, token: issuer.mint(TestIssuer.claims(now(), { sub })), ...(requestId === undefined ? {} : { meta: redeeming(requestId) }) });
  };
  // The longest text a call may carry, and a short one, different in every round.
  const long = (i: number): string => `${String(i).padStart(4, "0")} ${"L".repeat(APPROVABLE_TEXT - 5)}`;
  const short = (i: number): string => `${String(i).padStart(4, "0")} short\n`;

  before(async () => {
    issuer = await TestIssuer.start();
    const manifest = pin(definitionsFor(root), root, "one-writer-manifest");
    // agent-a's window over notes.replace lets its calls run unasked; the rate limit is raised so that
    // only the writes are under test.
    node = await startNode(issuer, root, manifest, { ...windowPolicy(root, ["notes.replace"]), RATE_LIMIT_BURST: "1000000", RATE_LIMIT_REFILL_PER_MINUTE: "6000000" });
    const { proposed, opened } = await openWindow(node.t, "agent-a", "notes.replace");
    assert.deepEqual([proposed.status, opened.status], [202, 200], `${proposed.text} ${opened.text}`);
  });
  after(async () => {
    try {
      await node?.close();
    } finally {
      await issuer.close();
    }
  });

  void it(`notes.replace: ${String(ROUNDS)} rounds of two replaces of one note at once; the note is always exactly one of the two texts`, async () => {
    const note = `${root}/concurrent-replace.md`;
    writeFileSync(note, "Before the rounds.\n");
    const seen = { long: 0, short: 0 };
    for (let i = 0; i < ROUNDS; i++) {
      const replies = await Promise.all([call("notes.replace", { name: "concurrent-replace.md", text: long(i) }, "agent-a"), call("notes.replace", { name: "concurrent-replace.md", text: short(i) }, "agent-a")]);
      for (const r of replies) assert.match(textOf(r), /^Replaced the text of concurrent-replace\.md\.$/, r.text.slice(0, 200));
      const text = readFileSync(note, "utf8");
      assert.ok(text === long(i) || text === short(i), `round ${String(i)}: the note holds ${JSON.stringify(text.slice(0, 40))}… (${String(text.length)} characters), neither text whole`);
      seen[text === long(i) ? "long" : "short"]++;
    }
    console.log(`CONCURRENT notes.replace: ${String(ROUNDS)} rounds, every note exactly one text (the long one last ${String(seen.long)} times, the short one ${String(seen.short)})`);
  });

  void it(`notes.publish: ${String(ROUNDS)} rounds of two approved publishes at once, the note swapped while both are in flight; the copy is always exactly an approved text that was published`, async () => {
    const note = `${root}/concurrent-publish.md`;
    const copy = `${published}/concurrent-publish.md`;
    let principal = 0;
    const approve = async (text: string): Promise<{ sub: string; requestId: string }> => {
      const sub = `publisher-${String(++principal)}`;
      const first = await call("notes.publish", { name: "concurrent-publish.md", text }, sub);
      const requestId = approvalOf(first)?.requestId ?? "";
      assert.equal(approvalOf(first)?.status, "pending", first.text.slice(0, 200));
      assert.equal((await decideByLink(requestId)).status, 200);
      return { sub, requestId };
    };
    let both = 0;
    for (let i = 0; i < ROUNDS; i++) {
      writeFileSync(note, long(i));
      const [a, b] = [await approve(long(i)), await approve(short(i))];
      const earlier = readFileSync(copy, { encoding: "utf8", flag: "a+" });
      const first = call("notes.publish", { name: "concurrent-publish.md", text: long(i) }, a.sub, a.requestId);
      const second = call("notes.publish", { name: "concurrent-publish.md", text: short(i) }, b.sub, b.requestId);
      // Both are in flight; the note changes a different number of turns later in each round, so that in
      // some rounds the two compares land on either side of it and both publishes run.
      for (let k = 0; k < i % 40; k++) await new Promise((resolve) => setImmediate(resolve));
      writeFileSync(note, short(i));
      const replies = await Promise.all([first, second]);
      const publishedTexts = [long(i), short(i)].filter((_, k) => !isError(replies[k] as Reply) && /^Published /.test(textOf(replies[k] as Reply)));
      if (publishedTexts.length === 2) both++;
      const text = readFileSync(copy, "utf8");
      assert.ok(publishedTexts.includes(text) || (publishedTexts.length === 0 && text === earlier), `round ${String(i)}: the copy holds ${JSON.stringify(text.slice(0, 40))}… (${String(text.length)} characters); published: ${String(publishedTexts.length)}`);
    }
    console.log(`CONCURRENT notes.publish: ${String(ROUNDS)} rounds, every copy exactly an approved text that was published; both publishes ran in ${String(both)} rounds`);
  });
});
