// A file for scripts/test.mjs's own test (tooling/runner.test.ts, R5): one test passes, and a suite's body throws.
// Not a *.test.ts: the suite's glob never runs it.

import { describe, it } from "node:test";

void it("passes", () => undefined);
void describe("a suite whose body throws", () => {
  throw new Error("a fixture's suite body throws");
});
