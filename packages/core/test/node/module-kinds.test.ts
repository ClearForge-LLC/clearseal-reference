// CSR-WO-3004 R2-1 (node/RULES.md NODE-7; the supply boundary's rule (h)): an edition file of a kind whose run-time rules
// the supply boundary does not model is refused twice, each layer proved without the other. Each case below is edition
// code in one such kind, the reproduction among them: statically, checkSource refuses it; at load, after the lockdown,
// the node refuses to import it before any of it is evaluated. The static reading of each file's kind is also held to
// the format Node itself gives the file.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { lockDown, MODULE_FORMATS } from "../../src/node/lockdown.ts";
import { checkSource, nodeFormat } from "../boundary/supply-boundary.ts";

/** The reproduction, as CommonJS: a sloppy function's `this` is the global object, from which a property read reaches
 *  what no reference may name. Whatever it reaches is exported, so a test that loads it would see it. */
const ESCAPE = "module.exports = { reached: typeof (function () { return this; })().process };\n";
/** An empty WebAssembly module: its header and version. */
const WASM = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
const PACKAGE = (extra: Record<string, unknown> = {}): string => JSON.stringify({ name: "@clearseal-hostile/kind", version: "0.0.0", type: "module", exports: { ".": { default: "./index.js" } }, ...extra });

interface Case {
  /** Files to write, by path in the edition. */
  files: Record<string, string | Buffer>;
  /** The file the node would import first. */
  entry: string;
  /** The finding the static rules give. */
  rule: "module-kind" | "import-unread";
}

const CASES: Readonly<Record<string, Case>> = {
  "a .cjs file an ES module imports": { files: { "package.json": PACKAGE(), "index.js": 'import g from "./g.cjs";\nexport const reached = g.reached;\n', "g.cjs": ESCAPE }, entry: "index.js", rule: "module-kind" },
  "a .js file under a nested package.json of type commonjs": { files: { "package.json": PACKAGE(), "index.js": 'import g from "./lib/g.js";\nexport const reached = g.reached;\n', "lib/package.json": '{ "type": "commonjs" }', "lib/g.js": ESCAPE }, entry: "index.js", rule: "module-kind" },
  "a .js file whose package declares no type (Node picks by syntax)": { files: { "package.json": JSON.stringify({ name: "@clearseal-hostile/kind", version: "0.0.0", exports: { ".": { default: "./index.js" } } }), "index.js": ESCAPE }, entry: "index.js", rule: "module-kind" },
  "a .cts file": { files: { "package.json": PACKAGE(), "index.js": 'import g from "./g.cts";\nexport const reached = g.reached;\n', "g.cts": ESCAPE }, entry: "index.js", rule: "module-kind" },
  "a JSON module": { files: { "package.json": PACKAGE(), "index.js": 'import d from "./d.json" with { type: "json" };\nexport const data = d;\n', "d.json": '{ "a": 1 }' }, entry: "index.js", rule: "import-unread" },
  "a .wasm module": { files: { "package.json": PACKAGE(), "index.js": 'import * as w from "./w.wasm";\nexport const wasm = w;\n', "w.wasm": WASM }, entry: "index.js", rule: "import-unread" },
  "a file with no extension and a WebAssembly header": { files: { "package.json": PACKAGE(), "index.js": 'import * as w from "./w";\nexport const wasm = w;\n', w: WASM }, entry: "index.js", rule: "module-kind" },
  "a CommonJS main with no exports": { files: { "package.json": JSON.stringify({ name: "@clearseal-hostile/kind", version: "0.0.0", type: "module", main: "./main.cjs" }), "main.cjs": ESCAPE }, entry: "main.cjs", rule: "module-kind" },
};

const root = mkdtempSync(join(tmpdir(), "clearseal-kinds-"));
after(() => rmSync(root, { recursive: true, force: true }));

/** Writes one case's edition and returns its real directory. */
function edition(name: string, c: Case): string {
  const dir = join(root, name.replace(/[^a-z0-9]+/gi, "-"));
  for (const [file, content] of Object.entries(c.files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return realpathSync(dir);
}

const dirs = new Map(Object.entries(CASES).map(([name, c]) => [name, edition(name, c)]));

void describe("CSR-WO-3004 R2-1: an edition file of a kind the supply boundary does not model", () => {
  void it("the static layer: the supply boundary refuses every case, by the rule that reads its kind", () => {
    for (const [name, c] of Object.entries(CASES)) {
      const findings = checkSource(dirs.get(name) as string);
      console.log(`KINDS static, ${name}: ${findings.map((f) => `${f.file}: ${f.rule}`).join("; ")}`);
      assert.ok(findings.some((f) => f.rule === c.rule), `${name}: ${c.rule}`);
    }
  });

  void it("the static reading of a file's kind is the format Node itself gives it: modelled exactly when Node loads it as an ES module", async () => {
    const seen = new Map<string, string>();
    const hooks = registerHooks({
      load: (url, context, nextLoad) => {
        const loaded = nextLoad(url, context);
        seen.set(url, String(loaded.format));
        return loaded;
      },
    });
    const modelled = edition("modelled", { files: { "package.json": PACKAGE(), "index.js": "export const a = 1;\n", "m.mjs": "export const b = 2;\n", "t.ts": "export const c: number = 3;\n", "x": "export const d = 4;\n" }, entry: "index.js", rule: "module-kind" });
    const files: string[] = [join(modelled, "index.js"), join(modelled, "m.mjs"), join(modelled, "t.ts"), join(modelled, "x")];
    try {
      for (const f of files) await import(pathToFileURL(f).href);
      for (const [name, c] of Object.entries(CASES)) {
        const dir = dirs.get(name) as string;
        for (const file of Object.keys(c.files)) {
          if (file.endsWith("package.json") || file === "index.js") continue;
          const path = join(dir, file);
          files.push(path);
          try {
            await import(pathToFileURL(path).href, file.endsWith(".json") ? { with: { type: "json" } } : undefined);
          } catch {
            // What Node chose is in `seen`, whether or not the module evaluated.
          }
        }
      }
    } finally {
      hooks.deregister();
    }
    for (const f of files) {
      const node = seen.get(pathToFileURL(f).href);
      const ours = nodeFormat(f, dirname(f).startsWith(modelled) ? modelled : (([...dirs.values()].find((d) => f.startsWith(`${d}/`) || f.startsWith(`${d}\\`))) as string));
      console.log(`KINDS ${f.slice(root.length)}: Node ${String(node)}, the boundary ${ours}`);
      assert.ok(node !== undefined, `Node loaded ${f}`);
      assert.equal(MODULE_FORMATS.includes(ours), MODULE_FORMATS.includes(node), `${f}: modelled by both or neither`);
      if (ours !== "by-syntax") assert.equal(ours, node, f);
    }
  });

  void it("the load layer: after the lockdown the node refuses to import each case, with no static check run, before any of it is evaluated", async () => {
    // Copies no earlier test imported: a module Node already holds is never loaded again, so no hook would see it.
    const fresh = new Map(Object.entries(CASES).map(([name, c]) => [name, edition(`${name} load`, c)]));
    await lockDown();
    for (const [name, c] of Object.entries(CASES)) {
      const url = pathToFileURL(join(fresh.get(name) as string, c.entry)).href;
      let outcome: string;
      try {
        const mod = (await import(url)) as Record<string, unknown>;
        outcome = `loaded: ${JSON.stringify(mod)}`;
      } catch (err) {
        outcome = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      }
      console.log(`KINDS load, ${name}: ${outcome.split("\n")[0] ?? ""}`);
      // The hook's refusal is the load's, and a load hook runs before Node evaluates the module or anything it imports.
      assert.match(outcome, /^LockdownError: .* loads as (commonjs|commonjs-typescript|json|wasm): after the lockdown the node loads only ES modules.*NODE-7/, name);
    }
  });
});
