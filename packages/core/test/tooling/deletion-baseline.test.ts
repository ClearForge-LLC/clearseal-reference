// CSR-WO-2017 I2: the control-deletion job's baseline does not decide on a speed budget. A test whose verdict is
// one carries `[wall-clock]` in its name; the runner (scripts/control-deletion.mjs, a named test-code control) runs
// it and ignores its outcome, and refuses a row that names one. Each claim is asked of the runner in a child process,
// as the leak gate's tests ask theirs, so a deletion stub on the runner's copy is what answers.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, globSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const RUNNER = pathToFileURL(join(ROOT, "scripts", "control-deletion.mjs")).href;
const MANIFEST = join(ROOT, "test", "deletion", "controls.json");
const TAG = "[wall-clock]";

/** Runs `body` (module code with the runner imported as `m`) in a child and returns what it prints as JSON. */
function ask(body: string): unknown {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `import * as m from ${JSON.stringify(RUNNER)};\n${body}`], { encoding: "utf8", timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout) as unknown;
}

const event = (e: Record<string, unknown>): Record<string, unknown> => ({ outcome: "pass", file: "packages/core/test/x.test.ts", skip: false, todo: false, failureType: undefined, assertion: false, origin: undefined, cause: undefined, ...e });

void describe("CSR-WO-2017 I2: the deletion baseline does not decide on a speed budget", () => {
  void it("a failed wall-clock-tagged test, and its suite failed only by it, are not baseline problems; every other failure still is", () => {
    const tagged = [event({ name: `a speed budget ${TAG}`, outcome: "fail", failureType: "testCodeFailure", cause: "AssertionError: 204.6 < 200" }), event({ name: "the suite", outcome: "fail", failureType: "subtestsFailed" }), event({ name: "a control" })];
    const untagged = [...tagged, event({ name: "another budget", outcome: "fail", failureType: "testCodeFailure" })];
    const hook = [...tagged, event({ name: "the suite", outcome: "fail", failureType: "hookFailure" })];
    const files = ["packages/core/test/x.test.ts"];
    const out = ask(`console.log(JSON.stringify([${JSON.stringify(tagged)}, ${JSON.stringify(untagged)}, ${JSON.stringify(hook)}].map((e) => m.baselineProblems(e, [], ${JSON.stringify(files)}))));`) as string[][];
    assert.deepEqual(out[0], [], "a tagged budget and its suite decide nothing");
    assert.deepEqual(out[1], ['packages/core/test/x.test.ts: "another budget" fails on the unpatched tree (testCodeFailure)']);
    assert.equal(out[2]?.length, 1, "a suite's own hook failure still decides");
  });

  void it("a row that names a wall-clock-tagged test is refused, so no row's red rests on a speed budget", () => {
    const dir = mkdtempSync(join(tmpdir(), "deletion-baseline-"));
    try {
      const template = (JSON.parse(readFileSync(MANIFEST, "utf8")) as { rows: Record<string, unknown>[] }).rows[0];
      const manifest = join(dir, "controls.json");
      writeFileSync(manifest, JSON.stringify({ rows: [{ ...template, mustFail: [`a speed budget ${TAG}`] }] }));
      const problems = ask(`console.log(JSON.stringify(m.loadManifest(${JSON.stringify(manifest)}).problems));`) as string[];
      assert.ok(problems.some((p) => p.includes(TAG) && p.includes("never rests on a speed budget")), problems.join("\n"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  void it("the real manifest names no wall-clock-tagged test, and the tree tags its six speed budgets", () => {
    assert.deepEqual(ask(`console.log(JSON.stringify(m.loadManifest(${JSON.stringify(MANIFEST)}).problems));`), []);
    const tagged: string[] = [];
    for (const f of globSync("packages/*/test/**/*.test.ts", { cwd: ROOT })) {
      for (const match of readFileSync(join(ROOT, f), "utf8").matchAll(/void it\("([^"]*\[wall-clock\])"/g)) tagged.push(`${f.split("\\").join("/")}: ${match[1] ?? ""}`);
    }
    assert.equal(tagged.length, 6, tagged.join("\n"));
  });

  void it("a bound missed through withinBound, or a test's own time limit, decides nothing on the unpatched tree, and the rows naming that test are not judged in the run", () => {
    const missed = event({ name: "a refusal never waits", outcome: "fail", failureType: "testCodeFailure", cause: `AssertionError: ${TAG} refused at once, never waited on` });
    const timedOut = event({ name: "a deadline fires", outcome: "fail", failureType: "testTimeoutFailure" });
    const plain = event({ name: "a control", outcome: "fail", failureType: "testCodeFailure", cause: "AssertionError: expected 403" });
    const row = (id: string, name: string): Record<string, unknown> => ({ id, tests: ["packages/core/test/x.test.ts"], mustFail: [name] });
    const rows = [row("row-missed", "a refusal never waits"), row("row-timed-out", "a deadline fires"), row("row-plain", "a control")];
    const files = ["packages/core/test/x.test.ts"];
    const out = ask(`const events = ${JSON.stringify([missed, timedOut, plain])};
      console.log(JSON.stringify({ problems: m.baselineProblems(events.slice(0, 2), [], ${JSON.stringify(files)}), withPlain: m.baselineProblems(events, [], ${JSON.stringify(files)}).length, undecided: [...m.undecidedRows(events, ${JSON.stringify(rows)}).keys()] }));`) as { problems: string[]; withPlain: number; undecided: string[] };
    assert.deepEqual(out.problems, [], "a missed bound and a timeout decide nothing");
    assert.equal(out.withPlain, 1, "any other failure still decides");
    assert.deepEqual(out.undecided, ["row-missed", "row-timed-out"], "their rows are not judged; the plain failure's row is not skipped");
  });

  void it("the baseline runs a whole shard's files under its own limit, twice a row's; each row keeps a row's", () => {
    const out = ask("console.log(JSON.stringify({ row: m.ROW_TIMEOUT_MS, baseline: m.BASELINE_TIMEOUT_MS }));") as { row: number; baseline: number };
    assert.equal(out.row, 240_000);
    assert.equal(out.baseline, 2 * out.row);
    // Where each limit is used: the baseline's run, and each row's.
    const src = readFileSync(join(ROOT, "scripts/control-deletion.mjs"), "utf8");
    assert.match(src, /const baseline = await runTests\(base, allTests, BASELINE_TIMEOUT_MS\);/);
    assert.match(src, /const result = await runTests\(dir, row\.tests, ROW_TIMEOUT_MS\);/);
  });

  void it("every elapsed-time assertion in the tests goes through withinBound", () => {
    const bare: string[] = [];
    // A heuristic over an assertion's first argument, its condition: a clock read, or a comparison on a name that
    // holds elapsed time. (A clock read in the message is only reported.)
    const timing = /assert\.\w+\([^,;]*(performance\.now\(\)|Date\.now\(\)\s*-|\b\w*(ms|Ms|timings|worst|held|waited|elapsed)\b\)?\s*[<>]=?\s*[\w(])/;
    for (const f of globSync("packages/*/test/**/*.ts", { cwd: ROOT })) {
      for (const [i, line] of readFileSync(join(ROOT, f), "utf8").split("\n").entries()) if (timing.test(line)) bare.push(`${f}:${String(i + 1)}: ${line.trim().slice(0, 120)}`);
    }
    assert.deepEqual(bare, []);
  });
});
