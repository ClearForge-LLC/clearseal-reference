// A child for journal.test.ts's R4 case: run under a file-size limit its parent's shell set (ulimit -f), it appends
// two checkpoint-sized lines to the file anchor named by its argument and prints what each append did: "ok", the
// write's error code, or the anchor's own refusal.

import process from "node:process";
import { FileAnchor } from "../../src/audit/store.ts";

const anchor = new FileAnchor(process.argv[2] ?? "");
const said: string[] = [];
for (let i = 0; i < 2; i++) {
  try {
    anchor.append("c".repeat(1000));
    said.push("ok");
  } catch (err) {
    said.push((err as { code?: string }).code ?? (err as Error).message);
  }
}
anchor.close();
process.stdout.write(JSON.stringify(said));
