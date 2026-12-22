// The journal as the anchor (CSR-WO-3003 §2, the gate's ruling G2; audit/RULES.md AU-28 to AU-32).
//
// Under AUDIT_ANCHOR_SINK=stdout-journal each checkpoint line is written, synchronously, to the process's own
// standard output, which the host's unit connects to the journal: no spawn, no socket, nothing the core opens. The
// journal's own fields (`_SYSTEMD_UNIT`) are set by the journal, not by the writer, so an export filtered on them holds
// the lines this unit's processes wrote and no other unit's.
//
// The export `audit verify` reads (AU-31), made by an operator who can read the system journal:
//
//   journalctl _SYSTEMD_UNIT=<unit>.service --output=cat --no-pager > anchor-export.txt
//
// Every line of it that begins with the anchor prefix is a checkpoint; every other line (the row mirror, anything
// else the process printed) is ignored. The checkpoint `seq` starts at 0 in each run, because a journal anchor is
// never read back at start (AU-24 is a file anchor's check: a stated limit here), so verify reads the export as runs.
// What makes it safe is the signed `count`: it is the log's row count, which only grows, so in the export it must
// grow strictly from one checkpoint to the next. A `seq` that does not follow its predecessor and is not a new run's
// 0 is a dropped checkpoint (the journal lost a line, or rate-limited the unit): reported, as AU-12's window widened
// to the next checkpoint that arrived, never as tampering.

import { fstatSync, readFileSync, readSync, writeSync } from "node:fs";
import process from "node:process";

import type { Digester } from "./digest.ts";
import type { AuditFields, AnchorSink, AuditStore } from "./store.ts";
import type { KeyEntry } from "./signer.ts";
import { checkAnchor, checkLog, decodeStrict, type Finding, keysOf, sortFindings, verifyAudit, type VerifyReport } from "./verify.ts";
import { sleepOwn } from "../containment/own.ts";

/** The line prefixes on standard output: a checkpoint, and a mirrored row. Never the one for the other. */
export const ANCHOR_PREFIX = "clearseal-anchor ";
export const ROW_PREFIX = "clearseal-row ";

/** How long one write to standard output may wait on a full stream before it fails (AU-28, AU-29). */
export const ANCHOR_WRITE_MS = 5_000;
export const MIRROR_WRITE_MS = 100;
/** How often, at most, the mirror's failure count is written as a row while failures continue (AU-29). */
export const MIRROR_REPORT_MS = 60_000;
/** The most bytes one append's mirror reads back from the log (a row is bounded far below this). */
export const MIRROR_READ_MAX = 1 << 20;

/** The process's standard output, as the anchor and the mirror share it. */
const STDOUT = 1;

/**
 * One writer for standard output, shared by the anchor and the mirror, so a line one of them left part-written is
 * ended before the other writes: a checkpoint never shares a journal line with a mirrored row's remainder.
 */
class StdoutWriter {
  #midLine = false;

  /** Writes `text` whole, retrying a full stream until `budgetMs` has passed; throws if it cannot. */
  write(text: string, budgetMs: number): void {
    const bytes = Buffer.from(this.#midLine ? `\n${text}` : text, "utf8");
    const deadline = Date.now() + budgetMs;
    let off = 0;
    while (off < bytes.length) {
      try {
        off += writeSync(STDOUT, bytes, off, bytes.length - off);
        this.#midLine = off > 0 && off < bytes.length;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if ((code !== "EAGAIN" && code !== "EINTR") || Date.now() >= deadline) {
          this.#midLine = this.#midLine || off > 0;
          throw err;
        }
        sleepOwn(1);
      }
    }
    this.#midLine = false;
  }
}
const stdoutWriter = new StdoutWriter();

/**
 * AU-28: the checkpoint sink on standard output. A write that fails throws, as a file anchor's does, and the store's
 * append with it: a node does not go on unanchored.
 */
export class JournalAnchor implements AnchorSink {
  readonly #write: (text: string, budgetMs: number) => void;
  constructor(write: (text: string, budgetMs: number) => void = (t, b) => stdoutWriter.write(t, b)) {
    this.#write = write;
  }
  append(line: string): void {
    this.#write(`${ANCHOR_PREFIX}${line}\n`, ANCHOR_WRITE_MS);
  }
  close(): void {
    // Standard output is the process's own; nothing to release.
  }
}

/** O_NONBLOCK, as /proc/self/fdinfo prints a descriptor's flags (octal). */
const O_NONBLOCK = 0o4000;

/**
 * AU-28, at start (R1): a write to standard output must be bounded by its budget. StdoutWriter retries a full stream
 * until the budget is spent, which bounds it only when a full stream refuses with EAGAIN: a blocking descriptor waits
 * for the reader instead, and a journal that stops reading would hold the node in that write for as long as it stalls
 * (measured: a socketpair nobody reads held the write past 25 s). Opening process.stdout makes libuv put a socket or
 * FIFO on fd 1 in non-blocking mode (measured, Node 24); the flags are then read back, and a socket or FIFO still
 * blocking refuses start. A regular file or a terminal is left as it is: neither is a journal stream, and
 * journalStreamRefusal refuses them first. Returns the refusal, or undefined.
 */
export function blockingStdoutRefusal(fdinfo: () => string = () => readFileSync("/proc/self/fdinfo/1", "utf8"), stat: () => { isSocket(): boolean; isFIFO(): boolean } = () => fstatSync(STDOUT)): string | undefined {
  const st = stat();
  if (!st.isSocket() && !st.isFIFO()) return undefined;
  void process.stdout;
  let info = "";
  try {
    info = fdinfo();
  } catch {
    // No /proc: the flags cannot be read, refused below.
  }
  const flags = /^flags:\s*([0-7]+)$/m.exec(info)?.[1];
  if (flags === undefined) return "standard output's flags cannot be read back, so a write to it cannot be shown to be bounded";
  return (parseInt(flags, 8) & O_NONBLOCK) === 0 ? "standard output is still a blocking stream after the node opened it, so a stalled journal would hold a write past its budget" : undefined;
}

/**
 * AU-28, at start: under stdout-journal, standard output must be the journal stream the host's service manager
 * connected: a socket (the journal's stream is one; R2: by fstat, so a FIFO or a file is refused whatever JOURNAL_STREAM
 * says), and the one it names in JOURNAL_STREAM as its device and inode. Checked against fd 1 itself, so a node whose
 * output was redirected (to a file, a terminal, a pipe) refuses rather than anchor where nobody reads. Returns the
 * refusal, or undefined.
 */
export function journalStreamRefusal(journalStream: string | undefined, stat: () => { dev: bigint; ino: bigint; isSocket(): boolean } = () => fstatSync(STDOUT, { bigint: true })): string | undefined {
  if (journalStream === undefined || journalStream === "") return "JOURNAL_STREAM is not set: standard output is not the journal (the host's unit sets StandardOutput=journal)";
  if (!/^[0-9]{1,20}:[0-9]{1,20}$/.test(journalStream)) return "JOURNAL_STREAM is not device:inode";
  let st: { dev: bigint; ino: bigint; isSocket(): boolean };
  try {
    st = stat();
  } catch {
    return "standard output cannot be read: it is closed";
  }
  if (!st.isSocket()) return "standard output is not a socket: the journal's stream is one, so this is no journal, whatever JOURNAL_STREAM names";
  return journalStream === `${String(st.dev)}:${String(st.ino)}` ? undefined : "standard output is not the stream JOURNAL_STREAM names: it was redirected, so a checkpoint there would reach no journal";
}

/**
 * AU-29: the row mirror. Each row the JSON-lines store wrote in one append (its row, and an `audit-resumed` before
 * it) is read back from the log and written to standard output after the log write, prefixed. Best effort: a mirror
 * that fails never throws and never changes the append's outcome; it is counted, and the count is written as an
 * `audit-mirror-failed` row before the next row, at most once a minute while failures go on, and at close, so it is
 * in the log, chained, and signed by the next checkpoint. A row, not the health route: the route resets with the
 * process and is unauthenticated, while the row is evidence `audit verify` reads. Once a minute, so a mirror that
 * stays broken adds one row a minute, never one per row.
 */
export class MirroredStore implements AuditStore {
  readonly #inner: AuditStore;
  readonly #logFd: number;
  readonly #write: (text: string, budgetMs: number) => void;
  readonly #now: () => number;
  #failed = 0;
  #reportedAt = Number.NEGATIVE_INFINITY;

  constructor(inner: AuditStore, logFd: number, write: (text: string, budgetMs: number) => void = (t, b) => stdoutWriter.write(t, b), now: () => number = Date.now) {
    this.#inner = inner;
    this.#logFd = logFd;
    this.#write = write;
    this.#now = now;
  }

  get digester(): Digester {
    return this.#inner.digester;
  }

  /** The mirror failures not yet written as a row. */
  get pendingFailures(): number {
    return this.#failed;
  }

  append(event: string, fields: AuditFields): void {
    if (this.#now() - this.#reportedAt >= MIRROR_REPORT_MS) this.#reportFailures();
    this.#appendMirrored(event, fields);
  }

  flush(): void {
    this.#inner.flush();
  }

  checkpoint(): void {
    this.#inner.checkpoint();
  }

  async close(): Promise<void> {
    try {
      this.#reportFailures();
    } finally {
      await this.#inner.close();
    }
  }

  #reportFailures(): void {
    if (this.#failed === 0) return;
    const count = this.#failed;
    this.#failed = 0;
    this.#reportedAt = this.#now();
    this.#appendMirrored("audit-mirror-failed", { count });
  }

  #appendMirrored(event: string, fields: AuditFields): void {
    const before = fstatSync(this.#logFd).size;
    this.#inner.append(event, fields);
    try {
      const after = fstatSync(this.#logFd).size;
      const length = after - before;
      if (length <= 0 || length > MIRROR_READ_MAX) throw new Error("the log did not grow by a row");
      const buf = Buffer.alloc(length);
      let got = 0;
      while (got < length) {
        const n = readSync(this.#logFd, buf, got, length - got, before + got);
        if (n === 0) throw new Error("the log ended before the row");
        got += n;
      }
      const text = buf.toString("utf8");
      const rows = text.endsWith("\n") ? text.slice(0, -1).split("\n") : [];
      if (rows.length === 0) throw new Error("the log's new bytes are not whole rows");
      this.#write(rows.map((r) => `${ROW_PREFIX}${r}\n`).join(""), MIRROR_WRITE_MS);
    } catch {
      this.#failed += 1;
    }
  }
}

/** A line of the export, 1-based, and its checkpoint text (the prefix removed). */
interface ExportLine {
  readonly line: number;
  readonly text: string;
  readonly seq: number | undefined;
  readonly count: number | undefined;
}

const PREFIX_BYTES = Buffer.from(ANCHOR_PREFIX, "utf8");
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/** An anchor line's text, decoded strictly; one that is not UTF-8 reads as a marker no check parses, so it is named as
 *  a malformed checkpoint (or, cut short at the end, a torn line) and never read as one.
 *  belt-and-suspenders: the checkpoint's form and signature checks already refuse such a line decoded loosely; the
 *  strict decode keeps any byte respelling out of what they read, as AU-1 does for the log. */
const anchorText = (bytes: Uint8Array): string => {
  try {
    return STRICT_UTF8.decode(bytes);
  } catch {
    return "\uFFFD";
  }
};

/** The checkpoint lines of a journal export: each line that begins with the prefix, in export order (AU-31). R6: the
 *  export is split into lines on its bytes, and only the prefixed lines are decoded; every other line is ignored
 *  whatever its bytes, as AU-31 says. */
export function anchorLinesOfExport(exportInput: string | Uint8Array): { lines: ExportLine[]; torn: boolean } {
  const bytes = typeof exportInput === "string" ? Buffer.from(exportInput, "utf8") : Buffer.from(exportInput.buffer, exportInput.byteOffset, exportInput.byteLength);
  const parts: Buffer[] = [];
  for (let at = 0; at < bytes.length; ) {
    const nl = bytes.indexOf(0x0a, at);
    parts.push(bytes.subarray(at, nl === -1 ? bytes.length : nl));
    at = nl === -1 ? bytes.length : nl + 1;
  }
  const torn = bytes.length > 0 && bytes[bytes.length - 1] !== 0x0a;
  const lines: ExportLine[] = [];
  parts.forEach((l, i) => {
    if (!l.subarray(0, PREFIX_BYTES.length).equals(PREFIX_BYTES)) return;
    const text = anchorText(l.subarray(PREFIX_BYTES.length));
    let seq: number | undefined;
    let count: number | undefined;
    try {
      const v = JSON.parse(text) as { seq?: unknown; count?: unknown };
      if (Number.isSafeInteger(v.seq)) seq = v.seq as number;
      if (Number.isSafeInteger(v.count)) count = v.count as number;
    } catch {
      // Malformed: verifyAudit names it.
    }
    lines.push({ line: i + 1, text, seq, count });
  });
  return { lines, torn: torn && (lines[lines.length - 1]?.line ?? 0) === parts.length };
}

/**
 * AU-31, AU-32: `audit verify` on a journal export. The log is read and checked once; the export's checkpoints are
 * cut into runs of consecutive `seq`, and each run's checkpoints are checked against that one reading by the anchor
 * pass verifyAudit uses (form, key, window, signature, head, truncation), so the journal reading adds no check of its
 * own to those, and the work is linear in the log and the export together (R1: a line of junk costs one line, never a
 * second reading of the log). Across the export, the signed `count` must grow strictly: a count that does not is a
 * replayed, duplicated or reordered checkpoint (tampering). `checkpoint-dropped` (exit 4 when nothing else is found,
 * the window AU-12 bounds widened) is reported where the log shows a checkpoint missing:
 * - a run of the export that starts at a `seq` other than 0 follows a dropped checkpoint;
 * - every later run of the store begins with an `audit-resumed` row, and the run before it closed with a checkpoint
 *   covering exactly the rows before that row. No such checkpoint in the export: the closing checkpoints of that run
 *   were dropped, or the whole run's were, or the node stopped without closing (a crash reads the same).
 * What it cannot see: a log cut back to the end of a run together with every checkpoint of the runs after it. That
 * pair reads as a node that never ran them.
 */
export function verifyJournalAudit(logInput: string | Uint8Array, exportInput: string | Uint8Array, allowlist: readonly KeyEntry[]): VerifyReport {
  const logText = decodeStrict(logInput);
  if (logText === undefined) return verifyAudit(logInput, "", allowlist);
  const log = checkLog(logText);
  const findings: Finding[] = [...log.findings];
  const keys = keysOf(allowlist);
  const { lines, torn } = anchorLinesOfExport(exportInput);
  // Runs of consecutive seq. A line whose seq cannot be read stays in the run it falls in, where the anchor pass names it.
  const runs: ExportLine[][] = [];
  const replayed = new Set<number>();
  const counts = new Set<number>();
  let prev: ExportLine | undefined;
  let lastCount = 0;
  for (const l of lines) {
    const startsRun = prev === undefined || (l.seq !== undefined && prev.seq !== undefined && l.seq !== prev.seq + 1);
    if (startsRun) runs.push([]);
    (runs[runs.length - 1] as ExportLine[]).push(l);
    if (l.count !== undefined) {
      counts.add(l.count);
      if (l.count <= lastCount) {
        replayed.add(l.line);
        findings.push({ kind: "checkpoint-replayed", where: `anchor line ${String(l.line)}`, detail: `checkpoint seq ${String(l.seq)} covers ${String(l.count)} rows, not more than the ${String(lastCount)} an earlier checkpoint covered: a checkpoint was replayed, duplicated or reordered` });
      } else if (startsRun && l.seq !== 0 && l.seq !== undefined) findings.push({ kind: "checkpoint-dropped", where: `anchor line ${String(l.line)}`, detail: `checkpoint seq ${String(l.seq)} follows ${prev?.seq === undefined ? "no checkpoint" : `seq ${String(prev.seq)}`}: ${prev === undefined ? "the run's earlier checkpoints are" : "a checkpoint is"} missing from the export, so rows after count ${String(lastCount)} were anchored only at count ${String(l.count)} (AU-12's window, widened)` });
      lastCount = Math.max(lastCount, l.count);
    }
    if (l.seq !== undefined || prev === undefined) prev = l;
  }
  // AU-32 (R1): each later run of the store begins with its audit-resumed row; the run before it closed with a
  // checkpoint covering exactly the rows before that row.
  // A run start past every checkpoint is not here: its rows are unanchored, and counted as such.
  for (const at of log.resumedAt) {
    if (at < lastCount && !counts.has(at)) findings.push({ kind: "checkpoint-dropped", where: `log line ${String(at + 1)}`, detail: `a run of the node began here (audit-resumed), and no checkpoint in the export covers exactly the ${String(at)} rows before it: the earlier run's closing checkpoints are missing (dropped, or the node stopped without closing), so its last rows are anchored only by a later run's checkpoints (AU-12's window, widened)` });
  }
  let lastCovered = 0;
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r] as ExportLine[];
    const first = run[0] as ExportLine;
    let text = "";
    for (const l of run) text += `${l.text}\n`;
    if (r === runs.length - 1 && torn) text = text.slice(0, -1);
    const report = checkAnchor(log.lines, text, keys);
    for (const f of report.findings) {
      const at = run[Number(/\d+$/.exec(f.where)?.[0] ?? 1) - 1] ?? first;
      // A run that does not start at 0 is the dropped-checkpoint case, reported above: the anchor pass's
      // expectation of seq 0 at its first line is not a second finding.
      if (f.kind === "checkpoint-replayed" && at === first && first.seq !== 0) continue;
      if (f.kind === "checkpoint-replayed" && replayed.has(at.line)) continue;
      if (f.kind === "checkpoint-replayed") replayed.add(at.line);
      findings.push({ kind: f.kind, where: `anchor line ${String(at.line)}`, detail: f.detail });
    }
    lastCovered = Math.max(lastCovered, report.lastCovered);
  }
  sortFindings(findings);
  const tamper = findings.some((f) => f.kind !== "torn-final-line" && f.kind !== "checkpoint-dropped");
  const isTorn = findings.some((f) => f.kind === "torn-final-line");
  const unanchored = Math.max(0, log.lines.length - lastCovered);
  const unsigned = unanchored > 0 || (log.lines.length === 0 && lines.length === 0);
  const dropped = findings.some((f) => f.kind === "checkpoint-dropped");
  return {
    ok: findings.length === 0 && !unsigned,
    findings,
    rows: log.lines.length,
    checkpoints: lines.length,
    unanchored,
    exitCode: tamper ? 1 : isTorn ? 3 : unsigned || dropped ? 4 : 0,
  };
}
