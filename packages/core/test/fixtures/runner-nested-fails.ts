// A file for scripts/test.mjs's own test (tooling/runner.test.ts, R5): one test passes, and a suite nested in another fails in its body.

import { describe, it } from "node:test";

void it("passes", () => undefined);
void describe("an outer suite", () => {
  void it("passes inside", () => undefined);
  void describe("a nested suite whose body throws", () => {
    throw new Error("a fixture's nested suite fails");
  });
});
