// CSR-WO-3003 R7 (AU-9): a real write-back failure under the audit log. CI's Linux runner makes a small ext4 file
// system (no journal) on a loop device whose backing file sits on a small tmpfs, owned by the runner's user, and names
// the two in CLEARSEAL_WRITEBACK and CLEARSEAL_WRITEBACK_BACKING (.github/workflows/ci.yml). The test fills the tmpfs,
// so the log's next pages cannot reach the loop device's backing file and the log's fsync fails. It then measures
// what a later start would see: a fresh descriptor's fsync reports success, and the log read through the page cache
// differs from the log read past it (O_DIRECT, read by the job's own Python into a page-aligned buffer: Node's buffers
// are not aligned, and the image's dd is not GNU's). Without the mounts (a developer's machine, the deletion runner,
// Windows) the test skips, saying why, and the runner counts it as skipped by name (scripts/declared-skips.mjs).
// journal.test.ts holds the same steps through a fault-injection seam on every platform.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, fsyncSync, mkdtempSync, openSync, readFileSync, rmSync, statfsSync, writeSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { runAudit } from "../../src/audit/cli.ts";
import { auditFromEnv, openAuditStore } from "../../src/audit/config.ts";
import { verifyAudit } from "../../src/audit/verify.ts";
import { auditKit } from "./keys.ts";

const MOUNT = process.platform === "linux" ? process.env["CLEARSEAL_WRITEBACK"] : undefined;
const BACKING = process.platform === "linux" ? process.env["CLEARSEAL_WRITEBACK_BACKING"] : undefined;
const notRun = (): string => `not run: ${process.platform === "linux" ? "CLEARSEAL_WRITEBACK is not set: no loop device over a small tmpfs is mounted for the test here" : `a loop device is Linux's, and this is ${process.platform}`}`;

/** The log as the disk holds it: read with O_DIRECT, past the page cache, into an mmap (page-aligned) buffer. */
const DIRECT = "import mmap,os,sys\nfd=os.open(sys.argv[1],os.O_RDONLY|os.O_DIRECT)\nbuf=mmap.mmap(-1,1<<16)\nout=bytearray()\nwhile True:\n n=os.readv(fd,[buf])\n out+=buf[:n]\n if n<len(buf): break\nsys.stdout.buffer.write(out)\n";
const direct = (path: string): Buffer => execFileSync(process.env["CLEARSEAL_PYTHON"] ?? "python3", ["-I", "-c", DIRECT, path], { env: { PATH: process.env["PATH"] ?? "" }, stdio: ["ignore", "pipe", "pipe"] });
const rows = (bytes: Buffer): number => bytes.toString("utf8").split("\n").filter((l) => l.startsWith("{")).length;
const append = (store: { append: (e: string, f: Record<string, string>) => void }, n: number, from: number): void => {
  for (let i = 0; i < n; i++) store.append("tool-call", { tool: "notes.read", outcome: "ok", args: "a".repeat(64), principal: `p${String(from + i)}` });
};

void describe("CSR-WO-3003 R7: a failed fsync of the log on a real device (AU-9)", () => {
  void it("on a loop device whose backing tmpfs is full, the log's fsync fails, the marker is left beside the anchor, and the next start refuses; the recovery step then cuts what the disk never took", { skip: MOUNT === undefined || BACKING === undefined ? notRun() : false }, async () => {
    const kit = auditKit();
    const dir = mkdtempSync(join(MOUNT ?? "", "au9-"));
    const env = { ...kit.env, AUDIT_LOG: join(dir, "audit.jsonl"), AUDIT_CHECKPOINT_ROWS: "100000" };
    const filler = join(BACKING ?? "", "filler");
    try {
      // A first run: 10 rows, checkpointed at its close, on disk.
      const first = openAuditStore(auditFromEnv(env));
      assert.ok(first !== undefined);
      append(first, 10, 0);
      await first.close();
      // The tmpfs under the loop device fills: no page the log has not yet used can reach the backing file.
      const { bsize, bavail } = statfsSync(BACKING ?? "");
      const f = openSync(filler, "w");
      try {
        for (let left = bavail * bsize; left > 0; ) left -= writeSync(f, Buffer.alloc(Math.min(left, 1 << 20)));
      } catch {
        // Full.
      } finally {
        closeSync(f);
      }
      // A second run writes its audit-resumed row and 60 more (several pages), and its flush fails.
      const second = openAuditStore(auditFromEnv(env));
      assert.ok(second !== undefined);
      append(second, 60, 10);
      let failure = "flushed";
      try {
        second.flush();
      } catch (err) {
        failure = (err as Error).message;
      }
      await second.close();
      const marker = `${kit.anchor}.unsynced`;
      const markerText = existsSync(marker) ? readFileSync(marker, "utf8").trim() : "absent";
      // What a later start would have seen before R7: a fresh descriptor's fsync succeeds, and the cache holds rows the
      // disk does not.
      const fresh = openSync(env.AUDIT_LOG, "r");
      let freshSync = "ok";
      try {
        fsyncSync(fresh);
      } catch (err) {
        freshSync = (err as { code?: string }).code ?? "error";
      } finally {
        closeSync(fresh);
      }
      const cached = rows(readFileSync(env.AUDIT_LOG));
      let onDisk = -1;
      let directError = "";
      try {
        onDisk = rows(direct(env.AUDIT_LOG));
      } catch (err) {
        directError = String((err as { stderr?: Buffer }).stderr ?? err).trim();
      }
      let refused = "started";
      try {
        await openAuditStore(auditFromEnv(env))?.close();
      } catch (err) {
        refused = (err as Error).message;
      }
      // The device takes writes again; the recovery step runs.
      rmSync(filler, { force: true });
      const out: string[] = [];
      const code = runAudit(["recover", "--log", env.AUDIT_LOG, "--anchor", kit.anchor, "--keys", kit.keysFile], (l) => out.push(l), (l) => out.push(l));
      const third = openAuditStore(auditFromEnv(env));
      assert.ok(third !== undefined, "the start after the recovery runs");
      append(third, 1, 100);
      await third.close();
      const final = direct(env.AUDIT_LOG);
      const report = verifyAudit(final, readFileSync(kit.anchor), kit.allowlist);
      console.log(`AUDIT write-back failure on a loop device (${String(bsize)}-byte pages, ${String(bavail)} free before the filler): flush → ${failure}\n  marker ${markerText}; a fresh descriptor's fsync → ${freshSync}; rows through the cache ${String(cached)}, on disk ${onDisk < 0 ? `unread (${directError})` : String(onDisk)}; the next start → ${refused}\n  recover → exit ${String(code)}: ${out.join(" | ")}\n  after the next run, read past the cache: ${String(rows(final))} rows, verify exit ${String(report.exitCode)} ${JSON.stringify(report.findings.map((x) => x.kind))}`);
      assert.match(failure, /an fsync of the audit log failed \((EIO|ENOSPC)/, "the device's failure reaches the store");
      assert.match(markerText, /^\{"count":10,"error":"(EIO|ENOSPC)","seq":71,"start":10\}$/, "the marker names the last signed count, the rows written and the failure");
      assert.equal(freshSync, "ok", "measured: a later descriptor's fsync reports success");
      assert.ok(onDisk >= 0 && onDisk < cached, `measured: the cache holds rows the disk does not ${directError}`);
      assert.match(refused, /failed in an earlier run/, "the next start refuses");
      assert.equal(code, 0, out.join("\n"));
      assert.deepEqual([report.exitCode, report.findings.map((x) => x.kind)], [0, []], "what the disk holds verifies clean");
    } finally {
      rmSync(filler, { force: true });
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
