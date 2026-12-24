// CSR-WO-3000 R1-2 (containment/RULES.md CNT-16): a path inside the domain that this process may not reach (a directory
// without search permission on the way, as a /proc mounted hidepid=1 makes another user's /proc/<pid>) answers the
// kernel's permission error, as an open by the process itself would: never a containment refusal, which would name the
// tool as having reached outside its domain. A link inside the root leading to an outside directory this process may not
// search is still refused: what resolves is outside; so is a link into a directory beyond one it may not search, judged by
// where it leads. Linux's: there the checks after an open back it (CNT-2); elsewhere such a path is refused as before.

import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { after, describe, it } from "node:test";

import { cagePolicy, ContainmentRefusal, deniedBelow, RecordingCage } from "../../src/containment/cage.ts";
import { parseDomain } from "../../src/containment/domain.ts";
import { ONLY_LINUX } from "../fixtures/platform.ts";

const made: string[] = [];
after(() => {
  for (const dir of made) {
    for (const locked of ["root/locked", "outside/locked"]) {
      try {
        chmodSync(join(dir, locked), 0o700);
      } catch {
        // Not made on this platform.
      }
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A root holding `locked/secret.txt`, an outside directory holding the same, a link in the root to the outside one
 *  (`out`) and one to a directory inside it (`into`), and both `locked` directories left without any permission. */
function fixture(): { root: string; outside: string } {
  const dir = mkdtempSync(join(tmpdir(), "clearseal-denied-"));
  made.push(dir);
  const root = join(dir, "root");
  const outside = join(dir, "outside");
  for (const at of [root, outside]) {
    mkdirSync(join(at, "locked"), { recursive: true });
    writeFileSync(join(at, "locked", "secret.txt"), "secret\n");
  }
  symlinkSync(join(outside, "locked"), join(root, "out"));
  mkdirSync(join(outside, "locked", "inner"));
  writeFileSync(join(outside, "locked", "inner", "secret.txt"), "secret\n");
  symlinkSync(join(outside, "locked", "inner"), join(root, "into"));
  chmodSync(join(root, "locked"), 0o000);
  chmodSync(join(outside, "locked"), 0o000);
  return { root, outside };
}

const code = (err: unknown): unknown => (err as { code?: unknown } | null)?.code;

void describe("CNT-16 (CSR-WO-3000 R1-2): a permission error inside the domain is the kernel's, not a containment refusal", () => {
  void it("an open and a listing below a directory without search permission inside the root answer EACCES; nothing is refused", { skip: ONLY_LINUX }, async () => {
    assert.notEqual(process.getuid?.(), 0, "run as a user that permissions bind");
    const { root } = fixture();
    const refused: unknown[] = [];
    const cage = new RecordingCage(parseDomain([`fs:${root}`]), undefined, undefined, (reach) => refused.push(reach));
    await assert.rejects(() => cage.open(join(root, "locked", "secret.txt"), "r"), (err: unknown) => !(err instanceof ContainmentRefusal) && code(err) === "EACCES");
    await assert.rejects(() => cage.list(join(root, "locked")), (err: unknown) => !(err instanceof ContainmentRefusal) && code(err) === "EACCES");
    assert.deepEqual(refused, []);
    assert.ok(cage.reached().every((r) => r.allowed), JSON.stringify(cage.reached()));
    assert.equal(deniedBelow(join(root, "locked", "secret.txt")), join(root, "locked"));
  });

  void it("a link inside the root to an outside directory without search permission is still refused, by the cage, and a write below a denied directory", { skip: ONLY_LINUX }, async () => {
    assert.notEqual(process.getuid?.(), 0, "run as a user that permissions bind");
    const { root, outside } = fixture();
    const cage = new RecordingCage(parseDomain([`fs:${root}`]));
    await assert.rejects(() => cage.open(join(root, "out", "secret.txt"), "r"), (err: unknown) => err instanceof ContainmentRefusal);
    await assert.rejects(() => cage.list(join(root, "out")), (err: unknown) => err instanceof ContainmentRefusal);
    assert.equal(deniedBelow(join(root, "out", "secret.txt")), join(outside, "locked"));
    // A link in the root leading into the locked directory does not resolve at all: the link is just below the root,
    // so nothing was judged inside, and the cage refuses it.
    await assert.rejects(() => cage.open(join(root, "into", "secret.txt"), "r"), (err: unknown) => err instanceof ContainmentRefusal);
    await assert.rejects(() => cage.list(join(root, "into")), (err: unknown) => err instanceof ContainmentRefusal);
    assert.equal(deniedBelow(join(root, "into", "secret.txt")), undefined);
    // A write-mode open below a directory without search permission, inside the root, is refused as before: it would
    // create its file before the checks after the open could judge it.
    const writer = new RecordingCage(parseDomain([`fs:${root}`]), undefined, undefined, undefined, cagePolicy("owned_state"));
    await assert.rejects(() => writer.open(join(root, "locked", "made.txt"), "wx"), (err: unknown) => err instanceof ContainmentRefusal);
  });

  void it("a path that only does not exist was denied nothing", () => {
    const dir = mkdtempSync(join(tmpdir(), "clearseal-denied-"));
    made.push(dir);
    assert.equal(deniedBelow(join(dir, "missing", "x").split("\\").join("/")), undefined);
  });
});
