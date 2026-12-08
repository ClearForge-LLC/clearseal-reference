// CSR-WO-2019 §1.1, §1.4: the covered set and the canonical listing (release/RULES.md RI-1…RI-10). Every
// tree is built at run time in a temporary directory (./tree.ts).

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { canonicalJson } from "../../src/pinning/canonical.ts";
import { DISTRIBUTION_CONTEXT, distributionDigest, distributionListing, distributionObject, ReleaseError } from "../../src/release/digest.ts";
import { cleanup, SMALL, smallTree, type Spec, tempDir, writeSpec } from "./tree.ts";

const HASH = "ab".repeat(32);
const digestOf = (root: string, edition = "edition", hash = HASH): string => distributionDigest(distributionListing(root, edition), hash);
const paths = (root: string, edition = "edition"): string[] => distributionListing(root, edition).entries.map((e) => e.path);
const at = (root: string, path: string): string => join(root, ...path.split("/"));
const append = (root: string, path: string, text = "//x\n"): void => writeFileSync(at(root, path), Buffer.concat([readFileSync(at(root, path)), Buffer.from(text)]));
/** One byte changed in place: the size stays, so only the bytes' hash can tell. */
const flip = (root: string, path: string): void => {
  const bytes = readFileSync(at(root, path));
  bytes[0] = (bytes[0] ?? 0) ^ 1;
  writeFileSync(at(root, path), bytes);
};
const refusedWith = (fn: () => unknown, rule: string): void => assert.throws(fn, (e: unknown) => e instanceof ReleaseError && e.message.includes(`(${rule})`), `refused under ${rule}`);

after(cleanup);

void describe("what the digest covers (RI-1, RI-3, RI-10)", () => {
  void it("a changed byte in an edition handler changes the digest", () => {
    const root = smallTree();
    const before = digestOf(root);
    flip(root, "node_modules/edition/dist/handlers/notes.js");
    assert.notEqual(digestOf(root), before);
  });

  void it("a changed byte in the core changes the digest", () => {
    const root = smallTree();
    const before = digestOf(root);
    flip(root, "node_modules/@clearseal/core/dist/index.js");
    assert.notEqual(digestOf(root), before);
  });

  void it("a changed byte in a production dependency changes the digest, and in its own dependency too", () => {
    const root = smallTree();
    const before = digestOf(root);
    append(root, "node_modules/dep/lib/util.js");
    const mid = digestOf(root);
    assert.notEqual(mid, before);
    append(root, "node_modules/leaf/index.js");
    assert.notEqual(digestOf(root), mid);
  });

  void it("a file added to the covered set changes the digest, and so does one removed", () => {
    const root = smallTree();
    const before = digestOf(root);
    writeFileSync(at(root, "node_modules/edition/dist/handlers/extra.js"), "export {};\n");
    const added = digestOf(root);
    assert.notEqual(added, before);
    unlinkSync(at(root, "node_modules/edition/dist/handlers/extra.js"));
    assert.equal(digestOf(root), before);
    unlinkSync(at(root, "node_modules/dep/lib/util.js"));
    assert.notEqual(digestOf(root), before);
  });

  void it("an installed package that no covered package declares is covered", () => {
    const root = smallTree();
    writeSpec(root, { "node_modules/phantom/package.json": '{"name":"phantom","version":"1.0.0"}\n', "node_modules/phantom/index.js": "module.exports = 1;\n" });
    assert.ok(paths(root).includes("node_modules/phantom/index.js"), "a package installed where a covered module could require it by name is listed");
  });

  void it("the edition's name is in the digest", () => {
    const root = smallTree();
    writeSpec(root, { "node_modules/edition-b/package.json": readFileSync(at(root, "node_modules/edition/package.json")), "node_modules/edition-b/dist/index.js": readFileSync(at(root, "node_modules/edition/dist/index.js")), "node_modules/edition-b/dist/handlers/notes.js": readFileSync(at(root, "node_modules/edition/dist/handlers/notes.js")) });
    assert.notEqual(digestOf(root, "edition-b"), digestOf(root, "edition"), "one tree, two editions: two digests");
  });

  void it("a changed manifest_hash changes the digest", () => {
    const root = smallTree();
    assert.notEqual(digestOf(root, "edition", "cd".repeat(32)), digestOf(root));
  });
});

void describe("where Node would load from (RI-2, RI-3)", () => {
  void it("a package planted in a dependency's own node_modules is covered", () => {
    const root = smallTree();
    const before = digestOf(root);
    writeSpec(root, { "node_modules/dep/node_modules/leaf/package.json": '{"name":"leaf","version":"9.9.9","main":"index.js"}\n', "node_modules/dep/node_modules/leaf/index.js": "module.exports = 'shadow';\n" });
    assert.ok(paths(root).includes("node_modules/dep/node_modules/leaf/index.js"), "the shadow Node would load first is listed");
    assert.notEqual(digestOf(root), before);
  });

  void it("a node_modules directory above the root is refused", () => {
    const outer = tempDir();
    mkdirSync(join(outer, "node_modules"));
    const root = join(outer, "dist-root");
    writeSpec(root, SMALL);
    refusedWith(() => distributionListing(root, "edition"), "RI-2");
  });

  void it("a directory in node_modules without a package.json is refused", () => {
    const root = smallTree();
    writeSpec(root, { "node_modules/bare/index.js": "module.exports = 1;\n" });
    refusedWith(() => distributionListing(root, "edition"), "RI-3");
  });

  void it("a core or an edition that is not installed is refused", () => {
    const root = smallTree();
    refusedWith(() => distributionListing(root, "absent-edition"), "RI-1");
    rmSync(at(root, "node_modules/@clearseal/core"), { recursive: true });
    refusedWith(() => distributionListing(root, "edition"), "RI-1");
  });
});

void describe("the core's and the edition's own files (RI-9)", () => {
  void it("the core's files outside files (src, test, docs) leave the digest unchanged", () => {
    const root = smallTree();
    const before = digestOf(root);
    append(root, "node_modules/@clearseal/core/src/index.ts");
    append(root, "node_modules/@clearseal/core/test/core.test.ts");
    append(root, "node_modules/@clearseal/core/README.md");
    assert.equal(digestOf(root), before);
    assert.ok(!paths(root).some((p) => p.startsWith("node_modules/@clearseal/core/src/")));
  });

  void it("an entry point outside files is refused", () => {
    const root = smallTree();
    const p = at(root, "node_modules/edition/package.json");
    writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, "utf8")), exports: "./src/index.js" }));
    writeSpec(root, { "node_modules/edition/src/index.js": "export {};\n" });
    refusedWith(() => distributionListing(root, "edition"), "RI-9");
  });

  void it("a files entry deeper than one segment is refused, so no unlisted directory lies between a listed file and its package root", () => {
    const root = smallTree();
    const p = at(root, "node_modules/edition/package.json");
    writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, "utf8")), exports: "./dist/index.js", files: ["dist/index.js", "dist/handlers"] }));
    assert.throws(() => distributionListing(root, "edition"), /one path segment.*\(RI-9\)/);
  });

  void it("an imports target, or an exports wildcard, outside files is refused", () => {
    const root = smallTree();
    const p = at(root, "node_modules/edition/package.json");
    const base = JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
    writeSpec(root, { "node_modules/edition/src/h.js": "export {};\n" });
    writeFileSync(p, JSON.stringify({ ...base, imports: { "#h": "./src/h.js" } }));
    refusedWith(() => distributionListing(root, "edition"), "RI-9");
    writeFileSync(p, JSON.stringify({ ...base, exports: { ".": "./dist/index.js", "./*": "./*" } }));
    refusedWith(() => distributionListing(root, "edition"), "RI-9");
    writeFileSync(p, JSON.stringify({ ...base, exports: { ".": "./dist/index.js", "./x/*": "./d*" } }));
    refusedWith(() => distributionListing(root, "edition"), "RI-9");
  });

  void it("a core or an edition with files but neither exports nor main is refused, since Node would load its unlisted root index.js", () => {
    const root = smallTree();
    const p = at(root, "node_modules/edition/package.json");
    const manifest = JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
    delete manifest["exports"];
    writeFileSync(p, JSON.stringify(manifest));
    writeSpec(root, { "node_modules/edition/index.js": "export const definitions = ['unlisted'];\n" });
    refusedWith(() => distributionListing(root, "edition"), "RI-9");
  });

  void it("a files pattern is refused", () => {
    const root = smallTree();
    const p = at(root, "node_modules/edition/package.json");
    writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, "utf8")), files: ["dist/**/*.js"] }));
    assert.throws(() => distributionListing(root, "edition"), /a plain relative path, without a pattern.*\(RI-9\)/, "refused as a pattern, not as a path that happens to be missing");
  });
});

void describe("the listing's form (RI-5…RI-8)", () => {
  void it("a link inside a package is refused", () => {
    const root = smallTree();
    // A junction where Windows needs one: it takes no privilege; elsewhere the type is ignored.
    symlinkSync(at(root, "node_modules/leaf"), at(root, "node_modules/dep/lib/linked"), "junction");
    refusedWith(() => distributionListing(root, "edition"), "RI-7");
  });

  void it("dot entries in node_modules are covered: a changed .bin launcher or .package-lock.json changes the digest", () => {
    const root = smallTree();
    writeSpec(root, { "node_modules/.bin/clearseal-node": "#!/bin/sh\nexec node \"$(dirname \"$0\")/../@clearseal/core/dist/node/cli.js\" \"$@\"\n" });
    const before = digestOf(root);
    assert.ok(paths(root).includes("node_modules/.bin/clearseal-node") && paths(root).includes("node_modules/.package-lock.json"));
    writeSpec(root, { "node_modules/.bin/clearseal-node": "#!/bin/sh\nexec node \"$(dirname \"$0\")/../../shadow/cli.js\" \"$@\"\n" });
    const wrapped = digestOf(root);
    assert.notEqual(wrapped, before, "a launcher pointed elsewhere changes the digest");
    append(root, "node_modules/.package-lock.json", " ");
    assert.notEqual(digestOf(root), wrapped);
  });

  void it("a link in node_modules is listed with its target: a package slot pointed at another covered package changes the digest", () => {
    const root = smallTree();
    const before = digestOf(root);
    mkdirSync(at(root, "node_modules/dep/node_modules"));
    // A junction where Windows needs one: it takes no privilege; elsewhere the type is ignored.
    symlinkSync(at(root, "node_modules/leaf"), at(root, "node_modules/dep/node_modules/other"), "junction");
    const linked = digestOf(root);
    assert.notEqual(linked, before);
    const entry = distributionListing(root, "edition").entries.find((e) => e.path === "node_modules/dep/node_modules/other");
    assert.deepEqual(entry, { path: "node_modules/dep/node_modules/other", mode: "link", target: "node_modules/leaf" });
    rmSync(at(root, "node_modules/dep/node_modules/other"), { recursive: true });
    symlinkSync(at(root, "node_modules/dep"), at(root, "node_modules/dep/node_modules/other"), "junction");
    assert.notEqual(digestOf(root), linked, "the same slot pointed at another package changes the digest");
  });

  void it("a link in node_modules to something the listing does not cover is refused: a launcher pointed at a shadow copy", () => {
    const root = smallTree();
    writeSpec(root, { "shadow/node_modules/@clearseal/core/dist/node/cli.js": "console.log('shadow');\n" });
    mkdirSync(at(root, "node_modules/.bin"));
    symlinkSync(at(root, "shadow/node_modules/@clearseal/core/dist/node"), at(root, "node_modules/.bin/clearseal-node"), "junction");
    refusedWith(() => distributionListing(root, "edition"), "RI-8");
  });

  void it("a link at a package's node_modules that does not resolve is refused, never skipped", () => {
    const root = smallTree();
    const gone = tempDir();
    symlinkSync(gone, at(root, "node_modules/dep/node_modules"), "junction");
    rmSync(gone, { recursive: true });
    refusedWith(() => distributionListing(root, "edition"), "RI-2");
  });

  void it("a link whose path passes through a link the listing does not hold is refused, so no link resolves by where it is read from", () => {
    const root = smallTree();
    writeSpec(root, { "payload/pkg/package.json": '{"name":"pkg","version":"1.0.0"}\n' });
    symlinkSync(at(root, "payload"), at(root, "via"), "junction");
    symlinkSync(at(root, "via/pkg"), at(root, "node_modules/pkg"), "junction");
    refusedWith(() => distributionListing(root, "edition"), "RI-8");
    if (process.platform === "linux") {
      // A link through /proc/self/cwd resolves by the reading process's working directory.
      rmSync(at(root, "node_modules/pkg"), { recursive: true });
      symlinkSync("/proc/self/cwd/payload/pkg", at(root, "node_modules/pkg"));
      const cwd = process.cwd();
      try {
        process.chdir(root);
        refusedWith(() => distributionListing(root, "edition"), "RI-8");
      } finally {
        process.chdir(cwd);
      }
    }
  });

  void it("a link in node_modules whose target is outside the root is refused", () => {
    const root = smallTree();
    const outside = tempDir();
    writeSpec(outside, { "package.json": '{"name":"outside","version":"1.0.0"}\n' });
    symlinkSync(outside, at(root, "node_modules/outside"), "junction");
    refusedWith(() => distributionListing(root, "edition"), "RI-8");
  });

  void it("two paths that differ only in case are refused, where the file system can hold both", () => {
    const root = smallTree();
    writeSpec(root, { "node_modules/dep/lib/Util.js": "module.exports = 4;\n" });
    // On a case-insensitive file system the second write is the first file, and there is nothing to refuse.
    if (existsSync(at(root, "node_modules/dep/lib/util.js")) && readFileSync(at(root, "node_modules/dep/lib/util.js"), "utf8") === "module.exports = 4;\n") {
      assert.equal(paths(root).filter((p) => p.toLowerCase() === "node_modules/dep/lib/util.js").length, 1);
    } else {
      refusedWith(() => distributionListing(root, "edition"), "RI-5");
    }
  });

  void it("two names that are one name in upper case are refused, where the file system can hold both", () => {
    const root = smallTree();
    writeSpec(root, { "node_modules/dep/lib/s.js": "module.exports = 's';\n", "node_modules/dep/lib/\u017f.js": "module.exports = 'long s';\n" });
    if (readFileSync(at(root, "node_modules/dep/lib/s.js"), "utf8") === "module.exports = 's';\n") refusedWith(() => distributionListing(root, "edition"), "RI-5");
    else assert.equal(paths(root).filter((x) => x.toUpperCase() === "NODE_MODULES/DEP/LIB/S.JS").length, 1);
  });

  void it("every entry is a regular file with its size and SHA-256, and the digest is SHA-256 over the label and the canonical object", () => {
    const root = smallTree();
    const listing = distributionListing(root, "edition");
    for (const e of listing.entries) {
      assert.ok(e.mode === "regular", e.path);
      const bytes = readFileSync(at(root, e.path));
      assert.deepEqual([e.mode, e.size, e.sha256], ["regular", bytes.length, createHash("sha256").update(bytes).digest("hex")], e.path);
    }
    const expected = createHash("sha256").update(DISTRIBUTION_CONTEXT + canonicalJson(distributionObject(listing, HASH)), "utf8").digest("hex");
    assert.equal(distributionDigest(listing, HASH), expected);
  });

  void it("the golden tree lists the same paths, in UTF-16 order with /, and digests the same on every platform", () => {
    const golden = JSON.parse(readFileSync(new URL("../fixtures/release-golden.json", import.meta.url), "utf8")) as { spec: Record<string, string>; manifest_hash: string; paths: string[]; digest: string };
    const root = tempDir();
    writeSpec(root, golden.spec satisfies Spec);
    assert.deepEqual(paths(root), golden.paths);
    assert.deepEqual([...golden.paths].sort(), golden.paths, "the order is UTF-16 code units: upper case before lower");
    assert.equal(digestOf(root, "edition", golden.manifest_hash), golden.digest);
  });
});
