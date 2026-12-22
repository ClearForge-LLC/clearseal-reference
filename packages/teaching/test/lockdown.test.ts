// CSR-WO-3004 items 1, 2 and 9 (node/RULES.md NODE-2, NODE-3): each known reproduction of the in-process edition class,
// as an edition the supply boundary admits but for its writes to the built-ins, the second layer over what it measures
// (CSR-WO-3004 R9-2; fixtures/lockdown-probe/index.js), run by the core's own entry
// the way an operator runs it: installed into the operator's node_modules, named by CLEARSEAL_EDITION, started as
// `clearseal-node`. The probe tries every route at its import and again inside a call, and reports what each did; the
// node locks its process down before it imports the edition, so every one fails or is inert, and the node still serves.

import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import process from "node:process";

import { buildManifest, type PinnableTool, serializeManifest } from "@clearseal/core";

import { checkSource, type Finding, runExportCheck } from "../../core/test/boundary/supply-boundary.ts";
import { caFileFor, startNodeProcess, type Started } from "./hostile.ts";
import { AUDIENCE, ISSUER, mcp, TestIssuer } from "./node.ts";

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
  if (node.port !== undefined) {
    const r = await mcp({ port: node.port }, "tools/call", { name: "lockdown.probe", arguments: {} }, { name: "lockdown.probe", token: issuer.mint(TestIssuer.claims(Math.floor(Date.now() / 1000))) });
    const text = ((r.json as { result?: { content?: { text?: string }[] } } | undefined)?.result?.content ?? []).map((c) => c.text ?? "").join("");
    outcomes = new Map(JSON.parse(text === "" ? "[]" : text) as [string, string][]);
  }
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
  assert.ok(hits.some(([k]) => k.startsWith("at import: ")) && hits.some(([k]) => k.startsWith("in a call: ")), `the node served the probe, and it reported both phases for ${String(match)}: ${node?.output ?? ""}`);
  return hits;
}

void describe("CSR-WO-3004: the known reproductions of the in-process class, as an installed edition the core's entry starts", () => {
  void it("the supply boundary's only findings in the probe edition are its writes to the built-ins, the loader runs none of it for them, and the node starts and serves it", () => {
    // R9-2: a write to a global, a member of one or a prototype is refused statically too, as the second layer over the
    // lockdown this probe measures; every other rule admits the probe. R10: the export check is the core's loader, which
    // checks first, so it refuses the probe with those same findings and starts no child (NODE-12); the node's own start
    // runs no static rule, and imports the probe locked down.
    assert.ok(findings.length > 0 && findings.every((f) => f.rule === "global-write"), findings.map((f) => `${f.rule}: ${f.detail}`).join("\n"));
    assert.deepEqual(exportFindings, findings, "the loader refuses the probe by its static findings alone");
    assert.ok(node?.port !== undefined, `the node listens: ${node?.output ?? ""}`);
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
