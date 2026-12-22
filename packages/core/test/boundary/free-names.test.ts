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

import { checkSource, FORBIDDEN_GLOBALS, PERMITTED_GLOBALS } from "./supply-boundary.ts";
import { LOCKDOWN_FLAGS, NETWORK_GLOBALS } from "../../src/node/lockdown.ts";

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

  void it("a write to a built-in, a member of one or a prototype is refused in each form; one through an alias is the lockdown's (its stated limit)", () => {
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
    // The limit: an alias the rule does not follow. The lockdown freezes the built-ins, so this throws at run time.
    const alias = join(plantCase("alias-write", "js", "const p = Object.getPrototypeOf({});\ntry { p.x = 1; } catch {}"), "..");
    assert.deepEqual(checkSource(alias).filter((f) => f.rule === "global-write"), [], "an alias is not followed: the lockdown is the layer");
    // A fresh object a global makes is the edition's own.
    const fresh = join(plantCase("fresh-object", "js", 'const o = Object.defineProperty(Object.create(null), "x", { value: 1 });\no;'), "..");
    assert.deepEqual(checkSource(fresh).filter((f) => f.rule === "global-write"), []);
  });
});
