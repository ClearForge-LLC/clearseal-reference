// A file for scripts/test.mjs's own test (tooling/runner.test.ts): one test passes, one skips, and the file is
// declared nowhere, so the runner must fail it. Not a *.test.ts: the suite's glob never runs it.

import { it } from "node:test";

void it("passes", () => undefined);
void it("skips", (t) => {
  t.skip("not run: a fixture's skip, declared nowhere");
});
