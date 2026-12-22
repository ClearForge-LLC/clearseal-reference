// CSR-WO-3003 R7 (AU-9): a real write-back failure under the audit log. CI's Linux runner makes a small ext4 file
// system (no journal) on a device-mapper device over a loop device, owned by the runner's user, and names it in
// CLEARSEAL_WRITEBACK, with two scripts in CLEARSEAL_WRITEBACK_FAIL and CLEARSEAL_WRITEBACK_MEND that switch the device
// to the error table (every request fails) and back (.github/workflows/ci.yml). The test fails the device under a run,
// so the log's fsync fails, then makes it whole and measures what a later start would see: a fresh descriptor's fsync
// reports success, and the log read through the page cache differs from the log read past it (O_DIRECT, read by the
// job's own Python into a page-aligned buffer: Node's buffers are not aligned, and the image's dd is not GNU's).
// Without the device (a developer's machine, the deletion runner, Windows) the test skips, saying why, and the runner
// counts it as skipped by name (scripts/declared-skips.mjs). journal.test.ts holds the same steps through a
// fault-injection seam on every platform.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, fsyncSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import process from "node:process";

import { runAudit } from "../../src/audit/cli.ts";
import { auditFromEnv, openAuditStore } from "../../src/audit/config.ts";
import { verifyAudit } from "../../src/audit/verify.ts";
import { auditKit } from "./keys.ts";

const MOUNT = process.platform === "linux" ? process.env["CLEARSEAL_WRITEBACK"] : undefined;
const FAIL = process.platform === "linux" ? process.env["CLEARSEAL_WRITEBACK_FAIL"] : undefined;
const MEND = process.platform === "linux" ? process.env["CLEARSEAL_WRITEBACK_MEND"] : undefined;
const notRun = (): string => `not run: ${process.platform === "linux" ? "CLEARSEAL_WRITEBACK is not set: no device that can be made to fail is mounted for the test here" : `a device-mapper device is Linux's, and this is ${process.platform}`}`;

/** The log as the disk holds it: read with O_DIRECT, past the page cache, into an mmap (page-aligned) buffer. */
const DIRECT = "import mmap,os,sys\nfd=os.open(sys.argv[1],os.O_RDONLY|os.O_DIRECT)\nbuf=mmap.mmap(-1,1<<16)\nout=bytearray()\nwhile True:\n n=os.readv(fd,[buf])\n out+=buf[:n]\n if n==0: break\nsys.stdout.buffer.write(out)\n";
const direct = (path: string): Buffer => execFileSync(process.env["CLEARSEAL_PYTHON"] ?? "python3", ["-I", "-c", DIRECT, path], { env: { PATH: process.env["PATH"] ?? "" }, stdio: ["ignore", "pipe", "pipe"] });
const rows = (bytes: Buffer): number => bytes.toString("utf8").split("\n").filter((l) => l.startsWith("{")).length;
const append = (store: { append: (e: string, f: Record<string, string>) => void }, n: number, from: number): void => {
  for (let i = 0; i < n; i++) store.append("tool-call", { tool: "notes.read", outcome: "ok", args: "a".repeat(64), principal: `p${String(from + i)}` });
};
/** Runs one of the job's device scripts: the device fails every request, or is whole again. */
const device = (script: string | undefined): void => {
  execFileSync(script ?? "", [], { stdio: ["ignore", "pipe", "pipe"] });
};

void describe("CSR-WO-3003 R7: a failed fsync of the log on a real device (AU-9)", () => {
  void it("on a device that fails every write, the log's fsync fails, the marker beside the log cannot be synced either and the failure says so, and the next start refuses; the recovery step then cuts what the disk never took", { skip: MOUNT === undefined || FAIL === undefined || MEND === undefined ? notRun() : false }, async () => {
    const kit = auditKit();
    const dir = mkdtempSync(join(MOUNT ?? "", "au9-"));
    const env = { ...kit.env, AUDIT_LOG: join(dir, "audit.jsonl"), AUDIT_CHECKPOINT_ROWS: "100000" };
    let failed = false;
    try {
      // A first run: 10 rows, checkpointed at its close, on disk.
      const first = openAuditStore(auditFromEnv(env));
      assert.ok(first !== undefined);
      append(first, 10, 0);
      await first.close();
      // A second run starts (its audit-resumed row), the device then fails every request, and the run writes 60 rows
      // (several pages): its flush fails.
      const second = openAuditStore(auditFromEnv(env));
      assert.ok(second !== undefined);
      device(FAIL);
      failed = true;
      append(second, 60, 10);
      let failure = "flushed";
      try {
        second.flush();
      } catch (err) {
        failure = (err as Error).message;
      }
      await second.close();
      // The device is whole again: what would a later start see?
      device(MEND);
      failed = false;
      const marker = `${env.AUDIT_LOG}.unsynced`;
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
      // The recovery step runs.
      const out: string[] = [];
      const code = runAudit(["recover", "--log", env.AUDIT_LOG, "--anchor", kit.anchor, "--keys", kit.keysFile], (l) => out.push(l), (l) => out.push(l));
      const third = openAuditStore(auditFromEnv(env));
      assert.ok(third !== undefined, "the start after the recovery runs");
      append(third, 1, 100);
      await third.close();
      const final = direct(env.AUDIT_LOG);
      const report = verifyAudit(final, readFileSync(kit.anchor), kit.allowlist);
      console.log(`AUDIT write-back failure on a device-mapper error table: flush → ${failure}\n  marker ${markerText}; a fresh descriptor's fsync → ${freshSync}; rows through the cache ${String(cached)}, on disk ${onDisk < 0 ? `unread (${directError})` : String(onDisk)}; the next start → ${refused}\n  recover → exit ${String(code)}: ${out.join(" | ")}\n  after the next run, read past the cache: ${String(rows(final))} rows, verify exit ${String(report.exitCode)} ${JSON.stringify(report.findings.map((x) => x.kind))}`);
      assert.match(failure, /an fsync of the audit log failed \((EIO|ENOSPC)/, "the device's failure reaches the store");
      // R8: the marker sits beside the log, on the same failing device, so its own fsync fails and the error says so.
      assert.match(failure, /the marker that tells the next start could not be written either \((EIO|ENOSPC)\)/, "the unsynced marker's failure reaches the store too");
      assert.match(markerText, /^\{"count":10,"error":"(EIO|ENOSPC)","seq":71,"start":10\}$/, "the marker names the last signed count, the rows written and the failure");
      assert.equal(freshSync, "ok", "measured: a later descriptor's fsync reports success");
      assert.ok(onDisk >= 0 && onDisk < cached, `measured: the cache holds rows the disk does not ${directError}`);
      assert.match(refused, /failed in an earlier run/, "the next start refuses");
      assert.equal(code, 0, out.join("\n"));
      assert.deepEqual([report.exitCode, report.findings.map((x) => x.kind)], [0, []], "what the disk holds verifies clean");
    } finally {
      if (failed) device(MEND);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
