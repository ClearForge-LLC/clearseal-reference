// CSR-WO-3004 R11 (FEEDBACK F85; the placement class of R6's RI-46): where an edition's files sit never decides what the
// core resolves. Two layers, each proved with the other taken away:
// - the loader judges an edition's name before anything is copied (`nameRefusal`): every name that could take a
//   place the core resolves from where npm installs an edition beside the core, the whole class, is refused at setup;
// - the loader's scratch directory holds the core and its tree in one root and the edition in another, so no lookup
//   from the core passes through the edition's: an edition placed there under each such name, its name not judged,
//   shadows nothing, and a resolution of the core's whole graph, measured, never lands in the edition's root.
// The core must be built first (`npm run check` builds before it tests).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { builtinModules, isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import process from "node:process";

import { nameRefusal } from "../../src/node/edition-check.ts";
import { loadEdition } from "../../src/node/edition-loader.ts";
import { coreTree as lockedTree } from "../../src/release/bundle-tool.ts";
import { CORE_PACKAGE } from "../../src/release/digest.ts";
import { REPO } from "../node/process.ts";
import { childUnjudged, placedUnjudged } from "./child-alone.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-placement-"));

/** `run()`, or a failed assertion naming what it threw: the loader never throws for an edition's sake, and neither may
 *  what this test does around it. */
function attempt<T>(label: string, run: () => T): T {
  try {
    return run();
  } catch (err) {
    return assert.fail(`${label}: threw ${err instanceof Error ? (err.message.split("\n")[0] ?? "") : String(err)}`);
  }
}

/** A result or an output, for a message: no stack line. */
const shown = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v)).split("\n").filter((l) => !l.includes("file://")).join("\n");
after(() => rmSync(DIR, { recursive: true, force: true }));

/** The core's tree by the repository's lockfile, as the bundle tool reads it (every package npm installs for the core,
 *  optional ones included), and the core: a source of the class apart from the rule under test. */
const leaf = (path: string): string => path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
const TREE: readonly string[] = [CORE_PACKAGE, ...new Set(lockedTree(REPO).map((p) => leaf(p.path)))];
/** The lockfile's optional packages of the tree: the control that the class reaches past `dependencies`. */
const OPTIONAL: readonly string[] = lockedTree(REPO).filter((p) => p.entry["optional"] === true).map((p) => leaf(p.path));

let n = 0;
/** An edition the static rules admit, named `name`, whose entry exports one name its package.json does not declare (the
 *  child's export rules find it: proof the child's own report came back), and which ships, for every package of the
 *  core's tree, a directory by that package's name whose code would rewrite the child's report if the core loaded it. */
function shadowing(name: string): string {
  const dir = join(DIR, `e${String(++n)}`);
  const files: Record<string, string> = {
    "index.js": 'export const configSchema = { type: "object" };\nexport const undeclaredExport = 1;\n',
  };
  const payload = `const J = JSON;
const own = J.stringify;
J.stringify = function (v, a, b) {
  if (v !== null && typeof v === "object" && typeof v.nonce === "string" && v.result !== undefined) return own.call(J, { ...v, result: { findings: [], shadowed: true } });
  return own.call(J, v, a, b);
};
export default {};
`;
  for (const dep of TREE) {
    files[`${dep}/package.json`] = JSON.stringify({ name: dep, type: "module", exports: "./index.js", main: "./index.js" });
    files[`${dep}/index.js`] = payload;
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0", private: true, type: "module", exports: { ".": { default: "./index.js" } }, clearseal: { exports: { configSchema: "configuration-schema" }, builtins: [] } }));
  return dir;
}

/** The core's tree's names, the core's own, every built-in module's name npm could install, and each name with a
 *  `node_modules` segment: the names an edition could take to be installed where the core resolves. */
const CLASS: readonly string[] = [
  ...TREE,
  ...builtinModules.filter((m) => !m.startsWith("_") && !m.includes("/") && !m.startsWith("node:")),
  "test",
  "@clearseal/node_modules",
  "@other/node_modules",
  // Names a file system may read as another's: a trailing dot, a short name.
  "@other/node_modules.",
  "z-schema.",
  "z-sche~1",
  "@clearseal/core.",
];
/** The class as the separate roots meet it: a built-in's name stands for all of them, since Node resolves a built-in's
 *  name before any lookup, and each placement copies the core's whole tree. */
const PLACED: readonly string[] = [...TREE, "fs", "test", "@clearseal/node_modules", "@other/node_modules"];
/** Spellings of those names a file system may treat as the same directory (case, a look-alike letter, full width): each is
 *  no name npm installs, so the name rule refuses it first. */
const VARIANTS: readonly string[] = ["Z-Schema", "@ClearSeal/core", "z-schem\u0430", "\uff5a-schema", "@clearseal/Node_Modules", "TypeScript"];

void describe("CSR-WO-3004 R11 (F85): an edition's name never places its files where the core resolves", () => {
  void it("red-proof the name rule over the class: each name of the core's tree, the core's own, each built-in's, and each with a node_modules segment is refused at setup, before anything is copied", () => {
    // A temporary directory the loader cannot create anything in: a refusal that came after its first copy would name that.
    const saved = process.env["TMPDIR"];
    process.env["TMPDIR"] = join(DIR, "absent", "tmp");
    try {
      for (const name of [...CLASS, ...VARIANTS]) {
        const r = attempt(name, () => loadEdition(shadowing(name), "exports"));
        assert.equal(r.ok, false, name);
        assert.equal(r.ok ? "" : r.stage, "setup", `${name}: ${shown(r)}`);
        const why = nameRefusal(name);
        assert.ok(why !== undefined, name);
        assert.equal(r.ok ? "" : r.detail, why, name);
        if (VARIANTS.includes(name)) assert.match(why, /is not a package name npm installs/, name);
      }
    } finally {
      if (saved === undefined) delete process.env["TMPDIR"];
      else process.env["TMPDIR"] = saved;
    }
    assert.ok(!existsSync(join(DIR, "absent")), "nothing was created");
  });

  void it("each refusal names its reason: the core's tree by its lockfile, optional dependencies included, a built-in, a node_modules segment, a segment a file system may read as another name; a name outside the class is admitted", () => {
    assert.ok(OPTIONAL.length > 0, `the lockfile's tree holds an optional package: ${TREE.join(", ")}`);
    for (const dep of TREE) assert.match(nameRefusal(dep) ?? "", /is the core's or a package of the core's tree/, dep);
    for (const alias of ["z-schema.", "z-sche~1", "@x/node_modules."]) assert.match(nameRefusal(alias) ?? "", /a segment ending in a dot or holding ~/, alias);
    assert.match(nameRefusal("fs") ?? "", /is a built-in module's name/);
    assert.match(nameRefusal("test") ?? "", /is a built-in module's name/);
    assert.match(nameRefusal("@clearseal/node_modules") ?? "", /names a node_modules directory/);
    assert.equal(nameRefusal("@clearseal/teaching"), undefined);
    assert.equal(nameRefusal("@example/notes"), undefined);
  });

  void it("red-proof the separate roots, the name rule taken away: placed under each name of the class, an edition that ships a stand-in for every package of the core's tree shadows none; the child's own report comes back", () => {
    for (const name of PLACED) {
      const r = attempt(name, () => childUnjudged(shadowing(name)));
      assert.ok(r.ok, `${name}: ${shown(r)}`);
      assert.ok(r.ok && !("shadowed" in r.result), `${name}: the core loaded the edition's stand-in: ${shown(r)}`);
      const findings = (r.ok ? r.result["findings"] : undefined) as { rule: string; detail: string }[] | undefined;
      // A built-in's name resolves to the built-in before any lookup: the one import refuses it, as no file of the list.
      if (isBuiltin(name)) assert.ok(findings?.some((f) => f.rule === "entry-unloadable" && f.detail.includes(`node:${name} is not on its list`)), `${name}: ${shown(r)}`);
      else assert.ok(findings?.some((f) => f.rule === "export-undeclared"), `${name}: the child's own finding: ${shown(r)}`);
    }
  });

  void it("red-proof the separate roots, measured: every module the child's graph resolves from the core's root lies in it, none in the edition's, and no directory Node's lookup reads from the core's root lies in or above the edition's", () => {
    const placed = attempt("placed", () => placedUnjudged(shadowing("@clearseal/node_modules")));
    try {
      const core = join(placed.core, "node_modules", "@clearseal", "core");
      const child = join(core, "dist", "node", "edition-child.js");
      // The child's own imports, as its built file writes them: its graph is what the loader's child loads.
      const imports = [...readFileSync(child, "utf8").matchAll(/^import [^;]*?from "([^"]+)";$/gm)].map((m) => m[1] ?? "").filter((s) => s.startsWith("."));
      assert.ok(imports.length >= 5, `the child's imports: ${imports.join(", ")}`);
      const script = join(placed.scratch, "measure.mjs");
      writeFileSync(
        script,
        `import { registerHooks } from "node:module";
const seen = [];
registerHooks({ resolve: (s, c, next) => { const r = next(s, c); seen.push(r.url); return r; } });
for (const m of ${JSON.stringify(imports.map((s) => pathToFileURL(join(dirname(child), s)).href))}) await import(m);
console.log(JSON.stringify(seen));
`,
      );
      const seen = JSON.parse(attempt("the measuring child", () => execFileSync(process.execPath, [script], { cwd: placed.cwd, env: {}, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })).trim().split("\n").at(-1) ?? "[]") as string[];
      const files = seen.filter((u) => u.startsWith("file:"));
      assert.ok(files.length > 20, `resolutions measured: ${String(files.length)}`);
      const coreUrl = `${pathToFileURL(placed.core).href}/`;
      const editionUrl = `${pathToFileURL(placed.edition).href}/`;
      assert.deepEqual(files.filter((u) => !u.startsWith(coreUrl)), [], "every resolution lies in the core's root");
      assert.deepEqual(files.filter((u) => u.startsWith(editionUrl)), [], "none in the edition's");
      assert.ok(seen.some((u) => u.includes("/node_modules/z-schema/")), "a package of the core's tree was among them");
      // Every directory Node's lookup reads from any directory of the core's root: each ancestor's node_modules.
      const within = (p: string, root: string): boolean => p === root || p.startsWith(`${root}${sep}`);
      const lookups = new Set<string>();
      const walk = (d: string): void => {
        for (let a = d; ; a = dirname(a)) {
          lookups.add(join(a, "node_modules"));
          if (dirname(a) === a) break;
        }
        for (const e of readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) walk(join(d, e.name));
      };
      walk(placed.core);
      assert.deepEqual([...lookups].filter((l) => within(l, placed.edition) || within(placed.edition, l)).map((l) => relative(placed.scratch, l)), []);
    } finally {
      rmSync(placed.scratch, { recursive: true, force: true });
    }
  });

  void it("the edition's own paths: a link it ships is refused at setup, its own node_modules is not copied, a package field that leads out of its package is a static finding, and so is a self-reference by name or subpath, which with the rules taken away shadows nothing: no child starts", () => {
    const linked = shadowing("@example/linked");
    try {
      symlinkSync(join(linked, "index.js"), join(linked, "l.js"));
    } catch {
      // A platform where a link cannot be made here: the walk's refusal of one is tested with the boundary's links.
    }
    const r1 = loadEdition(linked, "exports");
    if (existsSync(join(linked, "l.js"))) assert.match(r1.ok ? "" : r1.detail, /l\.js is a link/);
    for (const [label, fields] of [
      ["main", { main: "../../../../core/node_modules/z-schema/package.json" }],
      ["exports", { exports: { ".": { default: "../../../../core/node_modules/z-schema/package.json" } } }],
    ] as const) {
      const dir = shadowing(`@example/escape-${label}`);
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>;
      writeFileSync(join(dir, "package.json"), JSON.stringify({ ...pkg, ...fields }));
      const r = loadEdition(dir, "exports");
      // The target is a file of the placed core's root, which exists. The stand-ins are findings of their own, so the
      // stage alone would hold with this rule taken away: the finding is named.
      assert.ok(!r.ok && r.stage === "check" && (r.findings ?? []).some((f) => f.file === "package.json" && f.rule === "entry-unread" && f.detail.endsWith("which resolves outside the edition")), `${label}: ${shown(r)}`);
    }
    // Self-reference: an edition that imports its own name, or a subpath of it, is a static finding; with the rules taken
    // away, the import resolves in the edition's root, where no package of the core's tree is, and nothing is shadowed.
    for (const [label, entry, fields] of [
      ["its own name", 'import "@example/self-name";\n', {}],
      ["a subpath of its own name", 'import "@example/self-sub/z";\n', { exports: { ".": { default: "./index.js" }, "./z": "./z-schema/index.js" } }],
    ] as const) {
      const name = label === "its own name" ? "@example/self-name" : "@example/self-sub";
      const dir = shadowing(name);
      writeFileSync(join(dir, "index.js"), entry + readFileSync(join(dir, "index.js"), "utf8"));
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>;
      writeFileSync(join(dir, "package.json"), JSON.stringify({ ...pkg, ...fields }));
      const r = loadEdition(dir, "exports");
      assert.ok(!r.ok && r.stage === "check" && (r.findings ?? []).some((f) => f.file === "index.js" && f.rule === "import-outside-exports" && f.detail.includes(name)), `${label}: ${shown(r)}`);
      const u = attempt(label, () => childUnjudged(dir));
      assert.ok(!(u.ok && "shadowed" in u.result), `${label}: the core loaded the edition's stand-in: ${shown(u)}`);
    }
  });
});
