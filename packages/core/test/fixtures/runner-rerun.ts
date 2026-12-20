// A file for scripts/test.mjs's own test (tooling/runner.test.ts, R5): one test passes, and one fails; a forged rerun state file marks the failing one passed.

import assert from "node:assert/strict";
import { it } from "node:test";

void it("passes", () => undefined);
void it("fails", () => assert.fail("a failing test a forged rerun state would pass over"));
