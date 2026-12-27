// CSR-WO-3006 group C: the trigger for code from outside the project. The gate held the rest of CSR-WO-3005 (an
// edition in its own small virtual machine) until code from outside the project runs. A new package or a new pinned
// manifest is that moment, or near it: this test fails then, with a pointer to the roadmap entry, so it is decided
// rather than slipped in.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const REPO = join(import.meta.dirname, "..", "..", "..", "..");
const EDITIONS = ["core", "host-linux", "teaching"];
const PINS = ["host-linux.json", "teaching.json", "window-policy.example.json"];
const POINTER = "docs/roadmap.md, CSR-WO-3005 (editions in their own process): the gate holds the rest of it until code from outside the project runs, so a new edition or pinned manifest is the gate's to decide first";

/** What differs from the known editions and pins, each with the pointer; none when they are exactly the known ones. */
export function editionsProblems(packages: readonly string[], pins: readonly string[]): string[] {
  const diff = (have: readonly string[], known: readonly string[], where: string): string[] => [
    ...have.filter((n) => !known.includes(n)).map((n) => `${where}${n} is new: ${POINTER}`),
    ...known.filter((n) => !have.includes(n)).map((n) => `${where}${n} is gone: ${POINTER}`),
  ];
  return [...diff(packages, EDITIONS, "packages/"), ...diff(pins, PINS, "pins/")];
}

void describe("CSR-WO-3006 group C: the editions and their pins are exactly the known ones", () => {
  void it("packages/ holds exactly core, host-linux and teaching, and pins/ exactly their manifests and the example policy", () => {
    const packages = readdirSync(join(REPO, "packages"), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    const pins = readdirSync(join(REPO, "pins"));
    assert.deepEqual(editionsProblems(packages, pins), []);
  });

  void it("red-proof: a new edition, a new manifest and a removed one each fail, with the pointer; the roadmap entry it points at is there", () => {
    assert.deepEqual(editionsProblems([...EDITIONS, "outside"], PINS), [`packages/outside is new: ${POINTER}`]);
    assert.deepEqual(editionsProblems(EDITIONS, [...PINS, "outside.json"]), [`pins/outside.json is new: ${POINTER}`]);
    assert.deepEqual(editionsProblems(EDITIONS, PINS.filter((p) => p !== "teaching.json")), [`pins/teaching.json is gone: ${POINTER}`]);
    assert.match(readFileSync(join(REPO, "docs", "roadmap.md"), "utf8"), /^- `CSR-WO-3005` — /m);
  });
});
