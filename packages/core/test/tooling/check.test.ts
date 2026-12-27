// CSR-WO-3003 R7: CI runs the repository's gates with Node directly (scripts/check.mjs), never through npm, whose own
// configuration can make `npm run` exit 0 having run nothing: a script-shell of `undefined` or with a newline in it, a
// workspaces setting with if-present, or a shell taken from PATH or ComSpec.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import process from "node:process";

import { removeAtExit } from "../fixtures/tmp.ts";

const ROOT = resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const WORKFLOWS = join(ROOT, ".github/workflows");
/** This process's environment without its NODE_* variables (node:test sets its own), which the gate refuses. */
const ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^NODE_/i.test(name)));

/** Every `run:` command of every workflow, one line each, with its file. */
function runLines(): { file: string; line: string }[] {
  const out: { file: string; line: string }[] = [];
  for (const file of readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f))) {
    let inBlock = false;
    let indent = 0;
    for (const raw of readFileSync(join(WORKFLOWS, file), "utf8").split("\n")) {
      const at = raw.search(/\S/);
      const text = raw.trim();
      if (inBlock && at > indent) {
        out.push({ file, line: text });
        continue;
      }
      inBlock = false;
      const m = /^-?\s*run:\s*(.*)$/.exec(text);
      if (m === null) continue;
      const cmd = (m[1] ?? "").trim();
      if (cmd === "|" || cmd === ">") {
        inBlock = true;
        indent = at;
      } else out.push({ file, line: cmd });
    }
  }
  // The shell scripts the workflows run, every line but a comment (CSR-WO-3004 R5: the offline install's).
  const scripts = join(WORKFLOWS, "..", "scripts");
  for (const file of readdirSync(scripts).filter((f) => f.endsWith(".sh"))) for (const raw of readFileSync(join(scripts, file), "utf8").split("\n")) if (raw.trim() !== "" && !raw.trim().startsWith("#")) out.push({ file, line: raw.trim() });
  return out;
}

/** The routes the reviewers found, as the environment a CI step would inherit. */
function routes(fake: string): Record<string, Record<string, string>> {
  return {
    "npm's script-shell set to the string undefined": { npm_config_script_shell: "undefined" },
    "npm's script-shell with a newline in it": { npm_config_script_shell: `${fake}\n--version` },
    "npm's workspaces setting with if-present": { npm_config_workspaces: "true", npm_config_if_present: "true" },
    "a shell planted first on PATH, and in ComSpec": { PATH: `${fake}${process.platform === "win32" ? ";" : ":"}${ENV["PATH"] ?? ""}`, ComSpec: join(fake, "cmd.cmd") },
  };
}

void describe("CSR-WO-3003 R7: CI runs its gates with node directly, and npm's configuration cannot make them run nothing", () => {
  void it("R7-3: no workflow runs a gate through npm; the test job runs scripts/check.mjs with node", () => {
    const lines = runLines();
    const throughNpm = lines.filter((l) => /\bnpm\s+(run\s+)?(check|build|test|typecheck|lint|test:subset)\b|\bnpm\s+test\b/.test(l.line));
    const direct = lines.filter((l) => l.file === "ci.yml" && /^node scripts\/check\.mjs$/.test(l.line));
    console.log(`CHECK workflow commands through npm: ${JSON.stringify(throughNpm)}; ci.yml's direct gate: ${JSON.stringify(direct)}`);
    assert.deepEqual(throughNpm, [], "no gate goes through npm");
    assert.equal(direct.length, 1, "CI runs every gate with node directly, once");
  });

  void it("R8-3: every workflow step that runs npm, npx, pnpm or yarn is a named install, SBOM, audit or pack command, never a gate", () => {
    // The fixed list. Installs and the release recipe are not gates; the audit lines are held to their exact text by the audit gate's tests.
    const NAMED: { name: string; re: RegExp }[] = [
      { name: "install", re: /^npm ci --ignore-scripts( --prefix dev\/as-harness)?$/ },
      { name: "the bundle's documented install (release/RULES.md RI-42)", re: /^npm ci --offline --omit=dev --no-bin-links --ignore-scripts --no-update-notifier$/ },
      { name: "sbom", re: /^npm sbom --sbom-format cyclonedx > sbom\.cdx\.json$/ },
      { name: "pack", re: /^mkdir release && npm pack --ignore-scripts --workspace packages --pack-destination release$/ },
      { name: "audit", re: /^s=0; npm audit --json [^|;&]* > audit-[a-z-]+\.json \|\| s=\$\?; echo "\$s" > audit-[a-z-]+\.status$/ },
    ];
    const invokes = /(^|[\s;&|(`])(npm|npx|pnpm|yarn)(\s|$)/;
    const unnamed = runLines().filter((l) => !l.line.startsWith("#") && invokes.test(l.line) && !NAMED.some((n) => n.re.test(l.line)));
    console.log(`CHECK workflow package-manager commands outside the named list: ${JSON.stringify(unnamed)}`);
    assert.deepEqual(unnamed, [], "a workflow step runs a gate through a package manager: run it with node (scripts/check.mjs), or name it here as an install");
  });

  void it("R8-3: the dev-as-walkthrough job runs its gates through scripts/check.mjs with node", () => {
    // Windows checks the workflow out with CRLF (only packages/ is pinned to LF).
    const text = readFileSync(join(WORKFLOWS, "ci.yml"), "utf8").replace(/\r\n/g, "\n");
    const job = /\n {2}dev-as-walkthrough:\n([\s\S]*?)(?=\n {2}[A-Za-z0-9_-]+:\n|$)/.exec(text)?.[1] ?? "";
    assert.notEqual(job, "", "ci.yml has a dev-as-walkthrough job");
    assert.match(job, /^\s*- run: node scripts\/check\.mjs walkthrough$/m, "the walkthrough job runs the walkthrough gate with node");
  });

  void it("R8-3: check-directives fails when it scans no file", () => {
    const dir = mkdtempSync(join(tmpdir(), "clearseal-directives-"));
    try {
      const init = spawnSync("git", ["init", "-q", dir], { env: ENV, encoding: "utf8" });
      assert.equal(init.status, 0, `git init\n${init.stderr}`);
      const r = spawnSync(process.execPath, [join(ROOT, "scripts/check-directives.mjs")], { cwd: dir, env: ENV, encoding: "utf8" });
      console.log(`CHECK check-directives on an empty tree → exit ${String(r.status)}: ${r.stdout.trim()}${r.stderr.trim()}`);
      assert.equal(r.status, 1, `an empty file set is a failure, not a pass\n${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /check-directives: .*no files/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  void it("R7-3: under each route, the gate runs its step: a failing step leaves it red and a passing step is seen to run", () => {
    assert.ok(existsSync(join(ROOT, "scripts/check.mjs")), "CI's gate is scripts/check.mjs");
    const dir = mkdtempSync(join(tmpdir(), "clearseal-check-"));
    try {
      // A copy of the gate and its first step, whose root is this directory: its .node-version is ours to set.
      mkdirSync(join(dir, "scripts"));
      for (const f of ["check.mjs", "check-node.mjs"]) cpSync(join(ROOT, "scripts", f), join(dir, "scripts", f));
      const fake = join(dir, "bin");
      mkdirSync(fake);
      for (const sh of ["sh", "bash"]) {
        writeFileSync(join(fake, sh), "#!/bin/sh\nexit 0\n");
        chmodSync(join(fake, sh), 0o755);
      }
      writeFileSync(join(fake, "cmd.cmd"), "@exit /b 0\r\n");
      const results: string[] = [];
      for (const [route, extra] of Object.entries(routes(fake))) {
        for (const pinned of [process.version.slice(1), "0.0.0"]) {
          writeFileSync(join(dir, ".node-version"), `${pinned}\n`);
          const r = spawnSync(process.execPath, [join(dir, "scripts/check.mjs"), "node"], { cwd: dir, env: { ...ENV, ...extra }, encoding: "utf8", shell: false });
          const out = `${r.stdout}${r.stderr}`;
          const ran = /check-node: (FAIL|\d)/.test(out);
          results.push(`${route}, .node-version ${pinned} → exit ${String(r.status)}${ran ? ", check-node ran" : ", nothing ran"}`);
          assert.ok(ran, `${route}: the step ran\n${out}`);
          assert.equal(r.status, pinned === "0.0.0" ? 1 : 0, `${route}: ${pinned === "0.0.0" ? "a failing step leaves the gate red" : "a passing step passes it"}\n${out}`);
        }
      }
      // A step whose entry file is missing leaves the gate red too.
      rmSync(join(dir, "scripts/check-node.mjs"));
      const missing = spawnSync(process.execPath, [join(dir, "scripts/check.mjs"), "node"], { cwd: dir, env: ENV, encoding: "utf8", shell: false });
      results.push(`check-node.mjs missing → exit ${String(missing.status)}`);
      console.log(`CHECK ${results.join("; ")}`);
      assert.equal(missing.status, 1, `a missing step fails the gate\n${missing.stdout}${missing.stderr}`);
      assert.match(missing.stderr, /check: FAIL — node: check-node did not exit 0/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  void it("R7-3: the gate refuses a Node steered by options or a NODE_* variable it did not choose, and a gate name it does not know", () => {
    const steered = spawnSync(process.execPath, [join(ROOT, "scripts/check.mjs"), "node"], { cwd: ROOT, env: { ...ENV, NODE_OPTIONS: "--no-warnings" }, encoding: "utf8" });
    const cached = spawnSync(process.execPath, [join(ROOT, "scripts/check.mjs"), "node"], { cwd: ROOT, env: { ...ENV, NODE_COMPILE_CACHE: join(removeAtExit(mkdtempSync(join(tmpdir(), "clearseal-check-cache-"))), "cache") }, encoding: "utf8" });
    const unknown = spawnSync(process.execPath, [join(ROOT, "scripts/check.mjs"), "nothing"], { cwd: ROOT, env: ENV, encoding: "utf8" });
    console.log(`CHECK NODE_OPTIONS → exit ${String(steered.status)}; NODE_COMPILE_CACHE → exit ${String(cached.status)}; an unknown gate → exit ${String(unknown.status)}`);
    assert.equal(steered.status, 1);
    assert.match(steered.stderr, /check: FAIL — Node was given options \(execArgv or NODE_OPTIONS\)/);
    assert.equal(cached.status, 1);
    assert.match(cached.stderr, /check: FAIL — Node was given options \(execArgv or NODE_COMPILE_CACHE\)/);
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /check: FAIL — it takes one gate name or none/);
  });
});
