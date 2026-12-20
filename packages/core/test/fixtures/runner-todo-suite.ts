// A file for scripts/test.mjs's own test (tooling/runner.test.ts, R5): one test passes, and a suite is marked todo.
// Node's counts hold no suites, so an empty todo suite is in no count. Not a *.test.ts: the suite's glob never runs it.

import { describe, it } from "node:test";

void it("passes", () => undefined);
void describe.todo("an empty todo suite", () => undefined);
