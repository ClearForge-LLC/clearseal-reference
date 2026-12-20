// Runs the suite on Node's built-in test runner and refuses to pass on anything but plain passes (N5).
//
// It is built on three rules (CSR-WO-3003 R5), not on a list of the ways a run can be bent:
//   1. **Only what it sets.** It refuses to run when NODE_OPTIONS holds any value, when Node was given any
//      option of its own (execArgv), when the runner is given anything but one glob, or when a Node config file is in the
//      working directory. Node hands a parent's options to every test process, so an option the runner did not
//      choose could filter, rerun or reshape the run. The test processes get the runner's environment without any
//      NODE_* variable.
//   2. **Any failure fails the run.** Every failure Node reports (a test, a suite, a hook, at any depth) fails it,
//      even when the counts are clean; the counts must be clean as well, but they hold no suites and no hooks.
//   3. **Only a plain pass passes.** A test or suite marked todo or expected to fail, and any skip not declared,
//      fails the run. As before, no files, or a file that passed no tests, fails it.
// The one exception is DECLARED_SKIPS: each declared file runs on its own, so a skip there is known to come from the
// file the runner passed, whatever file the event names. It is allowed only for a test whose name is declared, and
// only while the declaration's condition holds, and is counted in the summary line by name and reason.
//
// Usage: node scripts/test.mjs [glob]   (default: packages/*/test/**/*.test.ts)

import { existsSync, globSync } from "node:fs";
import path from "node:path";
import { run } from "node:test";
import { spec } from "node:test/reporters";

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

const pattern = args[0] ?? "packages/*/test/**/*.test.ts";
const files = globSync(pattern).map((f) => path.resolve(f)).sort();

if (files.length === 0) {
  console.error(`test: no files match ${pattern} — refusing to pass on zero tests`);
  process.exit(1);
}

// No `failed` field here: @types/node omits it from the summary counts even though the
// runtime emits it. Every failure is caught from its own event (rule 2) as well.
/** @typedef {{ tests: number, passed: number, cancelled: number, skipped: number, todo: number }} Counts */

/**
 * The skips allowed, by file and exact test name, and when (CSR-WO-3003 R3, R5). The real-manager tests need the CI
 * runner's polkit rule and CLEARSEAL_SYSTEMD_TESTS=1: elsewhere each skips, saying why, so the count says they did not
 * run. Where the flag is 1 they must run, and a skip fails as any other.
 * @type {Readonly<Record<string, { readonly tests: readonly string[], readonly holds: () => boolean }>>}
 */
const DECLARED_SKIPS = Object.freeze({
  "packages/core/test/containment/systemd-real.test.ts": Object.freeze({
    tests: Object.freeze([
      "show, restart and journal a transient unit the test made, through the real programs; the unit is stopped after",
      "two runs anchor to the journal; the export verifies clean, a dropped checkpoint is exit 4, a truncation exit 1",
    ]),
    holds: () => process.env["CLEARSEAL_SYSTEMD_TESTS"] !== "1",
  }),
  "packages/core/test/audit/tmpfs-real.test.ts": Object.freeze({
    tests: Object.freeze(["on a small tmpfs the log fills, a row the disk cuts inside a character reads as a torn final line (exit 3)"]),
    holds: () => process.platform !== "linux" || process.env["CLEARSEAL_TMPFS"] === undefined,
  }),
});
/** A file's path as DECLARED_SKIPS spells it. */
const repoPath = (/** @type {string} */ file) => path.relative(process.cwd(), path.resolve(file)).split(path.sep).join("/");

/** The test processes' environment (rule 1): the runner's own, without any variable that steers Node. */
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^NODE_/i.test(name)));

/** @type {Map<string, Counts>} */
const perFile = new Map();
/** The declared skips this run, by the file the runner passed. @type {Map<string, string[]>} */
const declared = new Map();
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
  const stream = run({ files: list, env });
  const ownKey = own === undefined ? undefined : repoPath(own);
  const declaration = ownKey !== undefined && Object.hasOwn(DECLARED_SKIPS, ownKey) ? DECLARED_SKIPS[ownKey] : undefined;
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
    if (data.skip === undefined || data.skip === false) return;
    const named = `${data.name} (${typeof data.skip === "string" ? data.skip : "no reason given"})`;
    if (own === undefined || declaration === undefined || kind(data) !== "test" || !declaration.tests.includes(data.name) || !declaration.holds()) {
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

const skippedLines = [...declared].flatMap(([file, names]) => names.map((n) => `test: skipped as declared — ${repoPath(file)} :: ${n}`));
console.log(`test: ${files.length} file(s), ${passed} test(s) passed${skippedLines.length > 0 ? `, ${skippedLines.length} skipped as declared` : ""}`);
for (const line of skippedLines) console.log(line);
if (problems.length > 0) {
  for (const p of problems) console.error(`test: FAIL — ${p}`);
  process.exit(1);
}
