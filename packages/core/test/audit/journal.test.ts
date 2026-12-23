// CSR-WO-3003 §2 (the gate's G2; audit/RULES.md AU-28 to AU-32): the journal as the anchor. The anchor and the row
// mirror write through a seam here (what they would write to standard output is captured), so every case is
// hermetic; the real journal round trip, through a transient system unit, is in systemd-real.test.ts on the CI
// runner. The export `audit verify` reads is what `journalctl _SYSTEMD_UNIT=<unit> --output=cat` prints: each line
// the unit wrote, in order, with whatever else the process printed between them.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs, { fstatSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import process from "node:process";

import { runAudit } from "../../src/audit/cli.ts";
import { auditFromEnv, AuditConfigError, openAuditStore } from "../../src/audit/config.ts";
import { keyedDigester } from "../../src/audit/digest.ts";
import { ANCHOR_PREFIX, anchorLinesOfExport, blockingStdoutRefusal, JournalAnchor, journalStreamRefusal, MirroredStore, ROW_PREFIX, verifyJournalAudit } from "../../src/audit/journal.ts";
import { signerFromPem } from "../../src/audit/signer.ts";
import { FileAnchor, JsonLinesStore, MemoryAnchor } from "../../src/audit/store.ts";
import { verifyAudit } from "../../src/audit/verify.ts";
import { withinBound } from "../fixtures/wall-clock.ts";
import { auditKit, type AuditKit } from "./keys.ts";
import { ONLY_LINUX, ONLY_POSIX } from "../fixtures/platform.ts";

/** What one run writes to standard output: anchor and mirror lines, as the journal would hold them. */
class Captured {
  readonly out: string[] = [];
  write = (text: string): void => {
    this.out.push(text);
  };
}

const store = (kit: AuditKit, out: Captured, rows = 3): JsonLinesStore => new JsonLinesStore({ log: kit.log, anchor: new JournalAnchor(out.write), anchorText: "", digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: rows, checkpointMs: 3_600_000 });
const rowsOf = (s: { append: JsonLinesStore["append"] }, n: number, from = 0): void => {
  for (let i = 0; i < n; i++) s.append("tool-call", { tool: "notes.read", outcome: "ok", args: "a".repeat(64), principal: `p${String(from + i)}` });
};

/** R3: the next write to `fd` alone throws ENOSPC, as a full disk would, through fs.writeSync as the store imported it
 *  (syncBuiltinESMExports carries the replacement to named imports). Returns the restore. */
function failNextWrite(fd: number): () => void {
  const real = fs.writeSync;
  let armed = true;
  const failing = function (this: unknown, ...a: unknown[]): number {
    if (armed && a[0] === fd) {
      armed = false;
      throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
    }
    return Reflect.apply(real, this, a) as number;
  };
  fs.writeSync = failing;
  syncBuiltinESMExports();
  return () => {
    fs.writeSync = real;
    syncBuiltinESMExports();
  };
}

/** As a full disk does: the next write on `fd` takes part of what it is given and returns that short count, and the
 *  write after it fails (EFBIG, as RLIMIT_FSIZE gives). A string or a buffer, from any offset. */
function shortThenFail(fd: number): () => void {
  const real = fs.writeSync;
  let step = 0;
  const failing = function (this: unknown, ...a: unknown[]): number {
    if (a[0] === fd && step === 0) {
      step = 1;
      const whole = typeof a[1] === "string" ? Buffer.from(a[1], "utf8") : (a[1] as Buffer).subarray(typeof a[2] === "number" ? a[2] : 0);
      return Reflect.apply(real, this, [fd, whole.subarray(0, Math.floor(whole.length / 2))]) as number;
    }
    if (a[0] === fd && step === 1) {
      step = 2;
      throw Object.assign(new Error("EFBIG: file too large, write"), { code: "EFBIG" });
    }
    return Reflect.apply(real, this, a) as number;
  };
  fs.writeSync = failing;
  syncBuiltinESMExports();
  return () => {
    fs.writeSync = real;
    syncBuiltinESMExports();
  };
}

/** Two runs of a node over one log, each with its own journal anchor (seq from 0), and noise between their lines. */
async function twoRuns(): Promise<{ kit: AuditKit; exportText: string; anchorLines: string[] }> {
  const kit = auditKit();
  const first = new Captured();
  const a = store(kit, first);
  a.append("manifest-loaded", { path: "/srv/pins/teaching.json", sha256: "b".repeat(64) });
  rowsOf(a, 6);
  await a.close();
  const second = new Captured();
  const b = store(kit, second);
  rowsOf(b, 4, 6);
  await b.close();
  const text = [...first.out, "clearseal-node: listening on 127.0.0.1:8080\n", "an edition's own line\n", ...second.out].join("");
  const anchorLines = text.split("\n").filter((l) => l.startsWith(ANCHOR_PREFIX));
  return { kit, exportText: text, anchorLines };
}

void describe("CSR-WO-3003 §2: the journal anchor writes each checkpoint once, prefixed, synchronously (AU-28)", () => {
  void it("each checkpoint is one write of one prefixed line, and nothing else goes to the anchor", async () => {
    const kit = auditKit();
    const out = new Captured();
    const s = store(kit, out);
    rowsOf(s, 7);
    await s.close();
    console.log(`JOURNAL anchor writes:\n${out.out.join("")}`);
    assert.equal(out.out.length, 3, "rows 3 and 6, and one at close for the seventh");
    for (const w of out.out) assert.match(w, /^clearseal-anchor \{"count":\d+,"head":"[0-9a-f]{64}","kid":"test-ckpt-1","seq":\d+,"sig":"[A-Za-z0-9_-]+","time":"[^"]+"\}\n$/);
    assert.deepEqual(out.out.map((w) => (JSON.parse(w.slice(ANCHOR_PREFIX.length)) as { seq: number; count: number }).seq), [0, 1, 2]);
  });

  void it("a write that fails throws out of append, as a file anchor's does: the node does not go on unanchored", () => {
    const kit = auditKit();
    const s = new JsonLinesStore({ log: kit.log, anchor: new JournalAnchor(() => {
      throw new Error("EPIPE");
    }), anchorText: "", digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: 1, checkpointMs: 3_600_000 });
    assert.throws(() => s.append("manifest-loaded", { path: "/p", sha256: "b".repeat(64) }), /EPIPE/);
  });

  void it("at start, standard output must be the stream JOURNAL_STREAM names: unset, malformed, another stream and a closed descriptor are refused", () => {
    const st = { dev: 64769n, ino: 5541n, isSocket: () => true };
    assert.equal(journalStreamRefusal("64769:5541", () => st), undefined);
    assert.match(journalStreamRefusal(undefined, () => st) ?? "", /JOURNAL_STREAM is not set/);
    assert.match(journalStreamRefusal("x:1", () => st) ?? "", /not device:inode/);
    assert.match(journalStreamRefusal("64769:5542", () => st) ?? "", /redirected/);
    assert.match(journalStreamRefusal("64769:5541", () => {
      throw new Error("EBADF");
    }) ?? "", /closed/);
  });

  void it("AU-28 (R2): standard output must be a socket: a FIFO or a regular file whose device and inode JOURNAL_STREAM names is refused, by fstat", () => {
    // By the seam on every platform: the right device and inode on anything but a socket is refused.
    assert.match(journalStreamRefusal("64769:5541", () => ({ dev: 64769n, ino: 5541n, isSocket: () => false })) ?? "accepted", /not a socket/);
  });

  // By fstat, where the journal anchor is (Linux): a real FIFO, file and Unix socket in a fresh directory.
  void it("AU-28 (R2): by fstat, a real FIFO or regular file JOURNAL_STREAM names is refused, and a connected Unix socket is accepted", { skip: ONLY_LINUX }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "clearseal-au28-"));
    const server = createServer();
    try {
      const fifo = join(dir, "fifo");
      execFileSync("mkfifo", [fifo]);
      const file = join(dir, "file");
      writeFileSync(file, "");
      const named = (path: string): string => {
        const st = statSync(path, { bigint: true });
        return `${String(st.dev)}:${String(st.ino)}`;
      };
      for (const path of [fifo, file]) {
        const refusal = journalStreamRefusal(named(path), () => statSync(path, { bigint: true }));
        assert.match(refusal ?? "accepted", /not a socket/, path);
      }
      // A connected Unix stream socket JOURNAL_STREAM names is accepted, as systemd connects one.
      const path = join(dir, "journal.sock");
      await new Promise<void>((r) => server.listen(path, r));
      const client = connect(path);
      await once(client, "connect");
      const fd = (client as unknown as { _handle: { fd: number } })._handle.fd;
      const st = fstatSync(fd, { bigint: true });
      assert.equal(journalStreamRefusal(`${String(st.dev)}:${String(st.ino)}`, () => fstatSync(fd, { bigint: true })), undefined);
      client.destroy();
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

void describe("CSR-WO-3003 §2: the settings (AU-28, AU-29)", () => {
  const own = (): string => {
    const st = fstatSync(1, { bigint: true });
    return `${String(st.dev)}:${String(st.ino)}`;
  };
  const journalEnv = (kit: AuditKit, extra: Record<string, string> = {}): Record<string, string> => {
    const env: Record<string, string> = { ...kit.env, AUDIT_ANCHOR_SINK: "stdout-journal", JOURNAL_STREAM: own(), ...extra };
    delete env["AUDIT_ANCHOR"];
    return env;
  };

  void it("stdout-journal needs no AUDIT_ANCHOR, refuses one set beside it, and the mirror is on or off", () => {
    const kit = auditKit();
    if (process.platform !== "linux") {
      assert.throws(() => auditFromEnv(journalEnv(kit)), (e: unknown) => e instanceof AuditConfigError && /is for Linux, where systemd's journal is/.test(e.message));
      return;
    }
    const mode = auditFromEnv(journalEnv(kit, { AUDIT_JOURNAL_MIRROR: "on" }));
    assert.ok(mode.mode === "store");
    assert.deepEqual([mode.anchor, mode.mirror], [undefined, true]);
    assert.throws(() => auditFromEnv({ ...journalEnv(kit), AUDIT_ANCHOR: kit.anchor }), (e: unknown) => e instanceof AuditConfigError && /choose one anchor/.test(e.message));
    assert.throws(() => auditFromEnv(journalEnv(kit, { AUDIT_JOURNAL_MIRROR: "yes" })), /AUDIT_JOURNAL_MIRROR is "on" or "off"/);
    assert.throws(() => auditFromEnv(journalEnv(kit, { AUDIT_ANCHOR_SINK: "syslog" })), /AUDIT_ANCHOR_SINK is "file" \(the default\) or "stdout-journal"/);
    assert.throws(() => auditFromEnv(journalEnv(kit, { JOURNAL_STREAM: "1:1" })), /standard output is not the stream JOURNAL_STREAM names/);
  });

  void it("the file anchor is the default and still needs AUDIT_ANCHOR; the mirror without the journal, and either under seam-only, is refused", () => {
    const kit = auditKit();
    const mode = auditFromEnv(kit.env);
    assert.ok(mode.mode === "store");
    assert.deepEqual([mode.anchor, mode.mirror], [kit.anchor, false]);
    const noAnchor: Record<string, string> = { ...kit.env };
    delete noAnchor["AUDIT_ANCHOR"];
    assert.throws(() => auditFromEnv(noAnchor), /AUDIT_ANCHOR missing/);
    assert.throws(() => auditFromEnv({ ...kit.env, AUDIT_JOURNAL_MIRROR: "on" }), /without AUDIT_ANCHOR_SINK=stdout-journal/);
    assert.throws(() => auditFromEnv({ AUDIT_STORE: "seam-only", AUDIT_ANCHOR_SINK: "stdout-journal" }), /AUDIT_STORE=seam-only while the store is configured \(AUDIT_ANCHOR_SINK\)/);
  });

  void it("a journal-anchored store opens with no anchor file, and starts its checkpoints at 0 with every earlier row reported unanchored", async () => {
    const kit = auditKit();
    if (process.platform !== "linux") {
      assert.throws(() => auditFromEnv(journalEnv(kit)), AuditConfigError);
      return;
    }
    const env = journalEnv(kit);
    const s1 = openAuditStore(auditFromEnv(env));
    assert.ok(s1 !== undefined);
    // Its checkpoints go to this process's standard output: this test's runner reads them as noise.
    s1.append("manifest-loaded", { path: "/p", sha256: "b".repeat(64) });
    await s1.close();
    const s2 = openAuditStore(auditFromEnv(env));
    assert.ok(s2 !== undefined);
    s2.append("manifest-loaded", { path: "/p", sha256: "b".repeat(64) });
    await s2.close();
    const rows = readFileSync(kit.log, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l) as { event: string; fields: Record<string, unknown> });
    assert.deepEqual(rows.map((r) => r.event), ["manifest-loaded", "audit-resumed", "manifest-loaded"]);
    assert.deepEqual(rows[1]?.fields, { fromSeq: 1, unanchored: 1 });
    // AUDIT_JOURNAL_MIRROR=on is the mirrored store, never a setting read and ignored.
    const s3 = openAuditStore(auditFromEnv(journalEnv(kit, { AUDIT_JOURNAL_MIRROR: "on" })));
    assert.ok(s3 instanceof MirroredStore, "the mirror setting wraps the store");
    await s3.close();
  });
});

void describe("CSR-WO-3003 §2: the row mirror is best effort and counted (AU-29)", () => {
  void it("each row is mirrored after its log write, prefixed, and the mirror's lines are the log's bytes", async () => {
    const kit = auditKit();
    const out = new Captured();
    const inner = store(kit, out, 100);
    const s = new MirroredStore(inner, inner.logFd, out.write);
    rowsOf(s, 2);
    await s.close();
    const log = readFileSync(kit.log, "utf8").trimEnd().split("\n");
    const mirrored = out.out.join("").split("\n").filter((l) => l.startsWith(ROW_PREFIX)).map((l) => l.slice(ROW_PREFIX.length));
    assert.deepEqual(mirrored, log);
  });

  void it("a failed mirror never throws and leaves append's result unchanged; the count is the next row, chained and signed", async () => {
    const kit = auditKit();
    const out = new Captured();
    const inner = store(kit, out, 100);
    let failing = true;
    let now = 1_000_000;
    const s = new MirroredStore(inner, inner.logFd, (text) => {
      if (failing && text.startsWith(ROW_PREFIX)) throw new Error("EAGAIN");
      out.write(text);
    }, () => now);
    // The first failure is reported before the next row; then at most once a minute while failures go on.
    assert.doesNotThrow(() => rowsOf(s, 3));
    assert.equal(s.pendingFailures, 3, "the count row before the second row carried the first failure; its own mirror and the next two rows failed since");
    now += 60_000;
    failing = false;
    rowsOf(s, 1, 3);
    assert.equal(s.pendingFailures, 0);
    failing = true;
    rowsOf(s, 1, 4);
    await s.close();
    const rows = readFileSync(kit.log, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l) as { event: string; fields: Record<string, unknown> });
    console.log(`JOURNAL mirror rows: ${rows.map((r) => `${r.event}${r.event === "audit-mirror-failed" ? JSON.stringify(r.fields) : ""}`).join(", ")}`);
    assert.deepEqual(rows.map((r) => r.event), ["tool-call", "audit-mirror-failed", "tool-call", "tool-call", "audit-mirror-failed", "tool-call", "tool-call", "audit-mirror-failed"]);
    assert.deepEqual(rows.filter((r) => r.event === "audit-mirror-failed").map((r) => r.fields), [{ count: 1 }, { count: 3 }, { count: 1 }]);
    // The final checkpoint covers the close-time count row: it is signed evidence, not a counter in memory.
    const last = out.out.filter((w) => w.startsWith(ANCHOR_PREFIX)).pop() as string;
    assert.equal((JSON.parse(last.slice(ANCHOR_PREFIX.length)) as { count: number }).count, rows.length);
  });
});

void describe("CSR-WO-3003 §2: audit verify on a journal export (AU-31, AU-32)", () => {
  void it("a clean chain over two runs verifies clean: each run's seq from 0, counts growing, the other lines ignored", async () => {
    const { kit, exportText } = await twoRuns();
    const r = verifyJournalAudit(readFileSync(kit.log), exportText, kit.allowlist);
    console.log(`JOURNAL verify clean → exit ${String(r.exitCode)}, ${String(r.rows)} rows, ${String(r.checkpoints)} checkpoints, ${String(r.unanchored)} unanchored`);
    assert.deepEqual([r.exitCode, r.findings, r.unanchored], [0, [], 0]);
    assert.equal(r.checkpoints, anchorLinesOfExport(exportText).lines.length);
  });

  void it("a truncated log is tampering, named by the checkpoint that covers more rows than the log holds", async () => {
    const { kit, exportText } = await twoRuns();
    const log = readFileSync(kit.log, "utf8").trimEnd().split("\n");
    const r = verifyJournalAudit(`${log.slice(0, -2).join("\n")}\n`, exportText, kit.allowlist);
    console.log(`JOURNAL verify truncated → exit ${String(r.exitCode)}; first: ${r.findings[0]?.kind} at ${r.findings[0]?.where}`);
    assert.equal(r.exitCode, 1);
    assert.ok(r.findings.some((f) => f.kind === "truncated-behind-checkpoint"), JSON.stringify(r.findings));
  });

  void it("a dropped checkpoint is checkpoint-dropped, exit 4: AU-12's window widened, not tampering", async () => {
    const { kit, exportText, anchorLines } = await twoRuns();
    const dropped = exportText.replace(`${anchorLines[1] as string}\n`, "");
    const r = verifyJournalAudit(readFileSync(kit.log), dropped, kit.allowlist);
    console.log(`JOURNAL verify dropped → exit ${String(r.exitCode)}; ${r.findings.map((f) => `${f.kind} at ${f.where}: ${f.detail}`).join(" | ")}`);
    assert.equal(r.exitCode, 4);
    assert.deepEqual(r.findings.map((f) => f.kind), ["checkpoint-dropped"]);
    // A run's first checkpoint dropped: the next arrives with seq 1, after the earlier run's last.
    const secondRunFirst = anchorLines.find((l, i) => i > 0 && (JSON.parse(l.slice(ANCHOR_PREFIX.length)) as { seq: number }).seq === 0) as string;
    const r2 = verifyJournalAudit(readFileSync(kit.log), exportText.replace(`${secondRunFirst}\n`, ""), kit.allowlist);
    assert.deepEqual([r2.exitCode, r2.findings.map((f) => f.kind)], [4, ["checkpoint-dropped"]]);
  });

  void it("a duplicated, a reordered and a forged checkpoint line are tampering; so is an edited row behind a checkpoint", async () => {
    const { kit, exportText, anchorLines } = await twoRuns();
    const log = readFileSync(kit.log);
    const first = anchorLines[0] as string;
    const dup = verifyJournalAudit(log, `${exportText}${first}\n`, kit.allowlist);
    assert.deepEqual([dup.exitCode, dup.findings[0]?.kind], [1, "checkpoint-replayed"]);
    const swapped = exportText.replace(`${anchorLines[0] as string}\n`, "@@").replace(`${anchorLines[1] as string}\n`, `${anchorLines[0] as string}\n`).replace("@@", `${anchorLines[1] as string}\n`);
    assert.equal(verifyJournalAudit(log, swapped, kit.allowlist).exitCode, 1);
    const forged = first.replace(/"count":\d+/, '"count":999');
    const f = verifyJournalAudit(log, `${exportText}${forged}\n`, kit.allowlist);
    assert.ok(f.findings.some((x) => x.kind === "bad-signature"), JSON.stringify(f.findings));
    const rows = log.toString("utf8").trimEnd().split("\n");
    rows[1] = (rows[1] as string).replace('"p0"', '"pX"');
    assert.equal(verifyJournalAudit(`${rows.join("\n")}\n`, exportText, kit.allowlist).exitCode, 1);
  });

  void it("an export with no checkpoint leaves the log unanchored (exit 4), and one with no prefix line at all is not read as clean", async () => {
    const { kit } = await twoRuns();
    const r = verifyJournalAudit(readFileSync(kit.log), "clearseal-node: started\n", kit.allowlist);
    assert.deepEqual([r.exitCode, r.findings], [4, []]);
    assert.equal(r.unanchored, r.rows);
  });

  void it("npm run audit -- verify --anchor-journal reads the export, and the file mode is unchanged", async () => {
    const { kit, exportText, anchorLines } = await twoRuns();
    const exported = join(kit.dir, "anchor-export.txt");
    writeFileSync(exported, exportText);
    const out: string[] = [];
    assert.equal(runAudit(["verify", "--log", kit.log, "--anchor-journal", exported, "--keys", kit.keysFile], (l) => out.push(l), (l) => out.push(l)), 0);
    writeFileSync(exported, exportText.replace(`${anchorLines[1] as string}\n`, ""));
    assert.equal(runAudit(["verify", "--log", kit.log, "--anchor-journal", exported, "--keys", kit.keysFile], (l) => out.push(l), (l) => out.push(l)), 4);
    console.log(`JOURNAL cli:\n${out.join("\n")}`);
    assert.match(out.join("\n"), /audit verify: DROPPED/);
    assert.equal(runAudit(["verify", "--log", kit.log, "--anchor", exported, "--anchor-journal", exported, "--keys", kit.keysFile], () => undefined, () => undefined), 2, "one anchor, never both");
    // The file anchor's own form: a journal export handed to --anchor is not a file anchor.
    assert.equal(runAudit(["verify", "--log", kit.log, "--anchor", exported, "--keys", kit.keysFile], () => undefined, () => undefined), 1);
  });
});

/** Three runs of a node over one log, each run's anchor lines kept apart. */
async function threeRuns(): Promise<{ kit: AuditKit; runs: string[][] }> {
  const kit = auditKit();
  const runs: string[][] = [];
  for (let r = 0; r < 3; r++) {
    const out = new Captured();
    const s = store(kit, out);
    if (r === 0) s.append("manifest-loaded", { path: "/srv/pins/teaching.json", sha256: "b".repeat(64) });
    rowsOf(s, 6, r * 6);
    await s.close();
    runs.push(out.out);
  }
  return { kit, runs };
}

void describe("CSR-WO-3003 R1: audit verify on a journal export, bounded and complete (AU-31, AU-32)", () => {
  void it("AU-31 (R1): an export of hundreds of junk runs, at its end or between genuine checkpoints, reads and checks the log once, and every junk line is reported", async () => {
    const kit = auditKit();
    const out = new Captured();
    const s = store(kit, out, 50);
    rowsOf(s, 2000);
    await s.close();
    const log = readFileSync(kit.log);
    const logLength = readFileSync(kit.log, "utf8").length;
    const junkLine = `${ANCHOR_PREFIX}{"seq":0}\n`;
    // The work counts: how many times the log's bytes are decoded, and how many times its text is cut into lines.
    // Every pass over the log does both, so a reading of it per run would show here as one per run.
    type Decode = (this: unknown, input?: unknown, options?: unknown) => string;
    type Split = (this: unknown, ...args: unknown[]) => string[];
    const decoder = TextDecoder.prototype as unknown as { decode: Decode };
    const strings = String.prototype as unknown as { split: Split };
    const decode = Reflect.get(decoder, "decode");
    const split = Reflect.get(strings, "split");
    const measure = (exportText: string): { reads: number; passes: number; report: ReturnType<typeof verifyJournalAudit> } => {
      let reads = 0;
      let passes = 0;
      decoder.decode = function (this: unknown, input?: unknown, options?: unknown): string {
        // R5: the complete lines are decoded as a view of the log's bytes.
        if (input instanceof Uint8Array && input.buffer === log.buffer) reads++;
        return Reflect.apply(decode, this, [input, options]);
      };
      strings.split = function (this: unknown, ...args: unknown[]): string[] {
        if (typeof this === "string" && this.length === logLength) passes++;
        return Reflect.apply(split, this, args);
      };
      try {
        const report = verifyJournalAudit(log, exportText, kit.allowlist);
        return { reads, passes, report };
      } finally {
        decoder.decode = decode;
        strings.split = split;
      }
    };
    for (const junk of [30, 300]) {
      const atEnd = measure(out.out.join("") + junkLine.repeat(junk));
      const between = measure(out.out.map((l, i) => (i < junk ? l + junkLine : l)).join("") + junkLine.repeat(Math.max(0, junk - out.out.length)));
      for (const [label, m] of [["at the end", atEnd], ["between", between]] as const) {
        console.log(`JOURNAL ${String(junk)} junk lines ${label}: the log decoded ${String(m.reads)} time(s), cut into lines ${String(m.passes)} time(s), exit ${String(m.report.exitCode)}`);
        assert.deepEqual([m.reads, m.passes], [1, 1], `${label}, ${String(junk)} junk lines: one reading and one pass of the log`);
        assert.equal(m.report.exitCode, 1);
        assert.equal(m.report.findings.filter((f) => f.kind === "malformed-checkpoint").length, junk, `${label}: each junk line is a finding`);
      }
    }
  });

  void it("SYS-9, SYS-14 (R1): a restart's started row, and the node's cage-revoked row with and without a unit, are rows the store writes as given", async () => {
    const kit = auditKit();
    const s = store(kit, new Captured());
    s.append("service-call", { tool: "restarter", op: "restart", unit: "web.service", phase: "started", principal: "p1" });
    s.append("service-call", { tool: "restarter", op: "restart", unit: "web.service", phase: "ended", outcome: "refused", reason: "revoked", principal: "p1" });
    s.append("cage-revoked", { kind: "svc", op: "restart", unit: "web.service" });
    s.append("cage-revoked", { kind: "fs", op: "open" });
    await s.close();
    const rows = readFileSync(kit.log, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l) as { event: string; principal: string; fields: Record<string, unknown> });
    assert.deepEqual(rows.map((r) => [r.event, r.principal, r.fields]), [
      ["service-call", "p1", { tool: "restarter", op: "restart", unit: "web.service", phase: "started" }],
      ["service-call", "p1", { tool: "restarter", op: "restart", unit: "web.service", phase: "ended", outcome: "refused", reason: "revoked" }],
      ["cage-revoked", "node", { kind: "svc", op: "restart", unit: "web.service" }],
      ["cage-revoked", "node", { kind: "fs", op: "open" }],
    ]);
  });

  void it("AU-32 (R1): a run's closing checkpoints, or a whole middle run's, missing from the export is checkpoint-dropped at the next run's start, exit 4; three clean runs stay exit 0", async () => {
    const { kit, runs } = await threeRuns();
    const log = readFileSync(kit.log);
    const [one, two, three] = runs as [string[], string[], string[]];
    const clean = verifyJournalAudit(log, [...one, ...two, ...three].join(""), kit.allowlist);
    assert.deepEqual([clean.exitCode, clean.findings], [0, []]);
    const starts = readFileSync(kit.log, "utf8").trimEnd().split("\n").flatMap((l, i) => ((JSON.parse(l) as { event: string }).event === "audit-resumed" ? [i + 1] : []));
    assert.equal(starts.length, 2, "each later run begins with audit-resumed");
    const middleGone = verifyJournalAudit(log, [...one, ...three].join(""), kit.allowlist);
    console.log(`JOURNAL middle run dropped → exit ${String(middleGone.exitCode)}; ${middleGone.findings.map((f) => `${f.kind} at ${f.where}`).join(" | ")}`);
    assert.deepEqual([middleGone.exitCode, middleGone.findings.map((f) => [f.kind, f.where])], [4, [["checkpoint-dropped", `log line ${String(starts[1])}`]]]);
    const closingGone = verifyJournalAudit(log, [...one.slice(0, -1), ...two, ...three].join(""), kit.allowlist);
    console.log(`JOURNAL a run's closing checkpoint dropped → exit ${String(closingGone.exitCode)}; ${closingGone.findings.map((f) => `${f.kind} at ${f.where}`).join(" | ")}`);
    assert.deepEqual([closingGone.exitCode, closingGone.findings.map((f) => [f.kind, f.where])], [4, [["checkpoint-dropped", `log line ${String(starts[0])}`]]]);
  });

  void it("AU-33 (R2): a run that opens the store and closes before its first row signs nothing; one such run, or two in a row, between runs with rows verifies clean, and a replayed checkpoint is still tampering", async () => {
    const kit = auditKit();
    const runs: string[][] = [];
    const logs: Buffer[] = [];
    for (const n of [6, 0, 0, 4]) {
      const out = new Captured();
      const s = store(kit, out);
      if (runs.length === 0) s.append("manifest-loaded", { path: "/srv/pins/teaching.json", sha256: "b".repeat(64) });
      rowsOf(s, n, runs.length * 6);
      await s.close();
      runs.push(out.out);
      logs.push(readFileSync(kit.log));
    }
    const [one, empty, again, last] = runs as [string[], string[], string[], string[]];
    const log = logs[3] as Buffer;
    console.log(`JOURNAL empty runs wrote ${String(empty.length)} and ${String(again.length)} anchor lines`);
    assert.deepEqual([empty, again], [[], []], "an empty run writes nothing to the anchor");
    const afterOne = verifyJournalAudit(logs[1] as Buffer, [...one, ...empty].join(""), kit.allowlist);
    const afterTwo = verifyJournalAudit(log, [...one, ...empty, ...again, ...last].join(""), kit.allowlist);
    assert.deepEqual([afterOne.exitCode, afterOne.findings], [0, []], "one empty run after a run with rows verifies clean");
    assert.deepEqual([afterTwo.exitCode, afterTwo.findings], [0, []], "two empty runs between runs with rows verify clean");
    // A genuine replay is still found: the first run's closing checkpoint repeated after the last run's.
    const replay = verifyJournalAudit(log, [...one, ...last, one[one.length - 1] as string].join(""), kit.allowlist);
    assert.ok(replay.findings.some((f) => f.kind === "checkpoint-replayed"), JSON.stringify(replay.findings));
    assert.equal(replay.exitCode, 1);
  });

  void it("AU-33 (R3): a run whose first write fails (ENOSPC) signs nothing at close, so it neither replays a checkpoint (journal anchor) nor anchors rows it never recorded adopting (file anchor)", async () => {
    // The journal anchor: runs of 3 rows, then a run whose first write fails, then 2 rows.
    const kit = auditKit();
    const runs: string[][] = [];
    for (const step of ["rows", "enospc", "rows"] as const) {
      const out = new Captured();
      const s = store(kit, out);
      if (step === "rows") rowsOf(s, runs.length === 0 ? 3 : 2, runs.length * 3);
      else {
        const restore = failNextWrite(s.logFd);
        try {
          assert.throws(() => {
            rowsOf(s, 1, 90);
          }, /ENOSPC/);
        } finally {
          restore();
        }
      }
      await s.close();
      runs.push(out.out);
    }
    console.log(`JOURNAL the failed run wrote ${String(runs[1]?.length)} anchor line(s)`);
    assert.deepEqual(runs[1], [], "the run whose first write failed signed nothing");
    const journal = verifyJournalAudit(readFileSync(kit.log), runs.flat().join(""), kit.allowlist);
    assert.deepEqual([journal.exitCode, journal.findings], [0, []], "and the honest sequence verifies clean");

    // The file anchor: a run that crashed with 3 rows unanchored, then a run whose first write fails, then 2 rows.
    const fileKit = auditKit();
    const anchor = new MemoryAnchor();
    const opened = (): JsonLinesStore => new JsonLinesStore({ log: fileKit.log, anchor, anchorText: anchor.text(), digester: keyedDigester(fileKit.digestKid, fileKit.digestKey), signer: signerFromPem(fileKit.kid, fileKit.signingPem), checkpointRows: 1000, checkpointMs: 3_600_000 });
    rowsOf(opened(), 3); // never closed: the crash
    const before = anchor.lines.length;
    const failed = opened();
    const restore = failNextWrite(failed.logFd);
    try {
      assert.throws(() => {
        rowsOf(failed, 1, 90);
      }, /ENOSPC/);
    } finally {
      restore();
    }
    await failed.close();
    assert.equal(anchor.lines.length, before, "the run whose first write failed anchored none of the crashed run's rows");
    const last = opened();
    rowsOf(last, 2, 3);
    await last.close();
    const resumed = readFileSync(fileKit.log, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l) as { event: string; fields: Record<string, unknown> }).filter((r) => r.event === "audit-resumed");
    console.log(`AUDIT the run after the failed one: ${JSON.stringify(resumed.map((r) => r.fields))}`);
    assert.deepEqual(resumed.map((r) => r.fields["unanchored"]), [3], "the next run records adopting the crashed run's 3 rows");
    const file = verifyAudit(readFileSync(fileKit.log), anchor.text(), fileKit.allowlist);
    console.log(`AUDIT file anchor after a crash and a failed run → exit ${String(file.exitCode)}; ${file.findings.map((f) => f.kind).join(" | ")}`);
    assert.deepEqual([file.exitCode, file.findings], [0, []], "and the honest sequence verifies clean");
  });

  void it("AU-33, AU-3 (R3): a run whose first row the disk takes only part of (a short write, then an error) signs nothing at close, writes nothing after the torn row, and the next start refuses the log", async () => {
    const kit = auditKit();
    const anchor = new MemoryAnchor();
    const opened = (): JsonLinesStore => new JsonLinesStore({ log: kit.log, anchor, anchorText: anchor.text(), digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: 1000, checkpointMs: 3_600_000 });
    rowsOf(opened(), 3); // never closed: the crash
    const before = anchor.lines.length;
    const failed = opened();
    const restore = shortThenFail(failed.logFd);
    let thrown = "";
    try {
      rowsOf(failed, 1, 90);
    } catch (err) {
      thrown = (err as Error).message;
    } finally {
      restore();
    }
    // Space is back: the run tries another row.
    let after = "";
    try {
      rowsOf(failed, 1, 91);
    } catch (err) {
      after = (err as Error).message;
    }
    await failed.close();
    const signed = anchor.lines.length - before;
    const log = readFileSync(kit.log, "utf8");
    const lines = log.split("\n");
    console.log(`AUDIT a short first write: append threw "${thrown}"; the next append threw "${after}"; the run signed ${String(signed)} checkpoint(s); the log ends ${log.endsWith("\n") ? "with" : "without"} a newline after ${String(lines.length - 1)} whole row(s)`);
    assert.match(thrown, /EFBIG/, "the write that could not finish the row is the append's error");
    assert.equal(signed, 0, "the run whose first row was torn anchored none of the crashed run's rows");
    assert.match(after, /torn row/, "and wrote nothing after the torn row");
    assert.equal(lines.length - 1, 3, "the crashed run's 3 rows are whole, and the torn row is the final line");
    assert.equal(log.endsWith("\n"), false);
    assert.throws(() => opened(), /final line is torn/, "the next start refuses the log until the operator decides (AU-20)");
    const verdict = verifyAudit(readFileSync(kit.log), anchor.text(), kit.allowlist);
    assert.deepEqual([verdict.exitCode, verdict.findings.map((f) => f.kind)], [3, ["torn-final-line"]], "verify names the torn row as a torn final line, and nothing else");
  });

  void it("AU-28 (R1): at start, a socket or FIFO on standard output still blocking, or whose flags cannot be read, refuses; a non-blocking one or a file passes", () => {
    const socket = { isSocket: () => true, isFIFO: () => false };
    const fifo = { isSocket: () => false, isFIFO: () => true };
    const file = { isSocket: () => false, isFIFO: () => false };
    const fdinfo = (flags: string) => () => `pos:\t0\nflags:\t${flags}\nmnt_id:\t15\n`;
    assert.match(blockingStdoutRefusal(fdinfo("02"), () => socket) ?? "", /still a blocking stream/);
    assert.match(blockingStdoutRefusal(fdinfo("0100002"), () => fifo) ?? "", /still a blocking stream/);
    assert.equal(blockingStdoutRefusal(fdinfo("04002"), () => socket), undefined);
    assert.equal(blockingStdoutRefusal(fdinfo("0104002"), () => fifo), undefined);
    assert.match(blockingStdoutRefusal(() => "pos:\t0\n", () => socket) ?? "", /flags cannot be read back/);
    assert.match(blockingStdoutRefusal(() => {
      throw new Error("ENOENT");
    }, () => socket) ?? "", /flags cannot be read back/, "no /proc");
    assert.equal(blockingStdoutRefusal(fdinfo("02"), () => file), undefined, "a regular file is never a journal stream; journalStreamRefusal judges it");
  });

  void it("AU-28 (R1): a journal that stops reading fails an anchor write at its budget, and the write never blocks", { skip: ONLY_LINUX }, async () => {
    const child = spawn(process.execPath, [fileURLToPath(new URL("./stalled-journal.ts", import.meta.url))], { stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.pause();
    let said = "";
    child.stderr.on("data", (d: Buffer) => {
      said += d.toString("utf8");
    });
    const exited = await new Promise<boolean>((resolve) => {
      const limit = setTimeout(() => {
        child.kill("SIGKILL");
        resolve(false);
      }, 20_000);
      child.on("exit", () => {
        clearTimeout(limit);
        resolve(true);
      });
    });
    console.log(`JOURNAL a reader that stopped: ${said.trim() || "(the write blocked)"}`);
    withinBound(exited, "the anchor write blocked on a journal that stopped reading");
    assert.match(said, /STALLED threw EAGAIN/);
  });
});

void describe("CSR-WO-3003 R4: the file anchor writes each checkpoint line whole, and nothing after a torn one (AU-3, AU-20)", () => {
  void it("AU-3, AU-20 (R4): a file anchor whose checkpoint line the disk takes only part of (a short write, then an error) fails the append, writes nothing after the torn line, verify names it (exit 3), and the next start refuses the anchor", async () => {
    const kit = auditKit();
    const anchor = new FileAnchor(kit.anchor);
    const s = new JsonLinesStore({ log: kit.log, anchor, anchorText: anchor.existing, digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: 2, checkpointMs: 3_600_000 });
    rowsOf(s, 1);
    const restore = shortThenFail(anchor.fd);
    let thrown = "";
    try {
      rowsOf(s, 1, 1); // the second row is due a checkpoint
    } catch (err) {
      thrown = (err as Error).message;
    } finally {
      restore();
    }
    // Space is back: the next row is due a checkpoint too.
    let after = "";
    try {
      rowsOf(s, 1, 2);
    } catch (err) {
      after = (err as Error).message;
    }
    let closed = "";
    try {
      await s.close();
    } catch (err) {
      closed = (err as Error).message;
    }
    const text = readFileSync(kit.anchor, "utf8");
    console.log(`AUDIT a short checkpoint write: append threw "${thrown}"; the next "${after}"; close "${closed}"; the anchor holds ${String(text.length)} bytes, ${text.endsWith("\n") ? "ending" : "not ending"} in a newline`);
    assert.match(thrown, /EFBIG/, "the write that could not finish the checkpoint line is the append's error");
    assert.match(after, /anchor ends in a torn line/, "the anchor took nothing after the torn line");
    assert.match(closed, /anchor ends in a torn line/, "nor at close");
    assert.equal(text.includes("\n"), false, "the torn line is the anchor's only and final line");
    const verdict = verifyAudit(readFileSync(kit.log), readFileSync(kit.anchor), kit.allowlist);
    assert.deepEqual([verdict.exitCode, verdict.findings.map((f) => f.kind)], [3, ["torn-final-line"]], "verify names the torn checkpoint as a torn final line, and nothing else");
    assert.throws(() => openAuditStore(auditFromEnv(kit.env)), /anchor's final line is torn/, "the next start refuses the anchor until the operator decides (AU-20)");
  });

  void it("AU-3 (R4): under a real file-size limit (ulimit -f) the file anchor's write is short and then fails: the append fails, the next writes nothing, and the next start refuses the torn anchor", { skip: ONLY_LINUX }, () => {
    const kit = auditKit();
    writeFileSync(kit.anchor, `${"a".repeat(399)}\n`, { mode: 0o600 });
    // 1 block (512 or 1024 bytes as the shell counts it): the first 1000-byte line crosses it.
    const said = JSON.parse(execFileSync("/bin/sh", ["-c", `trap '' XFSZ; ulimit -f 1; exec "$0" "$1" "$2"`, process.execPath, fileURLToPath(new URL("./anchor-fsize.ts", import.meta.url)), kit.anchor], { encoding: "utf8" })) as string[];
    const text = readFileSync(kit.anchor, "utf8");
    console.log(`AUDIT a file anchor under ulimit -f: ${JSON.stringify(said)}; ${String(text.length)} bytes`);
    assert.deepEqual(said, ["EFBIG", "the audit anchor ends in a torn line: it takes nothing after it (AU-3, AU-20)"], "the short write is not taken for a whole line");
    assert.equal(text.endsWith("\n"), false);
    assert.ok(text.length > 400, "part of the line was written");
    assert.throws(() => new JsonLinesStore({ log: kit.log, anchor: new MemoryAnchor(), anchorText: readFileSync(kit.anchor), digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: 2, checkpointMs: 3_600_000 }), /anchor's final line is torn/);
  });
});

/** R5: the next fsync of `fd` alone throws EIO, as a failing disk would, after its write went through. Returns the
 *  restore. */
function failNextFsync(fd: number): () => void {
  const real = fs.fsyncSync;
  let armed = true;
  const failing = function (this: unknown, ...a: unknown[]): void {
    if (armed && a[0] === fd) {
      armed = false;
      throw Object.assign(new Error("EIO: i/o error, fsync"), { code: "EIO" });
    }
    Reflect.apply(real, this, a);
  };
  fs.fsyncSync = failing;
  syncBuiltinESMExports();
  return () => {
    fs.fsyncSync = real;
    syncBuiltinESMExports();
  };
}

/** R5: as a full disk does inside a character: the next write on `fd` takes its bytes up to and including the first
 *  byte of its first multi-byte character, and the write after it fails (ENOSPC). */
function cutInsideCharacter(fd: number): () => void {
  const real = fs.writeSync;
  let step = 0;
  const failing = function (this: unknown, ...a: unknown[]): number {
    if (a[0] === fd && step === 0) {
      step = 1;
      const whole = typeof a[1] === "string" ? Buffer.from(a[1], "utf8") : (a[1] as Buffer).subarray(typeof a[2] === "number" ? a[2] : 0);
      const first = whole.findIndex((b) => b >= 0xc0);
      return Reflect.apply(real, this, [fd, whole.subarray(0, first + 1)]) as number;
    }
    if (a[0] === fd && step === 1) {
      step = 2;
      throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
    }
    return Reflect.apply(real, this, a) as number;
  };
  fs.writeSync = failing;
  syncBuiltinESMExports();
  return () => {
    fs.writeSync = real;
    syncBuiltinESMExports();
  };
}

void describe("CSR-WO-3003 R5: a checkpoint line written whole counts as written, though its fsync failed (AU-3, AU-24)", () => {
  void it("AU-3, AU-24 (R5): the store stops after the failed fsync and repeats no checkpoint; the anchor verifies without a replay, and the next start accepts it and goes on", async () => {
    const kit = auditKit();
    const anchor = new FileAnchor(kit.anchor);
    const s = new JsonLinesStore({ log: kit.log, anchor, anchorText: anchor.existing, digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: 2, checkpointMs: 3_600_000 });
    rowsOf(s, 2); // the first checkpoint, synced
    rowsOf(s, 1, 2);
    const restore = failNextFsync(anchor.fd);
    let thrown = "";
    try {
      rowsOf(s, 1, 3); // due the second checkpoint: written whole, its fsync fails
    } catch (err) {
      thrown = (err as Error).message;
    } finally {
      restore();
    }
    let after = "";
    try {
      rowsOf(s, 1, 4);
    } catch (err) {
      after = (err as Error).message;
    }
    await s.close();
    const seqs = readFileSync(kit.anchor, "utf8").trimEnd().split("\n").map((l) => (JSON.parse(l) as { seq: number }).seq);
    const first = verifyAudit(readFileSync(kit.log), readFileSync(kit.anchor), kit.allowlist);
    console.log(`AUDIT a checkpoint whose fsync failed: append threw "${thrown}"; the next "${after}"; anchor seqs ${JSON.stringify(seqs)}; verify exit ${String(first.exitCode)} ${JSON.stringify(first.findings.map((f) => f.kind))}`);
    assert.match(thrown, /checkpoint line was written, but its fsync failed \(EIO/, "the failed fsync is the append's error, naming the line as written");
    assert.match(after, /last checkpoint was written but not synced: the store writes nothing after it/, "the store takes no row after it");
    assert.deepEqual(seqs, [0, 1], "each checkpoint once: close signed nothing again under the unsynced line's seq");
    assert.deepEqual([first.exitCode, first.findings.map((f) => f.kind)], [0, []], "verify reads the honest sequence clean, with no replay");
    // The next start reads the line as the anchor's last checkpoint (AU-24) and goes on from it.
    const again = openAuditStore(auditFromEnv(kit.env));
    assert.ok(again !== undefined, "a file-anchored store");
    rowsOf(again, 2, 4);
    await again.close();
    const second = verifyAudit(readFileSync(kit.log), readFileSync(kit.anchor), kit.allowlist);
    assert.deepEqual([second.exitCode, second.findings.map((f) => f.kind)], [0, []], "and the next run's checkpoints follow it without a replay");
  });
});

void describe("CSR-WO-3003 R6: only the export's anchor lines are decoded (AU-31)", () => {
  void it("AU-31 (R6): a line that is not UTF-8 and not an anchor line is ignored as any other; an anchor line that is not UTF-8 is a malformed checkpoint, and one cut at the end is torn", async () => {
    const { kit, exportText } = await twoRuns();
    const log = readFileSync(kit.log);
    const bytes = Buffer.from(exportText, "utf8");
    const stray = Buffer.concat([Buffer.from("clearseal-node: a line of other output "), Buffer.from([0xff, 0xfe, 0xc3]), Buffer.from("\n")]);
    const first = bytes.indexOf(0x0a) + 1;
    const withStray = Buffer.concat([bytes.subarray(0, first), stray, bytes.subarray(first), stray]);
    const clean = verifyJournalAudit(log, exportText, kit.allowlist);
    const ignored = verifyJournalAudit(log, withStray, kit.allowlist);
    // An anchor line itself with a byte that is not UTF-8, inside its JSON.
    const at = bytes.indexOf(Buffer.from(ANCHOR_PREFIX));
    const end = bytes.indexOf(0x0a, at);
    const badAnchor = Buffer.concat([bytes.subarray(0, end - 1), Buffer.from([0xff]), bytes.subarray(end - 1)]);
    const malformed = verifyJournalAudit(log, badAnchor, kit.allowlist);
    // The last anchor line cut inside a character, with no newline.
    const lastAt = bytes.lastIndexOf(Buffer.from(ANCHOR_PREFIX));
    const cut = Buffer.concat([bytes.subarray(0, lastAt), Buffer.from(ANCHOR_PREFIX), Buffer.from('{"kid":"\u00e9', "utf8").subarray(0, 9)]);
    const torn = verifyJournalAudit(log, cut, kit.allowlist);
    const shape = (r: { exitCode: number; checkpoints: number; findings: readonly { kind: string }[] }): [number, number, string[]] => [r.exitCode, r.checkpoints, r.findings.map((f) => f.kind)];
    console.log(`JOURNAL export with stray non-UTF-8 lines → ${JSON.stringify(shape(ignored))} (clean ${JSON.stringify(shape(clean))}); an anchor line not UTF-8 → ${JSON.stringify(shape(malformed))}; the last anchor line cut inside a character → ${JSON.stringify(shape(torn))}`);
    assert.deepEqual(shape(ignored), shape(clean), "the stray lines change nothing");
    assert.equal(ignored.exitCode, 0);
    assert.equal(malformed.exitCode, 1, "an anchor line that is not UTF-8 is tampering");
    assert.ok(malformed.findings.some((f) => f.kind === "malformed-checkpoint"), "named as a malformed checkpoint");
    assert.equal(torn.findings.some((f) => f.kind === "torn-final-line"), true, "a cut last anchor line is torn");
  });
});

void describe("CSR-WO-3003 R6: a failed fsync of the log stops the store (AU-9)", () => {
  void it("AU-9 (R6): after the log's fsync fails, every later append and flush throws it and nothing more is signed, at close included; since R7 the next start refuses until the recovery step", () => {
    const kit = auditKit();
    const anchor = new FileAnchor(kit.anchor);
    const s = new JsonLinesStore({ log: kit.log, anchor, anchorText: anchor.existing, digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: 2, checkpointMs: 3_600_000 });
    rowsOf(s, 2); // the first checkpoint, synced
    rowsOf(s, 1, 2);
    const restore = failNextFsync(s.logFd);
    let thrown = "";
    try {
      rowsOf(s, 1, 3); // due the second checkpoint: the log's fsync before it fails
    } catch (err) {
      thrown = (err as Error).message;
    } finally {
      restore();
    }
    const later = (f: () => void): string => {
      try {
        f();
        return "accepted";
      } catch (err) {
        return (err as Error).message;
      }
    };
    const after = later(() => {
      rowsOf(s, 1, 4);
    });
    const flushed = later(() => {
      s.flush();
    });
    const anchorBefore = readFileSync(kit.anchor, "utf8");
    const closed = later(() => {
      void s.close();
    });
    const anchorAfter = readFileSync(kit.anchor, "utf8");
    const seqs = anchorAfter.trimEnd().split("\n").map((l) => (JSON.parse(l) as { seq: number }).seq);
    const report = verifyAudit(readFileSync(kit.log), readFileSync(kit.anchor), kit.allowlist);
    console.log(`AUDIT the log's fsync failed: append threw "${thrown}"; the next append "${after}"; flush "${flushed}"; anchor seqs ${JSON.stringify(seqs)}; verify exit ${String(report.exitCode)} ${JSON.stringify(report.findings.map((f) => f.kind))}, ${String(report.unanchored)} unanchored`);
    assert.notEqual(after, "accepted", "no row is written after the failure");
    assert.equal(closed, "accepted", "close tries no checkpoint, so it throws nothing");
    assert.notEqual(flushed, "accepted", "no flush reports success after it");
    assert.equal(anchorAfter, anchorBefore, "close signed nothing");
    assert.deepEqual(seqs, [0], "only the checkpoint before the failure");
    assert.match(thrown, /an fsync of the audit log failed \(EIO/, "the failed fsync is the append's error");
    assert.match(after, /an fsync of the audit log failed \(EIO.*writes no row and signs no checkpoint after it/, "a later append throws the same failure");
    assert.match(flushed, /an fsync of the audit log failed \(EIO/, "and so does a later flush");
    assert.deepEqual([report.exitCode, report.findings.map((f) => f.kind), report.unanchored], [4, [], 2], "the two rows after it are unanchored, never signed");
    // R7: the rows after the checkpoint may be in the page cache only, so the next start adopts nothing until the
    // recovery step (the R7 tests below).
    assert.throws(() => openAuditStore(auditFromEnv(kit.env)), /failed in an earlier run/, "the next start refuses");
  });
});

void describe("CSR-WO-3003 R8: the unsynced marker's place is proven at start, sits beside the log, and a marker that cannot be written is an error (AU-9)", () => {
  /** A file-anchored store whose log's fsync fails before its second checkpoint, as in the R7 tests below; `alsoMarker`
   *  fails the marker's own fsync too. What the append and each later use of the store threw. */
  const failing = async (kit: AuditKit, alsoMarker: boolean): Promise<string[]> => {
    const anchor = new FileAnchor(kit.anchor);
    const s = new JsonLinesStore({ log: kit.log, anchor, anchorText: anchor.existing, digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: 2, checkpointMs: 3_600_000 });
    rowsOf(s, 3);
    const real = fs.fsyncSync;
    let logFailed = false;
    fs.fsyncSync = function (this: unknown, ...a: unknown[]): void {
      if ((a[0] === s.logFd && !logFailed) || (alsoMarker && logFailed)) {
        logFailed = true;
        throw Object.assign(new Error("EIO: i/o error, fsync"), { code: "EIO" });
      }
      Reflect.apply(real, this, a);
    };
    syncBuiltinESMExports();
    const said: string[] = [];
    const use = (f: () => void): void => {
      try {
        f();
        said.push("accepted");
      } catch (err) {
        said.push((err as Error).message);
      }
    };
    try {
      use(() => {
        rowsOf(s, 1, 3);
      });
    } finally {
      fs.fsyncSync = real;
      syncBuiltinESMExports();
    }
    use(() => {
      rowsOf(s, 1, 4);
    });
    use(() => {
      s.flush();
    });
    await s.close();
    return said;
  };
  const starts = async (kit: AuditKit): Promise<string> => {
    try {
      await openAuditStore(auditFromEnv(kit.env))?.close();
      return "started";
    } catch (err) {
      return (err as Error).message;
    }
  };

  void it("AU-9 (R8): a failed fsync's marker sits next to the log, and a start refuses one found there or where R7 wrote it, beside the anchor file", async () => {
    const kit = auditKit();
    await failing(kit, false);
    const besideLog = fs.existsSync(`${kit.log}.unsynced`);
    const besideAnchor = fs.existsSync(`${kit.anchor}.unsynced`);
    console.log(`AUDIT R8 marker beside the log ${String(besideLog)}, beside the anchor ${String(besideAnchor)}`);
    assert.deepEqual([besideLog, besideAnchor], [true, false], "the marker sits beside the log");
    const there = await starts(kit);
    // The same marker where R7 wrote it.
    fs.renameSync(`${kit.log}.unsynced`, `${kit.anchor}.unsynced`);
    const earlier = await starts(kit);
    console.log(`AUDIT R8 a start with the marker beside the log → ${there}; with it where R7 wrote it → ${earlier}`);
    assert.match(there, /failed in an earlier run/, "a start refuses the marker beside the log");
    assert.match(earlier, /failed in an earlier run/, "and the one R7 left beside the anchor file");
  });

  void it("AU-9 (R8): `audit recover` finds a marker where R7 wrote it, and refuses to choose between two", async () => {
    const kit = auditKit();
    await failing(kit, false);
    // The one marker the failure left, wherever this store writes it, at both places.
    const left = [`${kit.log}.unsynced`, `${kit.anchor}.unsynced`].find((m) => fs.existsSync(m)) ?? "";
    const marker = readFileSync(left);
    for (const place of [`${kit.log}.unsynced`, `${kit.anchor}.unsynced`]) writeFileSync(place, marker);
    const lines: string[] = [];
    const twoCode = runAudit(["recover", "--log", kit.log, "--anchor", kit.anchor, "--keys", kit.keysFile], (l) => lines.push(l), (l) => lines.push(l));
    const two = `exit ${String(twoCode)}: ${lines.join(" | ")}`;
    console.log(`AUDIT R8 recover with two markers → ${two}`);
    assert.match(two, /^exit 2: .*two unsynced markers.*decide by hand/, "two markers are decided by hand");
    assert.equal(readFileSync(kit.log, "utf8").trimEnd().split("\n").length, 4, "and nothing was cut");
    lines.length = 0;
    fs.rmSync(`${kit.log}.unsynced`, { force: true });
    const one = runAudit(["recover", "--log", kit.log, "--anchor", kit.anchor, "--keys", kit.keysFile], (l) => lines.push(l), (l) => lines.push(l));
    console.log(`AUDIT R8 recover with R7's marker alone → exit ${String(one)}: ${lines.join(" | ")}`);
    assert.equal(one, 0, "R7's marker alone is recovered");
    assert.equal(fs.existsSync(`${kit.anchor}.unsynced`), false, "and removed");
  });

  void it("AU-9 (R8): when the marker cannot be written either, the append and every later use of the store say so", async () => {
    const kit = auditKit();
    const said = await failing(kit, true);
    console.log(`AUDIT R8 the log's fsync and the marker's failed: ${JSON.stringify(said)}`);
    assert.equal(said.length, 3);
    for (const [i, m] of said.entries()) assert.match(m, /an fsync of the audit log failed \(EIO.*the marker that tells the next start could not be written either \(EIO\)/, `use ${String(i)}`);
  });

  void it("AU-9 (R8): a store whose marker cannot be made beside its log refuses to start, and writes nothing", { skip: ONLY_POSIX }, async () => {
    const kit = auditKit();
    // A first run makes the log and the anchor; then a directory, not a file, holds the probe's name beside the log.
    // A mode would not do: root writes through 0555 (R9). No user, root included, can remove a non-empty directory with
    // unlink or open it as a file, so the probe cannot be made whoever runs the start.
    const first = openAuditStore(auditFromEnv(kit.env));
    assert.ok(first !== undefined);
    rowsOf(first, 1);
    await first.close();
    const before = readFileSync(kit.log, "utf8");
    const probe = `${kit.log}.unsynced.probe`;
    fs.mkdirSync(probe);
    writeFileSync(`${probe}/held`, "");
    let refused: string;
    try {
      refused = await starts(kit);
    } finally {
      fs.rmSync(probe, { recursive: true, force: true });
    }
    console.log(`AUDIT R8 a start where no marker can be made → ${refused}`);
    assert.match(refused, /unsynced marker cannot be written beside it \(.*\.unsynced\.probe: (EISDIR|EPERM)\)/, "the start refuses, naming the place");
    assert.equal(readFileSync(kit.log, "utf8"), before, "no row was written");
  });
});

void describe("CSR-WO-3003 R5: a final line cut inside a character is a torn line, not tampering (AU-20)", () => {
  void it("AU-20 (R5): a log row the disk cut inside a multi-byte character reads as a torn final line (exit 3), and the next start refuses it as torn; invalid bytes in a complete line, or a torn row a checkpoint counts, are still tampering", () => {
    const kit = auditKit();
    const s = new JsonLinesStore({ log: kit.log, anchor: new MemoryAnchor(), anchorText: "", digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: 1000, checkpointMs: 3_600_000 });
    rowsOf(s, 1);
    const restore = cutInsideCharacter(s.logFd);
    let thrown = "";
    try {
      s.append("tool-call", { tool: "notes.read", outcome: "ok", args: "a".repeat(64), principal: "renée" });
    } catch (err) {
      thrown = (err as Error).message;
    } finally {
      restore();
    }
    const bytes = readFileSync(kit.log);
    const report = verifyAudit(bytes, "", kit.allowlist);
    console.log(`AUDIT a row cut inside a character: append threw "${thrown}"; the log ends in byte 0x${(bytes.at(-1) ?? 0).toString(16)}; verify exit ${String(report.exitCode)} ${JSON.stringify(report.findings.map((f) => f.kind))}`);
    assert.match(thrown, /ENOSPC/);
    assert.ok((bytes.at(-1) ?? 0) >= 0xc0, "the bytes on disk end inside a character");
    assert.deepEqual([report.exitCode, report.findings.map((f) => f.kind)], [3, ["torn-final-line"]], "a torn final line, whatever its bytes, and nothing else");
    assert.throws(() => openAuditStore(auditFromEnv({ ...kit.env, AUDIT_ANCHOR: join(kit.dir, "fresh-anchor.jsonl") })), /final line is torn/, "the next start refuses it as torn (AU-20)");
    const whole = bytes.subarray(0, bytes.lastIndexOf(0x0a) + 1);
    assert.equal(verifyAudit(Buffer.concat([whole, Buffer.from([0xff]), Buffer.from("\n")]), "", kit.allowlist).exitCode, 1, "invalid bytes in a complete line are tampering");
    // A row a checkpoint counts, cut inside a character after the fact: the checkpoint covers a row the log does not
    // hold whole, which no crash makes (the log is synced before each checkpoint).
    const other = auditKit();
    const mem = new MemoryAnchor();
    const c = new JsonLinesStore({ log: other.log, anchor: mem, anchorText: "", digester: keyedDigester(other.digestKid, other.digestKey), signer: signerFromPem(other.kid, other.signingPem), checkpointRows: 2, checkpointMs: 3_600_000 });
    rowsOf(c, 1);
    c.append("tool-call", { tool: "notes.read", outcome: "ok", args: "a".repeat(64), principal: "renée" });
    const counted = readFileSync(other.log);
    const cut = counted.subarray(0, counted.lastIndexOf(Buffer.from("é", "utf8")) + 1);
    assert.equal(verifyAudit(cut, `${mem.lines.join("\n")}\n`, other.allowlist).exitCode, 1, "a torn row a checkpoint counts is tampering");
  });

  void it("AU-20 (R5): under a real file-size limit (ulimit -f), a row cut inside a character reads as a torn final line (exit 3)", { skip: ONLY_LINUX }, () => {
    const kit = auditKit();
    const said = JSON.parse(execFileSync("/bin/sh", ["-c", `trap '' XFSZ; ulimit -f 1; exec "$0" "$1" "$2"`, process.execPath, fileURLToPath(new URL("./log-fsize.ts", import.meta.url)), kit.log], { encoding: "utf8" })) as string;
    const bytes = readFileSync(kit.log);
    const report = verifyAudit(bytes, "", kit.allowlist);
    console.log(`AUDIT a log row under ulimit -f: ${said}; ${String(bytes.length)} bytes, the last 0x${(bytes.at(-1) ?? 0).toString(16)}; verify exit ${String(report.exitCode)} ${JSON.stringify(report.findings.map((f) => f.kind))}`);
    assert.equal(said, "EFBIG");
    assert.ok((bytes.at(-1) ?? 0) >= 0x80 && !bytes.includes(0x0a), "the one row ends inside a character, with no newline");
    assert.deepEqual([report.exitCode, report.findings.map((f) => f.kind)], [3, ["torn-final-line"]]);
  });
});

void describe("CSR-WO-3003 R7: a failed fsync of the log leaves a durable marker, and the next start waits for a recovery step (AU-9)", () => {
  /** A file-anchored store, two rows checkpointed, two more written, and the log's fsync before the next checkpoint
   *  failed: the rows after the checkpoint are in the page cache, and may not be on disk. */
  const failed = async (kit: AuditKit): Promise<void> => {
    const anchor = new FileAnchor(kit.anchor);
    const s = new JsonLinesStore({ log: kit.log, anchor, anchorText: anchor.existing, digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: 2, checkpointMs: 3_600_000 });
    rowsOf(s, 2);
    rowsOf(s, 1, 2);
    const restore = failNextFsync(s.logFd);
    try {
      rowsOf(s, 1, 3);
    } catch {
      // The failed fsync: the store has stopped.
    } finally {
      restore();
    }
    await s.close();
  };
  const recover = (kit: AuditKit): { code: number; out: string } => {
    const lines: string[] = [];
    const code = runAudit(["recover", "--log", kit.log, "--anchor", kit.anchor, "--keys", kit.keysFile], (l) => lines.push(l), (l) => lines.push(l));
    return { code, out: lines.join("\n") };
  };
  const events = (kit: AuditKit): string[] => readFileSync(kit.log, "utf8").trimEnd().split("\n").map((l) => (JSON.parse(l) as { event: string }).event);

  void it("AU-9 (R7): the failed fsync leaves a synced marker (beside the log since R8) naming the last signed count, the rows written and the failure; the next start refuses until the recovery step", async () => {
    const kit = auditKit();
    await failed(kit);
    const marker = `${kit.log}.unsynced`;
    const present = fs.existsSync(marker);
    let refused = "started";
    try {
      const again = openAuditStore(auditFromEnv(kit.env));
      await again?.close();
    } catch (err) {
      refused = (err as Error).message;
    }
    console.log(`AUDIT after a failed log fsync: marker ${present ? readFileSync(marker, "utf8").trim() : "absent"}; the next start → ${refused}`);
    assert.ok(present, "a marker beside the log");
    assert.deepEqual(JSON.parse(readFileSync(marker, "utf8")), { count: 2, error: "EIO", seq: 4, start: 0 }, "the last signed count, the rows at the run's start and at the failure, and the failure");
    assert.match(refused, /fsync of the audit log failed in an earlier run.*audit -- recover/, "the next start refuses, naming the recovery step");
  });

  void it("AU-9 (R7): `audit recover` checks the log up to its last signed row, cuts the rows after it, records that as a row, and removes the marker last; the next start runs and anchors it", async () => {
    const kit = auditKit();
    await failed(kit);
    const r = recover(kit);
    const after = events(kit);
    const recovered = JSON.parse(readFileSync(kit.log, "utf8").trimEnd().split("\n")[2] ?? "{}") as { seq: number; principal: string; fields: Record<string, unknown> };
    console.log(`AUDIT recover → exit ${String(r.code)}: ${r.out}\n  the log then: ${JSON.stringify(after)}`);
    // What the step did, asserted before the next start, which refuses a log or a marker the step left wrong.
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(after, ["tool-call", "tool-call", "audit-recovered"], "the two signed rows, then the recovery's own row");
    assert.deepEqual([recovered.seq, recovered.principal, recovered.fields], [2, "node", { count: 2, error: "EIO", found: 2, written: 2 }], "it names what it cut and why");
    assert.equal(fs.existsSync(`${kit.log}.unsynced`), false, "the marker is gone");
    const again = openAuditStore(auditFromEnv(kit.env));
    assert.ok(again !== undefined, "the next start runs");
    rowsOf(again, 1, 9);
    await again.close();
    const report = verifyAudit(readFileSync(kit.log), readFileSync(kit.anchor), kit.allowlist);
    console.log(`AUDIT after the next run verify exit ${String(report.exitCode)} ${JSON.stringify(report.findings.map((f) => f.kind))}`);
    assert.deepEqual([report.exitCode, report.findings.map((f) => f.kind)], [0, []], "the next run signs over the recovery row");
  });

  void it("AU-9 (R7): `audit recover` refuses a log that does not verify up to its last signed row, and changes nothing", async () => {
    const kit = auditKit();
    await failed(kit);
    const lines = readFileSync(kit.log, "utf8").split("\n");
    lines[0] = (lines[0] ?? "").replace('"p0"', '"pX"');
    writeFileSync(kit.log, lines.join("\n"));
    const before = readFileSync(kit.log);
    const r = recover(kit);
    console.log(`AUDIT recover over an edited signed row → exit ${String(r.code)}: ${r.out.split("\n")[0] ?? ""}`);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /does not verify up to its last signed row/);
    assert.deepEqual(readFileSync(kit.log), before, "the log is unchanged");
    assert.ok(fs.existsSync(`${kit.log}.unsynced`), "the marker stays");
  });

  void it("AU-9 (R7): on a log nothing ever signed, a failed first fsync is recovered too: the cut leaves only the recovery row, and the next start runs", async () => {
    const kit = auditKit();
    const anchor = new FileAnchor(kit.anchor);
    const s = new JsonLinesStore({ log: kit.log, anchor, anchorText: anchor.existing, digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: 2, checkpointMs: 3_600_000 });
    const restore = failNextFsync(s.logFd);
    try {
      rowsOf(s, 2); // due the first checkpoint: the log's first fsync fails
    } catch {
      // The failed fsync: the store has stopped.
    } finally {
      restore();
    }
    await s.close();
    const marker = `${kit.log}.unsynced`;
    const written = fs.existsSync(marker) ? readFileSync(marker, "utf8").trim() : "(none)";
    const r = recover(kit);
    console.log(`AUDIT a new log's first fsync failed: the marker ${written}; recover → exit ${String(r.code)}: ${r.out}`);
    assert.equal(written, JSON.stringify({ count: 0, error: "EIO", seq: 2, start: 0 }));
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(events(kit), ["audit-recovered"], "the unsigned rows cut, the recovery's own row in their place");
    assert.equal(fs.existsSync(marker), false, "the marker is gone");
    const again = openAuditStore(auditFromEnv(kit.env));
    assert.ok(again !== undefined, "the next start runs");
    await again.close();
  });

  void it("AU-9 (R7): under the journal anchor, a run whose fsync failed before its own first checkpoint never knew the log's signed count: recover refuses with any export and changes nothing", async () => {
    const kit = auditKit();
    const first = new Captured();
    const a = store(kit, first);
    rowsOf(a, 6); // two checkpoints, at 3 and 6, in the journal only
    await a.close();
    const second = new Captured();
    const b = store(kit, second);
    // A resumed log is due its first checkpoint at once: the log's fsync before it, this run's first, fails.
    const restore = failNextFsync(b.logFd);
    try {
      rowsOf(b, 1, 6);
    } catch {
      // The failed fsync: the store has stopped.
    } finally {
      restore();
    }
    await b.close();
    const marker = `${kit.log}.unsynced`;
    assert.ok(fs.existsSync(marker), "the failed fsync left its marker beside the log");
    const before = readFileSync(kit.log, "utf8");
    const written = readFileSync(marker, "utf8").trim();
    const exported = join(kit.dir, "anchor-export.txt");
    const run = (text: string): { code: number; out: string } => {
      writeFileSync(exported, text);
      const lines: string[] = [];
      const code = runAudit(["recover", "--log", kit.log, "--anchor-journal", exported, "--keys", kit.keysFile], (l) => lines.push(l), (l) => lines.push(l));
      return { code, out: lines.join("\n") };
    };
    // The whole journal, and one cut to this run's lines, which hold no checkpoint at all.
    const whole = run([...first.out, ...second.out].join(""));
    const windowed = run(["clearseal-node: started\n", ...second.out].join(""));
    console.log(`AUDIT journal anchor, the run's fsync failed before its first checkpoint: the marker ${written}; recover with the whole journal → exit ${String(whole.code)}: ${whole.out}; with this run's lines only → exit ${String(windowed.code)}: ${windowed.out}`);
    assert.equal(windowed.code, 1, windowed.out);
    assert.equal(whole.code, 1, whole.out);
    assert.equal(readFileSync(kit.log, "utf8"), before, "no signed row was cut");
    assert.ok(fs.existsSync(marker), "the marker stays");
  });

  void it("AU-9 (R7): a recovery cut short after its row, before the marker went, is run again to the same end: one recovery row", async () => {
    const kit = auditKit();
    await failed(kit);
    const marker = `${kit.log}.unsynced`;
    assert.ok(fs.existsSync(marker), "the failed fsync left its marker");
    const kept = readFileSync(marker);
    assert.equal(recover(kit).code, 0);
    writeFileSync(marker, kept);
    const again = recover(kit);
    console.log(`AUDIT recover run again over its own row → exit ${String(again.code)}: ${again.out}; the log ${JSON.stringify(events(kit))}`);
    assert.equal(again.code, 0, again.out);
    assert.deepEqual(events(kit), ["tool-call", "tool-call", "audit-recovered"], "one recovery row");
    assert.equal(fs.existsSync(marker), false);
  });
});
