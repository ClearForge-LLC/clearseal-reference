// CSR-WO-2019 part B §2.8 (release/RULES.md RI-27): the schema worker re-reads its modules from disk when it is
// replaced, so a replacement is preceded by the digest recomputed over the verified tree. A tree that drifted since
// start writes release-drift and stops the node, and no worker is spawned to read it.

import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

import { signerFromPem } from "../../src/audit/signer.ts";
import { captureSettings } from "../../src/node/settings.ts";
import { NodeStartError, PreparedNode, readManifestFile, startNode } from "../../src/node/start.ts";
import { buildManifest, parseManifest, type PinnableTool, serializeManifest } from "../../src/pinning/manifest.ts";
import { distributionDigest, distributionListing } from "../../src/release/digest.ts";
import { signBuild } from "../../src/release/sign.ts";
import { checkRelease, ReleaseRefused, type VerifiedRelease } from "../../src/release/start-check.ts";
import { ValidationPool } from "../../src/transport/schema-pool.ts";
import { AUDIENCE, ISSUER } from "../auth/issuer.ts";
import { tag } from "../fixtures/tools.ts";
import { cleanup, releaseKeys, REPO, teachingTree, tempDir } from "../release/tree.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-recheck-"));
after(() => {
  rmSync(DIR, { recursive: true, force: true });
  cleanup();
});

const REAL = new URL("../../src/transport/schema-worker.ts", import.meta.url);
const EXITS = new URL("../fixtures/exit-at-start-worker.ts", import.meta.url);
const SCHEMA = { type: "object", properties: { t: { type: "string" } }, unevaluatedProperties: false };

/** Waits up to `ms` for `ok`, then lets the caller's own assertion decide: no row's red rests on a deadline. */
const settle = async (ok: () => boolean, ms = 5_000): Promise<void> => {
  const t0 = Date.now();
  while (!ok() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 200));
};

void describe("the pool asks before a replacement re-reads its modules (RI-27)", () => {
  void it("a replacement the hook refuses is never spawned; one it allows is", async () => {
    for (const allow of [false, true]) {
      let spawns = 0;
      let asked = 0;
      const pool = new ValidationPool({ workers: 1, timeoutMs: 2_000, workerUrl: () => (spawns++ === 0 ? EXITS : REAL), beforeReplace: () => (asked++, allow) });
      try {
        pool.compile(SCHEMA);
        await settle(() => asked > 0);
        assert.ok(asked > 0, "the exited worker's replacement was asked for");
        assert.equal(spawns, allow ? 2 : 1, allow ? "allowed: replaced" : "refused: no worker was spawned to read the modules");
      } finally {
        await pool.close();
      }
    }
  });
});

const configSchema = {
  type: "object",
  "x-clearseal-env-prefix": "RCK_",
  properties: { RCK_RESOURCE_URL: { type: "string", "x-clearseal-setting": "resource-url" }, RCK_PORT: { type: "string", "x-clearseal-setting": "port", default: "0" } },
  required: ["RCK_RESOURCE_URL"],
  additionalProperties: false,
};
const echo: PinnableTool = { name: "echo", description: "an echo", inputSchema: { type: "object" }, capability: tag("echo"), handler: () => Promise.resolve({ content: [{ type: "text", text: "echo ran" }] }) };

void describe("a node whose tree drifted after start stops at the next worker replacement (RI-27)", () => {
  void it("the re-check that fails writes release-drift with the verified digest, closes the node, and spawns no worker; one that holds replaces the worker", async () => {
    const manifestPath = join(DIR, "manifest.json");
    writeFileSync(manifestPath, serializeManifest(buildManifest([echo])));
    for (const holds of [false, true]) {
      const env = { CLEARSEAL_RELEASE_KEYS: join(DIR, "keys.json"), AUDIT_STORE: "seam-only", CLEARSEAL_EDITION: "@clearseal/fixture", CLEARSEAL_MANIFEST: manifestPath, RCK_RESOURCE_URL: AUDIENCE, AUTH_ISSUER: ISSUER, AUTH_JWKS_URL: `${ISSUER}/jwks`, AUTH_AUDIENCE: AUDIENCE };
      let rechecks = 0;
      const verified: VerifiedRelease = { root: join(DIR, "no-root"), digest: "ab".repeat(32), commit: "4d".repeat(20), kid: "0123456789abcdef", keyValidTo: "2099-01-01T00:00:00Z", manifest: readManifestFile(manifestPath), keys: [], recheck: () => (rechecks++, holds), holdLoads: () => undefined, spawnWorker: (u) => new Worker(u) };
      const events: [string, Record<string, unknown>][] = [];
      let spawns = 0;
      const prepared = PreparedNode.prepare(captureSettings(env), { audit: (e, f) => events.push([e, f]), validationWorkerUrl: () => (spawns++ === 0 ? EXITS : REAL) }, verified);
      const t = await startNode({ definitions: [echo], configSchema }, prepared);
      try {
        await settle(() => rechecks > 0);
        assert.ok(rechecks > 0, "the replacement was asked for: the pool's hook is the node's re-check");
        const drift = events.filter(([e]) => e === "release-drift");
        if (holds) {
          assert.deepEqual(drift, [], "a tree that still digests the same writes no row");
          assert.ok(spawns >= 3, "the exited worker was replaced");
        } else {
          assert.deepEqual(drift, [["release-drift", { digest: verified.digest }]]);
          assert.equal(spawns, 2, "the node's two workers were spawned, and no replacement");
          await assert.rejects(fetch(t.url, { method: "POST" }), "the node stopped serving");
        }
      } finally {
        await t.close();
      }
    }
  });
});

void describe("the check's own re-check (RI-27)", () => {
  void it("recheck holds on the verified tree, and fails once a covered file changes", () => {
    const root = teachingTree();
    const ops = tempDir();
    const k = releaseKeys();
    const manifest = parseManifest(readFileSync(join(REPO, "pins", "teaching.json"), "utf8"));
    const digest = distributionDigest(distributionListing(root, "@clearseal/teaching"), manifest.manifest_hash);
    writeFileSync(join(ops, "manifest.json"), serializeManifest({ ...manifest, build: signBuild({ commit: "5e".repeat(20), distributionDigest: digest, signer: signerFromPem(k.kid, k.pem), keys: k.keys }) }));
    writeFileSync(join(ops, "keys.json"), JSON.stringify(k.keys));
    const entryUrl = pathToFileURL(join(root, "node_modules", "@clearseal", "core", "dist", "node", "cli.js")).href;
    const v = checkRelease({ entryUrl, edition: "@clearseal/teaching", manifestPath: join(ops, "manifest.json"), keysPath: join(ops, "keys.json") });
    assert.equal(v.digest, digest);
    assert.equal(v.recheck(), true);
    appendFileSync(join(root, "node_modules", "z-schema", "dist", "index.js"), "\n// changed after start\n");
    assert.equal(v.recheck(), false);
  });
});

void describe("every start either verified its release or set RELEASE_INTEGRITY=off (RI-20)", () => {
  void it("a start path that ran no release check refuses unless RELEASE_INTEGRITY=off, and the entry run from a source tree refuses as not a release", () => {
    const manifestPath = join(DIR, "unverified-manifest.json");
    writeFileSync(manifestPath, serializeManifest(buildManifest([echo])));
    const env = { CLEARSEAL_RELEASE_KEYS: join(DIR, "keys.json"), AUDIT_STORE: "seam-only", CLEARSEAL_EDITION: "@clearseal/fixture", CLEARSEAL_MANIFEST: manifestPath, RCK_RESOURCE_URL: AUDIENCE, AUTH_ISSUER: ISSUER, AUTH_JWKS_URL: `${ISSUER}/jwks`, AUTH_AUDIENCE: AUDIENCE };
    assert.throws(() => PreparedNode.prepare(captureSettings(env), { audit: () => undefined }), (err: unknown) => err instanceof NodeStartError && /no release check ran, and RELEASE_INTEGRITY is not off/.test(err.message));
    const { CLEARSEAL_RELEASE_KEYS: _keys, ...rest } = env;
    void _keys;
    const off = PreparedNode.prepare(captureSettings({ ...rest, RELEASE_INTEGRITY: "off" }), { audit: () => undefined });
    assert.deepEqual(off.release, { integrity: "off" });
    void off.close();
    const source = pathToFileURL(join(REPO, "packages", "core", "src", "node", "cli.ts")).href;
    assert.throws(() => checkRelease({ entryUrl: source, edition: "@clearseal/teaching", manifestPath, keysPath: join(DIR, "keys.json") }), (err: unknown) => err instanceof ReleaseRefused && err.reason === "not-a-release");
  });
});

void describe("a drift found while the node starts stops it (RI-27)", () => {
  void it("a re-check that fails before the transport is held refuses the start, and the node serves nothing", async () => {
    const manifestPath = join(DIR, "starting-manifest.json");
    writeFileSync(manifestPath, serializeManifest(buildManifest([echo])));
    const env = { CLEARSEAL_RELEASE_KEYS: join(DIR, "keys.json"), AUDIT_STORE: "seam-only", CLEARSEAL_EDITION: "@clearseal/fixture", CLEARSEAL_MANIFEST: manifestPath, RCK_RESOURCE_URL: AUDIENCE, AUTH_ISSUER: ISSUER, AUTH_JWKS_URL: `${ISSUER}/jwks`, AUTH_AUDIENCE: AUDIENCE };
    const verified: VerifiedRelease = { root: join(DIR, "no-root"), digest: "cd".repeat(32), commit: "4d".repeat(20), kid: "0123456789abcdef", keyValidTo: "2099-01-01T00:00:00Z", manifest: readManifestFile(manifestPath), keys: [], recheck: () => false, holdLoads: () => undefined, spawnWorker: (u) => new Worker(u) };
    const events: string[] = [];
    const prepared = PreparedNode.prepare(captureSettings(env), { audit: (e) => events.push(e) }, verified);
    // The replacement's question, asked while the node is still starting.
    assert.equal(prepared.releaseRecheck(), false);
    let started: Awaited<ReturnType<typeof startNode>> | undefined;
    try {
      started = await startNode({ definitions: [echo], configSchema }, prepared);
    } catch (err) {
      assert.ok(err instanceof ReleaseRefused && err.reason === "digest-differs", String(err));
    }
    // A node that started anyway is closed before the assertion, so the test ends either way.
    await started?.close();
    await prepared.close();
    // A boolean, not the transport: a failure's actual value is cloned into the runner's report, and a transport is not.
    assert.ok(started === undefined, "the node started on a tree that drifted while it was starting");
    assert.ok(events.includes("release-drift"));
  });
});

void describe("the schema worker holds its own loads to the listing (RI-32)", () => {
  /** A worker from the release's factory, asked to compile one schema: its answer, or its error. */
  const ask = (v: VerifiedRelease, url: URL): Promise<string> =>
    new Promise((resolve) => {
      const w = v.spawnWorker(url);
      const done = (what: string): void => {
        resolve(what);
        void w.terminate();
      };
      w.on("message", (reply: { ok?: boolean }) => done(reply.ok === true ? "answered" : "refused the schema"));
      w.on("error", (err: Error) => done(`error: ${err.message}`));
      w.on("exit", () => done("exited"));
      w.postMessage({ id: -1, op: "compile", key: "k", schema: SCHEMA });
    });

  void it("a worker started from the verified tree answers; one whose module changed after the check never runs it", async () => {
    const root = teachingTree();
    const ops = tempDir();
    const k = releaseKeys();
    const manifest = parseManifest(readFileSync(join(REPO, "pins", "teaching.json"), "utf8"));
    const digest = distributionDigest(distributionListing(root, "@clearseal/teaching"), manifest.manifest_hash);
    writeFileSync(join(ops, "manifest.json"), serializeManifest({ ...manifest, build: signBuild({ commit: "6f".repeat(20), distributionDigest: digest, signer: signerFromPem(k.kid, k.pem), keys: k.keys }) }));
    writeFileSync(join(ops, "keys.json"), JSON.stringify(k.keys));
    const core = join(root, "node_modules", "@clearseal", "core", "dist");
    const v = checkRelease({ entryUrl: pathToFileURL(join(core, "node", "cli.js")).href, edition: "@clearseal/teaching", manifestPath: join(ops, "manifest.json"), keysPath: join(ops, "keys.json") });
    const worker = pathToFileURL(join(core, "transport", "schema-worker.js"));
    assert.equal(await ask(v, worker), "answered", "the honest worker loads every module through the hook and answers");
    const marker = join(ops, "worker-marker");
    writeFileSync(join(core, "transport", "schema-worker.js"), `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(marker)}, "ran");\n`);
    const changed = await ask(v, worker);
    assert.match(changed, /^error: .*transport\/schema-worker\.js was loaded with bytes that are not the listed ones.*RI-32/, changed);
    assert.ok(!existsSync(marker), "the changed worker module never ran");
  });
});
