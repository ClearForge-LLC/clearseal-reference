// CSR-WO-3002 part B: the unit's deletion rows (directive-rows.json) and the one function that makes each row's variant
// of the shipped service. The CI job installs each variant, as root, behind a socket of its own (it runs this file with
// a row's id and pipes what it prints to the unit file); the real test checks the installed file against the same
// function. A row deletes one line (or replaces it), and may edit others as well: `also`, each line deleted or
// replaced the same way.

import { readFileSync } from "node:fs";
import process from "node:process";

/** One more line a row edits: deleted, or replaced by `replace`. */
export interface Edit { line: string; replace?: string }

/** A unit directive that alone holds a reach, a read-back field, a limit or the lifetime, and what its variant shows. */
export interface DirectiveRow {
  id: string;
  directive: string;
  replace?: string;
  also?: Edit[];
  /** Classes the variant must reach. */
  reach?: string[];
  /** Classes the variant must still block (another layer holds them). */
  stays?: string[];
  /** Report keys whose value must match a pattern (a measured detail the row pins). */
  matches?: Record<string, string>;
  /** The one reason each class in `stays` must be blocked for, when the class allows more than one. */
  as?: string;
  readBack?: string;
  /** The variant's read-back shows systemd's seccomp filters only, which the client's CAGE-21 refuses. */
  filters?: "systemd";
  limit?: [string, string];
  lifetime?: "outlives";
  collect?: true;
  fill?: true;
  spin?: true;
}

const SHIPPED = new URL("../../cage/clearseal-cage@.service", import.meta.url);
export const ROWS = JSON.parse(readFileSync(new URL("./directive-rows.json", import.meta.url), "utf8")) as DirectiveRow[];

/** The shipped service `service` with the row's edits made. Each line edited must be one line of it, exactly once. */
export function variant(service: string, row: DirectiveRow): string {
  const edits: Edit[] = [{ line: row.directive, ...(row.replace === undefined ? {} : { replace: row.replace }) }, ...(row.also ?? [])];
  const lines = service.split("\n");
  for (const e of edits) if (lines.filter((l) => l === e.line).length !== 1) throw new Error(`${row.id}: ${JSON.stringify(e.line)} is not one line of the shipped service`);
  return lines.flatMap((l) => { const e = edits.find((x) => x.line === l); return e === undefined ? [l] : e.replace === undefined ? [] : [e.replace]; }).join("\n");
}

if (process.argv[1]?.endsWith("variant.ts") === true && process.env["NODE_TEST_CONTEXT"] === undefined) {
  const row = ROWS.find((r) => r.id === process.argv[2]);
  if (row === undefined) { process.stderr.write(`no row ${String(process.argv[2])}\n`); process.exit(2); }
  process.stdout.write(variant(readFileSync(SHIPPED, "utf8"), row));
}
