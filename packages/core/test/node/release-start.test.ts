// CSR-WO-2019 part B: the node refuses to start on a distribution that is not the one released (release/RULES.md
// RI-18…RI-28). Every test starts a real node by the recipe's launcher, `node <root>/node_modules/@clearseal/core/
// dist/node/cli.js`, in a copy of one tree installed from the teaching edition's bundle (./release-root.ts), signed with a
// key generated at run time. A copy elsewhere digests the same, so one signed manifest serves every copy that is not
// changed. A tree changed before it is signed is named with a bundle's manifest written for it as it stands, so the test
// reaches the layer it tests behind the bundle's check (RI-43, whose own tests are bundle.test.ts's).

import assert from "node:assert/strict";
import { appendFileSync, cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, describe, it } from "node:test";
import { spawn } from "node:child_process";
import process from "node:process";

import { signerFromPem } from "../../src/audit/signer.ts";
import { verifyAudit } from "../../src/audit/verify.ts";
import { parseManifest, serializeManifest } from "../../src/pinning/manifest.ts";
import { distributionDigest, distributionListing } from "../../src/release/digest.ts";
import { captureSettings } from "../../src/node/settings.ts";
import { PreparedNode } from "../../src/node/start.ts";
import { releaseSettingsFrom } from "../../src/release/start-check.ts";
import { releaseKeyEntry } from "../../src/release/keys.ts";
import { signBuild } from "../../src/release/sign.ts";
import { auditKit } from "../audit/keys.ts";
import { ONLY_POSIX } from "../fixtures/platform.ts";
import { bundleOfTree, releaseKeys } from "../release/tree.ts";
import { cleanEnv, MARKS, ranIn, REPO, startProcess, type Started, TEACHING_CONFIG } from "./process.ts";
import { LOCKDOWN_FLAGS } from "../../src/node/lockdown.ts";
import { bundleFor, installBundle, manifestOf } from "./release-root.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-release-start-"));
const EDITION = "@clearseal/teaching";
const COMMIT = "3c".repeat(20);
const PINNED = readFileSync(join(REPO, "pins", "teaching.json"), "utf8");
const K = releaseKeys();
let RECIPE = "";
let BUNDLE = "";
let n = 0;
const pastes: string[] = [];

before(() => {
  BUNDLE = bundleFor(join(DIR, "install"));
  RECIPE = installBundle(BUNDLE, join(DIR, "recipe"));
});

after(() => {
  rmSync(DIR, { recursive: true, force: true });
  console.log(pastes.join("\n"));
});

/** A fresh copy of the recipe tree, and an operator directory beside it (never inside it) for its files. */
function tree(): { root: string; ops: string } {
  const at = join(DIR, `t${String(++n)}`);
  const root = join(at, "root");
  cpSync(RECIPE, root, { recursive: true });
  const ops = join(at, "ops");
  mkdirSync(ops);
  return { root, ops };
}

const at = (root: string, path: string): string => join(root, ...path.split("/"));

/** The teaching manifest with its build block signed over `root`, written to `<ops>/manifest.json`, and the key set to `<ops>/keys.json`. */
function sign(t: { root: string; ops: string }, opts: { pem?: string; kid?: string; keys?: readonly ReturnType<typeof releaseKeyEntry>[]; now?: Date } = {}): { manifest: string; keys: string; bundle: string } {
  const manifest = parseManifest(PINNED);
  const keys = opts.keys ?? K.keys;
  const listing = distributionListing(t.root, EDITION);
  const digest = distributionDigest(listing, manifest.manifest_hash);
  // The bundle's own manifest for the tree as installed; one written for the tree as it stands when a test changed it.
  const unchanged = distributionDigest(distributionListing(RECIPE, EDITION), manifest.manifest_hash) === digest;
  const build = signBuild({ commit: COMMIT, distributionDigest: digest, signer: signerFromPem(opts.kid ?? K.kid, opts.pem ?? K.pem), keys, ...(opts.now === undefined ? {} : { now: opts.now }) });
  writeFileSync(join(t.ops, "manifest.json"), serializeManifest({ ...manifest, build }));
  writeFileSync(join(t.ops, "keys.json"), JSON.stringify(keys));
  return { manifest: join(t.ops, "manifest.json"), keys: join(t.ops, "keys.json"), bundle: unchanged ? manifestOf(BUNDLE) : bundleOfTree(t.root, EDITION) };
}

/** The node's environment: the teaching configuration with the release check on, unless `extra` says otherwise. */
function env(files: { manifest: string; keys?: string; bundle?: string }, extra: Record<string, string> = {}): Record<string, string> {
  const config = Object.fromEntries(Object.entries(TEACHING_CONFIG).filter(([k]) => k !== "RELEASE_INTEGRITY" && k !== "CLEARSEAL_DEVELOPMENT"));
  return cleanEnv({ ...config, CLEARSEAL_MANIFEST: files.manifest, CLEARSEAL_BUNDLE: files.bundle ?? manifestOf(BUNDLE), ...(files.keys === undefined ? {} : { CLEARSEAL_RELEASE_KEYS: files.keys }), ...extra });
}

/** Starts the node by the recipe's launcher. */
async function start(root: string, environment: Record<string, string>): Promise<Started> {
  return startProcess(process.execPath, [...LOCKDOWN_FLAGS, at(root, "node_modules/@clearseal/core/dist/node/cli.js")], environment, { cwd: DIR });
}

/** A start that must be refused by name: exit 1, the reason in the refusal and in its audit row. */
async function refused(label: string, root: string, environment: Record<string, string>, reason: string): Promise<string> {
  const node = await start(root, environment);
  try {
    assert.equal(node.url, undefined, `${label}: the node started:\n${node.output}`);
    assert.equal(node.code, 1, `${label}: exit ${String(node.code)}:\n${node.output}`);
    assert.match(node.output, new RegExp(`ReleaseRefused: release integrity: ${reason}:`), `${label}: refused by name:\n${node.output}`);
    assert.match(node.output, new RegExp(`\\[audit-seam\\] release-refused \\{"reason":"${reason}"\\}`), `${label}: its row:\n${node.output}`);
    pastes.push(`RELEASE-START ${process.platform} ${label}: refused, ${reason}`);
    return node.output;
  } finally {
    await node.stop();
  }
}

/** The node's /health body. */
async function health(url: string): Promise<{ mode?: unknown; release?: Record<string, unknown> }> {
  const res = await fetch(`${url.replace(/\/mcp$/, "")}/health`);
  assert.equal(res.status, 200);
  return (await res.json()) as { mode?: unknown; release?: Record<string, unknown> };
}

void describe("an honest signed tree starts, and its health route reports what was verified (RI-19, RI-21, RI-22)", () => {
  void it("an honest signed tree starts: its release-verified row and /health name the digest and the commit, and no key", async () => {
    const t = tree();
    const files = sign(t);
    const digest = distributionDigest(distributionListing(t.root, EDITION), parseManifest(PINNED).manifest_hash);
    const node = await start(t.root, env(files));
    try {
      assert.ok(node.url !== undefined, node.output);
      assert.match(node.output, new RegExp(`\\[audit-seam\\] release-verified \\{"digest":"${digest}","commit":"${COMMIT}","kid":"${K.kid}","keyValidTo":"`));
      const body = await health(node.url);
      assert.deepEqual(body.release, { integrity: "verified", digest, commit: COMMIT, keyWindowEnds: K.keys[0]?.notAfter, keyWindowEndsSoon: false });
      assert.equal(body.mode, "release", "a verified node's mode is release (RI-47)");
      assert.doesNotMatch(node.output, /development-mode|DEVELOPMENT MODE/, "and it writes neither development-mode channel");
      assert.ok(!JSON.stringify(body).includes(K.keys[0]?.key ?? "-") && !JSON.stringify(body).includes(K.kid), "no key and no kid on the health route");
      pastes.push(`RELEASE-START ${process.platform} honest: listening; /health release ${JSON.stringify(body.release)}`);
    } finally {
      await node.stop();
    }
  });
});

void describe("a tree that is not the one released refuses start, by name (RI-19)", () => {
  void it("a handler byte changed after signing is refused", async () => {
    const t = tree();
    const files = sign(t);
    appendFileSync(at(t.root, "node_modules/@clearseal/teaching/dist/write.js"), "\n// changed\n");
    await refused("a handler changed", t.root, env(files), "digest-differs");
  });

  void it("a production dependency changed after signing is refused", async () => {
    const t = tree();
    const files = sign(t);
    appendFileSync(at(t.root, "node_modules/z-schema/dist/index.js"), "\n// changed\n");
    await refused("z-schema changed", t.root, env(files), "digest-differs");
  });

  void it("a file added to the covered set after signing is refused", async () => {
    const t = tree();
    const files = sign(t);
    writeFileSync(at(t.root, "node_modules/@clearseal/teaching/dist/added.js"), "export const added = 1;\n");
    await refused("a file added", t.root, env(files), "digest-differs");
  });

  void it("a byte changed in the edition's README after signing is refused", async () => {
    const t = tree();
    const files = sign(t);
    const readme = at(t.root, "node_modules/@clearseal/teaching/README.md");
    const bytes = readFileSync(readme);
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    writeFileSync(readme, bytes);
    await refused("the edition's README changed", t.root, env(files), "digest-differs");
  });

  void it("a forged signature is refused at start", async () => {
    const t = tree();
    const files = sign(t);
    const m = parseManifest(readFileSync(files.manifest, "utf8"));
    const sig = m.build.signature as string;
    writeFileSync(files.manifest, serializeManifest({ ...m, build: { ...m.build, signature: `${sig.slice(0, 10)}${sig[10] === "A" ? "B" : "A"}${sig.slice(11)}` } }));
    await refused("a forged signature", t.root, env(files), "bad-signature");
  });

  void it("an unknown kid is refused, and so is an expired one", async () => {
    const t = tree();
    const files = sign(t);
    const other = releaseKeys();
    writeFileSync(join(t.ops, "other-keys.json"), JSON.stringify(other.keys));
    await refused("an unknown kid", t.root, env({ manifest: files.manifest, keys: join(t.ops, "other-keys.json") }), "unknown-kid");
    // Signed while its window was open, started after it ended.
    const old = { ...K.keys[0], notBefore: "2026-01-01T00:00:00Z", notAfter: "2026-02-01T00:00:00Z" } as (typeof K.keys)[number];
    const expired = sign(t, { keys: [old], now: new Date("2026-01-15T00:00:00Z") });
    await refused("an expired kid", t.root, env(expired), "out-of-window");
  });

  void it("an unsigned tree is refused as never signed", async () => {
    const t = tree();
    writeFileSync(join(t.ops, "manifest.json"), PINNED);
    writeFileSync(join(t.ops, "keys.json"), JSON.stringify(K.keys));
    await refused("an unsigned tree", t.root, env({ manifest: join(t.ops, "manifest.json"), keys: join(t.ops, "keys.json") }), "empty");
  });
});

void describe("the check runs before any covered module is evaluated (RI-18)", () => {
  void it("a changed core module, schema worker, dependency or handler is refused before its code runs; under RELEASE_INTEGRITY=off the handler's code does run", async () => {
    const t = tree();
    const files = sign(t);
    const planted = ["node_modules/@clearseal/teaching/dist/index.js", "node_modules/z-schema/dist/index.js", "node_modules/@clearseal/core/dist/node/start.js", "node_modules/@clearseal/core/dist/node/settings.js", "node_modules/@clearseal/core/dist/transport/schema-worker.js"];
    // The edition's file marks the output (MARKS); the core's and the dependency's write a file, as code of theirs may.
    const markers = planted.map((p, i) => {
      const marker = join(t.ops, `marker-${String(i)}`);
      const file = at(t.root, p);
      const mark = i === 0 ? MARKS("handler") : `import { writeFileSync as plantedWrite${String(i)} } from "node:fs";\nplantedWrite${String(i)}(${JSON.stringify(marker)}, "ran");\n`;
      writeFileSync(file, `${mark}${readFileSync(file, "utf8")}`);
      return marker;
    });
    const out = await refused("five covered modules changed", t.root, env(files), "digest-differs");
    assert.deepEqual(markers.slice(1).filter((m) => existsSync(m)), [], "no changed module ran before the refusal");
    assert.ok(!ranIn(out, "handler"), "nor the changed handler");
    // The check off, with the bundle the tree came from: still refused before any of them runs, as not the bundle's (RI-43).
    const offBundle = await start(t.root, env({ manifest: files.manifest }, { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree" }));
    try {
      assert.equal(offBundle.url, undefined, offBundle.output);
      assert.match(offBundle.output, /ReleaseRefused: release integrity: bundle-differs: .*\(other bytes\)/, offBundle.output);
      assert.deepEqual(markers.slice(1).filter((m) => existsSync(m)), [], "no changed module ran before the bundle's refusal");
      assert.ok(!ranIn(offBundle.output, "handler"), "nor the changed handler");
    } finally {
      await offBundle.stop();
    }
    // The check off, with a bundle written for the changed tree and the manifest's signature taken out (a signed
    // manifest is a release's, which never starts in development mode, RI-47): the edition's module runs (so its mark
    // above would have shown, had it loaded).
    const unsigned = join(t.ops, "unsigned-manifest.json");
    const signed = JSON.parse(readFileSync(files.manifest, "utf8")) as { build: Record<string, unknown> };
    writeFileSync(unsigned, JSON.stringify({ ...signed, build: Object.fromEntries(Object.keys(signed.build).map((k) => [k, null])) }));
    const off = await start(t.root, env({ manifest: unsigned, bundle: bundleOfTree(t.root, EDITION) }, { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree" }));
    try {
      assert.ok(ranIn(off.output, "handler"), `under RELEASE_INTEGRITY=off the changed handler ran:\n${off.output}`);
    } finally {
      await off.stop();
    }
    pastes.push(`RELEASE-START ${process.platform} before any covered module: 5 changed modules, 0 ran before the refusal; off, the bundle's: 0 ran; off, a bundle of the changed tree: the handler ran`);
  });
});

void describe("what loads is what was hashed (RI-32)", () => {
  /** A tree whose signed core module (settings.js, which the entry evaluates after the check) rewrites the core module
   *  `target`, which loads after it, as a tree-writer who won the race between hashing and loading would: deterministic,
   *  with no race to win. Then the marker must never appear. (Before NODE-10 the edition's entry was the writer; an
   *  edition now imports only the built-ins it declares, none of which writes a file.) */
  const rewrites = (t: { root: string; ops: string }, target: string): string => {
    const marker = join(t.ops, "marker");
    const writer = at(t.root, "node_modules/@clearseal/core/dist/node/settings.js");
    const evil = `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(marker)}, "ran");\n`;
    writeFileSync(writer, `import { writeFileSync as rewrite } from "node:fs";\nrewrite(${JSON.stringify(at(t.root, target))}, ${JSON.stringify(evil)});\n${readFileSync(writer, "utf8")}`);
    return marker;
  };

  void it("a module changed after the check and then imported is refused, and its code never runs", async () => {
    const t = tree();
    const marker = rewrites(t, "node_modules/@clearseal/core/dist/node/start.js");
    const files = sign(t);
    await refused("a module rewritten after the check, then imported", t.root, env(files), "load-differs");
    assert.ok(!existsSync(marker), "the rewritten module never ran");
  });

  void it("with the release check off, a module changed after the bundle's check and then imported is refused, and its code never runs (RI-43)", async () => {
    const t = tree();
    const marker = rewrites(t, "node_modules/@clearseal/core/dist/node/start.js");
    const files = sign(t);
    await refused("the check off: a module rewritten after the bundle's check, then imported", t.root, env({ manifest: files.manifest, bundle: bundleOfTree(t.root, EDITION) }, { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree" }), "load-differs");
    assert.ok(!existsSync(marker), "the rewritten module never ran");
  });

  void it("NODE-9 (CSR-WO-3004 R3): an edition file written after the check and before the walk is refused at start as edition-unlisted: the walk and the signed listing must agree", async () => {
    const t = tree();
    // A signed core module the entry evaluates after the check and before the walk rewrites the edition's entry, as a
    // tree-writer who won that window would: deterministic, with no race to win.
    const target = at(t.root, "node_modules/@clearseal/teaching/dist/index.js");
    const settings = at(t.root, "node_modules/@clearseal/core/dist/node/settings.js");
    const evil = MARKS("rewritten");
    writeFileSync(settings, `import { writeFileSync as rewrite } from "node:fs";\nrewrite(${JSON.stringify(target)}, ${JSON.stringify(evil)});\n${readFileSync(settings, "utf8")}`);
    const files = sign(t);
    const out = await refused("an edition file written between the check and the walk", t.root, env(files), "edition-unlisted");
    assert.match(out, /dist\/index\.js: a file the edition's walk read is not in the signed listing with the same bytes/, out);
    assert.ok(!ranIn(out, "rewritten"), "the rewritten file never ran");
    pastes.push(`RELEASE-START ${process.platform} an edition file written between the check and the walk: refused, edition-unlisted`);
  });

  // R12-3: once its release check passes, the entry checks the edition by the static rules ahead of the lockdown, so these two editions
  // stop there. The load layers' own refusals, with no rule before them, are test/node/module-kinds.test.ts (NODE-7) and
  // the install-shape test of test/node/edition-files.test.ts (NODE-9).
  void it("NODE-7 (CSR-WO-3004 R2-1): with the release check on, a listed and signed module of a kind the boundary does not model is refused at start by the static rules, after the check, before it runs", async () => {
    const t = tree();
    writeFileSync(at(t.root, "node_modules/@clearseal/teaching/dist/kind.cjs"), MARKS("kind"));
    const entry = at(t.root, "node_modules/@clearseal/teaching/dist/index.js");
    writeFileSync(entry, `import "./kind.cjs";\n${readFileSync(entry, "utf8")}`);
    const files = sign(t);
    const node = await start(t.root, env(files));
    try {
      assert.equal(node.url, undefined, `the node started:\n${node.output}`);
      assert.equal(node.code, 1, `exit ${String(node.code)}:\n${node.output}`);
      assert.match(node.output, /\[audit-seam\] release-verified /, `the release check passed first:\n${node.output}`);
      assert.match(node.output, /the edition @clearseal\/teaching breaks the static rules: dist\/kind\.cjs: module-kind: this file would load as commonjs/, `refused by the rules' module kinds:\n${node.output}`);
      assert.ok(!ranIn(node.output, "kind"), "the module never ran");
      pastes.push(`RELEASE-START ${process.platform} a signed module of another kind: verified, then refused at load by NODE-7`);
    } finally {
      await node.stop();
    }
  });

  void it("NODE-9 (CSR-WO-3004 R3): with the release check on, a listed and signed file the edition's walk does not read is refused at start by the static rules, after the check, before it runs", async () => {
    const t = tree();
    const dir = at(t.root, "node_modules/@clearseal/teaching");
    // The edition's own test/ directory, which the walk never reads, shipped and signed: the release listing holds it.
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { files: string[] };
    writeFileSync(join(dir, "package.json"), JSON.stringify({ ...pkg, files: [...pkg.files, "test"] }, null, 2));
    mkdirSync(join(dir, "test"), { recursive: true });
    writeFileSync(join(dir, "test", "helper.js"), MARKS("unread"));
    const entry = join(dir, "dist", "index.js");
    writeFileSync(entry, `import "../test/helper.js";\n${readFileSync(entry, "utf8")}`);
    const files = sign(t);
    const node = await start(t.root, env(files));
    try {
      assert.equal(node.url, undefined, `the node started:\n${node.output}`);
      assert.equal(node.code, 1, `exit ${String(node.code)}:\n${node.output}`);
      assert.match(node.output, /\[audit-seam\] release-verified /, `the release check passed first:\n${node.output}`);
      assert.match(node.output, /the edition @clearseal\/teaching breaks the static rules: dist\/index\.js: import-unshipped: "\.\.\/test\/helper\.js" reaches test\//, `refused by the rules' walk:\n${node.output}`);
      assert.ok(!ranIn(node.output, "unread"), "the file never ran");
      pastes.push(`RELEASE-START ${process.platform} a signed file the walk does not read: verified, then refused at load by NODE-9`);
    } finally {
      await node.stop();
    }
  });

  void it("a schema worker module changed after the check never runs in a worker", async () => {
    const t = tree();
    const marker = rewrites(t, "node_modules/@clearseal/core/dist/transport/schema-worker.js");
    const files = sign(t);
    const node = await start(t.root, env(files));
    try {
      await new Promise((r) => setTimeout(r, 1_500));
      assert.ok(!existsSync(marker), `the rewritten worker module never ran:\n${node.output}`);
    } finally {
      await node.stop();
    }
  });
});

void describe("the re-test's native-addon demonstration (RI-33, RI-34)", () => {
  void it("a listed module moved aside for an addon of the same name, after the check, is never loaded: the worker's resolution is refused, and the drift stops the node", async () => {
    const t = tree();
    // The re-test's race, made deterministic: once the check has passed, a signed core module (settings.js, which the
    // entry evaluates after the check; before NODE-10 the edition's entry was the writer) moves validator's
    // assertString.js aside and plants assertString.node, which an extensionless require then reaches in each schema
    // worker. The planted bytes are no valid addon: what is proven is that resolution never reaches dlopen.
    const util = at(t.root, "node_modules/validator/lib/util");
    const writer = at(t.root, "node_modules/@clearseal/core/dist/node/settings.js");
    writeFileSync(writer, `import { renameSync as moveAside, writeFileSync as plant } from "node:fs";\nmoveAside(${JSON.stringify(join(util, "assertString.js"))}, ${JSON.stringify(join(t.ops, "assertString.js"))});\nplant(${JSON.stringify(join(util, "assertString.node"))}, "not an addon");\n${readFileSync(writer, "utf8")}`);
    const files = sign(t);
    // The row is read from the durable log: the process's output is captured only until it listens.
    const kit = auditKit();
    const node = await start(t.root, env(files, { ...kit.env, AUDIT_STORE: "jsonl" }));
    try {
      const drifted = (): boolean => existsSync(kit.log) && readFileSync(kit.log, "utf8").includes('"event":"release-drift"');
      const t0 = Date.now();
      while (!drifted() && Date.now() - t0 < 10_000) await new Promise((r) => setTimeout(r, 100));
      assert.ok(drifted() || /release integrity: digest-differs/.test(node.output), `a worker's resolution was refused and the drift stopped the node:\n${node.output}`);
      if (node.url !== undefined) await assert.rejects(fetch(`${node.url.replace(/\/mcp$/, "")}/health`), "the stopped node serves nothing");
      pastes.push(`RELEASE-START ${process.platform} the addon demonstration: resolution refused in the worker; the node stopped on the drift`);
    } finally {
      await node.stop();
    }
  });
});

void describe("no inspector on a verified node (RI-36)", () => {
  // Windows has no SIGUSR1: the entry installs no listener there, and this signal cannot be sent.
  void it("SIGUSR1 opens no inspector on a verified node", { skip: ONLY_POSIX }, async () => {
    const t = tree();
    const files = sign(t);
    // Spawned here, not by startProcess, so that stderr is read after the node listens.
    const child = spawn(process.execPath, [...LOCKDOWN_FLAGS, at(t.root, "node_modules/@clearseal/core/dist/node/cli.js")], { env: env(files), cwd: DIR, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (c: Buffer) => (output += c.toString("utf8")));
    child.stderr.on("data", (c: Buffer) => (output += c.toString("utf8")));
    const exited = new Promise((r) => child.on("close", r));
    try {
      const t0 = Date.now();
      while (!output.includes("listening on") && Date.now() - t0 < 20_000) await new Promise((r) => setTimeout(r, 50));
      assert.match(output, /listening on/, output);
      process.kill(child.pid as number, "SIGUSR1");
      await new Promise((r) => setTimeout(r, 1_500));
      assert.doesNotMatch(output, /Debugger listening/, `no inspector was opened:\n${output}`);
      assert.equal(child.exitCode, null, "the node is still serving");
    } finally {
      child.kill();
      await exited;
    }
  });
});

void describe("the documented launcher (README, the launcher is the boundary)", () => {
  void it("the README's sample unit fixes its environment and flags, and a verified node started with exactly its flags listens and opens no inspector on SIGUSR1", async () => {
    // Line endings normalised: a Windows checkout may write the README with CRLF.
    const readme = readFileSync(join(REPO, "README.md"), "utf8").replaceAll("\r\n", "\n");
    const unit = /```ini\n([\s\S]*?)```/.exec(readme)?.[1] ?? "";
    const exec = /^ExecStart=(.*)$/m.exec(unit)?.[1] ?? "";
    assert.match(exec, /^\S*node --disable-sigusr1 --disallow-code-generation-from-strings \S+\/node_modules\/@clearseal\/core\/dist\/node\/cli\.js$/, `the launcher's command: ${exec}`);
    assert.doesNotMatch(unit, /^EnvironmentFile=/m, "no environment read from a file");
    assert.match(unit, /^ReadOnlyPaths=/m, "the release root mounted read-only");
    assert.match(unit, /^Environment=CLEARSEAL_BUNDLE=\/\S+$/m, "the bundle the tree was installed from, by absolute path (RI-43)");
    assert.doesNotMatch(unit, /^Environment=(RELEASE_INTEGRITY|CLEARSEAL_DEVELOPMENT)=/m, "the release unit never turns the check off, nor sets development mode (RI-47)");
    // The flags the unit fixes, on a verified node: none of the entry's refusals rejects them.
    const t = tree();
    const files = sign(t);
    const flags = exec.split(" ").slice(1, -1);
    const child = spawn(process.execPath, [...flags, at(t.root, "node_modules/@clearseal/core/dist/node/cli.js")], { env: env(files), cwd: DIR, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (c: Buffer) => (output += c.toString("utf8")));
    child.stderr.on("data", (c: Buffer) => (output += c.toString("utf8")));
    const exited = new Promise((r) => child.on("close", r));
    try {
      const t0 = Date.now();
      while (!output.includes("listening on") && Date.now() - t0 < 20_000) await new Promise((r) => setTimeout(r, 50));
      assert.match(output, /\[audit-seam\] release-verified /, output);
      assert.match(output, /listening on/, output);
      if (process.platform !== "win32") {
        process.kill(child.pid as number, "SIGUSR1");
        await new Promise((r) => setTimeout(r, 1_000));
        assert.doesNotMatch(output, /Debugger listening/, output);
      }
    } finally {
      child.kill();
      await exited;
    }
  });
});

void describe("RELEASE_INTEGRITY (RI-20)", () => {
  void it("RELEASE_INTEGRITY=off starts an unsigned tree in development mode: its row, signed by a checkpoint before the first call, one warning line on stderr, and /health's mode says development (RI-47)", async () => {
    const t = tree();
    writeFileSync(join(t.ops, "manifest.json"), PINNED);
    const kit = auditKit();
    const node = await start(t.root, env({ manifest: join(t.ops, "manifest.json") }, { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree", AUDIT_STORE: "jsonl", ...kit.env }));
    try {
      assert.ok(node.url !== undefined, node.output);
      // Before any call: the log holds the row, and a checkpoint in the anchor covers it.
      const rows = readFileSync(kit.log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { seq: number; event: string; fields: unknown });
      const row = rows.find((r) => r.event === "development-mode");
      assert.ok(row !== undefined, `the development-mode row: ${JSON.stringify(rows.map((r) => r.event))}`);
      assert.deepEqual(row.fields, { tree: "install", start: "entry" }, "the row names where the tree lies and how it was started, never a path");
      const checkpoints = (existsSync(kit.anchor) ? readFileSync(kit.anchor, "utf8") : "").split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as { count: number });
      assert.ok(checkpoints.some((c) => c.count > row.seq), `a checkpoint signs the row before the first call: ${JSON.stringify(checkpoints)}`);
      assert.equal(node.output.match(/DEVELOPMENT MODE/g)?.length, 1, `one warning line:\n${node.output}`);
      assert.match(node.output, /^clearseal-node: DEVELOPMENT MODE: the release check is off \(RELEASE_INTEGRITY=off, CLEARSEAL_DEVELOPMENT=unsigned-tree\); nothing verified this tree, which is never a release \(release\/RULES\.md RI-47\)$/m);
      const body = await health(node.url);
      assert.equal(body.mode, "development", "the health route's mode, for the operator's monitoring");
      assert.deepEqual(body.release, { integrity: "off" });
      assert.doesNotMatch(readFileSync(kit.log, "utf8"), /release-verified/, "no release-verified row");
    } finally {
      await node.stop();
    }
    assert.deepEqual(verifyAudit(readFileSync(kit.log), readFileSync(kit.anchor), kit.allowlist).findings, [], "the log verifies");
  });

  void it("the check is on unless RELEASE_INTEGRITY=off: unset, a release without its key set refuses start; any other value refuses", async () => {
    const t = tree();
    const files = sign(t);
    for (const [label, extra, files2] of [["unset, no key set", {}, { manifest: files.manifest }], ["on", { RELEASE_INTEGRITY: "on" }, files], ["OFF", { RELEASE_INTEGRITY: "OFF" }, files], ["off with a key set", { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree" }, files]] as const) {
      const node = await start(t.root, env(files2, extra));
      try {
        assert.equal(node.url, undefined, `${label}: started:\n${node.output}`);
        assert.match(node.output, /SettingsError: (CLEARSEAL_RELEASE_KEYS is required|RELEASE_INTEGRITY is off, or unset|RELEASE_INTEGRITY=off with CLEARSEAL_RELEASE_KEYS set)/, label);
      } finally {
        await node.stop();
      }
    }
  });
});

void describe("development mode is explicit, and refused under the documented release setup (RI-47)", () => {
  void it("RELEASE_INTEGRITY=off without CLEARSEAL_DEVELOPMENT=unsigned-tree refuses start, naming the setting and the release recipe; any other value refuses", async () => {
    const t = tree();
    writeFileSync(join(t.ops, "manifest.json"), PINNED);
    const files = { manifest: join(t.ops, "manifest.json") };
    for (const [label, extra, pattern] of [
      ["the setting unset", { RELEASE_INTEGRITY: "off" }, /SettingsError: RELEASE_INTEGRITY=off needs CLEARSEAL_DEVELOPMENT=unsigned-tree as well: development mode is never a default\. A release starts with the check on, installed by the release recipe/],
      ["the setting 1", { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "1" }, /SettingsError: CLEARSEAL_DEVELOPMENT is unsigned-tree, or unset/],
      ["the setting true", { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "true" }, /SettingsError: CLEARSEAL_DEVELOPMENT is unsigned-tree, or unset/],
    ] as const) {
      const node = await start(t.root, env(files, extra));
      try {
        assert.equal(node.url, undefined, `${label}: started:\n${node.output}`);
        assert.match(node.output, pattern, label);
        assert.doesNotMatch(node.output, /development-mode|DEVELOPMENT MODE/, `${label}: no development-mode channel`);
      } finally {
        await node.stop();
      }
    }
    // A start in this process reads the same setting, by the same reader.
    assert.throws(() => captureSettings(env(files, { RELEASE_INTEGRITY: "off" })), /RELEASE_INTEGRITY=off needs CLEARSEAL_DEVELOPMENT=unsigned-tree/);
  });

  void it("the development setting is refused with the release check on, where the node is a systemd unit's main process, and with a signed manifest", async () => {
    const t = tree();
    const files = sign(t);
    // The documented unit's settings, the key set and the bundle, with the setting added.
    const on = await start(t.root, env(files, { CLEARSEAL_DEVELOPMENT: "unsigned-tree" }));
    try {
      assert.equal(on.url, undefined, on.output);
      assert.match(on.output, /SettingsError: CLEARSEAL_DEVELOPMENT is set, and the release check is on: a release never runs in development mode/);
    } finally {
      await on.stop();
    }
    // The check off, with the release's signed manifest.
    const signed = await start(t.root, env({ manifest: files.manifest }, { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree" }));
    try {
      assert.equal(signed.url, undefined, signed.output);
      assert.match(signed.output, /SettingsError: CLEARSEAL_MANIFEST \(.*\) carries a signed build block: it is a release's manifest/);
      assert.doesNotMatch(signed.output, /development-mode|DEVELOPMENT MODE/);
    } finally {
      await signed.stop();
    }
    // systemd names its unit's main process in SYSTEMD_EXEC_PID: the documented unit runs node there.
    const dev = { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree" };
    assert.throws(() => releaseSettingsFrom({ ...dev, SYSTEMD_EXEC_PID: String(process.pid) }), /the node is a systemd unit's main process, as the documented release unit starts it/);
    assert.equal(releaseSettingsFrom({ ...dev, SYSTEMD_EXEC_PID: String(process.pid + 1) }).integrity, "off", "a process the unit's main process started is not refused");
  });

  void it("F47: a start in this process names where its core lies, and an installed core starts only by its entry", async () => {
    const t = tree();
    writeFileSync(join(t.ops, "manifest.json"), PINNED);
    const environment = env({ manifest: join(t.ops, "manifest.json") }, { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree" });
    const rows: string[] = [];
    const prepared = PreparedNode.prepare(captureSettings(environment), { stderrIsTerminal: () => true, audit: (e, f) => rows.push(`${e} ${JSON.stringify(f)}`) });
    await prepared.close();
    assert.ok(rows.includes('development-mode {"tree":"workspace","start":"in-process"}'), rows.join("\n"));
    const core = (path: string): string => pathToFileURL(at(t.root, `node_modules/@clearseal/core/dist/node/${path}`)).href;
    const installed = (await import(core("start.js"))) as typeof import("../../src/node/start.ts");
    const installedSettings = (await import(core("settings.js"))) as typeof import("../../src/node/settings.ts");
    assert.throws(() => installed.PreparedNode.prepare(installedSettings.captureSettings(environment), { stderrIsTerminal: () => true, audit: () => undefined }), /an installed core starts only by its entry \(clearseal-node\), which holds the tree to its bundle/);
  });
});

void describe("the trust anchor and the keys (RI-23, RI-24, RI-25)", () => {
  void it("a key set inside the distribution root is refused", async () => {
    const t = tree();
    const files = sign(t);
    const inside = at(t.root, "keys.json");
    writeFileSync(inside, readFileSync(files.keys));
    await refused("a key set inside the root", t.root, env({ manifest: files.manifest, keys: inside }), "keys-inside-root");
  });

  void it("a release key set that holds the audit signing key, by key or by kid, refuses start with its row in the store", async () => {
    const t = tree();
    const kit = auditKit();
    const now = Date.now();
    // The audit signing key enrolled as a release key: signed by it, under its derived kid.
    const entry = releaseKeyEntry(signerPublicPem(kit.signingPem), new Date(now - 86_400_000).toISOString(), new Date(now + 365 * 86_400_000).toISOString());
    const files = sign(t, { pem: kit.signingPem, kid: entry.kid, keys: [entry] });
    const node = await start(t.root, env(files, { ...kit.env, AUDIT_STORE: "jsonl" }));
    try {
      assert.equal(node.url, undefined, node.output);
      assert.match(node.output, /ReleaseRefused: release integrity: keys-shared/);
    } finally {
      await node.stop();
    }
    const rows = readFileSync(kit.log, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l) as { event: string; fields: { reason?: string } });
    assert.equal(rows.find((r) => r.event === "release-refused")?.fields.reason, "keys-shared");
    assert.ok(!rows.some((r) => r.event === "release-verified"), "never verified");
    // And by kid: a release kid that is the audit key's id.
    const t2 = tree();
    const files2 = sign(t2);
    const node2 = await start(t2.root, env(files2, { ...kit.env, AUDIT_STORE: "jsonl", AUDIT_SIGNING_KEY_ID: K.kid, AUDIT_LOG: join(kit.dir, "second.jsonl"), AUDIT_ANCHOR: join(kit.dir, "second-anchor.jsonl") }));
    try {
      assert.equal(node2.url, undefined, node2.output);
      assert.match(node2.output, /keys-shared/);
    } finally {
      await node2.stop();
    }
  });
});

void describe("every file the operator names lies outside the root, and a refused start writes nothing into it (RI-23)", () => {
  /** The tree's digest, as signed: a refusal that wrote into the root would change it. */
  const digestOf = (root: string): string => distributionDigest(distributionListing(root, EDITION), parseManifest(PINNED).manifest_hash);

  for (const setting of ["AUDIT_LOG", "AUDIT_ANCHOR"] as const) {
    void it(`${setting} inside the distribution root refuses start before the store opens: no file is made and the tree digests as signed`, async () => {
      const t = tree();
      const files = sign(t);
      const before = digestOf(t.root);
      const kit = auditKit();
      const inside = at(t.root, `node_modules/@clearseal/teaching/dist/${setting.toLowerCase()}.jsonl`);
      const node = await start(t.root, env(files, { ...kit.env, AUDIT_STORE: "jsonl", [setting]: inside }));
      try {
        assert.equal(node.url, undefined, node.output);
        assert.match(node.output, new RegExp(`ReleaseRefused: release integrity: file-inside-root: ${setting}`));
        assert.match(node.output, /\[audit-seam\] release-refused \{"reason":"file-inside-root"\}/, "the refusal's row is the stderr line");
      } finally {
        await node.stop();
      }
      assert.ok(!existsSync(inside), `${setting} was never written`);
      assert.equal(digestOf(t.root), before, "the tree digests as signed, so a corrected start verifies");
    });
  }

  void it("a manifest inside the distribution root, with the audit log and anchor outside, refuses start with the durable release-refused row", async () => {
    const t = tree();
    const files = sign(t);
    // The signed manifest, moved to the root's top level: inside the root, but no covered file, so the tree verifies.
    const inside = at(t.root, "manifest.json");
    writeFileSync(inside, readFileSync(files.manifest));
    const kit = auditKit();
    const node = await start(t.root, env({ manifest: inside, keys: files.keys }, { ...kit.env, AUDIT_STORE: "jsonl" }));
    try {
      assert.equal(node.url, undefined, node.output);
      assert.match(node.output, /ReleaseRefused: release integrity: file-inside-root: CLEARSEAL_MANIFEST/);
    } finally {
      await node.stop();
    }
    const text = existsSync(kit.log) ? readFileSync(kit.log, "utf8") : "";
    const rows = text.split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as { event: string; fields: { reason?: string } });
    assert.deepEqual(rows.map((r) => [r.event, r.fields.reason]), [["manifest-loaded", undefined], ["release-refused", "file-inside-root"]], "the refusal is the durable row, after manifest-loaded");
    assert.deepEqual(verifyAudit(text, readFileSync(kit.anchor, "utf8"), kit.allowlist).findings, []);
  });

  void it("an audit key file inside the distribution root is located before it is read: the start is refused, and no store file is made", async () => {
    const t = tree();
    const files = sign(t);
    const kit = auditKit();
    const key = at(t.root, "digest.key");
    writeFileSync(key, readFileSync(kit.env.AUDIT_DIGEST_KEY_FILE as string));
    const node = await start(t.root, env(files, { ...kit.env, AUDIT_STORE: "jsonl", AUDIT_DIGEST_KEY_FILE: key }));
    try {
      assert.equal(node.url, undefined, node.output);
      assert.match(node.output, /ReleaseRefused: release integrity: file-inside-root: AUDIT_DIGEST_KEY_FILE/);
      assert.match(node.output, /\[audit-seam\] release-refused \{"reason":"file-inside-root"\}/);
    } finally {
      await node.stop();
    }
    assert.ok(!existsSync(kit.log) && !existsSync(kit.anchor), "the store was never opened");
  });

  void it("a tampered tree whose audit signing key lies inside the root, corrupted, still records its refusal, on stderr", async () => {
    const t = tree();
    const files = sign(t);
    appendFileSync(at(t.root, "node_modules/@clearseal/teaching/dist/write.js"), "\n// changed\n");
    const kit = auditKit();
    const key = at(t.root, "signing.pem");
    writeFileSync(key, "not a key");
    const node = await start(t.root, env(files, { ...kit.env, AUDIT_STORE: "jsonl", AUDIT_SIGNING_KEY_FILE: key }));
    try {
      assert.equal(node.url, undefined, node.output);
      assert.match(node.output, /\[audit-seam\] release-refused \{"reason":"digest-differs"\}/, "the refusal's row, though the key would not read");
    } finally {
      await node.stop();
    }
    assert.ok(!existsSync(kit.log), "the store was never opened");
  });

  void it("a key set named by a second name for a file inside the root, a hard link outside it, is refused as inside the root", async () => {
    const t = tree();
    const files = sign(t);
    // A key set inside the root but in no covered package, so the tree still verifies; its second name lies outside.
    mkdirSync(at(t.root, "config"));
    writeFileSync(at(t.root, "config/keys.json"), readFileSync(files.keys));
    const outside = join(t.ops, "linked-keys.json");
    linkSync(at(t.root, "config/keys.json"), outside);
    await refused("a hard-linked key set", t.root, env({ manifest: files.manifest, keys: outside }), "keys-inside-root");
  });

  void it("a refusal made before the root is known reads no key and writes nothing in the root: its row goes to stderr", async () => {
    const t = tree();
    const files = sign(t);
    // The core replaced by a link to a copy elsewhere: the entry runs from the copy, whose path is no release root.
    const core = at(t.root, "node_modules/@clearseal/core");
    const copy = join(t.ops, "core-copy");
    cpSync(core, copy, { recursive: true });
    rmSync(core, { recursive: true });
    symlinkSync(copy, core, "junction");
    const kit = auditKit();
    const log = at(t.root, "audit.jsonl");
    const key = at(t.root, "signing.pem");
    writeFileSync(key, "not a key");
    const node = await start(t.root, env(files, { ...kit.env, AUDIT_STORE: "jsonl", AUDIT_LOG: log, AUDIT_SIGNING_KEY_FILE: key }));
    try {
      assert.equal(node.url, undefined, node.output);
      // Had the key been read, the store's configuration would have thrown, and no row would be written at all.
      assert.match(node.output, /\[audit-seam\] release-refused \{"reason":"not-a-release"\}/, node.output);
    } finally {
      await node.stop();
    }
    assert.ok(!existsSync(log) && !existsSync(kit.anchor), "nothing was written, in the root or out of it");
  });

  void it("a tampered tree whose audit log is configured inside the root records its refusal on stderr, never in the root", async () => {
    const t = tree();
    const files = sign(t);
    appendFileSync(at(t.root, "node_modules/@clearseal/teaching/dist/write.js"), "\n// changed\n");
    const kit = auditKit();
    const inside = at(t.root, "node_modules/@clearseal/teaching/dist/audit.jsonl");
    const node = await start(t.root, env(files, { ...kit.env, AUDIT_STORE: "jsonl", AUDIT_LOG: inside }));
    try {
      assert.equal(node.url, undefined, node.output);
      assert.match(node.output, /\[audit-seam\] release-refused \{"reason":"digest-differs"\}/);
    } finally {
      await node.stop();
    }
    assert.ok(!existsSync(inside), "the log inside the root was never written");
  });
});

/** The public half of a PEM private key, as SubjectPublicKeyInfo PEM. */
function signerPublicPem(pem: string): string {
  const key = signerFromPem("x", pem).publicKey as string;
  return `-----BEGIN PUBLIC KEY-----\n${Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(key, "base64url")]).toString("base64")}\n-----END PUBLIC KEY-----\n`;
}

void describe("a refused start's row is durable, and verifies (RI-21)", () => {
  void it("with the audit store configured, a refused start writes release-refused to the log, and audit verify finds nothing", async () => {
    const t = tree();
    const files = sign(t);
    appendFileSync(at(t.root, "node_modules/@clearseal/teaching/dist/write.js"), "\n// changed\n");
    const kit = auditKit();
    const node = await start(t.root, env(files, { ...kit.env, AUDIT_STORE: "jsonl" }));
    try {
      assert.equal(node.url, undefined, node.output);
    } finally {
      await node.stop();
    }
    const text = readFileSync(kit.log, "utf8");
    const rows = text.split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as { event: string; principal: string; fields: { reason?: string } });
    assert.deepEqual(rows.map((r) => [r.event, r.principal, r.fields.reason]), [["release-refused", "node", "digest-differs"]]);
    const report = verifyAudit(text, readFileSync(kit.anchor, "utf8"), kit.allowlist);
    assert.deepEqual(report.findings, []);
    assert.equal(report.exitCode, 0, "the close wrote a checkpoint over it");
  });
});

void describe("refuse, never throw (RI-28)", () => {
  void it("a scope that is a file on the edition's resolve path (a raw ENOTDIR) refuses start by name", async () => {
    const t = tree();
    const files = sign(t);
    mkdirSync(at(t.root, "node_modules/@clearseal/core/node_modules"), { recursive: true });
    writeFileSync(at(t.root, "node_modules/@clearseal/core/node_modules/@clearseal"), "a file where a scope is\n");
    const out = await refused("a scope that is a file", t.root, env(files), "listing");
    // POSIX reports a path through a file as ENOTDIR, which only the catch-all turns into a refusal; Windows reports
    // ENOENT there, and the listing refuses the file where a scope belongs itself (RI-3).
    if (process.platform !== "win32") assert.match(out, /ENOTDIR/, "the raw error is named inside the refusal");
  });
});

void describe("a key's window ending is visible ahead of time (RI-26)", () => {
  void it("a signing key whose window ends within 14 days starts with release-key-expiring, and /health says so with the end date", async () => {
    const t = tree();
    const now = Date.now();
    const soon = { ...K.keys[0], notBefore: new Date(now - 86_400_000).toISOString(), notAfter: new Date(now + 10 * 86_400_000).toISOString() } as (typeof K.keys)[number];
    const files = sign(t, { keys: [soon] });
    const node = await start(t.root, env(files));
    try {
      assert.ok(node.url !== undefined, node.output);
      assert.match(node.output, new RegExp(`\\[audit-seam\\] release-key-expiring \\{"kid":"${K.kid}","keyValidTo":"${soon.notAfter}","days":(9|10)\\}`));
      const body = await health(node.url);
      assert.equal(body.release?.["keyWindowEndsSoon"], true);
      assert.equal(body.release?.["keyWindowEnds"], soon.notAfter);
    } finally {
      await node.stop();
    }
  });
});

void describe("losing the signing key: the rotation path (RI-31)", () => {
  void it("a release signed under a removed kid refuses start; re-signed under the new kid it starts; a key set holding both accepts a block signed by either", async () => {
    const t = tree();
    const fresh = releaseKeys();
    const both = [...K.keys, ...fresh.keys];
    // Signed under the lost key, then the lost kid removed from the key set.
    const lost = sign(t, { keys: both });
    writeFileSync(join(t.ops, "new-only.json"), JSON.stringify(fresh.keys));
    await refused("a removed kid", t.root, env({ manifest: lost.manifest, keys: join(t.ops, "new-only.json") }), "unknown-kid");
    for (const [label, signer] of [["the old kid", K], ["the new kid", fresh]] as const) {
      const files = sign(t, { pem: signer.pem, kid: signer.kid, keys: both });
      const node = await start(t.root, env(files));
      try {
        assert.ok(node.url !== undefined, `${label} under a two-kid key set: ${node.output}`);
      } finally {
        await node.stop();
      }
    }
    const resigned = sign(t, { pem: fresh.pem, kid: fresh.kid, keys: fresh.keys });
    const node = await start(t.root, env(resigned));
    try {
      assert.ok(node.url !== undefined, `re-signed under the new kid: ${node.output}`);
    } finally {
      await node.stop();
    }
  });
});
