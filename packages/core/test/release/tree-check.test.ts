// CSR-WO-3004 R6 (release/RULES.md RI-45, RI-46): the two start checks of src/release/tree-check.ts, each on a tree
// built here by hand, one difference at a time. The entry's own refusals, with the release check off and on, are in
// test/node/bundle.test.ts.
// - RI-45: a development tree is its lockfile's: each pinned package the pinned tarball's files and bytes (the tarball
//   read from a cache laid out as npm's, by its integrity), each workspace link to its workspace, and no unpinned
//   package where a pinned package's dependency would resolve to it.
// - RI-46: the edition at its own name's place, named so, and no package of the core's tree bearing or declaring its
//   name.

import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { integrityOf } from "../../src/release/bundle-tool.ts";
import { checkDevelopmentTree, checkEditionPlace } from "../../src/release/tree-check.ts";
import { npm } from "../node/release-root.ts";
import { cleanup, tempDir } from "./tree.ts";

after(cleanup);

const write = (file: string, text: string): void => {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
};
const json = (file: string, value: unknown): void => {
  write(file, `${JSON.stringify(value, null, 2)}\n`);
};

/** A package `name`@`version` packed by npm: its tarball's bytes and integrity, and the directory it was packed from. */
function pack(name: string, version: string, files: Record<string, string> = { "index.js": "module.exports = 1;\n" }, extra: Record<string, unknown> = {}): { tgz: Buffer; integrity: string; src: string } {
  const src = tempDir();
  json(join(src, "package.json"), { name, version, ...extra });
  for (const [f, text] of Object.entries(files)) write(join(src, f), text);
  const out = tempDir();
  const [report] = JSON.parse(npm(["pack", "--json", "--pack-destination", out], src)) as { filename: string }[];
  const tgz = readFileSync(join(out, (report as { filename: string }).filename));
  return { tgz, integrity: integrityOf(tgz), src };
}

/** `tgz` put into a cache laid out as npm's, where the tree check reads the tarball pinned by `integrity`. */
function cached(cache: string, tgz: Buffer, integrity: string = integrityOf(tgz)): void {
  const hex = Buffer.from(integrity.slice("sha512-".length), "base64").toString("hex");
  const file = join(cache, "content-v2", "sha512", hex.slice(0, 2), hex.slice(2, 4), hex.slice(4));
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, tgz);
}

/** The package installed at `dir` as npm extracts it: the directory it was packed from, which npm packs whole. */
function extracted(dir: string, src: string): void {
  cpSync(src, dir, { recursive: true });
}

interface Dev {
  root: string;
  cache: string;
  lock: { packages: Record<string, Record<string, unknown>> } & Record<string, unknown>;
  save(): void;
}

/**
 * A development tree: a workspace `packages/core` depending on `a`, which depends on `b`; `a` and `b` installed at the
 * top as npm installs them, each the pinned tarball's files; `node_modules/@clearseal/core` a link to the workspace.
 */
function devTree(): Dev {
  const root = tempDir();
  const cache = tempDir();
  json(join(root, "packages", "core", "package.json"), { name: "@clearseal/core", version: "0.0.0", dependencies: { a: "1.0.0" } });
  const a = pack("a", "1.0.0", undefined, { dependencies: { b: "2.0.0" } });
  const b = pack("b", "2.0.0", { "index.js": "module.exports = 2;\n", "lib/x.js": "exports.x = 1;\n" });
  for (const [name, p] of [["a", a], ["b", b]] as const) {
    cached(cache, p.tgz);
    extracted(join(root, "node_modules", name), p.src);
  }
  mkdirSync(join(root, "node_modules", "@clearseal"), { recursive: true });
  symlinkSync(join(root, "packages", "core"), join(root, "node_modules", "@clearseal", "core"), "junction");
  const lock = {
    name: "clearseal-reference",
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": { name: "clearseal-reference", workspaces: ["packages/*"] },
      "node_modules/@clearseal/core": { resolved: "packages/core", link: true },
      "node_modules/a": { version: "1.0.0", resolved: "https://registry.example/a.tgz", integrity: a.integrity, dependencies: { b: "2.0.0" } },
      "node_modules/b": { version: "2.0.0", resolved: "https://registry.example/b.tgz", integrity: b.integrity },
      "packages/core": { name: "@clearseal/core", version: "0.0.0", dependencies: { a: "1.0.0" } },
    } as Record<string, Record<string, unknown>>,
  };
  const dev: Dev = { root, cache, lock, save: () => json(join(root, "package-lock.json"), dev.lock) };
  dev.save();
  return dev;
}

const refuses = (dev: Dev, detail: RegExp): void => {
  assert.throws(() => checkDevelopmentTree(dev.root, dev.cache), detail);
};

void describe("CSR-WO-3004 R6, RI-45: a development tree is its lockfile's", () => {
  void it("a tree installed as its lockfile pins passes; a package by a name nothing declares, at the top, is no pinned package's dependency", () => {
    const dev = devTree();
    checkDevelopmentTree(dev.root, dev.cache);
    json(join(dev.root, "node_modules", "@fixture", "edition", "package.json"), { name: "@fixture/edition", version: "1.0.0" });
    checkDevelopmentTree(dev.root, dev.cache);
  });

  void it("a pinned package's file of other bytes, a file the tarball does not hold, or one missing, is refused", () => {
    const changed = devTree();
    writeFileSync(join(changed.root, "node_modules", "b", "lib", "x.js"), "exports.x = 2;\n");
    refuses(changed, /node_modules\/b \(lib\/x\.js other bytes\)/);
    const added = devTree();
    write(join(added.root, "node_modules", "b", "extra.js"), "1;\n");
    refuses(added, /node_modules\/b \(extra\.js not the tarball's\)/);
    const removed = devTree();
    rmSync(join(removed.root, "node_modules", "b", "index.js"));
    refuses(removed, /node_modules\/b \(index\.js missing\)/);
  });

  void it("a pinned package of another version, or not installed, is refused; an optional one may be absent", () => {
    const version = devTree();
    json(join(version.root, "node_modules", "b", "package.json"), { name: "b", version: "2.0.1" });
    refuses(version, /node_modules\/b \(not version 2\.0\.0\)/);
    const missing = devTree();
    rmSync(join(missing.root, "node_modules", "b"), { recursive: true });
    refuses(missing, /node_modules\/b \(not installed\)/);
    (missing.lock.packages["node_modules/b"] as Record<string, unknown>)["optional"] = true;
    missing.save();
    checkDevelopmentTree(missing.root, missing.cache);
  });

  void it("a workspace link that does not lead to its workspace is refused", () => {
    const dev = devTree();
    rmSync(join(dev.root, "node_modules", "@clearseal", "core"));
    mkdirSync(join(dev.root, "node_modules", "@clearseal", "core"));
    refuses(dev, /node_modules\/@clearseal\/core \(not a link to packages\/core\)/);
  });

  void it("a package the lockfile does not pin, nested in a pinned package or a workspace, or at the top by a name a pinned package declares, is refused", () => {
    const nested = devTree();
    json(join(nested.root, "node_modules", "a", "node_modules", "b", "package.json"), { name: "b", version: "9.9.9" });
    refuses(nested, /node_modules\/a\/node_modules\/b \(installed and not pinned\)/);
    const workspace = devTree();
    json(join(workspace.root, "packages", "core", "node_modules", "a", "package.json"), { name: "a", version: "9.9.9" });
    refuses(workspace, /packages\/core\/node_modules\/a \(installed and not pinned\)/);
    const declared = devTree();
    (declared.lock.packages["node_modules/a"] as Record<string, unknown>)["dependencies"] = { b: "2.0.0", c: "1.0.0" };
    declared.save();
    json(join(declared.root, "node_modules", "c", "package.json"), { name: "c", version: "1.0.0" });
    refuses(declared, /node_modules\/c \(installed and not pinned\)/);
  });

  void it("a pinned tarball npm's cache does not hold, or holds with other bytes, refuses the tree and names the fix", () => {
    const empty = devTree();
    rmSync(empty.cache, { recursive: true });
    refuses(empty, /node_modules\/a: npm's cache \(.*\) does not hold the tarball the lockfile pins.*npm ci/);
    // The installed package changed, and a tarball of it put where the cache keeps the pinned one: the cache is trusted
    // for nothing, so it is refused, and not compared.
    const other = devTree();
    const swapped = pack("a", "1.0.0", { "index.js": "module.exports = 'swapped';\n" }, { dependencies: { b: "2.0.0" } });
    rmSync(join(other.root, "node_modules", "a"), { recursive: true });
    extracted(join(other.root, "node_modules", "a"), swapped.src);
    cached(other.cache, swapped.tgz, String((other.lock.packages["node_modules/a"] as Record<string, unknown>)["integrity"]));
    refuses(other, /node_modules\/a: npm's cache .* does not hold the tarball the lockfile pins/);
  });
});

/** An installed tree: the core depending on `a`, `a` on `b`, and the edition `ed` at the top, each a package.json. */
function installedTree(): string {
  const root = tempDir();
  json(join(root, "node_modules", "@clearseal", "core", "package.json"), { name: "@clearseal/core", version: "0.0.0", dependencies: { a: "1.0.0" } });
  json(join(root, "node_modules", "a", "package.json"), { name: "a", version: "1.0.0", dependencies: { b: "1.0.0" } });
  json(join(root, "node_modules", "b", "package.json"), { name: "b", version: "1.0.0" });
  json(join(root, "node_modules", "ed", "package.json"), { name: "ed", version: "1.0.0", peerDependencies: { "@clearseal/core": "0.0.0" } });
  return root;
}
const core = (root: string): string => join(root, "node_modules", "@clearseal", "core");

void describe("CSR-WO-3004 R6, RI-46: the edition's place", () => {
  void it("an edition at its own name's place, named so, whose name no package of the core's tree carries or declares, passes", () => {
    const root = installedTree();
    checkEditionPlace(root, core(root), "ed");
  });

  void it("an edition that resolves from the core to another place than its own name's is refused", () => {
    const root = installedTree();
    json(join(core(root), "node_modules", "ed", "package.json"), { name: "ed", version: "1.0.0" });
    assert.throws(() => checkEditionPlace(root, core(root), "ed"), /the edition ed resolves from the core to node_modules\/@clearseal\/core\/node_modules\/ed, not to its own name's place, node_modules\/ed/);
  });

  void it("an edition whose package.json names another package than its place installs is refused", () => {
    const root = installedTree();
    json(join(root, "node_modules", "ed", "package.json"), { name: "other", version: "1.0.0" });
    assert.throws(() => checkEditionPlace(root, core(root), "ed"), /node_modules\/ed\/package\.json names other: the edition is the package its place installs/);
  });

  void it("a package of the core's tree that declares the edition's name is refused", () => {
    const root = installedTree();
    json(join(root, "node_modules", "b", "package.json"), { name: "b", version: "1.0.0", optionalDependencies: { ed: "1.0.0" } });
    assert.throws(() => checkEditionPlace(root, core(root), "ed"), /node_modules\/b depends on ed, the edition's name/);
  });

  void it("a package of the core's tree that bears the edition's name is refused", () => {
    const root = installedTree();
    json(join(root, "node_modules", "b", "package.json"), { name: "ed", version: "1.0.0" });
    assert.throws(() => checkEditionPlace(root, core(root), "ed"), /node_modules\/b bears the edition's name, ed/);
  });

  void it("an edition that is the core, or a package of its tree, is refused", () => {
    const root = installedTree();
    assert.throws(() => checkEditionPlace(root, core(root), "@clearseal/core"), /the core is the edition's directory/);
    assert.throws(() => checkEditionPlace(root, core(root), "a"), /the core depends on a, the edition's name/);
  });

  // R12-3 (FEEDBACK F92): the walk above refuses what the tree holds; the one name rule (node/edition-name.ts), read last,
  // refuses the names it does not see. Each name here sits at its own place, named so, carried and declared by nothing
  // installed, so only the name rule refuses it.
  void it("red-proof R12-3: an edition at its own place whose name the one name rule refuses is refused, after the walk", () => {
    for (const [name, why] of [
      ["fs", /the edition fs: fs is a built-in module's name \(node\/RULES\.md NODE-12\)/],
      ["test", /the edition test: test is a built-in module's name/],
      ["ed~1", /the edition ed~1: ed~1 has a segment ending in a dot or holding ~/],
    ] as const) {
      const root = installedTree();
      json(join(root, "node_modules", name, "package.json"), { name, version: "1.0.0", peerDependencies: { "@clearseal/core": "0.0.0" } });
      assert.throws(() => checkEditionPlace(root, core(root), name), why, name);
    }
  });
});
