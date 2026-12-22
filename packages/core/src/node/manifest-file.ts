// The node's reader for the operator's files (CSR-WO-1007b §1.6): the manifest, the window policy, and the release key
// set. In a module of its own, free of the rest of the core, so the release check at start reads the manifest and the
// key set before any other covered module is evaluated (release/RULES.md RI-18). node/start.ts re-exports it.

import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

import { ManifestError } from "../pinning/manifest-error.ts";

/**
 * Why the file a descriptor holds is not the file at the path it was opened through: two different
 * faults, told apart rather than guessed (CSR-WO-1007b §1.6). If the path still resolves to the file
 * that was opened, the difference is a link on the way. If it does not, the file was renamed, replaced
 * or removed between the open and the check, and saying "symbolic link" would send the operator looking
 * for something that is not there.
 */
export function manifestPathFault(real: string | undefined, path: string): string {
  let resolved: string | undefined;
  try {
    resolved = realpathSync(resolve(path));
  } catch {
    resolved = undefined;
  }
  if (resolved !== undefined && resolved === real) return "the manifest's path passes through a symbolic link: a node reads its committed manifest from a path with no link on the way";
  return "the manifest file changed while it was being opened (it was renamed, replaced or removed): a node reads one file, once";
}

/** The manifest as read: the path opened, and its bytes, read once from one descriptor. */
export interface ManifestFile {
  readonly path: string;
  readonly bytes: Buffer;
}

/**
 * The approved manifest's bytes: read once, from a regular file. The path must be absolute, or a
 * `file:` URL; anything else (a relative path, a data or http URL) refuses start. On POSIX the open
 * carries O_NOFOLLOW (a link at the leaf is refused by the kernel, in the open itself) and
 * O_NONBLOCK (a FIFO cannot make it wait); the descriptor is then fstat-ed, and anything but a
 * regular file refuses start; and a link anywhere on the way refuses start (on Linux, from the
 * descriptor's own path, so a swap between the check and the read is caught). The text is read from that descriptor, so what was checked is what is
 * read. On Windows there is no O_NOFOLLOW: a link at the leaf is refused by an lstat before the
 * open, and a link swapped in between the two is followed (the edition's OS cage, and the file's
 * ownership, are the boundary there).
 */
export function readManifestFile(manifestPath: string | URL): ManifestFile {
  let path: string;
  if (manifestPath instanceof URL) {
    if (manifestPath.protocol !== "file:") throw new ManifestError(`the manifest path is a ${manifestPath.protocol} URL: a node reads its committed manifest from a file`);
    path = fileURLToPath(manifestPath);
  } else if (typeof manifestPath === "string" && isAbsolute(manifestPath)) {
    path = manifestPath;
  } else {
    throw new ManifestError("the manifest path must be absolute, or a file: URL");
  }
  const win = process.platform === "win32";
  if (win) {
    let link = false;
    try {
      link = lstatSync(path).isSymbolicLink();
    } catch {
      // The open below reports it.
    }
    if (link) throw new ManifestError("the manifest is a symbolic link: a node reads its committed manifest from a regular file");
  }
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | (win ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK));
  } catch (err) {
    const code = err instanceof Error && "code" in err ? String(err.code) : "error";
    throw new ManifestError(`the manifest cannot be read (${code}): a node without a manifest does not start`, { cause: err });
  }
  try {
    if (!fstatSync(fd).isFile()) throw new ManifestError("the manifest is not a regular file: a node reads its committed manifest from a regular file");
    // No link anywhere on the way, not only at the leaf: the file opened must be the file at the path
    // named. On Linux the descriptor's own path is read (so a directory swapped for a link between
    // the name and the open is caught too); on the other POSIX systems the path is resolved.
    if (!win) {
      let real: string | undefined;
      try {
        real = realpathSync(process.platform === "linux" ? `/proc/self/fd/${String(fd)}` : path);
      } catch {
        real = undefined;
      }
      if (real !== resolve(path)) throw new ManifestError(manifestPathFault(real, path));
    }
    return { path: resolve(path), bytes: readFileSync(fd) };
  } finally {
    closeSync(fd);
  }
}

