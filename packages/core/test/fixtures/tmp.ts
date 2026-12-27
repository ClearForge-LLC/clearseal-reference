// Where a test makes its scratch directories. A domain root is a POSIX path, on Windows too (the current drive), and
// "/tmp" names that drive's directory there, so one spelling serves the cage and fs alike. On Linux the runner points
// TMPDIR at a per-run directory it removes and checks (scripts/test.mjs), so a test makes its directories under
// tmpdir() there. Elsewhere "/tmp" stays: macOS's own temporary directory is a link the cage would refuse.
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import process from "node:process";

/** The directory scratch directories are made in, made if need be. */
export function scratchBase(): string {
  const base = process.platform === "linux" ? tmpdir() : "/tmp";
  mkdirSync(base, { recursive: true });
  return base;
}

/** Directories whose removal waits for the end of this process. */
const atExit: string[] = [];
process.once("exit", () => {
  for (const dir of atExit) rmSync(dir, { recursive: true, force: true });
});

/** Registers `dir` for removal when this process ends, on a pass or a failure, and returns it. Only a kill leaves it, and
 *  then the runner's own directory for the run holds it (scripts/test.mjs). */
export function removeAtExit(dir: string): string {
  atExit.push(dir);
  return dir;
}
