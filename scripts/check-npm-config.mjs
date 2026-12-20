// CSR-WO-3003 R6: npm decides what `npm run` starts. Its script-shell setting can put any program in place of the
// shell, so a script never runs and npm still exits 0; its node-options setting reaches every Node a script starts.
// The runner refuses both in its own environment, but a shell that is not a shell never starts the runner, so CI runs
// this with Node directly, before any npm command: it exits 1 when either is set, in the environment or in any npm
// configuration file, and 0 otherwise.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

const SETTINGS = ["script-shell", "node-options"];
const fail = (why) => {
  console.error(`check-npm-config: FAIL — ${why}; npm must start scripts with its own shell and no Node options`);
  process.exit(1);
};

const inEnv = Object.keys(process.env).filter((name) => /^npm_config_(script[-_]shell|node[-_]options)$/i.test(name));
if (inEnv.length > 0) fail(`the environment sets ${inEnv.sort().join(", ")}`);
const cli = [join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"), join(dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js")].find((c) => existsSync(c));
if (cli === undefined) fail("npm's own script is not beside this Node");
/** @type {string} */
let out = "";
try {
  out = execFileSync(process.execPath, [cli, "config", "get", ...SETTINGS], { encoding: "utf8", shell: false, stdio: ["ignore", "pipe", "pipe"] });
} catch (err) {
  fail(`npm config get failed (${err instanceof Error ? err.message.split("\n")[0] : "unknown"})`);
}
const set = SETTINGS.filter((s) => !new RegExp(`^${s}=(null|undefined)?$`, "m").test(out));
if (set.length > 0) fail(`npm's configuration sets ${set.join(", ")}`);
console.log("check-npm-config: no script-shell and no node-options");
