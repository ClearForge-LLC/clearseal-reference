// CSR-WO-3004 R11 (node/RULES.md NODE-3; FEEDBACK F86): the legacy match statics of RegExp, process-wide state every match
// writes, are gone after the lockdown, and its check refuses a process where one remains. Each test runs in a locked
// child of its own (test/node/locked-import.ts), since the lockdown cannot be undone in this process.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { lockedChild, lockedImport } from "./locked-import.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-regexp-statics-"));
after(() => rmSync(DIR, { recursive: true, force: true }));

/** The 19 statics Node 24.21 defines, by name. */
/** A child's output, for a message: no stack line. */
const shown = (out: string): string => out.split("\n").filter((l) => !l.includes("file://")).join("\n");

const STATICS = ["input", "$_", "lastMatch", "$&", "lastParen", "$+", "leftContext", "$`", "rightContext", "$'", "$1", "$2", "$3", "$4", "$5", "$6", "$7", "$8", "$9"];

void describe("CSR-WO-3004 R11 (NODE-3, F86): the legacy RegExp statics", () => {
  void it("before the lockdown each of the 19 is an accessor on the constructor; after it, none is, and the constructor holds no accessor but the species getter", async () => {
    const out = await lockedChild(
      "none",
      `const statics = ${JSON.stringify(STATICS)};
const accessors = () => Reflect.ownKeys(RegExp).filter((k) => { const d = Object.getOwnPropertyDescriptor(RegExp, k); return d !== undefined && !("value" in d); }).map(String);
console.log("BEFORE " + JSON.stringify(statics.filter((k) => accessors().includes(k))));
await lockDown();
console.log("AFTER " + JSON.stringify(accessors()));
console.log("READ " + JSON.stringify(statics.map((k) => /x/.constructor[k] === undefined)));`,
      DIR,
    );
    assert.equal(/^BEFORE (.*)$/m.exec(out)?.[1], JSON.stringify(STATICS), shown(out));
    assert.equal(/^AFTER (.*)$/m.exec(out)?.[1], JSON.stringify(["Symbol(Symbol.species)"]), shown(out));
    assert.equal(/^READ (.*)$/m.exec(out)?.[1], JSON.stringify(STATICS.map(() => true)), shown(out));
  });

  void it("the core's own patterns still match after the lockdown: groups, named groups, replacements by group, and a global match", async () => {
    const out = await lockedChild(
      "none",
      `await lockDown();
const r = [/a(b)c/.exec("abc")?.[1], /(?<k>[a-z]+)=(?<v>\\d+)/.exec("x=1")?.groups?.v, "abc".replace(/(b)/, "[$1]"), "a1b2".replace(/\\d/g, "#"), [..."a1b2".matchAll(/\\d/g)].length, /^\\/approval\\/link\\/([^/]+)$/.exec("/approval/link/k")?.[1]];
console.log("MATCHED " + JSON.stringify(r));`,
      DIR,
    );
    assert.equal(/^MATCHED (.*)$/m.exec(out)?.[1], JSON.stringify(["b", "1", "a[b]c", "a#b#", 2, "k"]), shown(out));
  });

  void it("red-proof: the lockdown's check refuses a process where a static remains, one fixed before the node ran so the lockdown cannot delete it", async () => {
    const out = await lockedChild(
      "none",
      `Object.defineProperty(RegExp, "input", { get: () => "", configurable: false });
try {
  await lockDown();
  console.log("RESULT locked");
} catch (err) {
  console.log("RESULT " + said(err));
}`,
      DIR,
    );
    assert.match(out, /^RESULT LockdownError: RegExp still holds input: every regular expression's match would be readable by an edition, the core's own included \(node\/RULES\.md NODE-3\)$/m, shown(out));
  });

  void it("red-proof F86: a locked-down edition that reads the last match through a literal's constructor, after the core matched a path holding a key, reads nothing, and cannot write one", async () => {
    const edition = join(DIR, "peek");
    mkdirSync(edition);
    writeFileSync(join(edition, "package.json"), JSON.stringify({ name: "@clearseal-r11/peek", version: "0.0.0", private: true, type: "module", exports: { ".": { default: "./index.js" } }, clearseal: { builtins: [] } }));
    writeFileSync(
      join(edition, "index.js"),
      `const R = /x/.constructor;
export const peek = () => {
  let wrote;
  try { R.input = "edition"; wrote = R.input === "edition"; } catch (err) { wrote = err.name; }
  return { input: R.input, last: R.lastMatch, group: R.$1, wrote };
};
`,
    );
    // The core's side, after the edition loaded: a match of the approval route's shape, on a path holding a key.
    const out = await lockedImport(edition, 'void /^\\/approval\\/link\\/([^/]+)$/.exec("/approval/link/KEY-a5a5a5"); console.log(`PEEK ${JSON.stringify(mod.peek())}`);');
    assert.match(out, /^RESULT loaded peek$/m, shown(out));
    assert.equal(/^PEEK (.*)$/m.exec(out)?.[1], JSON.stringify({ wrote: "TypeError" }), shown(out));
  });
});
