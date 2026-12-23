// CSR-WO-2012 §1.16 (the owner's ruling of 2026-11-30): the leak gate's history-until allow entry, proven
// by the gate's own self-test, which plants repositories and scans them (no network). Each test below names
// one condition of the ruling and the self-test line that proves it, so a deletion row can name the test.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import process from "node:process";

const GATE = fileURLToPath(new URL("../../../../scripts/leak-gate.mjs", import.meta.url));
const run = spawnSync(process.execPath, [GATE, "--self-test"], { encoding: "utf8", timeout: 120_000 });
const out = `${run.stdout}${run.stderr}`;

const fired = (line: string): void => {
  assert.ok(out.includes(`fired  ${line}`), `the self-test did not prove: ${line}\n${out.split("\n").filter((l) => l.includes("FAIL")).join("\n")}`);
};

void describe("CSR-WO-2012 §1.16 the leak gate's history-until allow entry", () => {
  void it("history-until (1): it excuses only what its commit and ancestors added, never the same literal re-added after the bound", () => {
    fired("a history-until allow excuses only what its commit and ancestors added: the same literal re-added after the bound is not excused");
  });

  void it("history-until (1, 4): it never excuses a hit in the tree, and the tree scan never calls it stale", () => {
    fired("a history-until allow never excuses a hit in the tree, and --tree never calls it stale");
  });

  void it("history-until (2): a bound that is abbreviated, a tag, a branch, absent, outside HEAD's history or empty fails the gate closed", () => {
    for (const label of ["an abbreviated id", "a tag", "a branch", "an annotated tag object", "an id this history lacks", "a commit outside HEAD's history", "an empty bound"]) fired(`a history-until bound that is ${label} fails the gate closed`);
  });

  void it("history-until (3): an entry with a glob, a message or an identity in place of its path fails the gate closed", () => {
    for (const label of ["a glob", "a message, not a path", "an identity, not a path"]) fired(`a history-until bound that is ${label} fails the gate closed`);
  });

  void it("history-until: a commit id in the allow file is a finding anywhere but a history-until bound", () => {
    fired("long-hex on a commit id in the allow file anywhere but a history-until bound");
    for (const label of ["a fake bound in a comment", "a bound past a long justification"]) fired(`long-hex on ${label} in the allow file, in both modes`);
  });

  void it("history-until: a 40-hex bound passes long-hex only when it is a commit of HEAD's history", () => {
    for (const label of ["a fake bound in a well-formed entry", "a tag object's id as a bound"]) fired(`long-hex on ${label} in the allow file, in both modes`);
  });

  void it("history-until (1, 2): a bound survives a squash merge only when the default branch has it, and a literal re-added on top is caught", () => {
    for (const label of [
      "a bound on the branch alone is clean there and fails the gate closed once the branch is squash-merged",
      "a bound on the default branch keeps --tree and --history clean after a squash merge",
      "the same literal re-added at the old path on top of the squash is caught",
    ]) fired(label);
  });

  void it("the leak gate's self-test passes whole", () => {
    assert.equal(run.status, 0, out.split("\n").filter((l) => l.includes("FAIL")).join("\n"));
  });
});

// CSR-WO-2023 item 4: architecture §8, "No URL credential path". Its red-proof is a scan of the whole tree
// for a query-string token path: the gate's url-token rule. The self-test plants five URLs, each with a
// credential in its query, and requires the rule to fire on every one.
void describe("No URL credential path: the leak gate's url-token rule", () => {
  void it("the url-token rule fires on every planted query-string credential", () => {
    fired("url-token ");
  });
});
