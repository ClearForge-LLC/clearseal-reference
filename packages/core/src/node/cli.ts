#!/usr/bin/env -S node --disallow-code-generation-from-strings
// The node's entry (CSR-WO-1007b §1.1): `clearseal-node`, the only way a node starts. The order here is
// the control, and it is the whole point of this file:
//
//   1. capture every operator setting into a frozen snapshot   (node/settings.ts)
//   2. read the manifest, hash it, open the audit store, parse it   (PreparedNode.prepare)
//   3. only now import the edition the operator named in CLEARSEAL_EDITION
//   4. check what it exports, and start
//
// Nothing an edition runs at load time can change a setting read in step 1 or a manifest read in step
// 2. That is what `-1007a` left open: the operator named the manifest, but `startNode` read the name
// when it was called, which was after the edition's own `bin/` had imported the edition, so load-time
// code that assigned `process.env.CLEARSEAL_MANIFEST` chose the manifest that approved it.
//
// The edition is named, never pathed: CLEARSEAL_EDITION is a package name, resolved by the operator's
// own install. An edition cannot point the node at a file of its choosing, and this file imports
// nothing of the edition's before step 3.
//
// What this is not: a sandbox. Step 3 runs the edition's code in this process, so an edition that
// patches built-ins at load is hostile code already inside the node (architecture §4; the P2 hardening
// work order). The supply-boundary checker is the control that keeps such code from shipping.
//
// CSR-WO-1007c adds two things to the entry, both about the process around it:
//
//   0. before step 1, refuse a process started with a module-loading flag (`--import`, `-r`, a loader,
//      a config file that carries them, a snapshot, a package map), from NODE_OPTIONS or the command
//      line. Such a module runs before this file does, so it runs before the snapshot. That needs the
//      operator to set it, and a module that has already run could rewrite the evidence this reads, so
//      this is a refusal of an honest mistake, not a defence against code already inside;
//   and this file runs when npm's bin symlink names it: the `#!` line above makes the installed
//   `clearseal-node` a command, and the main-module check below compares real paths on both sides.
//
// CSR-WO-2019 part B adds the release check (release/RULES.md RI-18), between step 0 and step 1: the distribution
// digest of the tree this file runs from, and the manifest's `build` block verified against the operator's key set.
// Its own modules, and the audit store's that record a refusal, are this file's static imports: node built-ins and
// first-party code only. Everything else of the core, z-schema with it, is imported by `import()` after the check
// passes. A test holds that closure to its list, and one in a real release tree shows a changed covered module is
// refused before its code runs.

import { realpathSync, statSync } from "node:fs";
import { url as inspectorUrl } from "node:inspector";
import { getCompileCacheDir } from "node:module";
import { fileURLToPath } from "node:url";
import process from "node:process";

import { auditFromEnv, openAuditStore } from "../audit/config.ts";
import { checkInstalled, checkRelease, type CheckedTree, ReleaseRefused, releaseSettingsFrom, type VerifiedRelease } from "../release/start-check.ts";
import { caseCollisions, editionNameFrom, frozenEnv, manifestPathFrom, SettingsError } from "./names.ts";
import type { LastResortClass } from "./start.ts";

/** SYS-19: what answers a failure: the prepared node while the edition loads and the node starts, then the running node. */
type LastResortTarget = (cls: LastResortClass) => Promise<void>;

/** SYS-19 (CSR-WO-3004 R3, F24): the last resort the entry installs before the node starts, bound as the node grows. */
export interface LastResortSlot {
  bind(target: LastResortTarget): void;
}

/** SYS-19: how long after the first failure the process exits, whatever the last resort has not finished. */
const LAST_RESORT_DEADLINE_MS = 5_000;
const setTimeoutOwn = setTimeout;
const exitOwn = process.exit.bind(process);
const thenOwn = (Object.getOwnPropertyDescriptor(Promise.prototype, "then") as { value: (onFulfilled: () => void, onRejected: () => void) => Promise<void> }).value;

/**
 * SYS-19 (CSR-WO-3004 R2-5, R3): the node's last resort, on the process, installed by the entry before anything of the
 * edition's is imported. An uncaught exception or an unhandled rejection (edition code's, since an edition shares the
 * process) runs the target bound at that moment once, then exits 1: a supervised node comes back as a fresh process.
 * With no target yet (the release check, the settings), it names the failure and exits. A second failure while it runs
 * changes nothing, and after LAST_RESORT_DEADLINE_MS the process exits whatever is pending.
 */
function holdLastResort(): LastResortSlot {
  let target: LastResortTarget | undefined;
  let ran = false;
  const onFailure = (cls: LastResortClass) => (): void => {
    if (ran) return;
    ran = true;
    setTimeoutOwn(() => exitOwn(1), LAST_RESORT_DEADLINE_MS);
    if (target === undefined) {
      console.error(`clearseal-node: an ${cls === "uncaught-exception" ? "uncaught exception" : "unhandled rejection"} before the node was prepared`);
      exitOwn(1);
      return;
    }
    void Reflect.apply(thenOwn, target(cls), [() => exitOwn(1), () => exitOwn(1)]);
  };
  process.on("uncaughtException", onFailure("uncaught-exception"));
  process.on("unhandledRejection", onFailure("unhandled-rejection"));
  return Object.freeze({ bind: (t: LastResortTarget): void => void (target = t) });
}

/** What an edition's package entry must export, and nothing else (CSR-WO-1007a §1.2). */
const EDITION_EXPORTS: readonly string[] = ["definitions", "configSchema"];

/** The edition's two values, from a module namespace the node has just imported. */
function editionFrom(name: string, mod: Record<string, unknown>): { definitions: never[]; configSchema: Record<string, unknown> } {
  const exported = Object.keys(mod).filter((k) => k !== "default");
  const extra = exported.filter((k) => !EDITION_EXPORTS.includes(k));
  if (extra.length > 0) throw new SettingsError(`${name} exports ${extra.join(", ")}: an edition exports its definitions and its configSchema, and nothing else`);
  const missing = EDITION_EXPORTS.filter((k) => !Object.hasOwn(mod, k));
  if (missing.length > 0) throw new SettingsError(`${name} does not export ${missing.join(", ")}: an edition exports its definitions and its configSchema`);
  return { definitions: mod["definitions"] as never[], configSchema: mod["configSchema"] as Record<string, unknown> };
}

/**
 * Flags that run a module, or code, in this process before the entry runs (CSR-WO-1007c §1.2), by the
 * name Node knows them by. Enumerated against Node 24.21.0's `node --help`, which lists every one, and
 * nodejs.org/docs/latest-v24.x/api/cli.html (the shipped node.1 omits some, --import among them):
 *   --import, --require / -r         preload an ES module / a CommonJS module;
 *   --loader / --experimental-loader  a customization-hooks module, loaded first;
 *   --experimental-config-file, --experimental-default-config-file
 *                                    a node.config.json whose `nodeOptions` can carry `import` and
 *                                    `require` (measured: its import runs, and it is not in execArgv);
 *   --snapshot-blob                  restores a startup snapshot: state built by code run elsewhere,
 *                                    and a deserialize-main function that runs in place of the entry;
 *   --experimental-package-map       a file that decides, exclusively, where every bare specifier
 *                                    resolves, so it chooses what the entry's own static imports load;
 *   -e / --eval, -p / --print, -pe   run a script that can import the entry itself, after running
 *                                    anything else first (measured: the entry is then the main module);
 *   --test, --test-reporter, --test-global-setup
 *                                    the test runner, which with --test-isolation=none runs its reporter,
 *                                    its global setup and other test files in this process first
 *                                    (measured: a reporter module runs, then the entry starts a node).
 * `--env-file` is not here: a NODE_OPTIONS in the file is applied, but it also lands in the environment
 * this reads, so it is refused by what it carries.
 */
export const MODULE_LOADING_FLAGS: ReadonlySet<string> = new Set(["--import", "--require", "-r", "--loader", "--experimental-loader", "--experimental-config-file", "--experimental-default-config-file", "--snapshot-blob", "--experimental-package-map", "-e", "--eval", "-p", "--print", "-pe", "-ep", "--test", "--test-reporter", "--test-global-setup"]);

/**
 * NODE_OPTIONS as Node splits it: at a space outside double quotes, with \ escaping inside them. This
 * also splits at any other whitespace, where Node does not (it refuses such a token instead); that only
 * ever finds more tokens, so it can refuse more, never less.
 */
function nodeOptionsTokens(value: string): string[] {
  const tokens: string[] = [];
  let token = "";
  let started = false;
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i] as string;
    if (quoted && c === "\\" && i + 1 < value.length) {
      token += value[++i] as string;
    } else if (c === '"') {
      quoted = !quoted;
      started = true;
    } else if (!quoted && /\s/.test(c)) {
      if (started) tokens.push(token);
      token = "";
      started = false;
    } else {
      token += c;
      started = true;
    }
  }
  if (started) tokens.push(token);
  return tokens;
}

/** A flag's name as Node matches it: before any `=`, with `_` read as `-` in a long option. */
function flagName(token: string): string {
  const name = token.split("=", 1)[0] as string;
  return name.startsWith("--") ? `--${name.slice(2).replaceAll("_", "-")}` : name;
}

/**
 * Every module-loading flag the process was started with, and where it came from. Any token that reads
 * as one counts, even in a value's position: a false refusal costs a restart, a missed one costs N2.
 */
export function moduleLoadingFlags(nodeOptions: string | undefined, execArgv: readonly string[]): string[] {
  return flagsNamed(nodeOptions, execArgv, (name) => MODULE_LOADING_FLAGS.has(name));
}

/** Every flag of NODE_OPTIONS and the command line whose name `match` accepts, and where it came from. */
function flagsNamed(nodeOptions: string | undefined, execArgv: readonly string[], match: (name: string) => boolean): string[] {
  const found: string[] = [];
  for (const [source, tokens] of [["NODE_OPTIONS", nodeOptionsTokens(nodeOptions ?? "")], ["the command line", execArgv]] as const) {
    for (const token of tokens) {
      const name = flagName(token);
      if (match(name)) found.push(`${name} (from ${source})`);
    }
  }
  return found;
}

/**
 * RI-34: the OpenSSL settings Node 24 honours that can load native code (`node --help`, and OpenSSL's own provider and
 * engine directories). A provider a configuration names is loaded while the process initialises, before this entry
 * runs, so refusing it stops the node from serving on such a configuration; it cannot unload what already ran.
 */
export const OPENSSL_FLAGS: ReadonlySet<string> = new Set(["--openssl-config", "--openssl-shared-config", "--openssl-legacy-provider"]);
export const OPENSSL_ENVIRONMENT: readonly string[] = ["OPENSSL_CONF", "OPENSSL_MODULES", "OPENSSL_ENGINES"];

/** RI-36: an inspector flag, by any of its names (`--inspect`, `--inspect-brk`, `--inspect-port`, `--debug-port`, ...). */
const isInspectorFlag = (name: string): boolean => name.startsWith("--inspect") || name.startsWith("--debug");

/** RI-38, diagnostics: the dynamic loader's variables, which load a library into the process before any JavaScript. */
export const LOADER_ENVIRONMENT: readonly string[] = ["LD_PRELOAD", "LD_AUDIT", "LD_LIBRARY_PATH", "DYLD_INSERT_LIBRARIES", "DYLD_LIBRARY_PATH"];

/** RI-38, diagnostics: Node's own diagnostic outputs, which write files where the launcher points them (coverage, CPU and
 *  heap profiles, reports, trace events, heap snapshots, redirected warnings). */
const isDiagnosticOutputFlag = (name: string): boolean => ["--cpu-prof", "--heap-prof", "--report", "--trace-event", "--heapsnapshot", "--diagnostic-dir", "--redirect-warnings"].some((p) => name.startsWith(p)) || name === "--prof" || name === "--prof-process";

/** RI-23: the files the audit store reads and writes, by setting. */
const STORE_FILES: readonly string[] = ["AUDIT_LOG", "AUDIT_ANCHOR", "AUDIT_DIGEST_KEY_FILE", "AUDIT_SIGNING_KEY_FILE"];

/** RI-23: the first of the store's files the environment places inside the root, or undefined. Located before any is read. */
function storeFileInsideRoot(env: Readonly<Record<string, string>>, contains: (path: string) => boolean): string | undefined {
  return STORE_FILES.find((k) => (env[k] ?? "") !== "" && contains(env[k] as string));
}

/**
 * RI-21: a refused start's row. It goes to the operator's audit store, by the store's own code, which is part of the
 * verifier's closure; nothing the check refused is loaded to write it. Under AUDIT_STORE=seam-only it is the stderr
 * line. An audit configuration that cannot open leaves the refusal on stderr, where the entry prints it.
 */
async function recordRefusal(env: Readonly<Record<string, string>>, reason: string, contains: ((path: string) => boolean) | undefined): Promise<void> {
  try {
    // RI-23: the store's files are located before any is read. One inside the release root is never read or written: a
    // key a tree-writer corrupted there would suppress the row, and a write there would change the tree. A refusal made
    // before the root was walked cannot locate them, so it reads none and its row goes to stderr (RI-21).
    const unlocated = contains === undefined || storeFileInsideRoot(env, contains) !== undefined;
    const mode = unlocated ? undefined : auditFromEnv(env);
    if (mode === undefined || mode.mode === "seam-only") {
      console.error(`[audit-seam] release-refused ${JSON.stringify({ reason })}`);
      return;
    }
    // The log and the anchor are never the manifest (AU-21), as at every start.
    const forbidden: { setting: string; identity: string }[] = [];
    try {
      const manifest = manifestPathFrom(env);
      const st = statSync(manifest, { bigint: true });
      forbidden.push({ setting: "CLEARSEAL_MANIFEST", identity: `${String(st.dev)}:${String(st.ino)}` });
    } catch {
      // No manifest to compare: nothing to forbid.
    }
    const store = openAuditStore(mode, undefined, forbidden);
    try {
      store?.append("release-refused", { reason });
    } finally {
      await store?.close();
    }
  } catch {
    // The refusal stands; the entry prints it.
  }
}

/**
 * Starts the node the environment describes. Returns its URL; throws to refuse start. `execArgv` is the
 * command line's flags, before the script: the process's own unless a caller names them.
 */
export async function runNode(env: NodeJS.ProcessEnv, execArgv: readonly string[] = process.execArgv, lastResort?: LastResortSlot): Promise<{ url: string; close: () => Promise<void> }> {
  // One frozen copy of the environment, its names normalised on Windows (RI-38): every check and the snapshot read it.
  // Names that collide on Windows are found first, since the copy keeps only one of each.
  const collisions = caseCollisions(env);
  const frozen = frozenEnv(env);
  // 0: nothing but the core ran before this line (CSR-WO-1007c §1.2).
  const preloads = moduleLoadingFlags(frozen["NODE_OPTIONS"], execArgv);
  if (preloads.length > 0) throw new SettingsError(`the process was started with ${preloads.join(", ")}: a module-loading flag runs code before the node reads its settings; start clearseal-node without it`);
  // RI-35: the V8 compile cache runs a cached compilation in place of the source the release check holds.
  const cache = frozen["NODE_COMPILE_CACHE"];
  if ((cache !== undefined && cache !== "") || getCompileCacheDir() !== undefined) throw new SettingsError("the V8 compile cache is on (NODE_COMPILE_CACHE): a cached compilation runs in place of the module source the release check holds; start clearseal-node without it (release/RULES.md RI-35)");
  // NODE-9 (CSR-WO-3004 R3): with links preserved, Node names an edition's module by the path through its install link and
  // follows that link afresh at each import, so a link retargeted after the walk leads to files the walk never read.
  const preserved = [...flagsNamed(frozen["NODE_OPTIONS"], execArgv, (name) => name === "--preserve-symlinks"), ...((frozen["NODE_PRESERVE_SYMLINKS"] ?? "") === "" ? [] : ["NODE_PRESERVE_SYMLINKS (from the environment)"])];
  if (preserved.length > 0) throw new SettingsError(`the process was started with ${preserved.join(", ")}: with links preserved, an edition's later imports follow its install link afresh, past the files read at start; start clearseal-node without it (node/RULES.md NODE-9)`);
  // The release check (RI-18): before any other covered module is evaluated.
  const release = releaseSettingsFrom(frozen);
  let verified: VerifiedRelease | undefined;
  // RI-43: the tree every later load is held to, the bundle's, with the release check on or off.
  let tree: CheckedTree | undefined;
  if (release.integrity === "on") {
    // RI-36: no inspector on a verified node. A SIGUSR1 listener keeps Node from opening one on the signal (measured on
    // Node 24); Windows has no SIGUSR1.
    if (process.platform !== "win32") process.on("SIGUSR1", () => undefined);
    const inspector = flagsNamed(frozen["NODE_OPTIONS"], execArgv, isInspectorFlag);
    if (inspector.length > 0) throw new SettingsError(`the process was started with ${inspector.join(", ")}: an inspector lets any local process drive a verified node; start clearseal-node without it (release/RULES.md RI-36)`);
    // RI-36: an inspector already open (a SIGUSR1 before the listener was installed) refuses start.
    if (inspectorUrl() !== undefined) throw new SettingsError("an inspector is open on this process (a SIGUSR1 before the entry ran, say): an inspector lets any local process drive a verified node; start clearseal-node with --disable-sigusr1 (release/RULES.md RI-36)");
    // RI-34: no OpenSSL configuration or engine setting, which can load native code.
    const openssl = [...flagsNamed(frozen["NODE_OPTIONS"], execArgv, (name) => OPENSSL_FLAGS.has(name)), ...OPENSSL_ENVIRONMENT.filter((k) => (frozen[k] ?? "") !== "").map((k) => `${k} (from the environment)`)];
    if (openssl.length > 0) throw new SettingsError(`the process was started with ${openssl.join(", ")}: an OpenSSL configuration or engine setting can load native code into a verified node; start clearseal-node without it (release/RULES.md RI-34)`);
    // RI-38: two environment names that are one name on Windows make every check read one and Node another.
    if (collisions.length > 0) throw new SettingsError(`the environment holds names that are one name on Windows: ${collisions.join(", ")}; start a verified node with each name once (release/RULES.md RI-38)`);
    // RI-38, diagnostics of the launcher: the dynamic loader's variables, and Node's diagnostic outputs.
    const loader = LOADER_ENVIRONMENT.filter((k) => (frozen[k] ?? "") !== "").map((k) => `${k} (from the environment)`);
    if (loader.length > 0) throw new SettingsError(`the process was started with ${loader.join(", ")}: the dynamic loader loads a library before any JavaScript runs; start clearseal-node from a launcher with a fixed environment (release/RULES.md RI-38)`);
    const diagnostics = [...flagsNamed(frozen["NODE_OPTIONS"], execArgv, isDiagnosticOutputFlag), ...((frozen["NODE_V8_COVERAGE"] ?? "") === "" ? [] : ["NODE_V8_COVERAGE (from the environment)"])];
    if (diagnostics.length > 0) throw new SettingsError(`the process was started with ${diagnostics.join(", ")}: a diagnostic output writes files where the launcher points it; start a verified node without it (release/RULES.md RI-38)`);
    try {
      verified = checkRelease({ entryUrl: import.meta.url, edition: editionNameFrom(frozen), manifestPath: manifestPathFrom(frozen), keysPath: release.keys as string | URL, bundlePath: release.bundle as string | URL });
      tree = verified;
      // RI-23: the store's files are located before the snapshot reads its keys; one inside the root is refused, its row on
      // stderr (recordRefusal), and nothing is read or written there.
      const storeFile = storeFileInsideRoot(frozen, verified.contains);
      if (storeFile !== undefined) throw new ReleaseRefused("file-inside-root", `${storeFile} (${frozen[storeFile] ?? ""}) lies inside the distribution root: every file the operator names is kept outside the tree the release check judges (RI-23)`);
      // RI-32: from here every module this thread loads is held to the listing, so what runs is what was hashed.
      verified.holdLoads();
    } catch (err) {
      if (err instanceof ReleaseRefused) await recordRefusal(frozen, err.reason, err.contains);
      throw err;
    }
  } else {
    // RI-43, RI-44: with the release check off, an installed core is still its bundle's, and held to it from here; a
    // core that runs from its source tree is a development tree, with its row at start.
    try {
      tree = checkInstalled({ entryUrl: import.meta.url, edition: editionNameFrom(frozen), bundlePath: release.bundle });
      tree?.holdLoads();
    } catch (err) {
      if (err instanceof ReleaseRefused) await recordRefusal(frozen, err.reason, err.contains);
      throw err;
    }
  }
  // Only now the rest of the core. A load the hook refuses here is recorded as the check's own refusal is.
  let core: [typeof import("./settings.ts"), typeof import("./start.ts"), typeof import("./lockdown.ts"), typeof import("./edition-files.ts"), typeof import("./edition-check.ts")];
  try {
    core = [await import("./settings.ts"), await import("./start.ts"), await import("./lockdown.ts"), await import("./edition-files.ts"), await import("./edition-check.ts")];
  } catch (err) {
    if (err instanceof ReleaseRefused) await recordRefusal(frozen, err.reason, verified?.contains);
    throw err;
  }
  const [{ captureSettings }, { PreparedNode, startNode }, { lockDown }, { editionFilesFor, heldToChecked, importEdition }, { checkTree }] = core;
  // 1, 2: every setting and the manifest, before any edition code. A verified release hands over the manifest's
  // bytes it read, so the gate parses what was verified.
  const settings = captureSettings(frozen);
  const prepared = PreparedNode.prepare(settings, {}, verified, tree === undefined ? "workspace" : "install");
  // SYS-19 (R3, F24): from here a failure is the prepared node's to record: no call is served before the node has started.
  lastResort?.bind((cls) => {
    prepared.audit("node-last-resort", { class: cls, inFlight: 0 });
    return prepared.close();
  });
  try {
    // NODE-9 (CSR-WO-3004 R3): the edition's files, walked and hashed from the tree the node is about to import, before
    // the lockdown. The checked listing (the bundle's, and on a verified release the signed one) must hold each with the
    // same bytes (importEdition).
    let files: ReturnType<typeof editionFilesFor>;
    try {
      files = editionFilesFor(settings.editionName);
    } catch (err) {
      throw new SettingsError(`the edition ${settings.editionName} does not load: ${err instanceof Error ? (err.message.split("\n")[0] ?? "") : "error"}`);
    }
    // NODE-12 (CSR-WO-3004 R12-3, F95): the static rules over the edition as installed, ahead of the lockdown, as the core's
    // loader runs them; a finding refuses the start, and no setting skips them. Their module is imported with the rest of
    // the core, after the release check, so the parser is a module the check covers (RI-18). The files then imported are
    // the bytes the rules read: the same paths, the same digests.
    const checked = checkTree(files.root);
    const first = checked.findings[0];
    if (first !== undefined) {
      const more = checked.findings.length > 1 ? ` (and ${String(checked.findings.length - 1)} more)` : "";
      throw new SettingsError(`the edition ${settings.editionName} breaks the static rules: ${first.file}: ${first.rule}: ${first.detail}${more}; a node starts only an edition the rules pass (node/RULES.md NODE-12)`);
    }
    // belt-and-suspenders: the walk and the rules read the one installed tree moments apart; this holds the import to the
    // bytes the rules read, should the tree change between the two reads.
    try {
      heldToChecked(files, Object.fromEntries(checked.digests));
    } catch (err) {
      throw new SettingsError(`the edition ${settings.editionName} does not load: ${err instanceof Error ? (err.message.split("\n")[0] ?? "") : "error"}`);
    }
    // 3: the lockdown (NODE-2, NODE-3): no string becomes code, and the built-ins the core and Node share with an edition
    // are frozen, before any of the edition's code runs. Then the edition, by name, held to its list (NODE-9).
    await lockDown();
    let mod: Record<string, unknown>;
    try {
      const t = tree;
      mod = await importEdition(files, t === undefined ? undefined : { digestOf: (path) => t.digestOf(path), refused: (detail) => new ReleaseRefused("edition-unlisted", detail) });
    } catch (err) {
      // RI-32: a module of the edition loaded with other bytes than the listed ones refuses start by that name.
      if (err instanceof ReleaseRefused) {
        prepared.audit("release-refused", { reason: err.reason });
        throw err;
      }
      throw new SettingsError(`the edition ${settings.editionName} does not load: ${err instanceof Error ? (err.message.split("\n")[0] ?? "") : "error"}`);
    }
    // 4: its two values, and start.
    const t = await startNode(editionFrom(settings.editionName, mod), prepared);
    // SYS-19: the running node answers and records every call in flight from here.
    lastResort?.bind((cls) => t.lastResort(cls));
    return { url: t.url, close: () => t.close() };
  } catch (err) {
    await prepared.close();
    throw err;
  }
}

/**
 * Is this file the process's main module? Compared by real path on both sides (CSR-WO-1007c §1.1): npm
 * installs `clearseal-node` as a symbolic link (a shim on Windows), and Node loads the main module by
 * its real path, so `import.meta.url` is not the path the operator typed through a link (unless
 * --preserve-symlinks-main, which this holds under too). `import.meta.main` would also hold, but it is
 * marked early development in Node 24.
 */
function isMain(): boolean {
  const script = process.argv[1];
  if (script === undefined) return false;
  try {
    return realpathSync(script) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  // SYS-19 (R3, F24): installed before anything of the edition's can run, and bound as the node grows.
  const lastResort = holdLastResort();
  try {
    const node = await runNode(process.env, process.execArgv, lastResort);
    console.log(`clearseal-node listening on ${node.url}`);
  } catch (err) {
    console.error(`clearseal-node: ${err instanceof Error ? `${err.name}: ${err.message}` : "the node did not start"}`);
    process.exitCode = 1;
  }
}
