// Runs the suite on Node's built-in test runner and refuses to pass on anything but plain passes (N5).
//
// It is built on three rules (CSR-WO-3003 R5), not on a list of the ways a run can be bent:
//   1. **Only what it sets.** It refuses to run when NODE_OPTIONS holds any value, when Node was given any
//      option of its own (execArgv), when the runner is given anything but one glob, or when a Node config file is in the
//      working directory. Node hands a parent's options to every test process, so an option the runner did not
//      choose could filter, rerun or reshape the run. R6: it refuses too when its own environment carries any other
//      NODE_* variable but NODE_DISABLE_COMPILE_CACHE, or npm's script-shell or node-options setting. The test
//      processes get the runner's environment without any NODE_* variable, and one option the runner sets: V8's refusal
//      of code from strings (CSR-WO-3004, NODE-2), so a test that starts a node in-process starts it locked down.
//   2. **Any failure fails the run.** Every failure Node reports (a test, a suite, a hook, at any depth) fails it,
//      even when the counts are clean; the counts must be clean as well, but they hold no suites and no hooks.
//   3. **Only a plain pass passes.** A test or suite marked todo or expected to fail, and any skip not declared,
//      fails the run. As before, no files, or a file that passed no tests, fails it.
// The one exception is DECLARED_SKIPS: each declared file runs on its own, so a skip there is known to come from the
// file the runner passed, whatever file the event names. It is allowed only for a test whose name is declared, and
// only while its own condition holds, and is counted in the summary line by name and reason. R6: a test of one
// platform's behaviour is skipped elsewhere and declared so, never returned from early, which would count as a pass.
//
// Its trust model (R6). It refuses a silent pass that comes from its environment, its arguments, a config file or
// Node's own test controls (filters, reruns, todo, expected failures, skips). It trusts what each test process
// reports, as Node relays it. Test code that prints what imitates the reporter, or that ends its own process early,
// is for code review to catch, as is a test whose body runs in a worker or child process with its output captured:
// the runner sees only the test's own result, and no control of its is built for these. npm decides what `npm run`
// starts before the runner runs, so CI never runs it through npm: scripts/check.mjs runs the gates with Node directly
// (R7), and what npm is configured to do lies beyond the gate.
//
// A run leaves nothing behind in the system's temporary directory (CSR-WO-3005a R4). The runner makes a private directory
// for the run, points TMPDIR (TEMP and TMP, on Windows) at it for every test process, and when the run is over fails,
// naming each, if any entry is left in it, then removes it. A test that makes a directory with tmpdir() and does not
// remove it fails the run, and what a killed run leaves is that one directory, not its contents' own folders.
//
// Usage: node scripts/test.mjs [glob]   (default: packages/*/test/**/*.test.ts)

import { existsSync, globSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { run } from "node:test";
import { spec } from "node:test/reporters";

import { DECLARED_SKIPS, declaredSkip } from "./declared-skips.mjs";

const refuse = (/** @type {string} */ why) => {
  console.error(`test: FAIL — refusing to run: ${why}; the runner runs only with what it sets itself`);
  process.exit(1);
};
const nodeOptions = process.env["NODE_OPTIONS"];
if (nodeOptions !== undefined && nodeOptions !== "") refuse(`NODE_OPTIONS is set (${nodeOptions})`);
if (process.execArgv.length > 0) refuse(`Node was given options (${process.execArgv.join(" ")})`);
const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && (args[0] === undefined || args[0] === "" || args[0].startsWith("-")))) refuse(`it takes one glob and nothing else (${args.join(" ")})`);
if (existsSync("node.config.json")) refuse("a Node config file (node.config.json) is in the working directory");
// R6: rule 1 holds for the runner's own environment too. Any NODE_* variable steers this process as NODE_OPTIONS does
// (a compile cache can stand in for the runner's own code), and npm's script-shell and node-options settings decide
// what npm starts in its place. Passed over by name: NODE_DISABLE_COMPILE_CACHE, which CI sets so that no cache is
// read, and NODE_OPTIONS, which its own refusal above judges. R7: CI runs the runner from scripts/check.mjs, which
// passes no npm variable, so npm's Windows launcher's NODE_EXE (passed over in R6) never reaches it.
const ALLOWED_ENV = Object.freeze(["NODE_DISABLE_COMPILE_CACHE", "NODE_OPTIONS"]);
const steering = Object.entries(process.env)
  .filter(([name, value]) => value !== "" && ((/^NODE_/i.test(name) && !ALLOWED_ENV.includes(name.toUpperCase())) || /^npm_config_(script[-_]shell|node[-_]options)$/i.test(name)))
  .map(([name]) => name);
if (steering.length > 0) refuse(`its environment carries ${steering.sort().join(", ")}`);

const pattern = args[0] ?? "packages/*/test/**/*.test.ts";
const files = globSync(pattern).map((f) => path.resolve(f)).sort();

if (files.length === 0) {
  console.error(`test: no files match ${pattern} — refusing to pass on zero tests`);
  process.exit(1);
}

// No `failed` field here: @types/node omits it from the summary counts even though the
// runtime emits it. Every failure is caught from its own event (rule 2) as well.
/** @typedef {{ tests: number, passed: number, cancelled: number, skipped: number, todo: number }} Counts */

/** The run's own temporary directory: every test process makes its scratch directories here, and the run removes it. */
const RUN_DIR = realpathSync(mkdtempSync(path.join(tmpdir(), "cs-run-")));
const removeRunDir = () => rmSync(RUN_DIR, { recursive: true, force: true });
// A killed run cannot check or remove anything; a signal it can catch still removes the directory.
for (const signal of /** @type {const} */ (["SIGINT", "SIGTERM"])) {
  process.on(signal, () => {
    try { removeRunDir(); } catch { /* the exit says the run was stopped */ }
    process.exit(signal === "SIGINT" ? 130 : 143);
  });
}

/** A file's path as DECLARED_SKIPS spells it. */
const repoPath = (/** @type {string} */ file) => path.relative(process.cwd(), path.resolve(file)).split(path.sep).join("/");

/** The test processes' environment (rule 1): the runner's own, without any variable that steers Node. */
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^NODE_/i.test(name)));

/** @type {Map<string, Counts>} */
const perFile = new Map();
/** The declared skips this run, by the file the runner passed. @type {Map<string, string[]>} */
const declared = new Map();
/** R7: the declared tests that ran, by file: the run says, per CI job, which of them did not skip there. */
/** @type {Map<string, string[]>} */
const ranDeclared = new Map();
/** @type {string[]} */
const problems = [];
/** @type {Counts[]} */
const totals = [];

/**
 * Runs `list`, reporting as it goes. `own` is the declared file when `list` is that file alone: only then can a
 * skip be one of its declared ones.
 * @param {string[]} list
 * @param {string | undefined} own
 */
async function runFiles(list, own) {
  // NODE-2 (packages/core/src/node/lockdown.ts, LOCKDOWN_FLAGS): every test process refuses code from strings, as every
  // start of the node does, so a test that starts a node in-process starts it locked down. The one option the runner sets.
  const stream = run({ files: list, env: { ...env, TMPDIR: RUN_DIR, TEMP: RUN_DIR, TMP: RUN_DIR }, execArgv: ["--disallow-code-generation-from-strings"] });
  const ownKey = own === undefined ? undefined : repoPath(own);
  /** Where an event is from: the file the runner passed when it ran one file, else the file Node names. */
  const where = (/** @type {{ file?: string }} */ data) => ownKey ?? (data.file === undefined ? "(no file)" : repoPath(data.file));
  const kind = (/** @type {{ details?: { type?: string } }} */ data) => (data.details?.type === "suite" ? "suite" : "test");
  stream.on("test:summary", (data) => {
    if (data.file === undefined) totals.push(data.counts);
    else perFile.set(path.resolve(data.file), data.counts);
  });
  stream.on("test:fail", (data) => {
    problems.push(`a ${kind(data)} failed: ${where(data)} :: ${data.name}`);
  });
  stream.on("test:pass", (data) => {
    if (data.todo !== undefined && data.todo !== false) problems.push(`a ${kind(data)} marked todo: ${where(data)} :: ${data.name}`);
    if (Reflect.get(data, "expectFailure") !== undefined && Reflect.get(data, "expectFailure") !== false) problems.push(`a ${kind(data)} expected to fail: ${where(data)} :: ${data.name}`);
    if (data.skip === undefined || data.skip === false) {
      if (own !== undefined && kind(data) === "test" && (DECLARED_SKIPS[repoPath(own)] ?? []).some((g) => g.tests.includes(data.name))) ranDeclared.set(own, [...(ranDeclared.get(own) ?? []), data.name]);
      return;
    }
    const named = `${data.name} (${typeof data.skip === "string" ? data.skip : "no reason given"})`;
    if (own === undefined || kind(data) !== "test" || !declaredSkip(repoPath(own), data.name)) {
      problems.push(`a skipped ${kind(data)}, declared nowhere: ${where(data)} :: ${kind(data) === "suite" ? "suite " : ""}${named}`);
      return;
    }
    const list = declared.get(own) ?? [];
    list.push(named);
    declared.set(own, list);
  });
  for await (const chunk of stream.compose(spec)) {
    process.stdout.write(chunk);
  }
}

const own = files.filter((f) => Object.hasOwn(DECLARED_SKIPS, repoPath(f)));
const rest = files.filter((f) => !own.includes(f));
if (rest.length > 0) await runFiles(rest, undefined);
for (const file of own) await runFiles([file], file);

if (totals.length !== (rest.length > 0 ? 1 : 0) + own.length) {
  problems.push("the runner produced no summary");
} else {
  // Every test must be counted as passed. Written as the condition to *pass* so that a missing
  // or non-numeric count compares false and fails, rather than slipping through as NaN.
  const sum = (/** @type {keyof Counts} */ k) => totals.reduce((n, c) => n + c[k], 0);
  const [tests, passed, cancelled, skipped, todo] = [sum("tests"), sum("passed"), sum("cancelled"), sum("skipped"), sum("todo")];
  const allowed = [...declared.values()].reduce((n, l) => n + l.length, 0);
  const clean = tests > 0 && passed + allowed === tests && cancelled === 0 && skipped === allowed && todo === 0;
  if (!clean) {
    problems.push(`${passed} of ${tests} passed (${cancelled} cancelled, ${skipped} skipped, ${todo} todo)`);
  }
}
let passed = 0;
for (const file of files) {
  const counts = perFile.get(file);
  const skippedAsDeclared = declared.get(file)?.length ?? 0;
  if (counts !== undefined && counts.passed === 0 && skippedAsDeclared > 0 && skippedAsDeclared === counts.tests && counts.skipped === counts.tests) {
    // Every test of a declared file skipped, as declared: counted below, never as passed.
  } else if (counts === undefined || counts.passed === 0) {
    problems.push(`${path.relative(process.cwd(), file)} passed no tests`);
  } else {
    passed += counts.passed;
  }
}
if (passed === 0) {
  problems.push("zero tests passed");
}
// R7: CLEARSEAL_MUST_RUN names declared files (comma-separated repository paths) whose declared tests must all run on
// this job, as CI's Linux job names the real-manager, tmpfs and write-back tests. A run holding none of them is not
// judged; one holding some must hold them all, and each of their declared tests must have run. A named file that does
// not exist fails every run, so removing the file does not quietly lift the rule.
// R8: each entry is read as a path from the repository root and held in the one spelling DECLARED_SKIPS uses
// (repository-relative, POSIX), whether it was written with ./, as an absolute path, or with backslashes. One that does
// not resolve inside the repository fails the run: a differently spelled path never quietly lifts the rule.
/** @type {string[]} */
const mustRun = [];
for (const raw of (process.env["CLEARSEAL_MUST_RUN"] ?? "").split(",").map((f) => f.trim()).filter((f) => f !== "")) {
  const posix = raw.replaceAll("\\", "/");
  const rel = path.relative(process.cwd(), path.resolve(posix)).split(path.sep).join("/");
  if (rel === "" || rel === ".." || rel.startsWith("../") || path.isAbsolute(rel)) {
    problems.push(`CLEARSEAL_MUST_RUN names ${raw}, which is outside the repository`);
    continue;
  }
  mustRun.push(rel);
  if (!existsSync(path.resolve(rel))) problems.push(`CLEARSEAL_MUST_RUN names ${rel}, which does not exist`);
  // R9: only a file DECLARED_SKIPS names can be held to run its declared tests; any other entry would never be judged.
  else if (!Object.hasOwn(DECLARED_SKIPS, rel)) problems.push(`CLEARSEAL_MUST_RUN names ${rel}, which declares no skip, so nothing could hold it to run`);
}
const held = mustRun.filter((f) => own.some((o) => repoPath(o) === f));
if (held.length > 0) {
  for (const f of mustRun) {
    const file = own.find((o) => repoPath(o) === f);
    if (file === undefined) {
      problems.push(`CLEARSEAL_MUST_RUN names ${f}, which this run does not hold`);
      continue;
    }
    for (const g of DECLARED_SKIPS[f] ?? []) {
      for (const name of g.tests) if (!(ranDeclared.get(file) ?? []).includes(name)) problems.push(`a test that must run on this job did not: ${f} :: ${name}`);
    }
  }
}

// Nothing a test made may be left in the run's directory. Entries are named by what the runner reads before it removes them.
// Passed over by name: npm's own compile cache, which every npm a test starts makes in the temporary directory it is given
// (packages/core/src/release/bundle-tool.ts starts npm with the caller's environment). It is npm's, not a test's, and
// goes with the directory below. What this cannot see: a path a test spells itself (a fixed /tmp name, or one under
// another root), Node's own compile cache where NODE_COMPILE_CACHE points elsewhere, and a detached process that writes
// after the run's end. A directory that cannot be read or removed is one more problem, after the tests' own (R5).
const NPM_OWN = ["node-compile-cache"];
const errCode = (/** @type {unknown} */ e) => {
  const code = /** @type {{ code?: unknown } | undefined} */ (e)?.code;
  return typeof code === "string" ? code : "an error";
};
/** @type {string[]} */
let left = [];
try {
  left = readdirSync(RUN_DIR).filter((name) => !NPM_OWN.includes(name)).sort();
} catch (e) {
  problems.push(`the run's temporary directory ${RUN_DIR} could not be read (${errCode(e)})`);
}
let removal = "";
try {
  removeRunDir();
} catch (e) {
  removal = `the run's temporary directory ${RUN_DIR} could not be removed (${errCode(e)})`;
}
if (left.length > 0) problems.push(`${left.length} entr${left.length === 1 ? "y" : "ies"} left in the run's temporary directory by the tests: ${left.slice(0, 50).join(", ")}${left.length > 50 ? ", ..." : ""}`);
if (removal !== "") problems.push(removal);

const skippedLines = [...declared].flatMap(([file, names]) => names.map((n) => `test: skipped as declared — ${repoPath(file)} :: ${n}`));
console.log(`test: ${files.length} file(s), ${passed} test(s) passed${skippedLines.length > 0 ? `, ${skippedLines.length} skipped as declared` : ""}`);
for (const line of skippedLines) console.log(line);
for (const [file, names] of ranDeclared) for (const n of names) console.log(`test: declared, and ran here — ${repoPath(file)} :: ${n}`);
if (problems.length > 0) {
  for (const p of problems) console.error(`test: FAIL — ${p}`);
  process.exit(1);
}
