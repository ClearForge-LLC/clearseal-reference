// CSR-WO-3004 R9-2: rule (c) by unbound name. V8 resolves a name no scope of the module binds in the global scope, whose
// object inherits from Object.prototype, so an accessor defined there is reached by any such name the global object
// lacks, wherever the prototypes are not frozen yet. Every name the boundary finds unbound must therefore be one the
// list permits (PERMITTED_GLOBALS), each an own property of the global object once the lockdown has run.
//
// The oracle is V8: each case runs as a module in a child with no lockdown, with an accessor on Object.prototype under the
// case's name that records every read and write; the boundary must name every case where it fired, and none where the
// name is declared. Then the permitted list itself is measured in a locked-down child. Writes to the built-ins are the
// rule's second layer (the lockdown freezes them): each form here is refused, and an alias, which it cannot follow, is
// stated as its limit.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, describe, it } from "node:test";
import process from "node:process";

import { checkSource, FORBIDDEN_GLOBALS, PERMITTED_GLOBALS } from "./supply-boundary.ts";
import { LOCKDOWN_FLAGS, NETWORK_GLOBALS } from "../../src/node/lockdown.ts";
import { lockedImport } from "../node/locked-import.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-free-names-"));
after(() => {
  rmSync(DIR, { recursive: true, force: true });
});

/** The name each case uses, which nothing declares unless the case does. */
const N = "zzFree";

/** One case: [label, extension, source, the name it uses if not N, whether the source sits in a helper with no import or
 *  export of its own (a file TypeScript would read as a script), which the package's entry imports for its effect]. */
type Case = readonly [string, "js" | "ts" | "mjs", string, string?, "helper"?];

/** Free uses: each reads or writes `N` (or the name given last) with no declaration of it. [label, extension, source]. */
const FREE: readonly Case[] = [
  ["a bare read", "js", `${N};`],
  ["typeof", "js", `typeof ${N};`],
  ["a write", "js", `try { ${N} = 1; } catch {}`],
  ["a compound write", "js", `try { ${N} += 1; } catch {}`],
  ["an update", "js", `try { ${N}++; } catch {}`],
  ["an array destructuring target", "js", `try { [${N}] = [1]; } catch {}`],
  ["an object destructuring target", "js", `try { ({ a: ${N} } = { a: 1 }); } catch {}`],
  ["a shorthand destructuring target", "js", `try { ({ ${N} } = { ${N}: 1 }); } catch {}`],
  ["a for-of target", "js", `try { for (${N} of [1]); } catch {}`],
  ["a for-in target", "js", `try { for (${N} in { a: 1 }); } catch {}`],
  ["a call argument", "js", `String(${N});`],
  ["a template", "js", `\`\${${N}}\`;`],
  ["a shorthand property", "js", `({ ${N} });`],
  ["a class heritage", "js", `try { class A extends (${N} ?? Object) {} } catch {}`],
  ["an optional chain", "js", `${N}?.x;`],
  ["a default parameter, called", "js", `(function (a = ${N}) { return a; })();`],
  ["a computed key", "js", `({ [${N}]: 1 });`],
  ["an escaped identifier", "js", `zz\\u0046ree;`],
  ["a read inside a function, called", "js", `(() => ${N})();`],
  ["a read inside a class field, constructed", "js", `new (class { f = ${N}; })();`],
  ["a JSDoc typedef is no binding", "js", `/** @typedef {number} ${N} */\n${N};`],
  ["an ambient declaration is no binding", "ts", `declare const ${N}: number;\n${N};`],
  ["an ambient function is no binding", "ts", `declare function ${N}(): void;\n${N};`],
  ["an interface is no binding", "ts", `interface ${N} { a: number }\n${N};`],
  ["a type alias is no binding", "ts", `type ${N} = number;\n${N};`],
  ["an ambient namespace is no binding", "ts", `declare namespace ${N} { const a: number; }\n${N};`],
  ["a type-only import is no binding", "ts", `import type { ${N} } from "./other.ts";\n${N};`],
  ["arguments at the top of a module", "js", "try { arguments; } catch {}", "arguments"],
  ["a global augmentation is no binding", "ts", `declare global { const ${N}: number; }\n${N};`],
  ["an overload signature with no body is no binding", "ts", `function ${N}(): void;\n${N};`],
  ["a block's function, outside the block", "js", `{ function ${N}() {} }\ntry { ${N}; } catch {}`],
  ["a class expression's name, outside it", "js", `const A = class ${N} {};\ntry { ${N}; } catch {}`],
  ["a block's function, outside the block, in a file with no import or export", "js", `{ function ${N}() {} }\ntry { ${N}; } catch {}`, undefined, "helper"],
  ["a bare read in a file with no import or export", "js", `${N};`, undefined, "helper"],
  ["a name an export from another module carries on", "js", `export { ${N} } from "./other.js";\ntry { ${N}; } catch {}`],
  // CSR-WO-3004 R10-3 (F81): a parameter's default is evaluated in a scope the parameters make, which the body's own names
  // do not reach, so a name the body declares is still free in a default; one case for each kind of function.
  ["F81: a declaration's default, with the name a var of its body", "js", `function f(a = ${N}) { var ${N}; return a; }\nf();`],
  ["F81: an expression's default, with the name a function of its body", "js", `(function (a = ${N}) { function ${N}() {} return a; })();`],
  ["F81: an arrow's default, with the name a const of its body", "js", `((a = ${N}) => { const ${N} = 1; return a + ${N}; })();`],
  ["F81: a method's default, with the name a let of its body", "js", `({ m(a = ${N}) { let ${N} = 1; return a + ${N}; } }).m();`],
  ["F81: a setter's default, with the name a var of its body", "js", `({ set s(a = ${N}) { var ${N} = a; } }).s = undefined;`],
  ["F81: a constructor's default, with the name a var of its body", "js", `new (class { constructor(a = ${N}) { var ${N}; this.a = a; } })();`],
  ["F81: an async function's default, with the name a var of its body", "js", `(async function (a = ${N}) { var ${N}; return a; })();`],
  ["F81: a generator's default, with the name a var of its body", "js", `(function* (a = ${N}) { var ${N}; yield a; })().next();`],
  ["F81: a destructured parameter's default, with the name a var of its body", "js", `(function ({ a = ${N} } = {}) { var ${N}; return a; })();`],
];

/** Declared uses, which V8 resolves to the module's own binding: no lookup on the global object, and no finding. */
const BOUND: readonly Case[] = [
  ["a const", "js", `const ${N} = 1;\n${N};`],
  ["a let, written", "js", `let ${N};\n${N} = 2;\n[${N}] = [3];\n({ ${N} } = { ${N}: 4 });`],
  ["a var", "js", `var ${N} = 1;\n${N}++;`],
  ["a function", "js", `function ${N}() {}\n${N};`],
  ["a class", "js", `class ${N} {}\n${N};`],
  ["a parameter", "js", `(function (${N}) { return ${N}; })(1);`],
  ["a catch binding", "js", `try { throw 1; } catch (${N}) { ${N}; }`],
  ["a value import", "js", `import { ${N} } from "./other.js";\n${N};`],
  ["a namespace import", "js", `import * as ${N} from "./other.js";\n${N};`],
  ["a destructured binding", "js", `const { a: ${N} } = { a: 1 };\n${N};`],
  ["a for-of binding", "js", `for (const ${N} of [1]) ${N};`],
  ["a named function expression's own name", "js", `(function ${N}() { return ${N}; })();`],
  ["a TypeScript const", "ts", `const ${N}: number = 1;\n${N};`],
  ["an overloaded function with its body", "ts", `function ${N}(): void;\nfunction ${N}(): void {}\n${N};`],
  ["a function in a file with no import or export", "js", `function ${N}() {}\n${N};`, undefined, "helper"],
  ["a const in an .mjs file", "mjs", `const ${N} = 1;\n${N};`],
  ["a local exported under another name", "js", `const ${N} = 1;\nexport { ${N} as renamed };\n${N};`],
  // R10-3: what a default does see: an earlier parameter, and the scopes outside the function.
  ["a default naming an earlier parameter", "js", `(function (${N} = 1, b = ${N}) { return b; })();`],
  ["a default naming a binding of the module", "js", `const ${N} = 1;\n((a = ${N}) => { var ${N}; return a; })();`],
  ["a default naming a binding of an enclosing function", "js", `(function () { var ${N} = 1; return (function (a = ${N}) { return a; })(); })();`],
];

/** Writes one case as an edition package of its own, with the module it may import. */
function plantCase(id: string, ext: "js" | "ts" | "mjs", source: string, helper?: "helper"): string {
  const dir = join(DIR, id);
  mkdirSync(dir, { recursive: true });
  if (helper === undefined) writeFileSync(join(dir, `index.${ext}`), `${source}\nexport const configSchema = { type: "object" };\n`);
  else {
    writeFileSync(join(dir, `helper.${ext}`), `${source}\n`);
    writeFileSync(join(dir, `index.${ext}`), `import "./helper.${ext}";\nexport const configSchema = { type: "object" };\n`);
  }
  writeFileSync(join(dir, `other.${ext}`), `export const ${N} = 1;\n`);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: `@clearseal-planted/free-${id}`, private: true, type: "module", exports: { ".": { default: `./index.${ext}` } }, clearseal: { exports: { configSchema: "configuration-schema" }, builtins: [] } }));
  return join(dir, `index.${ext}`);
}

/** The rules that name a free name or a write through one. */
const NAMED = new Set(["free-name", "global-write", "forbidden-global", "process-referenced"]);
const named = (dir: string): string[] => checkSource(dir).filter((f) => NAMED.has(f.rule)).map((f) => `${f.rule}: ${f.detail.split(":")[0] ?? ""}`);

/** Runs each file as a module, in one child with no lockdown, each with an accessor on Object.prototype under its name
 *  that records every read and write. Returns the files for which it fired. */
function oracle(cases: readonly { file: string; name: string }[]): Set<string> {
  const runner = join(DIR, `oracle-${String(Math.random()).slice(2)}.mjs`);
  writeFileSync(
    runner,
    `const fired = [];
let hit = false;
for (const [url, name] of ${JSON.stringify(cases.map((c) => [pathToFileURL(c.file).href, c.name]))}) {
  Object.defineProperty(Object.prototype, name, { get() { hit = true; return undefined; }, set(v) { hit = true; }, configurable: true });
  hit = false;
  try { await import(url); } catch {}
  delete Object.prototype[name];
  if (hit) fired.push(url);
}
console.log("FIRED " + JSON.stringify(fired));
`,
  );
  const r = spawnSync(process.execPath, [runner], { encoding: "utf8", env: {}, cwd: DIR });
  const line = /^FIRED (.*)$/m.exec(r.stdout)?.[1];
  assert.ok(line !== undefined, `the oracle ran: ${r.stdout}${r.stderr}`);
  return new Set((JSON.parse(line) as string[]).map((u) => fileURLToPath(u)));
}

void describe("CSR-WO-3004 R9-2: rule (c) refuses every free name but the globals an edition may use", () => {
  void it("every use V8 resolves through the global object's prototypes is named by the boundary, and no declared name is", () => {
    const free = FREE.map(([label, ext, source, name, helper], i) => ({ label, name: name ?? N, file: plantCase(`free-${String(i)}`, ext, source, helper) }));
    const bound = BOUND.map(([label, ext, source, name, helper], i) => ({ label, name: name ?? N, file: plantCase(`bound-${String(i)}`, ext, source, helper) }));
    const fired = oracle([...free, ...bound]);
    const fireOf = (f: string): boolean => fired.has(f);
    const rows: string[] = [];
    for (const c of free) {
      const said = named(join(c.file, ".."));
      rows.push(`  free  ${c.label}: V8 ${fireOf(c.file) ? "looked up" : "did not look up"}; boundary ${said.join("; ") || "nothing"}`);
      assert.ok(fireOf(c.file), `${c.label}: the case reaches the prototype in V8 (else it proves nothing)`);
      assert.ok(said.some((s) => s.startsWith("free-name: ") || s.startsWith("global-write: ")), `${c.label}: named`);
    }
    for (const c of bound) {
      const said = named(join(c.file, ".."));
      rows.push(`  bound ${c.label}: V8 ${fireOf(c.file) ? "looked up" : "did not look up"}; boundary ${said.join("; ") || "nothing"}`);
      assert.ok(!fireOf(c.file), `${c.label}: V8 resolves it to the module's own binding`);
      assert.deepEqual(said, [], `${c.label}: not named`);
    }
    console.log(`R9-2 FREE NAMES (${String(free.length)} free, ${String(bound.length)} declared):\n${rows.join("\n")}`);
  });

  void it("the control: no other rule names any free case, so without this rule the test above fails on every one", () => {
    for (const [i, [label, ext, source, , helper]] of FREE.entries()) {
      const others = named(join(plantCase(`control-${String(i)}`, ext, source, helper), "..")).filter((s) => !s.startsWith("free-name: ") && !s.startsWith("global-write: "));
      assert.deepEqual(others, [], `${label}: only the rule under test names it`);
    }
  });

  void it("the permitted globals are own properties of the global object after the lockdown, and none is forbidden, removed or process", () => {
    const script = join(DIR, "permitted.ts");
    writeFileSync(script, `const { lockDown } = await import(${JSON.stringify(new URL("../../src/node/lockdown.ts", import.meta.url).href)});\nawait lockDown();\nconst names = ${JSON.stringify([...PERMITTED_GLOBALS])};\nconsole.log("MISSING " + JSON.stringify(names.filter((n) => !Object.hasOwn(globalThis, n))));\n`);
    const r = spawnSync(process.execPath, [...LOCKDOWN_FLAGS, script], { encoding: "utf8", env: {}, cwd: DIR });
    const missing = /^MISSING (.*)$/m.exec(r.stdout)?.[1];
    assert.ok(missing !== undefined, `${r.stdout}${r.stderr}`);
    assert.deepEqual(JSON.parse(missing), [], "each permitted name is the global object's own, after the lockdown");
    const refused = [...PERMITTED_GLOBALS].filter((n) => FORBIDDEN_GLOBALS.has(n) || NETWORK_GLOBALS.includes(n) || n === "process" || n.startsWith("Performance"));
    assert.deepEqual(refused, []);
    for (const n of ["Function", "eval", "WebAssembly", "Proxy", "Reflect", "global", "globalThis", "process", "navigator", "SharedArrayBuffer", "Atomics", "MessageChannel", "BroadcastChannel"]) assert.ok(!PERMITTED_GLOBALS.has(n), n);
  });

  void it("red-proof R10-5 (F76): the list is the globals the first-party editions use; each name R10 took off it is named, and each kept passes", () => {
    // The first-party editions' free names, measured with the list emptied: the teaching edition and the core's probes.
    const KEPT = [
    "AbortSignal", "Array", "Buffer", "Date", "Error", "Event", "JSON", "Map",
    "Object", "Promise", "RegExp", "String", "Symbol", "TextDecoder", "clearImmediate", "clearTimeout",
    "console", "crypto", "performance", "setImmediate", "setTimeout", "undefined",
    ];
    // The names R9's list held and R10's does not: each is a finding now, until a request adds it (node/RULES.md NODE-12).
    const REMOVED = [
    "AggregateError", "ArrayBuffer", "AsyncDisposableStack", "BigInt", "BigInt64Array", "BigUint64Array", "Boolean", "DataView",
    "DisposableStack", "EvalError", "FinalizationRegistry", "Float16Array", "Float32Array", "Float64Array", "Infinity", "Int16Array",
    "Int32Array", "Int8Array", "Intl", "Iterator", "Math", "NaN", "Number", "RangeError",
    "ReferenceError", "Set", "SuppressedError", "SyntaxError", "TypeError", "URIError", "Uint16Array", "Uint32Array",
    "Uint8Array", "Uint8ClampedArray", "WeakMap", "WeakRef", "WeakSet", "decodeURI", "decodeURIComponent", "encodeURI",
    "encodeURIComponent", "escape", "isFinite", "isNaN", "parseFloat", "parseInt", "unescape", "AbortController",
    "Blob", "ByteLengthQueuingStrategy", "CloseEvent", "CompressionStream", "CountQueuingStrategy", "Crypto", "CryptoKey", "CustomEvent",
    "DOMException", "DecompressionStream", "EventTarget", "File", "FormData", "Headers", "ReadableByteStreamController", "ReadableStream",
    "ReadableStreamBYOBReader", "ReadableStreamBYOBRequest", "ReadableStreamDefaultController", "ReadableStreamDefaultReader", "Request", "Response", "SubtleCrypto", "TextDecoderStream",
    "TextEncoder", "TextEncoderStream", "TransformStream", "TransformStreamDefaultController", "URL", "URLPattern", "URLSearchParams", "WritableStream",
    "WritableStreamDefaultController", "WritableStreamDefaultWriter", "atob", "btoa", "clearInterval", "queueMicrotask", "setInterval", "structuredClone",
    ];
    assert.deepEqual([...PERMITTED_GLOBALS].sort(), [...KEPT].sort(), "the list is these names: a change to it changes this test");
    const removed = new Set(checkSource(join(plantCase("r10-removed", "js", REMOVED.map((n) => `${n};`).join("\n")), "..")).filter((f) => f.rule === "free-name").map((f) => f.detail.split(":")[0]));
    assert.deepEqual(REMOVED.filter((n) => !removed.has(n)), [], "each removed name is named");
    assert.deepEqual(checkSource(join(plantCase("r10-kept", "js", KEPT.map((n) => `${n};`).join("\n")), "..")), [], "each kept name passes");
  });

  void it("a write to a built-in, a member of one or a prototype is refused in each form", () => {
    const writes: [string, string][] = [
      ["defineProperty on a prototype", 'Object.defineProperty(Object.prototype, "x", { get() { return 1; } });'],
      ["defineProperties", "Object.defineProperties(Array.prototype, {});"],
      ["setPrototypeOf on a global", "Object.setPrototypeOf(Object.prototype, null);"],
      ["assign onto a prototype", "Object.assign(Object.prototype, {});"],
      ["a member assignment", "Object.prototype.x = 1;"],
      ["a member assignment by key", 'Array.prototype["x"] = 1;'],
      ["a static member", "Promise.race = () => undefined;"],
      ["a delete", "delete Object.prototype.toString;"],
      ["an update", "Number.x++;"],
      ["a destructuring target", "[Object.prototype.x] = [1];"],
      ["a for-of target", "for (Object.prototype.x of [1]);"],
      ["the global object's prototype, by __defineGetter__", 'Object.prototype.__defineGetter__("x", () => 1);'],
    ];
    for (const [label, source] of writes) {
      const dir = join(plantCase(`write-${label.replace(/\W+/g, "-")}`, "js", source), "..");
      assert.ok(checkSource(dir).some((f) => f.rule === "global-write"), `${label}: refused`);
    }
    const proto = join(plantCase("proto-write", "js", "const a = {};\nconst b = {};\na.__proto__ = b;\na['__proto__'] = b;"), "..");
    assert.equal(checkSource(proto).filter((f) => f.rule === "prototype-write").length, 2, "a __proto__ write, by name or by key");
    // A fresh object a global makes is the edition's own.
    const fresh = join(plantCase("fresh-object", "js", 'const o = Object.defineProperty(Object.create(null), "x", { value: 1 });\no;'), "..");
    assert.deepEqual(checkSource(fresh).filter((f) => f.rule === "global-write"), []);
  });
});

/** The targets a write case may reach, as the write oracle reads them. */
type Target = "Object.prototype" | "Array.prototype" | "path" | "path.join" | "url";

/** Plants each write case, runs each as a module in one child with no lockdown, and returns, by file, whether its write
 *  reached its target there (V8's answer to "is this a write to the built-ins"). */
function writeOracle(cases: readonly { file: string; target: Target }[]): Map<string, boolean> {
  const runner = join(DIR, `write-oracle-${String(Math.random()).slice(2)}.mjs`);
  writeFileSync(
    runner,
    `import path from "node:path";
import url from "node:url";
const wrote = [];
for (const [u, target] of ${JSON.stringify(cases.map((c) => [pathToFileURL(c.file).href, c.target]))}) {
  const join = path.join;
  try { await import(u); } catch {}
  const read = { "Object.prototype": () => Object.hasOwn(Object.prototype, "zzW"), "Array.prototype": () => Object.hasOwn(Array.prototype, "zzW"), path: () => Object.hasOwn(path, "zzW"), "path.join": () => path.join !== join, url: () => Object.hasOwn(url, "zzW") };
  wrote.push(read[target]());
  delete Object.prototype.zzW;
  delete Array.prototype.zzW;
  delete path.zzW;
  delete url.zzW;
  path.join = join;
}
console.log("WROTE " + JSON.stringify(wrote));
`,
  );
  const r = spawnSync(process.execPath, [runner], { encoding: "utf8", env: {}, cwd: DIR });
  const line = /^WROTE (.*)$/m.exec(r.stdout)?.[1];
  assert.ok(line !== undefined, `the write oracle ran: ${r.stdout}${r.stderr}`);
  const wrote = JSON.parse(line) as boolean[];
  return new Map(cases.map((c, i) => [c.file, wrote[i] === true]));
}

/** Writes one write case as an edition package, declaring the built-ins it imports. */
function plantWrite(id: string, source: string): string {
  const file = plantCase(id, "js", source);
  const builtins = ["node:path", "node:url"].filter((b) => source.includes(`"${b}"`));
  writeFileSync(join(file, "..", "package.json"), JSON.stringify({ name: `@clearseal-planted/free-${id}`, private: true, type: "module", exports: { ".": { default: "./index.js" } }, clearseal: { exports: { configSchema: "configuration-schema" }, builtins } }));
  return file;
}

/** The rules that refuse a write to the built-ins, or a defining call or alias the rule cannot read to its target. */
const WRITE_RULES = new Set(["global-write", "prototype-write", "defining-call-unread", "defining-alias"]);

void describe("CSR-WO-3004 R10-4 (F82): the write rule follows each form to its target", () => {
  /** [label, source, the target V8 writes when it runs]. Each was a form R9's rule missed. */
  const FORMS: readonly [string, string, Target][] = [
    ["the defining function called through a comma", '(0, Object.defineProperty)(Object.prototype, "zzW", { value: 1, configurable: true });', "Object.prototype"],
    ["the defining function by call", 'Object.defineProperty.call(null, Object.prototype, "zzW", { value: 1, configurable: true });', "Object.prototype"],
    ["the defining function by apply", 'Object.defineProperty.apply(null, [Object.prototype, "zzW", { value: 1, configurable: true }]);', "Object.prototype"],
    ["the defining function with spread arguments", "Object.assign(...[Object.prototype, { zzW: 1 }]);", "Object.prototype"],
    ["a prototype through an instance's constructor", "({}).constructor.prototype.zzW = 1;", "Object.prototype"],
    ["a prototype through an instance's __proto__", "[].__proto__.zzW = 1;", "Array.prototype"],
    ["a prototype through getPrototypeOf of an instance", "Object.getPrototypeOf([]).zzW = 1;", "Array.prototype"],
    ["the defining function by a destructured alias (F77)", 'const { defineProperty } = Object;\ndefineProperty(Object.prototype, "zzW", { value: 1, configurable: true });', "Object.prototype"],
    ["the defining function by a renamed destructured alias", 'const { defineProperty: d } = Object;\nd(Object.prototype, "zzW", { value: 1, configurable: true });', "Object.prototype"],
    ["the defining function by a const alias", 'const d = Object.defineProperty;\nd(Object.prototype, "zzW", { value: 1, configurable: true });', "Object.prototype"],
    ["a built-in module's object, a member written", 'import path from "node:path";\npath.zzW = 1;', "path"],
    ["a built-in module's object, a member replaced", 'import path from "node:path";\npath.join = () => "/x";', "path.join"],
    ["a built-in module's object by its namespace's default", 'import * as p from "node:path";\np.default.zzW = 1;', "path"],
    ["a built-in module's object, defined on", 'import url from "node:url";\nObject.defineProperty(url, "zzW", { value: 1, configurable: true });', "url"],
    // Arguments the rule cannot read to their target: refused as such.
    ["the defining function by apply with a list it cannot read", 'const args = [Object.prototype, "zzW", { value: 1, configurable: true }];\nObject.defineProperty.apply(null, args);', "Object.prototype"],
    ["the defining function with a spread it cannot read", "const args = [Object.prototype, { zzW: 1 }];\nObject.assign(...args);", "Object.prototype"],
  ];

  void it("each form writes the built-ins where no lockdown ran, and the rule refuses each", () => {
    const planted = FORMS.map(([label, source, target], i) => ({ label, target, file: plantWrite(`f82-${String(i)}`, source) }));
    const wrote = writeOracle(planted);
    const rows: string[] = [];
    for (const c of planted) {
      const said = checkSource(join(c.file, "..")).filter((f) => WRITE_RULES.has(f.rule));
      rows.push(`  ${c.label}: V8 ${wrote.get(c.file) === true ? "wrote" : "did not write"} ${c.target}; boundary ${said.map((f) => f.rule).join(", ") || "nothing"}`);
      assert.equal(wrote.get(c.file), true, `${c.label}: the case writes its target in V8 (else it proves nothing)`);
      assert.ok(said.length > 0, `${c.label}: refused`);
    }
    console.log(`R10-4 WRITE FORMS (${String(planted.length)}):\n${rows.join("\n")}`);
  });

  // The stated limit: the rule reads no binding's value, so a built-in held in a binding is not followed (FEEDBACK §18,
  // logged Low under the gate's clause because this test shows the lockdown refusing each exact form, NODE-3).
  const LIMIT: readonly [string, string, Target][] = [
    ["a global held in a binding", "const O = Object;\nO.prototype.zzW = 1;", "Object.prototype"],
    ["a prototype held in a binding", "const proto = Object.prototype;\nproto.zzW = 1;", "Object.prototype"],
    ["a prototype of an instance held in a binding", "const p = Object.getPrototypeOf({});\np.zzW = 1;", "Object.prototype"],
    ["a prototype destructured from its global", "const { prototype } = Object;\nprototype.zzW = 1;", "Object.prototype"],
    ["a prototype handed to a function", "function f(o) { o.zzW = 1; }\nf(Object.prototype);", "Object.prototype"],
    ["a prototype in a binding, then defined on", 'const p = Object.prototype;\nObject.defineProperty(p, "zzW", { value: 1, configurable: true });', "Object.prototype"],
    ["a prototype held in an array", "const a = [Object.prototype];\na[0].zzW = 1;", "Object.prototype"],
    ["a built-in module's object held in a binding", 'import path from "node:path";\nconst q = path;\nq.zzW = 1;', "path"],
  ];

  void it("the stated limit: a built-in held in a binding is not followed; V8 writes each form where no lockdown ran, and the lockdown refuses each (NODE-3)", async () => {
    const planted = LIMIT.map(([label, source, target], i) => {
      const [imports, body] = source.startsWith("import ") ? [`${source.split("\n")[0] ?? ""}\n`, source.split("\n").slice(1).join("\n")] : ["", source];
      const probe = `${imports}let refused = "no";\ntry {\n${body}\n} catch (e) {\n  refused = e.name;\n}\nexport const outcome = refused;\n`;
      return { label, target, file: plantWrite(`limit-${String(i)}`, probe) };
    });
    const wrote = writeOracle(planted);
    const rows: string[] = [];
    for (const c of planted) {
      const dir = join(c.file, "..");
      assert.deepEqual(checkSource(dir).filter((f) => WRITE_RULES.has(f.rule)), [], `${c.label}: the rule does not follow a binding (else it belongs above)`);
      assert.equal(wrote.get(c.file), true, `${c.label}: where no lockdown ran, it writes`);
      // Locked down, through the one import: the write throws, and the edition says so.
      const out = await lockedImport(dir);
      rows.push(`  ${c.label}: ${(/^OUTCOME (.*)$/m.exec(out)?.[1] ?? out.trim())}`);
      assert.match(out, /^RESULT loaded configSchema,outcome$/m, `${c.label}: ${out}`);
      assert.match(out, /^OUTCOME "TypeError"$/m, `${c.label}: the frozen built-in refused the write: ${out}`);
    }
    console.log(`R10-4 THE LIMIT, LOCKED DOWN (${String(planted.length)}):\n${rows.join("\n")}`);
  });

  // CSR-WO-3004 R11 (F87): the forms R10's adversarial pass found the rule does not follow, exactly as it ran them. Rule
  // (c)'s write check reads writes named directly (NODE-3); every other form is the lockdown's. [label, source, what is
  // true when the write reached its target, read where no lockdown ran].
  const UNFOLLOWED: readonly [string, string, string][] = [
    ["a computed member name built by +", "Object[\"define\" + \"Property\"](Object.prototype, \"zzW\", { value: 1, configurable: true });", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["a computed member name from a const", "const k = \"defineProperty\";\nObject[k](Object.prototype, \"zzW\", { value: 1, configurable: true });", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["a destructuring assignment of the defining function", "let d;\n({ defineProperty: d } = Object);\nd(Object.prototype, \"zzW\", { value: 1, configurable: true });", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["the defining function destructured under a computed key", "const { [\"defineProperty\"]: d } = Object;\nd(Object.prototype, \"zzW\", { value: 1, configurable: true });", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["__defineGetter__ by call, its target the first argument", "Object.prototype.__defineGetter__.call(Array.prototype, \"zzW\", () => 1);", "Object.hasOwn(Array.prototype, \"zzW\")"],
    ["__defineGetter__ by apply", "({}).__defineGetter__.apply(Array.prototype, [\"zzW\", () => 1]);", "Object.hasOwn(Array.prototype, \"zzW\")"],
    ["a comma in the written member's object", "(0, Object.prototype).zzW = 1;", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["a comma in a defining call's target", "Object.defineProperty((0, Object.prototype), \"zzW\", { value: 1, configurable: true });", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["?? in the member's object", "(Object.prototype ?? 0).zzW = 1;", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["|| in the member's object", "(0 || Object.prototype).zzW = 1;", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["a conditional in the member's object", "(1 ? Object.prototype : 0).zzW = 1;", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["an identity call, Object(x)", "Object(Object.prototype).zzW = 1;", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["an inline array literal", "[Object.prototype][0].zzW = 1;", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["an inline object literal", "({ p: Object.prototype }).p.zzW = 1;", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["Object.assign onto Object(x)", "Object.assign(Object(Object.prototype), { zzW: 1 });", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["an array method returning the built-in", "[Object].map((x) => x.prototype)[0].zzW = 1;", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["an Object.fromEntries round trip", "Object.fromEntries([[\"p\", Object.prototype]]).p.zzW = 1;", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["a tagged template returning the built-in", "((s, v) => v)`${Object.prototype}`.zzW = 1;", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["a getter returning the built-in", "({ get p() { return Object.prototype; } }).p.zzW = 1;", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["a super property set with the prototype as receiver", "const o = { m() { super.zzW = 1; } };\no.m.call(Object.prototype);", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["Array.prototype.push called on Object.prototype", "Array.prototype.push.call(Object.prototype, 1);", "Object.hasOwn(Object.prototype, \"0\")"],
    ["Error.captureStackTrace onto Object.prototype", "Error.captureStackTrace(Object.prototype);", "Object.hasOwn(Object.prototype, \"stack\")"],
    ["a delete through a comma", "delete (0, Object.prototype).toLocaleString;", "!Object.hasOwn(Object.prototype, \"toLocaleString\")"],
    ["a destructuring target through a comma", "[(0, Object.prototype).zzW] = [1];", "Object.hasOwn(Object.prototype, \"zzW\")"],
    ["Error.prepareStackTrace through a comma", "(0, Error).prepareStackTrace = () => \"replaced\";", "String(new Error(\"x\").stack) === \"replaced\""],
    ["Buffer.poolSize through a comma", "(0, Buffer).poolSize = 12345;", "Buffer.poolSize === 12345"],
    ["a crypto.subtle method through a comma", "(0, crypto).subtle.digest = () => \"forged\";", "crypto.subtle.digest() === \"forged\""],
    ["RegExp.input through a comma", "(0, RegExp).input = \"edition-written\";", "RegExp.input === \"edition-written\""],
    ["RegExp.input through a binding", "const R = RegExp;\nR.input = \"edition-written\";", "RegExp.input === \"edition-written\""],
  ];

  void it("R11 (F87): each form the write rule does not follow writes where no lockdown ran, and the lockdown refuses each (NODE-3)", async () => {
    const rows: string[] = [];
    for (const [i, [label, source, reached]] of UNFOLLOWED.entries()) {
      const probe = `let refused = "no";\ntry {\n${source}\n} catch (e) {\n  refused = e.name;\n}\nexport const outcome = refused;\n`;
      const file = plantWrite(`f87-${String(i)}`, probe);
      const dir = join(file, "..");
      assert.deepEqual(checkSource(dir).filter((f) => WRITE_RULES.has(f.rule)), [], `${label}: the rule does not follow it (else it belongs with the followed forms)`);
      // Where no lockdown ran, in a process of its own: the write reaches its target.
      const runner = join(DIR, `f87-oracle-${String(i)}.mjs`);
      writeFileSync(runner, `try { await import(${JSON.stringify(pathToFileURL(file).href)}); } catch {}\nconsole.log("WROTE " + String(Boolean(${reached})));\n`);
      const oracle = spawnSync(process.execPath, [runner], { encoding: "utf8", env: {}, cwd: DIR });
      assert.match(oracle.stdout, /^WROTE true$/m, `${label}: where no lockdown ran, it writes: ${oracle.stdout}${oracle.stderr}`);
      const out = await lockedImport(dir);
      rows.push(`  ${label}: ${/^OUTCOME (.*)$/m.exec(out)?.[1] ?? out.trim()}`);
      assert.match(out, /^RESULT loaded configSchema,outcome$/m, `${label}: ${out}`);
      assert.match(out, /^OUTCOME "TypeError"$/m, `${label}: the lockdown refused the write: ${out}`);
    }
    console.log(`R11 (F87) THE FORMS NOT FOLLOWED, LOCKED DOWN (${String(rows.length)}):\n${rows.join("\n")}`);
  });
});
