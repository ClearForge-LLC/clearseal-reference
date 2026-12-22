import assert from "node:assert/strict";
import { it, test } from "node:test";

import { PACKAGE_NAME } from "../src/index.ts";

void test("PACKAGE_NAME is the published package name", () => {
  assert.equal(PACKAGE_NAME, "@clearseal/core");
});

void it("SYS-16 (CSR-WO-3004 item 4): the package entry does not export the core's cage factory, nor the binding behind it", async () => {
  const entry: Record<string, unknown> = await import("../src/index.ts");
  for (const name of ["defaultCageFor", "SystemdBinding", "systemdService"]) assert.equal(Object.hasOwn(entry, name), false, `the package entry exports ${name}`);
});
