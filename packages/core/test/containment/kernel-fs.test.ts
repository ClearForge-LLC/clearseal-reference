// CSR-WO-3000 R2-1, R2-2 (containment/RULES.md CNT-1, CNT-18), Linux's.
// R2-1: a second open of a /proc/<pid>/net file makes the kernel name the first descriptor "... (deleted)", though it is
// live; on procfs, by the descriptor's file system type, the cage judges it by device and inode against the real path
// resolved before the open, so overlapping opens, and another process opening the same file, refuse nothing.
// R2-2: a file held on one of the kernel's own file systems is refused unless the root holding it names /proc, /sys or
// /dev, wherever that file system is mounted: the type comes from statfs of the descriptor, through the cage's effects.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { open as openFile } from "node:fs/promises";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { after, describe, it } from "node:test";

import { type CageEffects, ContainmentRefusal, RecordingCage } from "../../src/containment/cage.ts";
import { parseDomain } from "../../src/containment/domain.ts";
import { ONLY_LINUX } from "../fixtures/platform.ts";

const PROC = 0x9fa0;
const SYSFS = 0x62656572;
const EXT4 = 0xef53;
const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A root holding `f.txt` and `sub/g.txt`. */
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "clearseal-kernel-fs-"));
  made.push(root);
  writeFileSync(join(root, "f.txt"), "data\n");
  mkdirSync(join(root, "sub"));
  writeFileSync(join(root, "sub", "g.txt"), "data\n");
  return root;
}

/** Node's own open, with every file reported as being on `type`. */
const typed = (type: (path: string) => number): CageEffects => ({
  open: (p, f) => openFile(p, f),
  connect: () => Promise.reject(new Error("no network here")),
  service: () => Promise.resolve(new Socket()),
  fsType: type,
});

const NETS = ["/proc/self/net/dev", "/proc/self/net/udp", "/proc/self/net/tcp"];

/** Whether the quirk reproduces on this kernel, by raw opens: the first descriptor's name after a second open. Printed by
 *  each R2-1 test, so a row that stays green on a kernel without it says why. */
async function quirk(): Promise<string> {
  const first = await openFile("/proc/self/net/dev", "r");
  await (await openFile("/proc/self/net/dev", "r")).close();
  const name = readlinkSync(`/proc/self/fd/${String(first.fd)}`);
  await first.close();
  console.log(`R2-1: after a second open the kernel names the first descriptor ${name}`);
  return name;
}

void describe("CNT-1, R2-1 (CSR-WO-3000): a live procfs descriptor the kernel names deleted is judged by device and inode", () => {
  void it("overlapping opens of the same /proc/<pid>/net files each answer, none refused", { skip: ONLY_LINUX }, async () => {
    const refused: unknown[] = [];
    const cage = new RecordingCage(parseDomain(["fs:/proc/self/net"]), undefined, undefined, (reach) => refused.push(reach));
    await quirk();
    for (let round = 0; round < 20; round++) {
      const opened = await Promise.allSettled([...NETS, ...NETS].map((p) => cage.open(p, "r")));
      for (const o of opened) if (o.status === "fulfilled") await o.value.close();
      const failed = opened.flatMap((o) => (o.status === "rejected" ? [String(o.reason)] : []));
      assert.deepEqual(failed, [], `round ${String(round)}`);
    }
    assert.deepEqual(refused, []);
  });

  void it("another process opening this process's /proc/<pid>/net files in a loop refuses none of the cage's opens", { skip: ONLY_LINUX }, async () => {
    const files = NETS.map((p) => p.replace("/proc/self/", `/proc/${String(process.pid)}/`));
    const loop = `const fs=require("node:fs");const f=${JSON.stringify(files)};for(;;){for(const p of f){try{fs.closeSync(fs.openSync(p,"r"))}catch{}}}`;
    const opener = spawn(process.execPath, ["-e", loop], { stdio: "ignore" });
    try {
      await quirk();
      const cage = new RecordingCage(parseDomain(["fs:/proc/self/net"]));
      const failed: string[] = [];
      for (let i = 0; i < 300; i++) {
        try {
          const handle = await cage.open(NETS[i % NETS.length] ?? "/proc/self/net/dev", "r");
          await handle.read(Buffer.alloc(256), 0, 256, null);
          await handle.close();
        } catch (err) {
          failed.push(String(err));
        }
      }
      assert.deepEqual(failed.slice(0, 3), [], `${String(failed.length)} of 300 opens failed`);
    } finally {
      opener.kill("SIGKILL");
    }
  });

  void it("off procfs a descriptor the kernel names deleted is still refused (CNT-1); on procfs one that is not the file resolved before the open is refused", { skip: ONLY_LINUX }, async () => {
    const root = fixture();
    const gone: CageEffects = {
      ...typed(() => EXT4),
      open: async (p, f) => {
        const handle = await openFile(p, f);
        rmSync(p);
        return handle;
      },
    };
    await assert.rejects(() => new RecordingCage(parseDomain([`fs:${root}`]), gone).open(join(root, "f.txt"), "r"), ContainmentRefusal);
    // Asked for net/dev, the open hands back a live net/udp descriptor the kernel names deleted (a second open of it
    // made it so): the root names /proc and it is procfs, but it is not the file resolved before the open.
    const swapped: CageEffects = {
      ...typed(() => PROC),
      open: async (_p, f) => {
        const first = await openFile("/proc/self/net/udp", f);
        await (await openFile("/proc/self/net/udp", f)).close();
        return first;
      },
    };
    const cage = new RecordingCage(parseDomain(["fs:/proc/self/net"]), swapped);
    const probe = await swapped.open("/proc/self/net/dev", 0);
    const named = readlinkSync(`/proc/self/fd/${String(probe.fd)}`);
    await probe.close();
    assert.ok(named.endsWith(" (deleted)"), `the kernel names the first descriptor ${named}: the quirk did not reproduce here`);
    await assert.rejects(() => cage.open("/proc/self/net/dev", "r"), ContainmentRefusal);
  });
});

void describe("CNT-18, R2-2 (CSR-WO-3000): a file on a kernel file system is refused under a root that does not name one", () => {
  void it("an open and a listing on procfs or sysfs under a root that names neither are refused; on ext4 they answer", { skip: ONLY_LINUX }, async () => {
    const root = fixture();
    for (const type of [PROC, SYSFS]) {
      const refused: unknown[] = [];
      const cage = new RecordingCage(parseDomain([`fs:${root}`]), typed(() => type), undefined, (reach) => refused.push(reach));
      await assert.rejects(() => cage.open(join(root, "f.txt"), "r"), ContainmentRefusal, `0x${type.toString(16)}`);
      await assert.rejects(() => cage.list(join(root, "sub")), ContainmentRefusal, `0x${type.toString(16)}`);
      assert.equal(refused.length, 2);
    }
    const cage = new RecordingCage(parseDomain([`fs:${root}`]), typed(() => EXT4));
    await (await cage.open(join(root, "f.txt"), "r")).close();
    assert.deepEqual(await cage.list(join(root, "sub")), ["g.txt"]);
  });

  void it("the root holding the file is judged, not another root that names /proc; a type that cannot be read refuses", { skip: ONLY_LINUX }, async () => {
    const root = fixture();
    // In the domain's own order, whichever side of /proc the temporary directory sorts on.
    const both = parseDomain(["fs:/proc/self/net", `fs:${root}`].sort());
    // A procfs file under the root naming /proc answers; one under the other root does not.
    const cage = new RecordingCage(both, typed(() => PROC));
    await (await cage.open("/proc/self/net/dev", "r")).close();
    await assert.rejects(() => cage.open(join(root, "f.txt"), "r"), ContainmentRefusal);
    const unreadable = new RecordingCage(parseDomain([`fs:${root}`]), typed(() => {
      throw Object.assign(new Error("statfs failed"), { code: "EIO" });
    }));
    await assert.rejects(() => unreadable.open(join(root, "f.txt"), "r"), ContainmentRefusal);
    await assert.rejects(() => unreadable.list(join(root, "sub")), ContainmentRefusal);
    // A root spelled under /proc that resolves outside it exempts nothing: /proc/self/root names / for this process.
    const spelled = new RecordingCage(parseDomain([`fs:/proc/self/root${root}`]), typed(() => PROC));
    await assert.rejects(() => spelled.open(join(root, "f.txt"), "r"), ContainmentRefusal);
  });
});
