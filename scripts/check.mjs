// CSR-WO-3003 R7: the repository's gates, run with Node directly, never through npm.
//
//   node scripts/check.mjs            every gate, in order
//   node scripts/check.mjs <gate>     one gate: node, typecheck, lint, build, test, subset or walkthrough (by name only)
//
// npm decides what `npm run` starts: its script-shell setting can put any program in place of the shell, its default
// shell comes from PATH or ComSpec, and a workspace setting can make `--workspaces` run nothing, each leaving
// `npm run check` at exit 0 with nothing run. So CI runs this file with `node`, and this file runs each step by
// spawning this same Node on a tool's own entry file, with a fixed argument vector, no shell, and an environment of
// named variables only. A step that does not exit 0 fails the gate: one that ends on a signal, cannot start, or whose
// entry file is missing exits otherwise. `npm run check` calls this file too, as a local convenience; npm's own
// configuration is then outside the gate.

import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TSC = join(ROOT, "node_modules/typescript/bin/tsc");
const ESLINT = join(ROOT, "node_modules/eslint/bin/eslint.js");
const RUNNER = join(ROOT, "scripts/test.mjs");

/** The variables a step is given, by name; any other is dropped. The tests read CLEARSEAL_* for their real-device
 *  legs, the release recipe its output path; the rest are the platform's own. */
const PASSED = ["PATH", "Path", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TMPDIR", "TEMP", "TMP", "SystemRoot", "SYSTEMROOT", "windir", "SystemDrive", "ProgramData", "ProgramFiles", "ALLUSERSPROFILE", "PUBLIC", "USERNAME", "USERDOMAIN", "HOMEDRIVE", "HOMEPATH", "COMPUTERNAME", "PATHEXT", "OS", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "LANG", "LC_ALL", "XDG_RUNTIME_DIR", "NODE_DISABLE_COMPILE_CACHE", "RELEASE_RECIPE_OUT", "GITHUB_ACTIONS"];
const env = Object.fromEntries(Object.entries(process.env).filter(([name, value]) => value !== undefined && (PASSED.includes(name) || name.startsWith("CLEARSEAL_"))));

/** @typedef {{ readonly name: string, readonly cwd?: string, readonly entry: string, readonly args: readonly string[] } | { readonly name: string, readonly run: () => void }} Step */

/** @param {string} dir */
const tsc = (dir, /** @type {string} */ project) => ({ name: `tsc -p ${join(dir, project)}`, cwd: join(ROOT, dir), entry: TSC, args: ["-p", project] });
/** @param {string} glob */
const tests = (glob) => ({ name: `test ${glob}`, entry: RUNNER, args: glob === "" ? [] : [glob] });
const WORKSPACES = ["packages/core", "packages/teaching", "packages/host-linux", "spikes/0100-protocol", "spikes/0102-envelope", "spikes/0101-approval"];
/** The dist directory a workspace's build replaces, removed first, as its build script did. */
const clean = (/** @type {string} */ dir) => ({ name: `remove ${dir}/dist`, run: () => rmSync(join(ROOT, dir, "dist"), { recursive: true, force: true }) });

const BUILD = [clean("packages/core"), tsc("packages/core", "tsconfig.build.json"), clean("packages/teaching"), tsc("packages/teaching", "tsconfig.build.json"), clean("packages/host-linux"), tsc("packages/host-linux", "tsconfig.build.json"), ...WORKSPACES.slice(3).map((d) => tsc(d, "tsconfig.json"))];

/** @type {Readonly<Record<string, readonly Step[]>>} */
const GATES = {
  node: [{ name: "check-node", entry: join(ROOT, "scripts/check-node.mjs"), args: [] }],
  typecheck: [tsc(".", "tsconfig.json"), ...WORKSPACES.map((d) => tsc(d, "tsconfig.json")), tsc("packages/core", "test/sdk-client/tsconfig.json")],
  lint: [{ name: "eslint", entry: ESLINT, args: ["--max-warnings", "0", "."] }, { name: "check-directives", entry: join(ROOT, "scripts/check-directives.mjs"), args: [] }],
  build: BUILD,
  test: [tests("scripts/deletion-coverage.test.mjs"), tests(""), tests("spikes/0102-envelope/test/*.test.ts"), tests("spikes/0101-approval/test/*.test.ts")],
  subset: [tests("packages/core/test/pinning/subset.test.ts")],
  // The development-only authorization-server walkthrough (dev/as-harness): the build, the harness's types with its own
  // dependencies installed, then what its `walkthrough` script runs. Named only: a whole run needs no harness install.
  walkthrough: [...BUILD, tsc("dev/as-harness", "tsconfig.json"), { name: "walkthrough", cwd: join(ROOT, "dev/as-harness"), entry: join(ROOT, "dev/as-harness/walkthrough.ts"), args: [] }],
};
/** The gates run only by name, and every gate in the order a whole run takes them: all the others. */
const NAMED_ONLY = ["walkthrough"];
const ORDER = Object.keys(GATES).filter((gate) => !NAMED_ONLY.includes(gate));

/** @param {string} why @returns {never} */
const fail = (why) => {
  console.error(`check: FAIL — ${why}`);
  process.exit(1);
};

// Steered as the runner is (scripts/test.mjs rule 1): options this process did not choose, or any NODE_* variable (a
// compile cache can stand in for this file's own code), reach every step it starts. Passed over by name:
// NODE_DISABLE_COMPILE_CACHE, which CI sets, and NODE_EXE, which npm's Windows launcher sets for `npm run check`.
const steering = Object.keys(process.env).filter((name) => /^NODE_/i.test(name) && name !== "NODE_DISABLE_COMPILE_CACHE" && name !== "NODE_EXE");
if (process.execArgv.length > 0 || steering.length > 0) fail(`Node was given options (execArgv or ${steering.sort().join(", ") || "none"}); the gates run only with what this file sets`);
const asked = process.argv.slice(2);
if (asked.length > 1 || (asked.length === 1 && !Object.hasOwn(GATES, asked[0] ?? ""))) fail(`it takes one gate name or none (${[...ORDER, ...NAMED_ONLY].join(", ")}), not ${JSON.stringify(asked)}`);
const gates = asked.length === 1 ? asked : ORDER;

let ran = 0;
for (const gate of gates) {
  for (const step of GATES[gate] ?? []) {
    if ("run" in step) {
      step.run();
    } else {
      console.log(`check: ${gate}: ${step.name}`);
      const r = spawnSync(process.execPath, [step.entry, ...step.args], { cwd: step.cwd ?? ROOT, env, stdio: "inherit", shell: false });
      if (r.status !== 0) fail(`${gate}: ${step.name} did not exit 0 (${r.error?.message ?? r.signal ?? `exit ${String(r.status)}`})`);
    }
    ran++;
  }
}
console.log(`check: ${gates.join(", ")}: ${String(ran)} step(s), each exited 0`);
