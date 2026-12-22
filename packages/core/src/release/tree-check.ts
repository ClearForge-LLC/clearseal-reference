// CSR-WO-3004 R6 (release/RULES.md RI-45, RI-46): two checks at start, before the core's own tree is loaded and before
// the edition is admitted, the release check on or off.
// - RI-45: a development tree (the repository's workspace, RI-44) is held to the repository's lockfile, as an install is
//   held to its bundle (RI-43): each pinned package sits at its path with the pinned tarball's files and bytes, each
//   workspace link leads to its workspace, and no unpinned package is installed where a pinned package's dependency
//   would resolve to it. The pinned tarball is read from npm's cache by its integrity and is used only once its SHA-512
//   is the pin, so the cache is trusted for nothing.
// - RI-46: the edition passes the one name rule (node/edition-name.ts, R12-3), sits at its own name's place,
//   `<root>/node_modules/<name>`, and its package.json names it; no
//   package of the core's tree carries its name or declares it. Taken from the installed package.json files, so it
//   holds whatever checked the bundle (rule (j)) or did not.
//
// Part of the verifier: node built-ins and first-party code only (RI-18).

import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { gunzipSync } from "node:zlib";
import process from "node:process";

import { parseJsonStrict } from "../transport/json.ts";
import { ReleaseError, resolved } from "./digest.ts";
import { DEPENDENCY_MAPS, nameRefusal } from "../node/edition-name.ts";

/** At most this many differences are named in a refusal. */
const NAMED = 5;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** What is at `p` itself, never following a link, or undefined when nothing is. */
function present(p: string): Stats | undefined {
  try {
    return lstatSync(p);
  } catch (err) {
    if ((err as { code?: unknown }).code === "ENOENT") return undefined;
    throw err;
  }
}

/** A JSON object read from `file`, strictly (unique members), or a ReleaseError naming it. */
function jsonObject(file: string, depth: number): Record<string, unknown> {
  let value: unknown;
  try {
    value = parseJsonStrict(readFileSync(file, "utf8"), depth);
  } catch (err) {
    throw new ReleaseError(`${file}: ${err instanceof Error ? (err.message.split("\n")[0] ?? "") : "unreadable"}`);
  }
  if (!isRecord(value)) throw new ReleaseError(`${file} is not a JSON object`);
  return value;
}

/** The names a package.json or a lockfile entry declares in its dependency maps. */
function declared(pkg: Record<string, unknown>, maps: readonly string[] = DEPENDENCY_MAPS): string[] {
  return maps.flatMap((m) => (isRecord(pkg[m]) ? Object.keys(pkg[m]) : []));
}

/** npm's default cache, where `npm ci` left each tarball it installed (a development tree's install). */
export function npmCacheDir(): string {
  return process.platform === "win32" ? join(homedir(), "AppData", "Local", "npm-cache", "_cacache") : join(homedir(), ".npm", "_cacache");
}

/**
 * The regular files of a gzipped package tarball, by path below its first segment, with their SHA-256: what npm
 * extracts. Links, directories and any path that is absolute or climbs are not extracted by npm, and are left out here;
 * a later entry of the same path replaces an earlier one, as on extraction. Throws on a malformed archive.
 */
export function tarballFiles(tgz: Buffer): Map<string, string> {
  const tar = gunzipSync(tgz, { maxOutputLength: 1 << 30 });
  const files = new Map<string, string>();
  let at = 0;
  let longName: string | undefined;
  let paxPath: string | undefined;
  while (at + 512 <= tar.length) {
    const h = tar.subarray(at, at + 512);
    if (h.every((b) => b === 0)) break;
    const field = (a: number, b: number): string => {
      const s = h.subarray(a, b).toString("utf8");
      const nul = s.indexOf("\0");
      return nul === -1 ? s : s.slice(0, nul);
    };
    const size = Number.parseInt(field(124, 136).trim() || "0", 8);
    if (!Number.isSafeInteger(size) || size < 0 || at + 512 + size > tar.length) throw new ReleaseError("a tarball entry's size runs past the archive");
    const type = String.fromCharCode(h[156] ?? 0);
    const body = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === "x") {
      for (const line of body.toString("utf8").split("\n")) {
        const m = /^\d+ path=(.*)$/s.exec(line);
        if (m !== null) paxPath = m[1];
      }
      continue;
    }
    if (type === "L") {
      const s = body.toString("utf8");
      const nul = s.indexOf("\0");
      longName = nul === -1 ? s : s.slice(0, nul);
      continue;
    }
    if (type === "g") continue;
    const prefix = field(345, 500);
    const name = paxPath ?? longName ?? (prefix === "" ? field(0, 100) : `${prefix}/${field(0, 100)}`);
    paxPath = undefined;
    longName = undefined;
    if (type !== "0" && type !== "\0") continue;
    const segments = name.split("/").slice(1).filter((s) => s !== "" && s !== ".");
    if (segments.length === 0 || segments.includes("..") || name.startsWith("/")) continue;
    files.set(segments.join("/"), createHash("sha256").update(body).digest("hex"));
  }
  return files;
}

/** The files under an installed package directory, by path, with their SHA-256; nested node_modules are other packages. */
function installedFiles(dir: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (d: string, rel: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const r = rel === "" ? name : `${rel}/${name}`;
      const st = lstatSync(p);
      if (st.isDirectory()) {
        if (name !== "node_modules") walk(p, r);
      } else if (st.isFile()) files.set(r, createHash("sha256").update(readFileSync(p)).digest("hex"));
      else files.set(r, "not a regular file");
    }
  };
  walk(dir, "");
  return files;
}

/** How the installed directory differs from the pinned tarball's files, or an empty list. */
function filesDiffer(want: ReadonlyMap<string, string>, have: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  for (const [path, sha] of want) {
    const got = have.get(path);
    if (got === undefined) out.push(`${path} missing`);
    else if (got !== sha) out.push(`${path} ${got === "not a regular file" ? "not a regular file" : "other bytes"}`);
  }
  for (const path of have.keys()) if (!want.has(path)) out.push(`${path} not the tarball's`);
  return out;
}

/** The pinned tarball of `integrity` from npm's cache, once its SHA-512 is the pin; undefined when the cache lacks it. */
function pinnedTarball(cache: string, integrity: string): Buffer | undefined {
  const m = /^sha512-([A-Za-z0-9+/]{86}==)$/.exec(integrity);
  if (m === null) throw new ReleaseError(`its integrity is not one SHA-512 (${integrity.slice(0, 32)})`);
  const digest = Buffer.from(m[1] as string, "base64");
  const hex = digest.toString("hex");
  let bytes: Buffer;
  try {
    bytes = readFileSync(join(cache, "content-v2", "sha512", hex.slice(0, 2), hex.slice(2, 4), hex.slice(4)));
  } catch {
    return undefined;
  }
  return createHash("sha512").update(bytes).digest().equals(digest) ? bytes : undefined;
}

/** A lockfile key's path under `root`. */
const at = (root: string, key: string): string => join(root, ...key.split("/"));

/**
 * RI-45: the development tree at `root` (the repository's workspace) is its lockfile's. Returns nothing, or throws a
 * ReleaseError naming up to five differences.
 */
export function checkDevelopmentTree(root: string, cache: string = npmCacheDir()): void {
  const lock = jsonObject(join(root, "package-lock.json"), 8);
  const entries = lock["packages"];
  if (![2, 3].includes(lock["lockfileVersion"] as number) || !isRecord(entries)) throw new ReleaseError("package-lock.json is not a lockfile of version 2 or 3 with its packages");
  const differs: string[] = [];
  const names = new Set<string>();
  const workspaces: string[] = [];
  const packages: string[] = [];
  for (const [key, entry] of Object.entries(entries)) {
    if (!isRecord(entry)) throw new ReleaseError(`package-lock.json: ${key.slice(0, 200)} is not an entry`);
    for (const name of declared(entry, [...DEPENDENCY_MAPS, "devDependencies"])) names.add(name);
    if (key === "") continue;
    const segments = key.split("/");
    if (segments.includes("..") || segments.includes(".") || segments.includes("")) throw new ReleaseError(`package-lock.json: ${key.slice(0, 200)} is not a path inside the repository`);
    if (!segments.includes("node_modules")) workspaces.push(key);
    else packages.push(key);
  }
  // Every pinned package at its path: a workspace link to its workspace, anything else the pinned tarball's files.
  for (const key of packages) {
    const entry = entries[key] as Record<string, unknown>;
    const p = at(root, key);
    const st = present(p);
    if (entry["link"] === true) {
      const target = entry["resolved"];
      if (typeof target !== "string" || !workspaces.includes(target)) throw new ReleaseError(`package-lock.json: ${key} links to ${String(target).slice(0, 200)}, which is not a workspace of the lockfile`);
      if (st?.isSymbolicLink() !== true || resolved(p) !== resolved(at(root, target))) differs.push(`${key} (not a link to ${target})`);
      continue;
    }
    if (st === undefined) {
      if (entry["optional"] !== true) differs.push(`${key} (not installed)`);
      continue;
    }
    if (entry["inBundle"] === true) throw new ReleaseError(`package-lock.json: ${key} is a bundled dependency, which a development tree's check does not read`);
    const dir = resolved(p);
    if (jsonObject(join(dir, "package.json"), 64)["version"] !== entry["version"]) {
      differs.push(`${key} (not version ${String(entry["version"])})`);
      continue;
    }
    let tgz: Buffer | undefined;
    try {
      tgz = pinnedTarball(cache, String(entry["integrity"]));
    } catch (err) {
      throw new ReleaseError(`package-lock.json: ${key}: ${err instanceof Error ? err.message : "no integrity"}`);
    }
    if (tgz === undefined) throw new ReleaseError(`${key}: npm's cache (${cache}) does not hold the tarball the lockfile pins, so the installed package cannot be checked against it; install the repository with npm ci --ignore-scripts, which fills it`);
    const out = filesDiffer(tarballFiles(tgz), installedFiles(dir));
    if (out.length > 0) differs.push(`${key} (${out.slice(0, 3).join(", ")}${out.length > 3 ? ", …" : ""})`);
  }
  // No package the lockfile does not pin where a pinned package's dependency would resolve to it: in any workspace's
  // or pinned package's node_modules, or at the top under a name any lockfile entry declares. The top is read by those
  // names, never listed: a package there by a name nothing declares (an edition being developed, a test's fixture) is
  // no pinned package's dependency, and comes and goes as it likes.
  for (const name of names) {
    const key = `node_modules/${name}`;
    if (!Object.hasOwn(entries, key) && present(at(root, key)) !== undefined) differs.push(`${key} (installed and not pinned)`);
  }
  for (const parentKey of [...workspaces, ...packages]) {
    if ((entries[parentKey] as Record<string, unknown>)["link"] === true || present(at(root, parentKey)) === undefined) continue;
    const nodeModules = join(resolved(at(root, parentKey)), "node_modules");
    if (present(nodeModules) === undefined) continue;
    for (const name of readdirSync(nodeModules)) {
      if (name.startsWith(".")) continue;
      for (const slot of name.startsWith("@") ? readdirSync(join(nodeModules, name)).map((inner) => `${name}/${inner}`) : [name]) {
        const key = `${parentKey}/node_modules/${slot}`;
        if (!Object.hasOwn(entries, key)) differs.push(`${key} (installed and not pinned)`);
      }
    }
  }
  if (differs.length > 0) throw new ReleaseError(`${differs.slice(0, NAMED).join("; ")}${differs.length > NAMED ? ` and ${String(differs.length - NAMED)} more` : ""}`);
}

/** The directory `name` resolves to from `fromDir` by Node's walk (every ancestor's node_modules), or undefined. */
function lookup(name: string, fromDir: string): string | undefined {
  for (let a = fromDir; ; a = dirname(a)) {
    if (basename(a) !== "node_modules") {
      const p = join(a, "node_modules", ...name.split("/"));
      if (present(p) !== undefined) return p;
    }
    if (dirname(a) === a) return undefined;
  }
}

/** `p` as a path below `root`, as given or as its real path (a Windows temporary path may be a short name), or else as it is. */
function shown(root: string, p: string): string {
  for (const base of [root, resolved(root)]) {
    const r = relative(base, p);
    if (r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r)) return r.split(sep).join("/");
  }
  return p;
}

/**
 * RI-46: the edition `edition`, resolved from the core at `coreDir` under `root`, is installed at its own name's place
 * and names itself; no package of the core's tree (the core and every package its dependency maps lead to, read from
 * the installed package.json files) bears its name or declares it. Throws a ReleaseError naming the first that does.
 */
export function checkEditionPlace(root: string, coreDir: string, edition: string): void {
  const place = join(root, "node_modules", ...edition.split("/"));
  const found = lookup(edition, coreDir);
  if (found !== place) throw new ReleaseError(`the edition ${edition} resolves from the core to ${found === undefined ? "nothing" : shown(root, found)}, not to its own name's place, node_modules/${edition}`);
  const placeReal = resolved(place);
  const own = jsonObject(join(placeReal, "package.json"), 64)["name"];
  if (own !== edition) throw new ReleaseError(`node_modules/${edition}/package.json names ${typeof own === "string" ? own.slice(0, 64) : "no name"}: the edition is the package its place installs`);
  const seen = new Set<string>();
  const queue: [string, string][] = [[resolved(coreDir), "the core"]];
  while (queue.length > 0) {
    const [dir, what] = queue.shift() as [string, string];
    if (seen.has(dir)) continue;
    seen.add(dir);
    if (dir === placeReal) throw new ReleaseError(`${what} is the edition's directory: the edition takes the place of a package of the core's tree`);
    const pkg = jsonObject(join(dir, "package.json"), 64);
    if (pkg["name"] === edition) throw new ReleaseError(`${what} bears the edition's name, ${edition}: a package of the core's tree is never the edition`);
    const deps = declared(pkg);
    if (deps.includes(edition)) throw new ReleaseError(`${what} depends on ${edition}, the edition's name: the core's tree would load the edition before the lockdown`);
    for (const dep of deps) {
      const p = lookup(dep, dir);
      if (p !== undefined) queue.push([resolved(p), shown(root, p)]);
    }
  }
  // CSR-WO-3004 R12-3 (FEEDBACK F92): then the one name rule, read from the core being started, as rule (g), the loader
  // and the bundle tool read it. It refuses names the walk above does not: a built-in module's, a name the tree declares
  // but did not install, a segment a file system may read as another name.
  const refused = nameRefusal(edition, resolved(coreDir));
  if (refused !== undefined) throw new ReleaseError(`the edition ${edition}: ${refused} (node/RULES.md NODE-12)`);
}
