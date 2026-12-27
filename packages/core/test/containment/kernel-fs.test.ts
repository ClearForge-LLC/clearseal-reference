// CSR-WO-3000 R2-1, R2-2 (containment/RULES.md CNT-1, CNT-18), Linux's.
// R2-1: a second open of a /proc/<pid>/net file makes the kernel name the first descriptor "... (deleted)", though it is
// live; on procfs, by the descriptor's file system type, the cage judges it by device and inode against the real path
// resolved before the open, so overlapping opens, and another process opening the same file, refuse nothing.
// R2-2: a file held on one of the kernel's own file systems is refused unless the root holding it names /proc, /sys or
// /dev, wherever that file system is mounted: the type comes from statfs of the descriptor, through the cage's effects.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { open as openFile } from "node:fs/promises";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { after, describe, it } from "node:test";

import { type CageEffects, ContainmentRefusal, RecordingCage, recordingCageFactory } from "../../src/containment/cage.ts";
import { parseDomain } from "../../src/containment/domain.ts";
import type { PinnableTool } from "../../src/pinning/manifest.ts";
import { DEFAULT_RATE_LIMIT } from "../../src/rate-limit/limiter.ts";
import { DEFAULT_LIMITS } from "../../src/transport/config.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { startTransport } from "../../src/transport/server.ts";
import { pinForTest } from "../fixtures/pin.ts";
import { ONLY_LINUX } from "../fixtures/platform.ts";
import { tag } from "../fixtures/tools.ts";
import { modern, TestBearerVerifier } from "../transport/helpers.ts";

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

/** Effects whose first `misses` opens of `asked` open `other` instead, as if the file resolved before the open had moved
 *  (a pid reused, an inode the kernel evicted and made anew); `opens` counts the opens of `asked`. */
function moving(asked: string, other: string, misses: number, type: () => number = () => PROC): { effects: CageEffects; opens: () => number } {
  let opens = 0;
  return {
    effects: {
      ...typed(type),
      open: (p, f) => {
        if (p !== asked) return openFile(p, f);
        opens += 1;
        return openFile(opens <= misses ? other : p, f);
      },
    },
    opens: () => opens,
  };
}

const retriedOf = (cage: RecordingCage): number => cage.reached().filter((r) => r.retried === true && r.allowed).length;

void describe("CNT-19 (CSR-WO-3006 L1): a file on procfs that moved between its resolve and its open is tried once more", () => {
  void it("red-proof: a stubbed eviction passes on the retry, marked retried, after one more open; with no retry it was refused", { skip: ONLY_LINUX }, async () => {
    const refused: unknown[] = [];
    const { effects, opens } = moving("/proc/self/net/dev", "/proc/self/net/udp", 1);
    const cage = new RecordingCage(parseDomain(["fs:/proc/self/net"]), effects, undefined, (reach) => refused.push(reach));
    const handle = await cage.open("/proc/self/net/dev", "r");
    const text = Buffer.alloc(64);
    await handle.read(text, 0, 64, null);
    await handle.close();
    assert.match(text.toString("latin1"), /^Inter-/, "the retry holds net/dev itself");
    assert.equal(opens(), 2, "one open, and one retry");
    assert.equal(retriedOf(cage), 1);
    assert.equal(cage.reached().filter((r) => r.allowed).length, 2, "the open's admission and its retry: the retry's admission records no second row");
    assert.deepEqual(refused, []);
  });

  void it("a persistent swap, and another process's entry, are refused after one retry, never a second", { skip: ONLY_LINUX }, async () => {
    const swap = moving("/proc/self/net/dev", "/proc/self/net/udp", Number.POSITIVE_INFINITY);
    const cage = new RecordingCage(parseDomain(["fs:/proc/self/net"]), swap.effects);
    await assert.rejects(() => cage.open("/proc/self/net/dev", "r"), ContainmentRefusal);
    assert.equal(swap.opens(), 2);
    assert.equal(retriedOf(cage), 0);
    const other = spawn(process.execPath, ["-e", "setTimeout(() => undefined, 30000)"], { stdio: "ignore" });
    try {
      const theirs = moving("/proc/self/status", `/proc/${String(other.pid)}/status`, Number.POSITIVE_INFINITY);
      const caged = new RecordingCage(parseDomain(["fs:/proc/self"]), theirs.effects);
      await assert.rejects(() => caged.open("/proc/self/status", "r"), ContainmentRefusal);
      assert.equal(theirs.opens(), 2);
      assert.equal(retriedOf(caged), 0);
    } finally {
      other.kill("SIGKILL");
    }
  });

  void it("the retry runs every check again: on procfs under a root that names no kernel file system CNT-18 refuses it; the same retry on ext4 answers", { skip: ONLY_LINUX }, async () => {
    const root = fixture();
    const asked = join(root, "f.txt");
    const refusedRetry = moving(asked, join(root, "sub", "g.txt"), 1);
    const cage = new RecordingCage(parseDomain([`fs:${root}`]), refusedRetry.effects);
    await assert.rejects(() => cage.open(asked, "r"), ContainmentRefusal);
    assert.equal(refusedRetry.opens(), 2, "retried, and the retry refused");
    let statfs = 0;
    const answered = moving(asked, join(root, "sub", "g.txt"), 1, () => (++statfs === 1 ? PROC : EXT4));
    const control = new RecordingCage(parseDomain([`fs:${root}`]), answered.effects);
    await (await control.open(asked, "r")).close();
    assert.equal(retriedOf(control), 1);
  });

  void it("red-proof: a retry runs the checks before its open again: a leaf made a link after the first open is refused before any second open", { skip: ONLY_LINUX }, async () => {
    const root = fixture();
    const asked = join(root, "f.txt");
    const swap = moving(asked, join(root, "sub", "g.txt"), 1);
    // After the first open, the leaf becomes a link to a file inside the root.
    const effects: CageEffects = { ...swap.effects, open: async (p, f) => {
      const h = await swap.effects.open(p, f);
      if (p === asked && swap.opens() === 1) {
        unlinkSync(asked);
        symlinkSync(join(root, "sub", "g.txt"), asked);
      }
      return h;
    } };
    const cage = new RecordingCage(parseDomain([`fs:${root}`]), effects);
    await assert.rejects(() => cage.open(asked, "r"), ContainmentRefusal);
    assert.equal(swap.opens(), 1, "the retry was refused before its open");
    assert.equal(cage.reached().filter((r) => r.allowed).length, 1, "one allowed reach, the first attempt's");
  });

  void it("an open that creates is never retried: the moved descriptor is refused at once", { skip: ONLY_LINUX }, async () => {
    const root = fixture();
    // A file that exists, so there is a resolve before the open to differ from.
    const asked = join(root, "f.txt");
    // The directory it would create in reads ext4 (CNT-20's check, first in each attempt); the descriptor procfs. Every
    // attempt reads ext4 for its directory, so a retry would reach its second open rather than CNT-20's refusal.
    let statfs = 0;
    const { effects, opens } = moving(asked, join(root, "sub", "g.txt"), Number.POSITIVE_INFINITY, () => (++statfs % 2 === 1 ? EXT4 : PROC));
    const cage = new RecordingCage(parseDomain([`fs:${root}`]), effects);
    await assert.rejects(() => cage.open(asked, "w"), ContainmentRefusal);
    assert.equal(opens(), 1);
  });

  void it("a retried open is counted in the call's cage-retried row, and the call answers", { skip: ONLY_LINUX }, async () => {
    const audits: string[] = [];
    const { effects } = moving("/proc/self/net/dev", "/proc/self/net/udp", 1);
    const tool = { name: "net_dev", description: "Reads net/dev.", inputSchema: { type: "object", additionalProperties: true }, capability: tag("net_dev", { containment_domain: ["fs:/proc/self/net"] }), handler: async (_a: unknown, ctx: { cage: RecordingCage }) => {
      await (await ctx.cage.open("/proc/self/net/dev", "r")).close();
      return { content: [{ type: "text" as const, text: "read" }] };
    } } as unknown as PinnableTool;
    const t = await startTransport({
      registry: pinForTest([tool], compileSchema, DEFAULT_LIMITS, true, { cageFor: (d, p) => recordingCageFactory(d, p, effects) }),
      serverInfo: { name: "x", version: "0" },
      verifier: new TestBearerVerifier(),
      requestStateKey: randomBytes(32),
      config: { limits: DEFAULT_LIMITS },
      rateLimit: DEFAULT_RATE_LIMIT,
      audit: (e, f) => audits.push(`${e} ${JSON.stringify(f)}`),
    });
    let status: number;
    try {
      status = (await modern(t, "tools/call", { name: "net_dev", arguments: {} })).status;
    } finally {
      await t.close();
    }
    assert.equal(status, 200);
    const rows = audits.filter((a) => /^(cage-retried|tool-call|containment-refused) /.test(a)).map((a) => {
      const f = JSON.parse(a.slice(a.indexOf(" ") + 1)) as Record<string, string | number | undefined>;
      return `${a.slice(0, a.indexOf(" "))} ${String(f["tool"])} ${String(f["kind"] ?? f["outcome"])}${f["count"] === undefined ? "" : ` ${String(f["count"])}`}`;
    });
    assert.deepEqual(rows, ["cage-retried net_dev fs 1", "tool-call net_dev ok"]);
  });
});

const MQUEUE = 0x19800202;

/** `typed`'s effects, counting the opens they are asked for. */
function counted(type: (path: string) => number): { effects: CageEffects; opens: () => number } {
  let opens = 0;
  return {
    effects: {
      ...typed(type),
      open: (p, f) => {
        opens += 1;
        return openFile(p, f);
      },
    },
    opens: () => opens,
  };
}

void describe("CNT-20 (CSR-WO-3006 L3): a create is judged by the directory it would be made in, before the open", () => {
  void it("red-proof: a create, an append, an exclusive create and a replace in a directory on mqueue are refused before any open, and leave no entry", { skip: ONLY_LINUX }, async () => {
    const root = fixture();
    const { effects, opens } = counted(() => MQUEUE);
    const cage = new RecordingCage(parseDomain([`fs:${root}`]), effects);
    for (const mode of ["w", "a", "wx"]) await assert.rejects(() => cage.open(join(root, `new-${mode}.txt`), mode), ContainmentRefusal, mode);
    await assert.rejects(() => cage.replace(join(root, "f.txt"), new TextEncoder().encode("new\n")), ContainmentRefusal);
    assert.equal(opens(), 0, "nothing was opened");
    assert.deepEqual(readdirSync(root).sort(), ["f.txt", "sub"], "no entry was made");
    assert.equal(readFileSync(join(root, "f.txt"), "utf8"), "data\n");
  });


  void it("red-proof (CSR-WO-3006 R1): a replace whose temporary file's open wins CNT-20's window, its directory ext4 at the check and mqueue after the open, is refused and leaves no temporary file", { skip: ONLY_LINUX }, async () => {
    const root = fixture();
    let statfs = 0;
    const { effects, opens } = counted(() => (++statfs === 1 ? EXT4 : MQUEUE));
    const cage = new RecordingCage(parseDomain([`fs:${root}`]), effects);
    await assert.rejects(() => cage.replace(join(root, "f.txt"), new TextEncoder().encode("new\n")), ContainmentRefusal);
    assert.equal(opens(), 1, "the temporary file was opened, past CNT-20's check");
    assert.deepEqual(readdirSync(root).sort(), ["f.txt", "sub"], "no temporary file is left");
    assert.equal(readFileSync(join(root, "f.txt"), "utf8"), "data\n");
  });

  void it("CSR-WO-3006 L3 (CNT-20, CNT-17): a root that names one procfs file still opens it to append; the file beside it stays refused", { skip: ONLY_LINUX }, async () => {
    const cage = new RecordingCage(parseDomain(["fs:/proc/self/comm"]));
    const appended = await cage.open("/proc/self/comm", "a").then(async (h) => { await h.close(); return "opened"; }, (e: unknown) => `refused: ${String(e)}`);
    assert.equal(appended, "opened");
    await assert.rejects(() => cage.open("/proc/self/environ", "a"), ContainmentRefusal);
  });
  void it("on ext4 the same creates answer; a directory that is not there is left to the open's own error; a type that cannot be read refuses before the open", { skip: ONLY_LINUX }, async () => {
    const root = fixture();
    const cage = new RecordingCage(parseDomain([`fs:${root}`]), typed(() => EXT4));
    await (await cage.open(join(root, "new.txt"), "w")).close();
    await cage.replace(join(root, "f.txt"), new TextEncoder().encode("new\n"));
    assert.equal(readFileSync(join(root, "f.txt"), "utf8"), "new\n");
    await assert.rejects(() => cage.open(join(root, "absent", "x.txt"), "w"), (err: unknown) => (err as { code?: unknown }).code === "ENOENT" && !(err instanceof ContainmentRefusal));
    const { effects, opens } = counted(() => {
      throw Object.assign(new Error("statfs failed"), { code: "EIO" });
    });
    await assert.rejects(() => new RecordingCage(parseDomain([`fs:${root}`]), effects).open(join(root, "other.txt"), "w"), ContainmentRefusal);
    assert.equal(opens(), 0);
    assert.equal(existsSync(join(root, "other.txt")), false);
  });
});

/** CSR-WO-3006 I3: each pseudo file system added to CNT-18's list, by the kernel's magic number. */
const ADDED_KERNEL_FS: readonly [string, number][] = [
  ["hugetlbfs", 0x958458f6],
  ["autofs", 0x0187],
  ["rpc_pipefs", 0x67596969],
  ["nfsd", 0x6e667364],
  ["binderfs", 0x6c6f6f70],
  ["xenfs", 0xabba1974],
  ["openpromfs", 0x9fa1],
  // CSR-WO-3006 R1.
  ["pidfs", 0x50494446],
  ["dlmfs", 0x76a9f425],
  ["ipathfs", 0x726a77],
];

void describe("CNT-18, I3 (CSR-WO-3006): the rest of the pseudo file systems a host can mount", () => {
  for (const [name, magic] of ADDED_KERNEL_FS) {
    void it(`${name} (0x${magic.toString(16)}): an open and a listing under a root that names no kernel file system are refused`, { skip: ONLY_LINUX }, async () => {
      const root = fixture();
      const cage = new RecordingCage(parseDomain([`fs:${root}`]), typed(() => magic));
      await assert.rejects(() => cage.open(join(root, "f.txt"), "r"), ContainmentRefusal);
      await assert.rejects(() => cage.list(join(root, "sub")), ContainmentRefusal);
    });
  }
});
