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
// byte, an svc: entry of the tool's pinned domain before calling it, and systemdService checks the same again. So
// nothing is spawned for an unpinned unit. The reach harness admits a spawn as declared only when this binding made
// it, by its mark (spawnMarkOf), for a unit in the tool's domain (harness.ts); every other child process stays
// undeclared.
//
// SYS-13 (R1): edition code runs in this process and may replace built-ins. From a unit name to the spawn, the binding
// calls only what own.ts and this module captured when the core loaded: the vector, the child's environment and every
// spawn option are array literals and null-prototype objects it builds, handed to ChildProcess.prototype.spawn as the
// one options object the mark names. What still runs as Node defines it at call time is listed in SYS-13's limits.

import { ChildProcess } from "node:child_process";
import diagnostics from "node:diagnostics_channel";
import { EventEmitter } from "node:events";
import { lstatSync } from "node:fs";
import { posix } from "node:path";
import { Readable } from "node:stream";
import process from "node:process";

import { type CagePolicy, CageRevoked, CageWithheld } from "./cage.ts";
import { isUnitName } from "../pinning/canonical.ts";
import { admitted, appendOwn, applyOwn, clearTimeoutOwn, dateNowOwn, errorOf, fixAllOwn, fixOwn, floorOwn, freezeOwn, handedClass, handedError, holdsOwn, isSafeIntegerOwn, methodOf, mintedFunction, mintedList, mintedRecord, nullObject, NumberOwn, OwnWeakMap, PromiseOwn, sealOwn, setTimeoutOwn, sliceOwn, StringOwn, thenOwn, timerHolds, writeOnceOwn } from "./own.ts";

// Captured at load (SYS-13). The spawn itself is ChildProcess.prototype.spawn, looked up on the child at call time:
// the reach harness replaces it to judge every spawn, and an edition cannot reach ChildProcess (it may not reference
// node:child_process or process).
const ChildProcessOwn = ChildProcess;
const lstatOwn = lstatSync;
const isAbsoluteOwn = methodOf<(path: string) => boolean>(posix, "isAbsolute");
const normalizeOwn = methodOf<(path: string) => string>(posix, "normalize");
const dirnameOwn = methodOf<(path: string) => string>(posix, "dirname");
const basenameOwn = methodOf<(path: string) => string>(posix, "basename");
const readableOn = methodOf<(this: Readable, event: string, listener: (...args: never[]) => void) => Readable>(Readable.prototype, "on");
const emitterOnce = methodOf<(this: EventEmitter, event: string, listener: (...args: never[]) => void) => EventEmitter>(EventEmitter.prototype, "once");
const emitterPrependOnce = methodOf<(this: EventEmitter, event: string, listener: (...args: never[]) => void) => EventEmitter>(EventEmitter.prototype, "prependOnceListener");
const childKill = methodOf<(this: ChildProcess, signal?: NodeJS.Signals) => boolean>(ChildProcess.prototype, "kill");
const processKill = methodOf<(this: NodeJS.Process, pid: number, signal?: NodeJS.Signals) => true>(process, "kill");
// R3: the child's handle, as Node makes it, read once at load from a probe child that never spawns: its prototype
// (Node's Process wrap) and that prototype's spawn, which Node calls with the options after the channel's publish.
const PROCESS_PROTO: unknown = Object.getPrototypeOf((new ChildProcess() as unknown as { _handle: object })._handle);
const PROCESS_SPAWN: unknown = (PROCESS_PROTO as { spawn: unknown }).spawn;
const processRef = process;
const platform = process.platform;
const TextDecoderOwn = TextDecoder;
const decode = methodOf<(this: InstanceType<typeof TextDecoderOwn>, input?: Uint8Array, options?: { stream?: boolean }) => string>(TextDecoder.prototype, "decode");
const byteLengthOf = methodOf<(this: Uint8Array) => number>(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype) as object, "byteLength") as PropertyDescriptor, "get");
const STREAM = freezeOwn(Object.assign(nullObject<{ stream: boolean }>(), { stream: true }));
const S_IFMT = 0o170000;
const S_IFREG = 0o100000;
const S_IFDIR = 0o040000;
const S_IFLNK = 0o120000;

/** The three operations. */
export type ServiceOperation = "show" | "restart" | "journal";

/** SYS-14 (CSR-WO-3004 item 5): the cage's: runs one service operation as the cage's own, counted in flight until it
 *  settles. */
export type ServiceTrack = <T>(op: ServiceOperation, start: () => Promise<T>) => Promise<T>;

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

/** Every call's limits (SYS-7). */
// SYS-24 (CSR-WO-3000 R1-5): a restart (the show before it, 10 s, and systemctl restart, 8 s) and the show a tool reads
// after it (10 s) end inside the call's handler limit (30 s), so a slow restart is the binding's own timeout, recorded
// as issued, never the call's end.
export const SERVICE_TIMEOUT_MS: Readonly<Record<ServiceOperation, number>> = Object.freeze({ show: 10_000, restart: 8_000, journal: 15_000 });
export const SERVICE_OUTPUT_CAP: Readonly<Record<ServiceOperation, number>> = Object.freeze({ show: 16 * 1024, restart: 16 * 1024, journal: 1024 * 1024 });

/** The child's whole environment (SYS-5): untranslated messages, nothing inherited. Measured: both programs run
 *  with this alone (and with nothing at all). The spawn hands Node this one pair as `envPairs`, in a literal it
 *  builds, never an object Node would walk with for…in, which reads inherited properties (R1). */
export const CHILD_ENV_PAIR = "LANG=C";

/** Why a call was refused, as the audit row records it. */
export type ServiceRefusalReason = "not-a-unit" | "not-pinned" | "revoked" | "read-only" | "argument" | "program-changed" | "vector-differs" | "spawn-failed" | "exit" | "signal" | "timeout" | "timer-not-held" | "output-cap" | "unit-differs" | "malformed-output" | "spawn-observed" | "withheld" | "declined" | "unreached" | "unconfirmed";

/** A call the binding refused, or one whose program failed. The message is the caller's; the reason is the
 *  audit row's. A restart refused for `timeout` once systemctl ran has an unknown outcome: systemctl was stopped at
 *  the limit, and the job it queued may still run. One refused because its limit's timer did not hold (R4) ran
 *  nothing. */
export class ServiceRefusal extends Error {
  override name = "ServiceRefusal";
  readonly operation: ServiceOperation;
  readonly unit: string;
  readonly reason: ServiceRefusalReason;
  /** SYS-24 (CSR-WO-3000 R1-5, R2-4): true only where systemctl restart itself ran: ended by its limit, its output cap
   *  or a signal, so systemd may hold a job it queued, or exited non-zero (reasons `exit`, the restart ran and failed;
   *  `declined`; `unreached`, systemd never asked; `unconfirmed`, CSR-WO-3006 L4); never for the show before it, nor
   *  anything refused before the spawn. It does not say systemd took the job: systemctl may have been stopped before
   *  it asked, or never have reached it. */
  readonly issued: boolean;
  /** CSR-WO-3006 L4: for a program that exited non-zero (reasons `exit`, `declined`, `unreached` and `unconfirmed`),
   *  its exit code and the first line it wrote to standard error, at most 300 characters; undefined otherwise. */
  readonly exitCode: number | undefined;
  readonly said: string | undefined;
  constructor(operation: ServiceOperation, unit: string, reason: ServiceRefusalReason, detail: string, issued = false, exited?: { code: number; said: string }) {
    super(`service ${operation} of ${unit} refused (${reason}): ${detail}`);
    this.operation = operation;
    this.unit = unit;
    this.reason = reason;
    this.issued = issued;
    this.exitCode = exited?.code;
    this.said = exited?.said;
    // SYS-21 (R13-2): frozen as it is made; the class and its prototype are frozen below, as the cage's are.
    freezeOwn(this);
  }
}
handedClass(ServiceRefusal);

/** A start the binding refuses: no service manager, or a program that fails its checks (SYS-2, SYS-3). */
export class SystemdUnavailable extends Error {
  override name = "SystemdUnavailable";
}

/** What one call reports to its audit hook (SYS-9). A restart reports `started` before its spawn, so a restart of
 *  the node's own unit, or a crash mid-call, still leaves its row (R1); every call reports `ended` with its outcome. */
export type ServiceCall =
  | { readonly op: ServiceOperation; readonly unit: string; readonly phase: "started" }
  | { readonly op: ServiceOperation; readonly unit: string; readonly phase: "ended"; readonly outcome: "ok" | "refused" | "issued" | "failed" | "declined" | "unreached"; readonly reason?: ServiceRefusalReason; readonly exit?: number };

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
  return StringOwn(st.dev) + ":" + StringOwn(st.ino) + ":" + StringOwn(st.ctimeNs) + ":" + StringOwn(st.mode) + ":" + StringOwn(st.uid);
}

/**
 * SYS-3: a program is an absolute, normalized path to a regular file (not a link) owned by `owner` (root, in a
 * node), executable, and writable by no one else (no group or other write bit); and every directory above it is
 * a directory (not a link) owned by root or `owner` that no one else may write. A program in a directory another
 * user may write could be swapped for theirs between the check and a spawn. Throws SystemdUnavailable naming the
 * failure.
 */
export function checkProgram(path: string, owner: number): CheckedProgram {
  if (!isAbsoluteOwn(path) || normalizeOwn(path) !== path) throw new SystemdUnavailable(`${path} is not an absolute, normalized path: the binding never looks a program up`);
  let st;
  try {
    st = lstatOwn(path);
  } catch {
    throw new SystemdUnavailable(`${path} is missing`);
  }
  // By the mode's type bits, not Stats' methods, which an edition could replace (SYS-13).
  if ((st.mode & S_IFMT) === S_IFLNK) throw new SystemdUnavailable(`${path} is a symbolic link: the binding runs the file it checked, never a link`);
  if ((st.mode & S_IFMT) !== S_IFREG) throw new SystemdUnavailable(`${path} is not a regular file`);
  if (st.uid !== owner) throw new SystemdUnavailable(`${path} is owned by uid ${String(st.uid)}, not ${String(owner)}`);
  if ((st.mode & 0o022) !== 0) throw new SystemdUnavailable(`${path} is writable by its group or by others`);
  if ((st.mode & 0o100) === 0) throw new SystemdUnavailable(`${path} is not executable by its owner`);
  for (let dir = dirnameOwn(path); ; dir = dirnameOwn(dir)) {
    const d = lstatOwn(dir);
    if ((d.mode & S_IFMT) !== S_IFDIR) throw new SystemdUnavailable(`${dir}, above ${path}, is not a directory (a link on the way is refused)`);
    if (d.uid !== 0 && d.uid !== owner) throw new SystemdUnavailable(`${dir}, above ${path}, is owned by uid ${String(d.uid)}`);
    if ((d.mode & 0o022) !== 0) throw new SystemdUnavailable(`${dir}, above ${path}, is writable by its group or by others`);
    if (dir === "/") break;
  }
  return freezeOwn({ path, identity: identityOf(path) });
}

/** The binding's mark on its own spawns (SYS-11, R1): the spawn's options object itself, the one the binding built
 *  and hands to ChildProcess.prototype.spawn, recorded with its unit and operation while that spawn is being made and
 *  removed once it returns. The reach harness looks the object up by identity, through captured WeakMap methods:
 *  a copy, an object of the same shape, or the same object after its spawn, names no mark. */
interface SpawnMark {
  readonly unit: string;
  readonly op: ServiceOperation;
}
const marks = new OwnWeakMap<object, SpawnMark>();

/** The mark on a spawn's options: defined only for the binding's own options object, during its own spawn. */
export function spawnMarkOf(options: unknown): SpawnMark | undefined {
  if (typeof options !== "object" || options === null) return undefined;
  return marks.get(options);
}

/** A bounded whole number, or a refusal (SYS-6). */
function bounded(op: ServiceOperation, unit: string, name: string, value: unknown, max: number): number {
  if (typeof value !== "number" || !isSafeIntegerOwn(value) || value < 1 || value > max) throw new ServiceRefusal(op, unit, "argument", `${name} must be a whole number from 1 to ${String(max)}`);
  return value;
}

/** `--property=` and the properties, joined once, at load. */
const SHOW_ARG = `--property=${SHOW_PROPERTIES.join(",")}`;

/**
 * The argument vector for an operation (SYS-5), as argvFor states it without the program. The unit is the only
 * caller-reachable value: after `--` for systemctl, as the value of `--unit=` for journalctl. `lines` and `since` are
 * integers the binding has already bounded, formatted by String().
 */
export function vectorFor(op: ServiceOperation, unit: string, journal?: { lines: number; since: number }): readonly string[] {
  const argv = argvFor(op, "", unit, journal);
  const vector: string[] = [];
  for (let i = 1; i < argv.length; i++) appendOwn(vector, argv[i] as string);
  return freezeOwn(vector);
}

// R2: Node's child_process channels. `child_process` publishes each ChildProcess from its constructor, and the
// `child_process.spawn` tracing channel publishes the child and its options at the spawn's start, and the child at its
// end or error. A subscriber holds the child: it can replace `_handle.spawn` (so something else runs) or `stdout` (so
// the binding reads a forged answer), which no fixing of the options stops (measured). Channels are shared by name,
// so these are the objects Node publishes on; they are read once, at load.
const SPAWN_CHANNELS: readonly object[] = freezeOwn([
  diagnostics.channel("child_process"),
  diagnostics.channel("tracing:child_process.spawn:start"),
  diagnostics.channel("tracing:child_process.spawn:end"),
  diagnostics.channel("tracing:child_process.spawn:asyncStart"),
  diagnostics.channel("tracing:child_process.spawn:asyncEnd"),
  diagnostics.channel("tracing:child_process.spawn:error"),
]);
const getPrototypeOfOwn = Object.getPrototypeOf;
const getOwnPropertyDescriptorOwn = Object.getOwnPropertyDescriptor;
const hasOwnOwn = Object.hasOwn;
// A channel with no subscriber has Channel.prototype; Node swaps the prototype when one subscribes.
const INACTIVE_CHANNEL: unknown = getPrototypeOfOwn(diagnostics.channel(Symbol("clearseal-inactive")));

/** R3: whether the child's `_handle` is an own data field holding Node's Process wrap, as read at load, with no own
 *  spawn, whose prototype's spawn is the one read at load. Then that spawn is fixed on the handle, so nothing replaces
 *  it before Node calls it. */
function handleIsNodes(child: ChildProcess): boolean {
  const field = getOwnPropertyDescriptorOwn(child, "_handle");
  if (field === undefined || !hasOwnOwn(field, "value")) return false;
  const handle: unknown = field.value;
  if (typeof handle !== "object" || handle === null || getPrototypeOfOwn(handle) !== PROCESS_PROTO || hasOwnOwn(handle, "spawn")) return false;
  if ((PROCESS_PROTO as { spawn: unknown }).spawn !== PROCESS_SPAWN) return false;
  fixOwn(handle, "spawn", PROCESS_SPAWN);
  return true;
}

/** Whether any of Node's child_process channels has a subscriber, or has been given an own `hasSubscribers` or
 *  `publish` (so it could answer one way here and another to Node). Read by shape, never by asking the channel. */
function spawnObserved(): boolean {
  for (let i = 0; i < SPAWN_CHANNELS.length; i++) {
    const channel = SPAWN_CHANNELS[i] as object;
    if (getPrototypeOfOwn(channel) !== INACTIVE_CHANNEL || hasOwnOwn(channel, "hasSubscribers") || hasOwnOwn(channel, "publish")) return true;
  }
  return false;
}

/** Node's one write of the spawn's stdio, its normalised entries (R2): each entry's fields are fixed, so no subscriber
 *  to the spawn channel turns an entry into an fd of the node's own, the one field Node adds after the spawn
 *  (`socket`) takes one write, no other can be added (no `ipc`), and the list is frozen. */
function settleStdio(entries: unknown): unknown {
  const list = entries as object[];
  for (let i = 0; i < list.length; i++) {
    const entry = list[i] as object;
    fixAllOwn(entry);
    writeOnceOwn(entry, "socket", undefined, (socket) => socket);
    sealOwn(entry);
  }
  return freezeOwn(list);
}

/** belt-and-suspenders: SYS-13's last check, immediately before the spawn: the vector handed to Node is, element by
 *  element and by `===`, the operation's fixed one for this unit (vectorFor states it; this states it again, so a
 *  vector altered between the two is refused, never spawned). */
function vectorIsFixed(op: ServiceOperation, unit: string, argv: readonly string[], file: string, journal: { lines: number; since: number } | undefined): boolean {
  if (argv[0] !== file) return false;
  if (op === "show") return argv.length === 6 && argv[1] === "show" && argv[2] === "--system" && argv[3] === SHOW_ARG && argv[4] === "--" && argv[5] === unit;
  if (op === "restart") return argv.length === 6 && argv[1] === "restart" && argv[2] === "--system" && argv[3] === "--no-ask-password" && argv[4] === "--" && argv[5] === unit;
  return journal !== undefined && argv.length === 7 && argv[1] === "--unit=" + unit && argv[2] === "--lines=" + StringOwn(journal.lines) && argv[3] === "--since=@" + StringOwn(journal.since) && argv[4] === "--output=short-iso" && argv[5] === "--no-pager" && argv[6] === "--quiet";
}

/** The argument vector handed to Node, the program first (Node's argv[0]): one literal per operation (SYS-13). */
function argvFor(op: ServiceOperation, file: string, unit: string, journal: { lines: number; since: number } | undefined): readonly string[] {
  if (op === "show") return [file, "show", "--system", SHOW_ARG, "--", unit];
  if (op === "restart") return [file, "restart", "--system", "--no-ask-password", "--", unit];
  // No --system: journald files a unit's lines by the uid that wrote them (SplitMode=uid, the default), so a unit
  // run as a regular user logs to that user's file, which --system never opens (measured on CI, CSR-WO-3003 F11).
  // --unit= matches only fields journald sets (_SYSTEMD_UNIT, or UNIT from PID 1), so no file adds a forgery.
  return [file, "--unit=" + unit, "--lines=" + StringOwn(journal?.lines ?? 1), "--since=@" + StringOwn(journal?.since ?? 0), "--output=short-iso", "--no-pager", "--quiet"];
}

/** CSR-WO-3006 L4 (R1): systemd's own refusals to queue a job, as systemctl restart prints them after
 *  `Failed to restart <unit>: `, read from systemd's source (v255 and the main branch) and, for the first two,
 *  measured on systemd 259. A refusal names the unit by its id. The same prefix also carries a reply lost after the
 *  request (the connection reset, the call timed out), when systemd may have queued the job, so only these count. */
const REFUSED_BY_SYSTEMD = (unit: string): readonly string[] => [
  `Unit ${unit} not found.`,
  `Unit ${unit} is masked.`,
  "Access denied",
  "Interactive authentication required.",
  "Access denied as the requested operation requires interactive authentication. However, interactive authentication has not been enabled by the calling program.",
];

/** CSR-WO-3006 L4 (R1): what systemctl restart's first line of standard error, after a non-zero exit, says about the
 *  job. `declined`: systemd refused to queue it (REFUSED_BY_SYSTEMD, exactly). `unreached`: systemctl could not
 *  connect to systemd's bus (the binding names `--system` and the local transport; v255 and 259 spell it two ways),
 *  so systemd was never asked. `exit`: systemd's report that the job failed (`Job for <unit> failed…`, `A dependency
 *  job for <unit> failed.…`, the non-service form), so the restart ran and failed. Any other words are `unconfirmed`:
 *  systemd may hold the job, or one that replaced it (its other job results: canceled, timed out, collected, and the
 *  rest, which leave the unit's state as it was or to another job). The matching assumes systemctl's own untranslated text (`LANG=C`), a stated limit (SYS-24). */
function restartEnd(unit: string, said: string): ServiceRefusalReason {
  const starts = (prefix: string): boolean => sliceOwn(said, 0, prefix.length) === prefix;
  const prefix = `Failed to restart ${unit}: `;
  if (starts(prefix)) {
    const why = sliceOwn(said, prefix.length);
    const refused = REFUSED_BY_SYSTEMD(unit);
    for (let i = 0; i < refused.length; i++) if (why === refused[i]) return "declined";
    return "unconfirmed";
  }
  if (starts("Failed to connect to bus: ") || starts("Failed to connect to system scope bus via local transport: ")) return "unreached";
  if (starts(`Job for ${unit} failed.`) || starts(`Job for ${unit} failed because `) || starts(`A dependency job for ${unit} failed.`) || said === 'Job failed. See "journalctl -xe" for details.') return "exit";
  return "unconfirmed";
}

/** The lines of `text`, split at "\n" by index, empty lines dropped (SYS-13: no String.prototype.split). */
function linesOf(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || text[i] === "\n") {
      if (i > start) appendOwn(out, sliceOwn(text, start, i));
      start = i + 1;
    }
  }
  return out;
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
    freezeOwn(this);
  }

  /**
   * SYS-2, SYS-3: opens the binding, or throws SystemdUnavailable. Linux only; systemd must be the running
   * service manager (SYSTEMD_RUNTIME_DIR a directory, not a link); each program passes checkProgram.
   */
  static open(options: SystemdBindingOptions = {}): SystemdBinding {
    if (platform !== "linux") throw new SystemdUnavailable(`no service manager the binding knows on ${platform}: the systemd binding is Linux's`);
    let runtime;
    try {
      runtime = lstatOwn(SYSTEMD_RUNTIME_DIR);
    } catch {
      runtime = undefined;
    }
    if (runtime === undefined || (runtime.mode & S_IFMT) !== S_IFDIR) throw new SystemdUnavailable(`systemd is not the running service manager (${SYSTEMD_RUNTIME_DIR} is not a directory)`);
    const programs = options.programs ?? SYSTEMD_PROGRAMS;
    const owner = options.owner ?? 0;
    return new SystemdBinding(checkProgram(programs.systemctl, owner), checkProgram(programs.journalctl, owner), options.now ?? dateNowOwn, freezeOwn({ ...SERVICE_TIMEOUT_MS, ...options.timeoutMs }));
  }

  /**
   * The handle for one unit, for a tool of this policy. The cage calls this only for a unit its pinned domain
   * names exactly (RecordingCage.service, then systemdService); `onCall` hears each call, for the audit row (SYS-9);
   * `live`, when given, is the cage's: once the call that took the handle has settled it throws, and the handle
   * refuses every operation with nothing spawned and no row for that call (SYS-14). `track`, when given, is the cage's
   * too: each operation runs through it, so the cage counts it in flight and dispatch waits for it (CSR-WO-3004 item 5).
   */
  unit(unit: string, policy: CagePolicy, onCall?: (call: ServiceCall) => void, live?: (op: ServiceOperation) => void, track?: ServiceTrack): UnitHandle {
    // SYS-1: the grammar again, here, so a name that is no unit is never handed to a program, whoever calls.
    if (typeof unit !== "string" || !isUnitName(unit)) throw new ServiceRefusal("show", typeof unit === "string" ? sliceOwn(unit, 0, 300) : "?", "not-a-unit", "not a unit name by the canonical form's grammar (A14)");
    const readOnly = policy.capabilityClass === "read_only";
    // Settles through `then` captured at load (SYS-13). The outcome row is written outside the work, so a hook that
    // throws on a success never records it as refused (SYS-9, R1).
    // SYS-24 (R2-4): `began`, called by #run once systemctl restart is spawned (the child has a pid), marks this
    // invocation (never the handle): from then on it never ends as refused, since systemctl restart ran. A refusal
    // between the started row and the spawn (the program's identity, the vector, the timer, an observer) ran nothing.
    const call = <T>(op: ServiceOperation, work: (began: () => void) => Promise<T>): Promise<T> =>
      new PromiseOwn<T>((resolve, reject) => {
        let started = false;
        const began = (): void => {
          started = true;
        };
        // SYS-21 (R13-2): each rejection as the handler is handed it, after the outcome row's own check of it.
        try {
          live?.(op);
        } catch (err) {
          reject(handedError(err));
          return;
        }
        // A hook that cannot write the refused row fails the call with its own error: an unrecorded refusal is not
        // reported as a recorded one, and nothing escapes as an unhandled rejection.
        const refused = (err: unknown): void => {
          try {
            // SYS-24 (R2-4): once systemctl restart is spawned the call never ends as refused. One whose systemctl exited
            // non-zero is `failed` where its words say the job ran and failed, `declined` where systemd refused to queue
            // it, `unreached` where systemctl never reached systemd (CSR-WO-3006 L4, R1); any other end (any other
            // words, its limit, a signal, its output cap, the call revoked) is `issued`: systemd may hold the job, and
            // stopping systemctl does not take it back.
            const reason: ServiceRefusalReason = err instanceof ServiceRefusal ? err.reason : err instanceof CageRevoked ? "revoked" : err instanceof CageWithheld ? "withheld" : "spawn-failed";
            // CSR-WO-3006 L4: a restart whose systemctl exited non-zero carries its exit code to the row.
            const exit = started && err instanceof ServiceRefusal ? err.exitCode : undefined;
            onCall?.({ op, unit, phase: "ended", outcome: !started ? "refused" : reason === "exit" ? "failed" : reason === "declined" ? "declined" : reason === "unreached" ? "unreached" : "issued", reason, ...(exit === undefined ? {} : { exit }) });
          } catch (hookErr) {
            reject(handedError(hookErr));
            return;
          }
          reject(handedError(err));
        };
        let running: Promise<T>;
        try {
          running = track === undefined ? work(began) : track(op, () => work(began));
        } catch (err) {
          refused(err);
          return;
        }
        thenOwn(
          running,
          (value) => {
            // SYS-22 (round 2): the gate, as the answer is handed; a value it refuses is the call's refusal, recorded.
            if (!admitted(value)) {
              refused(new CageWithheld({ kind: "svc", op, unit }));
              return;
            }
            try {
              onCall?.({ op, unit, phase: "ended", outcome: "ok" });
            } catch (err) {
              reject(handedError(err));
              return;
            }
            resolve(value);
          },
          refused,
        );
      });
    // SYS-21 (R13-2): the handle and each of its methods frozen. SYS-22: each minted, for the gate.
    return mintedRecord({
      unit,
      show: mintedFunction(() => call("show", () => this.#show(unit))),
      restart: mintedFunction(() =>
        call(
          "restart",
          (began) =>
            new PromiseOwn<void>((resolve, reject) => {
              // SYS-10: a read_only tool's cage reads; restarting is a change.
              if (readOnly) {
                reject(new ServiceRefusal("restart", unit, "read-only", "a read_only tool may show a unit and read its journal, never restart it"));
                return;
              }
              // SYS-8 first: the unit restarted is the unit pinned, not one its name is an alias of.
              thenOwn(
                this.#show(unit, "restart"),
                () => {
                  // SYS-14 (R1): the call may have settled while the show ran (a restart not awaited), so the handle must
                  // still be live at the spawn itself. SYS-9 (R1): the intent row before the spawn; a hook that cannot
                  // write it stops the restart.
                  try {
                    live?.("restart");
                    onCall?.({ op: "restart", unit, phase: "started" });
                  } catch (err) {
                    reject(errorOf(err));
                    return;
                  }
                  thenOwn(this.#run("restart", unit, this.#systemctl, undefined, "restart", began), () => resolve(), reject);
                },
                reject,
              );
            }),
        )),
      journal: mintedFunction((request: { lines: number; sinceSeconds: number }) =>
        call("journal", () => {
          const lines = bounded("journal", unit, "lines", (request as { lines?: unknown } | null)?.lines, JOURNAL_MAX_LINES);
          const seconds = bounded("journal", unit, "sinceSeconds", (request as { sinceSeconds?: unknown } | null)?.sinceSeconds, JOURNAL_MAX_SINCE_SECONDS);
          const since = floorOwn(this.#now() / 1000) - seconds;
          return new PromiseOwn<readonly string[]>((resolve, reject) => {
            thenOwn(this.#run("journal", unit, this.#journalctl, { lines, since }), (out) => resolve(mintedList(linesOf(out))), reject);
          });
        })),
    });
  }

  /** SYS-8: the properties, every one present once, and the Id the pinned unit. Parsed by index (SYS-13). */
  #show(unit: string, op: ServiceOperation = "show"): Promise<UnitStatus> {
    return new PromiseOwn<UnitStatus>((resolve, reject) => {
      thenOwn(
        this.#run(op, unit, this.#systemctl, undefined, "show"),
        (out) => {
          try {
            resolve(parseShow(op, unit, out));
          } catch (err) {
            reject(errorOf(err));
          }
        },
        reject,
      );
    });
  }

  /** One spawn (SYS-4 to SYS-7, SYS-13): the program re-checked by identity, the fixed vector re-checked element by
   *  element, environment and working directory fixed, no shell, a timeout and an output cap. Resolves with stdout on
   *  exit 0; refuses otherwise. `vector` is the operation whose vector runs (show, for restart's first step). */
  #run(op: ServiceOperation, unit: string, program: CheckedProgram, journal: { lines: number; since: number } | undefined, vector: ServiceOperation = op, onSpawned?: () => void): Promise<string> {
    return new PromiseOwn<string>((resolve, reject) => {
      let current: string | undefined;
      try {
        current = identityOf(program.path);
      } catch {
        current = undefined;
      }
      if (current !== program.identity) {
        reject(new ServiceRefusal(op, unit, "program-changed", `${program.path} is not the file checked at start: restart the node to check it again`));
        return;
      }
      const args = argvFor(vector, program.path, unit, journal);
      if (!vectorIsFixed(vector, unit, args, program.path, journal)) {
        reject(new ServiceRefusal(op, unit, "vector-differs", "the argument vector is not the operation's fixed one: refused, nothing spawned"));
        return;
      }
      const cap = SERVICE_OUTPUT_CAP[op];
      // SYS-24: the show before a restart runs within the show's limit; only systemctl restart itself is issuing one.
      const limit = this.#timeouts[vector];
      const issuing = vector === "restart";
      const name = basenameOwn(program.path);
      // Node's own options shape for ChildProcess.prototype.spawn (measured on Node 24), built here, null-prototype,
      // so no inherited property is an option and no for…in builds the environment (SYS-5, R1). detached: the child
      // leads its own process group, which a limit kills by number only until Node has reaped the child (SYS-7, R4).
      // belt-and-suspenders: spawnObserved (below) refuses while any subscriber is on Node's channels. Node publishes
      // the options at the spawn's start, before it reads them, so against a subscriber that appears after that check
      // (only code that replaced ChildProcess.prototype.spawn can arrange one) each field Node reads is fixed, the
      // lists are frozen, and the object takes no new property (no uid or gid). stdio takes Node's own one write (its
      // normalised form) and ignores any later one (R2).
      const options = nullObject<Record<string, unknown>>();
      fixOwn(options, "file", program.path);
      fixOwn(options, "args", freezeOwn(args));
      fixOwn(options, "envPairs", freezeOwn([CHILD_ENV_PAIR]));
      fixOwn(options, "cwd", "/");
      fixOwn(options, "detached", true);
      fixOwn(options, "windowsHide", true);
      writeOnceOwn(options, "stdio", freezeOwn(["ignore", "pipe", "pipe"]), settleStdio);
      sealOwn(options);
      // R4: the limit is armed and checked before anything is spawned, so a timer an inherited setter steered
      // (timerHolds) refuses the call with nothing run, rather than stopping a program it let start (a restart's
      // outcome would then be unknown). It is armed before the channel check below, which stays in the same
      // synchronous step as the constructor. Every refusal from here to the spawn clears it.
      let limitReached = (): void => undefined;
      const atLimit = (): void => {
        limitReached();
      };
      const timer = setTimeoutOwn(atLimit, limit);
      const early = (r: ServiceRefusal): void => {
        clearTimeoutOwn(timer);
        reject(r);
      };
      if (!timerHolds(timer, atLimit, limit)) {
        // R5: its own reason, apart from a limit reached: nothing ran, so no outcome is unknown.
        early(new ServiceRefusal(op, unit, "timer-not-held", `the ${StringOwn(limit)} ms limit's timer does not hold what it was given: refused, nothing spawned`));
        return;
      }
      // R2: no spawn while Node's child_process channels can hand the child to anyone (spawnObserved), checked in the
      // same synchronous step as the constructor, which publishes on the first of them.
      if (spawnObserved()) {
        early(new ServiceRefusal(op, unit, "spawn-observed", "a diagnostics_channel subscriber is on Node's child_process channels, which hand it the child and its options: the binding never spawns where the spawn can be watched or changed"));
        return;
      }
      // R3: the child's handle is Node's own, as read at load, and its spawn is fixed before Node calls it. Node's
      // constructor assigns `_handle`, so an inherited setter (on Object.prototype) or an async_hooks init hook could
      // otherwise hold the handle and replace its spawn: another program would run, and the read-back above sees only
      // what the options said. A setter that swallows the handle makes the constructor itself throw.
      let child: ChildProcess;
      try {
        child = new ChildProcessOwn();
      } catch {
        early(new ServiceRefusal(op, unit, "spawn-observed", "Node's child could not be made: an inherited _handle setter is in the way"));
        return;
      }
      if (!handleIsNodes(child)) {
        early(new ServiceRefusal(op, unit, "spawn-observed", "the child's handle is not Node's own, or its spawn was replaced: the binding never spawns through a handle someone else holds"));
        return;
      }
      marks.set(options, freezeOwn({ unit, op: vector }));
      try {
        // Looked up on the child: Node's method, or the reach harness's judge of it (SYS-11).
        (child as unknown as { spawn: (o: unknown) => void }).spawn(options);
      } catch (err) {
        early(new ServiceRefusal(op, unit, "spawn-failed", err instanceof Error ? err.message : "spawn failed"));
        return;
      } finally {
        // One spawn per mark: once made (or refused), the options name nothing (SYS-11, R1).
        marks.delete(options);
      }
      // SYS-24 (R2-4): a child with a pid is a program that ran; from here a restart's call is never refused.
      if ((child as { pid?: number }).pid !== undefined) onSpawned?.();
      // belt-and-suspenders: what Node records it spawned (spawnfile, spawnargs), read back by ===, behind the same
      // check. Node sets both from the options before it publishes them, so this cannot see a later write to the
      // options (the fixed fields above are what stop that); it sees a subscriber that rewrote the record, and then
      // the group is killed, the pipes let go of and the call refused (R2).
      const spawned = child as unknown as { spawnfile?: unknown; spawnargs?: unknown; pid?: number };
      if (spawned.spawnfile !== program.path || spawned.spawnargs !== args) {
        const pid = spawned.pid;
        try {
          if (pid !== undefined) applyOwn(processKill, processRef, [-pid, "SIGKILL"]);
        } catch {
          // Already gone.
        }
        const pipes = child as { stdout?: Readable | null; stderr?: Readable | null };
        pipes.stdout?.destroy();
        pipes.stderr?.destroy();
        early(new ServiceRefusal(op, unit, "vector-differs", "the child Node spawned is not the operation's fixed vector: stopped and refused"));
        return;
      }
      const out = new TextDecoderOwn("utf-8");
      const errText = new TextDecoderOwn("utf-8");
      let text = "";
      let errFirst = "";
      let size = 0;
      let settled = false;
      let refusal: ServiceRefusal | undefined;
      const stdout = (child as { stdout?: Readable | null }).stdout;
      const stderr = (child as { stderr?: Readable | null }).stderr;
      // R4: set when Node reaps the child (its exit), by a listener put first. After that its number may name another
      // process group, so nothing is killed by it.
      let reaped = false;
      applyOwn(emitterPrependOnce, child, [
        "exit",
        () => {
          reaped = true;
        },
      ]);
      const settle = (err: ServiceRefusal | undefined, value: string): void => {
        if (settled) return;
        settled = true;
        clearTimeoutOwn(timer);
        if (err === undefined) resolve(value);
        else reject(err);
      };
      const stop = (r: ServiceRefusal): void => {
        refusal ??= r;
        // SYS-7 (R4): the group is killed only while its leader is unreaped, which keeps its number from being reused.
        if (reaped) return;
        const pid = (child as { pid?: number }).pid;
        try {
          if (pid !== undefined) applyOwn(processKill, processRef, [-pid, "SIGKILL"]);
        } catch {
          applyOwn(childKill, child, ["SIGKILL"]);
        }
      };
      // SYS-7 (R1, R3): at its limit or its output cap the call stops the group and settles, whether or not the pipes
      // close: a process that left the group (its own session) and holds them open never holds the call. The pipes
      // are let go of here.
      const halt = (r: ServiceRefusal): void => {
        stop(r);
        if (stdout !== null && stdout !== undefined) stdout.destroy();
        if (stderr !== null && stderr !== undefined) stderr.destroy();
        settle(refusal, "");
      };
      limitReached = (): void => {
        halt(new ServiceRefusal(op, unit, "timeout", `${name} did not finish within ${StringOwn(limit)} ms and was stopped${issuing ? ": the restart's outcome is unknown, since the job systemd queued may still run" : ""}`, issuing));
      };
      const take = (into: "out" | "err") => (chunk: Uint8Array): void => {
        size += applyOwn(byteLengthOf, chunk, []);
        if (size > cap) halt(new ServiceRefusal(op, unit, "output-cap", `${name} wrote more than ${StringOwn(cap)} bytes`, issuing));
        else if (into === "out") text += applyOwn(decode, out, [chunk, STREAM]);
        else if (errFirst.length < 300) errFirst += applyOwn(decode, errText, [chunk, STREAM]);
      };
      // stdio is ["ignore", "pipe", "pipe"], so both streams exist.
      if (stdout !== null && stdout !== undefined) applyOwn(readableOn, stdout, ["data", take("out")]);
      if (stderr !== null && stderr !== undefined) applyOwn(readableOn, stderr, ["data", take("err")]);
      applyOwn(emitterOnce, child, [
        "error",
        (err: Error) => {
          refusal ??= new ServiceRefusal(op, unit, "spawn-failed", err.message);
          // A program that never started may emit no close: settle here.
          if ((child as { pid?: number }).pid === undefined) settle(refusal, "");
        },
      ]);
      applyOwn(emitterOnce, child, [
        "close",
        (code: number | null, signal: string | null) => {
          if (refusal !== undefined) settle(refusal, "");
          else if (signal !== null) settle(new ServiceRefusal(op, unit, "signal", `${name} ended on ${signal}`, issuing), "");
          else if (code !== 0) {
            const said = sliceOwn(linesOf(errFirst)[0] ?? "", 0, 300);
            // CSR-WO-3006 L4: the exit code does not tell a decline from a job that ran and failed (1 for both, measured
            // on systemd 259), so systemctl's first line does (`restartEnd`). Words it does not know say nothing.
            settle(new ServiceRefusal(op, unit, issuing ? restartEnd(unit, said) : "exit", `${name} exited ${StringOwn(code)}: ${said}`, issuing, { code: code ?? -1, said }), "");
          }
          else settle(undefined, text + applyOwn(decode, out, []));
        },
      ]);
    });
  }
}
freezeOwn(SystemdBinding.prototype);

/** SYS-8, parsed by index (SYS-13): the five properties, each once, and Id the pinned unit. */
function parseShow(op: ServiceOperation, unit: string, out: string): UnitStatus {
  const values = nullObject<Record<string, string>>();
  let count = 0;
  const lines = linesOf(out);
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n] as string;
    let eq = -1;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === "=") {
        eq = i;
        break;
      }
    }
    const key = eq < 1 ? "" : sliceOwn(line, 0, eq);
    if (eq < 1 || values[key] !== undefined || !holdsOwn(SHOW_PROPERTIES as readonly string[], key)) throw new ServiceRefusal(op, unit, "malformed-output", "systemctl show answered something other than the properties asked for");
    values[key] = sliceOwn(line, eq + 1);
    count += 1;
  }
  if (count !== SHOW_PROPERTIES.length) throw new ServiceRefusal(op, unit, "malformed-output", "systemctl show left out a property");
  const id = values["Id"] as string;
  if (id !== unit) throw new ServiceRefusal(op, unit, "unit-differs", `systemd names this unit ${JSON.stringify(sliceOwn(id, 0, 300))}: the pinned name is an alias, or was rewritten`);
  const pid = values["MainPID"] as string;
  if (!isPid(pid)) throw new ServiceRefusal(op, unit, "malformed-output", "MainPID is not a process id");
  return mintedRecord({ id, loadState: values["LoadState"] as string, activeState: values["ActiveState"] as string, subState: values["SubState"] as string, mainPid: pid === "0" ? null : NumberOwn(pid) });
}

/** "0", or 1 to 10 digits without a leading zero. */
function isPid(text: string): boolean {
  if (text === "0") return true;
  if (text.length < 1 || text.length > 10 || text[0] === "0") return false;
  for (let i = 0; i < text.length; i++) if (!((text[i] as string) >= "0" && (text[i] as string) <= "9")) return false;
  return true;
}

/** The service effect a cage uses for a tool: the binding's handle for a unit of `pinned`, the tool's domain's svc:
 *  entries. The cage has already found the unit there; this finds it again, by index and `===` (SYS-13), so a cage
 *  whose own check was steered still hands the binding nothing unpinned. */
export function systemdService(binding: SystemdBinding, policy: CagePolicy, pinned: readonly string[]): (name: string, onCall?: (call: ServiceCall) => void, live?: (op: ServiceOperation) => void, track?: ServiceTrack) => Promise<UnitHandle> {
  return (name, onCall, live, track) =>
    new PromiseOwn<UnitHandle>((resolve, reject) => {
      try {
        // belt-and-suspenders: the cage refused an unpinned name already (SYS-1); this effect refuses one too, for
        // a caller that is not the core's cage.
        if (!holdsOwn(pinned, name)) throw new ServiceRefusal("show", typeof name === "string" ? sliceOwn(name, 0, 300) : "?", "not-pinned", "not an svc: entry of the tool's pinned domain");
        // A name the grammar refuses throws in unit(); here that is the promise's rejection.
        resolve(binding.unit(name, policy, onCall, live, track));
      } catch (err) {
        reject(errorOf(err));
      }
    });
}
