// CSR-WO-3004 R9: the core's one loader of edition code for every purpose but serving it. The node imports its edition in
// its own process, locked down (node/cli.ts); anything else that must run an edition (the supply boundary's export check,
// `npm run pin`, any later tool) comes here, and takes back plain data. Both end in the one import, importEdition, which
// refuses a process the lockdown has not locked down (node/RULES.md NODE-12; the structural test, test/node/one-door.test.ts,
// holds that no other import of an edition's code is written in the repository).
//
// What runs: in a fresh scratch directory outside any checkout, a copy of this core and the core's production tree is
// installed in one root and the edition is copied into another, beside it (R11, FEEDBACK F85): no lookup Node makes from
// the core's files passes through the edition's root, so where the edition's files sit never decides what the core
// resolves, whatever the edition is named. The edition is loaded there by node/edition-child.ts, started with
// - the lockdown's flags, and the child locks itself down before any code of the edition's runs;
// - Node's permission model reading those two roots alone (the core, its tree and the child itself; the edition), and
//   no other grant: no write, no child process, no worker, no add-on. Node 24's permission model has no network grant to
//   withhold; the edition reaches no network module (NODE-10), and the lockdown removes the network globals (NODE-11);
// - the variables the caller hands it and none of its own environment;
// - an empty working directory of its own, beside the install, and a time limit.
// The child reports, under the nonce it read from stdin, the process it ran in, and a report that names another is refused.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { randomBytes } from "node:crypto";

import { type Checked, checkTree, CORE_DIR, corePackages, coreTree, type Finding, PACKAGE_NAME } from "./edition-check.ts";
import { CORE_ROOT, EDITION_ROOT, editionWalk, REPORT_MARKER, SKIP_TOP } from "./edition-files.ts";
import { LOCKDOWN_FLAGS } from "./lockdown.ts";
import { CORE_PACKAGE } from "../release/digest.ts";
import { parseJsonStrict } from "../transport/json.ts";

/** Named here for the loader's callers: the child's report marker. */
export { REPORT_MARKER } from "./edition-files.ts";


/** How long a child may run before it is killed and its edition refused. Generous, for a slow runner: the teaching
 *  edition's export check takes well under a second. */
export const EDITION_LOAD_TIMEOUT_MS = 60_000;


/** The scratch directories' prefix, under the system's temporary directory. */
export const SCRATCH_PREFIX = "clearseal-edition-";

/** On Windows the platform's process launcher (libuv's) adds the few variables a Windows process needs, from the caller's
 *  environment, to any environment it is given; those names, and only those, are allowed there beyond the caller's. */
const WINDOWS_ADDED: ReadonlySet<string> = new Set(["HOMEDRIVE", "HOMEPATH", "LOGONSERVER", "PATH", "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "USERDOMAIN", "USERNAME", "USERPROFILE", "WINDIR"]);

/** The child's permission flags: reading the core's root and the edition's alone, and no other grant. */
export const childPermissions = (core: string, edition: string): string[] => ["--permission", `--allow-fs-read=${core}`, `--allow-fs-read=${edition}`];

/** The child's empty working directory, in the scratch directory beside the two roots. */
const CWD = "cwd";

export type Purpose = "exports" | "pin";

export interface LoadOptions {
  /** The variables the child is given, by name; nothing else of the caller's environment. */
  env?: Readonly<Record<string, string>>;
  /** The request the child reads after the nonce: the purpose's own data, as JSON. */
  request?: Readonly<Record<string, unknown>>;
  /** The time limit, in milliseconds (EDITION_LOAD_TIMEOUT_MS by default). */
  timeoutMs?: number;
}

/** What came back: the purpose's plain data, or why there is none. `stage` says how far it got: refused before anything
 *  was copied (`setup`), refused by the static rules on the copy, with their findings, and never run (`check`), or run
 *  and refused (`run`). */
export type Loaded =
  | { ok: true; result: Record<string, unknown> }
  | { ok: false; stage: "setup" | "run"; detail: string }
  | { ok: false; stage: "check"; detail: string; findings: readonly Finding[] };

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

/**
 * What a child's stdout says: its one authenticated report, from a child that ran as it was started, or a refusal. The
 * loader's reading of every child it starts; exported so the tests that run the child's own layers alone, with no static
 * rule before them, read its output the same way (test/boundary/child-alone.ts).
 */
export function childOutcome(out: string, nonce: string, cwd: string, given: Readonly<Record<string, string>>): Loaded {
  const report = parseReport(out, nonce);
  if (typeof report === "string") return { ok: false, stage: "run", detail: report };
  const wrong = childRefusal(report, cwd, given);
  return wrong === undefined ? { ok: true, result: report.result } : { ok: false, stage: "run", detail: wrong };
}

/**
 * CSR-WO-3004 R11 (FEEDBACK F85): why an edition named `name` is not placed, or undefined; judged before anything is
 * copied. Its name must be one npm installs (F69), and none that could take a place the core resolves from where npm
 * installs an edition beside the core: the core's own name or a package of its tree (or one nested under such a name),
 * a built-in module's name, or a name with a `node_modules` segment, which Node's lookup would read as a directory of
 * its own (the release check refuses such a slot too, RI-3). The loader's separate roots are the second layer: there,
 * no name places the edition where the core looks.
 */
export function placementRefusal(name: unknown): string | undefined {
  if (typeof name !== "string" || !PACKAGE_NAME.test(name)) return `${JSON.stringify(typeof name === "string" ? name.slice(0, 64) : name)} is not a package name npm installs`;
  if (name.split("/").includes("node_modules")) return `${name} names a node_modules directory, which Node's lookup reads as one of its own`;
  for (const p of coreTree()) if (name === p || name.startsWith(`${p}/`)) return `${name} is the core's or a package of the core's tree, so installing the edition would put its code in that package's place`;
  if (isBuiltin(name) || isBuiltin(`node:${name}`)) return `${name} is a built-in module's name`;
  return undefined;
}

/** An edition placed for its child: the scratch directory that holds it all (the caller removes it), the core's root,
 *  the edition's root and its copy in it, the child's working directory, and the child's script. */
export interface Placed {
  readonly name: string;
  readonly scratch: string;
  readonly core: string;
  readonly edition: string;
  readonly target: string;
  readonly cwd: string;
  readonly child: string;
}

type SetupRefused = { ok: false; stage: "setup"; detail: string };

/**
 * The edition in `dir`, placed: its tree walked, with a link or a special file refused (F68, F79); its name judged
 * (`placementRefusal`); then, and only then, a scratch directory with this core installed in one root and the edition
 * copied into the other. A refusal is a `setup` stage, and nothing is copied before the last of the refusals that read
 * only `dir`.
 */
export function placeEdition(dir: string): Placed | SetupRefused {
  // F68: an entry that is no file, directory or link (a named pipe, a socket, a device) is refused before anything in
  // the tree is read: reading one can block, and npm installs none.
  // F79: so is a link. The permission model follows a link wherever it leads, so one shipped in the tree would be a
  // read outside the copy; and npm's install of an edition from its bundle holds none.
  let walked: { links: string[]; others: string[] };
  try {
    walked = editionWalk(dir);
  } catch (err) {
    return { ok: false, stage: "setup", detail: `its tree does not read: ${err instanceof Error ? err.message : "error"}` };
  }
  const special = walked.others[0];
  if (special !== undefined) return { ok: false, stage: "setup", detail: `${relative(dir, special).split(sep).join("/")} is neither a file, a directory nor a link` };
  const link = walked.links[0];
  if (link !== undefined) return { ok: false, stage: "setup", detail: `${relative(dir, link).split(sep).join("/")} is a link: an edition's tree holds files and directories` };
  let name: unknown;
  try {
    name = readPackage(dir)["name"];
  } catch (err) {
    return { ok: false, stage: "setup", detail: `its package.json does not read: ${err instanceof Error ? err.message : "error"}` };
  }
  const refused = placementRefusal(name);
  if (refused !== undefined || typeof name !== "string") return { ok: false, stage: "setup", detail: refused ?? "no name" };
  let scratch: string | undefined;
  try {
    scratch = scratchDir();
    const core = join(scratch, CORE_ROOT);
    const edition = join(scratch, EDITION_ROOT);
    const cwd = join(scratch, CWD);
    mkdirSync(cwd);
    installCore(core);
    const target = join(edition, "node_modules", ...name.split("/"));
    cpSync(dir, target, { recursive: true, verbatimSymlinks: true, filter: (src) => !SKIP_TOP.has(relative(dir, src).split(sep)[0] ?? "") });
    const child = join(core, "node_modules", ...CORE_PACKAGE.split("/"), "dist", "node", "edition-child.js");
    return { name, scratch, core, edition, target, cwd, child };
  } catch (err) {
    if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
    return { ok: false, stage: "setup", detail: err instanceof Error ? err.message : "error" };
  }
}

/**
 * Starts the core's child on a placed edition for `purpose`, handing it the digests `checked` its walk must hold to,
 * and reads what it reports. The child's only start: the loader calls it once the static rules found nothing, and the
 * tests of the child's own layers (test/boundary/child-alone.ts) call it with the rules' findings left out; the structural
 * test (test/node/one-door.test.ts) holds that nothing else does.
 */
export function runChild(p: Placed, purpose: Purpose, checked: Readonly<Record<string, string>>, options: LoadOptions = {}): Loaded {
  const given = options.env ?? {};
  const timeout = options.timeoutMs ?? EDITION_LOAD_TIMEOUT_MS;
  const nonce = randomBytes(32).toString("hex");
  let out: string;
  try {
    out = execFileSync(process.execPath, [...LOCKDOWN_FLAGS, ...childPermissions(p.core, p.edition), p.child, p.name, purpose], {
      encoding: "utf8",
      env: { ...given },
      cwd: p.cwd,
      input: `${nonce}\n${JSON.stringify({ request: options.request ?? {}, checked })}`,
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
  return childOutcome(out, nonce, p.cwd, given);
}

/** This core as an installed package under `install`: its package.json, its built files and its schemas, and its production
 *  tree as installed beside it, each package by its real path, so nothing resolves back to where the core came from. */
export function installCore(install: string): void {
  const core = join(install, "node_modules", ...CORE_PACKAGE.split("/"));
  if (!existsSync(join(CORE_DIR, "dist", "node", "edition-child.js"))) throw new Error(`the core at ${CORE_DIR} is not built (no dist/node/edition-child.js): build it first`);
  for (const f of ["package.json", "dist", "schemas"]) cpSync(join(CORE_DIR, f), join(core, f), { recursive: true, dereference: true });
  for (const [name, real] of corePackages()) cpSync(real, join(install, "node_modules", ...name.split("/")), { recursive: true, dereference: true });
}

/**
 * Loads the edition whose package lies in `dir`, for `purpose`, in a locked-down child of its own, and returns what the
 * child reports: plain data. The edition is placed first (`placeEdition`: its tree and its name judged before anything
 * is copied, then the two roots). Never throws for the edition's sake: a failure is `{ ok: false }`, naming how far it got.
 *
 * CSR-WO-3004 R10 (NODE-12, FEEDBACK F79): check, then load. A link or special file anywhere in the tree is refused
 * before anything is copied. The copy is judged by the supply boundary's static rules (node/edition-check.ts), and no
 * child starts while any finding stands. The child is handed the digest of every file the rules read, holds its own
 * walk of the copy to exactly those before it imports anything, and its load hook holds each load to them (NODE-9): what
 * runs is what was checked. No caller can load an edition another way: this is the only call of the child.
 */
export function loadEdition(dir: string, purpose: Purpose, options: LoadOptions = {}): Loaded {
  const placed = placeEdition(dir);
  if (!("child" in placed)) return placed;
  try {
    // The static rules, on the copy the child will load. Nothing runs while any finding stands.
    let checked: Checked;
    try {
      checked = checkTree(placed.target);
    } catch (err) {
      return { ok: false, stage: "setup", detail: `the static rules did not complete: ${err instanceof Error ? err.message : "error"}` };
    }
    if (checked.findings.length > 0) return { ok: false, stage: "check", detail: `${String(checked.findings.length)} finding(s) of the supply boundary's static rules, first ${checked.findings[0]?.file ?? ""}: ${checked.findings[0]?.rule ?? ""}`, findings: checked.findings };
    return runChild(placed, purpose, Object.fromEntries(checked.digests), options);
  } finally {
    rmSync(placed.scratch, { recursive: true, force: true });
  }
}
