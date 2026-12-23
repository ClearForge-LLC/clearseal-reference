// A file for scripts/test.mjs's own test (tooling/runner.test.ts, R5): one test passes, and a test and a suite are each expected to fail, and do.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

void it("passes", () => undefined);
void it("a test expected to fail", { expectFailure: true }, () => assert.fail("a fixture's expected failure"));
void describe("a suite expected to fail", { expectFailure: true }, () => {
  void it("fails inside", () => assert.fail("a fixture's expected failure in a suite"));
});
