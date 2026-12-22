// A child for the R5 AU-20 cases (journal.test.ts under a file-size limit its parent's shell set, ulimit -f;
// tmpfs-real.test.ts on a small full tmpfs): it appends one row to the log named by its first argument, whose path
// holds two-byte characters (1000, or the count its second argument names) from an odd byte offset on, so a limit at
// any even offset inside them, 512 bytes or a 4096-byte page, falls inside a character. It prints what the append did: "ok" or the error's
// code. The row's layout is measured first in a scratch log of its own kit, each file well under the limit.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

import { keyedDigester } from "../../src/audit/digest.ts";
import { signerFromPem } from "../../src/audit/signer.ts";
import { JsonLinesStore, MemoryAnchor } from "../../src/audit/store.ts";
import { auditKit } from "./keys.ts";

const log = process.argv[2] ?? "";
const count = Number(process.argv[3] ?? "1000");
const kit = auditKit();
const scratch = join(kit.dir, "probe.jsonl");
const open = (path: string): JsonLinesStore => new JsonLinesStore({ log: path, anchor: new MemoryAnchor(), anchorText: "", digester: keyedDigester(kit.digestKid, kit.digestKey), signer: signerFromPem(kit.kid, kit.signingPem), checkpointRows: 1000, checkpointMs: 3_600_000 });
const row = (s: JsonLinesStore, path: string): void => {
  s.append("manifest-loaded", { path, sha256: "b".repeat(64) });
};
// Where the path's characters start, from a row with the same layout.
const probe = open(scratch);
row(probe, "é");
void probe.close();
const start = readFileSync(scratch).indexOf(Buffer.from("é", "utf8"));
const s = open(log);
let said = "ok";
try {
  row(s, `${start % 2 === 0 ? "x" : ""}${"é".repeat(count)}`);
} catch (err) {
  said = (err as { code?: string }).code ?? (err as Error).message;
}
process.stdout.write(JSON.stringify(said));
