// CSR-WO-3004 R10: the core's child loader's own layers, alone. The loader (node/edition-loader.ts) runs the static rules
// first and starts no child while they find anything, so an edition they refuse never reaches the child's layers: the
// report's nonce, the requirement of one report, the one import and its load hook, the export rules' refusal of what
// they cannot read, and Node's permission model. Each of those is a second layer, and a second layer is proved by
// running it with the first taken away. This harness does exactly what the loader does but that: it installs the core
// and copies the edition into scratch outside any checkout, records the copy's digests as the rules would (ignoring
// their findings), starts the core's child on it with the loader's own flags, and reads its output with the loader's own
// reading (`childOutcome`). Test code only; never shipped, and no source file can reach it.

import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { checkTree } from "../../src/node/edition-check.ts";
import { SKIP_TOP } from "../../src/node/edition-files.ts";
import { childOutcome, childPermissions, installCore, type Loaded, scratchDir } from "../../src/node/edition-loader.ts";
import { LOCKDOWN_FLAGS } from "../../src/node/lockdown.ts";
import { CORE_PACKAGE } from "../../src/release/digest.ts";

/** Runs the core's child for `purpose` on the edition in `dir`, with no static rule before it. `alter`, if given, changes
 *  the digests the child is handed (a test of the child's hold to them). */
export function childAlone(dir: string, purpose: "exports" | "pin" = "exports", alter?: (digests: Record<string, string>) => Record<string, string>): Loaded {
  const name = (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name: string }).name;
  const scratch = scratchDir();
  try {
    const install = join(scratch, "install");
    const cwd = join(scratch, "cwd");
    mkdirSync(cwd);
    installCore(install);
    const target = join(install, "node_modules", ...name.split("/"));
    cpSync(dir, target, { recursive: true, verbatimSymlinks: true, filter: (src) => !SKIP_TOP.has(relative(dir, src).split(sep)[0] ?? "") });
    // The digests the rules record; their findings are what this harness takes away.
    const digests = Object.fromEntries(checkTree(target).digests);
    const checked = alter === undefined ? digests : alter(digests);
    const nonce = randomBytes(32).toString("hex");
    const child = join(install, "node_modules", ...CORE_PACKAGE.split("/"), "dist", "node", "edition-child.js");
    let out: string;
    try {
      out = execFileSync(process.execPath, [...LOCKDOWN_FLAGS, ...childPermissions(install), child, name, purpose], {
        encoding: "utf8",
        env: {},
        cwd,
        input: `${nonce}\n${JSON.stringify({ request: {}, checked })}`,
        stdio: ["pipe", "pipe", "pipe"],
        timeout: 60_000,
        killSignal: "SIGKILL",
        windowsHide: true,
      });
    } catch (err) {
      const e = err as { stderr?: string; message?: string };
      return { ok: false, stage: "run", detail: (e.stderr ?? e.message ?? "").trim().split("\n")[0] ?? "" };
    }
    return childOutcome(out, nonce, cwd, {});
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
