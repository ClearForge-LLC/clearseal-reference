// CSR-WO-3003 R3: scripts/test.mjs counts a skip only where DECLARED_SKIPS names its file, and only while its
// condition holds: there the real-manager tests skip, saying why, and the run passes with them counted by name. Any
// other skip still fails the run (N5). The runner is run as the suite runs it, from the repository's root.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const runner = (glob: string): { status: number | null; out: string } => {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env["CLEARSEAL_SYSTEMD_TESTS"];
  delete env["NODE_TEST_CONTEXT"];
  const r = spawnSync(process.execPath, ["scripts/test.mjs", glob], { cwd: ROOT, env, encoding: "utf8", timeout: 120_000 });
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
