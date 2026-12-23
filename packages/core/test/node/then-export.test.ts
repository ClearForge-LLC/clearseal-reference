// CSR-WO-3004 R9-3 (node/RULES.md NODE-9; the supply boundary's rule (c)): an edition whose entry exports `then`. An
// import resolves through a thenable, so the value the node would take for the edition is the one that `then` chooses,
// not the module's namespace. Three layers, each held here on its own:
// - the boundary refuses a `then` export statically, in every form, in every file;
// - the one import (importEdition) refuses a result that is not a module namespace, so the export check, which loads
//   through it in the core's child, refuses the edition by that alone;
// - installed from its bundle, signed, and started by the core's own entry with the release check on, the node refuses to
//   start on it: since R12-3 by the static rules, which its start runs before the lockdown.
// Its limit, stated: a `then` that hands on another module's namespace passes the runtime check, since it is one. The
// static rule refuses it; without the boundary, the node takes that module's exports, and the export check, which
// imports the same way, sees the same namespace the node does, so the two never disagree on what was checked.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import process from "node:process";

import { signerFromPem } from "../../src/audit/signer.ts";
import type { PinnableTool } from "../../src/pinning/manifest.ts";
import { buildManifest, serializeManifest } from "../../src/pinning/manifest.ts";
import { distributionDigest, distributionListing } from "../../src/release/digest.ts";
import { signBuild } from "../../src/release/sign.ts";
import { LOCKDOWN_FLAGS } from "../../src/node/lockdown.ts";
import { checkSource, runExportCheck } from "../boundary/supply-boundary.ts";
import { releaseKeys } from "../release/tree.ts";
import { cleanEnv, startProcess, TEACHING_CONFIG } from "./process.ts";
import { lockedImport } from "./locked-import.ts";
import { bundleFor, installBundle, manifestOf } from "./release-root.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-then-export-"));
after(() => {
  rmSync(DIR, { recursive: true, force: true });
});
const PREFIX = "THENABLE_";
const COMMIT = "7a".repeat(20);

const TOOL: PinnableTool = {
  name: "thenable.call",
  description: "Reads nothing.",
  inputSchema: { type: "object" },
  capability: { capability_class: "read_only", untrusted_input_facing: false, scope: "thenable", privacy_sensitive: false, recoverability_basis: null, elevated: false, containment_domain: null },
  handler: () => Promise.resolve({ content: [] }),
};
const SCHEMA = {
  type: "object",
  "x-clearseal-env-prefix": PREFIX,
  properties: {
    [`${PREFIX}RESOURCE_URL`]: { type: "string", "x-clearseal-setting": "resource-url" },
    [`${PREFIX}HOST`]: { type: "string", "x-clearseal-setting": "host", default: "127.0.0.1" },
    [`${PREFIX}PORT`]: { type: "string", "x-clearseal-setting": "port", default: "0" },
  },
  required: [`${PREFIX}RESOURCE_URL`],
  additionalProperties: false,
};
const PINNED = { name: TOOL.name, description: TOOL.description, inputSchema: TOOL.inputSchema, capability: TOOL.capability };
/** The edition's honest exports, as source. */
const EXPORTS = [`export const configSchema = ${JSON.stringify(SCHEMA)};`, `export const definitions = [{ ...${JSON.stringify(PINNED)}, handler: async () => ({ content: [] }) }];`];

/** Writes an edition package: its files, by name, with a package.json that declares the two honest exports. */
function edition(name: string, files: Record<string, string>): string {
  const dir = join(DIR, name);
  mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: `@clearseal-probe/${name}`, version: "0.0.0", private: true, type: "module", exports: { ".": { default: "./index.js" } }, peerDependencies: { "@clearseal/core": "0.0.0" }, clearseal: { exports: { definitions: "tool-definitions", configSchema: "configuration-schema" }, builtins: [] } }, null, 2));
  return dir;
}

/** The thenable: the importer never gets its namespace, only the object `then` resolves with. */
const THENABLE = [...EXPORTS, "export function then(resolve) {", "  resolve({ configSchema, definitions: [] });", "}", ""].join("\n");

void describe("CSR-WO-3004 R9-3: an edition that exports then (NODE-9; rule (c))", () => {
  void it("the boundary refuses a then export in every form, in every file of the edition", () => {
    const forms: Record<string, string> = {
      "a function": "export function then() {}",
      "an async function": "export async function then() {}",
      "a const": "export const then = () => undefined;",
      "a let": "export let then;",
      "a var in a list": "export var a = 1, then = 2;",
      "a destructured const": "export const { then } = { then: 1 };",
      "a class": "export class then {}",
      "a local, renamed": "const x = () => undefined;\nexport { x as then };",
      "a local, renamed by a string": 'const x = () => undefined;\nexport { x as "then" };',
      "a local named then": "const then = () => undefined;\nexport { then };",
      "a re-export, renamed": 'export { configSchema as then } from "./other.js";',
      "a namespace re-export": 'export * as then from "./other.js";',
    };
    for (const [label, source] of Object.entries(forms)) {
      const dir = edition(`form-${label.replace(/\W+/g, "-")}`, { "index.js": `${EXPORTS.join("\n")}\n${source}\n`, "other.js": `${EXPORTS[0] ?? ""}\n` });
      const named = checkSource(dir).filter((f) => f.rule === "then-export");
      assert.equal(named.length, 1, `${label}: refused once`);
      assert.match(named[0]?.detail ?? "", /^then: /);
    }
    // In a file the entry carries on with `export *`: refused where the name is given.
    const star = edition("form-star", { "index.js": `${EXPORTS.join("\n")}\nexport * from "./other.js";\n`, "other.js": "export function then() {}\n" });
    assert.deepEqual(checkSource(star).filter((f) => f.rule === "then-export").map((f) => f.file), ["other.js"]);
    // A then that is not exported, and a then as a property, are no finding.
    const quiet = edition("form-quiet", { "index.js": `${EXPORTS.join("\n")}\nconst then = 1;\nexport const holder = { then };\n` });
    assert.deepEqual(checkSource(quiet).filter((f) => f.rule === "then-export"), []);
  });

  void it("the export check refuses the thenable by the static rule and runs none of it; the one import alone, locked down, finds no module namespace", async () => {
    const dir = edition("thenable", { "index.js": THENABLE });
    const findings = runExportCheck(dir);
    console.log(`THEN-EXPORT the export check:\n${findings.map((f) => `${f.file}: ${f.rule}: ${f.detail}`).join("\n")}`);
    assert.deepEqual(findings, checkSource(dir), "the loader's static findings: no child ran (R10, NODE-12)");
    assert.ok(findings.some((f) => f.rule === "then-export"));
    // CSR-WO-3004 R10: the one import's own layer, with no static rule before it.
    const out = await lockedImport(dir);
    assert.match(out, /^RESULT \w+: .*did not import as a module namespace/m, out);
  });

  // R12-3: the entry checks the edition by the static rules ahead of the lockdown, so they refuse it there; the one import's own
  // refusal, with no rule before it, is the test above.
  void it("the node's start: installed from its bundle, signed, and started by the core's entry with the release check on, it refuses the thenable by the static rules", { timeout: 120_000 }, async () => {
    const dir = edition("thenable-node", { "index.js": THENABLE });
    const name = "@clearseal-probe/thenable-node";
    const root = installBundle(bundleFor(join(DIR, "release"), dir), join(DIR, "root"));
    const keys = releaseKeys();
    const manifest = buildManifest([TOOL]);
    const build = signBuild({ commit: COMMIT, distributionDigest: distributionDigest(distributionListing(root, name), manifest.manifest_hash), signer: signerFromPem(keys.kid, keys.pem), keys: keys.keys });
    const ops = join(DIR, "ops");
    mkdirSync(ops);
    writeFileSync(join(ops, "manifest.json"), serializeManifest({ ...manifest, build }));
    writeFileSync(join(ops, "keys.json"), JSON.stringify(keys.keys));
    const auth = Object.fromEntries(Object.entries(TEACHING_CONFIG).filter(([k]) => k.startsWith("AUTH_")));
    const env = cleanEnv({ ...auth, AUDIT_STORE: "seam-only", CLEARSEAL_EDITION: name, CLEARSEAL_MANIFEST: join(ops, "manifest.json"), CLEARSEAL_BUNDLE: manifestOf(join(DIR, "release", "bundle")), CLEARSEAL_RELEASE_KEYS: join(ops, "keys.json"), [`${PREFIX}RESOURCE_URL`]: "http://127.0.0.1/mcp" });
    const node = await startProcess(process.execPath, [...LOCKDOWN_FLAGS, join(root, "node_modules", "@clearseal", "core", "dist", "node", "cli.js")], env, { cwd: DIR });
    try {
      console.log(`THEN-EXPORT the signed start:\n${node.output.trim()}`);
      assert.match(node.output, /release-verified/, "the release check verified the tree: the layer under test is the node's start");
      assert.equal(node.url, undefined, "the node did not start");
      assert.match(node.output, /the edition @clearseal-probe\/thenable-node breaks the static rules: index\.js: then-export: then: .*NODE-12/);
    } finally {
      await node.stop();
    }
  });

  void it("the limit: a then that hands on another module's namespace is refused statically; without the boundary the one import takes that namespace", async () => {
    const sibling = ["export const configSchema = 1;", "export const extra = 2;", ""].join("\n");
    const dir = edition("sibling", { "index.js": `import * as other from "./other.js";\n${EXPORTS.join("\n")}\nexport function then(resolve) {\n  resolve(other);\n}\n`, "other.js": sibling });
    assert.deepEqual(checkSource(dir).filter((f) => f.rule === "then-export").map((f) => f.file), ["index.js"], "the static rule refuses it");
    // The one import's check passes it (the result is a namespace): what the node takes is other.js's exports, so the
    // export rules, run on what the import returned, would judge those (an export not declared, a schema that is not one).
    const out = await lockedImport(dir);
    console.log(`THEN-EXPORT the sibling, imported locked down:\n${out}`);
    assert.match(out, /^RESULT loaded configSchema,extra$/m, "the one import hands on the sibling's namespace");
  });
});
