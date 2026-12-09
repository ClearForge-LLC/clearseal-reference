// The mount-layout tripwire (release/RULES.md RI-39; the gate's ruling of 2026-12-09). No part of the release root may be
// mounted, overlaid or exposed anywhere else: the host's mount layout belongs to the launcher and host trust anchor, and
// this is a diagnostic beside it, Linux only. At start, before the check trusts any operator path, the node reads
// /proc/self/mountinfo and refuses when a mount exposes part of the root anywhere but at its own path: a mount of the
// root's own file system whose root field reaches the root, a source inside the root, or an overlay layer inside it.

import { readFileSync } from "node:fs";
import { posix } from "node:path";

/** One line of /proc/self/mountinfo, its escapes decoded (proc(5)). */
export interface MountEntry {
  /** The device, `major:minor`. */
  readonly device: string;
  /** The path within the mounted file system that is the root of this mount. */
  readonly root: string;
  /** Where the mount is, in this process's namespace. */
  readonly mountPoint: string;
  readonly fsType: string;
  readonly source: string;
  /** The super options, still escaped: a decoded comma would split an option. */
  readonly superOptions: string;
}

/** `\ooo` octal escapes (`\040` a space, `\011` a tab, `\012` a newline, `\134` a backslash) decoded. */
export function unescapeMount(field: string): string {
  return field.replace(/\\([0-7]{3})/g, (_, o: string) => String.fromCharCode(parseInt(o, 8)));
}

/** The entries of a mountinfo text. A line that does not have its fields is skipped: it describes nothing to refuse. */
export function parseMountinfo(text: string): MountEntry[] {
  const out: MountEntry[] = [];
  for (const line of text.split("\n")) {
    const fields = line.split(" ");
    const dash = fields.indexOf("-");
    if (dash < 6 || fields.length < dash + 4) continue;
    out.push({
      device: fields[2] as string,
      root: unescapeMount(fields[3] as string),
      mountPoint: unescapeMount(fields[4] as string),
      fsType: fields[dash + 1] as string,
      source: unescapeMount(fields[dash + 2] as string),
      superOptions: fields[dash + 3] as string,
    });
  }
  return out;
}

/**
 * An overlay's layer directories: each of `lowerdir`'s colon-separated list, `upperdir`, `workdir`, and each single
 * `lowerdir+` and `datadir+` layer. The kernel prints a backslash as `\134`, so the escapes are decoded first; a `\:`
 * is then a colon in a name, not a separator.
 */
export function overlayLayers(superOptions: string): string[] {
  const layers: string[] = [];
  for (const option of superOptions.split(",")) {
    const eq = option.indexOf("=");
    if (eq < 0) continue;
    const name = option.slice(0, eq);
    const value = unescapeMount(option.slice(eq + 1));
    if (name === "lowerdir") layers.push(...value.split(/(?<!\\):/).map((d) => d.replaceAll("\\:", ":")));
    else if (name === "upperdir" || name === "workdir" || name === "lowerdir+" || name === "datadir+") layers.push(value);
  }
  return layers.filter((d) => d.startsWith("/"));
}

/** `p` is `dir` or below it, as POSIX paths. */
const under = (p: string, dir: string): boolean => p === dir || p.startsWith(dir === "/" ? "/" : `${dir}/`);

/**
 * Every mount that exposes part of the release root anywhere but at its own path, named by its mount point and what
 * reaches the root (RI-39). `inside` is the check's containment, by path and by identity.
 * - The root's own file system: the mount holding the root gives its device and the root's path in that file system.
 *   Any mount of that device whose root field is within the root, or holds it, must show it at the root's own path.
 *   That allows the root's own mount (a read-only bind at its own path) and refuses a second mount of either.
 * - A mount's source inside the root, or an overlay's lower, upper or work directory inside it, is refused wherever it
 *   is mounted.
 */
export function mountsExposingRoot(mountinfo: string, root: string, inside: (path: string) => boolean): string[] {
  const entries = parseMountinfo(mountinfo);
  let own: MountEntry | undefined;
  for (const e of entries) if (under(root, e.mountPoint) && (own === undefined || e.mountPoint.length >= own.mountPoint.length)) own = e;
  const rootInFs = own === undefined ? undefined : posix.join(own.root, posix.relative(own.mountPoint, root));
  const found: string[] = [];
  for (const e of entries) {
    const reaches: string[] = [];
    if (own !== undefined && rootInFs !== undefined && e.device === own.device) {
      if (under(rootInFs, e.root)) {
        const shown = posix.join(e.mountPoint, posix.relative(e.root, rootInFs));
        if (shown !== root) reaches.push(`the release root again at ${shown}`);
      } else if (under(e.root, rootInFs)) {
        if (e.mountPoint !== posix.join(root, posix.relative(rootInFs, e.root))) reaches.push(`its root ${e.root}, part of the release root`);
      }
    }
    if (e.source.startsWith("/") && inside(e.source)) reaches.push(`its source ${e.source}`);
    if (e.fsType === "overlay") for (const d of overlayLayers(e.superOptions)) if (inside(d)) reaches.push(`its overlay layer ${d}`);
    if (reaches.length > 0) found.push(`${e.mountPoint} (${reaches.join(", ")})`);
  }
  return found;
}

/** This process's mountinfo, or undefined where there is none (Windows, macOS): the tripwire is then skipped. */
export function readMountinfo(): string | undefined {
  try {
    return readFileSync("/proc/self/mountinfo", "utf8");
  } catch {
    return undefined;
  }
}
