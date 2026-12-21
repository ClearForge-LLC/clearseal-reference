// The release recipe's install, shared by the installed-command tests and the release-start tests (CSR-WO-1007c §1.1,
// CSR-WO-2019). Every package is packed from the repository's own installed copy, and the lockfile names those
// tarballs, so `npm ci --offline` with a private, empty cache needs neither the network nor the runner's npm cache.
// Both packages must be built first (`npm run check` builds before it tests).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { cleanEnv, REPO } from "./process.ts";

/** The private npm cache of the current install. */
let CACHE = "";

const PACKAGES: readonly (readonly [string, string])[] = [["@clearseal/core", "packages/core"], ["@clearseal/teaching", "packages/teaching"]];

/** npm's own CLI, run by this node: no shell, and the same on both runners. */
export function npmCli(): string {
  const candidates = [process.env["npm_execpath"], join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"), join(dirname(process.execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")];
  const found = candidates.find((c) => c !== undefined && c.endsWith("npm-cli.js") && existsSync(c));
  assert.ok(found !== undefined, `npm's CLI is not beside ${process.execPath}`);
  return found;
}

export function npm(args: readonly string[], cwd: string): string {
  return execFileSync(process.execPath, [npmCli(), ...args, "--cache", CACHE, "--no-audit", "--no-fund", "--ignore-scripts"], { cwd, env: cleanEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/**
 * The paths `npm pack --dry-run` reports it would pack of the package directory `dir`, with `/`, sorted: what npm installs
 * of it (release/RULES.md RI-9). `cache` is a private npm cache directory, which it creates.
 */
export function packedPaths(dir: string, cache: string): string[] {
  mkdirSync(cache, { recursive: true });
  const out = execFileSync(process.execPath, [npmCli(), "pack", "--dry-run", "--json", dir, "--cache", cache, "--ignore-scripts"], { cwd: cache, env: cleanEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const [report] = JSON.parse(out) as { files: { path: string }[] }[];
  assert.ok(report !== undefined, `npm pack --dry-run reported nothing for ${dir}`);
  return report.files.map((f) => f.path.split("\\").join("/")).sort();
}

interface LockEntry {
  version?: string;
  resolved?: string;
  integrity?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  [k: string]: unknown;
}

/** The repository lockfile's location for `name` as a dependency of `from`, and those of everything it
 *  needs, each with the fields a lockfile entry keeps (not where it came from: that is the tarball). */
function closure(lock: Record<string, LockEntry>, from: string, name: string, out: Map<string, LockEntry>): void {
  for (let at = from; ; ) {
    const key = `${at === "" ? "" : `${at}/`}node_modules/${name}`;
    const entry = lock[key];
    if (entry !== undefined) {
      if (out.has(key)) return;
      const keep = ["version", "license", "dependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta", "engines", "bin", "os", "cpu"];
      out.set(key, Object.fromEntries(keep.filter((k) => k in entry).map((k) => [k, entry[k]])));
      for (const dep of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies })) closure(lock, key, dep, out);
      return;
    }
    assert.ok(at !== "", `the repository's lockfile does not resolve ${name}`);
    const i = at.lastIndexOf("/node_modules/");
    at = i < 0 ? "" : at.slice(0, i);
  }
}

/**
 * The operator's install in `<dir>/prefix`: the core, the teaching edition and the core's dependencies, each packed from
 * the repository's own installed copy, under a lockfile that names those tarballs, installed offline with a private
 * cache. Returns the prefix.
 */
export function installPrefix(dir: string): string {
  const PACKS = join(dir, "packs");
  const PREFIX = join(dir, "prefix");
  CACHE = join(dir, "npm-cache");
  mkdirSync(PACKS, { recursive: true });
  mkdirSync(PREFIX, { recursive: true });
  const lock = (JSON.parse(readFileSync(join(REPO, "package-lock.json"), "utf8")) as { packages: Record<string, LockEntry> }).packages;
  // Where each package is (a lockfile key), and the directory it is packed from.
  const entries = new Map<string, LockEntry>();
  const sources = new Map<string, string>();
  for (const [name, dir] of PACKAGES) {
    assert.ok(existsSync(join(REPO, dir, "dist")), `${dir}/dist is missing: build before this test (npm run check builds first)`);
    const pj = JSON.parse(readFileSync(join(REPO, dir, "package.json"), "utf8")) as LockEntry & { peerDependencies?: Record<string, string>; bin?: Record<string, string> };
    entries.set(`node_modules/${name}`, { version: pj.version, ...(pj.dependencies === undefined ? {} : { dependencies: pj.dependencies }), ...(pj.peerDependencies === undefined ? {} : { peerDependencies: pj.peerDependencies }), ...(pj.bin === undefined ? {} : { bin: pj.bin }) });
    sources.set(`node_modules/${name}`, join(REPO, dir));
    for (const dep of Object.keys(pj.dependencies ?? {})) closure(lock, "", dep, entries);
  }
  for (const key of entries.keys()) if (!sources.has(key)) sources.set(key, join(REPO, key));
  // One npm pack for all of them; --json names each tarball, in the order given.
  const keys = [...entries.keys()];
  const packed = JSON.parse(npm(["pack", "--json", "--pack-destination", PACKS, ...keys.map((k) => sources.get(k) as string)], PACKS)) as { name: string; filename: string }[];
  assert.equal(packed.length, keys.length, "npm pack did not pack every package");
  const packages: Record<string, LockEntry> = {};
  keys.forEach((key, i) => {
    const p = packed[i] as { name: string; filename: string };
    assert.equal(p.name, key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length), "npm pack reported its tarballs out of order");
    const tgz = join(PACKS, p.filename);
    const spec = `file:${relative(PREFIX, tgz).split("\\").join("/")}`;
    packages[key] = { ...entries.get(key), resolved: spec, integrity: `sha512-${createHash("sha512").update(readFileSync(tgz)).digest("base64")}` };
  });
  const deps = Object.fromEntries(PACKAGES.map(([name]) => [name, packages[`node_modules/${name}`]?.resolved as string]));
  writeFileSync(join(PREFIX, "package.json"), JSON.stringify({ name: "operator", private: true, dependencies: deps }, null, 2));
  writeFileSync(join(PREFIX, "package-lock.json"), JSON.stringify({ name: "operator", lockfileVersion: 3, requires: true, packages: { "": { name: "operator", dependencies: deps }, ...packages } }, null, 2));
  npm(["ci", "--offline"], PREFIX);
  return PREFIX;
}

/**
 * The release recipe (release/RULES.md): the prefix's tarballs and lockfile installed into the empty directory `root`
 * without development dependencies or bin links, and npm's hidden lockfile removed. Returns the root.
 */
export function recipeRoot(prefix: string, root: string): string {
  mkdirSync(root);
  for (const f of ["package.json", "package-lock.json"]) writeFileSync(join(root, f), readFileSync(join(prefix, f)));
  npm(["ci", "--offline", "--omit=dev", "--no-bin-links"], root);
  rmSync(join(root, "node_modules", ".package-lock.json"));
  return root;
}
