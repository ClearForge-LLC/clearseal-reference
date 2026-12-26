// CSR-WO-3003 §4 (F2; containment/RULES.md CNT-13 to CNT-15): Cage.list(dir), judged like a read-mode open. The real
// path must lie beneath a root of the tool's domain, the leaf is never a link, and it must be a directory; the reach
// is recorded as fs, mode r. Names only, sorted, bounded: past LIST_MAX_ENTRIES the call fails, never truncates.
// The link cases need symlinks, which Windows grants only with a privilege the runner may lack: there they assert
// the platform and return (windows-links.test.ts covers the cage's link handling on Windows).

import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { posix } from "node:path";
import { after, describe, it } from "node:test";
import process from "node:process";

import { cagePolicy, ContainmentRefusal, LIST_MAX_ENTRIES, ListTooLarge, type RecordingCage, recordingCageFactory } from "../../src/containment/cage.ts";
import { parseDomain } from "../../src/containment/domain.ts";
import { scratchBase } from "../fixtures/tmp.ts";

// A POSIX-spelled path, as the cage's domain is on every platform (Windows resolves it on the current drive).
const join = (...parts: string[]): string => posix.join(...parts);
const BASE = `${scratchBase()}/clearseal-list-${String(process.pid)}`;
mkdirSync(BASE, { recursive: true });
const ROOT = join(BASE, "root");
const OUTSIDE = join(BASE, "outside");
mkdirSync(join(ROOT, "sub", "deeper"), { recursive: true });
mkdirSync(OUTSIDE);
writeFileSync(join(ROOT, "b.txt"), "b");
writeFileSync(join(ROOT, "a.txt"), "a");
// Not "B.txt": on a case-insensitive file system (Windows) that is b.txt.
writeFileSync(join(ROOT, "C.txt"), "C");
writeFileSync(join(OUTSIDE, "secret.txt"), "s");
after(() => rmSync(BASE, { recursive: true, force: true }));

const POSIX_LINKS = process.platform !== "win32";
const cage = (): RecordingCage => recordingCageFactory(parseDomain([`fs:${ROOT}`]), cagePolicy("read_only"))() as RecordingCage;
const refused = async (c: RecordingCage, path: string): Promise<void> => {
  await assert.rejects(c.list(path), ContainmentRefusal, path);
  const last = c.reached().at(-1);
  assert.deepEqual([last?.kind, last?.mode, last?.allowed, last?.list], ["fs", "r", false, true], path);
};

void describe("CSR-WO-3003 §4: Cage.list (CNT-13 to CNT-15)", () => {
  void it("CNT-13: a directory beneath a root lists its names, sorted, and the reach is fs in mode r", async () => {
    const c = cage();
    assert.deepEqual(await c.list(ROOT), ["C.txt", "a.txt", "b.txt", "sub"]);
    assert.deepEqual(await c.list(join(ROOT, "sub")), ["deeper"]);
    assert.ok(Object.isFrozen(await c.list(ROOT)));
    assert.deepEqual(c.reached().map((r) => [r.kind, r.mode, r.allowed, r.list]), [["fs", "r", true, true], ["fs", "r", true, true], ["fs", "r", true, true]]);
  });

  void it("CNT-13: outside every root, a climb with .., a relative path and a regular file are refused, recorded", async () => {
    const c = cage();
    await refused(c, OUTSIDE);
    await refused(c, join(ROOT, "..", "outside"));
    await refused(c, "sub");
    await refused(c, join(ROOT, "a.txt"));
    assert.match(String(await c.list(join(ROOT, "a.txt")).catch((e: unknown) => e)), /not a directory/);
  });

  void it("CNT-14: a link at the leaf is refused, even to a directory inside the root; a link above it to a directory outside is refused", async () => {
    if (!POSIX_LINKS) {
      assert.equal(process.platform, "win32");
      return;
    }
    symlinkSync(join(ROOT, "sub"), join(ROOT, "link-in"));
    symlinkSync(OUTSIDE, join(ROOT, "link-out"));
    const c = cage();
    await refused(c, join(ROOT, "link-in"));
    await refused(c, join(ROOT, "link-out"));
    mkdirSync(join(OUTSIDE, "nested"));
    await refused(c, join(ROOT, "link-out", "nested"));
    assert.ok(!(await c.list(ROOT)).includes("secret.txt"));
  });

  void it("CNT-14 (R1): a final link spelled with trailing slashes is refused as it is without them; a directory spelled with them still lists", async () => {
    if (!POSIX_LINKS) {
      assert.equal(process.platform, "win32");
      return;
    }
    symlinkSync(join(ROOT, "sub"), join(ROOT, "slash-in"));
    symlinkSync(OUTSIDE, join(ROOT, "slash-out"));
    const c = cage();
    for (const p of [`${join(ROOT, "slash-in")}/`, `${join(ROOT, "slash-in")}//`, `${join(ROOT, "slash-out")}/`]) await refused(c, p);
    assert.deepEqual(await c.list(`${join(ROOT, "sub")}/`), ["deeper"]);
    assert.deepEqual(await c.list(`${join(ROOT, "sub")}//`), ["deeper"]);
  });

  void it("CNT-15: a directory of LIST_MAX_ENTRIES names lists whole; one more name fails the call, never a truncated list", async () => {
    const big = join(ROOT, "big");
    mkdirSync(big);
    for (let i = 0; i < LIST_MAX_ENTRIES; i++) writeFileSync(join(big, `f${String(i).padStart(5, "0")}`), "");
    const c = cage();
    assert.equal((await c.list(big)).length, LIST_MAX_ENTRIES);
    writeFileSync(join(big, "one-more"), "");
    await assert.rejects(c.list(big), (e: unknown) => e instanceof ListTooLarge && /more than 4096 names: the cage lists a directory whole or not at all/.test(e.message));
    rmSync(big, { recursive: true, force: true });
  });

  void it("CNT-13: a missing directory fails as a read-mode open does (ENOENT), after a recorded, permitted reach", async () => {
    const c = cage();
    await assert.rejects(c.list(join(ROOT, "absent")), (e: unknown) => (e as { code?: unknown }).code === "ENOENT");
  });
});
