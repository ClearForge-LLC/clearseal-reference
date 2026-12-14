// The distribution digest (CSR-WO-2019 §1.1; release/RULES.md RI-1…RI-10). One SHA-256 over a canonical
// listing of every file a running node can load from its install, the name of the edition it serves and the
// manifest's hashed part, so a changed byte in a handler, in the core or in a production dependency changes
// it, and so does a file added to or removed from the covered set.
//
// The covered set is found the way Node finds modules, not the way the lockfile describes them: from the
// core and the edition, every `node_modules` directory on a covered package's search path, and every package
// installed in one. A release is a production install from packed tarballs, with no development dependency
// and no `.bin` (RULES.md, *The release recipe*), so nothing under its root is a link: a link anywhere under
// the root is refused (RI-8, the architect's ruling on PR #139), and the listing never follows one.
//
// What this is not: enforcement. Nothing here refuses a node's start (part B does). And a process cannot
// prove its own integrity to itself: code that rewrites this file as well as a handler is answered only
// by a verifier outside the node (RULES.md, *The limits*).

import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync, type Stats } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

import { byIdentity, canonicalJson, parseCanonicalJson } from "../pinning/canonical.ts";

/** The domain label the digest covers, so no other hashed object can pass for a distribution. */
export const DISTRIBUTION_CONTEXT = "clearseal-distribution-v1\n";

/** The core's package name, the first package of every distribution. */
export const CORE_PACKAGE = "@clearseal/core";

/** One line of the listing (RI-6): a regular file by its bytes (RI-7). */
export interface ListingEntry {
  /** The file's path relative to the distribution root, its segments joined by `/`. */
  readonly path: string;
  readonly mode: "regular";
  readonly size: number;
  /** SHA-256 of the file's bytes, lower-case hex. */
  readonly sha256: string;
}

export interface Listing {
  /** The edition the node imports (RI-1). */
  readonly edition: string;
  readonly entries: readonly ListingEntry[];
  /** Every covered package's directory, relative to the root, sorted. */
  readonly packages: readonly string[];
  /** The identity (device and inode) of every directory and file under the root, the root included, with its listed
   *  path ("" for the root): what a second name for anything inside the root is recognised by (RI-15, RI-23). */
  readonly identities: ReadonlyMap<string, string>;
}

/** An identity as the key `identities` holds it. */
const identityKey = (dev: bigint, ino: bigint): string => `${String(dev)}:${String(ino)}`;

/**
 * `text` with every control and format character written as a `\uXXXX` escape (RI-28): a refusal names paths whose
 * file names a tree-writer chose, and one with a newline or an escape sequence would forge a line, or drive the
 * operator's terminal, on stderr.
 */
export function printable(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (c) => `\\u${(c.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`);
}

/** A distribution the listing cannot describe. Every refusal names what is wrong and where, printably (RI-28). */
export class ReleaseError extends Error {
  override name = "ReleaseError";
  constructor(message: string) {
    super(printable(message));
  }
}

/** A SHA-256 in lower-case hex. */
export const HEX64 = /^[0-9a-f]{64}$/;

/**
 * `p` as the root-relative path the listing names it by (RI-5): `/` between segments on every platform. The path
 * module is the platform's; a test passes `path.win32` to hold the Windows separator to the rule on any runner.
 */
export function listed(root: string, p: string, api: { relative(from: string, to: string): string; sep: string } = { relative, sep }): string {
  return api.relative(root, p).split(api.sep).join("/");
}

/**
 * The one resolver for every path the release tool and the start check are given, and for the root (RI-15): the
 * kernel's meaning, `realpathSync.native`. Node's own `realpathSync` collapses `x/..` before it follows `x`, where the
 * kernel follows `x` first, so a path it resolves is not always the file an open of the same spelling reaches.
 */
export function resolved(p: string): string {
  return realpathSync.native(p);
}

/** `resolved(p)`, or undefined where the resolver cannot follow it: a directory it cannot place is refused (RI-8). */
function resolvedOrNone(p: string): string | undefined {
  try {
    return resolved(p);
  } catch {
    return undefined;
  }
}

/** Is `p` the root or inside it? Both are real paths. */
export function inside(root: string, p: string): boolean {
  const r = relative(root, p);
  return r === "" || (r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r));
}

/** A file's identity, its device and inode as the kernel reports them, or undefined when it cannot be read. */
export type Identity = (p: string) => { readonly dev: bigint; readonly ino: bigint } | undefined;

const statIdentity: Identity = (p) => {
  try {
    const st = statSync(p, { bigint: true });
    return { dev: st.dev, ino: st.ino };
  } catch {
    return undefined;
  }
};

/**
 * Where `p` lies under `root`, as a listed path, or undefined when it lies outside (RI-15, RI-23). Decided by path, after
 * the one resolver (a file not yet made by its directory's real path), and by identity: when `p` or any of its ancestors
 * has the device and inode of a directory or file under the root (`identities`, recorded by the listing's walk), it is
 * a second name for something inside, such as a bind mount of the root, of a directory inside it, or of a file inside
 * it, or a hard link. `identity` is the kernel's unless a test passes its own.
 */
export function whereInRoot(root: string, p: string, identities: ReadonlyMap<string, string>, identity: Identity = statIdentity): string | undefined {
  let real: string;
  try {
    real = resolved(p);
  } catch {
    try {
      real = join(resolved(dirname(p)), basename(p));
    } catch {
      real = p;
    }
  }
  if (inside(root, real)) return listed(root, real);
  for (let a = real; ; a = dirname(a)) {
    const id = identity(a);
    // A file system that reports no inode (0) cannot be compared by identity; the path test above stands alone there.
    const at = id === undefined || id.ino === 0n ? undefined : identities.get(identityKey(id.dev, id.ino));
    if (at !== undefined) {
      const rest = listed(a, real);
      return at === "" ? rest : rest === "" ? at : `${at}/${rest}`;
    }
    if (dirname(a) === a) return undefined;
  }
}

/** What is at `p` itself, never following a link, or undefined when nothing is. */
function present(p: string): Stats | undefined {
  try {
    return lstatSync(p);
  } catch (err) {
    if ((err as { code?: unknown }).code === "ENOENT") return undefined;
    throw err;
  }
}

/**
 * RI-8: nothing under the root is a link. Every entry below the root is examined with `lstat`, which reports a
 * Windows junction as a link too, and the first link is refused by its path. Nothing below is followed, so
 * after this the paths the listing walks are the paths Node and the kernel resolve.
 */
function refuseLinks(dir: string, root: string, identities: Map<string, string>): void {
  for (const raw of readdirSync(dir, { encoding: "buffer" })) {
    // A name that is not UTF-8 would be read back as another name (U+FFFD), so lstat would examine that other entry.
    const name = raw.toString("utf8");
    if (!Buffer.from(name, "utf8").equals(raw)) throw new ReleaseError(`${listed(root, dir) || "."}: an entry whose name is not UTF-8 cannot be examined by its name; it is refused (RI-8)`);
    const p = join(dir, name);
    const st = lstatSync(p, { bigint: true });
    if (st.isSymbolicLink()) throw new ReleaseError(`${listed(root, p)} is a link (a symbolic link or a junction): nothing under a release's root is a link (RI-8)`);
    // A directory is where the kernel says it is: a reparse point lstat reports as a directory (a junction to a volume
    // GUID path, on Windows) resolves elsewhere, and is refused as a link is (RI-8).
    if (st.isDirectory() && resolvedOrNone(p) !== p) throw new ReleaseError(`${listed(root, p)} resolves elsewhere (a mount point or a junction lstat reports as a directory): nothing under a release's root is a link (RI-8)`);
    // RI-23: every directory and file is recorded by its identity, so a second name for it outside the root is known.
    identities.set(identityKey(st.dev, st.ino), listed(root, p));
    if (st.isDirectory()) refuseLinks(p, root, identities);
  }
}

/** A package directory's manifest, parsed strictly. Every covered package has one (RI-3). */
function packageJson(dir: string, root: string): Record<string, unknown> {
  const file = join(dir, "package.json");
  if (present(file)?.isFile() !== true) throw new ReleaseError(`${listed(root, dir)} has no package.json: every directory installed in a searched node_modules is a package with one (RI-3)`);
  let value: unknown;
  try {
    value = parseCanonicalJson(readFileSync(file, "utf8"));
  } catch {
    throw new ReleaseError(`${listed(root, file)} is not JSON with unique members`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ReleaseError(`${listed(root, file)} is not an object`);
  return value as Record<string, unknown>;
}

/**
 * The package directories installed in one searched node_modules directory (RI-3): each entry is a package, or
 * an `@scope` directory of packages. An entry whose name begins with `.` is refused: npm writes `.bin` and its
 * hidden lockfile there, which a release does not have (the recipe), and no package name begins with `.`.
 */
function installedIn(nodeModules: string, root: string): string[] {
  const packages: string[] = [];
  const slot = (p: string): void => {
    // Node's ES module resolver skips a directory named node_modules on the walk, so a package of that name would hide
    // its own node_modules from the search path (RI-3).
    if (basename(p) === "node_modules") throw new ReleaseError(`${listed(root, p)}: a package slot named node_modules is refused; Node's resolver would skip its own node_modules (RI-3)`);
    if (!lstatSync(p).isDirectory()) throw new ReleaseError(`${listed(root, p)} is a file where a package is installed: only package directories belong in node_modules (RI-3)`);
    packages.push(p);
  };
  /** A directory's entries, by path; one whose name begins with `.` is refused, in node_modules or in a scope. */
  const entries = (dir: string): string[] =>
    readdirSync(dir)
      .sort(byIdentity)
      .map((name) => {
        if (name.startsWith(".")) throw new ReleaseError(`${listed(root, join(dir, name))}: an entry of a searched node_modules whose name begins with "." is refused; a release has none (RI-3)`);
        return join(dir, name);
      });
  for (const p of entries(nodeModules)) {
    if (!basename(p).startsWith("@")) slot(p);
    else if (!lstatSync(p).isDirectory()) throw new ReleaseError(`${listed(root, p)} is a scope that is not a directory (RI-3)`);
    else for (const q of entries(p)) slot(q);
  }
  return packages;
}

/**
 * The node_modules directories Node searches from a package directory (RI-2): `<dir>/node_modules`, then
 * each ancestor's, skipping an ancestor that is itself named node_modules. Those inside the root are
 * returned; one that exists above the root is refused, because a module the walk does not find inside
 * would be loaded from it.
 */
function searchPath(dir: string, root: string): string[] {
  const dirs: string[] = [];
  for (let a = dir; ; a = dirname(a)) {
    const nm = join(a, "node_modules");
    if (a.split(sep).at(-1) !== "node_modules") {
      const st = present(nm);
      if (inside(root, a)) {
        if (st !== undefined) {
          if (!st.isDirectory()) throw new ReleaseError(`${listed(root, nm)} is not a directory: a searched node_modules is a directory (RI-2)`);
          dirs.push(nm);
        }
      } else if (st !== undefined) {
        throw new ReleaseError(`${nm} is above the distribution root, on every covered module's search path: a module not found inside the root would load from it (RI-2)`);
      }
    }
    if (dirname(a) === a) return dirs;
  }
}

/** A regular file is taken, a directory walked; anything else is refused (RI-7). */
function take(p: string, root: string, out: string[]): void {
  const st = lstatSync(p);
  if (st.isDirectory()) filesUnder(p, root, out);
  // RI-34: a release runs no native code, so it holds no native addon; any case, as Windows compares names.
  else if (st.isFile() && /\.node$/i.test(basename(p))) throw new ReleaseError(`${listed(root, p)} is a native addon: a release holds none, since an addon runs native code no module hook sees (RI-34)`);
  else if (st.isFile()) out.push(p);
  else throw new ReleaseError(`${listed(root, p)} is not a regular file or a directory (a device, a pipe): a covered package holds only those two (RI-7)`);
}

/** Every regular file under `dir`, recursively, except the top-level entries `skip` names (RI-7). */
function filesUnder(dir: string, root: string, out: string[], skip: ReadonlySet<string> = new Set()): void {
  for (const name of readdirSync(dir).sort(byIdentity)) if (!skip.has(name)) take(join(dir, name), root, out);
}

/**
 * A `files` entry of the core or the edition (RI-9): one path segment, a top-level file or directory, without a
 * pattern. With one segment, no directory lies between a listed file and its package root that is not itself
 * listed whole, so no unlisted `package.json` can change a listed file's package scope.
 */
function filesEntry(entry: unknown, where: string): string {
  if (typeof entry !== "string" || entry === "" || /[*?[\]{}!\\]/.test(entry) || isAbsolute(entry)) throw new ReleaseError(`${where}: a files entry of the core or the edition is a plain relative path, without a pattern, a negation or a backslash (RI-9), not ${JSON.stringify(entry)}`);
  const name = entry.replace(/^\.\//, "").replace(/\/+$/, "");
  if (name === "" || name === "." || name === ".." || name.includes("/")) throw new ReleaseError(`${where}: a files entry of the core or the edition is one path segment, a top-level file or directory (RI-9), not ${JSON.stringify(entry)}`);
  return name;
}

/**
 * The top-level files npm packs of every package, whatever its `files` says (RI-9): a `readme`, `copying`, `license` or
 * `licence`, alone or followed by `.` and a suffix whose last character is not `~` or `$`, in any ASCII case. This is
 * npm 11.19.0's rule: `npm-packlist` 10.0.4 (`lib/index.js`, `processPackage`) force-includes `/readme{,.*[^~$]}` and
 * the other three, matched by `ignore-walk` 8.0.0 with `nocase`, for which `minimatch` 10.2.5 builds this same
 * expression with the `i` flag and no Unicode folding. npm packs a regular file by it, never a directory. The parity
 * test packs a probe package with `npm pack --dry-run` on every runner, so a change in npm's rule turns it red.
 */
export const NPM_ALWAYS_PACKED = /^(?:readme|copying|license|licence)(?:\.[^/]*[^~$])?$/i;

/** Every path the package's own maps name: `main`, `bin`, each `exports` target and each relative `imports` target (RI-9). */
function entryPoints(pkg: Record<string, unknown>): string[] {
  const out: string[] = [];
  const walk = (v: unknown, relativeOnly: boolean): void => {
    if (typeof v === "string") {
      if (!relativeOnly || v.startsWith("./")) out.push(v);
    } else if (Array.isArray(v)) {
      for (const x of v) walk(x, relativeOnly);
    } else if (typeof v === "object" && v !== null) {
      for (const x of Object.values(v)) walk(x, relativeOnly);
    }
  };
  walk(pkg["main"], false);
  walk(pkg["bin"], false);
  walk(pkg["exports"], false);
  walk(pkg["imports"], true); // a bare target resolves through node_modules, which RI-3 covers
  return out;
}

/**
 * The entry Node loads when the package is imported by name (RI-9), held to the listing so Node never falls back
 * to a root `index.js` that `files` does not list. With `exports` a string, a non-empty array or an object, Node
 * resolves through `exports` alone, for `import` and `require` both. Without `exports`, Node's legacy resolution
 * tries `main`, `main` with `.js`, `.json` and `.node`, then `main/index` with each, and falls back to `index.js`
 * when none is there; so `main` must be a non-empty string and its first candidate that exists must be listed.
 * Any other value of either (`null`, `false`, a number, an empty array, a `main` that is not a non-empty string)
 * is one Node ignores and falls back from, and is refused.
 */
function entryHeld(dir: string, pkg: Record<string, unknown>, listedFiles: ReadonlySet<string>, where: string): void {
  const exp = pkg["exports"];
  if (exp !== undefined) {
    const valid = typeof exp === "string" || (Array.isArray(exp) && exp.length > 0) || (typeof exp === "object" && exp !== null && !Array.isArray(exp));
    if (!valid) throw new ReleaseError(`${where}: exports is ${JSON.stringify(exp)}, a value Node ignores and falls back from to a root index.js the listing does not hold (RI-9)`);
    return;
  }
  const main = pkg["main"];
  if (typeof main !== "string" || main.trim() === "") throw new ReleaseError(`${where}: without exports, main is a non-empty string, or Node falls back to a root index.js the listing does not hold (RI-9); it is ${JSON.stringify(main)}`);
  const base = join(dir, ...main.split("/").filter((s) => s !== "" && s !== "."));
  const candidates = [base, `${base}.js`, `${base}.json`, `${base}.node`, join(base, "index.js"), join(base, "index.json"), join(base, "index.node")];
  const first = candidates.find((c) => present(c)?.isFile() === true);
  if (first === undefined || !listedFiles.has(first)) throw new ReleaseError(`${where}: main ${main} names no listed file, so Node would fall back to a root index.js the listing does not hold (RI-9)`);
}

/**
 * The core's or the edition's files (RI-9), as npm installs them: `package.json`, the paths its `files` names, and the
 * top-level files npm packs whatever `files` says (`NPM_ALWAYS_PACKED`); every entry point and relative import lies
 * under a `files` entry; and any other top-level entry but its own node_modules is refused, whether or not npm packs it.
 * Without `files`, the whole directory but its own node_modules, as for any package.
 */
function rootPackageFiles(dir: string, root: string, pkg: Record<string, unknown>): string[] {
  const where = listed(root, join(dir, "package.json"));
  const files = pkg["files"];
  const out: string[] = [];
  if (files === undefined) {
    filesUnder(dir, root, out, new Set(["node_modules"]));
    return out;
  }
  if (!Array.isArray(files) || files.length === 0) throw new ReleaseError(`${where}: files is a non-empty array (RI-9)`);
  out.push(join(dir, "package.json"));
  const names = new Set(["package.json"]);
  for (const raw of files) {
    const name = filesEntry(raw, where);
    if (name === "node_modules") throw new ReleaseError(`${where}: files names node_modules (RI-9)`);
    const p = join(dir, name);
    if (present(p) === undefined) throw new ReleaseError(`${where}: files names ${name}, which is not there: build the tree before it is listed (RI-9)`);
    names.add(name);
    take(p, root, out);
  }
  entryHeld(dir, pkg, new Set(out), where);
  for (const target of entryPoints(pkg)) {
    const segments = target.replace(/^\.\//, "").split("/");
    const first = segments[0] ?? "";
    if (!names.has(first) || segments.some((s) => s === ".." || s === ".")) throw new ReleaseError(`${where}: the target ${target} does not lie under a files entry, so the listing would not cover what Node loads by it (RI-9)`);
  }
  const top = readdirSync(dir).sort(byIdentity);
  for (const name of top) {
    if (names.has(name) || !NPM_ALWAYS_PACKED.test(name) || present(join(dir, name))?.isFile() !== true) continue;
    names.add(name);
    take(join(dir, name), root, out);
  }
  for (const name of top) if (name !== "node_modules" && !names.has(name)) throw new ReleaseError(`${listed(root, join(dir, name))} is in no listing: the core and the edition hold package.json, their files entries and the files npm always packs, and nothing else (RI-9)`);
  return out;
}

/** The directory a bare package name resolves to from `fromDir`, by Node's walk, or undefined. */
function resolvePackage(name: string, fromDir: string, root: string): string | undefined {
  for (const nm of searchPath(fromDir, root)) {
    const p = join(nm, ...name.split("/"));
    if (present(p) !== undefined) return p;
  }
  return undefined;
}

/**
 * The listing of a distribution (RI-1…RI-9): the distribution root holds `node_modules/@clearseal/core`, and the
 * edition is the package name the node imports, resolved from the core as the node resolves it. The root is
 * resolved once, here (RI-8): below it nothing is a link, so no other path is resolved.
 */
export function distributionListing(rootGiven: string, edition: string): Listing {
  let root: string;
  try {
    root = resolved(rootGiven);
  } catch {
    throw new ReleaseError(`the distribution root ${rootGiven} does not exist`);
  }
  const rootSt = lstatSync(root, { bigint: true });
  const identities = new Map([[identityKey(rootSt.dev, rootSt.ino), ""]]);
  refuseLinks(root, root, identities);
  const core = resolvePackage(CORE_PACKAGE, root, root);
  if (core === undefined) throw new ReleaseError(`${CORE_PACKAGE} is not installed under the root's node_modules (RI-1)`);
  const editionDir = resolvePackage(edition, core, root);
  if (editionDir === undefined) throw new ReleaseError(`the edition ${edition} does not resolve from ${CORE_PACKAGE} (RI-1)`);

  // Breadth first from the two roots: each covered package's search path is searched, and every package
  // installed in a searched directory is covered, until nothing new is found (RI-2, RI-3).
  const rootPackages = new Set([core, editionDir]);
  const covered = new Set<string>();
  const searched = new Set<string>();
  const queue = [core, editionDir];
  const files: string[] = [];
  while (queue.length > 0) {
    const dir = queue.shift() as string;
    if (covered.has(dir)) continue;
    covered.add(dir);
    const pkg = packageJson(dir, root);
    if (rootPackages.has(dir)) files.push(...rootPackageFiles(dir, root, pkg));
    else filesUnder(dir, root, files, new Set(["node_modules"]));
    for (const nm of searchPath(dir, root)) {
      if (searched.has(nm)) continue;
      searched.add(nm);
      for (const p of installedIn(nm, root)) if (!covered.has(p)) queue.push(p);
    }
  }

  const entries = new Map<string, ListingEntry>();
  const folded = new Map<string, string>();
  for (const file of files) {
    const path = listed(root, file);
    if (entries.has(path)) continue; // a file named twice, as by a repeated files entry or package.json listed in files
    // Two paths that differ only in case name one file on a case-insensitive file system, which may fold
    // either way: NTFS compares upper case, so ſ and s are one name there (RI-5).
    for (const fold of [path.toLowerCase(), path.toUpperCase()]) {
      const other = folded.get(fold);
      if (other !== undefined) throw new ReleaseError(`${path} and ${other} differ only in case: the listing must mean the same files on every platform (RI-5)`);
      folded.set(fold, path);
    }
    const bytes = readFileSync(file);
    entries.set(path, { path, mode: "regular", size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
  }
  return {
    edition,
    entries: [...entries.values()].sort((a, b) => byIdentity(a.path, b.path)),
    packages: [...covered].map((d) => listed(root, d)).sort(byIdentity),
    identities,
  };
}

/** The canonical object the digest covers (RI-6, RI-10): the edition, the manifest's hash and every listed entry. */
export function distributionObject(listing: Listing, manifestHash: string): Record<string, unknown> {
  if (!HEX64.test(manifestHash)) throw new ReleaseError("manifest_hash is 64 lower-case hex characters");
  return { version: 1, edition: listing.edition, manifest_hash: manifestHash, files: listing.entries };
}

/** The distribution digest (RI-6): SHA-256 of the domain label and the canonical object, lower-case hex. */
export function distributionDigest(listing: Listing, manifestHash: string): string {
  return createHash("sha256").update(DISTRIBUTION_CONTEXT, "utf8").update(canonicalJson(distributionObject(listing, manifestHash)), "utf8").digest("hex");
}

/** The listing as text, one entry per line, for an operator to compare two trees by `diff`. */
export function listingText(listing: Listing): string {
  return listing.entries.map((e) => `${e.sha256}  ${e.mode}  ${String(e.size)}  ${e.path}\n`).join("");
}
