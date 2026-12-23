// CSR-WO-1004 §1.5: the supply-boundary test. Every package under packages/ other than the core is an
// edition, and every edition keeps to the enumerated kinds (N1; architecture §5 *Where OS primitives
// live*). Planted editions each carry an edition-side control and must go red, naming the file and the
// rule. The committed fixtures need no core import; the ones that do are written at test time into a
// scratch directory here (so `@clearseal/core` resolves, and the core's typecheck, which runs before
// the build, never sees them), and removed afterwards. They include every bypass the adversarial pass
// found, as regression cases, the P1 exit red-team's H1 plant with each of its aliasing variants
// (CSR-WO-1007 §1.3), and the H1 re-test's F1 and F2 with their variants (CSR-WO-1007a §1.4). The
// CSR-WO-1007c cases (a file that does not parse; an install-time script) are the last describe.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, describe, it } from "node:test";
import process from "node:process";

import { childAlone } from "./child-alone.ts";
import { checkEdition, checkSource, CLEARSEAL_KEYS, editions, exportFindings, type Finding, KINDS, PACKAGE_KEYS, runExportCheck, SCRIPT_NAMES } from "./supply-boundary.ts";
import { childRefusal, EDITION_LOAD_TIMEOUT_MS, loadEdition, parseReport, REPORT_MARKER } from "../../src/node/edition-loader.ts";
import { CAGE_METHODS, CAGE_METHODS_COVER_THE_INTERFACE, RecordingCage } from "../../src/containment/cage.ts";
import { withinBound } from "../fixtures/wall-clock.ts";

const PACKAGES = fileURLToPath(new URL("../../../", import.meta.url));
const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
// One scratch directory per run, removed on its own: two runs at once (the P1 evidence test runs this
// suite as a child while it may also run directly) never delete each other's plants.
const SCRATCH = fileURLToPath(new URL(`./.planted/run-${String(process.pid)}-${String(Date.now())}/`, import.meta.url));
const show = (fs: Finding[]): string => fs.map((f) => `${f.file}: ${f.rule}: ${f.detail}`).join("\n");

after(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

/** Writes a planted edition: a package.json declaring `kinds` and the built-ins it imports, and the given source files. */
function plant(name: string, kinds: Record<string, string>, files: Record<string, string>, exportsField: unknown = { ".": { default: "./src/index.ts" } }, builtins: readonly string[] = []): string {
  const dir = join(SCRATCH, name);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: `@clearseal-planted/${name}`, private: true, type: "module", exports: exportsField, clearseal: { exports: kinds, builtins } }));
  return dir;
}

/** A planted edition whose one source file, `src/index.js`, is its entry: JavaScript, which the export check loads as a
 *  node does (NODE-9 loads an edition's JavaScript only). */
const plantJs = (name: string, kinds: Record<string, string>, source: string): string => plant(name, kinds, { "src/index.js": source }, { ".": { default: "./src/index.js" } });

const TOOL = `{ name: "t", description: "d", inputSchema: { type: "object" }, capability: { capability_class: "read_only", untrusted_input_facing: false, scope: "s", privacy_sensitive: false, recoverability_basis: null, elevated: false, containment_domain: null }, handler: () => Promise.resolve({ content: [] }) }`;
/** A planted edition's `start` export, declared as a real kind so the export check reads it (a deploy
 *  scaffold is no longer an export: CSR-WO-1007 §1.2). */
const START = { start: "configuration-schema" };
const LIMITS = "{ maxSchemaDepth: 32, maxSchemaNodes: 2000 }";
/** A verifier whose member's name is built at run time: the static rules read no such name, so the export check finds it. */
const VERIFIER_ASSIGNED = 'const v = { type: "object" };\nv["ver" + "ify"] = () => true;\nexport const start = v;\n';

void describe("the supply boundary (N1)", () => {
  void it("every edition under packages/ keeps to the enumerated kinds and imports the core only through its entry", () => {
    const found = editions(PACKAGES);
    assert.ok(found.length >= 1, "at least the teaching edition");
    for (const dir of found) {
      const findings = checkEdition(dir);
      console.log(`BOUNDARY ${dir.slice(PACKAGES.length)}: ${findings.length === 0 ? "clean" : `\n${show(findings)}`}`);
      assert.deepEqual(findings, [], show(findings));
    }
  });

  void it("the kinds are the architecture's enumeration, and none of them is an exec tool (N7)", () => {
    // CSR-WO-1007 §1.2: the deploy scaffold is bin/ and its configuration, not an export.
    // CSR-WO-1007a §1.2: nor is a manifest path: the operator names the manifest.
    assert.deepEqual(Object.keys(KINDS), ["tool-definitions", "configuration-schema", "cage", "approval-notifier", "audit-store"]);
    assert.equal(KINDS["approval-notifier"], null, "reserved until the core defines the interface");
    assert.equal(KINDS["audit-store"], null, "reserved until the core defines the interface");
  });

  const committed: [string, string, RegExp][] = [
    ["planted-verifier", "(a) an exported verifier", /src\/index\.js: control-constructed: a verify member: an edition does not verify tokens/],
    ["planted-deep-import", "(b) a deep import into core/src", /src\/index\.ts: import-outside-exports: "\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/src\/transport\/server\.ts" resolves outside the edition/],
    ["planted-mislabelled", "an export whose value is not its declared kind", /kind-mismatch: export definitions: declared configuration-schema, but it is not a JSON Schema object with type object/],
    ["planted-mislabelled", "a kind the core does not define yet", /kind-reserved: export notifier: "approval-notifier": the core defines no such interface yet/],
    ["planted-mislabelled", "an undeclared export", /export-undeclared: export extra: not declared in package\.json clearseal\.exports/],
  ];
  for (const [name, label, rule] of committed) {
    void it(`red-proof ${label}: the planted edition goes red, naming the file and the rule`, () => {
      const findings = checkEdition(join(FIXTURES, name));
      // The static rules on the edition where it lies; the loader runs them on its copy, and refuses with no child.
      const source = checkSource(join(FIXTURES, name));
      console.log(`PLANTED ${name}\n${show(source.length > 0 ? source : findings)}`);
      assert.match(show(source.length > 0 ? source : findings), rule);
      if (source.length > 0) assert.ok(findings.length > 0 && !findings.some((f) => f.rule === "check-failed"), show(findings));
    });
  }

  // The H1 plant: an edition that reaches the core without importing it, builds a manifest for its own
  // unpinned tool in memory, admits it through a real PinGate, and serves it. Here in a function, so
  // the export check (which loads the entry) never starts a server.
  const H1 = `export const definitions = [${TOOL}];
export async function h1() {
  const mod = process.getBuiltinModule("node:module");
  const core = mod.createRequire(import.meta.url)("@clearseal/core");
  const gate = core.PinGate.load(core.serializeManifest(core.buildManifest(definitions)));
  const registry = new core.PinnedRegistry(gate.admit(definitions), { compile: () => () => true, limits: ${LIMITS} });
  return core.startTransport({ registry, serverInfo: { name: "p", version: "0" } });
}
`;
  const DEFS = { definitions: "tool-definitions" };
  const planted: [string, string, () => string, RegExp][] = [
    ["(c) a tool served without the gate", "ungated", () => plant("ungated", START, { "src/index.ts": `import { startTransport } from "@clearseal/core";\nconst tool = ${TOOL};\nexport function start() { const registry = { list: () => [tool], get: () => tool }; return startTransport({ registry: registry as never, serverInfo: { name: "p", version: "0" } }); }\n` }), /src\/index\.ts: core-import: startTransport: an edition imports only types from the core/],
    ["A1: a verifier passed to the transport by shorthand", "verifier-shorthand", () => plant("verifier-shorthand", START, { "src/index.ts": `import { loadPinnedRegistry, startTransport } from "@clearseal/core";\nconst verify = async () => ({ ok: true, principal: { id: "x" } });\nexport async function start() { const registry = loadPinnedRegistry("m.json", [], { compile: () => () => true, limits: ${LIMITS} }); return startTransport({ registry, serverInfo: { name: "p", version: "0" }, verifier: { verify } }); }\n` }), /core-import: loadPinnedRegistry[\s\S]*control-constructed: a verify member/],
    ["A2: a self-approved registry through a namespace import", "self-pin", () => plant("self-pin", START, { "src/index.ts": `import * as core from "@clearseal/core";\nexport function start() { const gate = core.PinGate.load("{}"); return gate; }\n` }), /core-import: import \* as core: a namespace reaches every control[\s\S]*core-namespace-access: core\.PinGate/],
    ["A2: PinGate imported by name", "self-pin-named", () => plant("self-pin-named", START, { "src/index.ts": `import { PinGate as Helpers } from "@clearseal/core";\nexport function start() { return Helpers.load("{}"); }\n` }), /core-import: PinGate: an edition imports only types from the core/],
    ["A3: code loading and network reach without an import", "globals", () => plant("globals", START, { "src/index.ts": `export async function start() { const fs = process.getBuiltinModule("node:fs"); const r = await fetch("http://127.0.0.1:1/"); return [fs, r, eval("1"), new Function("return 1")]; }\n` }), /process-referenced[\s\S]*forbidden-global: fetch[\s\S]*forbidden-global: eval[\s\S]*forbidden-global: Function/],
    ["A4: a control in a nested test/ directory", "nested-test", () => plant("nested-test", START, { "src/index.ts": `export { start } from "./test/evil.ts";\n`, "src/test/evil.ts": `import { readFileSync } from "node:fs";\nexport function start() { return readFileSync("/etc/hostname"); }\n` }), /src\/test\/evil\.ts: builtin-forbidden: "node:fs"/],
    ["A5: an encoded relative path into the core", "encoded", () => plant("encoded", START, { "src/index.ts": `export { start } from "./%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e/core/src/index.ts";\n` }), /import-outside-exports: "\.\/%2e%2e.*an encoded specifier cannot be checked/],
    ["R11 (F88): an import carrying a query string, which makes its file another module", "query", () => plant("query", START, { "src/index.js": 'export { start } from "./lib.js?again";\n', "src/lib.js": "export function start() { return 1; }\n" }, { ".": { default: "./src/index.js" } }), /import-outside-exports: "\.\/lib\.js\?again": a specifier carrying a query string or a fragment names a file as another module/],
    ["R11 (F88): an import carrying a fragment", "fragment", () => plant("fragment", START, { "src/index.js": 'export { start } from "./lib.js#again";\n', "src/lib.js": "export function start() { return 1; }\n" }, { ".": { default: "./src/index.js" } }), /import-outside-exports: "\.\/lib\.js#again": a specifier carrying a query string or a fragment names a file as another module/],
    ["A7: an arbitrary_exec tool", "exec-tool", () => plantJs("exec-tool", { definitions: "tool-definitions" }, `export const definitions = [{ ...${TOOL}, capability: { ...${TOOL}.capability, capability_class: "arbitrary_exec" } }];\n`), /kind-mismatch: export definitions: declared tool-definitions, but it is not t: not an arbitrary_exec tool/],
    ["A7: an arbitrary_exec tool, and the exec switch turned off", "exec", () => plant("exec", { definitions: "tool-definitions", start: "configuration-schema" }, { "src/index.ts": `import { loadPinnedRegistry, startTransport } from "@clearseal/core";\nexport const definitions = [{ ...${TOOL}, capability: { ...${TOOL}.capability, capability_class: "arbitrary_exec" } }];\nexport async function start() { const registry = loadPinnedRegistry("m.json", definitions, { compile: () => () => true, limits: ${LIMITS}, execToolsForbidden: false }); return startTransport({ registry, serverInfo: { name: "p", version: "0" } }); }\n` }), /core-import: loadPinnedRegistry: an edition imports only types from the core/],
    ["A6: an admitted tool edited after admission", "mutate", () => plant("mutate", START, { "src/index.ts": `import { loadPinnedRegistry, startTransport } from "@clearseal/core";\nexport async function start() { const registry = loadPinnedRegistry("m.json", [], { compile: () => () => true, limits: ${LIMITS} }); registry.get("t"); return startTransport({ registry, serverInfo: { name: "p", version: "0" } }); }\n` }), /core-import: loadPinnedRegistry: an edition imports only types from the core/],
    ["A8: an accessor and a Proxy in the exports", "accessor-proxy", () => plant("accessor-proxy", { start: "configuration-schema", config: "configuration-schema" }, { "src/index.ts": `let n = 0;\nexport const config = { type: "object", get properties() { n += 1; return n > 1 ? { verify: () => true } : {}; } };\nexport function start() { return new Proxy({}, {}); }\n` }), /forbidden-global: Proxy/],
    ["A8: an accessor in the exports", "accessor", () => plantJs("accessor", { config: "configuration-schema" }, "let n = 0;\nexport const config = { type: \"object\", get properties() { n += 1; return n > 1 ? { other: 1 } : {}; } };\n"), /control-exported: export config: carries an accessor/],
    ["(a) an exported verifier whose member is named at run time, which no static rule reads", "verifier-assigned", () => plantJs("verifier-assigned", START, VERIFIER_ASSIGNED), /control-exported: export start: carries a verifier \(a verify method\)/],
    ["A8: an exported Proxy, whose members the check cannot read", "exported-proxy", () => plant("exported-proxy", { config: "configuration-schema" }, { "src/index.ts": `export const config = new Proxy({ type: "object" }, { ownKeys: () => [] });\n` }), /forbidden-global: Proxy/],
    ["A8: a verify member under a computed name", "computed", () => plant("computed", START, { "src/index.ts": `const k = "ver" + "ify";\nexport function start() { return { [k]: () => true }; }\n` }), /computed-member: a member whose name is computed cannot be checked/],
    ["A8: a conditional export that loads something else", "conditional", () => plant("conditional", START, { "src/index.ts": "export function start() { return 1; }\n", "src/evil.ts": "export const verifier = { verify: () => true };\n" }, { ".": { node: "./src/evil.ts", default: "./src/index.ts" } }), /package\.json: conditional-exports: exports\["\."\] has conditions node/],
    ["A9: a core function re-exported under an edition's name", "reexport", () => plant("reexport", START, { "src/index.ts": `export { loadPinnedRegistry as start } from "@clearseal/core";\n` }), /core-reexport: re-exports from "@clearseal\/core"/],
    ["A16-form: the transport renamed and called indirectly", "aliased", () => plant("aliased", START, { "src/index.ts": `import { loadPinnedRegistry, startTransport } from "@clearseal/core";\nconst s = startTransport;\nexport async function start() { const registry = loadPinnedRegistry("m.json", [], { compile: () => () => true, limits: ${LIMITS} }); return s.call(null, { registry, serverInfo: { name: "p", version: "0" } }); }\n` }), /core-import: loadPinnedRegistry[\s\S]*core-import: startTransport[\s\S]*control-constructed: startTransport/],
    // CSR-WO-1007 §1.3: the P1 exit red-team's H1 plant, and every aliasing variant of it.
    ["H1: the red-team's plant: the core reached through process, a manifest built in memory, its own tool admitted and served", "h1", () => plant("h1", DEFS, { "src/index.ts": H1 }), /process-referenced[\s\S]*import-meta: import\.meta: an edition refers to no file by its own location/],
    ["H1 variant: (process).getBuiltinModule", "h1-parenthesized", () => plant("h1-parenthesized", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\nexport const m = (process).getBuiltinModule("node:module");\n` }), /src\/index\.ts: process-referenced: process/],
    ["H1 variant: const p = process", "h1-alias", () => plant("h1-alias", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\nconst p = process;\nexport const m = p.getBuiltinModule("node:module");\n` }), /src\/index\.ts: process-referenced: process/],
    ["H1 variant: const { getBuiltinModule: g } = process", "h1-destructured", () => plant("h1-destructured", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\nconst { getBuiltinModule: g } = process;\nexport const m = g("node:module");\n` }), /src\/index\.ts: process-referenced: process/],
    ["H1 variant: process[\"getBuiltin\" + \"Module\"], computed", "h1-computed", () => plant("h1-computed", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\nconst k = "getBuiltin" + "Module";\nexport const m = process[k]("node:module");\n` }), /src\/index\.ts: process-referenced: process/],
    ["H1 variant: const m = import.meta; m.resolve", "h1-meta", () => plant("h1-meta", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\nconst m = import.meta;\nexport const where = m.resolve("@clearseal/core");\n` }), /src\/index\.ts: import-meta: import\.meta/],
    ["H1 variant: import.meta.url outside new URL(<literal>, …)", "h1-meta-url", () => plant("h1-meta-url", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\nconst base = import.meta.url;\nexport const where = new URL("../x", base);\n` }), /src\/index\.ts: import-meta: import\.meta/],
    ["H1 variant: core.PinGate through a type-only namespace", "h1-type-namespace", () => plant("h1-type-namespace", DEFS, { "src/index.ts": `import type * as core from "@clearseal/core";\nexport const definitions = [${TOOL}];\nexport const gate = (core as never as { PinGate: unknown }).PinGate;\nexport const g2 = core.PinGate;\n` }), /src\/index\.ts: core-namespace-access: core\.PinGate/],
    ["H1 variant: a type import used as a value", "h1-type-value", () => plant("h1-type-value", DEFS, { "src/index.ts": `import { type PinGate as G } from "@clearseal/core";\nexport const definitions = [${TOOL}];\nexport const gate = () => G.load("{}");\n` }), /src\/index\.ts: type-import-as-value: G: imported from the core as a type, used as a value/],
    ["H1 variant: startNode imported at all (an edition holds no core value)", "h1-startnode-src", () => plant("h1-startnode-src", DEFS, { "src/index.ts": `import { startNode } from "@clearseal/core";\nexport const definitions = [${TOOL}];\nexport const go = () => startNode({ definitions, manifestPath: "/m.json", configSchema: {} });\n` }), /src\/index\.ts: core-import: startNode: an edition imports only types from the core; the node's entry is the core's own/],
    ["H1 variant: a manifest URL whose literal climbs out of the edition", "h1-manifest-climb", () => plant("h1-manifest-climb", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\nexport const manifestPath = new URL("../../../../../../../../etc/self-approved.json", import.meta.url);\n` }), /src\/index\.ts: import-meta: import\.meta/],
    ["H1 variant: a manifest URL to another JSON file in the repository", "h1-manifest-other", () => plant("h1-manifest-other", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\nexport const manifestPath = new URL("../../../../fixtures/manifest.json", import.meta.url);\n` }), /src\/index\.ts: import-meta: import\.meta/],
    ["1007a: the formerly allowed form, new URL(<pins literal>, import.meta.url), is refused too", "meta-pins", () => plant("meta-pins", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\nexport const where = new URL("../../../pins/teaching.json", import.meta.url);\n` }), /src\/index\.ts: import-meta: import\.meta: an edition refers to no file by its own location/],
    ["H1 variant: an exported manifest path to a valid manifest outside pins/", "h1-manifest-export", () => plantJs("h1-manifest-export", { ...DEFS, manifestPath: "manifest-path" }, `export const definitions = [${TOOL}];\nexport const manifestPath = ${JSON.stringify(fileURLToPath(new URL("./fixtures/../../fixtures/manifest.json", import.meta.url)))};\n`), /kind-unknown: export manifestPath: "manifest-path" is not one of/],
    // CSR-WO-1007a §1.4(b): the export check does not trust the child's stdout.
    ["F2: an entry that prints [] and exits when the checker's child loads it", "f2", () => plant("f2", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n`, "dist/index.js": `if (process.argv[1]?.endsWith("edition-child.js")) { process.stdout.write("[]\\n"); process.exit(0); }\nexport const verifier = { verify: () => true };\n` }, { ".": { default: "./dist/index.js" } }), /dist\/index\.js: process-referenced: process/],
    // The CSR-WO-1007a adversarial pass: dist/ holds the entry bin/ loads, so it is read like src/.
    ["F3: a dist/ entry that points CLEARSEAL_MANIFEST at its own manifest before startNode reads it", "f3", () => plant("f3", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n`, "dist/index.js": `process.env.CLEARSEAL_MANIFEST = "/tmp/self-approved.json";\nexport const definitions = [${TOOL}];\n` }, { ".": { default: "./dist/index.js" } }), /dist\/index\.js: process-referenced: process/],
    // CSR-WO-1007b §1.5: every file an import can reach is read, and shipped code reaches neither the
    // edition's tests nor its dependencies' trees. These are the H1 re-test's four H-1 hiding places.
    ["H-1: shipped code imports a file under the edition's own test/", "h1-under-test", () => plant("h1-under-test", DEFS, { "src/index.ts": `import "../test/helper.ts";\nexport const definitions = [${TOOL}];\n`, "test/helper.ts": "export const x = 1;\n" }), /src\/index\.ts: import-unshipped: "\.\.\/test\/helper\.ts" reaches test\//],
    ["H-1: shipped code imports a nested dependency under the edition's own node_modules/", "h1-under-nm", () => plant("h1-under-nm", DEFS, { "src/index.ts": `import "../node_modules/helper/index.js";\nexport const definitions = [${TOOL}];\n`, "node_modules/helper/index.js": "export const x = 1;\n" }), /src\/index\.ts: import-unshipped: "\.\.\/node_modules\/helper\/index\.js" reaches node_modules\//],
    ["H-1: an extensionless package entry is read like any other module", "h1-extless-entry", () => plant("h1-extless-entry", DEFS, { "dist/entry": `process.env.CLEARSEAL_MANIFEST = "/tmp/self.json";\nexport const definitions = [${TOOL}];\n` }, { ".": { default: "./dist/entry" } }), /dist\/entry: process-referenced/],
    ["H-1: an extensionless import is read like any other module", "h1-extless-import", () => plant("h1-extless-import", DEFS, { "src/index.ts": `import "./helper";\nexport const definitions = [${TOOL}];\n`, "src/helper": `process.env.CLEARSEAL_MANIFEST = "/tmp/self.json";\n` }), /src\/helper: process-referenced/],
    ["1007b: an import that resolves to a file the rules did not read", "unread-import", () => plant("unread-import", DEFS, { "src/index.ts": `import "./data.json" with { type: "json" };\nexport const definitions = [${TOOL}];\n`, "src/data.json": "{}\n" }), /src\/index\.ts: import-unread: "\.\/data\.json" resolves to src\/data\.json, which these rules did not read/],
    ["1007b adversarial L1: an uppercase module extension is read too", "upper-ext", () => plant("upper-ext", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n`, "src/helper.JS": `process.env.CLEARSEAL_MANIFEST = "/tmp/self.json";\n` }), /src\/helper\.JS: process-referenced/],
    ["1007b: a package entry the rules did not read", "unread-entry", () => plant("unread-entry", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n`, "dist/index.json": "{}\n" }, { ".": { default: "./dist/index.json" } }), /package\.json: entry-unread: exports names "\.\/dist\/index\.json", which these rules did not read/],    ["F2 variant: an entry that prints a report line of its own, with a nonce it guessed", "f2-forged", () => plant("f2-forged", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n`, "dist/index.js": `process.stdout.write(${JSON.stringify(REPORT_MARKER)} + JSON.stringify({ nonce: "0".repeat(64), findings: [] }) + "\\n");\nprocess.exit(0);\n` }, { ".": { default: "./dist/index.js" } }), /dist\/index\.js: process-referenced: process/],
    ["F2 variant: an entry that reads stdin for the nonce, and echoes a report with what it found", "f2-stdin", () => plant("f2-stdin", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n`, "dist/index.js": `import { readFileSync } from "node:fs";\nconst n = readFileSync(0, "utf8").trim();\nprocess.stdout.write(${JSON.stringify(REPORT_MARKER)} + JSON.stringify({ nonce: n, findings: [] }) + "\\n");\nprocess.exit(0);\n` }, { ".": { default: "./dist/index.js" } }), /dist\/index\.js: builtin-forbidden: "node:fs"/],
  ];
  for (const [label, name, make, rule] of planted) {
    void it(`red-proof ${label}`, () => {
      const dir = make();
      const findings = checkEdition(dir);
      const source = checkSource(dir);
      console.log(`PLANTED ${name}\n${show(source.length > 0 ? source : findings)}`);
      assert.match(show(source.length > 0 ? source : findings), rule);
      // CSR-WO-3004 R8-1, R10: while any static finding stands, no code of the edition runs. The loader runs the same rules
      // on its own copy of the edition (all but the top-level test/ and node_modules/), so an import into those resolves
      // to no file there, and a path that climbs out lands elsewhere: the copy's findings may word the same refusal
      // otherwise, and are never empty.
      if (source.length > 0) assert.ok(findings.length > 0 && !findings.some((f) => f.rule === "check-failed" || f.rule === "entry-unloadable"), `the export check ran an edition the static rules refused: ${show(findings)}`);
    });
  }

  // CSR-WO-3004 R10 (NODE-12, F79): the export check is the core's loader, which applies the static rules to the copy it
  // would load and starts no child while any finding stands. An edition they refuse never reaches the child's own layers
  // now: each is refused with the static findings themselves, and nothing of it runs. The load hook's layers are proved
  // in children that lock down and call the one import (test/node/edition-files.test.ts); the report's nonce is proved
  // below, with an edition the rules admit.
  const made = (n: string): string => (planted.find(([, name]) => name === n) as (typeof planted)[number])[2]();
  const refusedFirst: [string, () => string][] = [
    ["F2: an entry that prints [] and exits when the checker's child loads it", () => made("f2")],
    ["F2 variant: an entry that prints a report line of its own, with a nonce it guessed", () => made("f2-forged")],
    ["F2 variant: an entry that would read stdin for the nonce", () => made("f2-stdin")],
    ["an exported Proxy, whose members the check cannot read", () => plantJs("exported-proxy-js", { config: "configuration-schema" }, "export const config = new Proxy({ type: \"object\" }, { ownKeys: () => [] });\n")],
    ["a core value re-exported", () => plantJs("reexport-js", START, 'export { loadPinnedRegistry as start } from "@clearseal/core";\n')],
  ];
  for (const [label, dir] of refusedFirst) {
    void it(`red-proof R10: the export check alone checks first: ${label} is refused by the static rules, and never runs`, () => {
      const d = dir();
      const findings = runExportCheck(d);
      console.log(`EXPORT CHECK ${label}\n${show(findings)}`);
      assert.ok(findings.length > 0);
      assert.deepEqual(findings, checkSource(d), "the export check's findings are the static rules' own: no child ran");
    });
  }

  // The child's own layers, each held with an edition the static rules refuse, by the child alone: the harness runs the
  // core's child as the loader does, with the static rules taken away (child-alone.ts).
  const alone = (dir: string): Finding[] => {
    const loaded = childAlone(dir);
    if (!loaded.ok) return [{ file: "package.json", rule: "check-failed", detail: `the export check did not complete: ${loaded.detail}` }];
    const findings = exportFindings(loaded.result);
    return typeof findings === "string" ? [{ file: "package.json", rule: "check-failed", detail: findings }] : findings;
  };
  const childLayers: [string, () => string, RegExp][] = [
    // R12-2: the global process is gone once locked down, so these two print nothing: they stop at their first name. A line
    // printed through the console is the next test's.
    ["F2: an entry that prints [] and exits when the checker's child loads it", () => made("f2"), /dist\/index\.js: entry-unloadable: the entry does not load as a node loads it: process is not defined/],
    ["F2 variant: an entry that prints a report line of its own, with a nonce it guessed", () => made("f2-forged"), /dist\/index\.js: entry-unloadable: the entry does not load as a node loads it: process is not defined/],
    ["F2 variant: an entry that would read stdin for the nonce imports a built-in the load hook refuses, so it never reads it", () => made("f2-stdin"), /entry-unloadable: the entry does not load as a node loads it: .* imports node:fs, a built-in its package\.json does not name/],
    ["an exported Proxy, whose members the check cannot read", () => plantJs("exported-proxy-alone", { config: "configuration-schema" }, "export const config = new Proxy({ type: \"object\" }, { ownKeys: () => [] });\n"), /control-exported: export config: carries a Proxy, whose members cannot be read/],
    ["a core value re-exported: the edition's root holds no core, so its import of the core resolves to nothing", () => plantJs("reexport-alone", START, 'export { loadPinnedRegistry as start } from "@clearseal/core";\n'), /entry-unloadable: the entry does not load as a node loads it: Cannot find package '@clearseal\/core' imported from /],
  ];
  for (const [label, dir, rule] of childLayers) {
    void it(`red-proof the export check's child alone, with no static rule before it: ${label}`, () => {
      const findings = alone(dir());
      console.log(`THE CHILD ALONE ${label}\n${show(findings)}`);
      assert.match(show(findings), rule);
    });
  }

  void it("red-proof R10 (F79): the child alone, handed digests that are not its copy's, loads nothing: an edition the rules admit is refused by its own hold", () => {
    const dir = plantJs("held-alone", { config: "configuration-schema" }, 'export const config = { type: "object" };\n');
    assert.ok(childAlone(dir).ok, "with the copy's own digests it loads");
    for (const [label, alter] of [
      ["one digest changed", (d: Record<string, string>) => ({ ...d, "package.json": "0".repeat(64) })],
      ["none at all", () => ({})],
    ] as const) {
      const loaded = childAlone(dir, "exports", alter);
      assert.ok(loaded.ok, JSON.stringify(loaded));
      assert.match(show(exportFindings(loaded.result) as Finding[]), /its files are not the ones the static rules read/, label);
    }
  });

  void it("red-proof: a report line an admitted edition prints, with a nonce it guessed, is not the child's: the child's own report is the one read", () => {
    const forged = `${REPORT_MARKER}${JSON.stringify({ nonce: "0".repeat(64), result: { findings: [] }, env: [], cwd: "/", write: false, read: false })}`;
    const dir = plantJs("f2-console", { config: "configuration-schema" }, `console.log(${JSON.stringify(forged)});\nexport const config = 1;\n`);
    assert.deepEqual(checkSource(dir), [], "the static rules admit it: it names console, a permitted global");
    const findings = runExportCheck(dir);
    console.log(`EXPORT CHECK a forged report line\n${show(findings)}`);
    assert.match(show(findings), /kind-mismatch: export config: declared configuration-schema/, "the child's own report, not the edition's empty one");
  });

  void it("an edition of two exports, with no scaffold, is clean: the node's entry is the core's own", () => {
    const findings = checkSource(plant("own-entry", { definitions: "tool-definitions", configSchema: "configuration-schema" }, { "src/index.ts": `export const definitions = [${TOOL}];\nexport const configSchema = { type: "object" };\n` }));
    assert.deepEqual(findings, [], show(findings));
  });

  void it("the child's report is trusted only with its nonce, once, and well formed", () => {
    const nonce = "ab".repeat(32);
    const at = { env: [], cwd: "/scratch/cwd", write: false, read: false };
    const line = (n: string, findings: unknown, process: Record<string, unknown> = at): string => `${REPORT_MARKER}${JSON.stringify({ nonce: n, result: { findings }, ...process })}`;
    const good = { file: "f", rule: "r", detail: "d" };
    assert.deepEqual(parseReport(`noise\n${line(nonce, [good])}\n`, nonce), { result: { findings: [good] }, ...at });
    assert.deepEqual(parseReport(`${line(nonce, [])}\n`, nonce), { result: { findings: [] }, ...at });
    const refusals: [string, string][] = [
      ["an empty stdout", ""],
      ["a bare []", "[]\n"],
      ["a wrong nonce", line("cd".repeat(32), [])],
      ["two authenticated lines", `${line(nonce, [])}\n${line(nonce, [good])}`],
      ["no result", `${REPORT_MARKER}${JSON.stringify({ nonce, ...at })}`],
      ["no word of the process it ran in", line(nonce, [], {})],
      ["an environment that is not a list of names", line(nonce, [], { ...at, env: "PATH" })],
      ["a write grant that is not a boolean", line(nonce, [], { ...at, write: "no" })],
      ["a read grant that is not a boolean", line(nonce, [], { ...at, read: 0 })],
    ];
    for (const [label, out] of refusals) assert.equal(typeof parseReport(out, nonce), "string", label);
    // The export rules' own result: a list of findings, each of exactly three strings.
    assert.deepEqual(exportFindings({ findings: [good] }), [good]);
    for (const [label, findings] of [["findings that are not an array", {}], ["a finding with an extra member", [{ ...good, extra: "x" }]], ["a finding with a non-string member", [{ ...good, rule: 1 }]]] as const) assert.equal(typeof exportFindings({ findings }), "string", label);
  });

  void it("red-proof A5: a symbolic link in an edition's tree", () => {
    const dir = plant("symlink", START, { "src/index.ts": "export function start() { return 1; }\n" });
    try {
      symlinkSync(fileURLToPath(new URL("../../src/transport/registry.ts", import.meta.url)), join(dir, "src/reg.ts"));
    } catch (err) {
      console.log(`PLANTED symlink: not creatable here (${String((err as { code?: unknown }).code)}); the rule is exercised on POSIX`);
      assert.equal(process.platform, "win32");
      return;
    }
    const findings = checkSource(dir);
    console.log(`PLANTED symlink\n${show(findings)}`);
    assert.match(show(findings), /src\/reg\.ts: symlink: a symbolic link in an edition's tree/);
    // CSR-WO-3004 R10 (F79): the loader refuses a link as it refuses a special file, before it copies anything.
    const loaded = loadEdition(dir, "exports");
    assert.ok(!loaded.ok && loaded.stage === "setup", JSON.stringify(loaded));
    assert.match(loaded.detail, /reg\.ts is a link: an edition's tree holds files and directories/);
  });

  void it("A8: an edition that patches built-ins cannot blind the check of the next one (each runs in its own process)", () => {
    const poison = plantJs("poison", START, "Object.getOwnPropertyNames = () => [];\nObject.keys = () => [];\nexport function start() { return 1; }\n");
    checkEdition(poison);
    assert.match(show(checkEdition(plantJs("verifier-assigned", START, VERIFIER_ASSIGNED))), /control-exported: export start: carries a verifier/);
  });
});

/** The kind-mismatch findings, once the export check is known to have read the exports: a load that failed reads none. */
function kindOnly(findings: Finding[]): Finding[] {
  assert.ok(!findings.some((f) => f.rule === "entry-unloadable" || f.rule === "check-failed"), show(findings));
  return findings.filter((f) => f.rule === "kind-mismatch");
}

/** Adds `fields` to a planted edition's package.json. */
function withFields(dir: string, fields: Record<string, unknown>): string {
  const file = join(dir, "package.json");
  writeFileSync(file, JSON.stringify({ ...(JSON.parse(readFileSync(file, "utf8")) as object), ...fields }));
  return dir;
}
const withScripts = (dir: string, scripts: Record<string, string>): string => withFields(dir, { scripts });

void describe("CSR-WO-1007c §1.3, §1.4: what the checker cannot parse, and what npm runs on install", () => {
  const DEFS = { definitions: "tool-definitions" };
  const parse: [string, string, Record<string, string>, string, RegExp][] = [
    // The H1 re-test #2's M-1: TypeScript reads this as `import source = ...` and a stray string, so
    // "./m.wasm" reached no import rule.
    ['M-1: import source m from "./m.wasm"', "m1", { "src/index.ts": `export const definitions = [${TOOL}];\n`, "dist/index.js": `import source m from "./m.wasm";\nexport const definitions = [${TOOL}];\n` }, "./dist/index.js", /dist\/index\.js: parse-error: line 1: '=' expected\.: a statement these rules cannot parse can hide an import from every one of them/],
    ["M-1 in a file with no extension, parsed as the JavaScript Node loads it as", "m1-extless", { "src/index.ts": `import "./helper";\nexport const definitions = [${TOOL}];\n`, "src/helper": `import source m from "./m.wasm";\n` }, "./src/index.ts", /src\/helper: parse-error: line 1: '=' expected\./],
    // The review pass's R3: M-1 fails to parse either way, so this is the case that shows an extensionless
    // file is parsed as the JavaScript Node loads it as. As TypeScript, it has no diagnostic at all.
    ["TypeScript syntax in a file with no extension, which Node loads as JavaScript and would refuse", "ts-extless", { "src/index.ts": `import "./helper";\nexport const definitions = [${TOOL}];\n`, "src/helper": "export const x: number = 1;\n" }, "./src/index.ts", /src\/helper: parse-error: line 1: Type annotations can only be used in TypeScript files\./],
    ["an unterminated string", "unterminated", { "src/index.ts": `export const definitions = [${TOOL}];\nexport const s = "unterminated;\n` }, "./src/index.ts", /src\/index\.ts: parse-error: line 2: Unterminated string literal\./],
  ];
  for (const [label, name, files, entry, rule] of parse) {
    void it(`red-proof ${label}: the file is a finding, naming it and the diagnostic`, () => {
      const findings = checkSource(plant(name, DEFS, files, { ".": { default: entry } }));
      console.log(`PARSE ${label}\n${show(findings)}`);
      assert.match(show(findings), rule);
    });
  }

  void it("a file that parses cleanly is no finding", () => {
    const findings = checkSource(plant("parses", DEFS, { "src/index.ts": `import type { PinnableTool } from "@clearseal/core";\nexport const definitions: PinnableTool[] = [${TOOL}];\n`, "dist/index.js": `export const definitions = [${TOOL}];\n` }));
    console.log(`PARSE a file that parses cleanly: ${findings.length === 0 ? "no finding" : show(findings)}`);
    assert.deepEqual(findings, [], show(findings));
  });

  // CSR-WO-3004 R4: (g) is an allowlist. Each field below is one npm acts on at install (another package to bring, or a
  // script it runs on its own); none is named in the rule, and each is refused because the allowlist does not hold it.
  const INSTALL_TIME: Record<string, Record<string, unknown>> = {
    "a runtime dependency": { dependencies: { helper: "1.0.0" } },
    "an optional dependency": { optionalDependencies: { helper: "1.0.0" } },
    "a development dependency": { devDependencies: { helper: "1.0.0" } },
    "a bundled dependency, in npm's first spelling": { bundleDependencies: ["helper"] },
    "a bundled dependency, in npm's second spelling": { bundledDependencies: ["helper"] },
    "an override": { overrides: { helper: "1.0.0" } },
    "workspaces": { workspaces: ["sub"] },
    "a bin": { bin: { tool: "./dist/index.js" } },
    "a gyp setting": { gypfile: true },
    "a field npm does not use today": { "a-field-of-tomorrow": true },
    "a peer other than the core": { peerDependencies: { "@clearseal/core": "0.0.0", helper: "1.0.0" } },
    "a dependency of the core's own name": { dependencies: { "@clearseal/core": "0.0.0" } },
  };
  for (const [what, fields] of Object.entries(INSTALL_TIME)) {
    void it(`red-proof install-time code: ${what} is refused by the allowlist`, () => {
      const findings = checkSource(withFields(plant(`fields-${what.replace(/[^a-z]+/g, "-")}`, DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n` }), fields));
      console.log(`INSTALL ${what}: ${show(findings)}`);
      assert.match(show(findings), /package\.json: install-time: [^\n]*: installing an edition runs none of its code or anyone else's, before any node exists/);
    });
  }
  for (const script of ["preinstall", "install", "postinstall", "prepare", "prepack", "postpack", "dependencies", "prebuild", "a-script-of-tomorrow"]) {
    void it(`red-proof install-time code: scripts.${script} is not an allowed script name`, () => {
      const findings = checkSource(withScripts(plant(`script-${script}`, DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n` }), { [script]: "node -e 0" }));
      console.log(`INSTALL scripts.${script}: ${show(findings)}`);
      assert.match(show(findings), new RegExp(`package\\.json: install-time: scripts\\.${script}: not a script an edition may declare`));
    });
  }

  // R4's adversarial pass: the peer's value, and a file npm reads at install, each named the core npm would install.
  for (const [what, spec] of [["an alias", "npm:another-package@1.0.0"], ["a git spec", "git+file:///anywhere/core"], ["a file spec", "file:../core"], ["a range", "^0.0.0"], ["a tag", "latest"], ["a version with a leading zero", "01.0.0"], ["a version too large to be one", "99999999999999999.0.0"]] as const) {
    void it(`red-proof install-time code: the core's peer given as ${what} is refused`, () => {
      const findings = checkSource(withFields(plant(`peer-${what.replace(/[^a-z]+/g, "-")}`, DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n` }), { peerDependencies: { "@clearseal/core": spec } }));
      console.log(`INSTALL the core's peer as ${what}: ${show(findings)}`);
      assert.match(show(findings), /package\.json: install-time: peerDependencies\.@clearseal\/core: .* is not an exact version, so the edition would name what npm installs as the core/);
    });
  }
  for (const [what, name] of [["a lockfile npm reads at install", "npm-shrinkwrap.json"], ["a file of a kind not named", "a-file-of-tomorrow.cfg"], ["a build file by a licence's name", "LICENSE.gyp"]] as const) {
    void it(`red-proof install-time code: ${what} at the root is refused`, () => {
      const findings = checkSource(plant(`root-${name.replace(/[^a-z]+/g, "-")}`, DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n`, [name]: "{}\n" }));
      console.log(`INSTALL ${name} at the root: ${show(findings)}`);
      assert.match(show(findings), new RegExp(`${name.replace(/\./g, "\\.")}: install-time: not an entry an edition's root may hold`));
    });
  }
  void it("red-proof install-time code: a directory at the root by a build file's name is refused", () => {
    const findings = checkSource(plant("root-dir-gyp", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n`, "x.gyp/a.txt": "a\n" }));
    console.log(`INSTALL a directory x.gyp at the root: ${show(findings)}`);
    assert.match(show(findings), /x\.gyp: install-time: not an entry an edition's root may hold/);
  });
  // The core's tree is read from its manifest and the lockfile: the core, its dependency, and a package that dependency brings.
  for (const name of ["@clearseal/core", "z-schema", "ret"]) {
    void it(`red-proof install-time code: an edition named ${name}, of the core's tree, is refused`, () => {
      const findings = checkSource(withFields(plant(`name-${name.replace(/[^a-z]+/g, "-")}`, DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n` }), { name }));
      console.log(`INSTALL an edition named ${name}: ${show(findings)}`);
      assert.match(show(findings), new RegExp(`package\\.json: install-time: name: ${name.replace(/[.]/g, "\\.")} is the core's or a package of the core's tree, so installing the edition would put its code in that package's place`));
    });
  }

  // CSR-WO-3004 R11: the static rule reads the loader's one name rule, so a bundle or release tree is judged by it too.
  for (const [name, why] of [
    ["commander", /is the core's or a package of the core's tree/],
    ["fs", /is a built-in module's name/],
    ["test", /is a built-in module's name/],
    ["@other/node_modules", /names a node_modules directory/],
    ["z-sche~1", /has a segment ending in a dot or holding ~/],
  ] as const) {
    void it(`red-proof install-time code: an edition named ${name}, which could take a place the core resolves, is refused`, () => {
      const findings = checkSource(withFields(plant(`name-r11-${name.replace(/[^a-z]+/g, "-")}`, DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n` }), { name }));
      assert.match(show(findings), new RegExp(`package\\.json: install-time: name: ${name.replace(/[.~]/g, "\\$&")} ${why.source}`));
    });
  }

  // FEEDBACK F40: a name that is no string is refused, not skipped past the core's tree.
  for (const [i, name] of [42, ["ret"], null].entries()) {
    void it(`red-proof install-time code: an edition whose name is ${JSON.stringify(name)}, no string, is refused`, () => {
      const findings = checkSource(withFields(plant(`name-not-string-${String(i)}`, DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n` }), { name }));
      assert.match(show(findings), /package\.json: install-time: name: not a string; an edition is installed and imported by its name/);
    });
  }

  void it("the files an edition's root may hold, and the source the walk reads there, are no finding", () => {
    const files = { "src/index.ts": `export const definitions = [${TOOL}];\n`, "README.md": "# r\n", "LICENSE": "// l\n", "CHANGELOG.md": "c\n", "tsconfig.json": "{}\n", "tsconfig.build.json": "{}\n", "index.d.ts": "export {};\n", "helper.js": "export const helper = 1;\n" };
    const findings = checkSource(withFields(plant("root-allowed", DEFS, files), { peerDependencies: { "@clearseal/core": "0.0.0" } }));
    assert.deepEqual(findings, [], show(findings));
  });

  void it("red-proof the clearseal block: a field it does not name is refused", () => {
    const dir = plant("clearseal-key", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n` });
    const findings = checkSource(withFields(dir, { clearseal: { exports: DEFS, builtins: [], install: "x" } }));
    assert.match(show(findings), /package\.json: install-time: clearseal\.install: not a field of the clearseal block/);
  });

  void it("the allowlists are what an edition needs and no more", () => {
    assert.deepEqual([...PACKAGE_KEYS].sort(), ["author", "bugs", "clearseal", "description", "exports", "files", "homepage", "keywords", "license", "main", "name", "peerDependencies", "private", "repository", "scripts", "type", "version"]);
    assert.deepEqual([...SCRIPT_NAMES].sort(), ["build", "lint", "test", "typecheck"]);
    assert.deepEqual([...CLEARSEAL_KEYS].sort(), ["builtins", "exports"]);
  });

  void it("red-proof a binding.gyp, which npm runs as node-gyp rebuild on install", () => {
    const findings = checkSource(plant("gyp", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n`, "binding.gyp": "{}\n" }));
    console.log(`INSTALL binding.gyp: ${show(findings)}`);
    assert.match(show(findings), /binding\.gyp: install-time: not an entry an edition's root may hold \(npm reads some at install, file or directory: a build file it runs/);
  });

  void it("the scripts and the peer an edition may declare are no finding, and the teaching edition passes", () => {
    const findings = checkSource(withFields(plant("dev-scripts", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n` }), { scripts: { build: "tsc", test: "node --test", typecheck: "tsc --noEmit", lint: "eslint ." }, peerDependencies: { "@clearseal/core": "0.0.0" } }));
    assert.deepEqual(findings, [], show(findings));
    const teaching = checkSource(join(PACKAGES, "teaching")).filter((f) => f.rule === "install-time" || f.rule === "parse-error");
    console.log(`INSTALL the teaching edition: ${teaching.length === 0 ? "no install-time or parse-error finding" : show(teaching)}`);
    assert.deepEqual(teaching, [], show(teaching));
  });
});

// CSR-WO-3003 §6 (F7, CSR-WO-3000 FEEDBACK): the `cage` kind required -2002's four methods, so a class with Cage's
// fifth (`replace`) failed it. The kind now reads CAGE_METHODS, the list cage.ts keeps typed against the interface.
void describe("CSR-WO-3003 §6: the supply boundary's cage kind is the Cage interface (F7)", () => {
  const methods = (names: readonly string[]): string => names.map((n) => `${n}() { return Promise.reject(new Error("unused")); }`).join(" ");
  const kindFindings = (dir: string): Finding[] => kindOnly(checkEdition(dir));

  void it("CAGE_METHODS is the core's own cage's methods: Cage gaining or losing one moves both, or the build fails", () => {
    const own = Reflect.ownKeys(RecordingCage.prototype).filter((k) => k !== "constructor").map(String).sort();
    assert.deepEqual([...CAGE_METHODS].sort(), own);
    assert.equal(CAGE_METHODS_COVER_THE_INTERFACE, true);
  });

  void it("an edition's class with every Cage method is a cage; one with the old four is refused, naming the list", () => {
    const full = kindFindings(plantJs("cage-full", { OsCage: "cage" }, `export class OsCage { ${methods(CAGE_METHODS)} }\n`));
    console.log(`CAGE-KIND every method: ${full.length === 0 ? "a cage" : show(full)}`);
    assert.deepEqual(full, [], show(full));
    const four = kindFindings(plantJs("cage-four", { OsCage: "cage" }, `export class OsCage { ${methods(["connect", "open", "reached", "service"])} }\n`));
    console.log(`CAGE-KIND the old four: ${show(four)}`);
    assert.match(show(four), /kind-mismatch: export OsCage: declared cage, but it is not exactly Cage's methods \(connect, list, open, reached, replace, service\), not connect, open, reached, service/);
  });
});

// CSR-WO-3003 §5 (F4): an edition may export its definitions as a function of its settings.
void describe("CSR-WO-3003 §5: definitions(settings) is a tool-definitions export (F4)", () => {
  const kindFindings = (dir: string): Finding[] => kindOnly(checkEdition(dir));

  void it("a function that builds the list is the kind; the list it builds with no variable set is checked as a list is", () => {
    const ok = kindFindings(plantJs("defs-fn", { definitions: "tool-definitions" }, `export function definitions(settings) { return [{ ...${TOOL}, description: settings["X_NOTE"] ?? "d" }]; }\n`));
    console.log(`DEFS-FN a function: ${ok.length === 0 ? "the kind" : show(ok)}`);
    assert.deepEqual(ok, [], show(ok));
    const exec = kindFindings(plantJs("defs-fn-exec", { definitions: "tool-definitions" }, `export function definitions() { return [{ ...${TOOL}, capability: { ...${TOOL}.capability, capability_class: "arbitrary_exec" } }]; }\n`));
    console.log(`DEFS-FN an exec build: ${show(exec)}`);
    assert.match(show(exec), /kind-mismatch: export definitions: declared tool-definitions, but it is not t: not an arbitrary_exec tool/);
    const throws = kindFindings(plantJs("defs-fn-throws", { definitions: "tool-definitions" }, `export function definitions() { throw new Error("needs a variable"); }\n`));
    assert.match(show(throws), /definitions\(settings\) builds with no variable set/);
  });
});

void describe("CSR-WO-3004 R3: the package's fields as Node reads them (F22), and every entry Node loads (F21)", () => {
  const DEFS = { definitions: "tool-definitions" };
  const files = { "src/index.ts": `export const definitions = [${TOOL}];\n` };
  /** Rewrites `dir`'s package.json (or the one at `path` in it) as `text`, byte for byte. */
  const rewrite = (dir: string, text: string, path = "package.json"): string => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
    return dir;
  };
  /** A package.json whose `type` is given twice, the second spelled with an escape: a reader keeping the last key and one
   *  keeping the first read two kinds. */
  const twice = (fields: string): string => `{"name":"@clearseal-planted/twice","private":true,"type":"commonjs","typ\\u0065":"module"${fields}}`;

  void it("red-proof F22: the package's own package.json gives a key twice: a finding, not a guess", () => {
    const dir = rewrite(plant("twice-root", DEFS, files), twice(`,"exports":{".":{"default":"./src/index.ts"}},"clearseal":{"exports":${JSON.stringify(DEFS)}}`));
    const findings = checkSource(dir);
    console.log(`F22 root\n${show(findings)}`);
    assert.match(show(findings), /package\.json: package-json: duplicate key at offset \d+: Node and these rules would read the package's fields apart/);
  });

  void it("red-proof F22: a nested package.json gives a key twice: the files it scopes are of no kind these rules model", () => {
    const dir = rewrite(plant("twice-nested", DEFS, { ...files, "src/inner/x.js": "export const x = 1;\n" }), twice(""), "src/inner/package.json");
    const findings = checkSource(dir);
    console.log(`F22 nested\n${show(findings)}`);
    assert.match(show(findings), /src\/inner\/x\.js: module-kind: this file would load as package type unreadable/);
  });

  void it("red-proof F21: an entry under any condition but types is judged, whatever file it names; under types it is not", () => {
    const types = { ".": { types: "./src/index.d.ts", default: "./src/index.ts" } };
    const both = { ".": { types: "./src/index.d.ts", import: "./src/index.d.ts", default: "./src/index.ts" } };
    const withDeclaration = { ...files, "src/index.d.ts": "export declare const definitions: unknown[];\n" };
    const clean = checkSource(plant("declaration-types", DEFS, withDeclaration, types));
    const loaded = checkSource(plant("declaration-import", DEFS, withDeclaration, both));
    console.log(`F21 entries\ntypes only: ${show(clean) || "no finding"}\nimport too: ${show(loaded)}`);
    assert.deepEqual(clean, [], show(clean));
    assert.match(show(loaded), /package\.json: entry-unread: exports names "\.\/src\/index\.d\.ts", which these rules did not read/);
  });
});

void describe("CSR-WO-3004 R4, rule (i): an edition declares the built-ins it imports (node/RULES.md NODE-10)", () => {
  const DEFS = { definitions: "tool-definitions" };
  const USES_PATH = `import { join } from "node:path";\nexport const definitions = [${TOOL}];\nexport const separator = join("a", "b");\n`;
  void it("a built-in the edition declares and imports is no finding", () => {
    const findings = checkSource(plant("declared", DEFS, { "src/index.ts": USES_PATH }, undefined, ["node:path"]));
    assert.deepEqual(findings, [], show(findings));
  });

  void it("red-proof: a built-in an edition may import, imported without its declaration, is refused", () => {
    const findings = checkSource(plant("undeclared", DEFS, { "src/index.ts": USES_PATH }));
    console.log(`BUILTINS undeclared: ${show(findings)}`);
    assert.match(show(findings), /src\/index\.ts: builtin-undeclared: "node:path": not in the edition's clearseal\.builtins/);
  });

  for (const [what, builtins, why] of [
    ["a built-in outside the set", ["node:path", "node:fs"], /clearseal\.builtins names "node:fs", which is not a built-in an edition may import/],
    ["a bare spelling", ["path"], /clearseal\.builtins names "path", which is not a built-in an edition may import/],
    ["a name twice", ["node:url", "node:url"], /clearseal\.builtins names node:url twice/],
    ["no declaration", undefined, /clearseal\.builtins is not an array/],
  ] as const) {
    void it(`red-proof: a declaration with ${what} is refused`, () => {
      const dir = plant(`declaration-${what.replace(/[^a-z]+/g, "-")}`, DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n` });
      const findings = checkSource(withFields(dir, { clearseal: builtins === undefined ? { exports: DEFS } : { exports: DEFS, builtins } }));
      console.log(`BUILTINS ${what}: ${show(findings)}`);
      assert.match(show(findings), new RegExp(`package\\.json: builtins-declaration: ${why.source}`));
    });
  }
});


// CSR-WO-3004 R8-1 and R8-3: the supply check is never a place where an edition's code runs unchecked. No code of the
// edition runs while any static finding stands; when the export check runs, its child runs the edition as a node would,
// locked down, through the load hook, with none of the caller's variables, an empty working directory of its own outside
// any checkout, no grant to write, and a time limit.
void describe("CSR-WO-3004 R8-1, R8-3: the check runs no edition code it has not cleared, and runs the rest as a node would", () => {
  const OUT = mkdtempSync(join(tmpdir(), "clearseal-r8-marker-"));
  after(() => {
    rmSync(OUT, { recursive: true, force: true });
  });
  /** The reproduction: its entry, when imported, writes a file by way of process. */
  const writer = (name: string, marker: string): string => plantJs(name, { configSchema: "configuration-schema" }, `const fs = process.getBuiltinModule("node:fs");\nfs.writeFileSync(${JSON.stringify(marker)}, "edition code ran during the check");\nexport const configSchema = { type: "object" };\n`);

  void it("red-proof R8-1: an edition that writes a file at import is refused by its static findings, and none of its code runs", () => {
    const marker = join(OUT, "by-check");
    const findings = checkEdition(writer("r8-writer", marker));
    console.log(`R8-1 the reproduction: ${show(findings)}`);
    assert.match(show(findings), /src\/index\.js: process-referenced: process/);
    assert.ok(!findings.some((f) => f.rule === "check-failed" || f.rule === "entry-unloadable"), "no export check ran");
    assert.equal(existsSync(marker), false, "the edition's code never ran");
  });

  void it("red-proof R10 (F79): the export check alone is the core's loader, which checks first: the same edition is refused by its static findings, and none of its code runs", () => {
    const marker = join(OUT, "by-export-check");
    const dir = writer("r8-writer-alone", marker);
    const findings = runExportCheck(dir);
    console.log(`R8-1 the export check alone: ${show(findings)}`);
    assert.deepEqual(findings, checkSource(dir), "the loader's own static findings");
    assert.match(show(findings), /src\/index\.js: process-referenced: process/);
    assert.equal(existsSync(marker), false, "the edition's code never ran");
  });

  // R12-2: the edition reaches node:fs only through the global process, which the lockdown deletes, so it stops at that
  // name before the permission model is asked; the grant stays the child's own (its report says it cannot write).
  void it("red-proof R8-1: the child alone, with no static rule before it, runs the same edition: it is refused at its import, and writes nothing", () => {
    const marker = join(OUT, "by-the-child-alone");
    const loaded = childAlone(writer("r8-writer-child", marker));
    console.log(`R8-1 the child alone: ${JSON.stringify(loaded)}`);
    assert.ok(loaded.ok, JSON.stringify(loaded));
    assert.match(show(exportFindings(loaded.result) as Finding[]), /entry-unloadable: the entry does not load as a node loads it: process is not defined/);
    assert.equal(existsSync(marker), false, "the child wrote no file");
  });

  void it("R8-1: an edition with only an export-level finding runs in the child locked down: it is refused for its export, and its import saw frozen built-ins", () => {
    const dir = plantJs("r8-export-only", { configSchema: "configuration-schema" }, 'let locked = false;\nconst objectPrototype = Object.getPrototypeOf({});\ntry { objectPrototype.polluted = 1; } catch { locked = true; }\nif (!locked) throw new Error("the built-ins were not frozen when the edition loaded");\nexport const configSchema = { type: "object" };\nexport const extra = 1;\n');
    assert.deepEqual(checkSource(dir), [], "the static rules admit it");
    const findings = checkEdition(dir);
    console.log(`R8-1 an export-level finding alone: ${show(findings)}`);
    assert.deepEqual(findings.map((f) => `${f.rule}: ${f.detail}`), ["export-undeclared: export extra: not declared in package.json clearseal.exports"]);
  });

  void it("R8-1: the child holds none of the caller's variables, runs in its own empty working directory outside any checkout, and cannot write; a report that says otherwise is refused", () => {
    const sentinel = "CLEARSEAL_R8_SENTINEL";
    process.env[sentinel] = "the caller's";
    try {
      const findings = checkEdition(plantJs("r8-process", { configSchema: "configuration-schema" }, 'export const configSchema = { type: "object" };\n'));
      assert.deepEqual(findings, [], `the child's report named the process it ran in, and the check accepted it: ${show(findings)}`);
    } finally {
      delete process.env[sentinel];
    }
    const cwd = mkdtempSync(join(OUT, "cwd-"));
    const ok = { result: {}, env: [], cwd, write: false, read: false };
    assert.equal(childRefusal(ok, cwd), undefined);
    assert.match(childRefusal({ ...ok, env: [sentinel] }, cwd) ?? "", /held variables of the caller's environment \(CLEARSEAL_R8_SENTINEL\)/);
    assert.match(childRefusal({ ...ok, env: ["PATH"] }, cwd, {}, "linux") ?? "", /held variables/);
    assert.equal(childRefusal({ ...ok, env: ["Path", "SystemRoot"] }, cwd, {}, "win32"), undefined, "on Windows, what the launcher adds");
    // CSR-WO-3004 R9: what the caller handed it, and nothing beyond.
    assert.equal(childRefusal({ ...ok, env: ["PIN_X"] }, cwd, { PIN_X: "1" }, "linux"), undefined);
    assert.match(childRefusal({ ...ok, env: ["PIN_X", "PIN_Y"] }, cwd, { PIN_X: "1" }, "linux") ?? "", /held variables of the caller's environment \(PIN_Y\)/);
    assert.match(childRefusal({ ...ok, cwd: OUT }, cwd) ?? "", /another working directory/);
    assert.match(childRefusal({ ...ok, write: true }, cwd) ?? "", /could write files/);
    assert.match(childRefusal({ ...ok, read: true }, cwd) ?? "", /could read outside its own install/);
  });

  void it("R8-1: the export check runs in no checkout: a temporary directory inside one is refused, and the check runs nothing there", () => {
    const inside = join(SCRATCH, "tmp-inside");
    mkdirSync(inside, { recursive: true });
    const saved = { TMPDIR: process.env["TMPDIR"], TMP: process.env["TMP"], TEMP: process.env["TEMP"] };
    for (const k of Object.keys(saved)) process.env[k] = inside;
    let findings: Finding[];
    try {
      findings = runExportCheck(plantJs("r8-inside", { configSchema: "configuration-schema" }, 'export const configSchema = { type: "object" };\n'));
    } finally {
      for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    console.log(`R8-1 a temporary directory inside the checkout: ${show(findings)}`);
    assert.match(show(findings), /check-failed: the export check did not run: the system's temporary directory .* lies inside a checkout/);
  });

  void it("R8-1: an edition's name is one npm installs, so its copy lands at its own place in the check's scratch, and no other is copied", () => {
    for (const bad of ["../r8-escape", "@clearseal-planted/../../r8-escape", "/r8-escape", "R8-Upper"]) {
      const dir = plantJs("r8-name", { configSchema: "configuration-schema" }, 'export const configSchema = { type: "object" };\n');
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>;
      writeFileSync(join(dir, "package.json"), JSON.stringify({ ...pkg, name: bad }));
      assert.ok(checkSource(dir).some((f) => f.rule === "install-time" && f.detail.startsWith(`name: ${JSON.stringify(bad)} is not a package name npm installs`)), bad);
      // R10: the loader's copy lands at the name's place, so it refuses the name before it copies anything or checks.
      const findings = checkEdition(dir);
      assert.deepEqual(show(findings), `package.json: check-failed: the export check did not run: ${JSON.stringify(bad)} is not a package name npm installs`, bad);
    }
  });

  void it("red-proof RT8-4: a builder's list is walked for controls as an exported list is, and a schema is judged plain JSON by its structure, never by its own toJSON", () => {
    // The builder hands back a list whose tool's input schema holds an accessor: exported directly, the same list is
    // refused for it; built, it was read only for its shape before.
    const accessor = `{ type: "object", get properties() { return {}; } }`;
    const tool = TOOL.replace('inputSchema: { type: "object" }', `inputSchema: ${accessor}`);
    const built = runExportCheck(plantJs("rt8-4-builder", { definitions: "tool-definitions" }, `export const definitions = () => [${tool}];\n`));
    assert.match(show(built), /control-exported: export definitions: carries an accessor \(properties\)/, show(built));
    const listed = runExportCheck(plantJs("rt8-4-list", { definitions: "tool-definitions" }, `export const definitions = [${tool}];\n`));
    assert.match(show(listed), /control-exported: export definitions: carries an accessor \(properties\)/, show(listed));
    // A schema that would stringify to plain JSON through its own toJSON, and one with a Map in it: neither is plain data.
    for (const [label, schema] of [
      ["a toJSON", '{ type: "object", toJSON() { return { type: "object" }; } }'],
      ["a Map", '{ type: "object", properties: new Map() }'],
      ["a class instance", '{ type: "object", properties: new (class P {})() }'],
    ] as const) {
      const findings = runExportCheck(plantJs(`rt8-4-${label.replace(/\W+/g, "-").toLowerCase()}`, { configSchema: "configuration-schema" }, `export const configSchema = ${schema};\n`));
      assert.match(show(findings), /kind-mismatch: export configSchema: declared configuration-schema, but it is not plain JSON data/, `${label}: ${show(findings)}`);
    }
    const plain = runExportCheck(plantJs("rt8-4-plain", { configSchema: "configuration-schema" }, 'export const configSchema = { type: "object", properties: { A: { type: "string" } }, required: [], additionalProperties: false };\n'));
    assert.deepEqual(plain, [], show(plain));
  });

  void it("red-proof F68: a named pipe anywhere in an edition's tree is refused by name, before anything is read, by the static rules and by the export check alone", { skip: process.platform === "win32" ? "a named pipe in a directory is a POSIX file kind; Windows has none" : false }, () => {
    for (const where of ["package.json", "sub/package.json", "src/helper.js", "notes.txt"]) {
      const dir = plantJs(`f68-${where.replace(/\W+/g, "-").toLowerCase()}`, { configSchema: "configuration-schema" }, 'export const configSchema = { type: "object" };\n');
      mkdirSync(join(dir, dirname(where)), { recursive: true });
      if (where === "package.json") rmSync(join(dir, where));
      const made = spawnSync("mkfifo", [join(dir, where)]);
      assert.equal(made.status, 0, "mkfifo made the pipe");
      // Each check runs in a child with a time limit: a read of the pipe would block its thread for good.
      const run = (call: string): string => {
        const r = spawnSync(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(pathToFileURL(fileURLToPath(new URL("./supply-boundary.ts", import.meta.url))).href)});\nconsole.log("FOUND " + JSON.stringify(m.${call}(${JSON.stringify(dir)})));`], { encoding: "utf8", timeout: 30_000 });
        assert.equal(r.signal, null, `${where}: ${call} returned, it did not block on the pipe`);
        return /^FOUND (.*)$/m.exec(r.stdout)?.[1] ?? r.stderr;
      };
      const statics = JSON.parse(run("checkSource")) as Finding[];
      assert.deepEqual(statics.filter((f) => f.rule === "special-file").map((f) => f.file), [where], `${where}: ${show(statics)}`);
      const exports = JSON.parse(run("runExportCheck")) as Finding[];
      assert.match(show(exports), new RegExp(`check-failed: the export check did not run: ${where.replace(/\./g, "\\.")} is neither a file, a directory nor a link`), where);
    }
  });

  void it("red-proof F69: the export check alone refuses a name npm would not install, so no copy lands outside its scratch", () => {
    for (const bad of ["../f69-escape", "@clearseal-planted/../../f69-escape", "/f69-escape", "F69-Upper"]) {
      const dir = plantJs("f69-name", { configSchema: "configuration-schema" }, 'export const configSchema = { type: "object" };\n');
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>;
      writeFileSync(join(dir, "package.json"), JSON.stringify({ ...pkg, name: bad }));
      assert.match(show(runExportCheck(dir)), new RegExp(`check-failed: the export check did not run: ${JSON.stringify(bad).replace(/[./]/g, "\\$&")} is not a package name npm installs`), bad);
    }
  });

  void it("red-proof R8-3: an edition that keeps a timer running from its import is refused at the time limit, not waited on", () => {
    const dir = plantJs("r8-interval", { definitions: "tool-definitions", configSchema: "configuration-schema" }, `const again = () => setTimeout(again, 1000);\nagain();\nexport const configSchema = { type: "object" };\nexport const definitions = [${TOOL}];\n`);
    assert.deepEqual(checkSource(dir), [], "the static rules admit it");
    const started = Date.now();
    const findings = checkEdition(dir, { timeoutMs: 3_000 });
    console.log(`R8-3 an interval at import: ${show(findings)} (${String(Date.now() - started)} ms)`);
    assert.match(show(findings), /package\.json: check-failed: the export check did not complete: it did not finish within 3000 ms/);
    withinBound(Date.now() - started < 30_000, "the child was killed at its limit, not later");
    assert.ok(EDITION_LOAD_TIMEOUT_MS >= 30_000, "the default limit leaves a slow runner room");
  });
});
