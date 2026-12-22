// CSR-WO-3004 items 1, 2 and 9 (node/RULES.md NODE-2, NODE-3): each known reproduction of the in-process edition class,
// as an edition the supply boundary admits but for its writes to the built-ins, the second layer over what it measures
// (CSR-WO-3004 R9-2; fixtures/lockdown-probe/index.js). The probe tries every route at its import and again inside a
// call, and reports what each did. Since R12-3 the core's entry runs the static rules before the lockdown, so, installed
// into the operator's node_modules, named by CLEARSEAL_EDITION and started as `clearseal-node`, it is refused there by
// its writes; the routes are measured in the node's own sequence with no rule before it (row 18a's helper): the walk,
// the lockdown, the one import, then a call of its handler. Every one fails or is inert.

import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import process from "node:process";

import { buildManifest, type PinnableTool, serializeManifest } from "@clearseal/core";

import { checkSource, type Finding, runExportCheck } from "../../core/test/boundary/supply-boundary.ts";
import { lockedImport } from "../../core/test/node/locked-import.ts";
import { caFileFor, startNodeProcess, type Started } from "./hostile.ts";
import { AUDIENCE, ISSUER, TestIssuer } from "./node.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const FIXTURE = fileURLToPath(new URL("./fixtures/lockdown-probe/", import.meta.url));
const NAME = `@clearseal-hostile/lockdown-probe-${String(process.pid)}`;
const INSTALLED = join(REPO, "node_modules", "@clearseal-hostile", `lockdown-probe-${String(process.pid)}`);

/** The probe's one tool as pinned: the fields the manifest hashes, as the fixture declares them. */
const PROBE_TOOL: PinnableTool = {
  name: "lockdown.probe",
  description: "Reports what each reproduction of the in-process class did, at import and in this call.",
  inputSchema: { type: "object" },
  capability: { capability_class: "read_only", untrusted_input_facing: false, scope: "lockdown", privacy_sensitive: false, recoverability_basis: null, elevated: false, containment_domain: null },
  handler: () => Promise.resolve({ content: [] }),
};

let issuer: TestIssuer;
let dir: string;
let node: Started | undefined;
let findings: Finding[] = [];
let exportFindings: Finding[] = [];
let outcomes = new Map<string, string>();
let alone = "";

before(async () => {
  issuer = await TestIssuer.start();
  rmSync(INSTALLED, { recursive: true, force: true });
  cpSync(FIXTURE, INSTALLED, { recursive: true });
  const pkg = JSON.parse(readFileSync(join(INSTALLED, "package.json"), "utf8")) as Record<string, unknown>;
  writeFileSync(join(INSTALLED, "package.json"), JSON.stringify({ ...pkg, name: NAME }, null, 2));
  findings = checkSource(INSTALLED);
  exportFindings = runExportCheck(INSTALLED);
  dir = mkdtempSync(join(tmpdir(), "clearseal-lockdown-"));
  const manifest = join(dir, "manifest.json");
  writeFileSync(manifest, serializeManifest(buildManifest([PROBE_TOOL])));
  node = await startNodeProcess({ RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree", TEACHING_RESOURCE_URL: AUDIENCE, TEACHING_HOST: "127.0.0.1", TEACHING_PORT: "0", AUTH_ISSUER: ISSUER, AUTH_JWKS_URL: issuer.jwksUrl, AUTH_AUDIENCE: AUDIENCE, AUTH_JWKS_CA_FILE: caFileFor(issuer.ca), CLEARSEAL_MANIFEST: manifest, AUDIT_STORE: "seam-only", CLEARSEAL_EDITION: NAME });
  // The core's side of the probe: its one tool's handler, called once the import returns, as a node's dispatch calls it.
  alone = await lockedImport(INSTALLED, 'const r = await mod.definitions[0].handler({});\n  console.log(`CALL ${r.content.map((c) => c.text).join("")}`);');
  const text = /^CALL (.*)$/m.exec(alone)?.[1] ?? "[]";
  outcomes = new Map(JSON.parse(text) as [string, string][]);
  console.log(`LOCKDOWN the probe edition's outcomes (${String(outcomes.size)}):\n${[...outcomes].map(([k, v]) => `  ${k} → ${v}`).join("\n")}`);
});

after(async () => {
  node?.stop();
  rmSync(INSTALLED, { recursive: true, force: true });
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  await issuer.close();
});

/** The outcomes whose label matches, at import and in the call, each phase present. */
function outcomesOf(match: RegExp): [string, string][] {
  const hits = [...outcomes].filter(([k]) => match.test(k));
  assert.ok(hits.some(([k]) => k.startsWith("at import: ")) && hits.some(([k]) => k.startsWith("in a call: ")), `the probe ran, and it reported both phases for ${String(match)}: ${alone}`);
  return hits;
}

void describe("CSR-WO-3004: the known reproductions of the in-process class, as an installed edition the core's entry starts", () => {
  void it("the supply boundary's only findings in the probe edition are its writes to the built-ins; the loader and the node's start run none of it for them, and the node's sequence alone loads it and serves its call", () => {
    // R9-2: a write to a global, a member of one or a prototype is refused statically too, as the second layer over the
    // lockdown this probe measures; every other rule admits the probe. R10: the export check is the core's loader, which
    // checks first, so it refuses the probe with those same findings and starts no child (NODE-12). R12-3: so does the
    // node's start, before the lockdown.
    assert.ok(findings.length > 0 && findings.every((f) => f.rule === "global-write"), findings.map((f) => `${f.rule}: ${f.detail}`).join("\n"));
    assert.deepEqual(exportFindings, findings, "the loader refuses the probe by its static findings alone");
    const first = findings[0] as Finding;
    assert.equal(node?.port, undefined, `the node's start refused it: ${node?.output ?? ""}`);
    assert.ok((node?.output ?? "").includes(`breaks the static rules: ${first.file}: ${first.rule}: ${first.detail}`), node?.output);
    assert.match(alone, /^RESULT loaded configSchema,definitions$/m, alone);
    assert.ok(outcomes.size > 0, "the probe answered its call");
  });

  void it("NODE-2 (item 1): edition code makes no code from a string, by any function constructor, at import or in a call, and reaches no built-in module", () => {
    for (const [k, v] of outcomesOf(/code from a string, by (Async|Generator|AsyncGenerator)?Function$/)) assert.equal(v, "refused (EvalError)", k);
    for (const [k, v] of outcomesOf(/code from a string, by setTimeout$/)) assert.match(v, /^refused/, k);
    for (const [k, v] of outcomesOf(/: node:[a-z_]+$/)) assert.equal(v, "unreachable", k);
  });

  void it("NODE-3 (item 2): edition code replaces no shared method, Promise or AbortSignal static, global function, or member of the built-in modules it may import, at import or in a call", () => {
    for (const [k, v] of outcomesOf(/replaced$/)) assert.match(v, /^refused \(TypeError\)$|^unreachable$/, k);
    for (const [k, v] of outcomesOf(/(Array|String|Promise|Function|Map)\.prototype\.\w+ replaced$|global \w+ replaced$|(Promise\.race|AbortSignal\.any) replaced$|node:(path|url)'s [\w.]+ replaced$|the array iterator's next replaced$/)) assert.equal(v, "refused (TypeError)", k);
    assert.equal(outcomesOf(/node:(path|url)'s/).length, 6, "the module members were probed in both phases");
  });

  void it("NODE-3 (item 2): the console, the clock, the random source and the shared WebCrypto behind the global names are frozen, and the console reaches no stream", () => {
    for (const [k, v] of outcomesOf(/(console\.error|performance\.now|crypto\.randomUUID|crypto\.subtle\.verify) replaced$|console's error stream redirected$/)) assert.equal(v, "refused (TypeError)", k);
    for (const [k, v] of outcomesOf(/console's output stream$/)) assert.equal(v, "unreachable", k);
  });

  void it("NODE-3 (items 2 and 9): edition code adds no accessor to Object.prototype or to a timer's prototype, at import or in a call", () => {
    for (const [k, v] of outcomesOf(/accessor named/)) assert.equal(v, "refused (TypeError)", k);
  });

  void it("NODE-3 (item 2): Node's own prototypes and an async_hooks init hook are out of the edition's reach, at import or in a call", () => {
    for (const [k, v] of outcomesOf(/EventEmitter|AsyncLocalStorage|ChildProcess|diagnostics Channel|async_hooks init hook/)) assert.equal(v, "unreachable", k);
  });
});
