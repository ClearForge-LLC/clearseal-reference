// CSR-WO-3004 R12-1: the static rules take each file of an edition as a module, since that is how Node runs it, even a
// file that neither imports nor exports. Such a file was parsed as a script, which reads top-level `await` as a name: where V8
// read `await /…/` as a regular expression the rules read a division, and code V8 runs was, to the rules, the body of a
// regular expression.
//
// The oracle is V8, as in free-names.test.ts: each case is a file that neither imports nor exports (the shape the
// script goal misread), imported as a module in a child with no lockdown, with an accessor on Object.prototype under a canary name
// that records every read and write. Every case where V8 reached the canary must be refused by the rules: the canary
// named, or the file refused as unparsable. A case V8 refuses to parse runs nothing, and the rules may say what they
// like of it. The class is the parse goal's: top-level `await` before what is a regular expression or a division,
// across line breaks; HTML-like comments, which only the script goal has; a hashbang; escapes, in names and in reserved
// words; and the words module code reserves (strict mode's, and `await`).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, describe, it } from "node:test";
import process from "node:process";

import { checkSource } from "./supply-boundary.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-parse-goal-"));
after(() => {
  rmSync(DIR, { recursive: true, force: true });
});

/** The name every case reaches, which nothing declares. */
const C = "zzcanary";

/** [label, source, what V8 must do with it: "reaches" the canary, runs and does "not" reach it, or refuses to "parse"
 *  it; undefined where the case is in the class but its outcome is V8's to give]. None imports or exports anything. */
type Case = readonly [string, string, ("reaches" | "not" | "parse")?];

const CASES: readonly Case[] = [
  // Top-level await, and what follows it: a regular expression in the module goal, a division in the script goal.
  ["the outside review's shape: a regular expression after await, holding what the script goal reads as code", `const p = 3, q = 4;\nawait /p; var await; q/ / ${C} /\n2;`, "reaches"],
  ["await before a regular expression divided by the canary", `await /x/ / ${C};`, "reaches"],
  ["await before a regular expression, with the canary after it on the next line", `await /x/g\n${C};`, "reaches"],
  ["await on the canary itself", `await ${C};`, "reaches"],
  ["await on a parenthesised canary", `await (${C});`, "reaches"],
  ["await, a line break, then a regular expression", `const v = await\n/x/ / ${C};`, "reaches"],
  ["await in a template's substitution", `\`\${await /x/ / ${C}}\`;`, "reaches"],
  ["for await over the canary", `for await (const v of [${C}]);`, "reaches"],
  ["await on a regular expression whose body names the canary, and nothing else", `await /${C}/;`, "not"],
  ["await as a declared name, refused in a module", `var await = 1;\nawait / 2 / ${C};`, "parse"],
  ["await as a label, refused in a module", `await: ${C};`, "parse"],
  ["await written with an escape, refused in a module", `\\u0061wait /x/ / ${C};`, "parse"],
  ["await in a function that is not async, refused in a module", `function f() { await /x/ / ${C}; }\nf();`, "parse"],
  // HTML-like comments: the script goal reads each as a comment, the module goal does not have them.
  ["an HTML-like opening comment before the canary", `<!-- x\n${C};`, "parse"],
  ["an HTML-like opening comment after the canary", `${C}; <!-- x`],
  ["an HTML-like closing comment at a line's start", `const x = 1;\n--> ${C};`, "parse"],
  ["an HTML-like closing comment after a block comment", `/* x */ --> ${C};`, "parse"],
  // A hashbang, and names written with escapes.
  ["a hashbang, then the canary", `#!/usr/bin/env node\n${C};`, "reaches"],
  ["the canary written with an escape", `zzc\\u0061nary;`, "reaches"],
  ["the canary written with a braced escape", `zzc\\u{61}nary;`, "reaches"],
  // The words module code reserves, and what strict code refuses.
  ["let as a name", `var let = ${C};`, "parse"],
  ["static as a name", `var static = ${C};`, "parse"],
  ["yield as a name", `var yield = ${C};`, "parse"],
  ["implements as a name", `var implements = ${C};`, "parse"],
  ["package as a name", `var package = ${C};`, "parse"],
  ["interface as a name", `var interface = ${C};`, "parse"],
  ["a with statement", `with ({}) ${C};`, "parse"],
  ["a legacy octal literal", `010;\n${C};`, "parse"],
  ["an assignment to eval", `eval = ${C};`, "parse"],
  // The same, nested in code that never runs: the module goal refuses the whole file, so none of it runs at all.
  ["let as a name, in a function never called", `function f() { var let = ${C}; }`, "parse"],
  ["yield as a name, in an arrow never called", `const f = () => { var yield = ${C}; };`, "parse"],
  ["a with statement, in a function never called", `function f() { with ({}) ${C}; }`, "parse"],
  ["a legacy octal escape, in a function never called", `function f() { return "\\01" + ${C}; }`, "parse"],
  ["an assignment to arguments, in a function never called", `function f() { arguments = ${C}; }`, "parse"],
  ["a delete of a bare name, in a method never called", `const o = { m() { delete ${C}; } };`, "parse"],
  ["a block's function, outside the block (not hoisted in strict code)", `{ function ${C}() {} }\ntry { ${C}; } catch {}`, "reaches"],
  ["this at the top level, which is undefined in a module", `try { this.x; } catch { ${C}; }`, "reaches"],
];

/** Cases the module goal reads as bound and V8 runs without a lookup: the script goal read `await` as a free name. */
const BOUND: readonly Case[] = [
  ["await on a parenthesised binding", "const x = 1;\nawait (x);", "not"],
  ["await on a regular expression, then a division by a binding", "const x = 2;\nawait /a/ / x;", "not"],
];

/** The rules a refusal of a case may be. */
const REFUSING = new Set(["free-name", "parse-error", "module-goal"]);

/** Plants every case as a file that neither imports nor exports, in one edition, whose entry imports none of them. */
function plant(cases: readonly Case[], tag: string): { dir: string; files: string[] } {
  const dir = join(DIR, tag);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: `@clearseal-planted/parse-goal-${tag}`, private: true, type: "module", exports: { ".": { default: "./index.js" } }, clearseal: { exports: { configSchema: "configuration-schema" }, builtins: [] } }));
  writeFileSync(join(dir, "index.js"), 'export const configSchema = { type: "object" };\n');
  const files = cases.map(([, source], i) => {
    const name = `case-${String(i)}.js`;
    writeFileSync(join(dir, name), `${source}\n`);
    return name;
  });
  return { dir, files };
}

/** V8's answer for each file: imported as a module in one child with no lockdown, with an accessor on Object.prototype
 *  under the canary's name that records every read and write. */
function oracle(dir: string, files: readonly string[]): Map<string, "reaches" | "not" | "parse"> {
  const runner = join(DIR, `oracle-${String(Math.random()).slice(2)}.mjs`);
  writeFileSync(
    runner,
    `const out = {};
let hit = false;
Object.defineProperty(Object.prototype, ${JSON.stringify(C)}, { get() { hit = true; return undefined; }, set(v) { hit = true; }, configurable: true });
for (const [file, url] of ${JSON.stringify(files.map((f) => [f, pathToFileURL(join(dir, f)).href]))}) {
  hit = false;
  let parsed = true;
  try { await import(url); } catch (err) { if (err instanceof SyntaxError && !hit) parsed = false; }
  out[file] = !parsed ? "parse" : hit ? "reaches" : "not";
}
console.log("V8 " + JSON.stringify(out));
`,
  );
  const r = spawnSync(process.execPath, [runner], { encoding: "utf8", env: {}, cwd: DIR });
  const line = /^V8 (.*)$/m.exec(r.stdout)?.[1];
  assert.ok(line !== undefined, `the oracle ran: ${r.stdout}${r.stderr}`);
  return new Map(Object.entries(JSON.parse(line) as Record<string, "reaches" | "not" | "parse">));
}

/** What the rules say of each file: the findings that refuse it, by rule and the name they give. */
function rules(dir: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const f of checkSource(dir)) out.set(f.file, [...(out.get(f.file) ?? []), `${f.rule}: ${f.detail.split(":")[0] ?? ""}`]);
  return out;
}

void describe("CSR-WO-3004 R12-1: the static rules parse each file of an edition as a module, as V8 runs it", () => {
  void it("differential: every case of the parse goal's class that V8 runs and reaches the canary in is refused by the rules", () => {
    const { dir, files } = plant(CASES, "class");
    const v8 = oracle(dir, files);
    const said = rules(dir);
    const rows: string[] = [];
    const holes: string[] = [];
    for (const [i, [label, , expected]] of CASES.entries()) {
      const file = files[i] as string;
      const got = v8.get(file);
      const findings = said.get(file) ?? [];
      const refused = findings.filter((s) => REFUSING.has(s.split(":")[0] ?? "") && (!s.startsWith("free-name") || s === `free-name: ${C}`));
      rows.push(`  ${got ?? "?"}  ${label}: the rules ${findings.join("; ") || "nothing"}`);
      if (expected !== undefined) assert.equal(got, expected, `${label}: V8 ${got ?? "gave nothing"}, the case expects ${expected} (else it proves something else)`);
      if (got === "reaches" && refused.length === 0) holes.push(label);
    }
    console.log(`R12-1 PARSE GOAL (${String(CASES.length)} cases):\n${rows.join("\n")}`);
    assert.deepEqual(holes, [], "a case V8 runs reaching the canary, which the rules pass");
    assert.ok(CASES.filter(([, , e]) => e === "reaches").length >= 10, "the class holds live cases");
  });

  void it("the outside review's shape names the canary itself: the rules read what V8 runs, not only a parse error", () => {
    const { dir, files } = plant([CASES[0] as Case], "shape");
    assert.deepEqual(rules(dir).get(files[0] as string), [`free-name: ${C}`]);
  });

  void it("no file is left in the script goal, and a binding the module goal reads as such is no finding", () => {
    const { dir, files } = plant(BOUND, "bound");
    const v8 = oracle(dir, files);
    const said = rules(dir);
    for (const [i, [label]] of BOUND.entries()) {
      const file = files[i] as string;
      assert.equal(v8.get(file), "not", `${label}: V8 runs it with no lookup`);
      assert.deepEqual(said.get(file) ?? [], [], `${label}: no finding (the script goal named await as a free name)`);
    }
    assert.ok(![...rules(plant(CASES, "goal").dir).values()].flat().some((s) => s.startsWith("module-goal")), "every file parsed as a module");
  });
});
