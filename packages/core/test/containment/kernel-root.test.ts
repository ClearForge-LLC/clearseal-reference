// CSR-WO-3000 R1-3 (containment/RULES.md CNT-17): a root is judged by its real path, not its spelling. An fs: root that
// resolves into /proc, /sys or /dev while the pinned root does not name it there is refused when its cage factory is
// built (at registration, so at start), and by a cage built for it; a root that names a kernel file stays. A root
// swapped for such a link after registration reaches nothing: the bound was resolved once, and an open is compared
// with it. Linux's: the kernel file systems are Linux's. Skipped elsewhere, as declared (scripts/declared-skips.mjs).

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { cagePolicy, ContainmentRefusal, KernelRootRefused, RecordingCage, realRoot, recordingCageFactory, resolveReal } from "../../src/containment/cage.ts";
import { parseDomain } from "../../src/containment/domain.ts";
import { ONLY_LINUX } from "../fixtures/platform.ts";

const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const fresh = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "clearseal-kernel-root-"));
  made.push(dir);
  return dir;
};
const REFUSED = /the fs: root .* resolves to \/proc, in \/proc, \/sys or \/dev, which the pinned root does not name \(CNT-17\)/;

void describe("CNT-17 (CSR-WO-3000 R1-3): a root is judged by its real path", () => {
  void it("a root that is a link into /proc or to /, or lies below one, is refused by the factory and by a cage; one naming a /proc file stays", { skip: ONLY_LINUX }, () => {
    const dir = fresh();
    const link = join(dir, "files");
    symlinkSync("/proc", link);
    const policy = cagePolicy("read_only");
    assert.throws(() => recordingCageFactory(parseDomain([`fs:${link}`]), policy), (err: unknown) => err instanceof KernelRootRefused && REFUSED.test(err.message));
    assert.throws(() => new RecordingCage(parseDomain([`fs:${link}`])), KernelRootRefused);
    symlinkSync("/", join(dir, "top"));
    assert.throws(() => realRoot(join(dir, "top")), /resolves to \/, the whole file system, which no root may be \(CNT-17\)/);
    assert.throws(() => recordingCageFactory(parseDomain([`fs:${join(dir, "top")}`]), policy), KernelRootRefused);
    assert.throws(() => realRoot(join(dir, "top", "sys")), KernelRootRefused);
    assert.throws(() => realRoot(join(dir, "top", "dev", "shm")), KernelRootRefused);
    assert.equal(realRoot("/proc/loadavg"), "/proc/loadavg");
    assert.equal(realRoot("/proc"), "/proc");
    assert.equal(realRoot(dir), dir);
  });

  void it("a root that names no kernel file system resolves exactly as before, on every platform", () => {
    const dir = fresh();
    assert.equal(realRoot(dir), resolveReal(dir));
  });

  void it("a root swapped for a link into /proc after its factory was built reaches nothing there", { skip: ONLY_LINUX }, async () => {
    const dir = fresh();
    const root = join(dir, "files");
    mkdirSync(root);
    const factory = recordingCageFactory(parseDomain([`fs:${root}`]), cagePolicy("read_only"));
    renameSync(root, join(dir, "was"));
    symlinkSync("/proc", root);
    const cage = factory();
    await assert.rejects(() => cage.open(join(root, "self", "environ"), "r"), ContainmentRefusal);
  });
});
