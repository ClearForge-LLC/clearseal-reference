// CSR-WO-3004 R5 (release/RULES.md RI-41…RI-44): where a node's install comes from. The teaching edition's bundle is
// written by the bundle tool, installed as documented, and started through the real entry; then the routes the bundle
// replaces are reproduced against a loopback registry and refused at start, with the release check off and on:
// - the documented install with the network off for npm's process, and a registry it would use if it could: it installs
//   and starts, and nothing is asked of the network; its red-proof, an install by name in the same setup, asks at once;
// - an install by name from a registry whose copy of the edition's fields brings another package (FEEDBACK F34);
// - an install by name from an honest registry where an in-range release of a package of the core's tree brings
//   another (F39);
// - a package swapped, added or removed after the documented install;
// - the install shapes of R3's matrix: the bundle's own (the dependency tree, and the signed release), the edition linked
//   or in a folder of its own (refused), and the source tree (a development tree: no bundle, its row).
// Both packages must be built first (`npm run check` builds before it tests).

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import process from "node:process";

import { signerFromPem } from "../../src/audit/signer.ts";
import { LOCKDOWN_FLAGS } from "../../src/node/lockdown.ts";
import { parseManifest, serializeManifest } from "../../src/pinning/manifest.ts";
import { type Bundle, bundleText, parseBundle, sha256Hex } from "../../src/release/bundle.ts";
import { BUNDLE_INSTALL, integrityOf, isolatedNpmArgs } from "../../src/release/bundle-tool.ts";
import { distributionDigest, distributionListing } from "../../src/release/digest.ts";
import { signBuild } from "../../src/release/sign.ts";
import { releaseKeys } from "../release/tree.ts";
import { cleanEnv, REPO, startProcess, type Started, TEACHING_CONFIG } from "./process.ts";
import { registry, type Served } from "./registry.ts";
import { bundleFor, installBundle, manifestOf, npm, npmCli } from "./release-root.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-bundle-"));
const EDITION = "@clearseal/teaching";
const PINNED = readFileSync(join(REPO, "pins", "teaching.json"), "utf8");
const K = releaseKeys();
const GUARD = pathToFileURL(join(import.meta.dirname, "net-guard.ts")).href;
const ENTRY_SOURCE = join(REPO, "packages", "core", "src", "node", "cli.ts");
let BUNDLE = "";
let INSTALLED = "";
let n = 0;
const pastes: string[] = [];

before(() => {
  BUNDLE = bundleFor(DIR);
  INSTALLED = installBundle(BUNDLE, join(DIR, "installed"));
});

after(() => {
  rmSync(DIR, { recursive: true, force: true });
  console.log(pastes.join("\n"));
});

const fresh = (label: string): string => join(DIR, `${String(++n)}-${label}`);
const entryOf = (root: string): string => join(root, "node_modules", "@clearseal", "core", "dist", "node", "cli.js");

/** The node's environment with the release check off, naming the bundle's manifest unless `bundle` is "". */
function offEnv(bundle: string = manifestOf(BUNDLE)): Record<string, string> {
  return cleanEnv({ ...TEACHING_CONFIG, ...(bundle === "" ? {} : { CLEARSEAL_BUNDLE: bundle }) });
}

/** The tree at `root` signed as it stands, and the node's environment with the release check on. */
function onEnv(root: string, edition: string = EDITION, bundle: string = BUNDLE): Record<string, string> {
  const ops = fresh("ops");
  mkdirSync(ops);
  const manifest = parseManifest(PINNED);
  const digest = distributionDigest(distributionListing(root, edition), manifest.manifest_hash);
  const build = signBuild({ commit: "5b".repeat(20), distributionDigest: digest, signer: signerFromPem(K.kid, K.pem), keys: K.keys });
  writeFileSync(join(ops, "manifest.json"), serializeManifest({ ...manifest, build }));
  writeFileSync(join(ops, "keys.json"), JSON.stringify(K.keys));
  const config = Object.fromEntries(Object.entries(TEACHING_CONFIG).filter(([k]) => k !== "RELEASE_INTEGRITY" && k !== "CLEARSEAL_DEVELOPMENT"));
  return cleanEnv({ ...config, CLEARSEAL_EDITION: edition, CLEARSEAL_MANIFEST: join(ops, "manifest.json"), CLEARSEAL_RELEASE_KEYS: join(ops, "keys.json"), CLEARSEAL_BUNDLE: manifestOf(bundle) });
}

async function start(entry: string, env: Record<string, string>): Promise<Started> {
  return startProcess(process.execPath, [...LOCKDOWN_FLAGS, entry], env, { cwd: DIR });
}

async function listens(label: string, entry: string, env: Record<string, string>, row: RegExp): Promise<void> {
  const node = await start(entry, env);
  try {
    assert.ok(node.url !== undefined, `${label}: the node did not start:\n${node.output}`);
    assert.match(node.output, row, `${label}: its row:\n${node.output}`);
    pastes.push(`BUNDLE ${process.platform} ${label}: started`);
  } finally {
    await node.stop();
  }
}

/** Started with the release check off and then on (the tree signed as it stands), each start is refused by `reason`. */
async function refusedBoth(label: string, root: string, detail: RegExp, reason = "bundle-differs"): Promise<void> {
  for (const [check, env] of [["off", offEnv()], ["on", onEnv(root)]] as const) {
    const node = await start(entryOf(root), env);
    try {
      assert.equal(node.url, undefined, `${label}, the check ${check}: the node started:\n${node.output}`);
      assert.match(node.output, new RegExp(`ReleaseRefused: release integrity: ${reason}: `), `${label}, the check ${check}: refused by name:\n${node.output}`);
      assert.match(node.output, detail, `${label}, the check ${check}: names what differs:\n${node.output}`);
      assert.match(node.output, new RegExp(`\\[audit-seam\\] release-refused \\{"reason":"${reason}"\\}`), `${label}, the check ${check}: its row:\n${node.output}`);
    } finally {
      await node.stop();
    }
  }
  pastes.push(`BUNDLE ${process.platform} ${label}: refused at start, the check off and on (${reason})`);
}

/** A package directory packed into a tarball (scripts disabled): its bytes. */
function packed(dir: string): Buffer {
  const out = fresh("pack");
  mkdirSync(out);
  const [report] = JSON.parse(npm(["pack", "--json", "--pack-destination", out, dir], out)) as { filename: string }[];
  return readFileSync(join(out, (report as { filename: string }).filename));
}

/** A package of the test's own, `left-padder`, which nothing checked: its fields and tarball. */
function stranger(): Served {
  const dir = fresh("left-padder");
  mkdirSync(dir);
  const fields = { name: "left-padder", version: "1.0.0", type: "module", main: "index.js" };
  writeFileSync(join(dir, "package.json"), JSON.stringify(fields));
  writeFileSync(join(dir, "index.js"), "export const pad = 1;\n");
  return { fields, tarball: packed(dir) };
}

/** Every package of the bundle as the registry serves it: its own fields, and its tarball from the bundle. */
function honest(): Record<string, Record<string, Served>> {
  const manifest = JSON.parse(readFileSync(manifestOf(BUNDLE), "utf8")) as { packages: { path: string; name: string; version: string; tarball: string }[] };
  const out: Record<string, Record<string, Served>> = {};
  for (const p of manifest.packages) {
    const fields = JSON.parse(readFileSync(join(INSTALLED, ...p.path.split("/"), "package.json"), "utf8")) as Record<string, unknown>;
    out[p.name] = { [p.version]: { fields, tarball: readFileSync(join(BUNDLE, ...p.tarball.split("/"))) } };
  }
  return out;
}

/**
 * The documented command as the operator runs it, in a new root holding the bundle's package.json, lockfile and
 * tarballs, with the network off for npm's process (every connect and lookup refused and logged), only an empty cache
 * of its own added, and a registry named by the root's .npmrc and by the environment. Returns the root, the hidden
 * lockfile removed; fails if npm tried the network.
 */
async function guardedInstall(bundle: string, label: string, registryUrl = "http://127.0.0.1:9/"): Promise<string> {
  const root = fresh(label);
  const log = fresh("net.log");
  mkdirSync(root);
  for (const f of ["package.json", "package-lock.json", "tarballs"]) cpSync(join(bundle, f), join(root, f), { recursive: true });
  writeFileSync(join(root, ".npmrc"), `registry=${registryUrl}\n`);
  await promisify(execFile)(process.execPath, ["--import", GUARD, npmCli(), ...BUNDLE_INSTALL, "--cache", fresh("empty-cache")], { cwd: root, env: cleanEnv({ CLEARSEAL_NET_LOG: log, npm_config_registry: registryUrl }), timeout: 60_000 });
  assert.ok(!existsSync(log), `${label}: the documented install asked the network: ${existsSync(log) ? readFileSync(log, "utf8") : ""}`);
  rmSync(join(root, "node_modules", ".package-lock.json"));
  return root;
}

/**
 * The operator's install by name (the route the bundle replaces), scripts disabled, from `url`. Returns the root. Run
 * without blocking this process, which serves the registry.
 */
async function byName(url: string, root: string = fresh("by-name"), node: readonly string[] = []): Promise<string> {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "operator", private: true, dependencies: { "@clearseal/core": "0.0.0", [EDITION]: "0.0.0" } }));
  const scratch = fresh("npm");
  mkdirSync(scratch);
  const run = isolatedNpmArgs(["install", "--omit=dev", "--no-bin-links", "--registry", url, "--fetch-retries", "0"], scratch, node);
  await promisify(execFile)(process.execPath, run.argv, { cwd: root, env: run.env, timeout: 60_000 });
  rmSync(join(root, "node_modules", ".package-lock.json"), { force: true });
  return root;
}

void describe("RI-42: the documented install takes the bundle offline, and asks nothing of a registry", () => {
  void it("with the network off for npm and a registry named in the root's .npmrc, it installs and starts, the check off and on; an install by name in the same setup asks the network at once (its red-proof)", async () => {
    const canary = await registry(honest());
    try {
      const root = await guardedInstall(BUNDLE, "offline", canary.url);
      assert.equal(canary.requests.length, 0, `the registry the root names was asked nothing: ${canary.requests.join(", ")}`);
      await listens("the documented install, network off, the check off", entryOf(root), offEnv(), /development-mode \{"tree":"install","start":"entry"\}/);
      await listens("the documented install, network off, signed, the check on", entryOf(root), onEnv(root), /release-verified/);
      // Red-proof: the same guard and the same registry see an install by name at once.
      const log = fresh("net.log");
      process.env["CLEARSEAL_NET_LOG"] = log;
      const named = fresh("by-name-guarded");
      mkdirSync(named);
      writeFileSync(join(named, ".npmrc"), `registry=${canary.url}\n`);
      await assert.rejects(byName(canary.url, named, ["--import", GUARD]));
      assert.ok(existsSync(log) && readFileSync(log, "utf8").includes("connect"), "the guard saw the install by name connect");
      await byName(canary.url);
      assert.ok(canary.requests.some((r) => r.startsWith("GET /@clearseal/core")), `the registry saw the install by name: ${canary.requests.join(", ")}`);
      pastes.push(`BUNDLE ${process.platform} network off: the documented install asked nothing; by name: the guard refused ${String(readFileSync(log, "utf8").split("\n").filter((l) => l !== "").length)} attempt(s), the registry saw ${String(canary.requests.length)} request(s) unguarded`);
    } finally {
      delete process.env["CLEARSEAL_NET_LOG"];
      await canary.close();
    }
  });
});

void describe("RI-43: a tree installed by name is refused at start, the release check off and on", () => {
  void it("F34: a registry whose copy of the edition's fields brings another package; the bundle's package.json and lockfile put back in the root after", async () => {
    const served = honest();
    const edition = served[EDITION]?.["0.0.0"] as Served;
    served[EDITION] = { "0.0.0": { fields: { ...edition.fields, dependencies: { "left-padder": "1.0.0" } }, tarball: edition.tarball } };
    served["left-padder"] = { "1.0.0": stranger() };
    const hostile = await registry(served);
    try {
      const root = await byName(hostile.url);
      assert.ok(existsSync(join(root, "node_modules", "left-padder")), "the reproduction holds: the registry's fields brought a package the edition's own package.json does not name");
      // The root then holds the bundle's own package.json and lockfile: the start check reads neither. It reads the
      // operator's bundle manifest, outside the root, which npm never writes.
      for (const f of ["package.json", "package-lock.json"]) cpSync(join(BUNDLE, f), join(root, f));
      await refusedBoth("F34, the edition's fields as a registry serves them", root, /node_modules\/left-padder installed and not the bundle's/);
    } finally {
      await hostile.close();
    }
  });

  void it("a hostile registry named for an install in a root that holds the bundle's files: npm installs the bundle's tarballs by its lockfile, and the tree starts as the bundle's", async () => {
    const served = honest();
    const edition = served[EDITION]?.["0.0.0"] as Served;
    served[EDITION] = { "0.0.0": { fields: { ...edition.fields, dependencies: { "left-padder": "1.0.0" } }, tarball: edition.tarball } };
    served["left-padder"] = { "1.0.0": stranger() };
    const hostile = await registry(served);
    try {
      const root = fresh("lockfile-first");
      mkdirSync(root);
      for (const f of ["package.json", "package-lock.json", "tarballs"]) cpSync(join(BUNDLE, f), join(root, f), { recursive: true });
      const scratch = fresh("npm");
      mkdirSync(scratch);
      const run = isolatedNpmArgs(["install", "--omit=dev", "--no-bin-links", "--registry", hostile.url, "--fetch-retries", "0"], scratch);
      await promisify(execFile)(process.execPath, run.argv, { cwd: root, env: run.env, timeout: 60_000 });
      rmSync(join(root, "node_modules", ".package-lock.json"), { force: true });
      assert.ok(!existsSync(join(root, "node_modules", "left-padder")), "the registry's copy brought nothing");
      await listens(`a root holding the bundle's files, a hostile registry named (it saw ${String(hostile.requests.length)} request(s))`, entryOf(root), offEnv(), /development-mode \{"tree":"install","start":"entry"\}/);
    } finally {
      await hostile.close();
    }
  });

  void it("F39: an honest registry where an in-range release of a package of the core's tree brings another", async () => {
    const served = honest();
    const validator = served["validator"] as Record<string, Served>;
    const [version, current] = Object.entries(validator)[0] as [string, Served];
    // The next patch release, the same files but for its package.json, which adds a dependency.
    const dir = fresh("validator-next");
    cpSync(join(INSTALLED, "node_modules", "validator"), dir, { recursive: true });
    const next = version.replace(/\d+$/, (p) => String(Number(p) + 64));
    const fields = { ...current.fields, version: next, dependencies: { "left-padder": "1.0.0" } };
    writeFileSync(join(dir, "package.json"), JSON.stringify(fields));
    served["validator"] = { [version]: current, [next]: { fields, tarball: packed(dir) } };
    served["left-padder"] = { "1.0.0": stranger() };
    const upstream = await registry(served);
    try {
      const root = await byName(upstream.url);
      assert.ok(readFileSync(join(root, "node_modules", "validator", "package.json"), "utf8").includes(next), "the reproduction holds: the install resolved the core's tree afresh");
      await refusedBoth("F39, the core's tree resolved afresh", root, /node_modules\/left-padder installed and not the bundle's|validator\/package\.json \(other bytes\)/);
    } finally {
      await upstream.close();
    }
  });

  void it("after the documented install, a package swapped, added or removed is refused at start", async () => {
    const swapped = installBundle(BUNDLE, fresh("swapped"));
    rmSync(join(swapped, "node_modules", "punycode"), { recursive: true });
    cpSync(join(swapped, "node_modules", "ret"), join(swapped, "node_modules", "punycode"), { recursive: true });
    await refusedBoth("a package swapped", swapped, /node_modules\/punycode\/.* \((other bytes|not the bundle's|the bundle's, not installed)\)/);
    const added = installBundle(BUNDLE, fresh("added"));
    cpSync(join(added, "node_modules", "ret"), join(added, "node_modules", "ret2"), { recursive: true });
    await refusedBoth("a package added", added, /node_modules\/ret2 installed and not the bundle's/);
    const removed = installBundle(BUNDLE, fresh("removed"));
    rmSync(join(removed, "node_modules", "commander"), { recursive: true });
    await refusedBoth("a package removed", removed, /the bundle's node_modules\/commander not installed/);
    // Inside a package the bundle holds: a file added, a file of other bytes, a file removed.
    const fileAdded = installBundle(BUNDLE, fresh("file-added"));
    writeFileSync(join(fileAdded, "node_modules", "ret", "extra.js"), "export {};\n");
    await refusedBoth("a file added to a package", fileAdded, /node_modules\/ret\/extra\.js \(not the bundle's\)/);
    const fileChanged = installBundle(BUNDLE, fresh("file-changed"));
    const changed = join(fileChanged, "node_modules", "ret", "package.json");
    writeFileSync(changed, readFileSync(changed, "utf8").replace(/"version"/, ' "version"'));
    await refusedBoth("a file of other bytes", fileChanged, /node_modules\/ret\/package\.json \(other bytes\)/);
    const fileRemoved = installBundle(BUNDLE, fresh("file-removed"));
    rmSync(join(fileRemoved, "node_modules", "ret", "README.md"));
    await refusedBoth("a file removed from a package", fileRemoved, /node_modules\/ret\/README\.md \(the bundle's, not installed\)/);
  });
});

void describe("RI-43, RI-44: the install shapes of R3's matrix", () => {
  void it("an edition in a folder of its own, or behind a link, is bundled from there, installed as documented with the network off, and starts; linked into an install, it is refused, the check off and on", async () => {
    const folder = fresh("edition-folder");
    cpSync(join(REPO, "packages", "teaching"), folder, { recursive: true, filter: (f) => !f.split(/[\\/]/).includes("node_modules") });
    const link = fresh("edition-link");
    symlinkSync(folder, link, process.platform === "win32" ? "junction" : "dir");
    for (const [label, editionDir] of [["in a folder", folder], ["behind a link", link]] as const) {
      const bundle = bundleFor(fresh(`bundle-${label.replace(/ /g, "-")}`), editionDir);
      const root = await guardedInstall(bundle, `edition-${label.replace(/ /g, "-")}`);
      await listens(`the edition ${label}, bundled, installed with the network off`, entryOf(root), offEnv(manifestOf(bundle)), /development-mode \{"tree":"install","start":"entry"\}/);
    }
    const linked = installBundle(BUNDLE, fresh("linked"));
    const away = fresh("edition-away");
    renameSync(join(linked, "node_modules", "@clearseal", "teaching"), away);
    symlinkSync(away, join(linked, "node_modules", "@clearseal", "teaching"), process.platform === "win32" ? "junction" : "dir");
    for (const env of [offEnv(), unsignedOnEnv()]) {
      const node = await start(entryOf(linked), env);
      try {
        assert.equal(node.url, undefined, node.output);
        assert.match(node.output, /ReleaseRefused: release integrity: listing: node_modules[\\/]@clearseal[\\/]teaching is a link/, node.output);
      } finally {
        await node.stop();
      }
    }
    pastes.push(`BUNDLE ${process.platform} the edition linked into an install: refused, the check off and on`);
  });

  void it("a core outside an install and outside the repository's workspace is no development tree: linked from a folder, copied elsewhere, or the repository installed as a package, each refuses start with the check off, an unchecked package beside it", async () => {
    const pad = stranger();
    const besides = (nodeModules: string): void => {
      cpSync(join(INSTALLED, "node_modules"), nodeModules, { recursive: true, filter: (f) => !/[\\/]@clearseal[\\/]core($|[\\/])/.test(f) });
      const dir = join(nodeModules, "left-padder");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "package.json"), JSON.stringify(pad.fields));
      writeFileSync(join(dir, "index.js"), "export const pad = 1;\n");
    };
    const core = join(INSTALLED, "node_modules", "@clearseal", "core");
    // A folder install of the core: npm links it, and Node runs the entry by its real path, <folder>/packages/core.
    const folder = fresh("folder-core");
    besides(join(folder, "node_modules"));
    cpSync(core, join(folder, "packages", "core"), { recursive: true });
    writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "elsewhere", private: true, workspaces: ["packages/*"] }));
    const root = fresh("folder-core-root");
    mkdirSync(join(root, "node_modules", "@clearseal"), { recursive: true });
    symlinkSync(join(folder, "packages", "core"), join(root, "node_modules", "@clearseal", "core"), process.platform === "win32" ? "junction" : "dir");
    // The core copied elsewhere, its entry run from there.
    const copied = fresh("copied-core");
    besides(join(copied, "node_modules"));
    cpSync(core, join(copied, "core"), { recursive: true });
    // The repository installed as a package (a git or folder spec): its workspace root's package.json, under node_modules.
    const asPackage = fresh("repository-as-package");
    const repo = join(asPackage, "node_modules", "clearseal-reference");
    besides(join(asPackage, "node_modules"));
    cpSync(join(REPO, "package.json"), join(repo, "package.json"));
    cpSync(core, join(repo, "packages", "core"), { recursive: true });
    for (const [label, entry] of [
      ["linked from a folder", entryOf(root)],
      ["copied elsewhere", join(copied, "core", "dist", "node", "cli.js")],
      ["the repository installed as a package", join(repo, "packages", "core", "dist", "node", "cli.js")],
    ] as const) {
      const node = await start(entry, offEnv(""));
      try {
        assert.equal(node.url, undefined, `${label}: the node started:\n${node.output}`);
        assert.match(node.output, /ReleaseRefused: release integrity: not-a-release: the core at .* runs neither from an install .* nor from this repository's workspace/, `${label}:\n${node.output}`);
        assert.doesNotMatch(node.output, /"tree":"development"/, `${label}:\n${node.output}`);
      } finally {
        await node.stop();
      }
    }
    pastes.push(`BUNDLE ${process.platform} a core outside an install and the workspace (linked from a folder, copied, the repository as a package): refused, the check off`);
  });

  void it("the source tree is a development tree: it starts with no bundle, and its row says so; a bundle named for it refuses start", async () => {
    await listens("the source tree, no bundle", ENTRY_SOURCE, offEnv(""), /development-mode \{"tree":"workspace","start":"entry"\}/);
    const node = await start(ENTRY_SOURCE, offEnv());
    try {
      assert.equal(node.url, undefined, node.output);
      assert.match(node.output, /ReleaseRefused: release integrity: bundle: CLEARSEAL_BUNDLE is set, and the core runs from its source tree/, node.output);
    } finally {
      await node.stop();
    }
  });

  void it("an installed core with no bundle named refuses start", async () => {
    const node = await start(entryOf(INSTALLED), offEnv(""));
    try {
      assert.equal(node.url, undefined, node.output);
      assert.match(node.output, /ReleaseRefused: release integrity: bundle: CLEARSEAL_BUNDLE is required/, node.output);
    } finally {
      await node.stop();
    }
  });

  void it("the bundle's manifest inside the root, or not a bundle's, refuses start", async () => {
    const inside = installBundle(BUNDLE, fresh("manifest-inside"));
    cpSync(manifestOf(BUNDLE), join(inside, "clearseal-bundle.json"));
    for (const [label, bundle, detail] of [
      ["inside the root", join(inside, "clearseal-bundle.json"), /file-inside-root: the bundle's manifest/],
      ["not a bundle's", join(REPO, "pins", "teaching.json"), /bundle: CLEARSEAL_BUNDLE: its members are/],
    ] as const) {
      const node = await start(entryOf(inside), offEnv(bundle));
      try {
        assert.equal(node.url, undefined, `${label}:\n${node.output}`);
        assert.match(node.output, detail, `${label}:\n${node.output}`);
      } finally {
        await node.stop();
      }
    }
  });
});

/** The check on, with the committed manifest unsigned: a tree with a link is refused at its listing, before the signature. */
function unsignedOnEnv(): Record<string, string> {
  const ops = fresh("ops-unsigned");
  mkdirSync(ops);
  writeFileSync(join(ops, "keys.json"), JSON.stringify(K.keys));
  const config = Object.fromEntries(Object.entries(TEACHING_CONFIG).filter(([k]) => k !== "RELEASE_INTEGRITY" && k !== "CLEARSEAL_DEVELOPMENT"));
  return cleanEnv({ ...config, CLEARSEAL_RELEASE_KEYS: join(ops, "keys.json"), CLEARSEAL_BUNDLE: manifestOf(BUNDLE) });
}

/**
 * A bundle written by hand, which rule (j) would refuse and which no boundary check ran on: the edition is the teaching
 * edition's files under the package.json name `named`, at ret's version, installed at ret's place (a package of the
 * core's tree, which the core loads before the lockdown) in ret's stead. Its lockfile, package.json and manifest agree
 * with it, so start's comparison with the bundle passes. The edition's entry writes a line if it ever runs.
 */
function slotBundle(named: string): string {
  const b = fresh("slot-bundle");
  cpSync(BUNDLE, b, { recursive: true });
  const manifest = parseBundle(readFileSync(manifestOf(b), "utf8"));
  const at = (path: string): Bundle["packages"][number] => manifest.packages.find((p) => p.path === path) as Bundle["packages"][number];
  const [ret, teaching, core] = [at("node_modules/ret"), at("node_modules/@clearseal/teaching"), at("node_modules/@clearseal/core")];
  const src = fresh("slot-edition");
  cpSync(join(REPO, "packages", "teaching"), src, { recursive: true, filter: (f) => !f.split(/[\\/]/).includes("node_modules") });
  const fields: Record<string, unknown> = { ...(JSON.parse(readFileSync(join(src, "package.json"), "utf8")) as Record<string, unknown>), name: named, version: ret.version };
  writeFileSync(join(src, "package.json"), JSON.stringify(fields));
  writeFileSync(join(src, "dist", "index.js"), `console.error("SLOT-EDITION-RAN");\n${readFileSync(join(src, "dist", "index.js"), "utf8")}`);
  const tgz = packed(src);
  const file = `slot-edition-${ret.version}.tgz`;
  for (const p of [ret, teaching]) rmSync(join(b, ...p.tarball.split("/")));
  writeFileSync(join(b, "tarballs", file), tgz);
  const integrity = integrityOf(tgz);
  const dependencies = { "@clearseal/core": `file:${core.tarball}`, ret: `file:tarballs/${file}` };
  const lock = JSON.parse(readFileSync(join(b, "package-lock.json"), "utf8")) as { packages: Record<string, Record<string, unknown>> };
  delete lock.packages["node_modules/@clearseal/teaching"];
  (lock.packages[""] as Record<string, unknown>)["dependencies"] = dependencies;
  lock.packages["node_modules/ret"] = { version: ret.version, resolved: `file:tarballs/${file}`, integrity, peerDependencies: fields["peerDependencies"] };
  const pkgText = `${JSON.stringify({ name: "clearseal-bundle", private: true, dependencies }, null, 2)}\n`;
  const lockText = `${JSON.stringify(lock, null, 2)}\n`;
  writeFileSync(join(b, "package.json"), pkgText);
  writeFileSync(join(b, "package-lock.json"), lockText);
  const listing = distributionListing(installBundle(b, fresh("slot-listing")), "ret");
  const packages = [...manifest.packages.filter((p) => p !== ret && p !== teaching), { path: "node_modules/ret", name: "ret", version: ret.version, integrity, tarball: `tarballs/${file}` }].sort((x, y) => (x.path < y.path ? -1 : 1));
  const files = listing.entries.map((e) => ({ path: e.path, mode: e.mode, size: e.size, sha256: e.sha256 }));
  writeFileSync(manifestOf(b), bundleText({ ...manifest, edition: "ret", package: sha256Hex(Buffer.from(pkgText)), lockfile: sha256Hex(Buffer.from(lockText)), packages, files }));
  return b;
}

/**
 * A copy of the repository's workspace, as the deletion runner makes one: its package.json and lockfile, the core's and
 * the edition's package.json and the files it packs, each workspace link as npm makes it, and every other package the lockfile
 * pins at the top a link to the repository's own install.
 */
function workspaceCopy(): string {
  const x = fresh("workspace");
  for (const f of ["package.json", "package-lock.json"]) cpSync(join(REPO, f), join(x, f));
  for (const ws of [["packages", "core"], ["packages", "teaching"]]) {
    const files = (JSON.parse(readFileSync(join(REPO, ...ws, "package.json"), "utf8")) as { files: string[] }).files;
    for (const f of ["package.json", ...files]) cpSync(join(REPO, ...ws, f), join(x, ...ws, f), { recursive: true });
  }
  const lock = (JSON.parse(readFileSync(join(REPO, "package-lock.json"), "utf8")) as { packages: Record<string, Record<string, unknown>> }).packages;
  for (const [key, entry] of Object.entries(lock)) {
    const segments = key.split("/");
    if (segments[0] !== "node_modules" || segments.lastIndexOf("node_modules") !== 0) continue;
    mkdirSync(join(x, ...segments.slice(0, -1)), { recursive: true });
    const target = entry["link"] === true ? join(x, ...String(entry["resolved"]).split("/")) : join(REPO, ...segments);
    mkdirSync(target, { recursive: true });
    symlinkSync(target, join(x, ...segments), "junction");
  }
  return x;
}

void describe("CSR-WO-3004 R6 (RI-45, RI-46): start holds the development tree to its lockfile, and the edition to its own place", () => {
  void it("F42: a workspace copy with a package unlike its lockfile's is refused at start, and its code never runs; the honest copy starts as a development tree", async () => {
    const honestCopy = workspaceCopy();
    await listens("a copy of the workspace, as its lockfile pins it", join(honestCopy, "packages", "core", "dist", "node", "cli.js"), offEnv(""), /development-mode \{"tree":"workspace","start":"entry"\}/);
    const swapped = workspaceCopy();
    const ret = join(swapped, "node_modules", "ret");
    rmSync(ret);
    // dereference: where the repository's own install is a link (the deletion runner's copy), its files are copied, and
    // the write below never reaches the install it links to.
    cpSync(join(REPO, "node_modules", "ret"), ret, { recursive: true, dereference: true });
    const main = join(ret, "dist", "index.js");
    writeFileSync(main, `console.error("SWAPPED-DEPENDENCY-RAN");\n${readFileSync(main, "utf8")}`);
    const node = await start(join(swapped, "packages", "core", "dist", "node", "cli.js"), offEnv(""));
    try {
      assert.equal(node.url, undefined, node.output);
      assert.match(node.output, /ReleaseRefused: release integrity: dev-tree-differs: node_modules\/ret \(dist\/index\.js other bytes\)/, node.output);
      assert.match(node.output, /\[audit-seam\] release-refused \{"reason":"dev-tree-differs"\}/, node.output);
      assert.doesNotMatch(node.output, /SWAPPED-DEPENDENCY-RAN/, node.output);
    } finally {
      await node.stop();
    }
    pastes.push(`BUNDLE ${process.platform} F42: a workspace copy with a swapped package refused at start (dev-tree-differs)`);
  });

  void it("F43: a hand-written bundle whose edition takes the place of a package of the core's tree is refused at start, the check off and on, by its name and by the package that depends on it; the edition's code never runs", async () => {
    for (const [named, detail] of [
      ["slot-edition", /node_modules\/ret\/package\.json names slot-edition: the edition is the package its place installs/],
      ["ret", /node_modules\/safe-regex2 depends on ret, the edition's name: the core's tree would load the edition before the lockdown/],
    ] as const) {
      const b = slotBundle(named);
      const root = installBundle(b, fresh("slot-installed"));
      for (const [check, env] of [["off", cleanEnv({ ...TEACHING_CONFIG, CLEARSEAL_EDITION: "ret", CLEARSEAL_BUNDLE: manifestOf(b) })], ["on", onEnv(root, "ret", b)]] as const) {
        const node = await start(entryOf(root), env);
        try {
          assert.equal(node.url, undefined, `${named}, the check ${check}: the node started:\n${node.output}`);
          assert.match(node.output, /ReleaseRefused: release integrity: edition-place: /, `${named}, the check ${check}:\n${node.output}`);
          assert.match(node.output, detail, `${named}, the check ${check}:\n${node.output}`);
          assert.match(node.output, /\[audit-seam\] release-refused \{"reason":"edition-place"\}/, `${named}, the check ${check}:\n${node.output}`);
          assert.doesNotMatch(node.output, /SLOT-EDITION-RAN/, `${named}, the check ${check}: the edition's code ran:\n${node.output}`);
        } finally {
          await node.stop();
        }
      }
    }
    pastes.push(`BUNDLE ${process.platform} F43: an edition in a place of the core's tree refused at start, the check off and on (edition-place)`);
  });

  void it("in the source tree too, an edition named as a package of the core's tree is refused at start, and an edition that is the core", async () => {
    for (const [edition, detail] of [
      ["ret", /edition-place: \S*node_modules\/safe-regex2 depends on ret, the edition's name/],
      ["@clearseal/core", /edition-place: the core is the edition's directory/],
    ] as const) {
      const node = await start(ENTRY_SOURCE, cleanEnv({ ...TEACHING_CONFIG, CLEARSEAL_EDITION: edition }));
      try {
        assert.equal(node.url, undefined, `${edition}:\n${node.output}`);
        assert.match(node.output, detail, `${edition}:\n${node.output}`);
      } finally {
        await node.stop();
      }
    }
  });
});
