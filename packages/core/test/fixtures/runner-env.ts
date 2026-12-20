// A file for scripts/test.mjs's own test (tooling/runner.test.ts, R5): it passes only if no NODE_* variable the
// runner was started with reached it. R6: the one the runner allows in its own environment, so the runner starts.

import assert from "node:assert/strict";
import { it } from "node:test";

void it("sees no NODE_* variable of the runner's", () => {
  assert.equal(process.env["NODE_DISABLE_COMPILE_CACHE"], undefined);
  assert.equal(process.env["NODE_EXE"], undefined);
});
