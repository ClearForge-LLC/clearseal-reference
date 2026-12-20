// A file for scripts/test.mjs's own test (tooling/runner.test.ts, R5): one test passes, and a suite's body rejects.

import { describe, it } from "node:test";

void it("passes", () => undefined);
void describe("a suite whose body rejects", async () => {
  await Promise.resolve();
  throw new Error("a fixture's suite body rejects");
});
