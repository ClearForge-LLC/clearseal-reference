// The architect's ruling on PR 117, fix round 2 (F1): two approved writes to one path in this node run
// one after the other, in the order they arrived. The writes go through the core's cage.replace
// (CSR-WO-2013 §1.6), a new file renamed over the old one, so two writes no longer tear a file into a
// hybrid. Without src/write.ts's `serialised`, two things still go wrong. One call's rename can supersede
// the other's before the other's after-the-fact check (containment/RULES.md CNT-7), which then reports a
// whole write as a containment refusal. And a publish that compared before another publish wrote can
// overwrite that later publish's copy with the earlier text.
//
// Proven two ways. First, deterministically: the handlers run against the core's cage with its rename
// seam gated, and with each call's replace and each read handle's close waiting for a named moment in the
// other call. Where the code lets the two calls interleave, the gates force the interleaving above, every
// time. Where the lock holds the second call back, its moment never comes, the first call's gate gives up
// after PATIENCE_MS, and the calls run one after the other. Second, concurrently, on a real node over
// HTTP: rounds of two calls at once, and every copy must be exactly one approved text.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { open as openFile, rename as renameFile } from "node:fs/promises";
import { basename } from "node:path";
import { after, before, describe, it } from "node:test";

import { cagePolicy, type CageEffects, parseDomain, type Cage, type PinnableTool, recordingCageFactory } from "@clearseal/core";

import { APPROVABLE_TEXT } from "../src/notes.ts";
import { approvalOf, cleanup, decideByLink, definitionsFor, isError, mcp, type Node, notesRoot, openWindow, pin, publishRootOf, redeeming, type Reply, startNode, TestIssuer, textOf, windowPolicy } from "./node.ts";

type Context = Parameters<PinnableTool["handler"]>[1];
type Result = Awaited<ReturnType<PinnableTool["handler"]>>;

/** How long a gate waits for the other call's moment before it lets its own call go on. Only a call the
 *  lock holds back is waited on this long; an interleaving the code allows arrives in milliseconds. */
const PATIENCE_MS = 1_000;

/** The core's refusal of a call whose arguments were not validated within its deadline (the core's
 *  validationTimeoutMs, 2 s): refused before the handler, so the call wrote nothing. On a loaded Windows
 *  runner one call of one round met it (CSR-WO-2023 item 1; FEEDBACK §0.1). */
const VALIDATION_TIMEOUT = { code: -32602, message: "The arguments could not be validated within the time limit" };
const timedOut = (r: Reply): boolean => {
  const error = (r.json as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  return error?.code === VALIDATION_TIMEOUT.code && error.message === VALIDATION_TIMEOUT.message;
};
/** How many rows of that refusal the node's audit gained since `from`: each refusal a test reads as the
 *  deadline's must be the core's own `validation-timeout` row, so an answer that only reads like one (another
 *  refusal under the same words) fails (CSR-WO-2023 adversarial pass, B1). */
const deadlineRows = (lines: readonly string[], from: number): number => lines.slice(from).filter((l) => l.startsWith("validation-timeout ")).length;
/** How many rounds a concurrent test may lose to that refusal. A lost round is run again, so ROUNDS rounds
 *  still have both calls write; past this bound the test fails, naming the count. */
const MAX_TIMED_OUT = 10;

/** Two approved texts, different lengths. */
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

/** The core's cage for the notes and publish roots, gated. Each `replace` of `target` is w1, w2, … in the
 *  order called, and each rename over `target` is w1, w2, … in the order made; each handle opened to read
 *  `source` is r1, r2, …. A step marks `<role>.<step>:begun`, waits for the moment `gates["<role>.<step>"]`
 *  names (if any), and marks `<role>.<step>` when it is done. The steps: `replace` (before the core's
 *  replace starts), `rename` (after the core's rename has landed, before its CNT-7 check) and `close`. */
function gatedCage(m: Moments, target: string, source: string, gates: Record<string, string>): Cage {
  const gate = async (step: string): Promise<void> => {
    m.mark(`${step}:begun`);
    const name = gates[step];
    if (name !== undefined) await m.wait(name);
  };
  let renames = 0;
  const effects: CageEffects = {
    open: (path, flags) => openFile(path, flags),
    connect: () => Promise.reject(new Error("no network in this test")),
    service: () => Promise.reject(new Error("no service in this test")),
    rename: async (from, to) => {
      await renameFile(from, to);
      if (to !== target) return;
      const step = `w${String(++renames)}.rename`;
      m.mark(step);
      await gate(step);
    },
  };
  const real = recordingCageFactory(parseDomain([`fs:${root}`, `fs:${published}`]), cagePolicy("state_change"), effects)();
  let replaces = 0;
  let reads = 0;
  return {
    open: async (path, mode) => {
      const handle = await real.open(path, mode);
      if (path !== source || mode !== "r") return handle;
      const role = `r${String(++reads)}`;
      m.mark(`${role}.open`);
      return new Proxy(handle, {
        get(h, prop) {
          const value: unknown = Reflect.get(h, prop, h);
          if (typeof value !== "function") return value;
          if (prop !== "close") return (value as (...a: unknown[]) => unknown).bind(h);
          return async () => {
            await gate(`${role}.close`);
            await h.close();
            m.mark(`${role}.close`);
          };
        },
      });
    },
    replace: async (path, bytes) => {
      if (path !== target) return real.replace(path, bytes);
      const step = `w${String(++replaces)}.replace`;
      await gate(step);
      await real.replace(path, bytes);
      m.mark(step);
    },
    connect: (host, port) => real.connect(host, port),
    service: (name) => real.service(name),
    list: (dir) => real.list(dir),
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
/** What each call reported: its text, or what it threw (a containment refusal among them), as a string,
 *  so that the test's own assertion compares them. */
const reported = (calls: Promise<Result>[]): Promise<string[]> => Promise.allSettled(calls).then((all) => all.map((s) => (s.status === "fulfilled" ? said(s.value) : `threw: ${String(s.reason)}`)));
/** What a copy holds, said plainly. */
const describeBytes = (text: string): string => (text === A ? "exactly A" : text === B ? "exactly B" : JSON.stringify(text.slice(0, 80)));

before(() => {
  root = notesRoot();
  published = publishRootOf(root);
});
after(() => {
  cleanup(root);
});

void describe("F1, deterministic: the gates force the interleaving wherever the code allows it", () => {
  // The first call's rename lands, then the second call's replace runs whole and renames over it, and only
  // then does the first call's CNT-7 check run: it finds the path naming a file it did not write.
  const interleave = { "w2.replace": "w1.rename", "w1.rename": "w2.rename" };

  void it("notes.replace: two approved replaces of one note never interleave; both are reported replaced, and the note is the later text, whole", async () => {
    const note = `${root}/replace-race.md`;
    writeFileSync(note, "Before either replace.\n");
    const m = new Moments();
    const cage = gatedCage(m, note, note, interleave);
    const replace = tool("notes.replace");
    const first = replace.handler({ name: "replace-race.md", text: A }, context(cage));
    assert.equal(await m.wait("w1.replace:begun"), true, "the first replace checked the note and began to write");
    const second = replace.handler({ name: "replace-race.md", text: B }, context(cage));
    const results = await reported([first, second]);
    assert.deepEqual(results, ["Replaced the text of replace-race.md.", "Replaced the text of replace-race.md."]);
    const now = readFileSync(note, "utf8");
    assert.equal(now, B, `the note holds ${describeBytes(now)}`);
  });

  void it("notes.publish: the note swapped between two approved publishes' compares, both writing over a copy, never interleave; both are reported published, and the copy is the later text, whole", async () => {
    const note = `${root}/publish-race.md`;
    const copy = `${published}/publish-race.md`;
    writeFileSync(note, A);
    writeFileSync(copy, "An earlier copy.\n");
    const m = new Moments();
    const cage = gatedCage(m, copy, note, interleave);
    const publish = tool("notes.publish");
    const first = publish.handler({ name: "publish-race.md", text: A }, context(cage));
    assert.equal(await m.wait("w1.replace:begun"), true, "the first publish compared and began to write the copy");
    writeFileSync(note, B);
    const second = publish.handler({ name: "publish-race.md", text: B }, context(cage));
    const results = await reported([first, second]);
    assert.deepEqual(results, [`Published publish-race.md (${String(A.length)} bytes).`, `Published publish-race.md (${String(B.length)} bytes).`]);
    const now = readFileSync(copy, "utf8");
    assert.equal(now, B, `the copy holds ${describeBytes(now)}`);
  });

  void it("notes.publish: two approved publishes that make a new copy never interleave; both are reported published, and the copy is the later text, whole", async () => {
    const note = `${root}/create-race.md`;
    const copy = `${published}/create-race.md`;
    writeFileSync(note, A);
    const m = new Moments();
    // There is no copy yet: the first rename makes it, and the second renames over it.
    const cage = gatedCage(m, copy, note, interleave);
    const publish = tool("notes.publish");
    const first = publish.handler({ name: "create-race.md", text: A }, context(cage));
    assert.equal(await m.wait("w1.replace:begun"), true, "the first publish compared and began to write the copy");
    writeFileSync(note, B);
    const second = publish.handler({ name: "create-race.md", text: B }, context(cage));
    const results = await reported([first, second]);
    assert.deepEqual(results, [`Published create-race.md (${String(A.length)} bytes).`, `Published create-race.md (${String(B.length)} bytes).`]);
    const now = readFileSync(copy, "utf8");
    assert.equal(now, B, `the copy holds ${describeBytes(now)}`);
  });

  void it("notes.publish: a publish held between its compare and its write is never overtaken by a later publish: the copy is the later approval's text", async () => {
    // Why the read and the compare sit inside the lock: A compares, B compares and publishes, then A
    // writes. The copy is whole, but it would be A while the note, and the later approval, say B.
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
    const results = await reported([first, second]);
    assert.deepEqual(results, [`Published stale-race.md (${String(A.length)} bytes).`, `Published stale-race.md (${String(B.length)} bytes).`]);
    const now = readFileSync(copy, "utf8");
    assert.equal(now, readFileSync(note, "utf8"), `the copy holds ${describeBytes(now)}, the note B`);
  });
});

type Call = (name: string, args: Record<string, unknown>, sub: string, requestId?: string) => Promise<Reply>;
// The longest text a call may carry, and a short one, different in every round.
const long = (i: number): string => `${String(i).padStart(4, "0")} ${"L".repeat(APPROVABLE_TEXT - 5)}`;
const short = (i: number): string => `${String(i).padStart(4, "0")} short\n`;

/** One round: two replaces of one note at once, by `sub`. Every call is answered replaced, or refused at
 *  the validation deadline (which writes nothing, and which the node's audit `lines` record); any other
 *  answer fails the round. The note is then exactly the text of a call that replaced it, or, when neither
 *  did, what it held before. `both` is true when both calls replaced it: only such a round tests two writers. */
async function replaceRound(call: Call, note: string, i: number, lines: readonly string[], sub: string): Promise<{ both: boolean; text: string }> {
  const before = readFileSync(note, "utf8");
  const audited = lines.length;
  const texts = [long(i), short(i)];
  const name = basename(note);
  const replies = await Promise.all(texts.map((text) => call("notes.replace", { name, text }, sub)));
  const replaced = texts.filter((_, k) => !timedOut(replies[k] as Reply));
  assert.equal(deadlineRows(lines, audited), 2 - replaced.length, `round ${String(i)}: each refusal at the deadline is the core's validation-timeout row`);
  for (const r of replies) if (!timedOut(r)) assert.equal(textOf(r), `Replaced the text of ${name}.`, r.text.slice(0, 200));
  const text = readFileSync(note, "utf8");
  assert.ok(replaced.includes(text) || (replaced.length === 0 && text === before), `round ${String(i)}: the note holds ${JSON.stringify(text.slice(0, 40))}… (${String(text.length)} characters); replaced by ${String(replaced.length)} of 2 calls`);
  return { both: replaced.length === 2, text };
}

/** `rounds` rounds in which both calls replaced the note; a round a call lost to the validation deadline is
 *  run again, and past MAX_TIMED_OUT such rounds the test fails. */
async function replaceRounds(call: Call, note: string, rounds: number, lines: readonly string[], sub = "agent-a"): Promise<{ long: number; short: number; timedOut: number }> {
  const seen = { long: 0, short: 0, timedOut: 0 };
  for (let i = 0; seen.long + seen.short < rounds; i++) {
    const { both, text } = await replaceRound(call, note, i, lines, sub);
    if (both) {
      seen[text === long(i) ? "long" : "short"]++;
      continue;
    }
    seen.timedOut++;
    assert.ok(seen.timedOut <= MAX_TIMED_OUT, `round ${String(i)}: ${String(seen.timedOut)} rounds refused at the validation deadline, past ${String(MAX_TIMED_OUT)}`);
  }
  return seen;
}

void describe("F1, concurrent: two calls at once on a real node, over HTTP", () => {
  let issuer: TestIssuer;
  let node: Node | undefined;
  const ROUNDS = 400;
  const now = (): number => Math.floor(Date.now() / 1000);
  const audit = (): string[] => {
    if (node === undefined) throw new Error("the node did not start");
    return node.lines;
  };
  const call: Call = (name, args, sub, requestId) => {
    if (node === undefined) throw new Error("the node did not start");
    return mcp(node.t, "tools/call", { name, arguments: args }, { name, token: issuer.mint(TestIssuer.claims(now(), { sub })), ...(requestId === undefined ? {} : { meta: redeeming(requestId) }) });
  };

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
    const seen = await replaceRounds(call, note, ROUNDS, audit());
    console.log(`CONCURRENT notes.replace: ${String(ROUNDS)} rounds, every note exactly one text (the long one last ${String(seen.long)} times, the short one ${String(seen.short)}); rounds run again after a call met the validation deadline: ${String(seen.timedOut)}`);
  });

  void it(`notes.publish: ${String(ROUNDS)} rounds of two approved publishes at once, the note swapped while both are in flight; the copy is always exactly an approved text that was published`, async () => {
    const note = `${root}/concurrent-publish.md`;
    const copy = `${published}/concurrent-publish.md`;
    let principal = 0;
    let timedOutCalls = 0;
    const approve = async (text: string): Promise<{ sub: string; requestId: string }> => {
      const sub = `publisher-${String(++principal)}`;
      let audited = audit().length;
      let first = await call("notes.publish", { name: "concurrent-publish.md", text }, sub);
      // Refused at the validation deadline, the call asked for nothing: it is asked again, within the bound.
      while (timedOut(first)) {
        assert.equal(deadlineRows(audit(), audited), 1, "the refusal at the deadline is the core's validation-timeout row");
        assert.ok(++timedOutCalls <= MAX_TIMED_OUT, `${String(timedOutCalls)} approval requests refused at the validation deadline, past ${String(MAX_TIMED_OUT)}`);
        audited = audit().length;
        first = await call("notes.publish", { name: "concurrent-publish.md", text }, sub);
      }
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
    console.log(`CONCURRENT notes.publish: ${String(ROUNDS)} rounds, every copy exactly an approved text that was published; both publishes ran in ${String(both)} rounds; approval requests asked again after meeting the validation deadline: ${String(timedOutCalls)}`);
  });
});

void describe("CSR-WO-2023 item 1: a call refused at the validation deadline, in a concurrent round", () => {
  // The node's first validation worker is ready and answers no validation; the next is the core's own. The
  // first round's first job goes to it and is refused at the core's deadline, as the round on the loaded
  // Windows runner was (FEEDBACK §0.1); the other call is validated by the second worker and replaces.
  const HANG = new URL("../../core/test/fixtures/hang-on-validate-worker.ts", import.meta.url);
  const REAL = new URL("../../core/src/transport/schema-worker.ts", import.meta.url);
  let issuer: TestIssuer;
  let node: Node | undefined;
  const now = (): number => Math.floor(Date.now() / 1000);
  const call: Call = (name, args, sub) => {
    if (node === undefined) throw new Error("the node did not start");
    return mcp(node.t, "tools/call", { name, arguments: args }, { name, token: issuer.mint(TestIssuer.claims(now(), { sub })) });
  };

  before(async () => {
    issuer = await TestIssuer.start();
    const manifest = pin(definitionsFor(root), root, "one-writer-deadline-manifest");
    let spawns = 0;
    node = await startNode(issuer, root, manifest, { ...windowPolicy(root, ["notes.replace"]), RATE_LIMIT_BURST: "1000000", RATE_LIMIT_REFILL_PER_MINUTE: "6000000" }, definitionsFor(root), () => (spawns++ === 0 ? HANG : REAL));
    // Its own principal: the window's notification is found by principal and tool, and an earlier node's
    // window for agent-a points at a listener that is closed.
    const { proposed, opened } = await openWindow(node.t, "agent-b", "notes.replace");
    assert.deepEqual([proposed.status, opened.status], [202, 200], `${proposed.text} ${opened.text}`);
  });
  after(async () => {
    try {
      await node?.close();
    } finally {
      await issuer.close();
    }
  });

  void it("the round is not counted: the note is exactly the other call's text, and the rounds after it run whole", async () => {
    const note = `${root}/deadline-replace.md`;
    writeFileSync(note, "Before the rounds.\n");
    if (node === undefined) throw new Error("the node did not start");
    const seen = await replaceRounds(call, note, 5, node.lines, "agent-b");
    assert.deepEqual([seen.timedOut, seen.long + seen.short], [1, 5], "one round lost to the deadline, run again; five rounds in which both calls replaced the note");
  });
});
