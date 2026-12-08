// The distribution digest (CSR-WO-2019 §1.1; release/RULES.md RI-1…RI-10). One SHA-256 over a canonical
// listing of every file a running node can load from its install, the name of the edition it serves and the
// manifest's hashed part, so a changed byte in a handler, in the core or in a production dependency changes
// it, and so does a file added to or removed from the covered set, or a package slot pointed elsewhere.
//
// The covered set is found the way Node finds modules, not the way the lockfile describes them: from the
// core and the edition, every `node_modules` directory on a covered package's search path, and everything
// in one: every package installed there, every link (as its target), and npm's own entries (`.bin`, the
// hidden lockfile). A module is loaded by name from wherever Node's walk finds it first, and the node is
// launched through `.bin`, so nothing in a searched directory is left out. A release installs no
// development dependency (`npm ci --omit=dev`): they are excluded by the install, never by the listing (RI-4).
//
// What this is not: enforcement. Nothing here refuses a node's start (part B does). And a process cannot
// prove its own integrity to itself: code that rewrites this file as well as a handler is answered only
// by a verifier outside the node (RULES.md, *The limits*).

import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, type Stats, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { byIdentity, canonicalJson, parseCanonicalJson } from "../pinning/canonical.ts";

/** The domain label the digest covers, so no other hashed object can pass for a distribution. */
export const DISTRIBUTION_CONTEXT = "clearseal-distribution-v1\n";

/** The core's package name, the first package of every distribution. */
export const CORE_PACKAGE = "@clearseal/core";

/** One line of the listing (RI-6): a regular file by its bytes (RI-7), or a link by its target (RI-8). */
export type ListingEntry =
  | {
      /** The file's real path relative to the distribution root, its segments joined by `/`. */
      readonly path: string;
      readonly mode: "regular";
      readonly size: number;
      /** SHA-256 of the file's bytes, lower-case hex. */
      readonly sha256: string;
    }
  | {
      /** The link's own path, relative to the root, as for a file. */
      readonly path: string;
      readonly mode: "link";
      /** The link's real target, relative to the root, as for a file. */
      readonly target: string;
    };

export interface Listing {
  /** The edition the node imports (RI-1). */
  readonly edition: string;
  readonly entries: readonly ListingEntry[];
  /** Every covered package's directory, relative to the root, sorted. */
  readonly packages: readonly string[];
}

/** A distribution the listing cannot describe. Every refusal names what is wrong and where. */
export class ReleaseError extends Error {
  override name = "ReleaseError";
}

const HEX64 = /^[0-9a-f]{64}$/;

/** `p` as the root-relative path the listing names it by (RI-5): `/` between segments on every platform. */
function listed(root: string, p: string): string {
  return relative(root, p).split(sep).join("/");
}

/** Is `p` the root or inside it? Both are real paths. */
function inside(root: string, p: string): boolean {
  const r = relative(root, p);
  return r === "" || (r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r));
}

/** What is at `p` itself, a link not followed, or undefined when nothing is: a dangling link is something (RI-2). */
function present(p: string): Stats | undefined {
  try {
    return lstatSync(p);
  } catch (err) {
    if ((err as { code?: unknown }).code === "ENOENT") return undefined;
    throw err;
  }
}

/** A package directory's manifest, parsed strictly. Every covered package has one (RI-3). */
function packageJson(dir: string, root: string): Record<string, unknown> {
  const file = join(dir, "package.json");
  if (!existsSync(file) || !lstatSync(file).isFile()) throw new ReleaseError(`${listed(root, dir)} has no package.json: every directory installed in a searched node_modules is a package with one (RI-3)`);
  let value: unknown;
  try {
    value = parseCanonicalJson(readFileSync(file, "utf8"));
  } catch {
    throw new ReleaseError(`${listed(root, file)} is not JSON with unique members`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ReleaseError(`${listed(root, file)} is not an object`);
  return value as Record<string, unknown>;
}

/** What a walk found: regular files to hash, and links with their real targets. */
interface Found {
  readonly files: string[];
  readonly links: { path: string; target: string; via: string[] }[];
}

/**
 * A link's real target, and the links its own path passes through (RI-8). The link's text, read from the link's
 * directory without following anything, must stay inside the root, so it resolves the same whoever reads it and
 * wherever the root is: an absolute text through `/proc/self/cwd`, or one naming the root's own path, is refused.
 * Each link met on the way must itself be listed, which the caller checks once the listing is whole.
 */
function linkTarget(p: string, root: string): { real: string; via: string[] } {
  const text = readlinkSync(p).replace(/^\\\\\?\\|^\\\?\?\\/, "");
  const lexical = resolve(dirname(p), text);
  if (!inside(root, lexical)) throw new ReleaseError(`${listed(root, p)} is a link whose path leaves the distribution root, so what it names depends on where it is read from (RI-8)`);
  const via: string[] = [];
  let at = root;
  for (const segment of relative(root, lexical).split(sep).filter((x) => x !== "")) {
    at = join(at, segment);
    if (present(at)?.isSymbolicLink() === true) via.push(at);
  }
  let real: string;
  try {
    real = realpathSync(p);
  } catch {
    throw new ReleaseError(`${listed(root, p)} is a link that resolves nowhere (RI-8)`);
  }
  if (!inside(root, real)) throw new ReleaseError(`${listed(root, p)} is a link whose target is outside the distribution root (RI-8)`);
  return { real, via };
}

/** Every regular file and link under one of npm's own entries (`.bin`, the hidden lockfile), recursively (RI-8). */
function looseUnder(p: string, root: string, found: Found): void {
  const st = lstatSync(p);
  if (st.isSymbolicLink()) {
    const { real, via } = linkTarget(p, root);
    found.links.push({ path: p, target: real, via });
  }
  else if (st.isFile()) found.files.push(p);
  else if (st.isDirectory()) for (const name of readdirSync(p).sort(byIdentity)) looseUnder(join(p, name), root, found);
  else throw new ReleaseError(`${listed(root, p)} is not a regular file, a directory or a link (RI-7)`);
}

/**
 * Everything in one searched node_modules directory (RI-3, RI-8): the package directories installed there, by
 * real path, to be covered; each link, with its target, to be listed; and every entry beginning with `.`,
 * walked and listed whole.
 */
function installedIn(nodeModules: string, root: string, found: Found): string[] {
  const packages: string[] = [];
  const slot = (p: string): void => {
    const st = lstatSync(p);
    let real = p;
    if (st.isSymbolicLink()) {
      const t = linkTarget(p, root);
      real = t.real;
      found.links.push({ path: p, target: real, via: t.via });
    } else if (!st.isDirectory()) {
      throw new ReleaseError(`${listed(root, p)} is a file where a package is installed: only package directories belong in node_modules (RI-3)`);
    }
    if (!statSync(real).isDirectory()) throw new ReleaseError(`${listed(root, p)} is not a directory (RI-3)`);
    packages.push(real);
  };
  for (const name of readdirSync(nodeModules).sort(byIdentity)) {
    const p = join(nodeModules, name);
    if (name.startsWith(".")) {
      looseUnder(p, root, found);
    } else if (name.startsWith("@")) {
      if (!lstatSync(p).isDirectory()) throw new ReleaseError(`${listed(root, p)} is a scope that is not a directory (RI-3)`);
      for (const inner of readdirSync(p).sort(byIdentity)) slot(join(p, inner));
    } else {
      slot(p);
    }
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
      // Decided without following a link: a link here, dangling or not, is refused, never skipped.
      const st = present(nm);
      if (inside(root, a)) {
        if (st !== undefined) {
          if (!st.isDirectory()) throw new ReleaseError(`${listed(root, nm)} is not a directory (a link, dangling or not, or a file): a searched node_modules is a real directory (RI-2)`);
          dirs.push(nm);
        }
      } else if (st !== undefined) {
        throw new ReleaseError(`${nm} is above the distribution root, on every covered module's search path: a module not found inside the root would load from it (RI-2)`);
      }
    }
    if (dirname(a) === a) return dirs;
  }
}

/** Every regular file under `dir`, recursively, except the top-level entries `skip` names (RI-7). */
function filesUnder(dir: string, root: string, out: string[], skip: ReadonlySet<string> = new Set()): void {
  for (const name of readdirSync(dir).sort(byIdentity)) {
    if (skip.has(name)) continue;
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isDirectory()) filesUnder(p, root, out);
    else if (st.isFile()) out.push(p);
    else throw new ReleaseError(`${listed(root, p)} is not a regular file or a directory (a link, a device, a pipe): a covered package holds only those two (RI-7)`);
  }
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
 * The core's or the edition's files (RI-9): `package.json` and the paths its `files` names, which is what npm
 * installs of it, and every entry point and relative import under one of them. Without `files`, the whole
 * directory but its own node_modules, as for any package.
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
    if (!existsSync(p)) throw new ReleaseError(`${where}: files names ${name}, which is not there: build the tree before it is listed (RI-9)`);
    names.add(name);
    const st = lstatSync(p);
    if (st.isDirectory()) filesUnder(p, root, out);
    else if (st.isFile()) out.push(p);
    else throw new ReleaseError(`${listed(root, p)} is not a regular file or a directory (RI-7)`);
  }
  for (const target of entryPoints(pkg)) {
    const segments = target.replace(/^\.\//, "").split("/");
    const first = segments[0] ?? "";
    if (!names.has(first) || segments.some((s) => s === ".." || s === ".")) throw new ReleaseError(`${where}: the target ${target} does not lie under a files entry, so the listing would not cover what Node loads by it (RI-9)`);
  }
  return out;
}

/** The directory a bare package name resolves to from `fromDir`, by Node's walk, or undefined. */
function resolvePackage(name: string, fromDir: string, root: string): string | undefined {
  for (const nm of searchPath(fromDir, root)) {
    const p = join(nm, ...name.split("/"));
    if (existsSync(p)) return realpathSync(p);
  }
  return undefined;
}

/**
 * The listing of a distribution (RI-1…RI-9): the distribution root holds `node_modules/@clearseal/core`,
 * and the edition is the package name the node imports, resolved from the core as the node resolves it.
 */
export function distributionListing(rootGiven: string, edition: string): Listing {
  let root: string;
  try {
    root = realpathSync(rootGiven);
  } catch {
    throw new ReleaseError(`the distribution root ${rootGiven} does not exist`);
  }
  const core = resolvePackage(CORE_PACKAGE, root, root);
  if (core === undefined) throw new ReleaseError(`${CORE_PACKAGE} is not installed under the root's node_modules (RI-1)`);
  const editionDir = resolvePackage(edition, core, root);
  if (editionDir === undefined) throw new ReleaseError(`the edition ${edition} does not resolve from ${CORE_PACKAGE} (RI-1)`);
  if (!inside(root, core) || !inside(root, editionDir)) throw new ReleaseError("the core and the edition must lie inside the distribution root (RI-2)");

  // Breadth first from the two roots: each covered package's search path is searched, and everything in a
  // searched directory is covered, until nothing new is found (RI-2, RI-3, RI-8).
  const rootPackages = new Set([core, editionDir]);
  const covered = new Set<string>();
  const searched = new Set<string>();
  const queue = [core, editionDir];
  const found: Found = { files: [], links: [] };
  while (queue.length > 0) {
    const dir = queue.shift() as string;
    if (covered.has(dir)) continue;
    covered.add(dir);
    const pkg = packageJson(dir, root);
    if (rootPackages.has(dir)) found.files.push(...rootPackageFiles(dir, root, pkg));
    else filesUnder(dir, root, found.files, new Set(["node_modules"]));
    for (const nm of searchPath(dir, root)) {
      if (searched.has(nm)) continue;
      searched.add(nm);
      for (const p of installedIn(nm, root, found)) if (!covered.has(p)) queue.push(p);
    }
  }

  const entries = new Map<string, ListingEntry>();
  const folded = new Map<string, string>();
  const add = (entry: ListingEntry): void => {
    if (entries.has(entry.path)) return; // a file named twice, as by a root's files and its entry point
    // Two paths that differ only in case name one file on a case-insensitive file system, which may fold
    // either way: NTFS compares upper case, so ſ and s are one name there (RI-5).
    for (const fold of [entry.path.toLowerCase(), entry.path.toUpperCase()]) {
      const other = folded.get(fold);
      if (other !== undefined) throw new ReleaseError(`${entry.path} and ${other} differ only in case: the listing must mean the same files on every platform (RI-5)`);
      folded.set(fold, entry.path);
    }
    entries.set(entry.path, entry);
  };
  for (const file of found.files) {
    const bytes = readFileSync(file);
    add({ path: listed(root, file), mode: "regular", size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
  }
  const packages = new Set([...covered].map((d) => listed(root, d)));
  const listedLinks = new Set(found.links.map((l) => l.path));
  for (const link of found.links) {
    // A link names a covered package or a listed file, never bytes the listing does not hold (RI-8).
    const target = listed(root, link.target);
    if (!packages.has(target) && entries.get(target)?.mode !== "regular") throw new ReleaseError(`${listed(root, link.path)} is a link to ${target}, which is neither a covered package nor a listed file (RI-8)`);
    for (const v of link.via) if (!listedLinks.has(v)) throw new ReleaseError(`${listed(root, link.path)} is a link whose path passes through ${listed(root, v)}, a link the listing does not hold (RI-8)`);
    add({ path: listed(root, link.path), mode: "link", target });
  }
  return {
    edition,
    entries: [...entries.values()].sort((a, b) => byIdentity(a.path, b.path)),
    packages: [...packages].sort(byIdentity),
  };
}

/** The canonical object the digest covers (RI-6, RI-10): the edition, the manifest's hash and every listed entry. */
export function distributionObject(listing: Listing, manifestHash: string): Record<string, unknown> {
  if (!HEX64.test(manifestHash)) throw new ReleaseError("manifest_hash is 64 lower-case hex characters");
  return { version: 1, edition: listing.edition, manifest_hash: manifestHash, files: listing.entries.map((e) => (e.mode === "link" ? { path: e.path, mode: e.mode, target: e.target } : { path: e.path, mode: e.mode, size: e.size, sha256: e.sha256 })) };
}

/** The distribution digest (RI-6): SHA-256 of the domain label and the canonical object, lower-case hex. */
export function distributionDigest(listing: Listing, manifestHash: string): string {
  return createHash("sha256").update(DISTRIBUTION_CONTEXT, "utf8").update(canonicalJson(distributionObject(listing, manifestHash)), "utf8").digest("hex");
}

/** The listing as text, one entry per line, for an operator to compare two trees by `diff`. */
export function listingText(listing: Listing): string {
  return listing.entries.map((e) => (e.mode === "link" ? `${"-".repeat(64)}  link  -> ${e.target}  ${e.path}\n` : `${e.sha256}  ${e.mode}  ${String(e.size)}  ${e.path}\n`)).join("");
}
