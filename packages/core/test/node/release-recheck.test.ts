// CSR-WO-2019 part B §2.8 (release/RULES.md RI-27): the schema worker re-reads its modules from disk when it is
// replaced, so a replacement is preceded by the digest recomputed over the verified tree. A tree that drifted since
// start writes release-drift and stops the node, and no worker is spawned to read it.

import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { Worker } from "node:worker_threads";

import { signerFromPem } from "../../src/audit/signer.ts";
import { captureSettings } from "../../src/node/settings.ts";
import { NodeStartError, PreparedNode, readManifestFile, startNode } from "../../src/node/start.ts";
import { buildManifest, parseManifest, type PinnableTool, serializeManifest } from "../../src/pinning/manifest.ts";
import { distributionDigest, distributionListing } from "../../src/release/digest.ts";
import { readMountinfo } from "../../src/release/mounts.ts";
import { signBuild } from "../../src/release/sign.ts";
import { checkRelease, heldModules, ReleaseRefused, type VerifiedRelease } from "../../src/release/start-check.ts";
import { runNode } from "../../src/node/cli.ts";
import { caseCollisions, frozenEnv, SettingsError } from "../../src/node/names.ts";
import inspector from "node:inspector";
import process from "node:process";
import { ValidationPool } from "../../src/transport/schema-pool.ts";
import { AUDIENCE, ISSUER } from "../auth/issuer.ts";
import { tag } from "../fixtures/tools.ts";
import { bundleOfTree, cleanup, releaseKeys, REPO, teachingTree, tempDir } from "../release/tree.ts";

/** A fetch that still serves once this process is locked down (node/RULES.md NODE-11). */
import { fetch } from "../fixtures/fetch-own.ts";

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
      const env = { CLEARSEAL_RELEASE_KEYS: join(DIR, "keys.json"), CLEARSEAL_BUNDLE: join(DIR, "bundle.json"), AUDIT_STORE: "seam-only", CLEARSEAL_EDITION: "@clearseal/fixture", CLEARSEAL_MANIFEST: manifestPath, RCK_RESOURCE_URL: AUDIENCE, AUTH_ISSUER: ISSUER, AUTH_JWKS_URL: `${ISSUER}/jwks`, AUTH_AUDIENCE: AUDIENCE };
      let rechecks = 0;
      const verified: VerifiedRelease = { contains: () => false, digest: "ab".repeat(32), commit: "4d".repeat(20), kid: "0123456789abcdef", keyValidTo: "2099-01-01T00:00:00Z", manifest: readManifestFile(manifestPath), keys: [], recheck: () => (rechecks++, holds), holdLoads: () => undefined, digestOf: () => undefined, spawnWorker: (u) => new Worker(u) };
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
    const v = checkRelease({ entryUrl, edition: "@clearseal/teaching", manifestPath: join(ops, "manifest.json"), keysPath: join(ops, "keys.json"), bundlePath: bundleOfTree(root, "@clearseal/teaching") });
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
    const env = { CLEARSEAL_RELEASE_KEYS: join(DIR, "keys.json"), CLEARSEAL_BUNDLE: join(DIR, "bundle.json"), AUDIT_STORE: "seam-only", CLEARSEAL_EDITION: "@clearseal/fixture", CLEARSEAL_MANIFEST: manifestPath, RCK_RESOURCE_URL: AUDIENCE, AUTH_ISSUER: ISSUER, AUTH_JWKS_URL: `${ISSUER}/jwks`, AUTH_AUDIENCE: AUDIENCE };
    assert.throws(() => PreparedNode.prepare(captureSettings(env), { audit: () => undefined }), (err: unknown) => err instanceof NodeStartError && /no release check ran, and RELEASE_INTEGRITY is not off/.test(err.message));
    const { CLEARSEAL_RELEASE_KEYS: _keys, ...rest } = env;
    void _keys;
    const off = PreparedNode.prepare(captureSettings({ ...rest, RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree" }), { audit: () => undefined });
    assert.deepEqual(off.release, { integrity: "off" });
    void off.close();
    const source = pathToFileURL(join(REPO, "packages", "core", "src", "node", "cli.ts")).href;
    assert.throws(() => checkRelease({ entryUrl: source, edition: "@clearseal/teaching", manifestPath, keysPath: join(DIR, "keys.json"), bundlePath: join(DIR, "bundle.json") }), (err: unknown) => err instanceof ReleaseRefused && err.reason === "not-a-release");
  });
});

void describe("a drift found while the node starts stops it (RI-27)", () => {
  void it("a re-check that fails before the transport is held refuses the start, and the node serves nothing", async () => {
    const manifestPath = join(DIR, "starting-manifest.json");
    writeFileSync(manifestPath, serializeManifest(buildManifest([echo])));
    const env = { CLEARSEAL_RELEASE_KEYS: join(DIR, "keys.json"), CLEARSEAL_BUNDLE: join(DIR, "bundle.json"), AUDIT_STORE: "seam-only", CLEARSEAL_EDITION: "@clearseal/fixture", CLEARSEAL_MANIFEST: manifestPath, RCK_RESOURCE_URL: AUDIENCE, AUTH_ISSUER: ISSUER, AUTH_JWKS_URL: `${ISSUER}/jwks`, AUTH_AUDIENCE: AUDIENCE };
    const verified: VerifiedRelease = { contains: () => false, digest: "cd".repeat(32), commit: "4d".repeat(20), kid: "0123456789abcdef", keyValidTo: "2099-01-01T00:00:00Z", manifest: readManifestFile(manifestPath), keys: [], recheck: () => false, holdLoads: () => undefined, digestOf: () => undefined, spawnWorker: (u) => new Worker(u) };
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
    const v = checkRelease({ entryUrl: pathToFileURL(join(core, "node", "cli.js")).href, edition: "@clearseal/teaching", manifestPath: join(ops, "manifest.json"), keysPath: join(ops, "keys.json"), bundlePath: bundleOfTree(root, "@clearseal/teaching") });
    const worker = pathToFileURL(join(core, "transport", "schema-worker.js"));
    assert.equal(await ask(v, worker), "answered", "the honest worker loads every module through the hook and answers");
    const marker = join(ops, "worker-marker");
    writeFileSync(join(core, "transport", "schema-worker.js"), `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(marker)}, "ran");\n`);
    const changed = await ask(v, worker);
    assert.match(changed, /^error: .*transport\/schema-worker\.js was loaded with bytes that are not the listed ones.*RI-32/, changed);
    assert.ok(!existsSync(marker), "the changed worker module never ran");
  });
});

/** A signed teaching tree with `extra` files written into the core's dist before it is listed, and its check. */
function verifiedTree(extra: Readonly<Record<string, string>> = {}): { root: string; core: string; v: VerifiedRelease; check: { entryUrl: string; manifestPath: string; keysPath: string; bundlePath: string } } {
  const root = teachingTree();
  const core = join(root, "node_modules", "@clearseal", "core", "dist");
  for (const [name, text] of Object.entries(extra)) writeFileSync(join(core, name), text);
  const ops = tempDir();
  const k = releaseKeys();
  const manifest = parseManifest(readFileSync(join(REPO, "pins", "teaching.json"), "utf8"));
  const digest = distributionDigest(distributionListing(root, "@clearseal/teaching"), manifest.manifest_hash);
  writeFileSync(join(ops, "manifest.json"), serializeManifest({ ...manifest, build: signBuild({ commit: "7a".repeat(20), distributionDigest: digest, signer: signerFromPem(k.kid, k.pem), keys: k.keys }) }));
  writeFileSync(join(ops, "keys.json"), JSON.stringify(k.keys));
  const check = { entryUrl: pathToFileURL(join(core, "node", "cli.js")).href, manifestPath: join(ops, "manifest.json"), keysPath: join(ops, "keys.json"), bundlePath: bundleOfTree(root, "@clearseal/teaching") };
  return { root, core, check, v: checkRelease({ ...check, edition: "@clearseal/teaching" }) };
}

void describe("nothing outside the listing resolves (RI-33)", () => {
  void it("a resolution is refused unless it lands on a node built-in or a listed file that is not a native addon", () => {
    const root = tempDir();
    const listed = join(root, "node_modules", "pkg", "index.js");
    const hooks = heldModules(root, [["node_modules/pkg/index.js", "ab".repeat(32)], ["node_modules/pkg/addon.node", "cd".repeat(32)]]);
    const to = (url: string) => () => ({ url });
    const verdict = (url: string): string => {
      try {
        hooks.resolve("x", {}, to(url));
        return "resolves";
      } catch (err) {
        return err instanceof Error && /\(RI-33\)$/.test(err.message) ? "refused" : `threw ${String(err)}`;
      }
    };
    assert.equal(verdict("node:fs"), "resolves", "a node built-in");
    assert.equal(verdict(pathToFileURL(listed).href), "resolves", "a listed file");
    assert.equal(verdict(pathToFileURL(join(root, "node_modules", "pkg", "other.js")).href), "refused", "an unlisted file under the root");
    assert.equal(verdict(pathToFileURL(join(root, "node_modules", "pkg", "addon.node")).href), "refused", "a native addon, even one a listing named");
    assert.equal(verdict(pathToFileURL(join(tempDir(), "outside.js")).href), "refused", "a file outside the root");
    assert.equal(verdict("data:text/javascript,export default 1"), "refused", "a data: URL");
    assert.equal(verdict("https://example.invalid/x.js"), "refused", "another scheme");
    assert.equal(verdict(`${pathToFileURL(listed).href}?fresh=1`), "refused", "a listed file with a search");
    assert.equal(verdict(`${pathToFileURL(listed).href}#again`), "refused", "a listed file with a hash");
  });
});

void describe("no native code after the check (RI-34)", () => {
  /** What a listed probe module reports from inside a worker the release's factory started. */
  const fromWorker = (v: VerifiedRelease, url: URL): Promise<string> =>
    new Promise((resolve) => {
      const w = v.spawnWorker(url);
      w.on("message", (m: string) => {
        resolve(m);
        void w.terminate();
      });
      w.on("error", (err: Error) => resolve(`error: ${err.message}`));
    });

  void it("a schema worker runs with addons disabled: its dlopen refuses before it reads a file", async () => {
    const probe = `import { parentPort } from "node:worker_threads";\nlet r = "ran";\ntry { process.dlopen({ exports: {} }, "/nonexistent/x.node"); } catch (e) { r = String(e.code); }\nparentPort.postMessage(r);\n`;
    const t = verifiedTree({ "probe-dlopen.js": probe });
    assert.equal(await fromWorker(t.v, pathToFileURL(join(t.core, "probe-dlopen.js"))), "ERR_DLOPEN_DISABLED");
  });

  void it("once the check passes, the node's own dlopen refuses a native addon by name", () => {
    const t = verifiedTree();
    // In a child process: the hooks are the process's, and this test runner must not be held to a tree's listing.
    const script = `import { checkRelease } from ${JSON.stringify(pathToFileURL(fileURLToPath(new URL("../../src/release/start-check.ts", import.meta.url))).href)};\nconst v = checkRelease(${JSON.stringify({ ...t.check, edition: "@clearseal/teaching" })});\nv.holdLoads();\ntry { process.dlopen({ exports: {} }, "/nonexistent/x.node"); console.log("dlopen ran"); } catch (e) { console.log(\`\${e.name}:\${e.reason ?? e.code}\`); }\n`;
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" }).trim();
    assert.equal(out, "ReleaseRefused:native-code");
  });
});

void describe("no compile cache (RI-35)", () => {
  void it("a start with the V8 compile cache on is refused by name, before the release check", async () => {
    await assert.rejects(runNode({ NODE_COMPILE_CACHE: join(DIR, "cache") }, []), (err: unknown) => err instanceof SettingsError && /the V8 compile cache is on \(NODE_COMPILE_CACHE\).*RI-35/.test(err.message));
  });
});

/** A release start's environment that reaches the entry's refusals: the check itself is never reached. */
const releaseEnv = (extra: Readonly<Record<string, string>> = {}): Record<string, string> => ({ CLEARSEAL_RELEASE_KEYS: join(DIR, "keys.json"), CLEARSEAL_BUNDLE: join(DIR, "bundle.json"), ...extra });

void describe("no OpenSSL configuration or engine setting on a verified node (RI-34)", () => {
  void it("each OpenSSL setting Node honours refuses start by name, on the command line, in NODE_OPTIONS and in the environment", async () => {
    const cnf = join(DIR, "openssl.cnf");
    writeFileSync(cnf, "# empty\n");
    const cases: [string, Record<string, string>, string[], RegExp][] = [
      ["--openssl-config on the command line", {}, [`--openssl-config=${cnf}`], /--openssl-config \(from the command line\)/],
      ["--openssl-config in NODE_OPTIONS", { NODE_OPTIONS: `--openssl-config=${cnf}` }, [], /--openssl-config \(from NODE_OPTIONS\)/],
      ["--openssl-shared-config", {}, ["--openssl-shared-config"], /--openssl-shared-config/],
      ["--openssl-legacy-provider", { NODE_OPTIONS: "--openssl-legacy-provider" }, [], /--openssl-legacy-provider/],
      ["OPENSSL_CONF", { OPENSSL_CONF: cnf }, [], /OPENSSL_CONF \(from the environment\)/],
      ["OPENSSL_MODULES", { OPENSSL_MODULES: DIR }, [], /OPENSSL_MODULES/],
      ["OPENSSL_ENGINES", { OPENSSL_ENGINES: DIR }, [], /OPENSSL_ENGINES/],
    ];
    for (const [label, extra, argv, named] of cases) {
      await assert.rejects(runNode(releaseEnv(extra), argv), (err: unknown) => err instanceof SettingsError && named.test(err.message) && /RI-34/.test(err.message), label);
    }
  });
});

void describe("no inspector on a verified node (RI-36)", () => {
  void it("every inspector flag refuses a verified start by name; under RELEASE_INTEGRITY=off the debugger stays the operator's choice", async () => {
    for (const [label, extra, argv] of [["--inspect", {}, ["--inspect"]], ["--inspect-brk=0", {}, ["--inspect-brk=0"]], ["--inspect-wait", {}, ["--inspect-wait"]], ["--inspect-port in NODE_OPTIONS", { NODE_OPTIONS: "--inspect-port=0" }, []], ["--debug-port", {}, ["--debug-port=0"]]] as const) {
      await assert.rejects(runNode(releaseEnv(extra), argv), (err: unknown) => err instanceof SettingsError && /inspector lets any local process drive a verified node.*RI-36/.test(err.message), label);
    }
    // Off: the start goes on past the entry's refusals, and fails later for a missing setting, not for the inspector.
    await assert.rejects(runNode({ RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree" }, ["--inspect-brk=0"]), (err: unknown) => err instanceof Error && !/RI-36/.test(err.message));
  });
});

void describe("an inspector already open refuses a verified start (RI-36)", () => {
  void it("an inspector opened before the entry ran, as a SIGUSR1 in the start-up window would, refuses start by name", async () => {
    inspector.open(0, "127.0.0.1");
    try {
      await assert.rejects(runNode(releaseEnv(), []), (err: unknown) => err instanceof SettingsError && /an inspector is open on this process.*RI-36/.test(err.message));
    } finally {
      inspector.close();
    }
  });
});

void describe("the launcher's diagnostics (RI-38)", () => {
  void it("each dynamic-loader variable refuses a verified start by name", async () => {
    for (const name of ["LD_PRELOAD", "LD_AUDIT", "LD_LIBRARY_PATH", "DYLD_INSERT_LIBRARIES", "DYLD_LIBRARY_PATH"]) {
      await assert.rejects(runNode(releaseEnv({ [name]: join(DIR, "lib.so") }), []), (err: unknown) => err instanceof SettingsError && err.message.includes(`${name} (from the environment)`) && /RI-38/.test(err.message), name);
    }
  });

  void it("each diagnostic output refuses a verified start by name: coverage, profiles, reports, trace events, heap snapshots, redirected warnings", async () => {
    const cases: [Record<string, string>, string[], string][] = [
      [{ NODE_V8_COVERAGE: join(DIR, "cov") }, [], "NODE_V8_COVERAGE"],
      [{}, ["--cpu-prof"], "--cpu-prof"],
      [{}, [`--heap-prof-dir=${DIR}`], "--heap-prof-dir"],
      [{}, ["--prof"], "--prof"],
      [{ NODE_OPTIONS: "--report-on-signal" }, [], "--report-on-signal"],
      [{}, [`--report-directory=${DIR}`], "--report-directory"],
      [{}, ["--trace-event-categories=v8"], "--trace-event-categories"],
      [{}, ["--heapsnapshot-signal=SIGUSR2"], "--heapsnapshot-signal"],
      [{}, [`--diagnostic-dir=${DIR}`], "--diagnostic-dir"],
      [{}, [`--redirect-warnings=${join(DIR, "w")}`], "--redirect-warnings"],
    ];
    for (const [extra, argv, name] of cases) {
      await assert.rejects(runNode(releaseEnv(extra), argv), (err: unknown) => err instanceof SettingsError && err.message.includes(name) && /a diagnostic output writes files.*RI-38/.test(err.message), name);
    }
  });
});

void describe("environment names on Windows are case-insensitive (RI-38)", () => {
  void it("the frozen copy upper-cases every name on Windows, so a check reads node_options as NODE_OPTIONS; elsewhere names keep their case", async () => {
    const env = { node_options: "--inspect", openssl_conf: "x", Path: "p" };
    assert.deepEqual({ ...frozenEnv(env, "win32") }, { NODE_OPTIONS: "--inspect", OPENSSL_CONF: "x", PATH: "p" });
    assert.deepEqual({ ...frozenEnv(env, "linux") }, env);
    // End to end on this runner: on Windows the lower-case spelling is the variable, and is refused.
    const cnf = join(DIR, "lower.cnf");
    writeFileSync(cnf, "# empty\n");
    if (process.platform === "win32") await assert.rejects(runNode(releaseEnv({ openssl_conf: cnf }), []), (err: unknown) => err instanceof SettingsError && /OPENSSL_CONF/.test(err.message));
    else await assert.rejects(runNode(releaseEnv({ openssl_conf: cnf }), []), (err: unknown) => !(err instanceof SettingsError && /RI-34/.test(err.message)), "on POSIX openssl_conf is another variable");
  });
});

void describe("environment names that are one name on Windows are refused (RI-38)", () => {
  void it("two names that differ only in case are found on Windows, never elsewhere, and refuse a verified start there by name", async () => {
    const env = { NODE_OPTIONS: "", node_options: "--inspect", Path: "a", PATH: "b", ONLY: "x" };
    assert.deepEqual(caseCollisions(env, "win32"), ["NODE_OPTIONS/node_options", "Path/PATH"]);
    assert.deepEqual(caseCollisions(env, "linux"), []);
    // End to end on this runner: Windows refuses the pair by name; elsewhere they are two variables.
    const pair = { NODE_V8_COVERAGE_X: "", node_v8_coverage_x: "" };
    if (process.platform === "win32") await assert.rejects(runNode(releaseEnv(pair), []), (err: unknown) => err instanceof SettingsError && /NODE_V8_COVERAGE_X\/node_v8_coverage_x.*RI-38/.test(err.message));
    else await assert.rejects(runNode(releaseEnv(pair), []), (err: unknown) => !(err instanceof SettingsError && /one name on Windows/.test(err.message)));
  });
});

void describe("the mount-layout tripwire at start (RI-39)", () => {
  void it("a start whose mountinfo shows the root mounted again is refused by name, knowing the root, and is skipped where there is no mountinfo", () => {
    const t = verifiedTree();
    if (process.platform !== "linux") {
      // Windows and macOS have no mountinfo: the tripwire is skipped, and the tree verifies as it is.
      assert.equal(readMountinfo(), undefined);
      assert.equal(checkRelease({ ...t.check, edition: "@clearseal/teaching" }).digest.length, 64);
      return;
    }
    const base = "1 0 8:1 / / rw - ext4 /dev/sda1 rw";
    assert.throws(
      () => checkRelease({ ...t.check, edition: "@clearseal/teaching", mountinfo: `${base}\n50 1 8:1 / /mnt/again rw - ext4 /dev/sda1 rw\n` }),
      (err: unknown) => err instanceof ReleaseRefused && err.reason === "mount-inside-root" && err.message.includes("/mnt/again") && err.message.includes("RI-39") && err.contains !== undefined,
    );
    // The same tree with only its own mount, and with no mountinfo at all (Windows, macOS), verifies.
    assert.equal(checkRelease({ ...t.check, edition: "@clearseal/teaching", mountinfo: `${base}\n` }).digest.length, 64);
    assert.equal(checkRelease({ ...t.check, edition: "@clearseal/teaching", mountinfo: null }).digest.length, 64);
  });
});
