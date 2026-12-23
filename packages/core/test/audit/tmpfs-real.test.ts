// CSR-WO-3003 R5 (AU-20): a log row the disk cuts inside a multi-byte character, on a real small tmpfs. CI's Linux
// runner mounts one for the runner's user and names it in CLEARSEAL_TMPFS (.github/workflows/ci.yml); the test fills
// it to one page, so the kernel takes the row's first page and refuses the rest (ENOSPC). Without it (a developer's
// machine, the deletion runner, Windows) the test skips, saying why, and the runner counts it as skipped by name
// (scripts/test.mjs DECLARED_SKIPS). journal.test.ts holds the same case through a seam and a file-size limit.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import process from "node:process";

import { verifyAudit } from "../../src/audit/verify.ts";
import { auditKit } from "./keys.ts";

const TMPFS = process.platform === "linux" ? process.env["CLEARSEAL_TMPFS"] : undefined;
/** Why the test did not run (a skip the runner counts by name). */
const notRun = (): string => `not run: ${process.platform === "linux" ? "CLEARSEAL_TMPFS is not set: no small tmpfs is mounted for the test here" : `a tmpfs is Linux's, and this is ${process.platform}`}`;

void describe("CSR-WO-3003 R5: a row the disk cuts inside a character, on a real small tmpfs (AU-20)", () => {
  void it("on a small tmpfs the log fills, a row the disk cuts inside a character reads as a torn final line (exit 3)", { skip: TMPFS === undefined ? notRun() : false }, () => {
    const dir = mkdtempSync(join(TMPFS ?? "", "au20-"));
    try {
      const { bsize, bavail } = statfsSync(dir);
      // One page left for the log; the row is longer than a page, so it is cut at the page's end.
      writeFileSync(join(dir, "filler"), Buffer.alloc((bavail - 1) * bsize));
      const kit = auditKit();
      const log = join(dir, "audit.jsonl");
      const count = 2040;
      const said = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL("./log-fsize.ts", import.meta.url)), log, String(count)], { encoding: "utf8" })) as string;
      const bytes = readFileSync(log);
      const report = verifyAudit(bytes, "", kit.allowlist);
      console.log(`AUDIT a log row on a full tmpfs (${String(bsize)}-byte pages, ${String(bavail)} free): ${said}; ${String(bytes.length)} bytes, the last 0x${(bytes.at(-1) ?? 0).toString(16)}; verify exit ${String(report.exitCode)} ${JSON.stringify(report.findings.map((f) => f.kind))}`);
      assert.equal(said, "ENOSPC");
      assert.equal(bytes.length, bsize, "the disk took one page of the row");
      assert.ok(bytes.at(-1) === 0xc3 && !bytes.includes(0x0a), "the one row ends inside a character (after its first byte), with no newline");
      assert.deepEqual([report.exitCode, report.findings.map((f) => f.kind)], [3, ["torn-final-line"]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
