// CSR-WO-3003 R3: scripts/test.mjs counts a skip only where DECLARED_SKIPS names its file, and only while its
// condition holds: there the real-manager tests skip, saying why, and the run passes with them counted by name. Any
// other skip still fails the run (N5). The runner is run as the suite runs it, from the repository's root.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const runner = (glob: string, o: { nodeOptions?: string; execArgv?: string[]; args?: string[] } = {}): { status: number | null; out: string } => {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env["CLEARSEAL_SYSTEMD_TESTS"];
  delete env["NODE_TEST_CONTEXT"];
  delete env["NODE_OPTIONS"];
  if (o.nodeOptions !== undefined) env["NODE_OPTIONS"] = o.nodeOptions;
  const r = spawnSync(process.execPath, [...(o.execArgv ?? []), "scripts/test.mjs", glob, ...(o.args ?? [])], { cwd: ROOT, env, encoding: "utf8", timeout: 120_000 });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};

void describe("CSR-WO-3003 R3: the runner's declared skips", () => {
  void it("a skip in a file no declaration names fails the run", () => {
    const r = runner("packages/core/test/fixtures/runner-skip.ts");
    console.log(`RUNNER an undeclared skip → exit ${String(r.status)}: ${/test: FAIL — .*/.exec(r.out)?.[0] ?? "(no failure line)"}`);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /test: FAIL — 1 of 2 passed \(0 cancelled, 1 skipped, 0 todo\)/);
  });

  void it("the real-manager tests, declared, skip where CLEARSEAL_SYSTEMD_TESTS is not 1: the run passes, and counts them by name", () => {
    const r = runner("packages/core/test/{fixtures/runner-pass.ts,containment/systemd-real.test.ts}");
    console.log(`RUNNER declared skips → exit ${String(r.status)}: ${/test: 2 file\(s\).*/.exec(r.out)?.[0] ?? "(no summary)"}`);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /test: 2 file\(s\), 1 test\(s\) passed, 2 skipped as declared/);
    assert.equal(r.out.match(/test: skipped as declared — packages\/core\/test\/containment\/systemd-real\.test\.ts :: .* \(not run: /g)?.length, 2);
  });
});

void describe("CSR-WO-3003 R4: the runner counts skipped suites and refuses test filters", () => {
  void it("a skipped suite in a file no declaration names fails the run, naming each suite, though Node's summary counts neither", () => {
    const r = runner("packages/core/test/fixtures/runner-suite-skip.ts");
    console.log(`RUNNER undeclared skipped suites → exit ${String(r.status)}: ${(r.out.match(/test: FAIL — .*/g) ?? ["(no failure line)"]).join(" | ")}`);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /test: FAIL — a skipped suite, declared nowhere: packages\/core\/test\/fixtures\/runner-suite-skip\.ts :: suite a skipped suite \(no reason given\)/);
    assert.match(r.out, /test: FAIL — a skipped suite, declared nowhere: packages\/core\/test\/fixtures\/runner-suite-skip\.ts :: suite a suite skipped by its option \(a fixture's skip, declared nowhere\)/);
  });

  for (const [name, o] of [
    ["NODE_OPTIONS --test-skip-pattern", { nodeOptions: "--test-skip-pattern=fails" }],
    ["NODE_OPTIONS --test_name_pattern, Node's other spelling", { nodeOptions: "--test_name_pattern=passes" }],
    ["NODE_OPTIONS --test-only", { nodeOptions: "--test-only" }],
    ["Node's own --test-skip-pattern", { execArgv: ["--test-skip-pattern", "fails"] }],
    ["Node's own --test-only", { execArgv: ["--test-only"] }],
    ["the runner's arguments", { args: ["--test-skip-pattern=fails"] }],
  ] as [string, { nodeOptions?: string; execArgv?: string[]; args?: string[] }][]) {
    void it(`a test filter in ${name} is refused, and nothing runs`, () => {
      const r = runner("packages/core/test/fixtures/runner-filter.ts", o);
      console.log(`RUNNER a filter in ${name} → exit ${String(r.status)}: ${/test: FAIL — .*/.exec(r.out)?.[0] ?? "(no failure line)"}`);
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /test: FAIL — refusing to run with a test filter \(.*--test[-_](?:skip|name)?[-_]?(?:pattern|only).*\): a filtered-out test is neither run nor counted/);
      assert.doesNotMatch(r.out, /✔ passes/, "nothing ran");
    });
  }
});
