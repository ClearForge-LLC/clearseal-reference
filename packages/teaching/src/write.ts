// How a teaching tool writes a note (CSR-WO-2005 §1.2): create a new file, or write over an existing
// one only after the handle shows it is a regular file with one link. notes.append creates only;
// notes.publish creates or writes over; notes.replace writes over only.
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
// - It reaches outside the process only through `ctx.cage` (architecture §3.1: editions are thin).

import type { Cage } from "@clearseal/core";

import type { Handle } from "./notes.ts";

const codeOf = (err: unknown): unknown => (err as { code?: unknown } | null)?.code;

/** Writes all of `bytes` from the handle's start, and closes it. */
async function writeAndClose(handle: Handle, bytes: Uint8Array): Promise<void> {
  try {
    await handle.writeFile(bytes);
  } finally {
    await handle.close();
  }
}

/** Creates `path` with mode `wx` and writes `bytes`: "exists" if anything is already there, which is
 *  never opened for writing. */
export async function create(cage: Cage, path: string, bytes: Uint8Array): Promise<"created" | "exists"> {
  let handle: Handle;
  try {
    handle = await cage.open(path, "wx");
  } catch (err) {
    if (codeOf(err) === "EEXIST") return "exists";
    throw err;
  }
  await writeAndClose(handle, bytes);
  return "created";
}

/** Writes `bytes` over the existing file at `path`: "missing" if there is none (nothing is created),
 *  "linked" if the open handle is not a regular file with exactly one link (nothing is written). */
export async function overwrite(cage: Cage, path: string, bytes: Uint8Array): Promise<"replaced" | "missing" | "linked"> {
  let handle: Handle;
  try {
    handle = await cage.open(path, "r+");
  } catch (err) {
    if (codeOf(err) === "ENOENT") return "missing";
    throw err;
  }
  let st: Awaited<ReturnType<Handle["stat"]>>;
  try {
    st = await handle.stat();
  } catch (err) {
    await handle.close();
    throw err;
  }
  // belt-and-suspenders: the cage fstat-s the descriptor after every open and refuses anything but a
  // regular file (CSR-WO-1006 §1.2), so this check is not reached through the core's cage; it is §1.2's
  // own statement of the rule, kept for a cage that does not make that check.
  // The control: a second name for this file may lie outside the root, and writing would change it.
  if (!st.isFile() || st.nlink !== 1) {
    await handle.close();
    return "linked";
  }
  // Only now, with both checks passed on this handle, is anything changed.
  await handle.truncate(0);
  await writeAndClose(handle, bytes);
  return "replaced";
}
