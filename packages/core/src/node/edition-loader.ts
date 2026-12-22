// CSR-WO-3004 R9: the core's one loader of edition code for every purpose but serving it. The node imports its edition in
// its own process, locked down (node/cli.ts); anything else that must run an edition (the supply boundary's export check,
// `npm run pin`, any later tool) comes here, and takes back plain data. Both end in the one import, importEdition, which
// refuses a process the lockdown has not locked down (node/RULES.md NODE-12; the structural test, test/node/one-door.test.ts,
// holds that no other import of an edition's code is written in the repository).
//
// What runs: the edition, copied beside a copy of this core and the core's production tree into a fresh scratch directory
// outside any checkout, is loaded there by node/edition-child.ts, started with
// - the lockdown's flags, and the child locks itself down before any code of the edition's runs;
// - Node's permission model reading that install alone (the core, its tree, the edition, the child itself), and no
//   other grant: no write, no child process, no worker, no add-on. Node 24's permission model has no network grant to
//   withhold; the edition reaches no network module (NODE-10), and the lockdown removes the network globals (NODE-11);
// - the variables the caller hands it and none of its own environment;
// - an empty working directory of its own, beside the install, and a time limit.
// The child reports, under the nonce it read from stdin, the process it ran in, and a report that names another is refused.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

import { SKIP_TOP } from "./edition-files.ts";
import { LOCKDOWN_FLAGS } from "./lockdown.ts";
import { parseJsonStrict } from "../transport/json.ts";

/** A package name npm installs (lower case, at most 214 characters, an optional scope): one whose copy lands at its own
 *  place under the install's node_modules, and nowhere else. */
export const PACKAGE_NAME = /^(?=.{1,214}$)(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

/** How long a child may run before it is killed and its edition refused. Generous, for a slow runner: the teaching
 *  edition's export check takes well under a second. */
export const EDITION_LOAD_TIMEOUT_MS = 60_000;

/** The child's report line: its marker, then JSON { nonce, env, cwd, write, read, result }. */
export const REPORT_MARKER = "clearseal-edition-report ";

/** The scratch directories' prefix, under the system's temporary directory. */
export const SCRATCH_PREFIX = "clearseal-edition-";

/** On Windows the platform's process launcher (libuv's) adds the few variables a Windows process needs, from the caller's
 *  environment, to any environment it is given; those names, and only those, are allowed there beyond the caller's. */
const WINDOWS_ADDED: ReadonlySet<string> = new Set(["HOMEDRIVE", "HOMEPATH", "LOGONSERVER", "PATH", "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "USERDOMAIN", "USERNAME", "USERPROFILE", "WINDIR"]);

/** The child's permission flags: reading the install under `install` alone, and no other grant. */
export const childPermissions = (install: string): string[] => ["--permission", `--allow-fs-read=${install}`];

export type Purpose = "exports" | "pin";

export interface LoadOptions {
  /** The variables the child is given, by name; nothing else of the caller's environment. */
  env?: Readonly<Record<string, string>>;
  /** The request the child reads after the nonce: the purpose's own data, as JSON. */
  request?: Readonly<Record<string, unknown>>;
  /** The time limit, in milliseconds (EDITION_LOAD_TIMEOUT_MS by default). */
  timeoutMs?: number;
}

/** What came back: the purpose's plain data, or why there is none. `stage` says whether the child ever ran. */
export type Loaded = { ok: true; result: Record<string, unknown> } | { ok: false; stage: "setup" | "run"; detail: string };

/** The child's report: what its purpose found, and the process it ran in as it saw that process before the edition
 *  loaded (the names of its environment, its working directory, whether it could write a file, whether it could read
 *  outside its install). */
export interface Report {
  result: Record<string, unknown>;
  env: string[];
  cwd: string;
  write: boolean;
  read: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The child's report from its stdout, trusted only if authenticated. The nonce reaches the child on stdin, which the child
 * reads to its end before it loads anything of the edition's; the edition can print anything, but not a line carrying a
 * nonce it never saw. Exactly one report line must carry this nonce and a well-formed report; anything else (no line, two,
 * a wrong nonce, a malformed report) is a reason, never a result.
 */
export function parseReport(stdout: string, nonce: string): Report | string {
  const lines = stdout.split("\n").filter((l) => l.startsWith(REPORT_MARKER));
  const ours: Record<string, unknown>[] = [];
  for (const line of lines) {
    let value: unknown;
    try {
      value = JSON.parse(line.slice(REPORT_MARKER.length));
    } catch {
      continue;
    }
    if (isRecord(value) && value["nonce"] === nonce) ours.push(value);
  }
  if (ours.length !== 1) return `${String(ours.length)} authenticated report lines (${String(lines.length)} report-looking lines): the child's own report is missing or doubled`;
  const { result, env, cwd, write, read } = ours[0] ?? {};
  if (!isRecord(result)) return "the authenticated report carries no result";
  if (!Array.isArray(env) || !env.every((k) => typeof k === "string") || typeof cwd !== "string" || typeof write !== "boolean" || typeof read !== "boolean") return "the authenticated report does not say what process the child ran in";
  return { result, env, cwd, write, read };
}

/** Why the child's report is refused for the process it says it ran in, or undefined: a variable the caller did not hand it
 *  (on Windows, beyond what the launcher adds too), a working directory other than its own `cwd`, a grant to write, or a
 *  grant to read outside its install. */
export function childRefusal(report: Report, cwd: string, given: Readonly<Record<string, string>> = {}, platform: string = process.platform): string | undefined {
  const win = platform === "win32";
  const handed = new Set(Object.keys(given).map((k) => (win ? k.toUpperCase() : k)));
  // On Windows a name that starts with "=" is a drive's current directory, kept by the process itself, not a variable.
  const extra = report.env.filter((k) => !(win && (WINDOWS_ADDED.has(k.toUpperCase()) || k.startsWith("="))) && !handed.has(win ? k.toUpperCase() : k));
  if (extra.length > 0) return `its child held variables of the caller's environment (${extra.slice(0, 8).join(", ")})`;
  let same = false;
  try {
    same = realpathSync.native(report.cwd) === realpathSync.native(cwd);
  } catch {
    // A directory that does not exist is not its own.
  }
  if (!same) return "its child ran in another working directory than its own empty one";
  if (report.write) return "its child could write files";
  if (report.read) return "its child could read outside its own install";
  return undefined;
}

/** Is `path` outside every git checkout: no directory at or above it holds a `.git`? */
function outsideCheckout(path: string): boolean {
  for (let d = path; ; d = dirname(d)) {
    if (existsSync(join(d, ".git"))) return false;
    if (dirname(d) === d) return true;
  }
}

/** This core's package directory: the loader lies at <core>/src/node or <core>/dist/node. */
const CORE_DIR = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const CORE_NAME = "@clearseal/core";

/** A fresh scratch directory outside every checkout, or why there is none (thrown). The bundle check installs a bundle in
 *  one too (test/boundary/supply-boundary.ts). */
export function scratchDir(): string {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), SCRATCH_PREFIX)));
  if (!outsideCheckout(scratch)) {
    rmSync(scratch, { recursive: true, force: true });
    throw new Error(`the system's temporary directory (${tmpdir()}) lies inside a checkout, and no edition code runs there`);
  }
  return scratch;
}

const readPackage = (dir: string): Record<string, unknown> => {
  const value = parseJsonStrict(readFileSync(join(dir, "package.json"), "utf8"), 64);
  return isRecord(value) ? value : {};
};

/** The directory of package `name` as Node resolves it from `from`: the nearest node_modules at or above it. */
function packageDirFrom(from: string, name: string): string | undefined {
  for (let d = from; ; d = dirname(d)) {
    const candidate = join(d, "node_modules", ...name.split("/"));
    if (existsSync(join(candidate, "package.json"))) return candidate;
    if (dirname(d) === d) return undefined;
  }
}

/** This core as an installed package under `install`: its package.json, its built files and its schemas, and its production
 *  tree as installed beside it, each package by its real path, so nothing resolves back to where the core came from. */
function installCore(install: string): void {
  const core = join(install, "node_modules", ...CORE_NAME.split("/"));
  if (!existsSync(join(CORE_DIR, "dist", "node", "edition-child.js"))) throw new Error(`the core at ${CORE_DIR} is not built (no dist/node/edition-child.js): build it first`);
  for (const f of ["package.json", "dist", "schemas"]) cpSync(join(CORE_DIR, f), join(core, f), { recursive: true, dereference: true });
  const copied = new Map<string, string>();
  const deps = (dir: string): string[] => Object.keys(isRecord(readPackage(dir)["dependencies"]) ? (readPackage(dir)["dependencies"] as Record<string, unknown>) : {});
  const queue: [string, string][] = deps(CORE_DIR).map((n) => [CORE_DIR, n]);
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const [from, name] = next;
    const dir = packageDirFrom(from, name);
    if (dir === undefined) throw new Error(`the core's dependency ${name} is not installed beside it`);
    const real = realpathSync(dir);
    const prior = copied.get(name);
    if (prior !== undefined) {
      if (prior !== real) throw new Error(`the core's tree holds two copies of ${name}`);
      continue;
    }
    copied.set(name, real);
    cpSync(real, join(install, "node_modules", ...name.split("/")), { recursive: true, dereference: true });
    for (const d of deps(real)) queue.push([real, d]);
  }
}

/** The edition's tree, refusing an entry that is no file, directory or link (a named pipe, a socket, a device): reading
 *  one could block, and npm installs none (FEEDBACK F68). The top-level test/ and node_modules/ are not copied. */
function checkKinds(dir: string, top = true): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (top && SKIP_TOP.has(e.name)) continue;
    const path = join(dir, e.name);
    const st = lstatSync(path);
    if (st.isDirectory()) checkKinds(path, false);
    else if (!st.isFile() && !st.isSymbolicLink()) throw new Error(`${relative(dir, path) || e.name} is neither a file, a directory nor a link`);
  }
}

/**
 * Loads the edition whose package lies in `dir`, for `purpose`, in a locked-down child of its own, and returns what the
 * child reports: plain data. The edition's name must be one npm installs, so its copy lands at its own place (FEEDBACK
 * F69). Never throws for the edition's sake: a failure is `{ ok: false }`, naming whether the child ran.
 */
export function loadEdition(dir: string, purpose: Purpose, options: LoadOptions = {}): Loaded {
  const given = options.env ?? {};
  let scratch: string | undefined;
  try {
    let name: unknown;
    try {
      name = readPackage(dir)["name"];
    } catch (err) {
      return { ok: false, stage: "setup", detail: `its package.json does not read: ${err instanceof Error ? err.message : "error"}` };
    }
    if (typeof name !== "string" || !PACKAGE_NAME.test(name)) return { ok: false, stage: "setup", detail: `${JSON.stringify(typeof name === "string" ? name.slice(0, 64) : name)} is not a package name npm installs` };
    let install: string;
    let cwd: string;
    let child: string;
    try {
      checkKinds(dir);
      scratch = scratchDir();
      install = join(scratch, "install");
      cwd = join(scratch, "cwd");
      mkdirSync(cwd);
      installCore(install);
      const target = join(install, "node_modules", ...name.split("/"));
      if (relative(join(install, "node_modules"), target).split(sep)[0] === "..") throw new Error(`${name} would be copied outside the install`);
      cpSync(dir, target, { recursive: true, verbatimSymlinks: true, filter: (src) => !SKIP_TOP.has(relative(dir, src).split(sep)[0] ?? "") });
      child = join(install, "node_modules", ...CORE_NAME.split("/"), "dist", "node", "edition-child.js");
    } catch (err) {
      return { ok: false, stage: "setup", detail: err instanceof Error ? err.message : "error" };
    }
    const timeout = options.timeoutMs ?? EDITION_LOAD_TIMEOUT_MS;
    const nonce = randomBytes(32).toString("hex");
    let out: string;
    try {
      out = execFileSync(process.execPath, [...LOCKDOWN_FLAGS, ...childPermissions(install), child, name, purpose], {
        encoding: "utf8",
        env: { ...given },
        cwd,
        input: `${nonce}\n${JSON.stringify(options.request ?? {})}`,
        stdio: ["pipe", "pipe", "pipe"],
        timeout,
        killSignal: "SIGKILL",
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
      });
    } catch (err) {
      // An edition that crashes its child, exits it early or outruns its limit is refused, not waved through.
      const e = err as { code?: string; signal?: string | null; stderr?: string; message?: string };
      if (e.code === "ETIMEDOUT" || e.signal === "SIGKILL") return { ok: false, stage: "run", detail: `it did not finish within ${String(timeout)} ms` };
      return { ok: false, stage: "run", detail: (e.stderr ?? e.message ?? "").trim().split("\n")[0] ?? "" };
    }
    const report = parseReport(out, nonce);
    if (typeof report === "string") return { ok: false, stage: "run", detail: report };
    const wrong = childRefusal(report, cwd, given);
    return wrong === undefined ? { ok: true, result: report.result } : { ok: false, stage: "run", detail: wrong };
  } finally {
    if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
  }
}
