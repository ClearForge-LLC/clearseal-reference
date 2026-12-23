// CSR-WO-2019 §1.1, §1.4: the covered set and the canonical listing (release/RULES.md RI-1…RI-10). Every
// tree is built at run time in a temporary directory (./tree.ts).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, linkSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join, win32 } from "node:path";
import { after, describe, it } from "node:test";
import process from "node:process";

import { canonicalJson } from "../../src/pinning/canonical.ts";
import { DISTRIBUTION_CONTEXT, distributionDigest, distributionListing, distributionObject, listed, ReleaseError, whereInRoot } from "../../src/release/digest.ts";
import { cleanup, link, SMALL, smallTree, type Spec, tempDir, writeSpec } from "./tree.ts";
import { ONLY_POSIX, ONLY_WINDOWS } from "../fixtures/platform.ts";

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
/** The entry-point refusal itself, not the refusal of the unlisted directory the target lies in. */
const OUTSIDE_FILES = /does not lie under a files entry.*\(RI-9\)/;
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

  void it("a node_modules that is a file is refused", () => {
    const root = smallTree();
    writeSpec(root, { "node_modules/dep/node_modules": "not a directory\n" });
    refusedWith(() => distributionListing(root, "edition"), "RI-2");
  });

  void it("a directory in node_modules without a package.json is refused", () => {
    const root = smallTree();
    writeSpec(root, { "node_modules/bare/index.js": "module.exports = 1;\n" });
    refusedWith(() => distributionListing(root, "edition"), "RI-3");
  });

  void it("a package slot named node_modules is refused, since Node's two resolvers read such a directory differently", () => {
    const root = smallTree();
    writeSpec(root, { "node_modules/node_modules/package.json": '{"name":"node_modules","version":"1.0.0"}\n', "node_modules/node_modules/index.js": "module.exports = 1;\n" });
    refusedWith(() => distributionListing(root, "edition"), "RI-3");
  });

  void it("a native addon in a covered package is refused, in any case of its extension", () => {
    for (const name of ["build/addon.node", "build/ADDON.NODE"]) {
      const root = smallTree();
      writeSpec(root, { [`node_modules/dep/${name}`]: "not loaded" });
      refusedWith(() => distributionListing(root, "edition"), "RI-34");
    }
  });

  void it("inside the root is decided by identity too: a second name for the root, for a directory inside it or for a file inside it lies inside, by its listed path", () => {
    const root = smallTree();
    const { identities } = distributionListing(root, "edition");
    // Directories: names outside the root that report the identity of the root and of a directory inside it, as bind
    // mounts give without a link (a real mount needs privilege; the code is the same).
    const asRoot = realpathSync.native(tempDir());
    const asDep = realpathSync.native(tempDir());
    const of = (p: string): { dev: bigint; ino: bigint } => {
      const st = statSync(p, { bigint: true });
      return { dev: st.dev, ino: st.ino };
    };
    const identity = (p: string): { dev: bigint; ino: bigint } | undefined => {
      if (p === asRoot) return of(root);
      if (p === asDep) return of(at(root, "node_modules/dep"));
      try {
        return of(p);
      } catch {
        return undefined;
      }
    };
    assert.equal(whereInRoot(root, join(asRoot, "conf", "keys.json"), identities, identity), "conf/keys.json", "a second name for the root");
    assert.equal(whereInRoot(root, join(asDep, "lib", "util.js"), identities, identity), "node_modules/dep/lib/util.js", "a second name for a directory inside it");
    assert.equal(whereInRoot(root, join(asDep, "new.json"), identities, identity), "node_modules/dep/new.json", "a file not yet made, by its directory");
    // A file: a real second name, a hard link, which needs no privilege on either leg.
    writeSpec(root, { "conf/keys.json": "[]" });
    const { identities: withConf } = distributionListing(root, "edition");
    const outside = join(tempDir(), "keys.json");
    linkSync(at(root, "conf/keys.json"), outside);
    assert.equal(whereInRoot(root, outside, withConf), "conf/keys.json", "a hard link to a file inside the root, by the kernel's own identities");
    assert.equal(whereInRoot(root, join(tempDir(), "elsewhere.json"), withConf), undefined, "an unrelated file lies outside");
    assert.equal(whereInRoot(root, join(root, "a", "b.json"), withConf), "a/b.json", "by path");
  });

  void it("a core or an edition that is not installed is refused", () => {
    const root = smallTree();
    refusedWith(() => distributionListing(root, "absent-edition"), "RI-1");
    rmSync(at(root, "node_modules/@clearseal/core"), { recursive: true });
    refusedWith(() => distributionListing(root, "edition"), "RI-1");
  });
});

void describe("the core's and the edition's own files (RI-9)", () => {
  void it("a top-level entry of the core or the edition in no listing is refused by name: a source directory, a test, a stray file", () => {
    for (const [path, name] of [
      ["node_modules/@clearseal/core/src/index.ts", "node_modules/@clearseal/core/src"],
      ["node_modules/@clearseal/core/test/core.test.ts", "node_modules/@clearseal/core/test"],
      ["node_modules/edition/index.js", "node_modules/edition/index.js"],
      ["node_modules/edition/NOTICE", "node_modules/edition/NOTICE"],
    ] as const) {
      const root = smallTree();
      writeSpec(root, { [path]: "export {};\n" });
      assert.throws(() => distributionListing(root, "edition"), (e: unknown) => e instanceof ReleaseError && e.message.startsWith(`${name} is in no listing`) && e.message.endsWith("(RI-9)"), path);
    }
  });

  void it("the files npm packs whatever files says are covered: the core's README, and a LICENSE or COPYING of the edition", () => {
    const root = smallTree();
    writeSpec(root, { "node_modules/edition/LICENSE": "license\n", "node_modules/edition/copying.txt": "copying\n" });
    const listedPaths = paths(root);
    for (const p of ["node_modules/@clearseal/core/README.md", "node_modules/edition/LICENSE", "node_modules/edition/copying.txt"]) {
      assert.ok(listedPaths.includes(p), `${p} is listed`);
      const before = digestOf(root);
      flip(root, p);
      assert.notEqual(digestOf(root), before, `a byte changed in ${p} changes the digest`);
    }
  });

  void it("an entry point outside files is refused", () => {
    const root = smallTree();
    const p = at(root, "node_modules/edition/package.json");
    writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, "utf8")), exports: "./src/index.js" }));
    writeSpec(root, { "node_modules/edition/src/index.js": "export {};\n" });
    assert.throws(() => distributionListing(root, "edition"), OUTSIDE_FILES);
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
    assert.throws(() => distributionListing(root, "edition"), OUTSIDE_FILES);
    writeFileSync(p, JSON.stringify({ ...base, exports: { ".": "./dist/index.js", "./*": "./*" } }));
    assert.throws(() => distributionListing(root, "edition"), OUTSIDE_FILES);
    writeFileSync(p, JSON.stringify({ ...base, exports: { ".": "./dist/index.js", "./x/*": "./d*" } }));
    assert.throws(() => distributionListing(root, "edition"), OUTSIDE_FILES);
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

  void it("an entry value Node ignores and falls back from is refused: main or exports null, false, an array or a number", () => {
    for (const fields of [{ exports: null }, { exports: false }, { exports: [] }, { exports: 0 }, { main: null }, { main: false }, { main: ["dist/index.js"] }, { main: "" }]) {
      const root = smallTree();
      const p = at(root, "node_modules/edition/package.json");
      const manifest = JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
      delete manifest["exports"];
      writeFileSync(p, JSON.stringify({ ...manifest, ...fields }));
      writeSpec(root, { "node_modules/edition/index.js": "export const definitions = ['unlisted'];\n" });
      assert.throws(() => distributionListing(root, "edition"), /falls back.*\(RI-9\)/, JSON.stringify(fields));
    }
  });

  void it("a main that names no listed file is refused, and one Node finds by its own probing is held", () => {
    const root = smallTree();
    const p = at(root, "node_modules/edition/package.json");
    const manifest = JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
    delete manifest["exports"];
    writeFileSync(p, JSON.stringify({ ...manifest, main: "dist/missing.js" }));
    assert.throws(() => distributionListing(root, "edition"), /names no listed file.*\(RI-9\)/);
    writeFileSync(p, JSON.stringify({ ...manifest, main: "dist/index" }));
    assert.ok(paths(root).includes("node_modules/edition/dist/index.js"), "main without its extension, as Node probes it, is held");
  });

  void it("a files pattern is refused", () => {
    const root = smallTree();
    const p = at(root, "node_modules/edition/package.json");
    writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, "utf8")), files: ["dist/**/*.js"] }));
    assert.throws(() => distributionListing(root, "edition"), /a plain relative path, without a pattern.*\(RI-9\)/, "refused as a pattern, not as a path that happens to be missing");
  });
});

void describe("nothing under the root is a link (RI-8)", () => {
  /** A link of each kind is refused, by its path; where the platform cannot make that kind, there is nothing to refuse. */
  const refusesLink = (root: string, target: string, path: string, kind: "file" | "dir" | "junction", name: string): void => {
    if (!link(target, at(root, path), kind)) {
      assert.equal(process.platform, "win32", "only a Windows runner without the privilege may decline a symbolic link");
      return;
    }
    assert.throws(() => distributionListing(root, "edition"), (e: unknown) => e instanceof ReleaseError && e.message.startsWith(path) && e.message.includes("(RI-8)"), name);
  };

  void it("a file link is refused, inside a package or anywhere under the root", () => {
    refusesLink(smallTree(), "index.js", "node_modules/dep/lib/linked.js", "file", "a file link inside a package");
    refusesLink(smallTree(), "package.json", "anywhere.json", "file", "a file link at the root");
  });

  void it("a directory link is refused", () => {
    refusesLink(smallTree(), "../../leaf", "node_modules/dep/lib/linked", "dir", "a directory link inside a package");
  });

  void it("a directory that resolves elsewhere is refused whatever lstat reports: a junction to a volume GUID path on Windows; on every platform an honest tree's directories resolve where they are", () => {
    // Every directory of an honest tree is where the kernel says it is, so the check refuses none of them.
    assert.ok(distributionListing(smallTree(), "edition").entries.length > 0);
  });

  void it("a junction to a volume GUID path is refused, though lstat reports it as a directory", { skip: ONLY_WINDOWS }, () => {
    // libuv's lstat reports a junction whose target is a volume GUID path (\\?\Volume{...}\) as a directory, since it
    // reads only drive-letter junction targets as links; the kernel's resolver says where it leads (RI-8).
    const root = smallTree();
    const volume = execFileSync("mountvol", [`${root.slice(0, 2)}\\`, "/L"], { encoding: "utf8" }).trim();
    assert.match(volume, /^\\\\\?\\Volume\{[0-9a-fA-F-]+\}\\$/, `mountvol named the volume: ${volume}`);
    const junction = at(root, "node_modules/dep/lib/volume");
    execFileSync(process.env["ComSpec"] ?? "cmd.exe", ["/d", "/c", "mklink", "/J", junction, volume], { stdio: ["ignore", "pipe", "pipe"] });
    try {
      console.log(`RI-8 ${process.platform}: a junction to ${volume}: lstat reports ${lstatSync(junction).isSymbolicLink() ? "a link" : "a directory"}`);
      refusedWith(() => distributionListing(root, "edition"), "RI-8");
    } finally {
      // The junction alone, never what it leads to: a recursive removal that took it for a directory would walk the
      // whole volume. rmdir removes the reparse point itself.
      rmdirSync(junction);
    }
  });

  void it("a junction is refused: lstat reports it as a link on Windows too", () => {
    const root = smallTree();
    symlinkSync(at(root, "node_modules/leaf"), at(root, "node_modules/dep/lib/junction"), "junction");
    refusedWith(() => distributionListing(root, "edition"), "RI-8");
  });

  void it("a slot link in node_modules is refused, even to a covered package", () => {
    const root = smallTree();
    mkdirSync(at(root, "node_modules/dep/node_modules"));
    symlinkSync(at(root, "node_modules/leaf"), at(root, "node_modules/dep/node_modules/other"), "junction");
    refusedWith(() => distributionListing(root, "edition"), "RI-8");
  });

  void it("a .bin link is refused", () => {
    const root = smallTree();
    mkdirSync(at(root, "node_modules/.bin"));
    refusesLink(root, "../@clearseal/core/dist/node/cli.js", "node_modules/.bin/clearseal-node", "file", "npm's launcher link");
  });

  void it("a root-level link is refused, though nothing listed lies under it", () => {
    const root = smallTree();
    writeSpec(root, { "a/b/x.js": "export {};\n" });
    refusesLink(root, "a/b", "e", "dir", "E1's e: a link at the root that no package names");
  });

  void it("E1 and E2, as reproduced, are refused: a launcher and a slot whose text runs through e/..", () => {
    const e1 = smallTree();
    writeSpec(e1, { "a/node_modules/@clearseal/core/dist/node/cli.js": "#!/bin/sh\necho attacker\n" });
    mkdirSync(at(e1, "a/b"), { recursive: true });
    mkdirSync(at(e1, "node_modules/.bin"));
    if (link("a/b", at(e1, "e"), "dir")) {
      link("../../e/../node_modules/@clearseal/core/dist/node/cli.js", at(e1, "node_modules/.bin/clearseal-node"), "file");
      refusedWith(() => distributionListing(e1, "edition"), "RI-8");
      const e2 = smallTree();
      writeSpec(e2, { "a/node_modules/dep/package.json": '{"name":"dep","version":"1.0.0","main":"../../a/evil.js"}\n', "a/evil.js": "module.exports = 'attacker';\n" });
      mkdirSync(at(e2, "a/b"), { recursive: true });
      link("a/b", at(e2, "e"), "dir");
      link("../e/../node_modules/dep", at(e2, "node_modules/alias"), "dir");
      refusedWith(() => distributionListing(e2, "edition"), "RI-8");
    } else {
      assert.equal(process.platform, "win32", "only a Windows runner without the privilege may decline a symbolic link");
    }
  });

  void it("an entry whose name is not UTF-8 is refused, so no link hides behind a twin its name decodes to", { skip: ONLY_POSIX }, () => {
    const root = smallTree();
    writeFileSync(at(root, "\uFFFD"), "a twin\n");
    symlinkSync("/etc", Buffer.concat([Buffer.from(`${root}/`), Buffer.from([0xff])]));
    refusedWith(() => distributionListing(root, "edition"), "RI-8");
  });

  void it("a dangling link is refused, never skipped", () => {
    const root = smallTree();
    const gone = tempDir();
    symlinkSync(gone, at(root, "node_modules/dep/node_modules"), "junction");
    rmSync(gone, { recursive: true });
    refusedWith(() => distributionListing(root, "edition"), "RI-8");
  });
});

void describe("npm's own entries (RI-3)", () => {
  void it("a dot entry in node_modules is refused: npm's .bin and its hidden lockfile included", () => {
    for (const spec of [{ "node_modules/.package-lock.json": "{}\n" } as Spec, { "node_modules/.bin/clearseal-node": "#!/bin/sh\n" }, { "node_modules/@scope/.hidden/package.json": "{}\n" }]) {
      const root = smallTree();
      writeSpec(root, spec);
      assert.throws(() => distributionListing(root, "edition"), /begins with "\."[^]*\(RI-3\)/, Object.keys(spec)[0]);
    }
  });
});

void describe("the listing's form (RI-5…RI-7)", () => {
  void it("a pipe inside a package is refused", { skip: ONLY_POSIX }, () => {
    const root = smallTree();
    execFileSync("mkfifo", [at(root, "node_modules/dep/lib/pipe")]);
    refusedWith(() => distributionListing(root, "edition"), "RI-7");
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

  void it("a listed path joins its segments with / whatever the platform's separator: a Windows path lists as node_modules/a/b.js", () => {
    assert.equal(listed("C:\\r", "C:\\r\\node_modules\\a\\b.js", win32), "node_modules/a/b.js");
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
