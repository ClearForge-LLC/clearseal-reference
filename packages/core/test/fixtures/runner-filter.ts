// A file for scripts/test.mjs's own test (tooling/runner.test.ts, R4): one test passes and one fails, so a test
// filter that drops the failing one would turn the run green.

import assert from "node:assert/strict";
import { it } from "node:test";

void it("passes", () => undefined);
void it("fails", () => assert.fail("a failing test a filter would drop"));
