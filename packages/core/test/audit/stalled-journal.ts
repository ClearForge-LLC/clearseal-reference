// CSR-WO-3003 R1 (AU-28): run as a child by journal.test.ts, with standard output a socket its parent never reads,
// as a journal that has stopped reading would be. The node's own start check runs, then anchor lines are written
// until one fails; the line on standard error says how, and when.

import { fstatSync } from "node:fs";
import process from "node:process";

import { auditFromEnv } from "../../src/audit/config.ts";
import { JournalAnchor } from "../../src/audit/journal.ts";
import { auditKit } from "./keys.ts";

const kit = auditKit();
const st = fstatSync(1, { bigint: true });
const env: Record<string, string> = { ...kit.env, AUDIT_ANCHOR_SINK: "stdout-journal", JOURNAL_STREAM: `${String(st.dev)}:${String(st.ino)}` };
delete env["AUDIT_ANCHOR"];
auditFromEnv(env);
const anchor = new JournalAnchor();
const line = "x".repeat(200);
const started = Date.now();
for (let i = 0; i < 1_000_000; i++) {
  try {
    anchor.append(line);
  } catch (err) {
    process.stderr.write(`STALLED threw ${String((err as NodeJS.ErrnoException).code)} after ${String(i)} lines, ${String(Date.now() - started)} ms\n`);
    process.exit(0);
  }
}
process.stderr.write("STALLED the stream never filled\n");
process.exit(2);
