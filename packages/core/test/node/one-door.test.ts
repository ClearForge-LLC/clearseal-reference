// CSR-WO-3004 R9-1 (node/RULES.md NODE-12): one function imports edition code, built from FEEDBACK section 17.0's list of
// every site in this repository that loads or runs it. Every source file of the repository (the packages, the
// command-line tools, scripts, workflow scripts, spikes and the harness; not dependencies, builds or the deletion stubs)
// is read with the TypeScript parser, and:
// - every `import(` and `require(` whose specifier is not a string literal naming a built-in, or a module of this
//   repository outside any edition's shipped tree, is listed here by file and count with its row of section 17.0, and
//   the one that takes an edition's entry is in `importEdition` alone;
// - every static import of an edition's shipped source from outside it is listed (section 17.0 row 10);
// - every file whose string literals carry module-loading text, or start a node with text to run, is listed: this test
//   cannot read inside such text, so a new one must be named and read before it passes;
// - `createRequire`, `import.meta.resolve` and `new Worker(` are listed the same way.
// An edition is a directory whose package.json has a `clearseal` block; its shipped tree is all of it but its top-level
// test/ and node_modules/. A new site fails this test until it is named here, with its row.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";

import { REPO } from "./process.ts";

/** Directories never read: dependencies, builds, version control, planted test editions, and the deletion stubs
 *  (patches of this repository's own files). */
const SKIP = new Set(["node_modules", "dist", "coverage", ".git", ".planted"]);
const CODE = /\.(ts|mts|cts|js|mjs|cjs)$/;

/** A directory that is a checkout of its own (a worktree inside this one) is not this repository's source. */
const nested = (dir: string): boolean => resolve(dir) !== resolve(REPO) && existsSync(join(dir, ".git"));

function walk(dir: string, out: string[] = []): string[] {
  if (nested(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = join(dir, e.name);
    const rel = relative(REPO, p).split(sep).join("/");
    if (rel === "test/deletion") continue;
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile() && CODE.test(e.name) && !e.name.endsWith(".d.ts")) out.push(rel);
  }
  return out;
}

const FILES = walk(REPO).sort();
/** The editions' roots in this repository, by their package.json's clearseal block. */
const EDITIONS = findEditions(REPO);

function findEditions(dir: string, out: string[] = []): string[] {
  if (nested(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name) || relative(REPO, join(dir, e.name)).split(sep).join("/") === "test/deletion") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) findEditions(p, out);
    else if (e.name === "package.json") {
      let pkg: unknown;
      try {
        pkg = JSON.parse(readFileSync(p, "utf8"));
      } catch {
        continue;
      }
      if (typeof pkg === "object" && pkg !== null && "clearseal" in pkg) out.push(relative(REPO, dir).split(sep).join("/"));
    }
  }
  return out.sort();
}

/** The edition whose shipped tree holds `rel` (a path from the repository root), if any. */
function shippedIn(rel: string): string | undefined {
  return EDITIONS.find((root) => {
    const inner = root === "" ? rel : rel.startsWith(`${root}/`) ? rel.slice(root.length + 1) : undefined;
    return inner !== undefined && !["test", "node_modules"].includes(inner.split("/")[0] ?? "");
  });
}

const isBuiltin = (s: string): boolean => s.startsWith("node:") || builtinModules.includes(s);
/** The packages of this repository that are editions, by name. */
const EDITION_NAMES = new Set(
  EDITIONS.map((root) => (JSON.parse(readFileSync(join(REPO, root, "package.json"), "utf8")) as { name?: unknown }).name).filter((n): n is string => typeof n === "string"),
);
/** Is this literal specifier, in `file`, one that never names edition code? */
function harmless(spec: string, file: string): boolean {
  if (isBuiltin(spec)) return true;
  if (spec.startsWith(".")) return shippedIn(join(dirname(file), spec).split(sep).join("/")) === undefined;
  return !EDITION_NAMES.has(spec) && ![...EDITION_NAMES].some((n) => spec.startsWith(`${n}/`));
}

interface Measured {
  /** file → the loads it makes that take a computed or edition specifier, by their source text. */
  dynamic: Map<string, string[]>;
  /** The functions that hold a load of a computed specifier in the core's own source. */
  enclosing: Map<string, string[]>;
  /** file → static imports of an edition's shipped source from outside it. */
  statics: Map<string, number>;
  /** Files whose string literals carry module-loading text or start a node on text. */
  scripts: string[];
  /** file → createRequire, import.meta.resolve and new Worker sites. */
  other: Map<string, string[]>;
}

const LOADING_TEXT = /\b(import|require)\s*\(|(^|\n|;)\s*import\s+[\w{*"']/;
const RUN_TEXT = new Set(["-e", "--eval", "-p", "--print", "--input-type=module", "--input-type=commonjs"]);

function measure(): Measured {
  const m: Measured = { dynamic: new Map(), enclosing: new Map(), statics: new Map(), scripts: [], other: new Map() };
  const push = <T>(map: Map<string, T[]>, k: string, v: T): void => {
    map.set(k, [...(map.get(k) ?? []), v]);
  };
  for (const file of FILES) {
    const src = ts.createSourceFile(file, readFileSync(join(REPO, file), "utf8"), ts.ScriptTarget.Latest, true);
    const ownEdition = shippedIn(file);
    let script = false;
    const visit = (n: ts.Node): void => {
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
        if (RUN_TEXT.has(n.text) || LOADING_TEXT.test(n.text)) script = true;
      }
      if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && n.name.text === "eval" && n.initializer.kind === ts.SyntaxKind.TrueKeyword) script = true;
      if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === "require"))) {
        const a = n.arguments[0];
        const literal = a !== undefined && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) ? a.text : undefined;
        if (ownEdition === undefined && (literal === undefined || !harmless(literal, file))) {
          push(m.dynamic, file, a?.getText(src) ?? "");
          let f: ts.Node | undefined = n.parent;
          while (f !== undefined && !(ts.isFunctionDeclaration(f) && f.name !== undefined)) f = f.parent;
          push(m.enclosing, file, f !== undefined && ts.isFunctionDeclaration(f) ? (f.name?.text ?? "") : "<top>");
        }
      }
      if (ts.isIdentifier(n) && n.text === "createRequire" && ts.isCallExpression(n.parent) && n.parent.expression === n) push(m.other, file, "createRequire");
      if (ts.isPropertyAccessExpression(n) && n.name.text === "resolve" && ts.isMetaProperty(n.expression)) push(m.other, file, "import.meta.resolve");
      if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "Worker") push(m.other, file, "new Worker");
      ts.forEachChild(n, visit);
    };
    visit(src);
    if (script) m.scripts.push(file);
    if (ownEdition !== undefined) continue;
    for (const s of src.statements) {
      const spec = (ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) && s.moduleSpecifier !== undefined && ts.isStringLiteral(s.moduleSpecifier) ? s.moduleSpecifier.text : undefined;
      if (spec === undefined || (ts.isImportDeclaration(s) && s.importClause?.isTypeOnly === true) || (ts.isExportDeclaration(s) && s.isTypeOnly)) continue;
      if (!harmless(spec, file)) m.statics.set(file, (m.statics.get(file) ?? 0) + 1);
    }
  }
  return m;
}

/** Section 17.0's rows for each load of a computed or edition specifier, by file: [count, row]. */
const DYNAMIC: Record<string, readonly [number, string]> = {
  "packages/core/src/node/edition-files.ts": [2, "row 2: importEdition, the one door: the edition's entry, and the probe of its package.json the hook must refuse"],
  "packages/core/src/node/lockdown.ts": [1, "row 7: the lockdown's JSON probe, a core module"],
  "packages/core/src/containment/harness.ts": [1, "not edition code: the containment harness loads the cage module it is given (test/containment)"],
  "packages/core/test/node/edition-routes.test.ts": [2, "row 13: the route and timeline probe fixtures, imported after the lockdown on purpose to probe it"],
  "packages/core/test/node/module-kinds.test.ts": [3, "row 14: module-kind cases the test writes as fixed constants, to measure Node itself"],
  "packages/core/test/node/release-start.test.ts": [2, "not edition code: the installed core's own start and settings modules"],
  "packages/core/test/release/loads.test.ts": [4, "row 15: the installed core and the first-party teaching edition's built entry, to record what a start loads"],
  ".github/scripts/audit-summary.test.mjs": [1, "not edition code: the workflow script's own source, as a data: module"],
  ".github/scripts/lockfile-check.test.mjs": [1, "not edition code: the workflow script's own source, as a data: module"],
  "dev/as-harness/server.ts": [1, "not edition code: the identity provider library"],
  "dev/as-harness/walkthrough.ts": [1, "not edition code: the client library"],
  "spikes/2010-interop/probe.ts": [1, "not edition code: the protocol library"],
};

/** Section 17.0 row 10: static imports of a first-party edition's own source by its own tests, reviewed with it: the
 *  teaching edition's, and the Linux edition's (CSR-WO-3000). */
const STATIC: Record<string, number> = {
  "packages/host-linux/test/definitions.test.ts": 1,
  "packages/host-linux/test/files.test.ts": 1,
  "packages/host-linux/test/hidepid-real.test.ts": 1,
  "packages/host-linux/test/large-tables.test.ts": 3,
  "packages/host-linux/test/node.test.ts": 1,
  "packages/host-linux/test/parse.test.ts": 5,
  "packages/host-linux/test/reach.test.ts": 1,
  "packages/host-linux/test/reads.test.ts": 1,
  "packages/host-linux/test/services.test.ts": 1,
  "packages/teaching/test/exec-fixture.ts": 1,
  "packages/teaching/test/manifest.test.ts": 1,
  "packages/teaching/test/node.ts": 2,
  "packages/teaching/test/one-writer.test.ts": 1,
  "packages/teaching/test/writing.test.ts": 1,
};

/** createRequire, import.meta.resolve and new Worker, by file. */
const OTHER: Record<string, readonly [readonly string[], string]> = {
  "packages/core/src/containment/harness.ts": [["createRequire"], "the containment harness's own require, for the built-in modules it shims"],
  "packages/core/src/node/edition-files.ts": [["import.meta.resolve"], "row 2: editionFilesFor resolves the edition's name to its entry; resolving loads nothing"],
  "packages/core/src/release/start-check.ts": [["new Worker"], "the release check's schema worker: the core's, never edition code"],
  "packages/core/test/node/release-recheck.test.ts": [["new Worker", "new Worker"], "the release check's schema worker, under test"],
  "packages/core/test/transport/arguments-refused.test.ts": [["new Worker"], "the core's schema worker, under test"],
  "packages/core/test/transport/schema-pool.test.ts": [["new Worker"], "the core's schema worker, under test"],
  "spikes/0100-protocol/probe.ts": [["import.meta.resolve"], "not edition code: it resolves the protocol library's path"],
  "packages/core/src/transport/schema-pool.ts": [["new Worker"], "the schema pool's worker: the core's, never edition code"],
};

/** Files whose string literals carry module-loading text or start a node on text: this test cannot read inside them. */
const SCRIPTS: Record<string, string> = {
  "packages/core/src/node/cli.ts": "the node's list of module-loading flags it refuses, and its own lazy imports' types; no script",
  "packages/core/src/node/edition-files.ts": "a message naming the built-ins an edition may import; no script",
  "packages/core/src/release/start-check.ts": "the release check's worker source: core modules only",
  "packages/core/src/node/edition-check.ts": "the static rules (in the core since R10): finding messages that quote the forms they refuse; no script",
  "packages/core/test/boundary/supply-boundary.test.ts": "planted edition source, loaded only by the boundary's rules and the export check (the one loader)",
  "packages/core/test/boundary/free-names.test.ts": "planted edition source, and the oracle: each case imported in a child with no lockdown, to measure V8",
  "packages/core/test/boundary/parse-goal.test.ts": "planted edition source, and the oracle: each case imported in a child with no lockdown, to measure V8 (R12)",
  "packages/core/test/boundary/install-time.test.ts": "planted edition source and npm's install, run in scratch",
  "packages/core/test/boundary/references.test.ts": "planted edition source, read by the boundary's rules",
  "packages/core/test/boundary/bundle.test.ts": "planted edition source, bundled and checked; never imported",
  "packages/core/test/boundary/placement.test.ts": "planted edition source, through the loader and its child; and a child that imports the core's own modules from the loader's placement, to measure what they resolve (R11)",
  "packages/core/test/node/one-door.test.ts": "this test's own patterns for the text it looks for; no script",
  "packages/core/test/approval/terminal.test.ts": "a child that reports whether its standard error is a socket, and the node's own entry run under script(1) for a pseudo-terminal; no edition (CSR-WO-3000 R1-1)",
  "packages/core/test/node/cli.test.ts": "a child that changes the bytes of one read of an edition's entry, then imports the core's entry module and starts a node with it (R12)",
  "packages/core/test/node/edition-files.test.ts": "row 18: children that lock down and call editionFilesFor and importEdition, the one door itself",
  "packages/core/test/node/lockdown-alone.test.ts": "planted edition source, through row 18a's helper and the child-alone harness; and the control: the entry imported where no lockdown ran, to show each road is live (R12)",
  "packages/core/test/node/locked-import.ts": "row 18's child as a helper: it locks down and calls editionFilesFor and importEdition, for tests that prove the lockdown alone (R10)",
  "packages/core/test/node/then-export.test.ts": "planted edition source, through the boundary, the export check, and the entry a node runs",
  "packages/core/test/node/module-kinds.test.ts": "row 14: module-kind cases",
  "packages/core/test/node/lockdown.test.ts": "children that lock down and probe the core; no edition",
  "packages/core/test/node/native-bytes.test.ts": "a child that locks down, or not (the control), and measures the platform's globals with byte views; no edition",
  "packages/core/test/node/preload.test.ts": "test-written preloads for the node's refusal of them; no edition",
  "packages/core/test/node/release-recheck.test.ts": "children of the core's release check; no edition",
  "packages/core/test/node/release-start.test.ts": "the installed core's own modules",
  "packages/core/test/pinning/cli.test.ts": "planted edition source for pin, and the open control: one edition imported where no lockdown ran, to show the red-proof can fail",
  "packages/core/test/pinning/vectors.test.ts": "the canonical-form vectors' other implementations; no edition",
  "packages/core/test/pinning/harness.ts": "a Python probe of the vectors' runner; no edition",
  "packages/core/test/containment/adversarial.test.ts": "children that run the cage; no edition",
  "packages/core/test/containment/corrections.test.ts": "children that run the cage; no edition",
  "packages/core/test/containment/replace.test.ts": "children that run the cage; no edition",
  "packages/core/test/containment/replace-platform.test.ts": "children that run the cage; no edition",
  "packages/core/test/containment/kernel-fs.test.ts": "a child that opens procfs network tables in a loop (R2-1); no edition",
  "packages/core/test/containment/systemd-real.test.ts": "a child that opens the audit store; no edition",
  "packages/core/test/audit/writeback-real.test.ts": "a Python reader of the log; no edition",
  "packages/core/test/release/tree.ts": "the release tree fixtures' file contents, hashed, never run",
  "packages/core/test/tooling/deletion-baseline.test.ts": "children of the deletion runner; no edition",
  "packages/core/test/tooling/early-return.test.ts": "test files the lint rule reads; no edition",
  "packages/core/test/tooling/runner.test.ts": "test files the runner runs; no edition",
  "packages/teaching/test/hostile.ts": "hostile edition source, started only by the node's entry (row 17)",
  "scripts/check.mjs": "the checker's type comments; no script",
  "scripts/control-deletion.mjs": "the deletion runner's type comments; no script",
  "spikes/0100-protocol/probe.ts": "the spike's report text; no script",
};

void describe("CSR-WO-3004 R9-1 (NODE-12): one function imports edition code, held against FEEDBACK section 17.0's list", () => {
  const m = measure();

  void it("the repository's editions are the teaching edition and its test fixtures, and the walk read the source", () => {
    console.log(`ONE-DOOR editions: ${EDITIONS.join(", ")}; files read: ${String(FILES.length)}`);
    assert.ok(EDITIONS.includes("packages/teaching"), EDITIONS.join(", "));
    assert.ok(FILES.includes("packages/core/src/node/edition-files.ts") && FILES.length > 300, String(FILES.length));
  });

  void it("every load of a computed or edition specifier is listed with its row, and the edition's own entry is taken in importEdition alone", () => {
    const got = Object.fromEntries([...m.dynamic].map(([f, v]) => [f, v.length]));
    console.log(`ONE-DOOR loads by computed or edition specifier:\n${[...m.dynamic].map(([f, v]) => `  ${f}: ${v.join(", ")} (${(m.enclosing.get(f) ?? []).join(", ")})`).join("\n")}`);
    assert.deepEqual(got, Object.fromEntries(Object.entries(DYNAMIC).map(([f, [n]]) => [f, n])), "a new site is named here, with its row of FEEDBACK section 17.0, before this passes");
    assert.deepEqual(m.enclosing.get("packages/core/src/node/edition-files.ts"), ["importEdition", "importEdition"], "the core's import of an edition is importEdition's");
    for (const [f, fns] of m.enclosing) if (f.startsWith("packages/core/src/") && f !== "packages/core/src/node/edition-files.ts") assert.ok(!fns.includes("importEdition"), f);
  });

  void it("every static import of an edition's shipped source from outside it is listed (row 10), and no core or tool file makes one", () => {
    assert.deepEqual(Object.fromEntries(m.statics), STATIC);
  });

  void it("createRequire, import.meta.resolve and new Worker appear only where listed", () => {
    console.log(`ONE-DOOR other loaders: ${JSON.stringify(Object.fromEntries(m.other))}`);
    assert.deepEqual(Object.fromEntries(m.other), Object.fromEntries(Object.entries(OTHER).map(([f, [v]]) => [f, v])));
  });

  void it("CSR-WO-3004 R11: the loader's start of its child, which runs no static rule, is named in the loader and in the harness that proves the child's layers alone, and nowhere else", () => {
    const named = FILES.filter((f) => f !== "packages/core/test/node/one-door.test.ts" && /\brunChild\b/.test(readFileSync(join(REPO, f), "utf8")));
    assert.deepEqual(named, ["packages/core/src/node/edition-loader.ts", "packages/core/test/boundary/child-alone.ts"]);
  });

  void it("every file that hands a node text to run, or carries module-loading text, is named, so its text is read before it passes", () => {
    const unnamed = m.scripts.filter((f) => !Object.hasOwn(SCRIPTS, f));
    const gone = Object.keys(SCRIPTS).filter((f) => !m.scripts.includes(f));
    assert.deepEqual({ unnamed, gone }, { unnamed: [], gone: [] }, "a file whose text a child runs is named here with what it runs; one that no longer has any is taken off");
  });
});
