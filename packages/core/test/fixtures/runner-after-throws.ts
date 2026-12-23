// A file for scripts/test.mjs's own test (tooling/runner.test.ts, R5): one test passes, and a suite's after hook throws.

import { after, describe, it } from "node:test";

void describe("a suite whose after hook throws", () => {
  after(() => {
    throw new Error("a fixture's after hook throws");
  });
  void it("passes", () => undefined);
});
