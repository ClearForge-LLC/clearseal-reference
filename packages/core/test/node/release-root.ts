// The documented install (release/RULES.md RI-41, RI-42; CSR-WO-3004 R5), shared by the installed-tree tests and the
// release-start tests: the bundle tool writes the checked bundle of the teaching edition (or a fixture) from this
// repository, and the operator's install copies its package.json, lockfile and tarballs into an empty root and runs
// npm's clean install offline, scripts disabled, with no bin links and no development packages. The core's tree's
// tarballs are the repository lockfile's pinned bytes, taken by their pinned URL from npm's own cache, which the
// repository's `npm ci` filled, offline. Both packages must be built first (`npm run check` builds before it tests).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

import { BUNDLE_MANIFEST } from "../../src/release/bundle.ts";
import { BUNDLE_INSTALL, buildBundle, coreTree, isolatedNpm, npmCli } from "../../src/release/bundle-tool.ts";
import { cleanEnv, REPO } from "./process.ts";
import { removeAtExit } from "../fixtures/tmp.ts";

export { npmCli };

/** The private npm cache of the current test file's npm runs. */
const CACHE = removeAtExit(mkdtempSync(join(tmpdir(), "clearseal-npm-cache-")));

export function npm(args: readonly string[], cwd: string): string {
  return execFileSync(process.execPath, [npmCli(), ...args, "--cache", CACHE, "--no-audit", "--no-fund", "--ignore-scripts"], { cwd, env: cleanEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

let TREE = "";
/** A directory holding the core's tree's tarballs, the pinned bytes, taken once per process from npm's own cache. */
export function treeTarballs(): string {
  if (TREE !== "") return TREE;
  const dir = removeAtExit(mkdtempSync(join(tmpdir(), "clearseal-tree-")));
  // npm's cache as this process's environment names it, which the cleaned environment below would not pass on. Under
  // scripts/check.mjs that is npm's default cache, which CI's install fills on every leg (ci.yml).
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "NODE_OPTIONS" && k !== "NODE_TEST_CONTEXT"));
  const cache = execFileSync(process.execPath, [npmCli(), "config", "get", "cache"], { cwd: REPO, env: own, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  for (const pin of coreTree(REPO)) {
    try {
      execFileSync(process.execPath, [npmCli(), "pack", pin.resolved, "--offline", "--ignore-scripts", "--cache", cache, "--pack-destination", dir], { cwd: dir, env: cleanEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      throw new Error(`the tarball of ${pin.path} is not in npm's cache (${cache}), which the tests read offline: install the repository first (npm ci --ignore-scripts fills the cache), as CI does before its tests`, { cause: err });
    }
  }
  TREE = dir;
  return dir;
}

/** The bundle of the edition in `editionDir` (the teaching edition unless named), written to `<dir>/bundle`. Returns its directory. */
export function bundleFor(dir: string, editionDir: string = join(REPO, "packages", "teaching")): string {
  assert.ok(existsSync(join(REPO, "packages", "core", "dist")), "packages/core/dist is missing: build before this test (npm run check builds first)");
  const out = join(dir, "bundle");
  mkdirSync(dir, { recursive: true });
  buildBundle({ repo: REPO, editionDir, out, tarballs: treeTarballs() });
  return out;
}

/** The bundle's manifest: what the operator names in CLEARSEAL_BUNDLE. */
export const manifestOf = (bundle: string): string => join(bundle, BUNDLE_MANIFEST);

/**
 * The documented install (RI-42): the bundle's package.json, lockfile and tarballs copied into the new directory `root`,
 * npm's clean install run there offline with scripts disabled, no bin links and no development packages, and npm's
 * hidden lockfile removed. `args` replaces the install's arguments (a red-proof's), and `node` is flags for npm's own node
 * process (the network guard's). Returns the root.
 */
export function installBundle(bundle: string, root: string, args: readonly string[] = BUNDLE_INSTALL, node: readonly string[] = []): string {
  mkdirSync(root, { recursive: true });
  for (const f of ["package.json", "package-lock.json", "tarballs"]) cpSync(join(bundle, f), join(root, f), { recursive: true });
  const scratch = mkdtempSync(join(tmpdir(), "clearseal-install-"));
  try {
    isolatedNpm(args, root, scratch, node);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  rmSync(join(root, "node_modules", ".package-lock.json"), { force: true });
  return root;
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
