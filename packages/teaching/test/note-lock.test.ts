// The architect's ruling D4 (CSR-WO-2013a): notes.read and notes.publish hold the note's path, the same
// `serialised` lock notes.replace holds, so in one node a read or a publish never races a replace of the
// same note. Without the lock, a replace that renames a new note over the one a read has just opened makes
// the core's cage refuse the read (CNT-1: the descriptor's file has no name left).
//
// Proven deterministically. Each call gets its own core cage. The replace's cage holds its rename until the
// other call has opened the note; the other call's cage holds that open, after the real open and before the
// cage's post-open check, until the rename has landed. Where the code lets the two calls interleave, the
// gates force a rename into the other call's open, every time. Where the lock holds the other call back, its
// open never comes, the rename's gate gives up after PATIENCE_MS, and the calls run one after the other.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { open as openFile, rename as renameFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";

import { cagePolicy, type CageEffects, parseDomain, type Cage, type PinnableTool, recordingCageFactory } from "@clearseal/core";

import { cleanup, definitionsFor, notesRoot, publishRootOf } from "./node.ts";

type Context = Parameters<PinnableTool["handler"]>[1];
type Result = Awaited<ReturnType<PinnableTool["handler"]>>;

/** How long a gate waits for the other call before it lets its own call go on. */
const PATIENCE_MS = 1_000;

const A = "The note before the replace.\n";
const B = "The note after the replace, longer than before.\n";

let root: string;
let published: string;

/** A moment that is marked once; `wait` resolves true when it comes, false after PATIENCE_MS. */
function moment(): { mark: () => void; wait: () => Promise<boolean> } {
  let mark = (): void => undefined;
  const reached = new Promise<void>((resolve) => (mark = resolve));
  return {
    mark,
    wait: () => {
      let timer: NodeJS.Timeout | undefined;
      const patience = new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), PATIENCE_MS)));
      return Promise.race([reached.then(() => true), patience]).finally(() => clearTimeout(timer));
    },
  };
}

/** The core's cage over both roots, with these effects added to Node's own. */
function cageWith(effects: Partial<CageEffects>): Cage {
  const base: CageEffects = {
    open: (path, flags) => openFile(path, flags),
    connect: () => Promise.reject(new Error("no network in this test")),
    service: () => Promise.reject(new Error("no service in this test")),
  };
  return recordingCageFactory(parseDomain([`fs:${root}`, `fs:${published}`]), cagePolicy("state_change"), { ...base, ...effects })();
}

/** Two gated cages for one note: the replace's, whose rename over the note waits for the other call's open
 *  of it, and the other call's, whose open of the note waits, inside the cage, for that rename. */
function gated(note: string): { writer: Cage; other: Cage } {
  const opened = moment();
  const renamed = moment();
  const writer = cageWith({
    rename: async (from, to) => {
      if (to === note) await opened.wait();
      await renameFile(from, to);
      if (to === note) renamed.mark();
    },
  });
  const other = cageWith({
    open: async (path, flags) => {
      const handle = await openFile(path, flags);
      if (path === note) {
        opened.mark();
        await renamed.wait();
      }
      return handle;
    },
  });
  return { writer, other };
}

const tool = (name: string): PinnableTool => {
  const t = definitionsFor(root).find((d) => d.name === name);
  assert.ok(t !== undefined, name);
  return t;
};
const context = (cage: Cage): Context => ({ principal: { sub: "user-1" }, signal: new AbortController().signal, protocolVersion: "2026-07-28", clientCapabilities: {}, cage }) as unknown as Context;
const said = (r: Result): string => ((r as { content?: { text?: string }[] }).content ?? []).map((c) => c.text ?? "").join("");
/** What each call reported: its text, or what it threw (a containment refusal among them). */
const reported = (calls: Promise<Result>[]): Promise<string[]> => Promise.allSettled(calls).then((all) => all.map((s) => (s.status === "fulfilled" ? said(s.value) : `threw: ${String(s.reason)}`)));

before(() => {
  root = notesRoot();
  published = publishRootOf(root);
});
after(() => {
  cleanup(root);
});

void describe("D4: notes.read and notes.publish hold the note's lock (CSR-WO-2013a)", () => {
  void it("notes.read during a replace of the same note waits for it: never refused, and it reads the replaced note whole", async () => {
    const note = `${root}/read-lock.md`;
    writeFileSync(note, A);
    const { writer, other } = gated(note);
    const replace = tool("notes.replace").handler({ name: "read-lock.md", text: B }, context(writer));
    const read = tool("notes.read").handler({ name: "read-lock.md" }, context(other));
    assert.deepEqual(await reported([replace, read]), ["Replaced the text of read-lock.md.", B]);
  });

  void it("notes.publish during a replace of the same note waits for it: never refused, and it publishes the replaced note's approved text", async () => {
    const note = `${root}/publish-lock.md`;
    writeFileSync(note, A);
    const { writer, other } = gated(note);
    const replace = tool("notes.replace").handler({ name: "publish-lock.md", text: B }, context(writer));
    const publish = tool("notes.publish").handler({ name: "publish-lock.md", text: B }, context(other));
    assert.deepEqual(await reported([replace, publish]), ["Replaced the text of publish-lock.md.", `Published publish-lock.md (${String(B.length)} bytes).`]);
    assert.equal(readFileSync(`${published}/publish-lock.md`, "utf8"), B);
  });
});
