// CSR-WO-2020 (release/RULES.md RI-9): the core and the edition are listed as npm installs them. npm packs some
// top-level files of a package whatever its `files` says. A probe package holding names on both sides of npm's rule is
// packed with `npm pack --dry-run` on every runner, so a change in npm's rule turns this test red. Every name is one
// Windows can hold, and no two are one name to a case-insensitive file system.

import assert from "node:assert/strict";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { distributionListing, ReleaseError } from "../../src/release/digest.ts";
import { packedPaths } from "../node/release-root.ts";
import { cleanup, smallTree, tempDir, writeSpec } from "./tree.ts";

after(cleanup);

/** Top-level names, on both sides of npm's rule: ASCII case, suffixes, the last character, near misses and non-ASCII folds. */
const NAMES = [
  "README", "README.md", "readme.markdown", "Readme.txt", "readme.~x", "README.md~", "README.md$", "readme.a~", "README-", "README.md.orig",
  "LICENSE.MIT", "LICENSE-MIT", "licence", "LICENCE.txt", "licİnse", "licenſe",
  "COPYING", "COPYING.LESSER", "copying.md",
  "NOTICE", "NOTICE.md", "CHANGELOG.md", "HISTORY.md", "AUTHORS", "npm-shrinkwrap.json",
];

/** Directories at the top level: one named by npm's rule, which npm does not pack, and one holding a README. */
const DIRS = { "license.d/inner.txt": "inner\n", "sub/README.md": "# sub\n" };

void describe("npm's own rule for the files it packs whatever files says (RI-9)", () => {
  void it("the listing holds exactly the files npm pack reports of a package, and refuses each top-level name npm leaves out", () => {
    const probe = tempDir("clearseal-npm-probe-");
    writeSpec(probe, {
      "package.json": `${JSON.stringify({ name: "edition", version: "1.0.0", type: "module", exports: "./dist/index.js", files: ["dist"] }, null, 2)}\n`,
      "dist/index.js": "export const definitions = [];\nexport const configSchema = {};\n",
      ...Object.fromEntries(NAMES.map((n) => [n, `${n}\n`])),
      ...DIRS,
    });
    const packed = packedPaths(probe, tempDir("clearseal-npm-cache-"));
    const top = [...NAMES, "license.d", "sub"];
    const leftOut = top.filter((n) => !packed.includes(n));
    assert.ok(packed.length > 2 && leftOut.length > 0, `the probe has names on both sides of npm's rule: ${JSON.stringify(packed)}`);

    // The edition installed as npm packs it: the listing holds every file npm reports, and nothing more.
    const root = smallTree();
    const edition = join(root, "node_modules", "edition");
    rmSync(edition, { recursive: true });
    for (const p of packed) cpSync(join(probe, ...p.split("/")), join(edition, ...p.split("/")));
    const own = distributionListing(root, "edition").entries.map((e) => e.path).filter((p) => p.startsWith("node_modules/edition/")).map((p) => p.slice("node_modules/edition/".length));
    assert.deepEqual(own.sort(), packed, "the edition's listing is what npm packs");

    // Each name npm leaves out, added to that tree, is refused by its name.
    for (const name of leftOut) {
      cpSync(join(probe, name), join(edition, name), { recursive: true });
      assert.throws(() => distributionListing(root, "edition"), (e: unknown) => e instanceof ReleaseError && e.message.startsWith(`node_modules/edition/${name} is in no listing`), name);
      rmSync(join(edition, name), { recursive: true });
    }
  });
});
