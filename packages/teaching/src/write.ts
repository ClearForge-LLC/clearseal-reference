// How a teaching tool writes a note (CSR-WO-2005 §1.2): create a new file, or write over an existing
// one only after the handle shows it is a regular file with one link. notes.append creates only;
// notes.publish creates or writes over; notes.replace writes over only. Every write runs inside
// `serialised` for its path, so no two writes to one path in this node interleave.
//
// ClearSeal clauses it serves:
// - N2, fail closed: a file that exists is opened `r+`, which neither creates nor truncates, and is
//   truncated only after the checks on the open handle pass. Mode `w` would truncate a planted hard
//   link's target before any check could run.
// - Containment (architecture §5 *Containment matching*): the cage's O_NOFOLLOW refuses a symlink at
//   the last component, but a hard link is not a link to follow. The one-link check on the handle is
//   what refuses a hard link planted in a root (README, known limits, states what it does not close).
// - CAP-4 and CAP-5 (`capability/RULES.md`): `create` never opens an existing file for writing, which
//   is the structural fact notes.append's one-line recoverability basis states.
// - N2, and the architect's ruling on PR 117 (fix round 2, F1): two approved writes to one path never
//   interleave. Without the lock, two writes that both truncate and then both write leave the shorter
//   text followed by the tail of the longer one: a copy neither approval covered. The lock is this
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

/** Writes `bytes` over the existing file at `path`: "missing" if there is none (nothing is created),
 *  "linked" if the open handle is not a regular file with exactly one link (nothing is written). The
 *  caller holds `serialised(path)`. */
export async function overwrite(cage: Cage, path: string, bytes: Uint8Array): Promise<"replaced" | "missing" | "linked"> {
  let handle: Handle;
  try {
    handle = await cage.open(path, "r+");
  } catch (err) {
    if (codeOf(err) === "ENOENT") return "missing";
    throw err;
  }
  try {
    const st = await handle.stat();
    // belt-and-suspenders: the cage fstat-s the descriptor after every open and refuses anything but a
    // regular file (CSR-WO-1006 §1.2), so this check is not reached through the core's cage; it is §1.2's
    // own statement of the rule, kept for a cage that does not make that check.
    // The control: a second name for this file may lie outside the root, and writing would change it.
    if (!st.isFile() || st.nlink !== 1) return "linked";
    // Only now, with both checks passed on this handle, is anything changed.
    await handle.truncate(0);
    await handle.writeFile(bytes);
    return "replaced";
  } finally {
    await handle.close();
  }
}
