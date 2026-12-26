// A file for scripts/test.mjs's own test (tooling/runner.test.ts): a test that passes and leaves a temporary
// directory behind, as a test that forgot its cleanup does. The run must fail, naming it.

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

void it("passes, and leaves a directory in the temporary directory", () => {
  writeFileSync(join(mkdtempSync(join(tmpdir(), "clearseal-left-behind-")), "file"), "left\n");
});
