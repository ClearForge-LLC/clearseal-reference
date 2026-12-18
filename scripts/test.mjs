// Runs the suite on Node's built-in test runner and refuses to pass on nothing (N5).
//
// `node --test` exits zero when its glob matches no files, it reports a test file that
// registers no tests as a single *passing* test named after the file, and it counts skipped
// and todo tests as passing. Each would let a suite pass by running nothing, so this wrapper
// fails when:
//   - the glob matches no files;
//   - any matched file produced no per-file summary, or a summary with zero passed tests;
//   - any test failed, was cancelled, was skipped, or is marked todo;
//   - any suite was skipped (CSR-WO-3003 R4): Node's summary counts neither a skipped suite nor the tests inside it,
//     so `describe.skip` around failing tests would otherwise pass with nothing listed.
// The one exception is DECLARED_SKIPS (CSR-WO-3003 R3): a skip in a file listed there, while its condition holds, is
// counted in the summary line by name and reason, and a file whose every test is such a skip passes as skipped.
// It refuses to run at all (R4) when its arguments, Node's own (execArgv) or NODE_OPTIONS carry a test filter
// (--test-name-pattern, --test-skip-pattern, --test-only, in either spelling), or a Node config file, which can carry
// any of them (--experimental-config-file, --experimental-default-config-file): a filtered-out test is not run and
// not counted, so a filter drops a failing test as a skipped suite would.
//
// Usage: node scripts/test.mjs [glob]   (default: packages/*/test/**/*.test.ts)

import { globSync } from "node:fs";
import path from "node:path";
import { run } from "node:test";
import { spec } from "node:test/reporters";

// R4: a test filter, wherever it is given, drops tests uncounted. Node reads `_` as `-` in an option's name, and a
// config file's `nodeOptions` can hold a filter the arguments never name (measured, Node 24).
const FILTER = /--(?:test[-_](?:name[-_]pattern|skip[-_]pattern|only)|experimental[-_](?:default[-_])?config[-_]file)\b/;
const filtered = [...process.argv.slice(2), ...process.execArgv, process.env["NODE_OPTIONS"] ?? ""].filter((a) => FILTER.test(a));
if (filtered.length > 0) {
  console.error(`test: FAIL — refusing to run with a test filter (${filtered.join(" ")}): a filtered-out test is neither run nor counted`);
  process.exit(1);
}

const pattern = process.argv[2] ?? "packages/*/test/**/*.test.ts";
const files = globSync(pattern).map((f) => path.resolve(f)).sort();

if (files.length === 0) {
  console.error(`test: no files match ${pattern} — refusing to pass on zero tests`);
  process.exit(1);
}

// No `failed` field here: @types/node omits it from the summary counts even though the
// runtime emits it. The check below needs only these, and it fails closed if any is missing.
/** @typedef {{ tests: number, passed: number, cancelled: number, skipped: number, todo: number }} Counts */

/**
 * Files whose tests may skip, and when (CSR-WO-3003 R3). The real-manager tests need the CI runner's polkit rule and
 * CLEARSEAL_SYSTEMD_TESTS=1: elsewhere each skips, saying why, so the count says they did not run. Where the flag is
 * 1 they must run, and a skip fails as any other.
 * @type {Readonly<Record<string, () => boolean>>}
 */
const DECLARED_SKIPS = Object.freeze({
  "packages/core/test/containment/systemd-real.test.ts": () => process.env["CLEARSEAL_SYSTEMD_TESTS"] !== "1",
});
/** A file's path as DECLARED_SKIPS spells it. */
const repoPath = (/** @type {string} */ file) => path.relative(process.cwd(), path.resolve(file)).split(path.sep).join("/");

/** @type {Map<string, Counts>} */
const perFile = new Map();
/** The declared skips this run, by file: tests (`declared`), and suites (`declaredSuites`, R4), which Node's counts
 *  leave out. @type {Map<string, string[]>} */
const declared = new Map();
/** @type {Map<string, string[]>} */
const declaredSuites = new Map();
/** R4: every skip outside DECLARED_SKIPS, a suite's or a test's, by where and what. @type {string[]} */
const undeclared = [];
/** Held in an object: a bare `let` assigned only in a callback narrows to `undefined`. */
const summary = { total: /** @type {Counts | undefined} */ (undefined) };

const stream = run({ files });
stream.on("test:summary", (data) => {
  if (data.file === undefined) {
    summary.total = data.counts;
  } else {
    perFile.set(path.resolve(data.file), data.counts);
  }
});

stream.on("test:pass", (data) => {
  if (data.skip === undefined || data.skip === false) return;
  const suite = data.details?.type === "suite";
  const named = `${data.name} (${typeof data.skip === "string" ? data.skip : "no reason given"})`;
  const key = data.file === undefined ? undefined : repoPath(data.file);
  const holds = key !== undefined && Object.hasOwn(DECLARED_SKIPS, key) ? DECLARED_SKIPS[key] : undefined;
  if (data.file === undefined || holds === undefined || !holds()) {
    // A skipped test outside the declarations already fails the counts below; a skipped suite is in no count (R4).
    if (suite) undeclared.push(`${key ?? "(no file)"} :: suite ${named}`);
    return;
  }
  const into = suite ? declaredSuites : declared;
  const list = into.get(path.resolve(data.file)) ?? [];
  list.push(named);
  into.set(path.resolve(data.file), list);
});

for await (const chunk of stream.compose(spec)) {
  process.stdout.write(chunk);
}

const problems = [];
const { total } = summary;
if (total === undefined) {
  problems.push("the runner produced no summary");
} else {
  // Every test must be counted as passed. Written as the condition to *pass* so that a missing
  // or non-numeric count compares false and fails, rather than slipping through as NaN.
  const { tests, passed, cancelled, skipped, todo } = total;
  const allowed = [...declared.values()].reduce((n, l) => n + l.length, 0);
  const clean = tests > 0 && passed + allowed === tests && cancelled === 0 && skipped === allowed && todo === 0;
  if (!clean) {
    problems.push(
      `${passed} of ${tests} passed (${cancelled} cancelled, ${skipped} skipped, ${todo} todo)`,
    );
  }
}
for (const u of undeclared) problems.push(`a skipped suite, declared nowhere: ${u}`);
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

const skippedLines = [...[...declared].flatMap(([file, names]) => names.map((n) => `test: skipped as declared — ${repoPath(file)} :: ${n}`)), ...[...declaredSuites].flatMap(([file, names]) => names.map((n) => `test: skipped as declared — ${repoPath(file)} :: suite ${n}`))];
console.log(`test: ${files.length} file(s), ${passed} test(s) passed${skippedLines.length > 0 ? `, ${skippedLines.length} skipped as declared` : ""}`);
for (const line of skippedLines) console.log(line);
if (problems.length > 0) {
  for (const p of problems) console.error(`test: FAIL — ${p}`);
  process.exit(1);
}
