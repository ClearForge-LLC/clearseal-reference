// The distribution digest (CSR-WO-2019 §1.1; release/RULES.md RI-1…RI-12). One SHA-256 over a canonical
// listing of every file a running node can load from its install, and the manifest's hashed part, so a
// changed byte in a handler, in the core or in a production dependency changes it, and so does a file
// added to or removed from the covered set.
//
// The covered set is found the way Node finds modules, not the way the lockfile describes them: from the
// core and the edition, every `node_modules` directory on a covered package's search path, and every
// package installed in one. A module is loaded by name from wherever Node's walk finds it first, so a
// package the lockfile calls a development dependency, or calls nothing, is covered when it is installed
// where a covered module could load it. A release installs none (`npm ci --omit=dev`): development
// dependencies are excluded by the install, never by the listing (RI-4).
//
// What this is not: enforcement. Nothing here refuses a node's start (part B does). And a process cannot
// prove its own integrity to itself: code that rewrites this file as well as a handler is answered only
// by a verifier outside the node (RULES.md, *The limit*).

import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

import { byIdentity, canonicalJson, parseCanonicalJson } from "../pinning/canonical.ts";

/** The domain label the digest covers, so no other hashed object can pass for a distribution. */
export const DISTRIBUTION_CONTEXT = "clearseal-distribution-v1\n";

/** The core's package name, the first package of every distribution. */
export const CORE_PACKAGE = "@clearseal/core";

/** The one mode a listed file carries (RI-7): a regular file. Permissions are not read. */
export const FILE_MODE = "regular";

/** One line of the listing (RI-6). */
export interface ListingEntry {
  /** The file's real path relative to the distribution root, its segments joined by `/`. */
  readonly path: string;
  readonly mode: typeof FILE_MODE;
  readonly size: number;
  /** SHA-256 of the file's bytes, lower-case hex. */
  readonly sha256: string;
}

export interface Listing {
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
  return r === "" || (!r.startsWith("..") && !isAbsolute(r));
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

/** Every package directory installed in one node_modules directory, by real path (RI-3). */
function installedIn(nodeModules: string, root: string): string[] {
  const found: string[] = [];
  const entry = (dir: string, name: string): void => {
    const p = join(dir, name);
    const st = lstatSync(p);
    if (!st.isDirectory() && !st.isSymbolicLink()) throw new ReleaseError(`${listed(root, p)} is a file where a package is installed: only package directories belong in node_modules (RI-3)`);
    let real: string;
    try {
      real = realpathSync(p);
    } catch {
      throw new ReleaseError(`${listed(root, p)} is a link that resolves nowhere (RI-3)`);
    }
    if (!inside(root, real)) throw new ReleaseError(`${listed(root, p)} resolves outside the distribution root (RI-2)`);
    if (!statSync(real).isDirectory()) throw new ReleaseError(`${listed(root, p)} is not a directory (RI-3)`);
    found.push(real);
  };
  for (const name of readdirSync(nodeModules).sort(byIdentity)) {
    if (name === ".bin" || name === ".package-lock.json") continue; // npm's bookkeeping (RI-8)
    if (name.startsWith(".")) throw new ReleaseError(`${listed(root, join(nodeModules, name))}: no package name begins with "." (RI-8)`);
    if (name.startsWith("@")) {
      const scope = join(nodeModules, name);
      if (!lstatSync(scope).isDirectory()) throw new ReleaseError(`${listed(root, scope)} is a scope that is not a directory (RI-3)`);
      for (const inner of readdirSync(scope).sort(byIdentity)) {
        if (inner.startsWith(".")) throw new ReleaseError(`${listed(root, join(scope, inner))}: no package name begins with "." (RI-8)`);
        entry(scope, inner);
      }
    } else {
      entry(nodeModules, name);
    }
  }
  return found;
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
      if (inside(root, a)) {
        if (existsSync(nm)) {
          if (!lstatSync(nm).isDirectory()) throw new ReleaseError(`${listed(root, nm)} is not a directory (RI-2)`);
          dirs.push(nm);
        }
      } else if (existsSync(nm)) {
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

/** A `files` entry npm would ship, as a plain relative path; a pattern is refused (RI-9). */
function filesEntry(entry: unknown, where: string): string {
  if (typeof entry !== "string" || entry === "" || /[*?[\]{}!\\]/.test(entry) || isAbsolute(entry) || entry.split("/").some((s) => s === ".." || s === ".")) throw new ReleaseError(`${where}: a files entry of the core or the edition is a plain relative path, without a pattern, a negation, a backslash or a dot segment (RI-9), not ${JSON.stringify(entry)}`);
  return entry.replace(/\/+$/, "");
}

/** Every path the package's entry points name: `main`, `bin` and each `exports` target (RI-9). */
function entryPoints(pkg: Record<string, unknown>): string[] {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === "object" && v !== null) Object.values(v).forEach(walk);
  };
  walk(pkg["main"]);
  walk(pkg["bin"]);
  walk(pkg["exports"]);
  return out;
}

/**
 * The core's or the edition's files (RI-9): `package.json` and the paths its `files` names, which is what
 * npm installs of it. Without `files`, the whole directory but its own node_modules, as for any package.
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
  for (const raw of files) {
    const rel = filesEntry(raw, where);
    if (rel.split("/")[0] === "node_modules") throw new ReleaseError(`${where}: files names node_modules (RI-9)`);
    const p = join(dir, ...rel.split("/"));
    if (!existsSync(p)) throw new ReleaseError(`${where}: files names ${rel}, which is not there: build the tree before it is listed (RI-9)`);
    const st = lstatSync(p);
    if (st.isDirectory()) filesUnder(p, root, out);
    else if (st.isFile()) out.push(p);
    else throw new ReleaseError(`${listed(root, p)} is not a regular file or a directory (RI-7)`);
  }
  const covered = new Set(out);
  for (const target of entryPoints(pkg)) {
    const p = join(dir, ...target.split("/").filter((s) => s !== "" && s !== "."));
    if (target.includes("*")) {
      const prefix = join(dir, ...target.slice(0, target.indexOf("*")).split("/").filter((s) => s !== "" && s !== "."));
      if (![...covered].some((f) => f.startsWith(prefix))) throw new ReleaseError(`${where}: the entry point ${target} lies outside files (RI-9)`);
    } else if (!covered.has(p)) {
      throw new ReleaseError(`${where}: the entry point ${target} lies outside files, so the listing would not cover what Node loads first (RI-9)`);
    }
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
    if (entries.has(path)) continue; // a file named twice, as by a root's files and its entry point
    // Two paths that differ only in case name one file on a case-insensitive file system (RI-5).
    const fold = path.toLowerCase();
    const other = folded.get(fold);
    if (other !== undefined) throw new ReleaseError(`${path} and ${other} differ only in case: the listing must mean the same files on every platform (RI-5)`);
    folded.set(fold, path);
    const bytes = readFileSync(file);
    entries.set(path, { path, mode: FILE_MODE, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
  }
  return {
    entries: [...entries.values()].sort((a, b) => byIdentity(a.path, b.path)),
    packages: [...covered].map((d) => listed(root, d)).sort(byIdentity),
  };
}

/** The canonical object the digest covers (RI-6, RI-10): the manifest's hash and every listed file. */
export function distributionObject(listing: Listing, manifestHash: string): Record<string, unknown> {
  if (!HEX64.test(manifestHash)) throw new ReleaseError("manifest_hash is 64 lower-case hex characters");
  return { version: 1, manifest_hash: manifestHash, files: listing.entries.map((e) => ({ path: e.path, mode: e.mode, size: e.size, sha256: e.sha256 })) };
}

/** The distribution digest (RI-6): SHA-256 of the domain label and the canonical object, lower-case hex. */
export function distributionDigest(listing: Listing, manifestHash: string): string {
  return createHash("sha256").update(DISTRIBUTION_CONTEXT, "utf8").update(canonicalJson(distributionObject(listing, manifestHash)), "utf8").digest("hex");
}

/** The listing as text, one file per line, for an operator to compare two trees by `diff`. */
export function listingText(listing: Listing): string {
  return listing.entries.map((e) => `${e.sha256}  ${e.mode}  ${String(e.size)}  ${e.path}\n`).join("");
}
