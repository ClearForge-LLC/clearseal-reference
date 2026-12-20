// AU-9 (CSR-WO-3003 R7): the recovery step after a failed fsync of the audit log.
//
//   npm run audit -- recover --log <file> (--anchor <file> | --anchor-journal <export>) --keys <allowlist.json>
//
// The store that saw the failure stopped and left a marker (store.ts: beside the log since R8, beside the anchor file
// before) naming the count its last checkpoint signed. The rows after that count may be in the page cache
// only: a later fsync can report success for them though the disk never took them. Node gives no read that bypasses
// the page cache, so this step does not re-read them; it cuts them. In order, each step safe to run again:
//   1. the log's first `count` rows must verify clean against the anchor, as `audit verify` checks them, with nothing
//      after its last checkpoint; otherwise it changes nothing and exits 1, for the operator to decide;
//   2. the log is cut to those rows (a torn tail included), an `audit-recovered` row is appended naming the count, the
//      rows written after it, the rows found after it and the failure, and the log is fsync-ed;
//   3. the marker is removed, last, and its directory fsync-ed.
// A run cut short after step 2 is run again to the same end: its cut takes its own earlier row off with the rest. The
// next start adopts the recovery row as any unanchored row (AU-25) and signs over it.

import { closeSync, fsyncSync, ftruncateSync, readFileSync, unlinkSync } from "node:fs";

import { GENESIS, lineHash, rowLine } from "./chain.ts";
import type { Digester } from "./digest.ts";
import { AuditConfigError, openOperatorFile } from "./files.ts";
import { verifyJournalAudit } from "./journal.ts";
import { shapeRow } from "./policy.ts";
import type { KeyEntry } from "./signer.ts";
import { syncDirectoryOf, type UnsyncedMarker, unsyncedMarkerPath, unsyncedMarkerPlaces, unsyncedMarkerPresent, writeWhole } from "./store.ts";
import { decodeStrict, verifyAudit } from "./verify.ts";
import { parseCanonicalJson } from "../pinning/canonical.ts";

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

function readMarker(path: string): UnsyncedMarker {
  let parsed: unknown;
  try {
    parsed = parseCanonicalJson(readFileSync(path, "utf8").trimEnd());
  } catch {
    throw new AuditConfigError(`the unsynced marker (${path}) is not one the store writes: decide by hand`);
  }
  const m = parsed as Partial<UnsyncedMarker> | null;
  if (typeof m !== "object" || m === null || !isCount(m.count) || !isCount(m.start) || !isCount(m.seq) || m.seq < m.count || m.seq < m.start || typeof m.error !== "string" || !/^[A-Za-z0-9_]{1,32}$/.test(m.error)) throw new AuditConfigError(`the unsynced marker (${path}) is not one the store writes: decide by hand`);
  return { count: m.count, start: m.start, seq: m.seq, error: m.error };
}

/** A digester for the recovery row, whose fields are all bare: any use of it is a fault here. */
const refuseDigest = (): string => {
  throw new Error("the recovery row digests nothing");
};
const NO_DIGEST: Digester = { kid: "none", args: refuseDigest, value: refuseDigest };

export function recoverAudit(log: string, anchor: { readonly file: string } | { readonly journalExport: string }, allowlist: readonly KeyEntry[], out: (line: string) => void): number {
  // R8: beside the log, or where R7 wrote it, beside the anchor file. Two markers are two failures: decided by hand.
  const found = unsyncedMarkerPlaces(log, "file" in anchor ? anchor.file : undefined).filter(unsyncedMarkerPresent);
  if (found.length === 0) {
    out(`audit recover: no unsynced marker at ${unsyncedMarkerPath(log)}: nothing to recover`);
    return 2;
  }
  if (found.length > 1) throw new AuditConfigError(`two unsynced markers (${found.join(", ")}): decide by hand`);
  const marker = found[0] as string;
  const m = readMarker(marker);
  const text = decodeStrict(readFileSync(log));
  if (text === undefined) throw new AuditConfigError("AUDIT_LOG is not valid UTF-8 before its last line: decide by hand");
  const parts = text.split("\n");
  parts.pop();
  const rows = parts;
  if (rows.length < m.count) {
    out(`audit recover: FAILED — the log holds ${String(rows.length)} complete rows, fewer than the ${String(m.count)} its last checkpoint signed: decide by hand (audit verify)`);
    return 1;
  }
  const signed = rows.slice(0, m.count);
  const signedText = signed.map((r) => `${r}\n`).join("");
  // Step 1: what the last checkpoint signed must verify clean, with nothing after it. Under the journal anchor a run
  // knows only the checkpoints it signed itself: one that signed none on a log that already had rows never knew the
  // log's signed count, so no count is cut to.
  if ("journalExport" in anchor && m.count < m.start) {
    out(`audit recover: FAILED — the run signed no checkpoint of its own on a log of ${String(m.start)} row(s), and under the journal anchor it never knew the log's signed count: nothing was changed; decide by hand (audit verify)`);
    return 1;
  }
  const report = "file" in anchor ? verifyAudit(signedText, readFileSync(anchor.file), allowlist) : verifyJournalAudit(signedText, readFileSync(anchor.journalExport), allowlist);
  // A count of 0 against an anchor that holds no checkpoint at all: nothing was ever signed, and that is clean here.
  const nothingSigned = m.count === 0 && report.exitCode === 4 && report.findings.length === 0 && report.checkpoints === 0;
  if (report.exitCode !== 0 && !nothingSigned) {
    out(`audit recover: FAILED — the log does not verify up to its last signed row (${String(m.count)}): nothing was changed; decide by hand (audit verify)`);
    for (const f of report.findings) out(`  ${f.kind}  ${f.where}  ${f.detail}`);
    return 1;
  }
  // Step 2: cut, and record the cut as a row. The cut takes a descriptor opened without O_APPEND: Windows opens an
  // appending one for appends alone, and refuses it a truncation (EPERM).
  const cut = openOperatorFile("AUDIT_LOG", log, true, false);
  try {
    ftruncateSync(cut, Buffer.byteLength(signedText, "utf8"));
  } finally {
    closeSync(cut);
  }
  const fd = openOperatorFile("AUDIT_LOG", log, true);
  try {
    const found = rows.length - m.count;
    const shaped = shapeRow("audit-recovered", { count: m.count, written: m.seq - m.count, found, error: m.error }, NO_DIGEST);
    const line = rowLine({ seq: m.count, time: new Date().toISOString(), event: shaped.event, principal: shaped.principal, fields: shaped.fields, prev: m.count === 0 ? GENESIS : lineHash(signed[m.count - 1] as string) });
    const bytes = Buffer.from(`${line}\n`, "utf8");
    // O_APPEND: the row lands at the end the cut made. A row torn by a failed write is cut again by a rerun.
    writeWhole(fd, bytes, "recovery row", () => undefined);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  // Step 3: the marker goes last.
  unlinkSync(marker);
  syncDirectoryOf(marker);
  out(`audit recover: ok — the log cut to its ${String(m.count)} signed row(s); ${String(m.seq - m.count)} row(s) written after them may not have reached the disk (${m.error}); the recovery row follows them; the marker is removed`);
  return 0;
}
