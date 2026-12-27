// CSR-WO-3006 L2: the names in a directory, read one entry at a time, skipping one that went before it could be typed.
//
// Measured on Linux 7.0 with Node 24.21: procfs names a process that exits during the read with an unknown type
// (`proc_fill_cache` emits DT_UNKNOWN when it cannot instantiate the entry), and Node's `Dir` then calls `lstatSync`
// on `<dir>/<name>` to type it. That lstat's ENOENT rejects the read, and Node drops the rest of its batch with it.
// The default batch of 32 lost the listing: under fork churn, 6 of 200 `process.list` calls failed (CSR-WO-3006
// FEEDBACK). A batch of one entry loses only the entry that went, and the next read goes on with the one after it:
// the same answer as if the entry had been removed just before the read, which a listing never excludes. Only on
// procfs, whose names are process ids the kernel serves; any other error, and any gone entry elsewhere, still fails the
// listing.

import { join as joinPath } from "node:path";
import { appendOwn } from "./own.ts";

const descriptorOwn = Object.getOwnPropertyDescriptor;

/** What `listNames` reads: a Node `Dir` (fs/promises opendir) or a stand-in for one. */
export interface NameSource {
  read(): Promise<{ name: string } | null>;
  close(): Promise<void>;
}

/** The names in the directory read through `from`, opened by `open` (fs/promises opendir) one entry a read. Where
 *  `skipGone` (the cage: the directory is on procfs), an entry whose own lstat (Node's, to type it) finds it gone is
 *  skipped; elsewhere it fails the listing, since a file system that names entries without their type could name a
 *  file that is there under a spelling the lstat does not find. `tooMany` is thrown when the names and the skipped
 *  entries together pass `bound`, so skipping never reads without end. */
export async function listNames(open: (path: string, options: { bufferSize: number }) => Promise<NameSource>, from: string, bound: number, tooMany: () => Error, skipGone: boolean): Promise<string[]> {
  const d = await open(from, { bufferSize: 1 });
  try {
    const names: string[] = [];
    let skipped = 0;
    const at = joinPath(from, "x").slice(0, -1);
    for (;;) {
      let entry: { name: string } | null;
      try {
        entry = await d.read();
      } catch (e) {
        if (skipGone && gone(e, at)) {
          skipped += 1;
          if (names.length + skipped > bound) throw tooMany();
          continue;
        }
        throw e;
      }
      if (entry === null) return names;
      appendOwn(names, entry.name);
      if (names.length + skipped > bound) throw tooMany();
    }
  } finally {
    await d.close().catch(() => undefined);
  }
}

/** Whether `e` is Node's ENOENT from typing one entry directly inside the directory read through `at` (its path with
 *  a trailing separator), read from the error's own data properties, never a getter. */
function gone(e: unknown, at: string): boolean {
  if (typeof e !== "object" || e === null) return false;
  const code = descriptorOwn(e, "code")?.value as unknown;
  const path = descriptorOwn(e, "path")?.value as unknown;
  if (code !== "ENOENT" || typeof path !== "string" || !path.startsWith(at)) return false;
  const name = path.slice(at.length);
  return name.length > 0 && !name.includes("/") && !name.includes("\\");
}
