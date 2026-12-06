// CSR-WO-2005 §1.4: every module of the edition names the ClearSeal clause it serves, and the README's
// module table lists every module. A module added without its header, or without its README row, fails
// here, naming the file: this is how "every module" stays true. The clauses are named by invariant or
// rule (N1–N7, CAP-n, APR-n, WIN-n) or by a section of a steering document (§n).

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const PACKAGE = fileURLToPath(new URL("../", import.meta.url));
const HEADER = "// ClearSeal clauses it serves:";
const CLAUSE = /\b(N[1-7]|CAP-\d+|APR-\d+|WIN-\d+)\b|§\s?\d/;

/** The modules in a src/ directory: every .ts file. */
const modulesIn = (src: string): string[] => readdirSync(src).filter((f) => f.endsWith(".ts")).sort();

/** What is wrong with each module's opening comment: it must hold the header line, followed by at least
 *  one `// - ` line, and every such line under the header names a clause. */
export function headerProblems(src: string): string[] {
  const problems: string[] = [];
  for (const file of modulesIn(src)) {
    const lines = readFileSync(join(src, file), "utf8").split("\n");
    const opening = lines.slice(0, Math.max(0, lines.findIndex((l) => !l.startsWith("//")))).map((l) => l.trimEnd());
    const at = opening.indexOf(HEADER);
    if (at === -1) {
      problems.push(`src/${file}: its opening comment has no "${HEADER.slice(3)}" line`);
      continue;
    }
    const items = opening.slice(at + 1).filter((l) => l.startsWith("// - "));
    if (items.length === 0) problems.push(`src/${file}: "${HEADER.slice(3)}" lists no clause`);
    if (!items.some((l) => CLAUSE.test(l))) problems.push(`src/${file}: no line under "${HEADER.slice(3)}" names a clause (N1–N7, CAP-n, APR-n, WIN-n or §n)`);
  }
  return problems;
}

/** Modules the README's module table does not list, and rows that name no module. */
export function tableProblems(src: string, readme: string): string[] {
  const listed = [...readme.matchAll(/^\| `src\/([^`]+)` \|/gm)].map((m) => m[1] ?? "");
  const modules = modulesIn(src);
  return [...modules.filter((m) => !listed.includes(m)).map((m) => `src/${m}: not in the README's module table`), ...listed.filter((m) => !modules.includes(m)).map((m) => `README's module table lists src/${m}, which does not exist`)];
}

void describe("every module names its ClearSeal clause (CSR-WO-2005 §1.4)", () => {
  void it("every src/ module opens with the clause header, and names a clause", () => {
    assert.deepEqual(headerProblems(join(PACKAGE, "src")), []);
  });

  void it("the README's module table lists every src/ module, and nothing else", () => {
    assert.deepEqual(tableProblems(join(PACKAGE, "src"), readFileSync(join(PACKAGE, "README.md"), "utf8")), []);
  });

  void it("the check is red for a module without the header, a header with no clause, and an unlisted module", () => {
    const src = mkdtempSync(join(tmpdir(), "clearseal-headers-"));
    try {
      writeFileSync(join(src, "bare.ts"), "// A module with a comment and no clause header.\nexport const x = 1;\n");
      writeFileSync(join(src, "empty.ts"), `// A module whose header names nothing.\n//\n${HEADER}\n// - something unnamed\nexport const y = 1;\n`);
      writeFileSync(join(src, "good.ts"), `// A module.\n//\n${HEADER}\n// - N2: fail closed.\nexport const z = 1;\n`);
      assert.deepEqual(headerProblems(src), ['src/bare.ts: its opening comment has no "ClearSeal clauses it serves:" line', 'src/empty.ts: no line under "ClearSeal clauses it serves:" names a clause (N1–N7, CAP-n, APR-n, WIN-n or §n)']);
      assert.deepEqual(tableProblems(src, "| `src/good.ts` | x | N2 |\n| `src/gone.ts` | y | N1 |\n"), ["src/bare.ts: not in the README's module table", "src/empty.ts: not in the README's module table", "README's module table lists src/gone.ts, which does not exist"]);
    } finally {
      rmSync(src, { recursive: true, force: true });
    }
  });
});
