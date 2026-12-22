// CSR-WO-1007c §1.1, CSR-WO-2019a, CSR-WO-3004 R5: the documented install runs. The bundle tool writes the teaching
// edition's checked bundle from this repository (the core's tree is the lockfile's pinned bytes), the operator's install
// copies it into an empty root and runs npm's clean install offline, scripts disabled, with no bin links, and the node is
// started by its cli.js path, directly and through a link to it (on Windows a file link, or a junction where the runner
// lacks the privilege), naming the bundle's manifest. Before CSR-WO-1007c the command had no `#!` line, and its
// main-module check compared the link's path with the real one, so `node <link>` exited 0 and started nothing.
// An install with npm's bin links is not the documented install: started by its npm bin path, the entry runs and
// refuses it by name. Both packages must be built first (`npm run check` builds before it tests).

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import process from "node:process";

import { distributionDigest, distributionListing, listingText } from "../../src/release/digest.ts";
import { cleanEnv, REPO, startProcess, TEACHING_CONFIG, unauthenticatedStatus } from "./process.ts";
import { LOCKDOWN_FLAGS } from "../../src/node/lockdown.ts";
import { bundleFor, installBundle, manifestOf, packedPaths } from "./release-root.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-installed-"));
const pastes: string[] = [];
let BUNDLE = "";
let ROOT = "";

before(() => {
  BUNDLE = bundleFor(DIR);
  ROOT = installBundle(BUNDLE, join(DIR, "release"));
});

after(() => {
  rmSync(DIR, { recursive: true, force: true });
  console.log(pastes.join("\n"));
});

/** The node's environment: the teaching configuration, naming the bundle's manifest. */
const bundled = (): Record<string, string> => cleanEnv({ ...TEACHING_CONFIG, CLEARSEAL_BUNDLE: manifestOf(BUNDLE) });

/** Starts it, sees it listen and answer, and stops it. */
async function listens(label: string, command: string, args: readonly string[], shell = false): Promise<void> {
  const node = await startProcess(command, args, bundled(), { cwd: DIR, shell });
  try {
    assert.ok(node.url !== undefined, `${label}: the node did not listen (exit ${String(node.code)}):\n${node.output}`);
    const status = await unauthenticatedStatus(node.url);
    assert.equal(status, 401, `${label}: ${node.url} answered ${String(status)}`);
    pastes.push(`INSTALLED ${process.platform} ${label}: clearseal-node listening on ${node.url}; an unauthenticated tools/list → ${String(status)}`);
  } finally {
    await node.stop();
  }
}

void describe("CSR-WO-2019a, CSR-WO-3004 R5: the documented install (release/RULES.md RI-42), run on every runner", () => {
  void it("installed from the bundle offline, scripts disabled, without development packages or bin links, its hidden lockfile removed: it lists with no link, its digest is written for the cross-runner comparison, and the node starts by its cli.js path", async () => {
    const root = ROOT;
    assert.ok(!existsSync(join(root, "node_modules", ".bin")), "the install links no launcher");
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
    await listens("by the recipe's launcher, node <root>/node_modules/@clearseal/core/dist/node/cli.js", process.execPath, [...LOCKDOWN_FLAGS, join(root, "node_modules", "@clearseal", "core", "dist", "node", "cli.js")]);
  });
});

void describe("CSR-WO-2020: the core and the edition are listed as npm installs them (release/RULES.md RI-9)", () => {
  void it("in the recipe's tree, the listing of the core and of the edition is exactly what npm pack --dry-run reports of each", () => {
    const listing = distributionListing(ROOT, "@clearseal/teaching").entries.map((e) => e.path);
    for (const [name, dir] of [["@clearseal/core", "packages/core"], ["@clearseal/teaching", "packages/teaching"]] as const) {
      const at = `node_modules/${name}/`;
      const packed = packedPaths(join(REPO, dir), join(DIR, "pack-cache")).map((p) => `${at}${p}`);
      const own = listing.filter((p) => p.startsWith(at) && !p.slice(at.length).includes("node_modules/")).sort();
      assert.deepEqual(own, packed, `${name}: the listing is what npm packs`);
      pastes.push(`NPM-PARITY ${process.platform} ${name}: ${String(packed.length)} files, as npm packs them`);
    }
    assert.ok(listing.includes("node_modules/@clearseal/teaching/README.md"), "the edition's README, which npm packs whatever files says, is listed");
  });
});

void describe("CSR-WO-1007c §1.1: the installed clearseal-node command", () => {
  void it("the built entry's first line is #!/usr/bin/env -S node with the lockdown flag", () => {
    const installed = join(ROOT, "node_modules", "@clearseal", "core", "dist", "node", "cli.js");
    // NODE-2: the command itself carries the lockdown flag (npm's Windows shim reads `env -S` and passes the flag on).
    assert.equal(readFileSync(installed, "utf8").split("\n", 1)[0], `#!/usr/bin/env -S node ${LOCKDOWN_FLAGS.join(" ")}`);
  });

  void it("an install with npm's bin links is not the documented install: run by its npm bin path, the entry runs and refuses it by name (RI-43)", async () => {
    const root = installBundle(BUNDLE, join(DIR, "bin-links"), ["ci", "--offline", "--omit=dev"]);
    const bin = join(root, "node_modules", ".bin", "clearseal-node");
    const node = process.platform === "win32" ? await startProcess(`${bin}.cmd`, [], bundled(), { cwd: DIR, shell: true }) : await startProcess(bin, [], bundled(), { cwd: DIR });
    try {
      assert.equal(node.url, undefined, `the node started:\n${node.output}`);
      // npm's launcher is a link on POSIX (RI-8) and a shim under a hidden directory on Windows (RI-3): either way refused.
      assert.match(node.output, /ReleaseRefused: release integrity: listing: node_modules.\.bin/, node.output);
      pastes.push(`INSTALLED ${process.platform} by its npm bin path: the entry ran and refused an install with bin links`);
    } finally {
      await node.stop();
    }
  });

  void it("run as node <a link to it>, outside the root, it listens", async () => {
    const entry = join(ROOT, "node_modules", "@clearseal", "core", "dist", "node", "cli.js");
    // The path the operator types is not the real one: a file link where the runner allows it, and otherwise (Windows,
    // without the privilege) a junction to the entry's directory.
    const link = join(DIR, "clearseal-node.js");
    try {
      symlinkSync(entry, link, "file");
      await listens("as node <a file link to dist/node/cli.js>", process.execPath, [...LOCKDOWN_FLAGS, link]);
    } catch (err) {
      if ((err as { code?: unknown }).code !== "EPERM") throw err;
      const junction = join(DIR, "entry-junction");
      symlinkSync(dirname(entry), junction, "junction");
      await listens("as node <a junction to dist/node>/cli.js (file links need a privilege this runner lacks)", process.execPath, [...LOCKDOWN_FLAGS, join(junction, "cli.js")]);
    }
  });
});
