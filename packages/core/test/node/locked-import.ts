// CSR-WO-3004 R10: the lockdown alone, for the tests that prove it refuses what the static rules refuse too (FEEDBACK §18;
// the gate's clause: a form the static rules miss counts as Low only if a test in the tree has the lockdown refuse
// that same form). The core's loader never runs an edition the static rules refuse, so these tests run it as the
// structural test's row 18 does: in a child of its own that locks down, then walks the edition and calls the one import
// (node/edition-files.ts `importEdition`), with no static rule before it. Test code only; never shipped.

import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { LOCKDOWN_FLAGS } from "../../src/node/lockdown.ts";
import { cleanEnv, REPO } from "./process.ts";

/**
 * Imports the edition whose package lies in `dir` in a locked-down child, through the one import, and returns the child's
 * output: a line `RESULT loaded <its exports, sorted>` (then `OUTCOME <JSON>` when it exports `outcome`, what a probe
 * edition saw), or `RESULT <error name>: <first line>`. The edition is copied to
 * the repository's node_modules under its name for the child's run, where the one import resolves it from the core (as
 * row 18's installs are), and removed after; each test names its edition apart.
 */
export async function lockedImport(dir: string): Promise<string> {
  const name = (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name: string }).name;
  const scratch = mkdtempSync(join(tmpdir(), "clearseal-locked-import-"));
  const place = join(REPO, "node_modules", ...name.split("/"));
  try {
    rmSync(place, { recursive: true, force: true });
    mkdirSync(place, { recursive: true });
    cpSync(dir, place, { recursive: true });
    const src = (f: string): string => JSON.stringify(pathToFileURL(join(REPO, "packages", "core", "src", "node", f)).href);
    const script = join(scratch, "child.ts");
    writeFileSync(
      script,
      `import { lockDown } from ${src("lockdown.ts")};
import { editionFilesFor, importEdition } from ${src("edition-files.ts")};
const said = (err: unknown): string => (err instanceof Error ? \`\${err.name}: \${err.message.split("\\n")[0] ?? ""}\` : String(err));
const files = editionFilesFor(${JSON.stringify(name)});
await lockDown();
try {
  const mod = await importEdition(files);
  console.log(\`RESULT loaded \${Object.keys(mod).sort().join(",")}\`);
  if ("outcome" in mod) console.log(\`OUTCOME \${JSON.stringify(mod.outcome)}\`);
} catch (err) {
  console.log(\`RESULT \${said(err)}\`);
}
`,
    );
    const child = spawn(process.execPath, [...LOCKDOWN_FLAGS, script], { env: cleanEnv(), cwd: scratch, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (c: Buffer) => (output += c.toString()));
    child.stderr.on("data", (c: Buffer) => (output += c.toString()));
    return await new Promise((resolve) => child.on("close", () => resolve(output)));
  } finally {
    rmSync(place, { recursive: true, force: true });
    if (name.startsWith("@") && readdirSync(dirname(place)).length === 0) rmdirSync(dirname(place));
    rmSync(scratch, { recursive: true, force: true });
  }
}
