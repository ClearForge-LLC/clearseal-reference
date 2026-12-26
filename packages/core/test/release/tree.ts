// Test-only distribution trees (CSR-WO-2019 part A). Every tree is built at run time in a fresh temporary
// directory, of real files and directories (no links into the repository), so a listing of it never leaves
// it. Keys are generated at run time too: no key is ever committed.

import assert from "node:assert/strict";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

import type { KeyEntry } from "../../src/audit/signer.ts";
import { type Bundle, BUNDLE_MANIFEST, bundleText, nameAt } from "../../src/release/bundle.ts";
import { distributionListing, NPM_ALWAYS_PACKED } from "../../src/release/digest.ts";
import { releaseKid } from "../../src/release/keys.ts";
import { removeAtExit } from "../fixtures/tmp.ts";

/** The repository root. */
export const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

const made: string[] = [];

/** A fresh empty directory, removed by `cleanup`, or at the end of the process when the file never calls it. */
export function tempDir(prefix = "clearseal-release-"): string {
  const dir = removeAtExit(mkdtempSync(join(tmpdir(), prefix)));
  made.push(dir);
  return dir;
}

export function cleanup(): void {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
}

/** Files of a synthetic tree, by root-relative path with `/`; content as text (UTF-8) or bytes. */
export type Spec = Readonly<Record<string, string | Uint8Array>>;

/** Writes a spec under `root`. */
export function writeSpec(root: string, spec: Spec): void {
  for (const [path, content] of Object.entries(spec)) {
    const p = join(root, ...path.split("/"));
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
  }
}

const pkg = (name: string, extra: Record<string, unknown> = {}): string => `${JSON.stringify({ name, version: "1.0.0", ...extra }, null, 2)}\n`;

/**
 * A small distribution: a core with `files` and a README (which npm packs whatever `files` says), an edition with a
 * handler, and one production dependency with a dependency of its own.
 */
export const SMALL: Spec = {
  "package.json": pkg("app", { private: true }),
  "node_modules/@clearseal/core/package.json": pkg("@clearseal/core", { type: "module", exports: { ".": "./dist/index.js" }, bin: { "clearseal-node": "./dist/node/cli.js" }, files: ["dist", "schemas"], dependencies: { dep: "1.0.0" } }),
  "node_modules/@clearseal/core/dist/index.js": "export const core = 1;\n",
  "node_modules/@clearseal/core/dist/node/cli.js": "#!/usr/bin/env node\nimport '../index.js';\n",
  "node_modules/@clearseal/core/schemas/manifest.schema.json": "{}\n",
  "node_modules/@clearseal/core/README.md": "# core\n",
  "node_modules/edition/package.json": pkg("edition", { type: "module", exports: "./dist/index.js", files: ["dist"], peerDependencies: { "@clearseal/core": "1.0.0" } }),
  "node_modules/edition/dist/index.js": "export const definitions = [];\nexport const configSchema = {};\n",
  "node_modules/edition/dist/handlers/notes.js": "export function read() { return 'note'; }\n",
  "node_modules/dep/package.json": pkg("dep", { main: "index.js", dependencies: { leaf: "1.0.0" } }),
  "node_modules/dep/index.js": "module.exports = require('leaf');\n",
  "node_modules/dep/lib/util.js": "module.exports = 2;\n",
  "node_modules/leaf/package.json": pkg("leaf", { main: "index.js" }),
  "node_modules/leaf/index.js": "module.exports = 3;\n",
};

/** A fresh copy of a spec, as a distribution root. */
export function smallTree(spec: Spec = SMALL): string {
  const root = tempDir();
  writeSpec(root, spec);
  return root;
}

/**
 * The teaching edition as a production install lays it out: the core and the edition as npm installs
 * them (`package.json`, their `files` and the top-level files npm always packs), and the core's dependency
 * closure from the repository's own install, hoisted, as real copies. Both packages must be built first.
 */
export function teachingTree(): string {
  const root = tempDir("clearseal-release-teaching-");
  const nm = join(root, "node_modules");
  for (const [name, dir] of [["@clearseal/core", "packages/core"], ["@clearseal/teaching", "packages/teaching"]] as const) {
    const from = join(REPO, dir);
    const manifest = JSON.parse(readFileSync(join(from, "package.json"), "utf8")) as { files: string[] };
    assert.ok(existsSync(join(from, "dist")), `${dir}/dist is missing: build before this test (npm run check builds first)`);
    const to = join(nm, ...name.split("/"));
    mkdirSync(to, { recursive: true });
    cpSync(join(from, "package.json"), join(to, "package.json"));
    for (const f of manifest.files) cpSync(join(from, f), join(to, f), { recursive: true, dereference: true });
    for (const f of readdirSync(from)) if (NPM_ALWAYS_PACKED.test(f) && lstatSync(join(from, f)).isFile()) cpSync(join(from, f), join(to, f));
  }
  // The core's production closure, by its declared dependencies, from the repository's node_modules.
  const queue = Object.keys((JSON.parse(readFileSync(join(REPO, "packages", "core", "package.json"), "utf8")) as { dependencies?: Record<string, string> }).dependencies ?? {});
  const seen = new Set<string>();
  while (queue.length > 0) {
    const name = queue.shift() as string;
    if (seen.has(name)) continue;
    seen.add(name);
    const from = join(REPO, "node_modules", name);
    if (!existsSync(from)) continue; // an optional dependency the repository did not install
    cpSync(from, join(nm, name), { recursive: true, dereference: true });
    const m = JSON.parse(readFileSync(join(from, "package.json"), "utf8")) as { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> };
    queue.push(...Object.keys({ ...m.dependencies, ...m.optionalDependencies }));
  }
  return root;
}

/**
 * Makes a link at `path` to `target` (a text, as `ln -s` takes it), of the kind named. Returns false only where
 * the platform refuses to make that kind without a privilege (EPERM: a symbolic link on a Windows runner without
 * it); a junction never needs one.
 */
export function link(target: string, path: string, kind: "file" | "dir" | "junction"): boolean {
  try {
    symlinkSync(target, path, kind);
    return true;
  } catch (err) {
    if ((err as { code?: unknown }).code === "EPERM" && process.platform === "win32") return false;
    throw err;
  }
}

/**
 * A large production-shaped tree with no link (CSR-WO-2019 ruling, item 6): every registry package of the
 * repository's own install copied as real files, development dependencies included, and the core and the teaching
 * edition as npm installs them. The workspace links, `.bin` directories and npm's hidden lockfiles are left out.
 */
export function largeTree(): string {
  const root = teachingTree();
  const nm = join(root, "node_modules");
  const skip = (src: string): boolean => {
    const name = src.split(/[\\/]/).at(-1) ?? "";
    return name.startsWith(".") || lstatSync(src).isSymbolicLink();
  };
  for (const name of readdirSync(join(REPO, "node_modules"))) {
    const from = join(REPO, "node_modules", name);
    if (skip(from) || name === "@clearseal" || existsSync(join(nm, name))) continue;
    cpSync(from, join(nm, name), { recursive: true, filter: (src) => !skip(src) });
  }
  return root;
}

export interface ReleaseKeys {
  readonly pem: string;
  readonly keys: KeyEntry[];
  readonly kid: string;
}

/** An Ed25519 release key, its key set entry valid from a day ago for a year, and an unrelated second key. */
export function releaseKeys(): ReleaseKeys & { readonly otherPem: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const other = generateKeyPairSync("ed25519").privateKey;
  const now = Date.now();
  // RI-24: a release kid is derived from its key.
  const kid = releaseKid(String(publicKey.export({ format: "jwk" }).x));
  return {
    pem: privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    otherPem: other.export({ format: "pem", type: "pkcs8" }).toString(),
    kid,
    keys: [{ kid, key: String(publicKey.export({ format: "jwk" }).x), notBefore: new Date(now - 86_400_000).toISOString(), notAfter: new Date(now + 365 * 86_400_000).toISOString() }],
  };
}

/**
 * A bundle's manifest that agrees with the tree at `root` as it stands (release/RULES.md RI-43), written to a new file
 * outside the root; returns its path. A synthetic tree has no tarballs, so its packages carry placeholder pins: the start
 * check compares packages and files, and these tests reach the layer they test behind it.
 */
export function bundleOfTree(root: string, edition: string): string {
  const listing = distributionListing(root, edition);
  const bundle: Bundle = {
    version: 1,
    edition,
    package: "0".repeat(64),
    lockfile: "0".repeat(64),
    packages: listing.packages.map((path) => ({ path, name: nameAt(path), version: "0.0.0", integrity: `sha512-${"A".repeat(86)}==`, tarball: `tarballs/${nameAt(path).replace(/^@/, "").replace("/", "-")}.tgz` })),
    files: listing.entries.map((e) => ({ path: e.path, mode: e.mode, size: e.size, sha256: e.sha256 })),
  };
  const file = join(tempDir("clearseal-bundle-"), BUNDLE_MANIFEST);
  writeFileSync(file, bundleText(bundle));
  return file;
}
