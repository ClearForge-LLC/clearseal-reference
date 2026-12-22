// CSR-WO-3004 R8-2 (rule (c)): the supply boundary reads every identifier as a reference except in the positions it lists
// as names (`isReference`). Two sweeps over positions, each position first measured, not assumed:
// - every position where JavaScript (or TypeScript, as it compiles) evaluates an identifier as a value: run with a
//   probe on the global object, whose getter and setter count each read and write, the position reads or writes it;
//   and with each forbidden name there, `process` among them, the boundary names it in that file;
// - every position the boundary lists as no reference: run the same way, the probe is never touched; and with each of
//   those names there, the boundary names none.
// A position is a whole module, so a module's own syntax (`export default`, `import`) is measured too: each runs as
// TypeScript compiles it to CommonJS, in a fresh context with `require` answering an empty module.

import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";
import vm from "node:vm";
import process from "node:process";

import ts from "typescript";

import { checkSource, FORBIDDEN_GLOBALS } from "./supply-boundary.ts";

const SCRATCH = fileURLToPath(new URL(`./.planted/references-${String(process.pid)}-${String(Date.now())}/`, import.meta.url));
after(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

/** A position: its label, its source with `X` for the identifier, and whether it is TypeScript (`.ts`) or JSX (`.jsx`
 *  syntax in a `.js` file, which Node refuses but the boundary still reads). */
type Position = readonly [label: string, code: string, kind?: "ts" | "jsx"];

/** Every position where an identifier is evaluated as a value. */
const VALUE: readonly Position[] = [
  ["an expression statement", "X;"],
  ["a class's extends", "class A extends X {}"],
  ["a class expression's extends", "const A = class extends X {};"],
  ["an extends in parentheses", "class A extends (X) {}"],
  ["an extends of a member", "class A extends X.constructor {}"],
  ["a computed object key", "const o = { [X]: 1 };"],
  ["a computed class field key", "class A { [X] = 1; }"],
  ["a computed method key", "class A { [X]() {} }"],
  ["a computed accessor key", "const o = { get [X]() { return 1; } };"],
  ["a static field's initialiser", "class A { static f = X; }"],
  ["an instance field's initialiser", "class A { f = X; }\nnew A();"],
  ["a static block", "class A { static { X; } }"],
  ["a default parameter", "function f(a = X) { return a; }\nf();"],
  ["an arrow's default parameter", "((a = X) => a)();"],
  ["a destructuring default", "const { a = X } = {};"],
  ["an array destructuring default", "const [a = X] = [];"],
  ["a computed destructuring key", "const { [X]: a } = {};"],
  ["a property's value", "const o = { a: X };"],
  ["a shorthand property", "const o = { X };"],
  ["an object spread", "const o = { ...X };"],
  ["an array element", "const a = [X];"],
  ["a template's substitution", "const s = `${X}`;"],
  ["a tagged template's tag", "X`x`;"],
  ["typeof", "const t = typeof X;"],
  ["void", "void X;"],
  ["a comma expression", "(0, X);"],
  ["a conditional", "const c = true ? X : 0;"],
  ["a logical assignment's value", "let x = null;\nx ??= X;"],
  ["new", "new X();"],
  ["an optional chain's object", "X?.y;"],
  ["an optional call", "X?.();"],
  ["an element access's object", 'X["y"];'],
  ["an element access's key", "({})[X];"],
  ["a call's argument", "String(X);"],
  ["a spread argument", "Math.max(...[X]);"],
  ["for-in's object", "for (const k in X) {}"],
  ["for-of's iterable", "for (const k of [X]) {}"],
  ["switch", "switch (X) {}"],
  ["a case", "switch (0) { case X: }"],
  ["a labelled statement's body", "l: X;"],
  ["instanceof", "({}) instanceof X;"],
  ["in", '"y" in X;'],
  ["await", "(async () => { await X; })();"],
  ["yield", "(function* () { yield X; })().next();"],
  ["an assignment's target", "X = 1;"],
  ["an update", "X++;"],
  ["an array destructuring target", "[X] = [1];"],
  ["an object destructuring target", "({ a: X } = { a: 1 });"],
  ["a shorthand assignment's default", "({ a = X } = {});"],
  ["a return", "(() => { return X; })();"],
  ["a throw", "try { throw X; } catch {}"],
  ["a getter's body", "({ get a() { return X; } }).a;"],
  ["a for statement's initialiser", "for (X; false; ) {}"],
  ["an if's condition", "if (X) {}"],
  ["a while's condition", "while (!X) break;"],
  ["a sequence in parentheses", "((X));"],
  ["export default", "export default X;"],
  ["a JSX tag", "const e = <X />;", "jsx"],
  ["a JSX attribute's value", "const e = <a b={X} />;", "jsx"],
  ["a JSX spread attribute", "const e = <a {...X} />;", "jsx"],
  ["a JSX child expression", "const e = <a>{X}</a>;", "jsx"],
  ["a decorator", "@X class A {}", "ts"],
  ["an as expression", "const y = X as unknown;", "ts"],
  ["a satisfies expression", "const y = X satisfies unknown;", "ts"],
  ["a non-null assertion", "X!;", "ts"],
  ["a type assertion", "const y = <unknown>X;", "ts"],
  ["an instantiation expression", "const y = X<string>;", "ts"],
  ["a class's extends with type arguments", "class A extends X<string> {}", "ts"],
  ["an enum member's initialiser", "enum E { a = X }", "ts"],
  ["a parameter property's default", "class A { constructor(public a = X) {} }\nnew A();", "ts"],
  ["a namespace's body", "namespace N { X; }", "ts"],
];

/** Every position the boundary lists as no reference. */
const NAME: readonly Position[] = [
  ["a member name after a dot", "({}).X;"],
  ["a member name after an optional dot", "({})?.X;"],
  ["a property key", "const o = { X: 1 };"],
  ["a method's name", "const o = { X() {} };"],
  ["an accessor's name", "const o = { get X() { return 1; } };"],
  ["a class field's name", "class A { X = 1; }"],
  ["a class method's name", "class A { X() {} }"],
  ["a static field's name", "class A { static X = 1; }"],
  ["a destructuring key", "const { X: a } = {};"],
  ["a declared variable", "let X = 1;"],
  ["a function's name", "function X() {}"],
  ["a function expression's name", "const f = function X() {};"],
  ["a parameter", "function f(X) {}"],
  ["a class's name", "class X {}"],
  ["a class expression's name", "const A = class X {};"],
  ["a catch binding", "try {} catch (X) {}"],
  ["an import's local name", 'import { y as X } from "./other.js";'],
  ["an import's imported name", 'import { X as y } from "./other.js";'],
  ["a default import", 'import X from "./other.js";'],
  ["a namespace import", 'import * as X from "./other.js";'],
  ["an export's exported name", "const y = 1;\nexport { y as X };"],
  ["a namespace re-export's name", 'export * as X from "./other.js";'],
  ["a label", "X: for (;;) break X;"],
  ["a JSX attribute's name", "const e = <a X={1} />;", "jsx"],
  ["a type annotation", "let a: X;", "ts"],
  ["a type query", "let a: typeof X;", "ts"],
  ["an implements clause", "class A implements X {}", "ts"],
  ["an interface's extends", "interface I extends X {}", "ts"],
  ["a type alias", "type T = X;", "ts"],
  ["a qualified type name", "let a: X.Y;", "ts"],
];

/** The identifiers the boundary refuses wherever they are a reference: the forbidden globals and `process`. */
const FORBIDDEN: readonly string[] = ["process", ...FORBIDDEN_GLOBALS];
const PROBE = "Probe";

/** How many times the position touched the probe, run as TypeScript compiles it. */
function touches([, code, kind]: Position): number {
  const js = ts.transpileModule(code.replace(/\bX\b/g, PROBE), { fileName: kind === "jsx" ? "p.jsx" : "p.ts", compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, experimentalDecorators: true } }).outputText;
  const context = vm.createContext({ exports: {}, require: () => ({}), React: { createElement: () => null } });
  vm.runInContext(`globalThis.n = 0; Object.defineProperty(globalThis, ${JSON.stringify(PROBE)}, { get() { globalThis.n++; return function Probe() {}; }, set() { globalThis.n++; }, configurable: true });`, context);
  try {
    // In a function, as CommonJS wraps a module: a module's declarations are its own, never the global object's.
    vm.runInContext(`(function (exports, require, React) {\n${js}\n})(exports, require, React);`, context);
  } catch {
    // A position may throw once it has read the probe (a call to it, a spread of it): the count is what is measured.
  }
  return vm.runInContext("globalThis.n", context) as number;
}

/** One edition per name, each position its own file, read by the boundary once. Returns the files it names `name` in. */
function filesNaming(name: string, positions: readonly Position[], tag: string): { named: Set<string>; files: string[] } {
  const dir = join(SCRATCH, `${tag}-${name}`);
  const files = positions.map(([, code, kind], i) => {
    const file = `p${String(i)}.${kind === "ts" ? "ts" : "js"}`;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, file), `${code.replace(/\bX\b/g, name)}\n`);
    return file;
  });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: `@clearseal-planted/${tag}-${name.toLowerCase()}`, private: true, type: "module", exports: { ".": { default: "./p0.js" } }, clearseal: { exports: {}, builtins: [] } }));
  const named = new Set(checkSource(dir).filter((f) => (f.rule === "forbidden-global" || f.rule === "process-referenced") && f.detail.startsWith(`${name}:`)).map((f) => f.file));
  return { named, files };
}

void describe("CSR-WO-3004 R8-2: rule (c) reads every identifier as a reference but in the positions it lists", () => {
  void it("each value position reads or writes its identifier when it runs, and each listed name position never does", () => {
    const silent = VALUE.filter((p) => touches(p) === 0).map(([label]) => label);
    const touching = NAME.filter((p) => touches(p) > 0).map(([label]) => label);
    console.log(`REFERENCES measured: ${String(VALUE.length)} value positions, ${String(NAME.length)} name positions`);
    assert.deepEqual(silent, [], "value positions that never touched the identifier");
    assert.deepEqual(touching, [], "name positions that touched it");
  });

  void it("red-proof: every forbidden global, and process, in every value position, is named by the boundary in that file", () => {
    const missed: string[] = [];
    for (const name of FORBIDDEN) {
      const { named, files } = filesNaming(name, VALUE, "value");
      files.forEach((file, i) => {
        if (!named.has(file)) missed.push(`${name} in ${(VALUE[i] as Position)[0]}`);
      });
    }
    console.log(`REFERENCES ${String(FORBIDDEN.length)} names × ${String(VALUE.length)} value positions: ${String(missed.length)} missed`);
    assert.deepEqual(missed, []);
  });

  void it("no forbidden global, nor process, is named in a position the boundary lists as no reference", () => {
    const named: string[] = [];
    for (const name of FORBIDDEN) {
      const found = filesNaming(name, NAME, "name");
      found.files.forEach((file, i) => {
        if (found.named.has(file)) named.push(`${name} in ${(NAME[i] as Position)[0]}`);
      });
    }
    assert.deepEqual(named, []);
  });

  void it("the inversion keeps the teaching edition clean", () => {
    const findings = checkSource(fileURLToPath(new URL("../../../teaching/", import.meta.url)));
    assert.deepEqual(findings, [], findings.map((f) => `${f.file}: ${f.rule}: ${f.detail}`).join("\n"));
  });
});
