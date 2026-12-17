// CSR-WO-3003 §2 (the gate's G2; audit/RULES.md AU-28 to AU-32): the journal as the anchor. The anchor and the row
// mirror write through a seam here (what they would write to standard output is captured), so every case is
// hermetic; the real journal round trip, through a transient system unit, is in systemd-real.test.ts on the CI
// runner. The export `audit verify` reads is what `journalctl _SYSTEMD_UNIT=<unit> --output=cat` prints: each line
// the unit wrote, in order, with whatever else the process printed between them.

import assert from "node:assert/strict";
import { fstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { runAudit } from "../../src/audit/cli.ts";
import { auditFromEnv, AuditConfigError, openAuditStore } from "../../src/audit/config.ts";
import { keyedDigester } from "../../src/audit/digest.ts";
import { ANCHOR_PREFIX, anchorLinesOfExport, JournalAnchor, journalStreamRefusal, MirroredStore, ROW_PREFIX, verifyJournalAudit } from "../../src/audit/journal.ts";
import { signerFromPem } from "../../src/audit/signer.ts";
import { JsonLinesStore } from "../../src/audit/store.ts";
import { auditKit, type AuditKit } from "./keys.ts";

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
    const st = { dev: 64769n, ino: 5541n };
    assert.equal(journalStreamRefusal("64769:5541", () => st), undefined);
    assert.match(journalStreamRefusal(undefined, () => st) ?? "", /JOURNAL_STREAM is not set/);
    assert.match(journalStreamRefusal("x:1", () => st) ?? "", /not device:inode/);
    assert.match(journalStreamRefusal("64769:5542", () => st) ?? "", /redirected/);
    assert.match(journalStreamRefusal("64769:5541", () => {
      throw new Error("EBADF");
    }) ?? "", /closed/);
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
    const mode = auditFromEnv(journalEnv(kit, { AUDIT_JOURNAL_MIRROR: "on" }));
    assert.ok(mode.mode === "store");
    assert.deepEqual([mode.anchorSink, mode.anchor, mode.mirror], ["stdout-journal", undefined, true]);
    assert.throws(() => auditFromEnv({ ...journalEnv(kit), AUDIT_ANCHOR: kit.anchor }), (e: unknown) => e instanceof AuditConfigError && /choose one anchor/.test(e.message));
    assert.throws(() => auditFromEnv(journalEnv(kit, { AUDIT_JOURNAL_MIRROR: "yes" })), /AUDIT_JOURNAL_MIRROR is "on" or "off"/);
    assert.throws(() => auditFromEnv(journalEnv(kit, { AUDIT_ANCHOR_SINK: "syslog" })), /AUDIT_ANCHOR_SINK is "file" \(the default\) or "stdout-journal"/);
    assert.throws(() => auditFromEnv(journalEnv(kit, { JOURNAL_STREAM: "1:1" })), /standard output is not the stream JOURNAL_STREAM names/);
  });

  void it("the file anchor is the default and still needs AUDIT_ANCHOR; the mirror without the journal, and either under seam-only, is refused", () => {
    const kit = auditKit();
    const mode = auditFromEnv(kit.env);
    assert.ok(mode.mode === "store");
    assert.deepEqual([mode.anchorSink, mode.anchor, mode.mirror], ["file", kit.anchor, false]);
    const noAnchor: Record<string, string> = { ...kit.env };
    delete noAnchor["AUDIT_ANCHOR"];
    assert.throws(() => auditFromEnv(noAnchor), /AUDIT_ANCHOR missing/);
    assert.throws(() => auditFromEnv({ ...kit.env, AUDIT_JOURNAL_MIRROR: "on" }), /without AUDIT_ANCHOR_SINK=stdout-journal/);
    assert.throws(() => auditFromEnv({ AUDIT_STORE: "seam-only", AUDIT_ANCHOR_SINK: "stdout-journal" }), /AUDIT_STORE=seam-only while the store is configured \(AUDIT_ANCHOR_SINK\)/);
  });

  void it("a journal-anchored store opens with no anchor file, and starts its checkpoints at 0 with every earlier row reported unanchored", async () => {
    const kit = auditKit();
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
