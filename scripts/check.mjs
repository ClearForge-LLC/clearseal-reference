// CSR-WO-3003 R7: the repository's gates, run with Node directly, never through npm.
//
//   node scripts/check.mjs            every gate, in order
//   node scripts/check.mjs <gate>     one gate: node, typecheck, lint, build, test or subset
//
// npm decides what `npm run` starts: its script-shell setting can put any program in place of the shell, its default
// shell comes from PATH or ComSpec, and a workspace setting can make `--workspaces` run nothing, each leaving
// `npm run check` at exit 0 with nothing run. So CI runs this file with `node`, and this file runs each step by
// spawning this same Node on a tool's own entry file, with a fixed argument vector, no shell, and an environment of
// named variables only. A step that exits other than 0, ends on a signal, or whose entry file is missing fails the
// gate, and so does a gate that did not run every one of its steps. `npm run check` calls this file too, as a local
// convenience; npm's own configuration is then outside the gate.

import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TSC = join(ROOT, "node_modules/typescript/bin/tsc");
const ESLINT = join(ROOT, "node_modules/eslint/bin/eslint.js");
const RUNNER = join(ROOT, "scripts/test.mjs");

/** The variables a step is given, by name; any other is dropped. The tests read CLEARSEAL_* for their real-device
 *  legs, the release recipe its output path; the rest are the platform's own. */
const PASSED = ["PATH", "Path", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TMPDIR", "TEMP", "TMP", "SystemRoot", "SYSTEMROOT", "windir", "LANG", "LC_ALL", "XDG_RUNTIME_DIR", "NODE_DISABLE_COMPILE_CACHE", "RELEASE_RECIPE_OUT"];
const env = Object.fromEntries(Object.entries(process.env).filter(([name, value]) => value !== undefined && (PASSED.includes(name) || name.startsWith("CLEARSEAL_"))));

/** @typedef {{ readonly name: string, readonly cwd?: string, readonly entry: string, readonly args: readonly string[] } | { readonly name: string, readonly run: () => void }} Step */

/** @param {string} dir */
const tsc = (dir, /** @type {string} */ project) => ({ name: `tsc -p ${join(dir, project)}`, cwd: join(ROOT, dir), entry: TSC, args: ["-p", project] });
/** @param {string} glob */
const tests = (glob) => ({ name: `test ${glob}`, entry: RUNNER, args: glob === "" ? [] : [glob] });
const WORKSPACES = ["packages/core", "packages/teaching", "spikes/0100-protocol", "spikes/0102-envelope", "spikes/0101-approval"];
/** The dist directory a workspace's build replaces, removed first, as its build script did. */
const clean = (/** @type {string} */ dir) => ({ name: `remove ${dir}/dist`, run: () => rmSync(join(ROOT, dir, "dist"), { recursive: true, force: true }) });

/** @type {Readonly<Record<string, readonly Step[]>>} */
const GATES = {
  node: [{ name: "check-node", entry: join(ROOT, "scripts/check-node.mjs"), args: [] }],
  typecheck: [tsc(".", "tsconfig.json"), tsc("packages/core", "tsconfig.json"), tsc("packages/core", "test/sdk-client/tsconfig.json"), tsc("packages/teaching", "tsconfig.json"), tsc("spikes/0100-protocol", "tsconfig.json"), tsc("spikes/0102-envelope", "tsconfig.json"), tsc("spikes/0101-approval", "tsconfig.json")],
  lint: [{ name: "eslint", entry: ESLINT, args: ["--max-warnings", "0", "."] }, { name: "check-directives", entry: join(ROOT, "scripts/check-directives.mjs"), args: [] }],
  build: [clean("packages/core"), tsc("packages/core", "tsconfig.build.json"), clean("packages/teaching"), tsc("packages/teaching", "tsconfig.build.json"), ...WORKSPACES.slice(2).map((d) => tsc(d, "tsconfig.json"))],
  test: [tests("scripts/deletion-coverage.test.mjs"), tests(""), tests("spikes/0102-envelope/test/*.test.ts"), tests("spikes/0101-approval/test/*.test.ts")],
  subset: [tests("packages/core/test/pinning/subset.test.ts")],
};
const ORDER = ["node", "typecheck", "lint", "build", "test", "subset"];

/** @param {string} why @returns {never} */
const fail = (why) => {
  console.error(`check: FAIL — ${why}`);
  process.exit(1);
};

// Steered as the runner is (scripts/test.mjs rule 1): options this process did not choose reach every step it starts.
if (process.execArgv.length > 0 || (process.env["NODE_OPTIONS"] ?? "") !== "") fail("Node was given options (execArgv or NODE_OPTIONS); the gates run only with what this file sets");
const asked = process.argv.slice(2);
if (asked.length > 1 || (asked.length === 1 && !Object.hasOwn(GATES, asked[0] ?? ""))) fail(`it takes one gate name or none (${ORDER.join(", ")}), not ${JSON.stringify(asked)}`);
const gates = asked.length === 1 ? asked : ORDER;

let ran = 0;
let planned = 0;
for (const gate of gates) {
  const steps = GATES[gate] ?? [];
  planned += steps.length;
  for (const step of steps) {
    if ("run" in step) {
      step.run();
      ran++;
      continue;
    }
    if (!existsSync(step.entry)) fail(`${gate}: ${step.name}: its entry file ${step.entry} is missing`);
    console.log(`check: ${gate}: ${step.name}`);
    const r = spawnSync(process.execPath, [step.entry, ...step.args], { cwd: step.cwd ?? ROOT, env, stdio: "inherit", shell: false });
    if (r.error !== undefined) fail(`${gate}: ${step.name} did not start (${r.error.message})`);
    if (r.signal !== null) fail(`${gate}: ${step.name} ended on ${r.signal}`);
    if (r.status !== 0) fail(`${gate}: ${step.name} exited ${String(r.status)}`);
    ran++;
  }
}
if (ran !== planned) fail(`${String(ran)} of ${String(planned)} steps ran`);
console.log(`check: ${gates.join(", ")}: ${String(ran)} step(s), each exited 0`);
