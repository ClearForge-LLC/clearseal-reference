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
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";

import { distributionDigest, distributionListing, listingText } from "../../src/release/digest.ts";
import { cleanEnv, REPO, startProcess, TEACHING_CONFIG, unauthenticatedStatus } from "./process.ts";
import { LOCKDOWN_FLAGS } from "../../src/node/lockdown.ts";
import { installPrefix, packedPaths, recipeRoot } from "./release-root.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-installed-"));
const pastes: string[] = [];
let PREFIX = "";

before(() => {
  PREFIX = installPrefix(DIR);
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
    const root = recipeRoot(PREFIX, join(DIR, "release"));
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
    await listens("by the recipe's launcher, node <root>/node_modules/@clearseal/core/dist/node/cli.js", process.execPath, [...LOCKDOWN_FLAGS, join(root, "node_modules", "@clearseal", "core", "dist", "node", "cli.js")]);
  });
});

void describe("CSR-WO-2020: the core and the edition are listed as npm installs them (release/RULES.md RI-9)", () => {
  void it("in the recipe's tree, the listing of the core and of the edition is exactly what npm pack --dry-run reports of each", () => {
    const root = recipeRoot(PREFIX, join(DIR, "release-parity"));
    const listing = distributionListing(root, "@clearseal/teaching").entries.map((e) => e.path);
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

void describe("CSR-WO-1007c §1.1: the installed clearseal-node command starts a node", () => {
  void it("the built entry's first line is #!/usr/bin/env -S node with the lockdown flag, and npm installs it as the command", () => {
    const installed = join(PREFIX, "node_modules", "@clearseal", "core", "dist", "node", "cli.js");
    // NODE-2: the command itself carries the lockdown flag (npm's Windows shim reads `env -S` and passes the flag on).
    assert.equal(readFileSync(installed, "utf8").split("\n", 1)[0], `#!/usr/bin/env -S node ${LOCKDOWN_FLAGS.join(" ")}`);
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
      await listens("as node node_modules/.bin/clearseal-node", process.execPath, [...LOCKDOWN_FLAGS, join(PREFIX, "node_modules", ".bin", "clearseal-node")]);
    } else {
      // Windows: npm writes shims, not links, so the test makes one: a file link where the runner allows
      // it, and otherwise a junction to the entry's directory, which needs no privilege. Either way the
      // path the operator types is not the real one.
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
    }
  });
});
