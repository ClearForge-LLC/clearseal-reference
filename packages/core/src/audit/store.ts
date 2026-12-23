// The audit store (CSR-WO-2002 §1.1, §1.3; audit/RULES.md AU-1 to AU-12, AU-20, AU-24). It sits
// behind the transport's audit seam, `(event, fields)`, and adds what the caller does not have: the
// row's seq, time and prev, and its principal by the event table. Every row hashes its predecessor;
// every N rows or T milliseconds, whichever first, and on a clean close, a signed checkpoint goes to
// the anchor sink.
//
// The honest limit (AU-12). Rows written after the last checkpoint can be truncated undetectably; N
// and T bound that window. An attacker who can rewrite both the log and the anchor defeats the
// scheme: the anchor's value is different ownership (an operator-held file, a remote sink, the OS log
// in P3 and P4). The core ships the interfaces, a JSON-lines store, a file anchor and an in-memory
// anchor for tests; the OS-log stores land with their editions.

import { closeSync, constants, fsyncSync, lstatSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import process from "node:process";

import { type AuditRow, type Checkpoint, checkpointLine, checkpointPayload, GENESIS, lineHash, rowLine } from "./chain.ts";
import { canonicalJson, parseCanonicalJson } from "../pinning/canonical.ts";
import type { Digester } from "./digest.ts";
import { AuditConfigError, fileIdentity, openOperatorFile } from "./files.ts";
import { shapeRow } from "./policy.ts";
import { type Signer, verifyWith } from "./signer.ts";
import { decodeStrict } from "./verify.ts";

/** What the transport's audit seam calls. A field is a string, a number, or (A4's `variables`, the
 *  owner's ruling of 2026-12-04) a list of names; each is shaped by the event table (policy.ts), which
 *  writes a value bare only when it is of its listed kind. */
export type AuditFields = Record<string, string | number | readonly string[]>;

export interface AuditStore {
  /** The digester whose key the store's rows use: the transport's tool-call row digests with it. */
  readonly digester: Digester;
  /** Appends one row. Throws if the row cannot be written; a node stops rather than serve unrecorded. */
  append(event: string, fields: AuditFields): void;
  /** fsyncs the log. */
  flush(): void;
  /** Signs a checkpoint now over every row written so far, if any followed the last (AU-9). */
  checkpoint(): void;
  /** Writes a final checkpoint (if any row followed the last) and closes. */
  close(): Promise<void>;
}

export interface AnchorSink {
  /** Appends one checkpoint line. */
  append(line: string): void;
  close(): void;
}

/** An anchor for tests: checkpoint lines in memory. */
export class MemoryAnchor implements AnchorSink {
  readonly lines: string[] = [];
  append(line: string): void {
    this.lines.push(line);
  }
  close(): void {
    // Nothing to release.
  }
  text(): string {
    return this.lines.map((l) => `${l}\n`).join("");
  }
}

/** AU-3, AU-33 (R3, R4): writes the whole of `bytes` to `fd`. A full disk can take part of a line and refuse the rest
 *  (a short count, then an error), so this writes on after a short count until the line is whole or a write throws.
 *  It throws that error, or its own for a write that took nothing, and calls `torn` first when part of the line was
 *  already written: the file then ends in a torn line. */
export function writeWhole(fd: number, bytes: Buffer, what: string, torn: () => void): void {
  for (let done = 0; done < bytes.length; ) {
    let n: number;
    try {
      n = writeSync(fd, bytes, done);
    } catch (err) {
      if (done > 0) torn();
      throw err;
    }
    if (n <= 0) {
      if (done > 0) torn();
      throw new Error(`the audit ${what} took no bytes of a line`);
    }
    done += n;
  }
}

/** R6: an fsync of the log that failed (AU-9): its rows may not be on disk. R8: when the marker could not be written
 *  either, the error says so, to every caller after it: the next start cannot know of the failure. */
export class LogUnsynced extends Error {
  constructor(cause: unknown, marker?: unknown) {
    const markerCode = (marker as { code?: unknown } | null | undefined)?.code;
    const unrecorded = marker === undefined ? "" : `; the marker that tells the next start could not be written either (${typeof markerCode === "string" ? markerCode : "unknown"}), so stop the node and recover by hand`;
    super(`an fsync of the audit log failed (${cause instanceof Error ? cause.message : "unknown"}): its rows may not be on disk, so the store writes no row and signs no checkpoint after it (AU-9)${unrecorded}`, { cause });
    this.name = "LogUnsynced";
  }
}

/** AU-9 (R8): where a store records that an fsync of its log failed: beside the log, whose rows it is about. The
 *  recovery step (`audit recover`) reads it there. */
export function unsyncedMarkerPath(log: string): string {
  return `${log}.unsynced`;
}

/** AU-9 (R8): every place a marker about this log may be: beside the log, and where R7 wrote it, beside the anchor
 *  file. A start refuses when any holds one. */
export function unsyncedMarkerPlaces(log: string, anchorFile?: string): string[] {
  return anchorFile === undefined || `${anchorFile}.unsynced` === unsyncedMarkerPath(log) ? [unsyncedMarkerPath(log)] : [unsyncedMarkerPath(log), `${anchorFile}.unsynced`];
}

/** AU-9 (R8): shows that a marker can be written at `marker` before the store writes a row: a file made new beside
 *  it, written, fsync-ed with its directory, then removed. Throws if any step fails. One left by a run cut short
 *  between the make and the remove is removed first. */
export function proveMarkerPlace(marker: string): void {
  const probe = `${marker}.probe`;
  try {
    unlinkSync(probe);
  } catch (err) {
    if ((err as { code?: unknown }).code !== "ENOENT") throw err;
  }
  writeUnsyncedMarker(probe, { count: 0, start: 0, seq: 0, error: "PROBE" });
  unlinkSync(probe);
  syncDirectoryOf(probe);
}

/** AU-9 (R7): what the marker holds: the count the last checkpoint signed, as far as the run knew it, the rows the log
 *  held when the run started and at the failure, and the failure's code. Under the journal anchor a run knows only
 *  the checkpoints it signed itself, so a `count` below `start` there is not the log's signed count. */
export interface UnsyncedMarker {
  readonly count: number;
  readonly start: number;
  readonly seq: number;
  readonly error: string;
}

/** fsyncs the directory `path` names, so a name made or removed in it is on disk. Windows has no directory fsync. */
export function syncDirectoryOf(path: string): void {
  if (process.platform === "win32") return;
  const fd = openSync(dirname(path), constants.O_RDONLY);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** AU-9 (R7): writes the marker whole, as a new file it never follows, fsyncs it and its directory. Throws if any step
 *  fails. */
export function writeUnsyncedMarker(path: string, marker: UnsyncedMarker): void {
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
  try {
    writeWhole(fd, Buffer.from(`${canonicalJson({ count: marker.count, error: marker.error, seq: marker.seq, start: marker.start })}\n`, "utf8"), "unsynced marker", () => undefined);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  syncDirectoryOf(path);
}

/** Whether anything is at the marker's name: a file, a link or anything else counts. */
export function unsyncedMarkerPresent(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (err) {
    if ((err as { code?: unknown }).code === "ENOENT") return false;
    throw err;
  }
}

/** R5: a checkpoint line the anchor wrote whole, whose fsync then failed (AU-3, AU-24). */
export class AnchorUnsynced extends Error {
  constructor(cause: unknown) {
    super(`the audit anchor's checkpoint line was written, but its fsync failed (${cause instanceof Error ? cause.message : "unknown"}): the store writes nothing more (AU-3, AU-24)`, { cause });
    this.name = "AnchorUnsynced";
  }
}

/** A file anchor: a separate operator-named file, opened append-only (AU-11). */
export class FileAnchor implements AnchorSink {
  readonly #fd: number;
  /** The anchor's path: the unsynced marker sits beside it (AU-9, R7). */
  readonly path: string;
  /** AU-3 (R4): set when a write failed after part of a checkpoint line was written; nothing follows a torn line. */
  #torn = false;
  /** The anchor's bytes when it was opened, for the start-time check (AU-24). */
  readonly existing: Buffer;
  constructor(path: string, setting = "AUDIT_ANCHOR") {
    this.#fd = openOperatorFile(setting, path, true);
    this.path = path;
    this.existing = readFileSync(this.#fd);
  }
  get fd(): number {
    return this.#fd;
  }
  /** One checkpoint line, written whole (R4, as the log's rows are), then fsync-ed. After a torn line it writes
   *  nothing and throws, so the torn line stays the anchor's last: `audit verify` names it (exit 3) and the next
   *  start refuses the anchor (AU-20). R5: a line written whole whose fsync fails throws AnchorUnsynced: the line is
   *  in the file, so the store counts it as written and stops. */
  append(line: string): void {
    if (this.#torn) throw new Error("the audit anchor ends in a torn line: it takes nothing after it (AU-3, AU-20)");
    writeWhole(this.#fd, Buffer.from(`${line}\n`, "utf8"), "anchor", () => {
      this.#torn = true;
    });
    try {
      fsyncSync(this.#fd);
    } catch (err) {
      throw new AnchorUnsynced(err);
    }
  }
  close(): void {
    closeSync(this.#fd);
  }
}

export interface JsonLinesStoreOptions {
  /** The log's path (AUDIT_LOG). */
  log: string;
  anchor: AnchorSink;
  /** The anchor's existing content, for the start-time check; empty for a fresh or in-memory anchor. */
  anchorText?: string | Uint8Array;
  /** Files the log and the anchor must never be (the key files, the manifest), by identity, with the
   *  setting that names each (AU-21). */
  forbidden?: readonly { readonly setting: string; readonly identity: string }[];
  digester: Digester;
  signer: Signer;
  /** Checkpoint every this many rows (AUDIT_CHECKPOINT_ROWS). */
  checkpointRows: number;
  /** Checkpoint every this many milliseconds (AUDIT_CHECKPOINT_SECONDS × 1000). */
  checkpointMs: number;
  now?: () => number;
}

/** The last complete row of a log's text, and whether a torn final line follows it. */
function tail(text: string): { rows: string[]; torn: boolean } {
  if (text === "") return { rows: [], torn: false };
  const parts = text.split("\n");
  const last = parts.pop() as string;
  return { rows: parts, torn: last !== "" };
}

/** The JSON-lines store: the teaching and development backend (architecture §5). */
export class JsonLinesStore implements AuditStore {
  readonly digester: Digester;
  readonly #fd: number;
  readonly #anchor: AnchorSink;
  readonly #signer: Signer;
  readonly #rowsEvery: number;
  readonly #now: () => number;
  readonly #timer: NodeJS.Timeout;
  #seq: number;
  #prev: string;
  #checkpointSeq: number;
  #checkpointedCount: number;
  #closed = false;
  /** AU-3 (R3): set when a write failed after part of a row was written; no row follows a torn one. */
  #torn = false;
  /** AU-3, AU-24 (R5): set when a checkpoint line was written but its fsync failed; the store writes nothing after it. */
  #unsynced = false;
  /** AU-9 (R6): the failed fsync of the log, once one failed; the store writes and signs nothing after it. */
  #logUnsynced: LogUnsynced | undefined;
  #resumed: { fromSeq: number; unanchored: number } | undefined;
  /** AU-9 (R8): where the store records a failed fsync of its log: beside the log. */
  readonly #marker: string;
  /** The rows the log held when this run started (AU-9, the marker). */
  readonly #start: number;

  constructor(options: JsonLinesStoreOptions) {
    this.digester = options.digester;
    this.#anchor = options.anchor;
    this.#signer = options.signer;
    this.#rowsEvery = options.checkpointRows;
    this.#now = options.now ?? Date.now;
    this.#marker = unsyncedMarkerPath(options.log);
    this.#fd = openOperatorFile("AUDIT_LOG", options.log, true);
    try {
      // AU-9 (R7): an earlier run's fsync of this log failed. The rows after its last checkpoint may be in the page
      // cache only, so nothing is adopted or signed until the recovery step has checked and cut them. R8: looked for
      // beside the log and where R7 wrote it, beside the anchor file.
      const places = unsyncedMarkerPlaces(options.log, options.anchor instanceof FileAnchor ? options.anchor.path : undefined);
      for (const place of places) {
        if (unsyncedMarkerPresent(place)) throw new AuditConfigError(`an fsync of the audit log failed in an earlier run (${place}): rows after its last checkpoint may not be on disk. Run \`npm run audit -- recover\` before the node writes more`);
      }
      // AU-9 (R8): a failed fsync is recorded only if the marker can be written, so the store starts only where it can.
      try {
        proveMarkerPlace(this.#marker);
      } catch (err) {
        const code = (err as { code?: unknown } | null)?.code;
        throw new AuditConfigError(`the audit log's unsynced marker cannot be written beside it (${this.#marker}.probe: ${typeof code === "string" ? code : "unknown"}): a failed fsync of the log could not be recorded for the next start (AU-9)`);
      }
      if (options.anchor instanceof FileAnchor && fileIdentity(options.anchor.fd) === fileIdentity(this.#fd)) throw new AuditConfigError("AUDIT_LOG and AUDIT_ANCHOR name the same file: the anchor is a separate file");
      for (const f of options.forbidden ?? []) {
        if (fileIdentity(this.#fd) === f.identity) throw new AuditConfigError(`AUDIT_LOG is the same file as ${f.setting}: the log is its own file`);
        if (options.anchor instanceof FileAnchor && fileIdentity(options.anchor.fd) === f.identity) throw new AuditConfigError(`AUDIT_ANCHOR is the same file as ${f.setting}: the anchor is its own file`);
      }
      // Resume from what is there (AU-2), refusing a log that is not valid UTF-8 or not an audit log,
      // a torn tail (AU-20), and a log behind its anchor (AU-24).
      const logText = decodeStrict(readFileSync(this.#fd));
      if (logText === undefined) throw new AuditConfigError("AUDIT_LOG is not valid UTF-8: run `npm run audit -- verify` and decide before the node writes more");
      const { rows, torn } = tail(logText);
      if (torn) throw new AuditConfigError("the audit log's final line is torn (a crash mid-write, or an edit): run `npm run audit -- verify` and decide before the node writes more");
      const lastRow = rows[rows.length - 1];
      if (lastRow !== undefined) {
        let parsed: unknown;
        try {
          parsed = parseCanonicalJson(lastRow);
        } catch {
          parsed = undefined;
        }
        if (typeof parsed !== "object" || parsed === null || (parsed as { seq?: unknown }).seq !== rows.length - 1 || canonicalJson(parsed) !== lastRow) throw new AuditConfigError("AUDIT_LOG is not an audit log (its last line is not the row its position requires): run `npm run audit -- verify`");
      }
      this.#seq = rows.length;
      this.#prev = rows.length === 0 ? GENESIS : lineHash(rows[rows.length - 1] as string);
      const anchorText = decodeStrict(options.anchorText ?? "");
      if (anchorText === undefined) throw new AuditConfigError("AUDIT_ANCHOR is not valid UTF-8");
      const anchored = tail(anchorText);
      if (anchored.torn) throw new AuditConfigError("the audit anchor's final line is torn: run `npm run audit -- verify` and decide before the node writes more");
      const lastLine = anchored.rows[anchored.rows.length - 1];
      if (lastLine === undefined) {
        this.#checkpointSeq = 0;
        this.#checkpointedCount = 0;
      } else {
        let last: Partial<Checkpoint>;
        try {
          last = parseCanonicalJson(lastLine) as Partial<Checkpoint>;
        } catch {
          // Never quoted: a misnamed anchor could be a key file.
          throw new AuditConfigError("AUDIT_ANCHOR's last line is not a checkpoint");
        }
        if (typeof last !== "object" || last === null || typeof last.seq !== "number" || typeof last.count !== "number" || typeof last.head !== "string" || typeof last.kid !== "string" || typeof last.time !== "string" || typeof last.sig !== "string") throw new AuditConfigError("AUDIT_ANCHOR's last line is not a checkpoint");
        // The store's own key checks its own last checkpoint; a checkpoint under another kid (a key
        // since rotated) is left to `audit verify` and its allowlist.
        if (last.kid === options.signer.kid && options.signer.publicKey !== undefined) {
          const entry = { kid: last.kid, key: options.signer.publicKey, notBefore: "", notAfter: "" };
          if (!verifyWith(entry, checkpointPayload({ kid: last.kid, seq: last.seq, head: last.head, count: last.count, time: last.time }), Buffer.from(last.sig, "base64url"))) throw new AuditConfigError("AUDIT_ANCHOR's last checkpoint does not verify under the signing key: run `npm run audit -- verify`");
        }
        if (last.count > rows.length) throw new AuditConfigError(`the audit log has ${String(rows.length)} rows but its last checkpoint covers ${String(last.count)}: it was truncated behind the checkpoint`);
        if (last.count > 0 && lineHash(rows[last.count - 1] as string) !== last.head) throw new AuditConfigError(`the audit log's row ${String(last.count - 1)} does not match its last checkpoint's head: it was edited or re-chained`);
        this.#checkpointSeq = last.seq + 1;
        this.#checkpointedCount = last.count;
      }
    } catch (err) {
      closeSync(this.#fd);
      throw err;
    }
    // A resumed log: the first row of this run says how many rows it adopted after the last checkpoint.
    // Rows there could have been rewritten while the node was down (the unkeyed chain cannot tell), and
    // this run's next checkpoint will cover them, so the adoption is recorded where verify's reader sees it.
    this.#start = this.#seq;
    this.#resumed = this.#seq > 0 ? { fromSeq: this.#seq, unanchored: this.#seq - this.#checkpointedCount } : undefined;
    this.#timer = setInterval(() => {
      this.#checkpointIfPending();
    }, options.checkpointMs);
    this.#timer.unref();
  }

  append(event: string, fields: AuditFields): void {
    if (this.#closed) throw new Error("the audit store is closed");
    if (this.#torn) throw new Error("the audit log ends in a torn row: the store writes nothing after it (AU-3, AU-20)");
    if (this.#unsynced) throw new Error("the audit anchor's last checkpoint was written but not synced: the store writes nothing after it (AU-3, AU-24)");
    if (this.#logUnsynced !== undefined) throw this.#logUnsynced;
    // AU-33 (R3): the adoption counts as recorded only once its row is written. A write that throws (ENOSPC) leaves
    // it pending, so this run signs nothing for rows it never recorded adopting, and its next row tries again.
    const r = this.#resumed;
    if (r !== undefined) {
      this.#appendRow("audit-resumed", r);
      this.#resumed = undefined;
      this.#checkpointIfDue();
    }
    this.#appendRow(event, fields);
    this.#checkpointIfDue();
  }

  /** One row: shaped, chained, and written in one write (AU-3). */
  #appendRow(event: string, fields: AuditFields): void {
    const shaped = shapeRow(event, fields, this.digester);
    const row: AuditRow = { seq: this.#seq, time: new Date(this.#now()).toISOString(), event: shaped.event, principal: shaped.principal, fields: shaped.fields, prev: this.#prev };
    const line = rowLine(row);
    // AU-33 (R3): a row counts as written only when all of it is (writeWhole); a torn row never advances the chain,
    // nor clears a pending adoption. A write that fails after part of the row was written
    // leaves the row torn: the store then writes nothing after it, so it stays the log's final line, and the next
    // start refuses the log (AU-3, AU-20).
    writeWhole(this.#fd, Buffer.from(`${line}\n`, "utf8"), "log", () => {
      this.#torn = true;
    });
    this.#seq += 1;
    this.#prev = lineHash(line);
  }

  /** A checkpoint at the row interval (AU-9). */
  #checkpointIfDue(): void {
    if (this.#seq - this.#checkpointedCount >= this.#rowsEvery) this.#checkpoint();
  }

  flush(): void {
    this.#syncLog();
  }

  checkpoint(): void {
    this.#checkpointIfPending();
  }

  /** AU-9 (R6): fsyncs the log. After an fsync that failed, a later one can report success for rows the kernel dropped,
   *  so the first failure stops the store: every later append and flush throws it, and nothing more is signed. */
  #syncLog(): void {
    if (this.#logUnsynced !== undefined) throw this.#logUnsynced;
    try {
      fsyncSync(this.#fd);
    } catch (err) {
      // R7: a durable record of the failure, beside the log (R8), so the next start refuses until the recovery step. R8:
      // if it cannot be written, the error every caller gets from here on says so (AU-9).
      const code = (err as { code?: unknown } | null)?.code;
      let unsynced: LogUnsynced;
      try {
        writeUnsyncedMarker(this.#marker, { count: this.#checkpointedCount, start: this.#start, seq: this.#seq, error: typeof code === "string" && /^[A-Z0-9_]{1,32}$/.test(code) ? code : "unknown" });
        unsynced = new LogUnsynced(err);
      } catch (markerErr) {
        unsynced = new LogUnsynced(err, markerErr);
      }
      this.#logUnsynced = unsynced;
      throw unsynced;
    }
  }

  /** The log's descriptor, read-only use: the row mirror reads back what one append wrote (AU-29). */
  get logFd(): number {
    return this.#fd;
  }

  /** AU-33 (R2): only rows this run's audit-resumed row has recorded are anchored. A run that wrote no row signs nothing:
   *  under the journal anchor, whose runs each start at seq 0 knowing no earlier checkpoint, its close would otherwise
   *  sign the last run's count again, which verify rightly reads as a replay. */
  #checkpointIfPending(): void {
    if (!this.#closed && this.#logUnsynced === undefined && this.#resumed === undefined && this.#seq > this.#checkpointedCount) this.#checkpoint();
  }

  /** Signs and anchors the head (AU-9, AU-10). The log is fsync-ed first, so a checkpoint never
   *  covers a row that is not on disk. */
  #checkpoint(): void {
    this.#syncLog();
    const unsigned = { kid: this.#signer.kid, seq: this.#checkpointSeq, head: this.#prev, count: this.#seq, time: new Date(this.#now()).toISOString() };
    const sig = Buffer.from(this.#signer.sign(checkpointPayload(unsigned))).toString("base64url");
    try {
      this.#anchor.append(checkpointLine({ ...unsigned, sig }));
    } catch (err) {
      if (!(err instanceof AnchorUnsynced)) throw err;
      // R5: the line is in the anchor though not synced, so it counts as written: close then signs nothing again under
      // its seq (checkpoint-replayed). The store writes no row after it.
      this.#checkpointSeq += 1;
      this.#checkpointedCount = this.#seq;
      this.#unsynced = true;
      throw err;
    }
    this.#checkpointSeq += 1;
    this.#checkpointedCount = this.#seq;
  }

  close(): Promise<void> {
    if (this.#closed) return Promise.resolve();
    clearInterval(this.#timer);
    try {
      this.#checkpointIfPending();
    } finally {
      this.#closed = true;
      closeSync(this.#fd);
      this.#anchor.close();
    }
    return Promise.resolve();
  }
}
