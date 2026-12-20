// A file for scripts/test.mjs's own test (tooling/runner.test.ts, R5): one test passes, and a suite marked todo fails
// in its body.

import { describe, it } from "node:test";

void it("passes", () => undefined);
void describe.todo("a todo suite whose body throws", () => {
  throw new Error("a fixture's todo suite body throws");
});
