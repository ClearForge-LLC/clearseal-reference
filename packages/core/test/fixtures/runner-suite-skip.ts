// A file for scripts/test.mjs's own test (tooling/runner.test.ts, R4): one test passes, and two suites are skipped,
// each around a test that would fail. The file is declared nowhere, and Node's summary counts neither suite.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

void it("passes", () => undefined);
void describe.skip("a skipped suite", () => {
  void it("would fail", () => assert.fail("never run"));
});
void describe("a suite skipped by its option", { skip: "a fixture's skip, declared nowhere" }, () => {
  void it("would fail too", () => assert.fail("never run"));
});
