// CSR-WO-1007c §1.1: the installed command runs. The core and the teaching edition are packed and
// installed with npm into a temporary prefix, as an operator installs them, and `clearseal-node` is run
// by the path npm gives it (a symbolic link on POSIX, a `.cmd` shim on Windows) and as `node <link>`.
// Before this WO the command had no `#!` line, so a shell ran the JavaScript as a script, and its
// main-module check compared the link's path with the real one, so `node <link>` exited 0 and started
// nothing.
//
// The install is offline and hermetic: every package the prefix installs, the core's dependencies
// included, is packed from the repository's own installed copy, and the prefix's lockfile names those
// tarballs. `npm ci --offline` then runs with a private, empty cache, so it needs neither the network
// nor anything the runner's npm cache happens to hold (the first Windows run found the runner's cache
// without one of the core's dependencies). Both packages must be built first (`npm run check` builds
// before it tests).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { after, before, describe, it } from "node:test";

import { distributionDigest, distributionListing, listingText } from "../../src/release/digest.ts";
import { cleanEnv, REPO, startProcess, TEACHING_CONFIG, unauthenticatedStatus } from "./process.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-installed-"));
const PACKS = join(DIR, "packs");
const PREFIX = join(DIR, "prefix");
const CACHE = join(DIR, "npm-cache");
const PACKAGES: readonly (readonly [string, string])[] = [["@clearseal/core", "packages/core"], ["@clearseal/teaching", "packages/teaching"]];
const pastes: string[] = [];

/** npm's own CLI, run by this node: no shell, and the same on both runners. */
function npmCli(): string {
  const candidates = [process.env["npm_execpath"], join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"), join(dirname(process.execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")];
  const found = candidates.find((c) => c !== undefined && c.endsWith("npm-cli.js") && existsSync(c));
  assert.ok(found !== undefined, `npm's CLI is not beside ${process.execPath}`);
  return found;
}

function npm(args: readonly string[], cwd: string): string {
  return execFileSync(process.execPath, [npmCli(), ...args, "--cache", CACHE, "--no-audit", "--no-fund", "--ignore-scripts"], { cwd, env: cleanEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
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

before(() => {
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
});

after(() => {
  rmSync(DIR, { recursive: true, force: true });
  console.log(pastes.join("\n"));
});

/** Starts it, sees it listen and answer, and stops it. */
async function listens(label: string, command: string, args: readonly string[], shell = false): Promise<void> {
  const node = await startProcess(command, args, cleanEnv({ ...TEACHING_CONFIG }), { cwd: PREFIX, shell });
  try {
    assert.ok(node.url !== undefined, `${label}: the node did not listen (exit ${String(node.code)}):\n${node.output}`);
    const status = await unauthenticatedStatus(node.url);
    assert.equal(status, 401, `${label}: ${node.url} answered ${String(status)}`);
    pastes.push(`INSTALLED ${process.platform} ${label}: clearseal-node listening on ${node.url}; an unauthenticated tools/list → ${String(status)}`);
  } finally {
    await node.stop();
  }
}

void describe("CSR-WO-2019a: the release recipe (release/RULES.md), run on every runner", () => {
  void it("packed, installed without development dependencies or bin links, its hidden lockfile removed: it lists with no link, its digest is written for the cross-runner comparison, and the node starts by its cli.js path", async () => {
    // The recipe, as RULES states it: the same packed tarballs and lockfile as the prefix above, installed into an
    // empty directory, never as a workspace (a workspace is links).
    const root = join(DIR, "release");
    mkdirSync(root);
    for (const f of ["package.json", "package-lock.json"]) writeFileSync(join(root, f), readFileSync(join(PREFIX, f)));
    npm(["ci", "--offline", "--omit=dev", "--no-bin-links"], root);
    rmSync(join(root, "node_modules", ".package-lock.json"));
    assert.ok(!existsSync(join(root, "node_modules", ".bin")), "the recipe installs no launcher");
    const manifestHash = (JSON.parse(readFileSync(join(REPO, "pins", "teaching.json"), "utf8")) as { manifest_hash: string }).manifest_hash;
    const listing = distributionListing(root, "@clearseal/teaching");
    const digest = distributionDigest(listing, manifestHash);
    console.log(`release recipe: ${process.platform}: ${digest} (${String(listing.entries.length)} files in ${String(listing.packages.length)} packages)`);
    // CI compares the two legs' files (.github/workflows/ci.yml, release-recipe); elsewhere nothing is written.
    const out = process.env["RELEASE_RECIPE_OUT"];
    if (out !== undefined && out !== "") {
      writeFileSync(`${out}.digest`, `${digest}\n`);
      writeFileSync(`${out}.listing`, listingText(listing));
    }
    await listens("by the recipe's launcher, node <root>/node_modules/@clearseal/core/dist/node/cli.js", process.execPath, [join(root, "node_modules", "@clearseal", "core", "dist", "node", "cli.js")]);
  });
});

void describe("CSR-WO-1007c §1.1: the installed clearseal-node command starts a node", () => {
  void it("the built entry's first line is #!/usr/bin/env node, and npm installs it as the command", () => {
    const installed = join(PREFIX, "node_modules", "@clearseal", "core", "dist", "node", "cli.js");
    assert.equal(readFileSync(installed, "utf8").split("\n", 1)[0], "#!/usr/bin/env node");
    assert.ok(existsSync(join(PREFIX, "node_modules", ".bin", process.platform === "win32" ? "clearseal-node.cmd" : "clearseal-node")), "npm linked no clearseal-node command");
  });

  void it("run by its npm bin path, it listens", async () => {
    const bin = join(PREFIX, "node_modules", ".bin", "clearseal-node");
    if (process.platform === "win32") await listens("by its npm bin path (node_modules\\.bin\\clearseal-node.cmd)", `${bin}.cmd`, [], true);
    else await listens("by its npm bin path (node_modules/.bin/clearseal-node, a symbolic link)", bin, []);
  });

  void it("run as node <a link to it>, it listens", async () => {
    const entry = join(PREFIX, "node_modules", "@clearseal", "core", "dist", "node", "cli.js");
    if (process.platform !== "win32") {
      // npm's own link: exactly what the re-test ran.
      await listens("as node node_modules/.bin/clearseal-node", process.execPath, [join(PREFIX, "node_modules", ".bin", "clearseal-node")]);
      return;
    }
    // Windows: npm writes shims, not links, so the test makes one: a file link where the runner allows
    // it, and otherwise a junction to the entry's directory, which needs no privilege. Either way the
    // path the operator types is not the real one.
    const link = join(DIR, "clearseal-node.js");
    try {
      symlinkSync(entry, link, "file");
      await listens("as node <a file link to dist/node/cli.js>", process.execPath, [link]);
    } catch (err) {
      if ((err as { code?: unknown }).code !== "EPERM") throw err;
      const junction = join(DIR, "entry-junction");
      symlinkSync(dirname(entry), junction, "junction");
      await listens("as node <a junction to dist/node>/cli.js (file links need a privilege this runner lacks)", process.execPath, [join(junction, "cli.js")]);
    }
  });
});
