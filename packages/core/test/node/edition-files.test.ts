// CSR-WO-3004 R3 (node/RULES.md NODE-9; FEEDBACK F15, F21): what of an edition the node loads is exactly the list the
// supply boundary's walk reads, held by the core's load hook, on every install shape. Three parts:
// - through clearseal-node's entry, on each install shape the node meets (a dependency tree's own copy, a folder installed by a
//   link, a linked install of two hops, the core's source tree; the signed release tree is in release-start.test.ts),
//   an edition whose entry, or a file its entry imports, is one the walk did not read: refused at start, before any of it
//   runs, and the same edition without it starts;
// - the hook fed a list that is not the edition's (none, another edition's, other digests): it refuses the edition's own
//   files, so it does not pass for want of a list;
// - files changed or added after the walk: refused at load.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import process from "node:process";

import { type EditionFile, type EditionFiles, heldToChecked } from "../../src/node/edition-files.ts";
import { LOCKDOWN_FLAGS } from "../../src/node/lockdown.ts";
import { checkSource } from "../boundary/supply-boundary.ts";
import { buildManifest, type PinnableTool, serializeManifest } from "../../src/pinning/manifest.ts";
import { AUDIENCE, ISSUER, TestIssuer } from "../auth/issuer.ts";
import { tag } from "../fixtures/tools.ts";
import { cleanEnv, ENTRY_SOURCE, MARKS, ranIn, REPO } from "./process.ts";
import { lockedChild } from "./locked-import.ts";

const ENTRY_DIST = join(REPO, "packages", "core", "dist", "node", "cli.js");
const DIR = mkdtempSync(join(tmpdir(), "clearseal-edition-files-"));
const SCOPES: string[] = [];
const tools: PinnableTool[] = [{ name: "echo", description: "echo", inputSchema: { type: "object" }, capability: tag("echo"), handler: () => Promise.resolve({ content: [] }) }];
const configSchema = { type: "object", "x-clearseal-env-prefix": "EF_", properties: { EF_RESOURCE_URL: { type: "string", "x-clearseal-setting": "resource-url" }, EF_PORT: { type: "string", "x-clearseal-setting": "port", default: "0" } }, required: ["EF_RESOURCE_URL"], additionalProperties: false };
const EDITION = `export const definitions = [{ name: "echo", description: "echo", inputSchema: { type: "object" }, capability: ${JSON.stringify(tag("echo"))}, handler: () => Promise.resolve({ content: [] }) }];
export const configSchema = ${JSON.stringify(configSchema)};
`;

let issuer: TestIssuer;
let base: Record<string, string>;

before(async () => {
  const manifest = join(DIR, "manifest.json");
  writeFileSync(manifest, serializeManifest(buildManifest(tools)));
  issuer = await TestIssuer.start();
  const ca = join(DIR, "ca.pem");
  writeFileSync(ca, issuer.ca);
  base = { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree", CLEARSEAL_MANIFEST: manifest, AUDIT_STORE: "seam-only", EF_RESOURCE_URL: AUDIENCE, EF_PORT: "0", AUTH_ISSUER: ISSUER, AUTH_JWKS_URL: issuer.jwksUrl, AUTH_AUDIENCE: AUDIENCE, AUTH_JWKS_CA_FILE: ca };
});
after(async () => {
  await issuer.close();
  for (const scope of SCOPES) rmSync(join(REPO, "node_modules", scope), { recursive: true, force: true });
  rmSync(DIR, { recursive: true, force: true });
});

/** A directory link (a junction on Windows, which needs no privilege). */
const link = (target: string, path: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  symlinkSync(target, path, process.platform === "win32" ? "junction" : "dir");
};

/** Writes an edition's files into `dir`, with a package.json holding `fields` (by default, `exports` to index.js). */
function writeEdition(dir: string, name: string, files: Record<string, string>, fields: Record<string, unknown> = { exports: { ".": { default: "./index.js" } } }): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version: "0.0.0", private: true, type: "module", clearseal: { builtins: [] }, ...fields }));
}

type Shape = "dependency" | "folder" | "linked" | "source tree";

/**
 * Installs `files` as the package `<scope>/<variant>` where the core resolves it, in `shape`: the dependency tree's own
 * copy; a folder outside it, reached by one link; a linked install, reached by two (the package manager's global
 * directory, then the working copy); or, for the source tree, a folder by one link, with the core started from source.
 */
function install(shape: Shape, variant: string, files: Record<string, string>, fields?: Record<string, unknown>): string {
  const scope = `@clearseal-r3-${shape.replace(" ", "-")}`;
  if (!SCOPES.includes(scope)) SCOPES.push(scope);
  const name = `${scope}/${variant}`;
  const where = join(REPO, "node_modules", scope, variant);
  rmSync(where, { recursive: true, force: true });
  if (shape === "dependency") {
    writeEdition(where, name, files, fields);
    return name;
  }
  const work = join(DIR, shape.replace(" ", "-"), "work", variant);
  writeEdition(work, name, files, fields);
  if (shape === "linked") {
    const global = join(DIR, shape, "global", "lib", "node_modules", scope, variant);
    link(work, global);
    link(global, where);
  } else link(work, where);
  return name;
}

interface Outcome {
  listening: boolean;
  code: number | null;
  output: string;
}

/** Starts the entry for `edition` until it listens (then stops it) or exits. */
function run(entry: string, edition: string, flags: readonly string[] = [], env: Record<string, string> = {}): Promise<Outcome> {
  const child = spawn(process.execPath, [...LOCKDOWN_FLAGS, ...flags, entry], { env: cleanEnv({ ...base, ...env, CLEARSEAL_EDITION: edition }), cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stderr.on("data", (c: Buffer) => (output += c.toString()));
  return new Promise((resolve) => {
    let listening = false;
    child.stdout.on("data", (c: Buffer) => {
      output += c.toString();
      if (!listening && /listening on http:\/\/127\.0\.0\.1:\d+\//.test(output)) {
        listening = true;
        child.kill("SIGTERM");
      }
    });
    child.on("close", (code) => resolve({ listening, code, output }));
  });
}

const NODE_9 = /after the lockdown an edition loads only the files the supply boundary's walk read at start, with the bytes it hashed \(node\/RULES\.md NODE-9\)/;

/** Runs the node's own sequence for `name` in a locked child, from the repository, with no static rule before it: the
 *  edition's list as the core resolves it, the lockdown, then the one import (R12-3: the entry runs the rules first). */
const sequenceAlone = (name: string): Promise<string> =>
  lockedChild(name, "try {\n  const files = editionFilesFor(NAME);\n  await lockDown();\n  const mod = await importEdition(files);\n  console.log(`RESULT loaded ${Object.keys(mod).sort().join(\",\")}`);\n} catch (err) {\n  console.log(`RESULT ${said(err)}`);\n}", DIR, REPO);

void describe("CSR-WO-3004 R3 (NODE-9): through the entry, on every install shape, the node loads only what the walk read", () => {
  for (const shape of ["dependency", "folder", "linked", "source tree"] as const) {
    const entry = shape === "source tree" ? ENTRY_SOURCE : ENTRY_DIST;
    // R12-3: the entry runs the static rules first, so an edition they refuse stops there, naming their first finding;
    // the hold is then proven by the node's own sequence with no rule before it, on the same install.
    void it(`${shape}: the edition starts; an entry, an import or a file outside the edition that the walk did not read is refused at start, before it runs, and by the hold alone`, async () => {
      const clean = await run(entry, install(shape, "clean", { "index.js": EDITION }));
      assert.ok(clean.listening, `the clean edition starts:\n${clean.output}`);
      const cases: [string, Record<string, string>, Record<string, unknown> | undefined, RegExp][] = [
        // F21's class: the package's entry, under a condition Node loads, is a file the walk never reads.
        ["unread-entry", { "index.js": EDITION, "index.d.ts": `${MARKS(join(DIR, `${shape}-unread-entry`))}${EDITION}` }, { exports: { ".": { types: "./index.d.ts", import: "./index.d.ts", default: "./index.js" } } }, /index\.d\.ts is not on .*'s list/],
        // An entry a package field leads out of the package (`main`, which Node follows out; `exports` it refuses), to a
        // file no walk of the edition reads.
        ["outside-entry", { "index.js": EDITION }, { main: "../outside-entry.js" }, /entry .*outside-entry\.js is not on its list/],
        // F15's class and every other: an import of a file the walk skips (the edition's own tests).
        ["unread-import", { "index.js": `import "./test/helper.js";\n${EDITION}`, "test/helper.js": MARKS(join(DIR, `${shape}-unread-import`)) }, undefined, /test.helper\.js is not on .*'s list/],
        // A file outside the edition's root, which no walk of the edition reads.
        ["outside", { "index.js": `import "../outside.js";\n${EDITION}` }, undefined, /imports .*outside\.js, which is no file of its own/],
        // Code from no file at all: a data: URL, which the kinds rule admits as an ES module.
        ["data-url", { "index.js": `import ${JSON.stringify(`data:text/javascript,${encodeURIComponent(MARKS(join(DIR, `${shape}-data-url`)))}`)};\n${EDITION}` }, undefined, /imports data:text\/javascript,.*, which is no file of its own/],
        // A listed file named with a search, which Node would evaluate again as another module.
        ["search", { "index.js": `import "./helper.js?again";\n${EDITION}`, "helper.js": "export const helper = 1;\n" }, undefined, /helper\.js is named with a search or a hash/],
        // A listed file of the edition in TypeScript: a second reader the boundary does not model. Under the dependency
        // tree Node refuses it itself; elsewhere NODE-9 does.
        ["typescript", { "index.js": `import "./helper.ts";\n${EDITION}`, "helper.ts": `${MARKS(join(DIR, `${shape}-typescript`))}export const helper: number = 1;\n` }, undefined, shape === "dependency" ? /./ : /helper\.ts loads as module-typescript, and an edition's files load as JavaScript modules only/],
      ];
      for (const [variant, files, fields, why] of cases) {
        const name = install(shape, variant, files, fields);
        // The file outside the root: beside the package as Node finds it for `main` (by the path through any link), and
        // beside its real directory for a relative import (resolved from the module's real path).
        const scopeDir = join(REPO, "node_modules", `@clearseal-r3-${shape.replace(" ", "-")}`);
        if (variant === "outside-entry") writeFileSync(join(scopeDir, "outside-entry.js"), `${MARKS(join(DIR, `${shape}-${variant}`))}${EDITION}`);
        if (variant === "outside") writeFileSync(join(shape === "dependency" ? scopeDir : join(DIR, shape.replace(" ", "-"), "work"), "outside.js"), MARKS(join(DIR, `${shape}-${variant}`)));
        const o = await run(entry, name);
        assert.ok(!o.listening, `${variant}: the node started:\n${o.output}`);
        assert.equal(o.code, 1, `${variant}: exit ${String(o.code)}:\n${o.output}`);
        assert.ok(!ranIn(o.output, join(DIR, `${shape}-${variant}`)), `${variant}: the file never ran:\n${o.output}`);
        const first = checkSource(realpathSync(join(scopeDir, variant)))[0];
        if (first !== undefined) assert.ok(o.output.includes(`breaks the static rules: ${first.file}: ${first.rule}: ${first.detail}`), `${variant}: refused by the rules' first finding:\n${o.output}`);
        // The hold: at start where the rules found nothing, and in the node's sequence alone either way.
        const holds: [string, string][] = first === undefined ? [["start", o.output], ["alone", await sequenceAlone(name)]] : [["alone", await sequenceAlone(name)]];
        for (const [where, out] of holds) {
          if (!(variant === "typescript" && shape === "dependency")) assert.match(out, NODE_9, `${variant} (${where}): refused by NODE-9:\n${out}`);
          assert.match(out, why, `${variant} (${where}): naming the file:\n${out}`);
          assert.doesNotMatch(out, /RESULT loaded/, `${variant} (${where}): it loaded`);
          assert.ok(!ranIn(out, join(DIR, `${shape}-${variant}`)), `${variant} (${where}): the file never ran:\n${out}`);
        }
      }
    });
  }
});

/** Runs `body` in a locked child of its own, its script in DIR and its working directory the repository's. */
const inChild = (name: string, body: string): Promise<string> => lockedChild(name, body, DIR, REPO);

void describe("CSR-WO-3004 R10 (NODE-12, F79): the loader's child loads only the files the static rules read", () => {
  void it("red-proof: a walk is held to the digests the static rules recorded: another digest, a missing path, an extra one, or none at all is refused; the same set passes", () => {
    const root = join(DIR, "held");
    writeEdition(root, "@clearseal-r10/held", { "index.js": EDITION, "lib/a.js": "export const a = 1;\n" });
    const file = (path: string, sha256: string): EditionFile => ({ path: join(root, ...path.split("/")), sha256 });
    const files: EditionFiles = { name: "@clearseal-r10/held", from: root, root, files: [file("index.js", "a".repeat(64)), file("lib/a.js", "b".repeat(64))], manifest: file("package.json", "c".repeat(64)), builtins: [] };
    const same = { "index.js": "a".repeat(64), "lib/a.js": "b".repeat(64), "package.json": "c".repeat(64) };
    assert.doesNotThrow(() => heldToChecked(files, same));
    const refused: [string, Record<string, unknown> | undefined][] = [
      ["no digests", undefined],
      ["an empty set", {}],
      ["another digest", { ...same, "lib/a.js": "d".repeat(64) }],
      ["a missing path", { "index.js": same["index.js"], "package.json": same["package.json"] }],
      ["an extra path", { ...same, "lib/b.js": "e".repeat(64) }],
      ["a path under another name", { "index.js": same["index.js"], "lib/A.js": same["lib/a.js"], "package.json": same["package.json"] }],
    ];
    for (const [label, checked] of refused) assert.throws(() => heldToChecked(files, checked), /its files are not the ones the static rules read/, label);
  });
});

void describe("CSR-WO-3004 R3 (NODE-9): the hook judges by the list it is given, never for want of one", () => {
  void it("an empty list, another edition's list, and the right paths with other digests: each refuses the files of the edition itself; its own list loads it", async () => {
    const name = install("dependency", "judged", { "index.js": EDITION });
    const other = install("dependency", "other", { "index.js": EDITION });
    // Each list in a process of its own: a module Node failed to load, or loaded, stays so for the process.
    const lists: Record<string, string> = { empty: "{ ...own, files: [] }", other: "{ ...own, files: other.files }", digests: '{ ...own, files: own.files.map((f) => ({ ...f, sha256: "0".repeat(64) })) }', own: "own" };
    let out = "";
    for (const [label, files] of Object.entries(lists)) {
      out += await inChild(name, `
const own = editionFilesFor(NAME);
const other = editionFilesFor(${JSON.stringify(other)});
await lockDown();
try {
  const mod = await importEdition(${files});
  console.log(\`RESULT ${label} loaded \${Object.keys(mod).sort().join(",")}\`);
} catch (err) {
  console.log(\`RESULT ${label} \${said(err)}\`);
}`);
    }
    const result = (label: string): string => new RegExp(`^RESULT ${label} (.*)$`, "m").exec(out)?.[1] ?? `none:\n${out}`;
    for (const label of ["empty", "other", "digests"]) {
      assert.match(result(label), NODE_9, `${label}: refused by NODE-9:\n${out}`);
    }
    assert.match(result("empty"), /judged.index\.js is not on .*'s list/);
    assert.match(result("other"), /judged.index\.js is not on .*'s list/);
    assert.match(result("digests"), /was loaded with bytes that are not the ones hashed at start/);
    assert.equal(result("own"), "loaded configSchema,definitions", `its own list loads it, and only then it ran:\n${out}`);
  });

  void it("CSR-WO-3004 R9 (NODE-12): without the lockdown, the one import refuses to run, and the edition never runs", async () => {
    const name = install("dependency", "unheld", { "index.js": `${MARKS(join(DIR, "unheld"))}${EDITION}` });
    const out = await inChild(name, `
try {
  await importEdition(editionFilesFor(NAME));
  console.log("RESULT loaded");
} catch (err) {
  console.log(\`RESULT \${said(err)}\`);
}`);
    assert.match(out, /^RESULT LockdownError: the node's process is not locked down: the built-ins are not frozen \(node\/RULES\.md NODE-3\)$/m, out);
    assert.ok(!ranIn(out, join(DIR, "unheld")), "the edition never ran");
  });

  void it("a signed listing that does not hold a walked file with the same bytes refuses the import by the release's own refusal; one that does, admits it", async () => {
    const name = install("dependency", "signed", { "index.js": EDITION });
    const out = await inChild(name, `
const own = editionFilesFor(NAME);
await lockDown();
const listing = (agrees: boolean) => ({ digestOf: (path: string) => (agrees ? [...own.files, own.manifest].find((f) => f.path === path)?.sha256 : undefined), refused: (detail: string) => new Error(\`release refused: \${detail}\`) });
for (const agrees of [false, true]) {
  try {
    await importEdition(own, listing(agrees));
    console.log(\`RESULT \${String(agrees)} loaded\`);
  } catch (err) {
    console.log(\`RESULT \${String(agrees)} \${said(err)}\`);
  }
}`);
    assert.match(out, /^RESULT false Error: release refused: index\.js, package\.json: a file the edition's walk read is not in the signed listing with the same bytes/m, out);
    assert.match(out, /^RESULT true loaded$/m, out);
  });
});

void describe("CSR-WO-3004 R3 (NODE-9): files changed or added after the walk", () => {
  void it("the same path with new bytes, and a new path the entry imports, are refused at load, and neither runs", async () => {
    const changed = install("dependency", "changed", { "index.js": EDITION });
    const added = install("dependency", "added", { "index.js": `import "./late.js";\n${EDITION}` });
    const root = (name: string): string => join(REPO, "node_modules", ...name.split("/"));
    const out = await inChild(changed, `
import { writeFileSync } from "node:fs";
const changed = editionFilesFor(NAME);
const added = editionFilesFor(${JSON.stringify(added)});
writeFileSync(${JSON.stringify(join(root(changed), "index.js"))}, ${JSON.stringify(`${MARKS(join(DIR, "changed"))}${EDITION}`)});
writeFileSync(${JSON.stringify(join(root(added), "late.js"))}, ${JSON.stringify(MARKS(join(DIR, "added")))});
await lockDown();
for (const [label, files] of [["changed", changed], ["added", added]]) {
  try {
    await importEdition(files);
    console.log(\`RESULT \${label} loaded\`);
  } catch (err) {
    console.log(\`RESULT \${label} \${said(err)}\`);
  }
}`);
    assert.match(out, /^RESULT changed EditionLoadRefused: .*index\.js was loaded with bytes that are not the ones hashed at start/m, out);
    assert.match(out, /^RESULT added EditionLoadRefused: .*late\.js is not on .*'s list/m, out);
    assert.ok(!ranIn(out, join(DIR, "changed")) && !ranIn(out, join(DIR, "added")), "neither ran");
  });

  void it("the setting that keeps an install link's path, under which a later import follows a retargeted link, is refused at start, by every spelling", async () => {
    const name = install("folder", "preserved", { "index.js": `${MARKS(join(DIR, "preserved"))}${EDITION}` });
    const spellings: [string, string[], Record<string, string>, RegExp][] = [
      ["the command line", ["--preserve-symlinks"], {}, /--preserve-symlinks \(from the command line\)/],
      ["NODE_OPTIONS", [], { NODE_OPTIONS: "--preserve_symlinks" }, /--preserve-symlinks \(from NODE_OPTIONS\)/],
      ["the environment", [], { NODE_PRESERVE_SYMLINKS: "1" }, /NODE_PRESERVE_SYMLINKS \(from the environment\)/],
    ];
    let outputs = "";
    for (const [label, flags, env, named] of spellings) {
      const o = await run(ENTRY_DIST, name, flags, env);
      outputs += o.output;
      console.log(`PRESERVED ${label}: listening ${String(o.listening)}, exit ${String(o.code)}`);
      assert.equal(o.listening, false, `${label}: the node did not start`);
      assert.equal(o.code, 1, `${label}: exit 1`);
      assert.match(o.output, named, `${label}: names the setting`);
      assert.match(o.output, /an edition's later imports follow its install link afresh, past the files read at start; start clearseal-node without it \(node\/RULES\.md NODE-9\)/);
    }
    assert.ok(!ranIn(outputs, join(DIR, "preserved")), "the edition never ran");
  });
});

const NODE_10 = /a built-in its package.json does not name: an edition's files import only the built-ins its package.json declared at start \(node\/RULES\.md NODE-10\)/;
const USES_PATH = (spelling: string): string => `import { join as joined } from ${JSON.stringify(spelling)};\nif (joined("a", "b") === "") throw new Error("no separator");\n${EDITION}`;

// R12-3: the entry's static rules now refuse every edition that would show a missing lockdown by what it reaches, so the
// entry's own lockdown is proven by an edition the rules admit, which refuses to load unless the shared prototypes are
// already frozen when it is imported.
const LOCKED_FIRST = `if (!Object.isFrozen(Object.prototype) || !Object.isFrozen(Array.prototype) || !Object.isFrozen(Promise)) throw new Error("imported before the lockdown");\n`;

void describe("CSR-WO-3004 item 2 (NODE-3): the entry locks the process down before it imports the edition", () => {
  void it("an edition the static rules admit, which refuses to load unless the process is already locked down, starts through the entry", async () => {
    const name = install("dependency", "locked-first", { "index.js": `${LOCKED_FIRST}${EDITION}` });
    const o = await run(ENTRY_DIST, name);
    console.log(`NODE-3 locked down before the import: listening ${String(o.listening)}, exit ${String(o.code)}`);
    assert.ok(o.listening, `the edition was imported before the lockdown, or did not start:\n${o.output}`);
    assert.doesNotMatch(o.output, /imported before the lockdown/, o.output);
  });
});

void describe("CSR-WO-3004 R4 (NODE-10): an edition's files import only the built-ins it declared", () => {
  // R12-3: the entry runs the static rules first, and they find the same import; the hook is proven in the node's own
  // sequence with no rule before it.
  void it("red-proof: through the entry, a file that imports a built-in its package.json does not declare is refused at start by the rules, and at load by the hook alone, by either spelling; declared, it starts", async () => {
    const declared = await run(ENTRY_DIST, install("dependency", "declared", { "index.js": USES_PATH("node:path") }, { exports: { ".": { default: "./index.js" } }, clearseal: { builtins: ["node:path"] } }));
    assert.ok(declared.listening, `the declared built-in loads:\n${declared.output}`);
    for (const spelling of ["node:path", "path"]) {
      const name = install("dependency", `undeclared-${spelling.replace(":", "-")}`, { "index.js": USES_PATH(spelling) });
      const o = await run(ENTRY_DIST, name);
      const alone = await sequenceAlone(name);
      console.log(`NODE-10 an undeclared ${spelling}: listening ${String(o.listening)}, exit ${String(o.code)}; alone ${alone.trim()}`);
      assert.ok(!o.listening, `the node started:\n${o.output}`);
      // The rules name the prefixed spelling undeclared, and refuse the bare one as no edition's to name.
      assert.match(o.output, spelling === "node:path" ? /breaks the static rules: index\.js: builtin-undeclared: "node:path": not in the edition's clearseal\.builtins/ : /breaks the static rules: index\.js: builtin-forbidden: "path": /, o.output);
      assert.match(alone, NODE_10, `refused by NODE-10 alone:\n${alone}`);
      assert.match(alone, /imports node:path, a built-in its package.json does not name/, alone);
    }
  });

  // R12-3: the entry's static rules read the same declaration first; the walk's own refusal is proven in the node's
  // sequence with no rule before it.
  void it("a declaration outside the built-ins an edition may import, or none at all, is refused at start, before the edition runs, and by the walk alone", async () => {
    for (const [label, clearseal, why] of [
      ["outside the set", { builtins: ["node:path", "node:fs"] }, /clearseal\.builtins names "node:fs", which is not a built-in an edition may import \(node:path, node:url\)/],
      ["no declaration", {}, /clearseal\.builtins is not an array: an edition declares the built-ins it imports, none as \[\]/],
      ["a name twice", { builtins: ["node:url", "node:url"] }, /clearseal\.builtins names node:url twice/],
    ] as const) {
      const marker = join(DIR, `declaration-${label.replace(/ /g, "-")}`);
      const name = install("dependency", `declaration-${label.replace(/ /g, "-")}`, { "index.js": `${MARKS(marker)}${EDITION}` }, { exports: { ".": { default: "./index.js" } }, clearseal });
      const o = await run(ENTRY_DIST, name);
      const alone = await sequenceAlone(name);
      console.log(`NODE-10 a declaration ${label}: listening ${String(o.listening)}, exit ${String(o.code)}; alone ${alone.trim()}`);
      assert.match(alone, why, `${label}: refused by the walk alone:\n${alone}`);
      assert.match(alone, /\(node\/RULES\.md NODE-10\)/, alone);
      assert.ok(!ranIn(alone, marker), `${label}: alone, the edition never ran`);
      assert.ok(!o.listening, `${label}: the node started:\n${o.output}`);
      assert.match(o.output, why, `${label}: named:\n${o.output}`);
      assert.match(o.output, /\(node\/RULES\.md NODE-10\)/, o.output);
      assert.ok(!ranIn(o.output, marker), `${label}: the edition never ran`);
    }
  });

  void it("the declared set is the one read at start: a package.json rewritten after the walk declares nothing more", async () => {
    const name = install("dependency", "frozen", { "index.js": USES_PATH("node:path") });
    const root = join(REPO, "node_modules", ...name.split("/"));
    const out = await inChild(name, `
import { readFileSync, writeFileSync } from "node:fs";
const own = editionFilesFor(NAME);
const pkg = JSON.parse(readFileSync(${JSON.stringify(join(root, "package.json"))}, "utf8"));
writeFileSync(${JSON.stringify(join(root, "package.json"))}, JSON.stringify({ ...pkg, clearseal: { builtins: ["node:path"] } }));
await lockDown();
try {
  await importEdition(own);
  console.log("RESULT loaded");
} catch (err) {
  console.log(\`RESULT \${said(err)}\`);
}`);
    assert.match(out, /^RESULT EditionLoadRefused: .* imports node:path, a built-in its package.json does not name/m, out);
  });
});

