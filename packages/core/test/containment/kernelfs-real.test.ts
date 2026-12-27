// CSR-WO-3000 R2-2 (containment/RULES.md CNT-18): the kernel's own file systems reached through mounts below a root
// that names none of /proc, /sys or /dev, on real mounts. A bind mount of /proc, a link to it, procfs mounted below the
// root, a bind mount of /sys, and a root that is itself the bind mount: each open and listing is refused, as the
// descriptor's statfs says.
//
// A user cannot make these mounts: the CI job makes them as root in a private mount namespace (sudo, `.github/workflows/
// ci.yml`), sets CLEARSEAL_KERNELFS_ROOT to the root holding them and runs this file as the runner's own user. Skipped
// elsewhere, as declared (scripts/declared-skips.mjs).

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { after, describe, it } from "node:test";

import { ContainmentRefusal, RecordingCage } from "../../src/containment/cage.ts";
import { parseDomain } from "../../src/containment/domain.ts";

const REPO = join(import.meta.dirname, "..", "..", "..", "..");
const ROOT = process.env["CLEARSEAL_KERNELFS_ROOT"];
const PREPARED = process.platform === "linux" && ROOT !== undefined ? false : "not run: needs kernel file systems mounted below a root (CLEARSEAL_KERNELFS_ROOT, set by the CI job that mounts them)";
const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

void describe("CNT-18, R2-2 (CSR-WO-3000): kernel file systems mounted below a root, on real mounts", () => {
  void it("the CI job makes the mounts in a private mount namespace and requires this test to run there, as the runner's user", () => {
    const ci = readFileSync(join(REPO, ".github", "workflows", "ci.yml"), "utf8");
    const step = ci.split("\n").find((l) => l.includes("CLEARSEAL_KERNELFS_ROOT=")) ?? "";
    assert.match(step, /^\s+sudo -n unshare --mount --propagation private -- sh -euc '/);
    assert.match(step, /mount --bind \/proc "\$r\/bind"; mount -t proc proc "\$r\/proc"; mount --bind \/sys "\$r\/sys"; mount -t mqueue mqueue "\$r\/mq"; ln -s bind "\$r\/link"; exec sudo -n -u "\$1" -- /);
    assert.match(step, / CLEARSEAL_MUST_RUN=packages\/core\/test\/containment\/kernelfs-real\.test\.ts node scripts\/test\.mjs packages\/core\/test\/containment\/kernelfs-real\.test\.ts' unshare "\$\(id -un\)"/);
  });

  void it("an open and a listing through a bind mount of /proc, a link to it, procfs below the root, and a bind mount of /sys are refused", { skip: PREPARED }, async () => {
    const root = ROOT ?? "";
    assert.notEqual(process.getuid?.(), 0, "run as the runner's user");
    const mounts = readFileSync("/proc/self/mounts", "utf8");
    for (const at of ["bind", "proc", "sys"]) assert.ok(mounts.split("\n").some((l) => l.split(" ")[1] === join(root, at)), `${at} is not mounted: ${mounts}`);
    const refused: unknown[] = [];
    const cage = new RecordingCage(parseDomain([`fs:${root}`]), undefined, undefined, (reach) => refused.push(reach));
    for (const file of ["bind/self/status", "bind/self/environ", "link/self/status", "proc/self/status", "proc/self/environ", "sys/devices/system/cpu/online"]) {
      await assert.rejects(() => cage.open(join(root, file), "r"), ContainmentRefusal, file);
    }
    for (const dir of ["bind/self", "link/self", "proc/self", "sys/devices"]) {
      await assert.rejects(() => cage.list(join(root, dir)), ContainmentRefusal, dir);
    }
    assert.equal(refused.length, 10);
    // A root that is the bind mount itself: its real path is not under /proc, so CNT-17 lets it start; CNT-18 refuses.
    const bound = new RecordingCage(parseDomain([`fs:${join(root, "bind")}`]));
    await assert.rejects(() => bound.open(join(root, "bind", "self", "status"), "r"), ContainmentRefusal);
    // The control: a file on the runner's own disk answers.
    const plain = mkdtempSync(join(tmpdir(), "clearseal-kernelfs-"));
    made.push(plain);
    writeFileSync(join(plain, "f.txt"), "data\n");
    const ordinary = new RecordingCage(parseDomain([`fs:${plain}`]));
    await (await ordinary.open(join(plain, "f.txt"), "r")).close();
    assert.deepEqual(await ordinary.list(plain), ["f.txt"]);
  });

  void it("red-proof (CSR-WO-3006 L3, CNT-20): a create, an append, an exclusive create and a replace in a mounted mqueue below the root are refused before the open, and leave no entry", { skip: PREPARED }, async () => {
    const root = ROOT ?? "";
    assert.notEqual(process.getuid?.(), 0, "run as the runner's user");
    const mq = join(root, "mq");
    const mounts = readFileSync("/proc/self/mounts", "utf8");
    assert.ok(mounts.split("\n").some((l) => l.split(" ")[1] === mq && l.split(" ")[2] === "mqueue"), `mqueue is not mounted at ${mq}: ${mounts}`);
    const before = readdirSync(mq).sort();
    const cage = new RecordingCage(parseDomain([`fs:${root}`]));
    try {
      for (const mode of ["w", "a", "wx"]) await assert.rejects(() => cage.open(join(mq, `clearseal-${mode}`), mode), ContainmentRefusal, mode);
      await assert.rejects(() => cage.replace(join(mq, "clearseal-replace"), new TextEncoder().encode("x")), ContainmentRefusal);
      assert.deepEqual(readdirSync(mq).sort(), before, "no queue was made");
    } finally {
      for (const name of readdirSync(mq)) if (!before.includes(name)) rmSync(join(mq, name), { force: true });
    }
  });
});
