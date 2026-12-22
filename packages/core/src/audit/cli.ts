// The operator's audit command (CSR-WO-2002 §1.4), beside `pin` and the same shape:
//
//   npm run audit -- verify --log <file> --anchor <file> --keys <allowlist.json>
//   npm run audit -- verify --log <file> --anchor-journal <export> --keys <allowlist.json>
//
//   npm run audit -- recover --log <file> (--anchor <file> | --anchor-journal <export>) --keys <allowlist.json>
//
// `recover` is the step after a failed fsync of the log (AU-9, R7; recover.ts): exit 0 when it cut and recorded, 1
// when the log does not verify up to its last signed row (nothing changed), 2 with no marker or on a usage error.
//
// The journal form reads a journal anchor (AUDIT_ANCHOR_SINK=stdout-journal, AU-31) as the journal exports it:
//
//   journalctl _SYSTEMD_UNIT=<unit>.service --output=cat --no-pager > anchor-export.txt
//
// A checkpoint the export is missing is `checkpoint-dropped`, exit 4: the window a truncation can hide in widened to
// the next checkpoint that arrived (AU-12, AU-32), not tampering.
//
// Checks every prev link, every checkpoint's signature against the allowlist (kid known, checkpoint
// time inside that key's window), and that each checkpoint's head and count match the log. Prints the
// first failure first, then every failure, one per line. Exits 0 on a clean log, 1 on any tampering,
// 2 on a usage error, 3 when the only finding is a torn final line (a crash mid-write), and 4 when nothing is
// wrong but rows lie past the last checkpoint, or no checkpoint covers any row: rows no key signed (AU-12).

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import process from "node:process";

import { parseAllowlist } from "./signer.ts";
import { verifyJournalAudit } from "./journal.ts";
import { recoverAudit } from "./recover.ts";
import { verifyAudit } from "./verify.ts";

const USAGE = "usage: npm run audit -- (verify | recover) --log <file> (--anchor <file> | --anchor-journal <export>) --keys <allowlist.json>";

export function runAudit(argv: readonly string[], out: (line: string) => void = console.log, err: (line: string) => void = console.error): number {
  const [command, ...rest] = argv;
  const opts = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (flag === undefined || !["--log", "--anchor", "--anchor-journal", "--keys"].includes(flag) || value === undefined || opts.has(flag)) {
      err(USAGE);
      return 2;
    }
    opts.set(flag, value);
  }
  const log = opts.get("--log");
  const anchor = opts.get("--anchor");
  const journal = opts.get("--anchor-journal");
  const keys = opts.get("--keys");
  if ((command !== "verify" && command !== "recover") || log === undefined || (anchor === undefined) === (journal === undefined) || keys === undefined) {
    err(USAGE);
    return 2;
  }
  if (command === "recover") {
    try {
      return recoverAudit(log, anchor === undefined ? { journalExport: journal as string } : { file: anchor }, parseAllowlist(readFileSync(keys, "utf8")), out);
    } catch (e) {
      // Not "nothing changed": a failure after the cut (the row's write, an fsync, the marker's removal) leaves the log
      // cut. Run again, the step reaches the same end.
      err(`audit recover: ${e instanceof Error ? e.message : "cannot read its inputs"}; if it stopped after its cut, run it again once the cause is fixed: it reaches the same end`);
      return 2;
    }
  }
  let report: ReturnType<typeof verifyAudit>;
  try {
    const allowlist = parseAllowlist(readFileSync(keys, "utf8"));
    report = journal === undefined ? verifyAudit(readFileSync(log), readFileSync(anchor as string), allowlist) : verifyJournalAudit(readFileSync(log), readFileSync(journal), allowlist);
  } catch (e) {
    err(`audit verify: ${e instanceof Error ? e.message : "cannot read its inputs"}`);
    return 2;
  }
  const first = report.findings[0];
  const summary = `${String(report.rows)} rows, ${String(report.checkpoints)} checkpoints, ${String(report.unanchored)} row(s) after the last checkpoint (truncatable unseen)`;
  if (first?.kind === "checkpoint-dropped" && report.exitCode === 4) out(`audit verify: DROPPED — no tampering, but the journal export is missing a checkpoint: ${first.detail} (${summary})`);
  else if (first === undefined && report.exitCode === 4) out(report.rows === 0 ? `audit verify: UNANCHORED — the log has no rows and the anchor no checkpoint: nothing here was signed (${summary})` : `audit verify: UNANCHORED — no finding, but ${String(report.unanchored)} row(s) no checkpoint covers: no key signed them, and they can be truncated or rewritten unseen (AU-12) (${summary})`);
  else if (first === undefined) out(`audit verify: ok — ${summary}`);
  else out(`audit verify: ${report.exitCode === 3 ? "TORN" : "FAILED"} — first: ${first.kind} at ${first.where}: ${first.detail} (${summary})`);
  for (const f of report.findings) out(`  ${f.kind}  ${f.where}  ${f.detail}`);
  return report.exitCode;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = runAudit(process.argv.slice(2));
}
