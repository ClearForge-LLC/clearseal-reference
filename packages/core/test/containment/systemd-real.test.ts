// CSR-WO-3003 §1, §2: the binding and the journal anchor against the real service manager and journal, on the CI
// Linux runner only. The workflow installs a polkit rule that lets the runner's user manage units named
// clearseal-test-*.service and nothing else, then sets CLEARSEAL_SYSTEMD_TESTS=1. Each test creates its own transient
// unit, running as the runner's user, and stops and collects it; nothing else is restarted, here or anywhere.
// Without the flag (a developer's machine, the deletion runner, Windows) each test skips, saying why, and the runner
// counts it as skipped by name (R3; scripts/test.mjs DECLARED_SKIPS): the hermetic tests in systemd.test.ts and
// audit/journal.test.ts hold the same controls with stub programs.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import process from "node:process";

import { ANCHOR_PREFIX, verifyJournalAudit } from "../../src/audit/journal.ts";
import { cagePolicy } from "../../src/containment/cage.ts";
import { SystemdBinding } from "../../src/containment/systemd.ts";
import { auditKit } from "../audit/keys.ts";

const REAL = process.platform === "linux" && process.env["CLEARSEAL_SYSTEMD_TESTS"] === "1";
/** Why a test here did not run (R3: a skip the runner counts by name, scripts/test.mjs DECLARED_SKIPS). */
const notRun = (): string => `not run: ${process.platform === "linux" ? "CLEARSEAL_SYSTEMD_TESTS is not 1: the CI runner's polkit rule is not installed here" : `the binding is Linux's, and this is ${process.platform}`}`;
const uid = (): string => String(process.getuid?.() ?? -1);
const unitName = (what: string): string => `clearseal-test-${what}-${randomBytes(4).toString("hex")}.service`;
const systemctl = (...args: string[]): string => execFileSync("/usr/bin/systemctl", ["--system", "--no-ask-password", ...args], { encoding: "utf8", env: { LANG: "C" } });
/** A transient unit of the test's own, as the runner's user, its output to the journal. */
const runUnit = (unit: string, extra: string[], command: string[]): string => execFileSync("/usr/bin/systemd-run", ["--system", "--no-ask-password", "--quiet", "--collect", `--unit=${unit}`, `--uid=${uid()}`, "--property=StandardOutput=journal", ...extra, "--", ...command], { encoding: "utf8", env: { LANG: "C" } });
const stop = (unit: string): void => {
  try {
    systemctl("stop", "--", unit);
  } catch {
    // Already gone (a --wait unit collected on exit).
  }
};
const exportOf = (unit: string): string => execFileSync("/usr/bin/journalctl", [`_SYSTEMD_UNIT=${unit}`, "--output=cat", "--no-pager", "--quiet"], { encoding: "utf8", env: { LANG: "C" } });
/** journald may hold a line briefly after the writer: wait until `ready` holds, for at most ten seconds. */
async function until<T>(read: () => T | Promise<T>, ready: (v: T) => boolean): Promise<T> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const v = await read();
    if (ready(v) || Date.now() > deadline) return v;
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** The unit's own line, `<time> <host> sh[<pid>]: clearseal-test-started`; PID 1's "Started …" lines quote the command. */
const OWN_LINE = /\]: clearseal-test-started$/;

void describe("CSR-WO-3003 §1: the binding against the real service manager (CI runner)", () => {
  void it("show, restart and journal a transient unit the test made, through the real programs; the unit is stopped after", async (t) => {
    if (!REAL) {
      t.skip(notRun());
      return;
    }
    const unit = unitName("binding");
    runUnit(unit, [], ["/bin/sh", "-c", "echo clearseal-test-started; exec /usr/bin/sleep 600"]);
    try {
      const binding = SystemdBinding.open();
      const h = binding.unit(unit, cagePolicy("state_change"));
      const before = await h.show();
      console.log(`SYSTEMD-REAL show ${JSON.stringify(before)}`);
      assert.deepEqual([before.id, before.loadState, before.activeState], [unit, "loaded", "active"]);
      assert.ok(before.mainPid !== null);
      await h.restart();
      const status = await h.show();
      console.log(`SYSTEMD-REAL after restart ${JSON.stringify(status)}`);
      assert.equal(status.activeState, "active");
      assert.notEqual(status.mainPid, before.mainPid, "a new main process");
      const lines = await until(() => h.journal({ lines: 20, sinceSeconds: 600 }), (ls) => ls.filter((l) => OWN_LINE.test(l)).length >= 2);
      const text = lines.join("\n");
      console.log(`SYSTEMD-REAL journal:\n${text}`);
      assert.equal(lines.filter((l) => OWN_LINE.test(l)).length, 2, "the start and the restart");
      await assert.rejects(binding.unit(unit, cagePolicy("read_only")).restart(), /read_only/);
    } finally {
      stop(unit);
    }
    assert.equal(systemctl("show", "--property=LoadState", "--", unit).trim(), "LoadState=not-found", "collected");
  });
});

void describe("CSR-WO-3003 §2: the journal anchor through a real unit's standard output (CI runner)", () => {
  void it("two runs anchor to the journal; the export verifies clean, a dropped checkpoint is exit 4, a truncation exit 1", async (t) => {
    if (!REAL) {
      t.skip(notRun());
      return;
    }
    const kit = auditKit();
    const script = join(kit.dir, "node-run.ts");
    const store = fileURLToPath(new URL("../../src/audit/config.ts", import.meta.url));
    writeFileSync(script, `import { auditFromEnv, openAuditStore } from ${JSON.stringify(store)};\nconst s = openAuditStore(auditFromEnv(process.env));\nif (s === undefined) throw new Error("no store");\nfor (let i = 0; i < 7; i++) s.append("tool-call", { tool: "notes.read", outcome: "ok", args: "a".repeat(64), principal: "p" + String(i) });\nawait s.close();\nconsole.log("clearseal-node: a line of its own");\n`);
    const unit = unitName("anchor");
    const env = Object.entries({ ...kit.env, AUDIT_ANCHOR_SINK: "stdout-journal", AUDIT_JOURNAL_MIRROR: "on", AUDIT_CHECKPOINT_ROWS: "3" }).filter(([k]) => k !== "AUDIT_ANCHOR").map(([k, v]) => `--setenv=${k}=${v}`);
    for (let run = 0; run < 2; run++) runUnit(unit, ["--wait", ...env], [process.execPath, script]);
    const exported = await until(() => exportOf(unit), (t) => t.split("\n").filter((l) => l.startsWith(ANCHOR_PREFIX)).length >= 6);
    console.log(`SYSTEMD-REAL export:\n${exported}`);
    const log = readFileSync(kit.log);
    const clean = verifyJournalAudit(log, exported, kit.allowlist);
    assert.deepEqual([clean.exitCode, clean.findings, clean.unanchored], [0, [], 0], JSON.stringify(clean.findings));
    assert.ok(exported.split("\n").some((l) => l.startsWith("clearseal-row ")), "the mirror reached the journal");
    const anchors = exported.split("\n").filter((l) => l.startsWith(ANCHOR_PREFIX));
    const dropped = verifyJournalAudit(log, exported.replace(`${anchors[1] as string}\n`, ""), kit.allowlist);
    assert.deepEqual([dropped.exitCode, dropped.findings.map((f) => f.kind)], [4, ["checkpoint-dropped"]]);
    const rows = log.toString("utf8").trimEnd().split("\n");
    const truncated = verifyJournalAudit(`${rows.slice(0, -3).join("\n")}\n`, exported, kit.allowlist);
    assert.equal(truncated.exitCode, 1);
    console.log(`SYSTEMD-REAL verify: clean exit ${String(clean.exitCode)}, dropped exit ${String(dropped.exitCode)}, truncated exit ${String(truncated.exitCode)}`);
  });
});
