// CSR-WO-3004 R10: the lockdown alone, for the tests that prove it refuses what the static rules refuse too (FEEDBACK §18;
// the gate's clause: a form the static rules miss counts as Low only if a test in the tree has the lockdown refuse
// that same form). The core's loader never runs an edition the static rules refuse, so these tests run it as the
// structural test's row 18 does: in a child of its own that locks down, then walks the edition and calls the one import
// (node/edition-files.ts `importEdition`), with no static rule before it. Test code only; never shipped.

import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import process from "node:process";

import { EDITION_ROOT } from "../../src/node/edition-files.ts";
import { LOCKDOWN_FLAGS } from "../../src/node/lockdown.ts";
import { cleanEnv } from "./process.ts";

/** Runs `body` (module source, with `lockDown`, `editionFilesFor`, `importEdition`, `NAME` and `said` in scope) in a
 *  process of its own started with the lockdown's flags, its script written in `dir`, and returns what it printed. */
export function lockedChild(name: string, body: string, dir: string, cwd: string = dir): Promise<string> {
  const src = (f: string): string => JSON.stringify(pathToFileURL(join(import.meta.dirname, "..", "..", "src", "node", f)).href);
  const script = join(dir, `child-${String(Math.random()).slice(2)}.ts`);
  writeFileSync(script, `import { lockDown } from ${src("lockdown.ts")};\nimport { editionFilesFor, importEdition } from ${src("edition-files.ts")};\nconst NAME = ${JSON.stringify(name)};\nconst said = (err: unknown): string => (err instanceof Error ? \`\${err.name}: \${err.message.split("\\n")[0] ?? ""}\` : String(err));\n${body}\n`);
  const child = spawn(process.execPath, [...LOCKDOWN_FLAGS, script], { env: cleanEnv(), cwd, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (c: Buffer) => (output += c.toString()));
  child.stderr.on("data", (c: Buffer) => (output += c.toString()));
  // A child's stack lines are left out: an assertion that quoted them would name the child's frames as its own.
  return new Promise((resolve) => child.on("close", () => resolve(plain(output))));
}

/** A child's output without its stack lines. */
export const plain = (s: string): string => s.split("\n").filter((l) => !/^\s+at /.test(l)).join("\n");

/**
 * Imports the edition whose package lies in `dir` in a locked-down child, through the one import, and returns the child's
 * output: a line `RESULT loaded <its exports, sorted>` (then `OUTCOME <JSON>` when it exports `outcome`, what a probe
 * edition saw), or `RESULT <error name>: <first line>`. R11: the edition is copied into a root of its own in scratch, and
 * its name resolved from there, as the loader's child resolves it; nothing is written in the repository. `then`, if
 * given, runs after a successful import, with the edition's namespace as `mod`: the core's side of a probe.
 */
export async function lockedImport(dir: string, then = ""): Promise<string> {
  const name = (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name: string }).name;
  const scratch = mkdtempSync(join(tmpdir(), "clearseal-locked-import-"));
  try {
    cpSync(dir, join(scratch, EDITION_ROOT, "node_modules", ...name.split("/")), { recursive: true });
    const from = JSON.stringify(join(scratch, EDITION_ROOT, "locked-import"));
    return await lockedChild(
      name,
      `const files = editionFilesFor(NAME, ${from});
await lockDown();
try {
  const mod = await importEdition(files);
  console.log(\`RESULT loaded \${Object.keys(mod).sort().join(",")}\`);
  if ("outcome" in mod) console.log(\`OUTCOME \${JSON.stringify(mod.outcome)}\`);
  ${then}
} catch (err) {
  console.log(\`RESULT \${said(err)}\`);
}`,
      scratch,
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
