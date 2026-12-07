// How a teaching tool writes a note (CSR-WO-2005 §1.2, CSR-WO-2013 §1.6): notes.append creates a new
// file with `wx` here; notes.replace and notes.publish write a whole file through the core's
// `cage.replace` (a new file renamed over the old one, containment/RULES.md CNT-4…CNT-10). Every write
// runs inside `serialised` for its path, so no two writes to one path in this node interleave.
//
// ClearSeal clauses it serves:
// - CAP-4 and CAP-5 (`capability/RULES.md`): `create` never opens an existing file for writing, which
//   is the structural fact notes.append's one-line recoverability basis states. A name already in use,
//   a planted hard link or symbolic link included, is refused and never opened for writing.
// - N2, and the architect's ruling on PR 117 (fix round 2, F1): two approved writes to one path in this
//   node run one after the other, in the order they arrived. Under `cage.replace` no interleaving tears
//   a file, but the lock still keeps notes.publish's read, compare and write together (so a publish that
//   compared earlier never overwrites a later one's copy), and keeps one call's rename from superseding another's before the
//   cage's after-the-fact check (CNT-7), which would report a whole write as a refusal. The lock is this
//   process's only; README (known limits) states what it does not cover.
// - It reaches outside the process only through `ctx.cage` (architecture §3.1: editions are thin).

import type { Cage } from "@clearseal/core";

import { codeOf, type Handle } from "./notes.ts";

// The writes in flight, by path: the last one queued for each path, settled or not.
const queued = new Map<string, Promise<void>>();

/** Runs `work` once every write to `path` queued before it in this process has finished, and holds the
 *  path until `work` settles: one writer per path at a time, in the order they arrived. The key is the
 *  path as given. A tool's path is its pinned root and a note name: the core refuses a root that is
 *  not canonical (an absolute path with no empty, "." or ".." segment, `containment/domain.ts`), and
 *  NOTE_NAME admits no separator, so one file has one key unless two roots name one directory through
 *  a link (README, known limits). */
export async function serialised<T>(path: string, work: () => Promise<T>): Promise<T> {
  const before = queued.get(path) ?? Promise.resolve();
  const mine = before.then(work);
  const settled = mine.then(
    () => undefined,
    () => undefined,
  );
  queued.set(path, settled);
  try {
    return await mine;
  } finally {
    // The last writer queued for this path removes the entry, so the map holds only paths in use.
    if (queued.get(path) === settled) queued.delete(path);
  }
}

/** Creates `path` with mode `wx` and writes `bytes`: "exists" if anything is already there, which is
 *  never opened for writing. The caller holds `serialised(path)`. */
export async function create(cage: Cage, path: string, bytes: Uint8Array): Promise<"created" | "exists"> {
  let handle: Handle;
  try {
    handle = await cage.open(path, "wx");
  } catch (err) {
    if (codeOf(err) === "EEXIST") return "exists";
    throw err;
  }
  try {
    await handle.writeFile(bytes);
  } finally {
    await handle.close();
  }
  return "created";
}
