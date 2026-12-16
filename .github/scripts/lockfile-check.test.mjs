// CSR-WO-2021: each audited lockfile is the one npm would write. The cases run the check over a scratch copy of
// this repository's two trees (their package.json files and lockfiles), edited by hand the ways the WO names.
// The regeneration runs the real npm, offline. The registry is a stand-in built from the committed lockfiles,
// with every edge object's keys in reverse order (the registry's order is not the lockfile's), except in the
// two cases that show an unreachable registry and a registry error fail closed (on 127.0.0.1 only). Each case
// asserts the exact failure texts, so one rule cannot stand in for another's deletion.
//
// The deletion proof (northstar N5), as in audit-summary.test.mjs: each guard has a stub, an exact text
// replacement in lockfile-check.mjs, imported from a data: URL (nothing is written), and its cases must fail BY
// ASSERTION. A stub whose text does not occur exactly once, a case that stays green, and a case that fails by
// any other error each fail the run. The stub that drops `--offline` may reach the registry; nothing else here
// does.
//
// Run by CI's audit job, before the audit: `node scripts/test.mjs ".github/scripts/*.test.mjs"`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import * as real from "./lockfile-check.mjs";

/** @typedef {typeof import("./lockfile-check.mjs")} Check */
/** @typedef {Record<string, string>} Ranges */
/** A lockfile entry, as far as the cases read one; every field the cases edit is on the entries they edit. */
/** @typedef {{ version: string, resolved?: string, integrity?: string, link?: boolean, dependencies: Ranges, peerDependencies: Ranges, peerDependenciesMeta: Record<string, { optional: boolean }>, [field: string]: unknown }} Entry */
/** @typedef {{ lockfileVersion: number, packages: Record<string, Entry>, [field: string]: unknown }} Lock */
/** @typedef {{ scripts?: Ranges, devDependencies?: Ranges, [field: string]: unknown }} Manifest */

const SOURCE = fs.readFileSync(path.join(import.meta.dirname, "lockfile-check.mjs"), "utf8");
const REPO = path.resolve(import.meta.dirname, "..", "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "lockfile-check-test-"));
process.on("exit", () => fs.rmSync(TMP, { recursive: true, force: true }));

/** The two trees' package.json files and lockfiles, copied once; each case copies this again. */
const BASE = path.join(TMP, "base");
fs.cpSync(REPO, BASE, {
  recursive: true,
  filter: (src) => {
    const st = fs.lstatSync(src);
    if (st.isDirectory()) return !["node_modules", ".git"].includes(path.basename(src));
    return st.isFile() && ["package.json", "package-lock.json"].includes(path.basename(src));
  },
});
const LOCKS = { root: "package-lock.json", harness: "dev/as-harness/package-lock.json" };
const COMMITTED = { root: fs.readFileSync(path.join(REPO, LOCKS.root), "utf8"), harness: fs.readFileSync(path.join(REPO, LOCKS.harness), "utf8") };
/** @param {string} text @returns {Lock} */
const lock = (text) => {
  const parsed = /** @type {unknown} */ (JSON.parse(text));
  return /** @type {Lock} */ (parsed);
};
/** The root's package.json. @returns {Manifest} */
const rootManifest = () => {
  const parsed = /** @type {unknown} */ (JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8")));
  return /** @type {Manifest} */ (parsed);
};
/** The text npm writes for a lockfile's data. @param {unknown} data */
const npmText = (data) => `${JSON.stringify(data, null, 2)}\n`;

/** The stand-in registry: each committed entry's metadata, with every edge object's keys reversed. */
const EDGES = ["dependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta"];
/** @type {Map<string, { versions: Record<string, unknown> }>} */
const DOCS = new Map();
for (const text of Object.values(COMMITTED))
  for (const [k, e] of Object.entries(lock(text).packages)) {
    if (!k.startsWith("node_modules/") || e.link === true) continue;
    const name = k.slice(k.lastIndexOf("node_modules/") + "node_modules/".length);
    const doc = DOCS.get(name) ?? { versions: {} };
    doc.versions[e.version] = { name, version: e.version, dist: { tarball: e.resolved, integrity: e.integrity }, ...Object.fromEntries(EDGES.filter((f) => e[f] !== undefined).map((f) => [f, Object.fromEntries(Object.entries(/** @type {object} */ (e[f])).reverse())])) };
    DOCS.set(name, doc);
  }
/** @param {string} name */
const docFor = async (name) => {
  await Promise.resolve();
  const doc = DOCS.get(name);
  if (doc === undefined) throw new Error("HTTP 404");
  return doc;
};

/**
 * A scratch copy of the two trees, with `edit` applied: each lockfile's data, edited and written as npm would,
 * or its text replaced; and any other files written.
 * @param {{ root?: (l: Lock) => void, harness?: (l: Lock) => void, rootText?: string, files?: Record<string, string> }} [edit]
 */
function tree(edit = {}) {
  const dir = fs.mkdtempSync(path.join(TMP, "case-"));
  fs.cpSync(BASE, dir, { recursive: true });
  for (const k of /** @type {const} */ (["root", "harness"])) {
    const change = edit[k];
    if (change === undefined) continue;
    const l = lock(COMMITTED[k]);
    change(l);
    fs.writeFileSync(path.join(dir, LOCKS[k]), npmText(l));
  }
  if (edit.rootText !== undefined) fs.writeFileSync(path.join(dir, LOCKS.root), edit.rootText);
  for (const [f, text] of Object.entries(edit.files ?? {})) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  return dir;
}
/** The texts of the check's failures over `dir`. @param {Check} check @param {string} dir @param {{ npm?: string, env?: NodeJS.ProcessEnv }} [o] */
const texts = async (check, dir, o = {}) => (await check.check({ root: dir, docFor, npm: o.npm, env: o.env })).map((f) => f.text);

/** A lockfile entry. @param {Lock} l @param {string} k @returns {Entry} */
const entry = (l, k) => {
  const e = /** @type {Entry | undefined} */ (l.packages[k]);
  assert.ok(e, `the lockfile has ${k}`);
  return e;
};
/** `e` with `field` set to `value` where npm writes it: after `integrity`. @param {Entry} e @param {string} field @param {unknown} value @returns {Entry} */
const withFlag = (e, field, value) => /** @type {Entry} */ (Object.fromEntries(Object.entries(e).flatMap(([k, v]) => (k === "integrity" ? [[k, v], [field, value]] : [[k, v]]))));

const NOT_NPM = "package-lock.json is not the one npm would write";
const SDK = "node_modules/@modelcontextprotocol/sdk";
const HONO = "node_modules/@hono/node-server";
/** The committed version of accepts, which the registry cases edit. */
const ACCEPTS = entry(lock(COMMITTED.root), "node_modules/accepts").version;
/** A dependency the lockfile does not hold, added to the root's package.json. */
const UNLOCKED = (() => {
  const p = rootManifest();
  p.devDependencies = { ...p.devDependencies, "left-pad": "1.3.0" };
  return npmText(p);
})();
/** An npm that exits with `code` and writes nothing. @param {number} code */
const fakeNpm = (code) => {
  const f = path.join(TMP, `npm-exit-${String(code)}`);
  fs.writeFileSync(f, `#!/bin/sh\nexit ${String(code)}\n`, { mode: 0o755 });
  return f;
};
/**
 * The root lockfile with a workspace at `at`, declared by the root and entered as npm enters one: a link under
 * node_modules/ and the workspace's own entry, keyed by its path.
 * @param {string} at @param {string} name
 */
const withWorkspace = (at, name) => {
  const l = lock(COMMITTED.root);
  const root = /** @type {Entry & { workspaces: string[] }} */ (entry(l, ""));
  root.workspaces = [...root.workspaces, at];
  l.packages[`node_modules/${name}`] = /** @type {Entry} */ ({ resolved: at, link: true });
  l.packages[at] = /** @type {Entry} */ (/** @type {unknown} */ ({ name, version: "0.0.0" }));
  return npmText(l);
};
/**
 * A scratch tree whose root declares one more workspace, at `at` (from the tree), with its lockfile written by
 * npm as the check regenerates one: offline, from an empty cache, running no script.
 * @param {(dir: string) => string} at @param {string} name @returns {{ dir: string, at: string }}
 */
function declaring(at, name) {
  const dir = tree();
  const where = at(dir);
  const p = rootManifest();
  p.workspaces = [.../** @type {string[]} */ (p.workspaces), where];
  fs.writeFileSync(path.join(dir, "package.json"), npmText(p));
  fs.mkdirSync(path.join(dir, where), { recursive: true });
  fs.writeFileSync(path.join(dir, where, "package.json"), npmText({ name, version: "0.0.0", private: true }));
  const r = spawnSync("npm", ["install", "--package-lock-only", "--ignore-scripts", "--offline", `--cache=${fs.mkdtempSync(path.join(TMP, "cache-"))}`], { cwd: dir, encoding: "utf8", env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^npm_config_/i.test(k))) });
  assert.equal(r.status, 0, r.stderr);
  return { dir, at: where };
}
const W1 = "a workspace with a path segment that starts with a dot, which the audit's --workspace=** does not select (W1)";
const W2 = "a workspace outside the repository root, whose dependencies npm neither locks nor audits (W2)";

/** npm configuration that changes what npm writes (measured: it writes a version-2 lockfile). */
const HOSTILE = "lockfile-version=2\n";

/** A loopback registry that answers every request with HTTP 404 and a JSON body. */
const registry404 = { url: "" };
const server = http.createServer((_, res) => {
  res.writeHead(404, { "content-type": "application/json" }).end("{}");
});
before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  registry404.url = `http://127.0.0.1:${String(address.port)}/`;
});
after(() => {
  server.close();
});

/** @typedef {{ name: string, run: (check: Check, source: string) => Promise<void> }} Case */
/** @type {Case[]} */
const CASES = [
  // The committed lockfiles pass.
  { name: "the committed lockfiles pass", run: async (c) => assert.deepEqual(await texts(c, tree()), []) },

  // §2: a flag set by hand fails, naming the tree and the package.
  {
    name: "dev set by hand on a runtime package fails, naming it",
    run: async (c) => assert.deepEqual(await texts(c, tree({ root: (l) => (l.packages[SDK] = withFlag(entry(l, SDK), "dev", true)) })), [`root: ${NOT_NPM}: ${SDK}: dev is true in the lockfile, absent in npm's`]),
  },
  {
    name: "dev set by hand on a nested entry fails, naming it",
    run: async (c) => {
      const k = "node_modules/body-parser/node_modules/content-type";
      assert.deepEqual(await texts(c, tree({ root: (l) => (l.packages[k] = withFlag(entry(l, k), "dev", true)) })), [`root: ${NOT_NPM}: ${k}: dev is true in the lockfile, absent in npm's`]);
    },
  },
  {
    name: "dev set by hand in dev/as-harness fails, naming the tree",
    run: async (c) => {
      const k = "node_modules/oidc-provider";
      assert.deepEqual(await texts(c, tree({ harness: (l) => (l.packages[k] = withFlag(entry(l, k), "dev", true)) })), [`dev/as-harness: ${NOT_NPM}: ${k}: dev is true in the lockfile, absent in npm's`]);
    },
  },
  {
    name: "dev removed by hand from a dev package fails",
    run: async (c) => assert.deepEqual(await texts(c, tree({ root: (l) => delete entry(l, "node_modules/eslint").dev })), [`root: ${NOT_NPM}: node_modules/eslint: dev is absent in the lockfile, true in npm's`]),
  },
  {
    name: "optional set by hand on a runtime package fails, naming it",
    run: async (c) => assert.deepEqual(await texts(c, tree({ root: (l) => (l.packages["node_modules/accepts"] = withFlag(entry(l, "node_modules/accepts"), "optional", true)) })), [`root: ${NOT_NPM}: node_modules/accepts: optional is true in the lockfile, absent in npm's`]),
  },
  {
    name: "peer set by hand on a runtime package fails, naming it",
    run: async (c) => assert.deepEqual(await texts(c, tree({ root: (l) => (l.packages["node_modules/accepts"] = withFlag(entry(l, "node_modules/accepts"), "peer", true)) })), [`root: ${NOT_NPM}: node_modules/accepts: peer is true in the lockfile, absent in npm's`]),
  },
  {
    // npm keeps the version, and writes version 2's second copy of the tree.
    name: "a lockfileVersion changed by hand fails",
    run: async (c) => {
      const failures = await texts(c, tree({ root: (l) => (l.lockfileVersion = 2) }));
      assert.equal(failures.length, 1, failures.join("\n"));
      assert.match(failures[0] ?? "", new RegExp(`^root: ${NOT_NPM}: the lockfile's top level: dependencies is absent in the lockfile, \\{"@cacheable/memory".{57}\\.\\.\\. in npm's$`));
    },
  },
  {
    name: "fields in another order fail",
    run: async (c) =>
      assert.deepEqual(
        await texts(c, tree({ root: (l) => (l.packages["node_modules/accepts"] = /** @type {Entry} */ (Object.fromEntries(Object.entries(entry(l, "node_modules/accepts")).reverse()))) })),
        [`root: ${NOT_NPM}: node_modules/accepts: the order of its fields`],
      ),
  },
  {
    name: "a duplicate key, or whitespace, fails where the data is the same",
    run: async (c) => {
      const lines = COMMITTED.root.split("\n");
      const at = lines.indexOf('    "node_modules/accepts": {') + 1;
      const dup = [...lines.slice(0, at + 1), lines[at] ?? "", ...lines.slice(at + 1)].join("\n");
      assert.deepEqual(await texts(c, tree({ rootText: dup })), [`root: ${NOT_NPM}: line ${String(at + 2)}, in node_modules/accepts: the text is not npm's where the data is (whitespace, key order or a duplicate key)`]);
      assert.deepEqual(await texts(c, tree({ rootText: COMMITTED.root.replace("\n", " \n") })), [`root: ${NOT_NPM}: line 1: the text is not npm's where the data is (whitespace, key order or a duplicate key)`]);
    },
  },

  // §2: a resolved, integrity or version changed by hand fails, naming the package (the registry check).
  {
    name: "resolved changed by hand fails, naming the package",
    run: async (c) =>
      assert.deepEqual(await texts(c, tree({ root: (l) => (entry(l, "node_modules/accepts").resolved = entry(l, "node_modules/bytes").resolved) })), [`root: node_modules/accepts: resolved is not the registry's tarball for accepts@${ACCEPTS}`]),
  },
  {
    name: "integrity changed by hand fails, naming the package",
    run: async (c) =>
      assert.deepEqual(await texts(c, tree({ root: (l) => (entry(l, "node_modules/accepts").integrity = entry(l, "node_modules/bytes").integrity) })), [`root: node_modules/accepts: integrity is not the registry's for accepts@${ACCEPTS}`]),
  },
  {
    name: "a version changed by hand fails",
    run: async (c) => assert.deepEqual(await texts(c, tree({ root: (l) => (entry(l, "node_modules/accepts").version = "9.9.9") })), ["root: node_modules/accepts: accepts@9.9.9 is not on the registry"]),
  },
  {
    // Regeneration alone keeps this one (FEEDBACK §0): npm computes the flags from the edges the lockfile records.
    name: "a runtime edge moved to a dev package, with dev set to match, fails on the edges",
    run: async (c) => {
      const dir = tree({
        root: (l) => {
          const sdk = entry(l, SDK);
          const range = /** @type {string} */ (sdk.dependencies["@hono/node-server"]);
          delete sdk.dependencies["@hono/node-server"];
          const eslint = entry(l, "node_modules/eslint");
          eslint.dependencies = Object.fromEntries(Object.entries({ ...eslint.dependencies, "@hono/node-server": range }).sort(([a], [b]) => (a < b ? -1 : 1)));
          l.packages[HONO] = withFlag(entry(l, HONO), "dev", true);
        },
      });
      assert.deepEqual(await texts(c, dir), [`root: ${SDK}: dependencies is not @modelcontextprotocol/sdk@${entry(lock(COMMITTED.root), SDK).version}'s on the registry`, `root: node_modules/eslint: dependencies is not eslint@${entry(lock(COMMITTED.root), "node_modules/eslint").version}'s on the registry`]);
    },
  },
  {
    name: "optionalDependencies, peerDependencies or peerDependenciesMeta changed by hand fail",
    run: async (c) => {
      const v = entry(lock(COMMITTED.root), SDK).version;
      /** @param {(e: Entry) => void} change */
      const problems = async (change) => {
        const l = lock(COMMITTED.root);
        change(entry(l, SDK));
        return c.sources(npmText(l), docFor);
      };
      assert.deepEqual(await problems((e) => (e.optionalDependencies = { zod: "^4.0.0" })), [`${SDK}: optionalDependencies is not @modelcontextprotocol/sdk@${v}'s on the registry`]);
      assert.deepEqual(await problems((e) => delete e.peerDependencies.zod), [`${SDK}: peerDependencies is not @modelcontextprotocol/sdk@${v}'s on the registry`]);
      assert.deepEqual(await problems((e) => {
          const zod = e.peerDependenciesMeta.zod;
          assert.ok(zod);
          zod.optional = true;
        }), [`${SDK}: peerDependenciesMeta is not @modelcontextprotocol/sdk@${v}'s on the registry`]);
    },
  },
  {
    name: "an entry without resolved or integrity fails",
    run: async (c) => {
      const l = lock(COMMITTED.root);
      delete entry(l, "node_modules/accepts").integrity;
      assert.deepEqual(await c.sources(npmText(l), docFor), ["node_modules/accepts: no version, resolved or integrity, which npm writes for a registry entry"]);
    },
  },
  {
    name: "an aliased entry fails",
    run: async (c) => {
      const l = lock(COMMITTED.root);
      entry(l, "node_modules/accepts").name = "bytes";
      assert.deepEqual(await c.sources(npmText(l), docFor), ["node_modules/accepts: an aliased or bundled entry, which the check cannot judge"]);
    },
  },
  {
    name: "a bundled entry fails",
    run: async (c) => {
      const l = lock(COMMITTED.root);
      entry(l, "node_modules/accepts").inBundle = true;
      assert.deepEqual(await c.sources(npmText(l), docFor), ["node_modules/accepts: an aliased or bundled entry, which the check cannot judge"]);
    },
  },

  // Fail closed.
  {
    name: "an unreachable registry fails closed",
    run: async (c) => {
      const problems = await c.sources(COMMITTED.harness, c.registryDocs("http://127.0.0.1:9/"));
      assert.equal(problems.length, 1, problems.join("\n"));
      assert.match(problems[0] ?? "", /^the registry could not be read for \d+ package\(s\) \(first: [^,]+, fetch failed\); the check did not complete$/);
    },
  },
  {
    name: "a registry error fails closed",
    run: async (c) => {
      const problems = await c.sources(COMMITTED.harness, c.registryDocs(registry404.url));
      assert.equal(problems.length, 1, problems.join("\n"));
      assert.match(problems[0] ?? "", /^the registry could not be read for \d+ package\(s\) \(first: [^,]+, HTTP 404\); the check did not complete$/);
    },
  },
  {
    name: "a dependency the lockfile does not hold fails without resolving one",
    run: async (c) => assert.deepEqual(await texts(c, tree({ files: { "package.json": UNLOCKED } })), ["root: npm did not complete (exit 1, code ENOTCACHED); no lockfile is judged without it"]),
  },
  {
    name: "an npm that fails fails closed",
    run: async (c) => assert.deepEqual(await texts(c, tree(), { npm: fakeNpm(3) }), ["root: npm did not complete (exit 3, no output); no lockfile is judged without it", "dev/as-harness: npm did not complete (exit 3, no output); no lockfile is judged without it"]),
  },
  {
    name: "an npm that writes nothing fails closed",
    run: async (c) => assert.deepEqual(await texts(c, tree(), { npm: fakeNpm(0) }), ["root: npm exited 0 and wrote no lockfile; no lockfile is judged without it", "dev/as-harness: npm exited 0 and wrote no lockfile; no lockfile is judged without it"]),
  },
  {
    name: "a lockfile that is not JSON fails",
    run: async (c) => {
      const failures = await texts(c, tree({ rootText: "{" }));
      assert.equal(failures[0], "root: package-lock.json is not JSON");
    },
  },

  // npm runs with nothing the repository or the environment can configure, and runs no script.
  { name: "npm configuration in the environment changes nothing", run: async (c) => assert.deepEqual(await texts(c, tree(), { env: { ...process.env, NPM_CONFIG_LOCKFILE_VERSION: "2" } }), []) },
  { name: "an .npmrc in a tree changes nothing", run: async (c) => assert.deepEqual(await texts(c, tree({ files: { ".npmrc": HOSTILE, "dev/as-harness/.npmrc": HOSTILE } })), []) },
  {
    name: "the user's npm configuration changes nothing",
    run: async (c) => {
      const home = fs.mkdtempSync(path.join(TMP, "home-"));
      fs.writeFileSync(path.join(home, ".npmrc"), HOSTILE);
      assert.deepEqual(await texts(c, tree(), { env: { ...process.env, HOME: home } }), []);
    },
  },
  {
    name: "the global npm configuration changes nothing",
    run: async (c) => {
      const prefix = fs.mkdtempSync(path.join(TMP, "prefix-"));
      fs.mkdirSync(path.join(prefix, "etc"));
      fs.writeFileSync(path.join(prefix, "etc", "npmrc"), HOSTILE);
      assert.deepEqual(await texts(c, tree(), { env: { ...process.env, PREFIX: prefix } }), []);
    },
  },
  {
    name: "a package.json script does not run",
    run: async (c) => {
      const p = rootManifest();
      // Not an install script, which the lockfile would record (hasInstallScript), and run all the same (measured).
      p.scripts = { ...p.scripts, prepare: "node -e process.exit(7)" };
      assert.deepEqual(await texts(c, tree({ files: { "package.json": npmText(p) } })), []);
    },
  },
  {
    name: "main returns 1 on a failure, and writes the summary",
    run: async (c) => {
      const summary = path.join(TMP, `summary-${String(Math.random()).slice(2)}.md`);
      const log = console.log;
      console.log = () => undefined;
      try {
        assert.equal(await c.main({ root: tree(), registry: "http://127.0.0.1:9/", summaryFile: summary }), 1);
      } finally {
        console.log = log;
      }
      assert.match(fs.readFileSync(summary, "utf8"), /^## Lockfile check: \*\*FAILED\*\*\n[^]*the registry could not be read/);
    },
  },

  // The adversarial pass (FEEDBACK §5): what npm reads besides the lockfile, and entries outside the top node_modules.
  {
    name: "an npm-shrinkwrap.json in either tree fails",
    run: async (c) => {
      const why = "npm-shrinkwrap.json is present: npm would read it in place of package-lock.json, which is the file the check judges";
      assert.deepEqual(await texts(c, tree({ files: { "npm-shrinkwrap.json": COMMITTED.root, "dev/as-harness/npm-shrinkwrap.json": COMMITTED.harness } })), [`root: ${why}`, `dev/as-harness: ${why}`]);
    },
  },
  {
    name: "an entry under a workspace's node_modules is judged against the registry",
    run: async (c) => {
      const l = lock(COMMITTED.root);
      l.packages["packages/core/node_modules/z-schema"] = { ...entry(l, "node_modules/z-schema"), resolved: "https://registry.example.invalid/z-schema.tgz" };
      assert.deepEqual(await c.sources(npmText(l), docFor), ["packages/core/node_modules/z-schema: resolved is not the registry's tarball for z-schema@" + entry(l, "node_modules/z-schema").version]);
    },
  },
  {
    name: "a link to a directory the root does not declare a workspace fails, and so does its entry",
    run: async (c) => {
      const l = lock(COMMITTED.root);
      const target = { ...entry(l, "node_modules/jose") };
      delete target.resolved;
      delete target.integrity;
      l.packages["node_modules/jose"] = /** @type {Entry} */ ({ resolved: "vendor/jose", link: true });
      l.packages["vendor/jose"] = target;
      assert.deepEqual(await c.sources(npmText(l), docFor), ['node_modules/jose: a link to "vendor/jose", which is not a workspace the root declares', "vendor/jose: not a workspace the root declares, which the check cannot judge"]);
    },
  },
  {
    name: "a name that is not a package name fails, and is never fetched",
    run: async (c) => {
      const l = lock(COMMITTED.root);
      l.packages["node_modules/\\evil.example\\x"] = entry(l, "node_modules/accepts");
      /** @type {string[]} */
      const asked = [];
      /** @param {string} name */
      const recording = (name) => {
        asked.push(name);
        return docFor(name);
      };
      assert.deepEqual(await c.sources(npmText(l), recording), ['node_modules/\\evil.example\\x: "\\\\evil.example\\\\x" is not a package name']);
      assert.ok(!asked.some((n) => n.includes("evil")), asked.join(", "));
    },
  },
  {
    name: "a difference is placed at the entry it is in",
    run: async (c) => {
      await Promise.resolve();
      const end = COMMITTED.root.split("\n").length - 1;
      assert.equal(c.difference(COMMITTED.root.slice(0, -1), COMMITTED.root), `line ${String(end)}: the text is not npm's where the data is (whitespace, key order or a duplicate key)`);
      const header = '    "node_modules/accepts": {';
      const at = COMMITTED.root.split("\n").indexOf(header) + 1;
      assert.equal(c.difference(COMMITTED.root.replace(header, `${header} `), COMMITTED.root), `line ${String(at)}, in node_modules/accepts: the text is not npm's where the data is (whitespace, key order or a duplicate key)`);
      const l = lock(COMMITTED.root);
      const keys = Object.keys(l.packages);
      const i = keys.indexOf("node_modules/accepts");
      [keys[i], keys[i + 1]] = [keys[i + 1] ?? "", keys[i] ?? ""];
      l.packages = Object.fromEntries(keys.map((k) => [k, entry(lock(COMMITTED.root), k)]));
      assert.equal(c.difference(npmText(l), COMMITTED.root), `${keys[i] ?? ""}: the order of the entries, from here`);
    },
  },

  // Rule W (CSR-WO-2022): every workspace is one the audit's --workspace=** selects and npm audits.
  {
    name: "a workspace at a path with a segment that starts with a dot fails (W1)",
    run: async (c) => {
      assert.deepEqual(await c.sources(withWorkspace(".dot/ws1", "@probe/dot"), docFor), [`.dot/ws1: ${W1}`]);
      assert.deepEqual(await c.sources(withWorkspace("tools/.cache/ws", "@probe/deep"), docFor), [`tools/.cache/ws: ${W1}`]);
    },
  },
  {
    name: "a workspace outside the repository root fails (W2)",
    run: async (c) => {
      assert.deepEqual(await c.sources(withWorkspace("../outside-ws", "@probe/outside"), docFor), [`../outside-ws: ${W2}`]);
      assert.deepEqual(await c.sources(withWorkspace("..", "@probe/parent"), docFor), [`..: ${W2}`]);
    },
  },
  {
    name: "a dot-path workspace, with the lockfile npm writes, fails on W1 alone",
    run: async (c) => {
      const { dir, at } = declaring(() => ".dot/ws1", "@probe/dot");
      assert.deepEqual(await texts(c, dir), [`root: ${at}: ${W1}`]);
    },
  },
  {
    // Regeneration fails as well: the scratch copy holds the tree's package.json files, and this one is outside it.
    name: "a workspace outside the root, with the lockfile npm writes, fails on W2",
    run: async (c) => {
      const { dir, at } = declaring((d) => `../outside-${path.basename(d)}`, "@probe/outside");
      assert.deepEqual(await texts(c, dir), [`root: ${NOT_NPM}: ${at}: the lockfile has it, and npm does not write it`, `root: ${at}: ${W2}`]);
    },
  },
  {
    name: "the command line exits 1 on a failure",
    run: async (_, source) => {
      await Promise.resolve();
      const script = path.join(TMP, `cli-${String(Math.random()).slice(2)}.mjs`);
      fs.writeFileSync(script, source);
      const r = spawnSync(process.execPath, [script], { cwd: tree({ files: { "package-lock.json": "{", "dev/as-harness/package-lock.json": "{" } }), encoding: "utf8", env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "GITHUB_STEP_SUMMARY")) });
      assert.equal(r.status, 1, r.stdout + r.stderr);
      assert.match(r.stdout, /^## Lockfile check: \*\*FAILED\*\*$/m);
    },
  },
];

void describe("the lockfile check's rules", () => {
  void it("the stand-in lockfile text is npm's text", () => {
    for (const text of Object.values(COMMITTED)) assert.equal(npmText(lock(text)), text);
  });
  for (const c of CASES) void it(c.name, () => c.run(real, SOURCE));
});

/** The check with `old` (which must occur exactly once) replaced, imported from a data: URL, and its text. @param {string} old @param {string} replacement @returns {Promise<{ check: Check, text: string }>} */
async function stubbed(old, replacement) {
  const text = SOURCE.replace(old, () => replacement);
  assert.equal(SOURCE.split(old).length - 1, 1, `the stub's text must occur exactly once in lockfile-check.mjs (stale stub): ${old}`);
  const loaded = /** @type {unknown} */ (await import(`data:text/javascript;base64,${Buffer.from(text).toString("base64")}`));
  return { check: /** @type {Check} */ (loaded), text };
}

/** @typedef {{ guard: string, old: string, new: string, cases: string[] }} Stub */
const FLAG_CASES = [
  "dev set by hand on a runtime package fails, naming it",
  "dev set by hand on a nested entry fails, naming it",
  "dev set by hand in dev/as-harness fails, naming the tree",
  "dev removed by hand from a dev package fails",
  "optional set by hand on a runtime package fails, naming it",
  "peer set by hand on a runtime package fails, naming it",
  "a lockfileVersion changed by hand fails",
  "fields in another order fail",
  "a duplicate key, or whitespace, fails where the data is the same",
];
/** @type {Stub[]} */
const STUBS = [
  { guard: "a difference fails", old: "if (d !== undefined) fail(", new: "if (false) void (", cases: FLAG_CASES },
  { guard: "the bytes are compared", old: "if (committed === written) return undefined;", new: "return undefined;", cases: FLAG_CASES },
  { guard: "npm's failure fails", old: 'if ("error" in r) fail(r.error);', new: 'if ("error" in r) void r.error;', cases: ["a dependency the lockfile does not hold fails without resolving one", "an npm that fails fails closed", "an npm that writes nothing fails closed", "a lockfile that is not JSON fails"] },
  { guard: "npm's exit status", old: "if (r.status !== 0) {", new: "if (false) {", cases: ["a dependency the lockfile does not hold fails without resolving one", "an npm that fails fails closed"] },
  { guard: "a lockfile that is not JSON", old: "if (data === undefined) return { error: `${LOCKFILE} is not JSON` };", new: "", cases: ["a lockfile that is not JSON fails"] },
  { guard: "npm must write the lockfile", old: "if (written === sentinel) return", new: "if (false) return", cases: ["an npm that writes nothing fails closed"] },
  { guard: "the copy is written in a form npm never writes", old: "const sentinel = `${JSON.stringify(data, null, 4)}\\n`;", new: "const sentinel = committed;", cases: ["the committed lockfiles pass"] },
  { guard: "--package-lock-only", old: '"install", "--package-lock-only", ', new: '"install", ', cases: ["the committed lockfiles pass"] },
  { guard: "--ignore-scripts", old: '"--ignore-scripts", ', new: "", cases: ["a package.json script does not run"] },
  { guard: "--offline", old: '"--offline", ', new: "", cases: ["a dependency the lockfile does not hold fails without resolving one"] },
  { guard: "the user configuration is empty", old: "`--userconfig=${user}`, ", new: "", cases: ["the user's npm configuration changes nothing"] },
  { guard: "the global configuration is empty", old: ", `--globalconfig=${global}`", new: "", cases: ["the global npm configuration changes nothing"] },
  { guard: "the environment's npm configuration is removed", old: "env: scrubbed(env), encoding", new: "env, encoding", cases: ["npm configuration in the environment changes nothing"] },
  { guard: "only package.json files are copied", old: 'e.isFile() && e.name === "package.json" ?', new: 'e.isFile() && (e.name === "package.json" || e.name === ".npmrc") ?', cases: ["an .npmrc in a tree changes nothing"] },
  { guard: "the registry check runs", old: "for (const p of await sources(committed, docFor)) fail(p);", new: "void sources;", cases: ["resolved changed by hand fails, naming the package", "a runtime edge moved to a dev package, with dev set to match, fails on the edges"] },
  { guard: "resolved is the registry's", old: 'if (resolved !== get(get(manifest, "dist"), "tarball"))', new: "if (false)", cases: ["resolved changed by hand fails, naming the package"] },
  { guard: "integrity is the registry's", old: 'if (integrity !== get(get(manifest, "dist"), "integrity"))', new: "if (false)", cases: ["integrity changed by hand fails, naming the package"] },
  { guard: "the version is on the registry", old: "if (!isRecord(manifest)) {", new: "if (false) {", cases: ["a version changed by hand fails"] },
  { guard: "dependencies are the registry's", old: 'const EDGES = ["dependencies", ', new: "const EDGES = [", cases: ["a runtime edge moved to a dev package, with dev set to match, fails on the edges"] },
  { guard: "optionalDependencies are the registry's", old: '"optionalDependencies", "peerDependencies"', new: '"peerDependencies"', cases: ["optionalDependencies, peerDependencies or peerDependenciesMeta changed by hand fail"] },
  { guard: "peerDependencies are the registry's", old: '"peerDependencies", "peerDependenciesMeta"]', new: '"peerDependenciesMeta"]', cases: ["optionalDependencies, peerDependencies or peerDependenciesMeta changed by hand fail"] },
  { guard: "peerDependenciesMeta are the registry's", old: ', "peerDependenciesMeta"];', new: "];", cases: ["optionalDependencies, peerDependencies or peerDependenciesMeta changed by hand fail"] },
  { guard: "edges compare in any key order", old: "(isRecord(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x)", new: "x", cases: ["the committed lockfiles pass"] },
  { guard: "an entry needs version, resolved and integrity", old: 'typeof version !== "string" || typeof resolved !== "string" || typeof integrity !== "string"', new: "false", cases: ["an entry without resolved or integrity fails"] },
  { guard: "an alias is not judged", old: 'get(e, "name") !== undefined || ', new: "", cases: ["an aliased entry fails"] },
  { guard: "a bundled entry is not judged", old: ' || get(e, "inBundle") !== undefined', new: "", cases: ["a bundled entry fails"] },
  { guard: "an unread registry fails", old: "if (unread.size > 0) {", new: "if (false) {", cases: ["an unreachable registry fails closed", "a registry error fails closed"] },
  { guard: "a registry error is not an answer", old: "if (!r.ok) throw", new: "if (false) throw", cases: ["a registry error fails closed"] },
  { guard: "the exit code", old: "return failures.length === 0 ? 0 : 1;", new: "return 0;", cases: ["main returns 1 on a failure, and writes the summary", "the command line exits 1 on a failure"] },
  { guard: "the command line runs the check", old: "if (import.meta.main) {", new: "if (false) {", cases: ["the command line exits 1 on a failure"] },
  { guard: "an npm-shrinkwrap.json fails", old: 'if (existsSync(path.join(dir, "npm-shrinkwrap.json"))) fail(', new: 'if (existsSync(path.join(dir, "npm-shrinkwrap.json"))) void (', cases: ["an npm-shrinkwrap.json in either tree fails"] },
  { guard: "every entry under a node_modules is judged", old: 'if (!k.includes("node_modules/")) {', new: 'if (!k.startsWith("node_modules/")) {', cases: ["an entry under a workspace's node_modules is judged against the registry"] },
  { guard: "an entry outside node_modules must be a declared workspace", old: "if (!declared(k)) problems.push(", new: "if (false) problems.push(", cases: ["a link to a directory the root does not declare a workspace fails, and so does its entry"] },
  { guard: "a link must be to a declared workspace", old: 'if (!declared(get(e, "resolved"))) problems.push(', new: "if (false) problems.push(", cases: ["a link to a directory the root does not declare a workspace fails, and so does its entry"] },
  { guard: "declared means matched by the root's workspaces", old: "path.posix.matchesGlob(p, w)", new: "true", cases: ["a link to a directory the root does not declare a workspace fails, and so does its entry"] },
  { guard: "a name is a package name before it is fetched", old: "if (!/^(?:@[a-z0-9][\\w.~-]*\\/)?[a-z0-9][\\w.~-]*$/i.test(name)) {", new: "if (false) {", cases: ["a name that is not a package name fails, and is never fetched"] },
  { guard: "W1: a dot-path workspace fails", old: 'else if (k.split("/").some((s) => s.startsWith("."))) problems.push(', new: "else if (false) problems.push(", cases: ["a workspace at a path with a segment that starts with a dot fails (W1)", "a dot-path workspace, with the lockfile npm writes, fails on W1 alone"] },
  { guard: "W1: every segment is read", old: 'k.split("/").some((s) => s.startsWith("."))', new: 'k.startsWith(".")', cases: ["a workspace at a path with a segment that starts with a dot fails (W1)"] },
  { guard: "W2: a workspace outside the root fails", old: 'if (k === ".." || k.startsWith("../")) problems.push(', new: "if (false) problems.push(", cases: ["a workspace outside the repository root fails (W2)", "a workspace outside the root, with the lockfile npm writes, fails on W2"] },
  { guard: "W2: the root's parent itself is outside", old: 'k === ".." || ', new: "", cases: ["a workspace outside the repository root fails (W2)"] },
  { guard: "W2 is not also called W1", old: "else if (k.split", new: "if (k.split", cases: ["a workspace outside the repository root fails (W2)"] },
  { guard: "a lockfile short of npm's end is placed at its last line", old: "at < 0 ? lines.length - 1 : at", new: "at", cases: ["a difference is placed at the entry it is in"] },
  { guard: "an entry's line may end in whitespace", old: '{\\s*$/.exec(l)', new: '{$/.exec(l)', cases: ["a difference is placed at the entry it is in"] },
  { guard: "the order of the entries is named", old: "if (moved >= 0) return", new: "if (false) return", cases: ["a difference is placed at the entry it is in"] },
];

void describe("each guard, deleted, turns its tests red (N5)", () => {
  void it("every case but the passing ones is named by a stub", () => {
    const named = new Set(STUBS.flatMap((s) => s.cases));
    const passing = new Set(["the committed lockfiles pass"]);
    assert.deepEqual(CASES.map((c) => c.name).filter((n) => !named.has(n) && !passing.has(n)), []);
  });
  for (const s of STUBS) {
    void it(`deleted: ${s.guard}`, async () => {
      const { check, text } = await stubbed(s.old, s.new);
      for (const name of s.cases) {
        const c = CASES.find((x) => x.name === name);
        assert.ok(c, `no case named "${name}"`);
        /** @type {unknown} */
        let error;
        try {
          await c.run(check, text);
        } catch (e) {
          error = e;
        }
        assert.ok(error !== undefined, `"${name}" stayed green with ${s.guard} deleted`);
        assert.equal(/** @type {{ code?: unknown }} */ (error).code, "ERR_ASSERTION", `"${name}" failed by ${error instanceof Error ? (error.stack ?? error.message) : typeof error}, not by assertion`);
      }
    });
  }
});
