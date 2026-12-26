// A file for scripts/test.mjs's own test (tooling/runner.test.ts): one test fails, and one leaves a directory in the
// temporary directory whose mode keeps its file from being removed. The run must report the failure first, then the
// entry and that the run's directory could not be removed (CSR-WO-3005a R5).

import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

void it("fails on purpose", () => {
  assert.fail("on purpose");
});

void it("leaves a directory the run cannot empty", () => {
  const dir = mkdtempSync(join(tmpdir(), "clearseal-unremovable-"));
  writeFileSync(join(dir, "file"), "kept\n");
  chmodSync(dir, 0o500);
});
