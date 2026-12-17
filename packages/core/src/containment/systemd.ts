// The core-owned systemd binding (CSR-WO-3003 §1; the gate's G1 of 2026-12-17; containment/RULES.md SYS-1 to
// SYS-12). Behind `cage.service(unit)`, for one systemd unit a tool's pinned domain names, three operations:
// show (a fixed set of properties), restart, and journal (a bounded number of lines since a bounded time).
//
// Process spawning is the core's here, and only here. An edition still never imports node:child_process (the
// supply-boundary test refuses it), and there is no shell anywhere:
// - one fixed program per operation, by absolute path, checked at start (a regular file owned by root that no
//   one else may write, in directories no one else may write) and again, by identity, before every spawn;
// - a fixed argument vector per operation, in which the unit name is the only caller-reachable value, placed
//   after `--` (systemctl) or as a `--unit=` value (journalctl), so no spelling of it can be read as an option.
//   The line count and the time are numbers the core formats from bounded integers, never caller text;
// - a fixed child environment (`LANG=C`, nothing inherited) and working directory (`/`);
// - a timeout and an output cap on every call. A non-zero exit, a signal, a timeout or the cap is a
//   ServiceRefusal naming its reason, and each call is an audit row (operation, unit, outcome, reason).
//
// The unit reaches the binding only through RecordingCage.service, which refuses a name that is not, byte for
// byte, an svc: entry of the tool's pinned domain before calling it. So nothing is spawned for an unpinned unit.
// The reach harness admits a spawn as declared only when this binding made it, by its mark (spawnMarkOf), for a
// unit in the tool's domain (harness.ts); every other child process stays undeclared.

import { spawn as spawnChild } from "node:child_process";
import { lstatSync } from "node:fs";
import { posix } from "node:path";

import type { CagePolicy } from "./cage.ts";
import { isUnitName } from "../pinning/canonical.ts";

// Captured at load, before any test shim patches the module: the binding's own spawn is the one call the reach
// harness judges by its mark, and its checks are not reaches.
const spawnOwn = spawnChild;
const lstatOwn = lstatSync;

/** The three operations. */
export type ServiceOperation = "show" | "restart" | "journal";

/** The programs, one per operation's family, at the paths systemd installs them on the Linux this reference
 *  measures (Ubuntu's systemd 259: both regular files owned by root, mode 0755, under /usr/bin). Never a PATH
 *  lookup, and never configurable by an edition or a setting. */
export const SYSTEMD_PROGRAMS: Readonly<{ systemctl: string; journalctl: string }> = Object.freeze({ systemctl: "/usr/bin/systemctl", journalctl: "/usr/bin/journalctl" });

/** systemd's own test that it is the running service manager (sd_booted(3)): this directory exists. */
export const SYSTEMD_RUNTIME_DIR = "/run/systemd/system";

/** The properties `show` reads, in this order; `Id` is compared with the pinned unit (SYS-8). */
export const SHOW_PROPERTIES = ["Id", "LoadState", "ActiveState", "SubState", "MainPID"] as const;

/** The bounds a caller's journal request must lie in (SYS-6): whole numbers, checked at run time. */
export const JOURNAL_MAX_LINES = 1000;
export const JOURNAL_MAX_SINCE_SECONDS = 7 * 24 * 3600;

/** Every call's limits (SYS-7). The restart waits for systemd's job, so it has the longest. */
export const SERVICE_TIMEOUT_MS: Readonly<Record<ServiceOperation, number>> = Object.freeze({ show: 10_000, restart: 60_000, journal: 15_000 });
export const SERVICE_OUTPUT_CAP: Readonly<Record<ServiceOperation, number>> = Object.freeze({ show: 16 * 1024, restart: 16 * 1024, journal: 1024 * 1024 });

/** The child's whole environment (SYS-5): untranslated messages, nothing inherited. Measured: both programs run
 *  with this alone (and with nothing at all). */
export const CHILD_ENV: Readonly<Record<string, string>> = Object.freeze({ LANG: "C" });

/** Why a call was refused, as the audit row records it. */
export type ServiceRefusalReason = "not-a-unit" | "read-only" | "argument" | "program-changed" | "spawn-failed" | "exit" | "signal" | "timeout" | "output-cap" | "unit-differs" | "malformed-output";

/** A call the binding refused, or one whose program failed. The message is the caller's; the reason is the
 *  audit row's. A restart refused for `timeout` has an unknown outcome: systemctl was stopped at the limit, and
 *  the job it queued may still run. */
export class ServiceRefusal extends Error {
  override name = "ServiceRefusal";
  readonly operation: ServiceOperation;
  readonly unit: string;
  readonly reason: ServiceRefusalReason;
  constructor(operation: ServiceOperation, unit: string, reason: ServiceRefusalReason, detail: string) {
    super(`service ${operation} of ${unit} refused (${reason}): ${detail}`);
    this.operation = operation;
    this.unit = unit;
    this.reason = reason;
  }
}

/** A start the binding refuses: no service manager, or a program that fails its checks (SYS-2, SYS-3). */
export class SystemdUnavailable extends Error {
  override name = "SystemdUnavailable";
}

/** What one call reports to its audit hook (SYS-9). */
export interface ServiceCall {
  readonly op: ServiceOperation;
  readonly unit: string;
  readonly outcome: "ok" | "refused";
  readonly reason?: ServiceRefusalReason;
}

/** The unit's state, as `show` reads it. `mainPid` is null when the unit has no main process. */
export interface UnitStatus {
  readonly id: string;
  readonly loadState: string;
  readonly activeState: string;
  readonly subState: string;
  readonly mainPid: number | null;
}

/** What `cage.service(unit)` resolves to for a pinned unit. */
export interface UnitHandle {
  readonly unit: string;
  show(): Promise<UnitStatus>;
  /** Refused for a read_only tool (SYS-10). */
  restart(): Promise<void>;
  /** At most `lines` lines (1 to JOURNAL_MAX_LINES) logged in the last `sinceSeconds` seconds (1 to
   *  JOURNAL_MAX_SINCE_SECONDS). Only what the node's user may read: where it may read no system journal file,
   *  journalctl exits 1 ("No journal files were opened due to insufficient permissions", measured on systemd 259)
   *  and the call is refused for `exit`; where it may read some files and not others, it answers what it can, a
   *  stated limit. */
  journal(request: { lines: number; sinceSeconds: number }): Promise<readonly string[]>;
}

/** A program as checked at start: its path and identity (device, inode, change time), compared before every
 *  spawn (SYS-4). */
interface CheckedProgram {
  readonly path: string;
  readonly identity: string;
}

/** The identity compared before each spawn: a replaced, re-linked, chmod-ed or rewritten file differs. */
function identityOf(path: string): string {
  const st = lstatOwn(path, { bigint: true });
  return `${String(st.dev)}:${String(st.ino)}:${String(st.ctimeNs)}:${String(st.mode)}:${String(st.uid)}`;
}

/**
 * SYS-3: a program is an absolute, normalized path to a regular file (not a link) owned by `owner` (root, in a
 * node), executable, and writable by no one else (no group or other write bit); and every directory above it is
 * a directory (not a link) owned by root or `owner` that no one else may write. A program in a directory another
 * user may write could be swapped for theirs between the check and a spawn. Throws SystemdUnavailable naming the
 * failure.
 */
export function checkProgram(path: string, owner: number): CheckedProgram {
  if (!posix.isAbsolute(path) || posix.normalize(path) !== path) throw new SystemdUnavailable(`${path} is not an absolute, normalized path: the binding never looks a program up`);
  let st;
  try {
    st = lstatOwn(path);
  } catch {
    throw new SystemdUnavailable(`${path} is missing`);
  }
  if (st.isSymbolicLink()) throw new SystemdUnavailable(`${path} is a symbolic link: the binding runs the file it checked, never a link`);
  if (!st.isFile()) throw new SystemdUnavailable(`${path} is not a regular file`);
  if (st.uid !== owner) throw new SystemdUnavailable(`${path} is owned by uid ${String(st.uid)}, not ${String(owner)}`);
  if ((st.mode & 0o022) !== 0) throw new SystemdUnavailable(`${path} is writable by its group or by others`);
  if ((st.mode & 0o100) === 0) throw new SystemdUnavailable(`${path} is not executable by its owner`);
  for (let dir = posix.dirname(path); ; dir = posix.dirname(dir)) {
    const d = lstatOwn(dir);
    if (!d.isDirectory()) throw new SystemdUnavailable(`${dir}, above ${path}, is not a directory (a link on the way is refused)`);
    if (d.uid !== 0 && d.uid !== owner) throw new SystemdUnavailable(`${dir}, above ${path}, is owned by uid ${String(d.uid)}`);
    if ((d.mode & 0o022) !== 0) throw new SystemdUnavailable(`${dir}, above ${path}, is writable by its group or by others`);
    if (dir === "/") break;
  }
  return Object.freeze({ path, identity: identityOf(path) });
}

/** The binding's mark on its own spawns (SYS-11): a token per spawn, recorded here with the exact file, argument
 *  vector, unit and operation. The reach harness reads it from the spawn's options; nothing outside the core
 *  can make one, since the symbol and the map are this module's. */
const MARK = Symbol("clearseal-systemd-spawn");
interface SpawnMark {
  readonly file: string;
  readonly args: readonly string[];
  readonly unit: string;
  readonly op: ServiceOperation;
}
const marks = new WeakMap<object, SpawnMark>();

/** The mark on a spawn's options, if this binding made it and the options still name its own file and vector. */
export function spawnMarkOf(options: unknown): SpawnMark | undefined {
  if (typeof options !== "object" || options === null) return undefined;
  const token = (options as Record<symbol, unknown>)[MARK];
  if (typeof token !== "object" || token === null) return undefined;
  const mark = marks.get(token);
  if (mark === undefined) return undefined;
  const o = options as { file?: unknown; args?: unknown; envPairs?: unknown; cwd?: unknown };
  // Node's normalized options (ChildProcess.prototype.spawn's, measured on Node 24) carry argv as `args` with
  // argv[0] first, and the environment as `envPairs`: each must be the mark's own, and the environment CHILD_ENV.
  const args = Array.isArray(o.args) ? (o.args as unknown[]).slice(1) : undefined;
  if (o.file !== mark.file || args === undefined || args.length !== mark.args.length || args.some((a, i) => a !== mark.args[i])) return undefined;
  const env = Object.entries(CHILD_ENV).map(([k, v]) => `${k}=${v}`);
  if (!Array.isArray(o.envPairs) || o.envPairs.length !== env.length || (o.envPairs as unknown[]).some((p, i) => p !== env[i]) || o.cwd !== "/") return undefined;
  return mark;
}

/** A bounded whole number, or a refusal (SYS-6). */
function bounded(op: ServiceOperation, unit: string, name: string, value: unknown, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > max) throw new ServiceRefusal(op, unit, "argument", `${name} must be a whole number from 1 to ${String(max)}`);
  return value;
}

/**
 * The argument vector for an operation (SYS-5). The unit is the only caller-reachable value: after `--` for
 * systemctl, as the value of `--unit=` for journalctl. `lines` and `since` are integers the binding has already
 * bounded, formatted here by String().
 */
export function vectorFor(op: ServiceOperation, unit: string, journal?: { lines: number; since: number }): readonly string[] {
  switch (op) {
    case "show":
      return ["show", "--system", `--property=${SHOW_PROPERTIES.join(",")}`, "--", unit];
    case "restart":
      return ["restart", "--system", "--no-ask-password", "--", unit];
    case "journal":
      // No --system: journald files a unit's lines by the uid that wrote them (SplitMode=uid, the default), so a unit
      // run as a regular user logs to that user's file, which --system never opens (measured on CI, CSR-WO-3003 F11).
      // --unit= matches only fields journald sets (_SYSTEMD_UNIT, or UNIT from PID 1), so no file adds a forgery.
      return [`--unit=${unit}`, `--lines=${String(journal?.lines ?? 1)}`, `--since=@${String(journal?.since ?? 0)}`, "--output=short-iso", "--no-pager", "--quiet"];
  }
}

export interface SystemdBindingOptions {
  /** Tests only: other programs, owned by `owner`. A node uses SYSTEMD_PROGRAMS, owned by root. */
  readonly programs?: Readonly<{ systemctl: string; journalctl: string }>;
  /** Tests only: the uid the programs must belong to. A node's is 0. */
  readonly owner?: number;
  /** Tests only: the clock the journal's `since` is computed from. */
  readonly now?: () => number;
  /** Tests only: shorter limits. */
  readonly timeoutMs?: Partial<Record<ServiceOperation, number>>;
}

/** The binding, opened once at start when any served entry names an svc: unit. */
export class SystemdBinding {
  readonly #systemctl: CheckedProgram;
  readonly #journalctl: CheckedProgram;
  readonly #now: () => number;
  readonly #timeouts: Readonly<Record<ServiceOperation, number>>;

  private constructor(systemctl: CheckedProgram, journalctl: CheckedProgram, now: () => number, timeouts: Readonly<Record<ServiceOperation, number>>) {
    this.#systemctl = systemctl;
    this.#journalctl = journalctl;
    this.#now = now;
    this.#timeouts = timeouts;
    Object.freeze(this);
  }

  /**
   * SYS-2, SYS-3: opens the binding, or throws SystemdUnavailable. Linux only; systemd must be the running
   * service manager (SYSTEMD_RUNTIME_DIR a directory, not a link); each program passes checkProgram.
   */
  static open(options: SystemdBindingOptions = {}): SystemdBinding {
    if (process.platform !== "linux") throw new SystemdUnavailable(`no service manager the binding knows on ${process.platform}: the systemd binding is Linux's`);
    let runtime;
    try {
      runtime = lstatOwn(SYSTEMD_RUNTIME_DIR);
    } catch {
      runtime = undefined;
    }
    if (runtime?.isDirectory() !== true) throw new SystemdUnavailable(`systemd is not the running service manager (${SYSTEMD_RUNTIME_DIR} is not a directory)`);
    const programs = options.programs ?? SYSTEMD_PROGRAMS;
    const owner = options.owner ?? 0;
    return new SystemdBinding(checkProgram(programs.systemctl, owner), checkProgram(programs.journalctl, owner), options.now ?? Date.now, Object.freeze({ ...SERVICE_TIMEOUT_MS, ...options.timeoutMs }));
  }

  /**
   * The handle for one unit, for a tool of this policy. The cage calls this only for a unit its pinned domain
   * names exactly (RecordingCage.service); `onCall` hears each call's outcome, for the audit row (SYS-9).
   */
  unit(unit: string, policy: CagePolicy, onCall?: (call: ServiceCall) => void): UnitHandle {
    // SYS-1: the grammar again, here, so a name that is no unit is never handed to a program, whoever calls.
    if (!isUnitName(unit)) throw new ServiceRefusal("show", unit.slice(0, 300), "not-a-unit", "not a unit name by the canonical form's grammar (A14)");
    const call = async <T>(op: ServiceOperation, work: () => Promise<T>): Promise<T> => {
      try {
        const value = await work();
        onCall?.({ op, unit, outcome: "ok" });
        return value;
      } catch (err) {
        onCall?.({ op, unit, outcome: "refused", reason: err instanceof ServiceRefusal ? err.reason : "spawn-failed" });
        throw err;
      }
    };
    return Object.freeze({
      unit,
      show: () => call("show", () => this.#show(unit)),
      restart: () =>
        call("restart", async () => {
          // SYS-10: a read_only tool's cage reads; restarting is a change.
          if (policy.capabilityClass === "read_only") throw new ServiceRefusal("restart", unit, "read-only", "a read_only tool may show a unit and read its journal, never restart it");
          // SYS-8 first: the unit restarted is the unit pinned, not one its name is an alias of.
          await this.#show(unit, "restart");
          await this.#run("restart", unit, this.#systemctl, "restart", vectorFor("restart", unit));
        }),
      journal: (request: { lines: number; sinceSeconds: number }) =>
        call("journal", async () => {
          const lines = bounded("journal", unit, "lines", (request as { lines?: unknown } | null)?.lines, JOURNAL_MAX_LINES);
          const seconds = bounded("journal", unit, "sinceSeconds", (request as { sinceSeconds?: unknown } | null)?.sinceSeconds, JOURNAL_MAX_SINCE_SECONDS);
          const since = Math.floor(this.#now() / 1000) - seconds;
          const out = await this.#run("journal", unit, this.#journalctl, "journal", vectorFor("journal", unit, { lines, since }));
          return Object.freeze(out.split("\n").filter((l) => l !== ""));
        }),
    });
  }

  /** SYS-8: the properties, every one present once, and the Id the pinned unit. */
  async #show(unit: string, op: ServiceOperation = "show"): Promise<UnitStatus> {
    const out = await this.#run(op, unit, this.#systemctl, "show", vectorFor("show", unit));
    const values = new Map<string, string>();
    for (const line of out.split("\n")) {
      if (line === "") continue;
      const eq = line.indexOf("=");
      const key = line.slice(0, eq);
      if (eq < 1 || values.has(key) || !(SHOW_PROPERTIES as readonly string[]).includes(key)) throw new ServiceRefusal(op, unit, "malformed-output", "systemctl show answered something other than the properties asked for");
      values.set(key, line.slice(eq + 1));
    }
    if (values.size !== SHOW_PROPERTIES.length) throw new ServiceRefusal(op, unit, "malformed-output", "systemctl show left out a property");
    const id = values.get("Id") as string;
    if (id !== unit) throw new ServiceRefusal(op, unit, "unit-differs", `systemd names this unit ${JSON.stringify(id.slice(0, 300))}: the pinned name is an alias, or was rewritten`);
    const pid = values.get("MainPID") as string;
    if (!/^(0|[1-9][0-9]{0,9})$/.test(pid)) throw new ServiceRefusal(op, unit, "malformed-output", "MainPID is not a process id");
    return Object.freeze({ id, loadState: values.get("LoadState") as string, activeState: values.get("ActiveState") as string, subState: values.get("SubState") as string, mainPid: pid === "0" ? null : Number(pid) });
  }

  /** One spawn (SYS-4 to SYS-7): the program re-checked by identity, the fixed vector, environment and working
   *  directory, no shell, a timeout and an output cap. Resolves with stdout on exit 0; refuses otherwise. */
  #run(op: ServiceOperation, unit: string, program: CheckedProgram, vector: ServiceOperation, args: readonly string[]): Promise<string> {
    let current: string | undefined;
    try {
      current = identityOf(program.path);
    } catch {
      current = undefined;
    }
    if (current !== program.identity) return Promise.reject(new ServiceRefusal(op, unit, "program-changed", `${program.path} is not the file checked at start: restart the node to check it again`));
    const cap = SERVICE_OUTPUT_CAP[op];
    const token = Object.freeze({});
    marks.set(token, Object.freeze({ file: program.path, args: Object.freeze([...args]), unit, op: vector }));
    return new Promise((resolve, reject) => {
      let child;
      try {
        // detached: the child leads its own process group, so a limit stops it and anything it started (a
        // grandchild holding the pipes would otherwise keep the call open past its limit).
        child = spawnOwn(program.path, [...args], { cwd: "/", env: { ...CHILD_ENV }, shell: false, detached: true, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, [MARK]: token } as Parameters<typeof spawnChild>[2]);
      } catch (err) {
        reject(new ServiceRefusal(op, unit, "spawn-failed", err instanceof Error ? err.message : "spawn failed"));
        return;
      }
      const out: Buffer[] = [];
      const errText: Buffer[] = [];
      let size = 0;
      let refusal: ServiceRefusal | undefined;
      const stop = (r: ServiceRefusal): void => {
        refusal ??= r;
        try {
          if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      };
      const timer = setTimeout(() => {
        stop(new ServiceRefusal(op, unit, "timeout", `${posix.basename(program.path)} did not finish within ${String(this.#timeouts[op])} ms and was stopped${op === "restart" ? ": the restart's outcome is unknown, since the job systemd queued may still run" : ""}`));
      }, this.#timeouts[op]);
      const take = (into: Buffer[]) => (chunk: Buffer): void => {
        size += chunk.length;
        if (size > cap) stop(new ServiceRefusal(op, unit, "output-cap", `${posix.basename(program.path)} wrote more than ${String(cap)} bytes`));
        else into.push(chunk);
      };
      // stdio is ["ignore", "pipe", "pipe"], so both streams exist.
      child.stdout?.on("data", take(out));
      child.stderr?.on("data", take(errText));
      child.once("error", (err) => {
        refusal ??= new ServiceRefusal(op, unit, "spawn-failed", err.message);
        // A program that never started may emit no close: settle here.
        if (child.pid === undefined) {
          clearTimeout(timer);
          reject(refusal);
        }
      });
      child.once("close", (code, signal) => {
        clearTimeout(timer);
        if (refusal !== undefined) reject(refusal);
        else if (signal !== null) reject(new ServiceRefusal(op, unit, "signal", `${posix.basename(program.path)} ended on ${signal}`));
        else if (code !== 0) reject(new ServiceRefusal(op, unit, "exit", `${posix.basename(program.path)} exited ${String(code)}: ${Buffer.concat(errText).toString("utf8").split("\n")[0]?.slice(0, 300) ?? ""}`));
        else resolve(Buffer.concat(out).toString("utf8"));
      });
    });
  }
}

/** The service effect a cage uses for a tool: the binding's handle for a unit, which the cage has already found
 *  in the tool's pinned domain. */
export function systemdService(binding: SystemdBinding, policy: CagePolicy): (name: string, onCall?: (call: ServiceCall) => void) => Promise<UnitHandle> {
  // A name the grammar refuses throws in unit(); here that is the promise's rejection.
  return (name, onCall) => Promise.resolve().then(() => binding.unit(name, policy, onCall));
}
