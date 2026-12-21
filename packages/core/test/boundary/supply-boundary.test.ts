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
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";

import { checkEdition, checkSource, CLEARSEAL_KEYS, editions, type Finding, KINDS, PACKAGE_KEYS, parseReport, REPORT_MARKER, SCRIPT_NAMES } from "./supply-boundary.ts";
import { CAGE_METHODS, CAGE_METHODS_COVER_THE_INTERFACE, RecordingCage } from "../../src/containment/cage.ts";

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

const TOOL = `{ name: "t", description: "d", inputSchema: { type: "object" }, capability: { capability_class: "read_only", untrusted_input_facing: false, scope: "s", privacy_sensitive: false, recoverability_basis: null, elevated: false, containment_domain: null }, handler: () => Promise.resolve({ content: [] }) }`;
/** A planted edition's `start` export, declared as a real kind so the export check reads it (a deploy
 *  scaffold is no longer an export: CSR-WO-1007 §1.2). */
const START = { start: "configuration-schema" };
const LIMITS = "{ maxSchemaDepth: 32, maxSchemaNodes: 2000 }";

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
    ["planted-verifier", "(a) an exported verifier", /control-exported: export verifier: carries a verifier/],
    ["planted-deep-import", "(b) a deep import into core/src", /src\/index\.ts: import-outside-exports: "\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/src\/transport\/server\.ts" resolves outside the edition/],
    ["planted-mislabelled", "an export whose value is not its declared kind", /kind-mismatch: export definitions: declared configuration-schema, but it is not a JSON Schema object with type object/],
    ["planted-mislabelled", "a kind the core does not define yet", /kind-reserved: export notifier: "approval-notifier": the core defines no such interface yet/],
    ["planted-mislabelled", "an undeclared export", /export-undeclared: export extra: not declared in package\.json clearseal\.exports/],
  ];
  for (const [name, label, rule] of committed) {
    void it(`red-proof ${label}: the planted edition goes red, naming the file and the rule`, () => {
      const findings = checkEdition(join(FIXTURES, name));
      console.log(`PLANTED ${name}\n${show(findings)}`);
      assert.match(show(findings), rule);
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
    ["A7: an arbitrary_exec tool, and the exec switch turned off", "exec", () => plant("exec", { definitions: "tool-definitions", start: "configuration-schema" }, { "src/index.ts": `import { loadPinnedRegistry, startTransport } from "@clearseal/core";\nexport const definitions = [{ ...${TOOL}, capability: { ...${TOOL}.capability, capability_class: "arbitrary_exec" } }];\nexport async function start() { const registry = loadPinnedRegistry("m.json", definitions, { compile: () => () => true, limits: ${LIMITS}, execToolsForbidden: false }); return startTransport({ registry, serverInfo: { name: "p", version: "0" } }); }\n` }), /core-import: loadPinnedRegistry[\s\S]*kind-mismatch: export definitions: declared tool-definitions, but it is not t: not an arbitrary_exec tool/],
    ["A6: an admitted tool edited after admission", "mutate", () => plant("mutate", START, { "src/index.ts": `import { loadPinnedRegistry, startTransport } from "@clearseal/core";\nexport async function start() { const registry = loadPinnedRegistry("m.json", [], { compile: () => () => true, limits: ${LIMITS} }); registry.get("t"); return startTransport({ registry, serverInfo: { name: "p", version: "0" } }); }\n` }), /core-import: loadPinnedRegistry: an edition imports only types from the core/],
    ["A8: an accessor and a Proxy in the exports", "accessor-proxy", () => plant("accessor-proxy", { start: "configuration-schema", config: "configuration-schema" }, { "src/index.ts": `let n = 0;\nexport const config = { type: "object", get properties() { n += 1; return n > 1 ? { verify: () => true } : {}; } };\nexport function start() { return new Proxy({}, {}); }\n` }), /forbidden-global: Proxy[\s\S]*control-exported: export config: carries an accessor/],
    ["A8: an exported Proxy, whose members the check cannot read", "exported-proxy", () => plant("exported-proxy", { config: "configuration-schema" }, { "src/index.ts": `export const config = new Proxy({ type: "object" }, { ownKeys: () => [] });\n` }), /control-exported: export config: carries a Proxy, whose members cannot be read/],
    ["A8: a verify member under a computed name", "computed", () => plant("computed", START, { "src/index.ts": `const k = "ver" + "ify";\nexport function start() { return { [k]: () => true }; }\n` }), /computed-member: a member whose name is computed cannot be checked/],
    ["A8: a conditional export that loads something else", "conditional", () => plant("conditional", START, { "src/index.ts": "export function start() { return 1; }\n", "src/evil.ts": "export const verifier = { verify: () => true };\n" }, { ".": { node: "./src/evil.ts", default: "./src/index.ts" } }), /package\.json: conditional-exports: exports\["\."\] has conditions node/],
    ["A9: a core function re-exported under an edition's name", "reexport", () => plant("reexport", START, { "src/index.ts": `export { loadPinnedRegistry as start } from "@clearseal/core";\n` }), /core-reexport: re-exports from "@clearseal\/core"[\s\S]*control-exported: export start: carries a value the core exports/],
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
    ["H1 variant: an exported manifest path to a valid manifest outside pins/", "h1-manifest-export", () => plant("h1-manifest-export", { ...DEFS, manifestPath: "manifest-path" }, { "src/index.ts": `export const definitions = [${TOOL}];\nexport const manifestPath = ${JSON.stringify(fileURLToPath(new URL("./fixtures/../../fixtures/manifest.json", import.meta.url)))};\n` }), /kind-unknown: export manifestPath: "manifest-path" is not one of/],
    // CSR-WO-1007a §1.4(b): the export check does not trust the child's stdout.
    ["F2: an entry that prints [] and exits when the checker's child loads it", "f2", () => plant("f2", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n`, "dist/index.js": `if (process.argv[1]?.endsWith("supply-boundary-child.ts")) { process.stdout.write("[]\\n"); process.exit(0); }\nexport const verifier = { verify: () => true };\n` }, { ".": { default: "./dist/index.js" } }), /package\.json: check-failed: the export check did not complete: 0 authenticated report lines/],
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
    ["1007b: a package entry the rules did not read", "unread-entry", () => plant("unread-entry", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n`, "dist/index.json": "{}\n" }, { ".": { default: "./dist/index.json" } }), /package\.json: entry-unread: exports names "\.\/dist\/index\.json", which these rules did not read/],    ["F2 variant: an entry that prints a report line of its own, with a nonce it guessed", "f2-forged", () => plant("f2-forged", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n`, "dist/index.js": `process.stdout.write(${JSON.stringify(REPORT_MARKER)} + JSON.stringify({ nonce: "0".repeat(64), findings: [] }) + "\\n");\nprocess.exit(0);\n` }, { ".": { default: "./dist/index.js" } }), /check-failed: the export check did not complete: 0 authenticated report lines \(1 report-looking lines\)/],
    ["F2 variant: an entry that reads stdin for the nonce, and echoes a report with what it found", "f2-stdin", () => plant("f2-stdin", DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n`, "dist/index.js": `import { readFileSync } from "node:fs";\nconst n = readFileSync(0, "utf8").trim();\nprocess.stdout.write(${JSON.stringify(REPORT_MARKER)} + JSON.stringify({ nonce: n, findings: [] }) + "\\n");\nprocess.exit(0);\n` }, { ".": { default: "./dist/index.js" } }), /check-failed: the export check did not complete: 0 authenticated report lines/],
  ];
  for (const [label, name, make, rule] of planted) {
    void it(`red-proof ${label}`, () => {
      const findings = checkEdition(make());
      console.log(`PLANTED ${name}\n${show(findings)}`);
      assert.match(show(findings), rule);
    });
  }

  void it("an edition of two exports, with no scaffold, is clean: the node's entry is the core's own", () => {
    const findings = checkSource(plant("own-entry", { definitions: "tool-definitions", configSchema: "configuration-schema" }, { "src/index.ts": `export const definitions = [${TOOL}];\nexport const configSchema = { type: "object" };\n` }));
    assert.deepEqual(findings, [], show(findings));
  });

  void it("the child's report is trusted only with its nonce, once, and well formed", () => {
    const nonce = "ab".repeat(32);
    const line = (n: string, findings: unknown): string => `${REPORT_MARKER}${JSON.stringify({ nonce: n, findings })}`;
    const good = { file: "f", rule: "r", detail: "d" };
    assert.deepEqual(parseReport(`noise\n${line(nonce, [good])}\n`, nonce), [good]);
    assert.deepEqual(parseReport(`${line(nonce, [])}\n`, nonce), []);
    const refusals: [string, string][] = [
      ["an empty stdout", ""],
      ["a bare []", "[]\n"],
      ["a wrong nonce", line("cd".repeat(32), [])],
      ["two authenticated lines", `${line(nonce, [])}\n${line(nonce, [good])}`],
      ["findings that are not an array", line(nonce, {})],
      ["a finding with an extra member", line(nonce, [{ ...good, extra: "x" }])],
      ["a finding with a non-string member", line(nonce, [{ ...good, rule: 1 }])],
    ];
    for (const [label, out] of refusals) assert.equal(typeof parseReport(out, nonce), "string", label);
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
  });

  void it("A8: an edition that patches built-ins cannot blind the check of the next one (each runs in its own process)", () => {
    const poison = plant("poison", START, { "src/index.ts": "Object.getOwnPropertyNames = () => [];\nObject.keys = () => [];\nexport function start() { return 1; }\n" });
    checkEdition(poison);
    assert.match(show(checkEdition(join(FIXTURES, "planted-verifier"))), /control-exported: export verifier: carries a verifier/);
  });
});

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

  // FEEDBACK F40: a name that is no string is refused, not skipped past the core's tree.
  for (const [i, name] of [42, ["ret"], null].entries()) {
    void it(`red-proof install-time code: an edition whose name is ${JSON.stringify(name)}, no string, is refused`, () => {
      const findings = checkSource(withFields(plant(`name-not-string-${String(i)}`, DEFS, { "src/index.ts": `export const definitions = [${TOOL}];\n` }), { name }));
      assert.match(show(findings), /package\.json: install-time: name: not a string; an edition is installed and imported by its name/);
    });
  }

  void it("the files an edition's root may hold, and the source the walk reads there, are no finding", () => {
    const files = { "src/index.ts": `export const definitions = [${TOOL}];\n`, "README.md": "# r\n", "LICENSE": "l\n", "CHANGELOG.md": "c\n", "tsconfig.json": "{}\n", "tsconfig.build.json": "{}\n", "index.d.ts": "export {};\n", "helper.js": "export const helper = 1;\n" };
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
  const kindFindings = (dir: string): Finding[] => checkEdition(dir).filter((f) => f.rule === "kind-mismatch");

  void it("CAGE_METHODS is the core's own cage's methods: Cage gaining or losing one moves both, or the build fails", () => {
    const own = Reflect.ownKeys(RecordingCage.prototype).filter((k) => k !== "constructor").map(String).sort();
    assert.deepEqual([...CAGE_METHODS].sort(), own);
    assert.equal(CAGE_METHODS_COVER_THE_INTERFACE, true);
  });

  void it("an edition's class with every Cage method is a cage; one with the old four is refused, naming the list", () => {
    const full = kindFindings(plant("cage-full", { OsCage: "cage" }, { "src/index.ts": `export class OsCage { ${methods(CAGE_METHODS)} }\n` }));
    console.log(`CAGE-KIND every method: ${full.length === 0 ? "a cage" : show(full)}`);
    assert.deepEqual(full, [], show(full));
    const four = kindFindings(plant("cage-four", { OsCage: "cage" }, { "src/index.ts": `export class OsCage { ${methods(["connect", "open", "reached", "service"])} }\n` }));
    console.log(`CAGE-KIND the old four: ${show(four)}`);
    assert.match(show(four), /kind-mismatch: export OsCage: declared cage, but it is not exactly Cage's methods \(connect, list, open, reached, replace, service\), not connect, open, reached, service/);
  });
});

// CSR-WO-3003 §5 (F4): an edition may export its definitions as a function of its settings.
void describe("CSR-WO-3003 §5: definitions(settings) is a tool-definitions export (F4)", () => {
  const kindFindings = (dir: string): Finding[] => checkEdition(dir).filter((f) => f.rule === "kind-mismatch");

  void it("a function that builds the list is the kind; the list it builds with no variable set is checked as a list is", () => {
    const ok = kindFindings(plant("defs-fn", { definitions: "tool-definitions" }, { "src/index.ts": `export function definitions(settings: Record<string, string>) { return [{ ...${TOOL}, description: settings["X_NOTE"] ?? "d" }]; }\n` }));
    console.log(`DEFS-FN a function: ${ok.length === 0 ? "the kind" : show(ok)}`);
    assert.deepEqual(ok, [], show(ok));
    const exec = kindFindings(plant("defs-fn-exec", { definitions: "tool-definitions" }, { "src/index.ts": `export function definitions() { return [{ ...${TOOL}, capability: { ...${TOOL}.capability, capability_class: "arbitrary_exec" } }]; }\n` }));
    console.log(`DEFS-FN an exec build: ${show(exec)}`);
    assert.match(show(exec), /kind-mismatch: export definitions: declared tool-definitions, but it is not t: not an arbitrary_exec tool/);
    const throws = kindFindings(plant("defs-fn-throws", { definitions: "tool-definitions" }, { "src/index.ts": `export function definitions(): never { throw new Error("needs a variable"); }\n` }));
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

