// A file for scripts/test.mjs's own test (tooling/runner.test.ts, R5): one test passes, and a suite's afterEach hook throws.

import { afterEach, describe, it } from "node:test";

void describe("a suite whose afterEach hook throws", () => {
  afterEach(() => {
    throw new Error("a fixture's afterEach hook throws");
  });
  void it("passes", () => undefined);
});
