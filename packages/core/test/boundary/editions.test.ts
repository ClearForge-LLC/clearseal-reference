// CSR-WO-3006 group C: the trigger for code from outside the project. The gate held the rest of CSR-WO-3005 (an
// edition in its own small virtual machine) until code from outside the project runs. A new package or a new pinned
// manifest is that moment, or near it: this test fails then, with a pointer to the roadmap entry, so it is decided
// rather than slipped in.

import assert from "node:assert/strict";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

const REPO = join(import.meta.dirname, "..", "..", "..", "..");
const EDITIONS = ["core", "host-linux", "teaching"];
const PINS = ["host-linux.json", "teaching.json", "window-policy.example.json"];
/** The root package.json's `workspaces`, exactly: the editions' glob and the three spikes. */
const WORKSPACES = ["packages/*", "spikes/0100-protocol", "spikes/0102-envelope", "spikes/0101-approval"];
const POINTER = "docs/roadmap.md, CSR-WO-3005 (editions in their own process): the gate holds the rest of it until code from outside the project runs, so a new edition or pinned manifest is the gate's to decide first";

/** What differs from the known editions, pins and workspaces, each with the pointer; none when they are exactly the
 *  known ones. */
export function editionsProblems(packages: readonly string[], pins: readonly string[], workspaces: unknown = WORKSPACES): string[] {
  const diff = (have: readonly string[], known: readonly string[], where: string): string[] => [
    ...have.filter((n) => !known.includes(n)).map((n) => `${where}${n} is new: ${POINTER}`),
    ...known.filter((n) => !have.includes(n)).map((n) => `${where}${n} is gone: ${POINTER}`),
  ];
  // CSR-WO-3006 R1: a workspace glob is a way in for a package outside packages/, so the list is held exactly.
  const listed = Array.isArray(workspaces) && workspaces.every((w) => typeof w === "string") ? workspaces : undefined;
  const globs = listed === undefined ? [`package.json's workspaces is not a list of globs (${JSON.stringify(workspaces)}): ${POINTER}`] : diff(listed, WORKSPACES, "package.json workspaces ");
  if (listed !== undefined && globs.length === 0 && listed.join("\n") !== WORKSPACES.join("\n")) globs.push(`package.json workspaces are not in their known order (${listed.join(", ")}): ${POINTER}`);
  return [...diff(packages, EDITIONS, "packages/"), ...diff(pins, PINS, "pins/"), ...globs];
}

/** CSR-WO-3006 R1: the problems of a tree at `root`. Every entry under packages/ and pins/ counts, whatever its type:
 *  a link to a directory, or a file, under packages/ is as new as a directory. packages/ and pins/ are directories,
 *  not links, each known edition is a directory and each known pin a regular file, so a link in a known name's place
 *  fails too; and a manifest without `workspaces` is not the known list. */
export function treeProblems(root: string): string[] {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Record<string, unknown>;
  const kinds: string[] = [];
  for (const [dir, known, kind] of [["packages", EDITIONS, "a directory"], ["pins", PINS, "a regular file"]] as const) {
    if (!lstatSync(join(root, dir)).isDirectory()) kinds.push(`${dir}/ is not a directory (a link or a file): ${POINTER}`);
    else for (const n of known) {
      const at = lstatSync(join(root, dir, n), { throwIfNoEntry: false });
      if (at !== undefined && !(kind === "a directory" ? at.isDirectory() : at.isFile())) kinds.push(`${dir}/${n} is not ${kind} (a link, or another type): ${POINTER}`);
    }
  }
  return [...editionsProblems(readdirSync(join(root, "packages")), readdirSync(join(root, "pins")), Object.hasOwn(manifest, "workspaces") ? manifest["workspaces"] : null), ...kinds];
}

void describe("CSR-WO-3006 group C: the editions and their pins are exactly the known ones", () => {
  void it("packages/ holds exactly core, host-linux and teaching, pins/ exactly their manifests and the example policy, and the workspaces are exactly the known globs", () => {
    assert.deepEqual(treeProblems(REPO), []);
  });

  void it("red-proof: a new edition, a new manifest and a removed one each fail, with the pointer; the roadmap entry it points at is there", () => {
    assert.deepEqual(editionsProblems([...EDITIONS, "outside"], PINS), [`packages/outside is new: ${POINTER}`]);
    assert.deepEqual(editionsProblems(EDITIONS, [...PINS, "outside.json"]), [`pins/outside.json is new: ${POINTER}`]);
    assert.deepEqual(editionsProblems(EDITIONS, PINS.filter((p) => p !== "teaching.json")), [`pins/teaching.json is gone: ${POINTER}`]);
    assert.match(readFileSync(join(REPO, "docs", "roadmap.md"), "utf8"), /^- `CSR-WO-3005` — /m);
  });

  void it("red-proof (CSR-WO-3006 R1): in a fixture tree, a link or a file under packages/, a link in a known name's place, and a new, missing or reordered workspace glob, each fail", () => {
    const at = mkdtempSync(join(tmpdir(), "clearseal-editions-"));
    try {
      mkdirSync(join(at, "pins"));
      for (const p of PINS) writeFileSync(join(at, "pins", p), "{}");
      for (const e of EDITIONS) mkdirSync(join(at, "packages", e), { recursive: true });
      mkdirSync(join(at, "elsewhere"));
      const manifest = (workspaces: unknown): void => writeFileSync(join(at, "package.json"), JSON.stringify({ workspaces }));
      manifest(WORKSPACES);
      assert.deepEqual(treeProblems(at), [], "the known tree");
      symlinkSync(join(at, "elsewhere"), join(at, "packages", "linked"));
      assert.deepEqual(treeProblems(at), [`packages/linked is new: ${POINTER}`]);
      rmSync(join(at, "packages", "linked"));
      writeFileSync(join(at, "packages", "loose.ts"), "");
      assert.deepEqual(treeProblems(at), [`packages/loose.ts is new: ${POINTER}`]);
      rmSync(join(at, "packages", "loose.ts"));
      manifest([...WORKSPACES, "vendor/*"]);
      assert.deepEqual(treeProblems(at), [`package.json workspaces vendor/* is new: ${POINTER}`]);
      manifest(WORKSPACES.slice(1));
      assert.deepEqual(treeProblems(at), [`package.json workspaces packages/* is gone: ${POINTER}`]);
      manifest([...WORKSPACES].reverse());
      assert.match(treeProblems(at).join(), /package\.json workspaces are not in their known order/);
      manifest({ packages: WORKSPACES });
      assert.match(treeProblems(at).join(), /package\.json's workspaces is not a list of globs/);
      writeFileSync(join(at, "package.json"), "{}");
      assert.match(treeProblems(at).join(), /package\.json's workspaces is not a list of globs \(null\)/, "no workspaces");
      manifest(WORKSPACES);
      rmSync(join(at, "packages", "core"), { recursive: true });
      symlinkSync(join(at, "elsewhere"), join(at, "packages", "core"));
      assert.deepEqual(treeProblems(at), [`packages/core is not a directory (a link, or another type): ${POINTER}`], "a known edition as a link");
      rmSync(join(at, "packages", "core"));
      mkdirSync(join(at, "packages", "core"));
      rmSync(join(at, "pins", "teaching.json"));
      symlinkSync(join(at, "elsewhere"), join(at, "pins", "teaching.json"));
      assert.deepEqual(treeProblems(at), [`pins/teaching.json is not a regular file (a link, or another type): ${POINTER}`], "a known pin as a link");
      rmSync(join(at, "pins", "teaching.json"));
      writeFileSync(join(at, "pins", "teaching.json"), "{}");
      mkdirSync(join(at, "real"));
      for (const e of EDITIONS) mkdirSync(join(at, "real", e));
      rmSync(join(at, "packages"), { recursive: true });
      symlinkSync(join(at, "real"), join(at, "packages"));
      assert.deepEqual(treeProblems(at), [`packages/ is not a directory (a link or a file): ${POINTER}`], "packages/ as a link");
    } finally {
      rmSync(at, { recursive: true, force: true });
    }
  });
});
