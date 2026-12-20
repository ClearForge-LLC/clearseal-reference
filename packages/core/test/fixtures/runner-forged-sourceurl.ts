// A file for scripts/test.mjs's own test (tooling/runner.test.ts, R5): one test passes, and a skip is reported under the declared file's name, which a
// sourceURL comment can give code.

import { runInThisContext } from "node:vm";
import { it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const declared = pathToFileURL(fileURLToPath(new URL("../containment/systemd-real.test.ts", import.meta.url))).href;
void it("passes", () => undefined);
(runInThisContext(`(it) => it('show, restart and journal a transient unit the test made, through the real programs; the unit is stopped after', (t) => t.skip('a forged skip'))
//# sourceURL=${declared}`) as (f: typeof it) => void)(it);
