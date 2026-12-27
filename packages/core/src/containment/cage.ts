// The Cage interface (CSR-WO-1002 §1.2, architecture §5 "Where OS primitives live"). A handler
// reaches outside the process only through its cage: open a file, connect to a host, or use a
// named service. The core defines the interface and ships one implementation, RecordingCage;
// editions implement Cage with OS primitives and must pass the same reach harness.

import { randomBytes } from "node:crypto";
import { accessSync, closeSync, constants, fstatSync, ftruncateSync, lstatSync, openSync, readlinkSync, realpathSync, renameSync, statfsSync } from "node:fs";
import { isUint8Array as isUint8ArrayOwn } from "node:util/types";
import { open as openFile, type FileHandle, opendir as opendirFile, unlink as unlinkFile } from "node:fs/promises";
import { connect as netConnect, Socket as NetSocket, type Socket } from "node:net";
import { posix, win32 } from "node:path";
import process from "node:process";

import { type Domain, EMPTY_DOMAIN } from "./domain.ts";
import { inCall } from "./call.ts";
import { admitted, appendOwn, applyOwn, errorOf, freezeOwn, handedCall, handedClass, handedError, holdsOwn, isSafeIntegerOwn, methodOf, mintedBytes, mintedList, mintedRecord, nullObject, plainRecord, PromiseOwn, StringOwn, thenOwn } from "./own.ts";
import type { ServiceCall, ServiceOperation, ServiceTrack } from "./systemd.ts";
import { listNames } from "./names.ts";
import { within } from "./within.ts";
import { DEFAULT_LIMITS } from "../transport/config.ts";

// Captured at load, before any test shim patches fs: the cage's own checks are not reaches.
const lstatOwn = lstatSync;
const realpathOwn = realpathSync;
const readlinkOwn = readlinkSync;
const accessOwn = accessSync;
const renameSyncOwn = renameSync;
const ftruncateSyncOwn = ftruncateSync;
const fstatSyncOwn = fstatSync;
const statfsOwn = statfsSync;
const openSyncOwn = openSync;
const closeSyncOwn = closeSync;
const realpathNativeOwn = realpathSync.native;
const opendirOwn = opendirFile;
const joinOwn = process.platform === "win32" ? win32.join.bind(win32) : posix.join.bind(posix);
const destroySocketOwn = methodOf<(this: NetSocket) => unknown>(NetSocket.prototype, "destroy");
const writeSocketOwn = methodOf<(this: NetSocket, data: Uint8Array, cb: (err?: Error | null) => void) => boolean>(NetSocket.prototype, "write");
const endSocketOwn = methodOf<(this: NetSocket, cb: () => void) => unknown>(NetSocket.prototype, "end");
const readSocketOwn = methodOf<(this: NetSocket) => Uint8Array | null>(NetSocket.prototype, "read");
const onOwn = methodOf<(this: NetSocket, event: string, fn: (...a: unknown[]) => void) => unknown>(NetSocket.prototype, "on");
const onceOwn = methodOf<(this: NetSocket, event: string, fn: () => void) => unknown>(NetSocket.prototype, "once");
const offOwn = methodOf<(this: NetSocket, event: string, fn: () => void) => unknown>(NetSocket.prototype, "removeListener");
const bufferAllocOwn = methodOf<(this: unknown, size: number) => Buffer>(Buffer, "alloc");
const isEncodingOwn = methodOf<(this: unknown, e: string) => boolean>(Buffer, "isEncoding");
const toStringOwn = methodOf<(this: Buffer, e: string) => string>(Buffer.prototype as object, "toString");

/** SYS-14 (R8): a step on a facade its holder already closed: refused as Node refuses a closed descriptor. */
function closedError(): Error {
  const err = new Error("the handle was closed") as Error & { code: string };
  err.code = "EBADF";
  return err;
}

/** SYS-14 (R8): a count argument of a CageFile method: a safe integer from 0 to `max`, or the default when absent. */
function counted(value: unknown, fallback: number, max: number, what: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !isSafeIntegerOwn(value) || value < 0 || value > max) throw new RangeError(`${what} must be an integer from 0 to ${String(max)}`);
  return value;
}

/** SYS-14 (R8): a position argument: null (the file's own position), or a safe non-negative integer. */
function positioned(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  return counted(value, 0, Number.MAX_SAFE_INTEGER, "a position");
}

// SYS-20 (CSR-WO-3004a R13-1): the view's own slots, read with the getters %TypedArray%.prototype had at load, so an own
// property a handler put on its view (`byteLength`, `buffer`) is never what the cage reads, and the copy through the
// captured `set` runs no code of the handler's (no species, no `constructor`).
const typedPrototype = Object.getPrototypeOf(Uint8Array.prototype) as object;
const slotOf = (key: string): ((this: Uint8Array) => unknown) => methodOf<(this: Uint8Array) => unknown>(Object.getOwnPropertyDescriptor(typedPrototype, key) as PropertyDescriptor, "get");
const viewBufferOwn = slotOf("buffer") as (this: Uint8Array) => ArrayBuffer;
const viewOffsetOwn = slotOf("byteOffset") as (this: Uint8Array) => number;
const viewLengthOwn = slotOf("byteLength") as (this: Uint8Array) => number;
const typedSetOwn = methodOf<(this: Uint8Array, source: Uint8Array, offset?: number) => void>(typedPrototype, "set");
const Uint8ArrayOwn = Uint8Array;
const encoderOwn = new TextEncoder();
const encodeOwn = methodOf<(this: InstanceType<typeof TextEncoder>, text: string) => Uint8Array>(TextEncoder.prototype, "encode");

declare const coreOwned: unique symbol;
/** SYS-20: bytes in a buffer the cage allocated, which no handler holds: the only bytes a native step of the cage is
 *  given, so no memory a handler can free, detach or shrink lies under an asynchronous read or write. */
type CoreBytes = Uint8Array & { readonly [coreOwned]: true };

/** SYS-20: a new zeroed buffer of the cage's own. */
function coreBytes(size: number): CoreBytes {
  return new Uint8ArrayOwn(size) as CoreBytes;
}

/** The byte length of a handler's view, from its slot. */
function lengthOf(view: Uint8Array): number {
  return applyOwn(viewLengthOwn, view, []);
}

/** The `length` bytes of `view` from `at`, over its buffer as the slots say, through no method of the view's. */
function windowOf(view: Uint8Array, at: number, length: number): Uint8Array {
  return new Uint8ArrayOwn(applyOwn(viewBufferOwn, view, []), applyOwn(viewOffsetOwn, view, []) + at, length);
}

/** SYS-20: `length` bytes of a handler's `view` from `at`, copied now into a buffer of the cage's own, before any step. */
function copyIn(view: Uint8Array, at: number, length: number): CoreBytes {
  const own = coreBytes(length);
  if (length > 0) applyOwn(typedSetOwn, own, [windowOf(view, at, length)]);
  return own;
}

/** SYS-20: the first `count` bytes of a step's own buffer, copied into a handler's `view` at `at` once the step has
 *  settled; refused when the view has been detached or shrunk under the read. */
function copyOut(source: CoreBytes, count: number, view: Uint8Array, at: number): void {
  if (count === 0) return;
  if (lengthOf(view) < at + count) throw new RangeError("the buffer read into was detached or shrunk while the read ran");
  applyOwn(typedSetOwn, windowOf(view, at, count), [windowOf(source, 0, count)]);
}

/** SYS-14 (R8), SYS-20: the bytes a whole write is given, copied into the cage's own buffer: a Uint8Array's bytes, a
 *  string's as UTF-8; anything else is refused. */
function bytesIn(data: unknown): CoreBytes {
  if (typeof data === "string") return applyOwn(encodeOwn, encoderOwn, [data]) as CoreBytes;
  if (isUint8ArrayOwn(data)) return copyIn(data, 0, lengthOf(data));
  throw new TypeError("the data must be a Uint8Array or a string");
}

const IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu;

/** CNT-1 before the open: whether a name ends in ` (deleted)`, judged as APR-21 judges identities: default-ignorable
 *  code points removed, NFKC, a Unicode case fold (upper then lower case), then both again for what that produced
 *  (white space is kept: the suffix has one). A case-folding directory may resolve `x (del`U+200D`eted)` or
 *  `x (DELETED)` to `x (deleted)`, and a normalising one `x （deleted）` (fullwidth parentheses) or a no-break
 *  space, and `open(w)` would truncate it before the post-open refusal (CSR-WO-2015 §1.3 item 1, the spot-check's
 *  first Low; NFKC from its adversarial pass, 2). It only widens a refusal. */
function deletedSuffix(name: string): boolean {
  const folded = name.replace(IGNORABLE, "").normalize("NFKC").toUpperCase().toLowerCase().normalize("NFKC").replace(IGNORABLE, "");
  return / \(deleted\)\/*$/.test(folded);
}

export type ReachKind = "fs" | "net" | "svc";

export interface Reach {
  kind: ReachKind;
  /** The sink as requested: a path, host:port, or service name. */
  sink: string;
  /** For fs: the flags the handler asked for. */
  mode?: string;
  allowed: boolean;
  /** For an fs reach refused because the file is not a regular one: what it is (CSR-WO-1006 §1.2). */
  fileType?: FileType;
  /** Present on a `list` reach (CSR-WO-3003 §4), whose path must be a directory, not a regular file. */
  list?: true;
  /** Present on the reach recorded when an open or a listing on procfs was retried once, its file's device and inode
   *  having changed between the resolve and the open, and the retry passed every check again (CSR-WO-3006 L1, CNT-19). */
  retried?: true;
}

/** What a path that is not a regular file turned out to be. */
export type FileType = "directory" | "fifo" | "socket" | "character-device" | "block-device" | "symlink" | "unknown" | "regular-file";

/** R13-2 (SYS-21): a stat result's type, read from its mode's type bits as Node's own `isFile()` and the rest read them,
 *  never through a method a shared prototype holds. Windows has no FIFO, socket or block-device type, as in Node. */
const TYPE_BITS: readonly (readonly [FileType, number | undefined])[] = freezeOwn([
  freezeOwn(["regular-file", constants.S_IFREG] as const),
  freezeOwn(["directory", constants.S_IFDIR] as const),
  freezeOwn(["fifo", process.platform === "win32" ? undefined : constants.S_IFIFO] as const),
  freezeOwn(["socket", process.platform === "win32" ? undefined : constants.S_IFSOCK] as const),
  freezeOwn(["character-device", constants.S_IFCHR] as const),
  freezeOwn(["block-device", process.platform === "win32" ? undefined : constants.S_IFBLK] as const),
  freezeOwn(["symlink", constants.S_IFLNK] as const),
]);
function typeOfMode(mode: number): FileType {
  const bits = mode & constants.S_IFMT;
  for (let i = 0; i < TYPE_BITS.length; i++) {
    const [type, value] = TYPE_BITS[i] as readonly [FileType, number | undefined];
    if (typeof value === "number" && bits === value) return type;
  }
  return "unknown";
}

/** The type of a stat result that is not a regular file; undefined for a regular one. */
function nonRegular(st: { readonly mode: number }): FileType | undefined {
  const type = typeOfMode(st.mode);
  return type === "regular-file" ? undefined : type;
}

/** What a cage needs to know about its tool besides the domain, from the same frozen snapshot that
 *  was hashed (CSR-WO-1002a). A frozen object rather than a bare class string, so the seam editions
 *  implement can carry more of the tag later without changing its shape again. */
export interface CagePolicy {
  readonly capabilityClass: string;
}

export function cagePolicy(capabilityClass: string): CagePolicy {
  return Object.freeze({ capabilityClass });
}

/** The one open mode a read_only tool's cage admits: reading only. A function, not an exported set (R4): a set
 *  anyone could add a mode to, which would widen the reach harness's check for a read_only tool's writes. */
export function isReadOnlyMode(mode: string): boolean {
  return mode === "r";
}

/** A use of a cage, or of a handle it gave, after its call settled (SYS-14), or from another call (SYS-15:
 *  `foreign`). */
export interface RevokedUse {
  /** The sink kind; `cage` for a read of the cage's own record (`reached`, R3). */
  readonly kind: "fs" | "net" | "svc" | "cage";
  readonly op: string;
  /** SYS-15 (R2): the use came from another call, or from outside every call, while the cage's own call ran. */
  readonly foreign?: true;
  /** SYS-22 (round 2): not a use after the end, but a value the cage withheld from the handler: the gate refused what
   *  the operation answered. The node's row, as the others: whatever built the value is no caller. */
  readonly withheld?: true;
  /** For a service handle: its unit. */
  readonly unit?: string;
}

/** SYS-14 (R1): a cage, or anything it gave, used after the call that held it settled, or a step that reached its check
 *  after that. Work queued on the thread pool ahead of the end may finish once it is over, within the call's own domain,
 *  and not every outcome of such work is refused with this (SYS-14's limits, FEEDBACK F40). */
export class CageRevoked extends Error {
  override name = "CageRevoked";
  constructor(use: RevokedUse) {
    super(`the cage of a call that has ended was used (${use.op}): a cage and its handles live for their call alone`);
    // SYS-21 (R13-2): frozen as it is made, as every error of the core's a handler can be handed.
    freezeOwn(this);
  }
}

/** SYS-15 (R2): a cage, or a handle it gave, used by another call than its own, or outside every call. Nothing was
 *  reached. */
export class CageForeign extends Error {
  override name = "CageForeign";
  constructor(use: RevokedUse) {
    super(`the cage of another call was used (${use.op}): a cage and its handles serve their own call alone`);
    freezeOwn(this);
  }
}

/** SYS-22 (CSR-WO-3004a round 2, FEEDBACK F114): what an operation answered was not a value the core built, so the cage
 *  handed nothing. The message names the operation, never the value. */
export class CageWithheld extends Error {
  override name = "CageWithheld";
  constructor(use: RevokedUse) {
    super(`the cage withheld what ${use.kind} ${use.op} answered: it is not a value the core built (containment/RULES.md SYS-22)`);
    freezeOwn(this);
  }
}

/** An undeclared reach. It names the sink (and, for a file, the mode); the transport passes the full
 *  reach to the audit seam and puts only the sink's kind in the response. */
export class ContainmentRefusal extends Error {
  override name = "ContainmentRefusal";
  readonly reach: Reach;
  constructor(reach: Reach) {
    const mode = reach.mode === undefined ? "" : typeof reach.mode === "string" ? ` in mode ${reach.mode}` : " in a mode that is not a string";
    const type = reach.fileType === undefined ? "" : `: it is a ${reach.fileType}, not a ${reach.list === true ? "directory" : "regular file"}`;
    super(`containment refused a ${reach.kind} reach to ${reach.sink}${mode}${type}`);
    this.reach = freezeOwn(reach);
    freezeOwn(this);
  }
}

/** SYS-14 (R8): a file the cage opened, as a handler holds it. Not Node's `FileHandle`: a frozen object with no
 *  prototype and no symbol members, whose methods close over the handle the cage keeps to itself. It cannot be cloned
 *  or transferred (`structuredClone` throws), and none of its members leads to a handle, a descriptor or a stream.
 *  Each method checks its arguments when called and runs as single bounded steps (one read or one write of at most
 *  64 KiB, one at a time per file), each checked first against the cage's call: live, and that call. Round 3: on a file
 *  opened for append a write is one native write of at most 1 MiB (F117); a close, and the call's end, wait for every
 *  operation called before them to finish all its steps (F118). */
export interface CageFile {
  read(buffer: Uint8Array, offset?: number, length?: number, position?: number | null): Promise<{ bytesRead: number }>;
  /** A string is written whole, as UTF-8, at `position` (the second argument); bytes as `offset`, `length`, `position`. */
  write(data: Uint8Array | string, offsetOrPosition?: number | null, length?: number, position?: number | null): Promise<{ bytesWritten: number }>;
  readFile(encoding: BufferEncoding): Promise<string>;
  readFile(): Promise<Buffer>;
  writeFile(data: Uint8Array | string): Promise<void>;
  stat(): Promise<CageStat>;
  truncate(length?: number): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
}

/** R13-2 (SYS-21): what `CageFile.stat()` answers: a frozen record with no prototype, of numbers and the file's type,
 *  never Node's `Stats`, whose prototype the cage's own checks would share with the handler. */
export interface CageStat {
  readonly type: FileType;
  readonly dev: number;
  readonly ino: number;
  readonly mode: number;
  readonly nlink: number;
  readonly uid: number;
  readonly gid: number;
  readonly rdev: number;
  readonly size: number;
  readonly blksize: number;
  readonly blocks: number;
  readonly atimeMs: number;
  readonly mtimeMs: number;
  readonly ctimeMs: number;
  readonly birthtimeMs: number;
}

/** The numeric fields of a CageStat, read from Node's `Stats` (own data properties, each a number). */
const STAT_FIELDS = freezeOwn(["dev", "ino", "mode", "nlink", "uid", "gid", "rdev", "size", "blksize", "blocks", "atimeMs", "mtimeMs", "ctimeMs", "birthtimeMs"] as const);
function statRecord(st: Record<string, unknown>): CageStat {
  const fields = nullObject<Record<string, unknown>>();
  fields["type"] = typeOfMode(st["mode"] as number);
  for (let i = 0; i < STAT_FIELDS.length; i++) {
    const key = STAT_FIELDS[i] as string;
    fields[key] = typeof st[key] === "number" ? st[key] : NaN;
  }
  return plainRecord(fields) as unknown as CageStat;
}

/** Round 3 (F117): an append a native write took short, as dispatch reads it and its row records it. */
export interface ShortWrite {
  readonly kind: "fs";
  readonly op: string;
  readonly wrote: number;
  readonly asked: number;
}

/** SYS-14 (R8): a connection the cage made, as a handler holds it: the same shape as CageFile, over a socket the cage
 *  keeps to itself. `read` gives the next bytes received, or null once the peer has ended. */
export interface CageSocket {
  write(data: Uint8Array | string): Promise<void>;
  /** Round 3 (F119): a Buffer the cage made, as `CageFile.readFile` answers. */
  read(): Promise<Buffer | null>;
  end(): Promise<void>;
  close(): Promise<void>;
}

/** SYS-14 (R8): the most bytes one step of readFile or writeFile reads or writes. */
const STEP_BYTES = 65536;

/** Round 3 (F117): the most bytes one append writes, as one native write: the default request body cap, since the cage
 *  does not see the node's configured limits. */
const APPEND_BYTES = DEFAULT_LIMITS.maxBodyBytes;

export interface Cage {
  open(path: string, mode?: string): Promise<CageFile>;
  /** Writes `bytes` as the whole file at `path`, atomically or not at all: a temporary file in the same
   *  directory, renamed over the path (CSR-WO-2013 §1.1; containment/RULES.md CNT-4…CNT-10). */
  replace(path: string, bytes: Uint8Array): Promise<void>;
  /** The names in the directory at `path`, sorted, judged as a read-mode open of it is (CSR-WO-3003 §4; RULES.md
   *  CNT-13 to CNT-15): a directory beneath a root, no link at the leaf, at most LIST_MAX_ENTRIES names. */
  list(path: string): Promise<readonly string[]>;
  connect(host: string, port: number): Promise<CageSocket>;
  service(name: string): Promise<unknown>;
  /** Every reach this cage saw, allowed or refused, in order. */
  reached(): readonly Reach[];
}

/** What a reach does once allowed. The defaults are Node's own; tests and editions supply others. */
export interface CageEffects {
  /** `flags` are numeric open(2) flags; on POSIX they include O_NOFOLLOW. They never include O_TRUNC: a mode
   *  that truncates is truncated by the cage, by the returned handle's descriptor, after its checks (CNT-11). */
  open(path: string, flags: number): Promise<FileHandle>;
  connect(host: string, port: number): Promise<Socket>;
  /** `onCall` hears each operation the service handle runs, for its audit row (the systemd binding's SYS-9). `live`
   *  is the cage's: the handle calls it before each operation, and it throws once the call that took the handle has
   *  settled (SYS-14). `track`, when given, is the cage's too: the handle runs each operation through it, so the cage
   *  counts it in flight until it settles (SYS-14, CSR-WO-3004 item 5). */
  service(name: string, onCall?: (call: ServiceCall) => void, live?: (op: ServiceOperation) => void, track?: ServiceTrack): Promise<unknown>;
  /** Renames `from` over `to`, for `replace`. Optional: Node's own rename when absent. */
  rename?(from: string, to: string): Promise<void>;
  /** Truncates a handle `open` returned, for a mode that truncates (CNT-11). Optional: Node's own synchronous truncate
   *  of its descriptor when absent (CSR-WO-3004 item 5). */
  truncate?(handle: FileHandle): Promise<void>;
  /** The file system type (statfs's `f_type`) of what a path names, for CNT-18: the cage asks it of a descriptor's
   *  `/proc/self/fd/N`, so it is the held file's. Optional: Node's own statfs when absent. Linux only. */
  fsType?(path: string): number;
}

/** The fixed prefix of `replace`'s temporary files, followed by 24 random hex digits (CNT-5). A crash
 *  between the temporary file's creation and the rename leaves one behind (CNT-9). */
export const REPLACE_PREFIX = ".clearseal-replace-";

/** The numeric open(2) flags for a mode string; undefined for a mode this cage does not know,
 *  including anything that is not a primitive string or names only an inherited key. On
 *  POSIX, O_NOFOLLOW is added, so the kernel refuses a symlink in the final path component inside
 *  the open itself, atomically, and O_NONBLOCK, so opening a FIFO or a device cannot wait: a read
 *  open returns at once, a write open with no reader fails ENXIO (CSR-WO-1006 §1.2). On a regular
 *  file O_NONBLOCK changes nothing. */
function flagsFor(mode: string): number | undefined {
  const { O_RDONLY, O_WRONLY, O_RDWR, O_CREAT, O_TRUNC, O_APPEND, O_EXCL } = constants;
  const table: Readonly<Record<string, number>> = {
    r: O_RDONLY,
    "r+": O_RDWR,
    w: O_WRONLY | O_CREAT | O_TRUNC,
    "w+": O_RDWR | O_CREAT | O_TRUNC,
    wx: O_WRONLY | O_CREAT | O_EXCL,
    "wx+": O_RDWR | O_CREAT | O_EXCL,
    a: O_WRONLY | O_CREAT | O_APPEND,
    "a+": O_RDWR | O_CREAT | O_APPEND,
    ax: O_WRONLY | O_CREAT | O_APPEND | O_EXCL,
    "ax+": O_RDWR | O_CREAT | O_APPEND | O_EXCL,
  };
  if (typeof mode !== "string" || !Object.hasOwn(table, mode)) return undefined;
  const flags = table[mode];
  if (flags === undefined) return undefined;
  return process.platform === "win32" ? flags : flags | constants.O_NOFOLLOW | constants.O_NONBLOCK;
}

const DEFAULT_EFFECTS: CageEffects = {
  open: (path, flags) => openFile(path, flags),
  connect: (host, port) =>
    new Promise((resolve, reject) => {
      const socket = netConnect({ host, port });
      socket.once("connect", () => {
        resolve(socket);
      });
      socket.once("error", reject);
    }),
  service: (name) => Promise.reject(new Error(`no binding for service ${name}: the edition binds services at deploy`)),
};

/** Syncs a directory after a rename into it, so the rename survives a crash. Durability only: a
 *  directory that cannot be opened or synced is left as it is (CNT-7). Not on Windows, which refuses
 *  to open a directory (measured: EPERM). */
async function syncDirectory(dir: string): Promise<void> {
  try {
    const d = await openFile(dir, constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      await d.sync();
    } finally {
      await d.close();
    }
  } catch {
    // Durability only; nothing to refuse.
  }
}

/** Does `path` name the file `handle` holds (dev and ino, as bigint)? False if either cannot be read. */
async function names(path: string, handle: FileHandle): Promise<boolean> {
  try {
    const [held, named] = [await handle.stat({ bigint: true }), lstatOwn(path, { bigint: true })];
    return held.dev === named.dev && held.ino === named.ino;
  } catch {
    return false;
  }
}

/** The read, write and execute bits of the file at `path`, or undefined if nothing is there. Never the
 *  setuid, setgid or sticky bits: the new file holds a caller's bytes (CNT-10). */
function modeAt(path: string): number | undefined {
  try {
    return lstatOwn(path).mode & 0o777;
  } catch {
    return undefined;
  }
}

/** Is there a symlink at this path now? */
function linkAt(path: string): boolean {
  try {
    return typeOfMode(lstatOwn(path).mode) === "symlink";
  } catch {
    return false;
  }
}

/** Win32 reserved device names: in any directory, Win32 may open the device instead of a file,
 *  whatever the extension or trailing dots and spaces (CSR-WO-1006 adversarial W8b). */
const WIN32_DEVICE = /^(CON|PRN|AUX|NUL|COM[0-9\u00b9\u00b2\u00b3]|LPT[0-9\u00b9\u00b2\u00b3]|CONIN\$|CONOUT\$)$/i;
const isWin32DeviceName = (component: string): boolean => WIN32_DEVICE.test((component.replace(/[. ]+$/, "").split(".")[0] ?? "").trimEnd());

/** What sits at this path now, if it is something other than a regular file (a link included). */
function nonRegularAt(path: string): FileType | undefined {
  try {
    return nonRegular(lstatOwn(path));
  } catch {
    return undefined;
  }
}

/** What sits at this path now, for a refusal's record. */
function typeAt(path: string): FileType {
  try {
    return nonRegular(lstatOwn(path)) ?? "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * The real path of `path` when it exists, else of its deepest existing ancestor with the rest
 * appended, so a link anywhere on the way is resolved before the check. A path whose resolution
 * fails for any reason but absence matches no root.
 *
 * On Windows too (CSR-WO-1006 §1.3): realpathSync.native follows symlinks and junctions, and gives
 * one canonical spelling, measured on windows-latest: the drive letter upper-cased, backslashes,
 * the on-disk case of every existing component, a `\\?\` prefix dropped and 8.3 short names
 * expanded. Roots and paths are both resolved here, so they compare exactly, and a spelling the
 * resolver cannot canonicalise fails closed (it does not match). What is not closed on Windows:
 * a link swapped in between the check and the open (no O_NOFOLLOW, no post-open check), which
 * remains the edition OS cage's job.
 */
export function resolveReal(path: string): string {
  const parts = path.split("/");
  for (let i = parts.length; i > 0; i--) {
    const head = parts.slice(0, i).join("/") || "/";
    try {
      const real = realpathNativeOwn(head);
      return joinOwn(real, ...parts.slice(i));
    } catch (err) {
      // Not there yet: keep walking up until something exists. Anything else (a real path longer
      // than PATH_MAX, a link loop, no permission) cannot be judged, and walking past it would judge
      // an ancestor instead: fail closed (CSR-WO-1006 adversarial A9).
      const code = (err as { code?: unknown } | null)?.code;
      if (code !== "ENOENT" && code !== "ENOTDIR") return unresolvable();
    }
  }
  return path;
}

/**
 * CNT-16 (CSR-WO-3000 R1-2): where `resolveReal` stops for lack of permission (EACCES, EPERM), the real path of the
 * deepest ancestor that does resolve, found by walking on up as `resolveReal` does past a missing entry; undefined where
 * nothing was denied, or anything else stopped the walk, or the entry just below that ancestor is a link (which may lead
 * anywhere: a link into a directory this process may not search is judged by where it leads, so refused). The denied
 * part cannot be reached by this process either: an open below it fails with the kernel's own permission error, and on
 * Linux the open's and the listing's checks after the open (CNT-2, CNT-13) still hold if a permission changes between.
 */
export function deniedBelow(path: string): string | undefined {
  const parts = path.split("/");
  let denied = false;
  for (let i = parts.length; i > 0; i--) {
    const head = parts.slice(0, i).join("/") || "/";
    let real: string;
    try {
      real = realpathNativeOwn(head);
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      if (code === "EACCES" || code === "EPERM") denied = true;
      else if (code !== "ENOENT" && code !== "ENOTDIR") return undefined;
      continue;
    }
    if (!denied) return undefined;
    const below = parts[i];
    if (below === undefined) return real;
    try {
      if (typeOfMode(lstatOwn(joinOwn(real, below)).mode) === "symlink") return undefined;
    } catch (err) {
      // Denied at the ancestor's own search permission: nothing below it is reached, a link no more than a file.
      const code = (err as { code?: unknown } | null)?.code;
      if (code !== "EACCES" && code !== "EPERM") return undefined;
    }
    return real;
  }
  return undefined;
}

/** The kernel's own file systems by their mount points: what a root resolving into them would serve. */
const KERNEL_FS = ["/proc", "/sys", "/dev"] as const;

/** procfs's statfs magic (CNT-1's exception, R2-1). */
const PROC_SUPER_MAGIC = 0x9fa0;
/**
 * CNT-18 (CSR-WO-3000 R2-2): the kernel's own file systems by their statfs magic, wherever they are mounted. A file held
 * on one is refused unless the root holding it names /proc, /sys or /dev. devtmpfs reports tmpfs's magic, so it is not
 * here (a stated limit); its devices are refused as files that are not regular.
 */
const KERNEL_FS_TYPES: ReadonlySet<number> = new Set([
  PROC_SUPER_MAGIC, // proc
  0x62656572, // sysfs
  0x64626720, // debugfs
  0x73636673, // securityfs
  0x74726163, // tracefs
  0x0027e0eb, // cgroup
  0x63677270, // cgroup2
  0x62656570, // configfs
  0xcafe4a11, // bpf
  0x6165676c, // pstore
  0xde5e81e4, // efivarfs
  0x00001cd1, // devpts
  0x19800202, // mqueue
  0x42494e4d, // binfmt_misc
  0x6e736673, // nsfs
  0x65735543, // fusectl
  0xf97cff8c, // selinuxfs
  0x43415d53, // smackfs
  0x5a3c69f0, // apparmorfs
  0x07655821, // resctrl
  0x00009fa2, // usbdevfs
  // CSR-WO-3006 I3: the rest of the pseudo file systems a host can mount, from the kernel's own magic numbers
  // (include/uapi/linux/magic.h; rpc_pipefs's and nfsd's are in their sources, net/sunrpc/rpc_pipe.c and
  // fs/nfsd/nfsctl.c). Those the kernel mounts only for itself (pipefs, sockfs, anon_inode, dma-buf, and the like) have
  // no path an open resolves to: their files are reached through /proc's descriptor links alone, which name no path
  // inside any root.
  0x958458f6, // hugetlbfs
  0x00000187, // autofs
  0x67596969, // rpc_pipefs
  0x6e667364, // nfsd
  0x6c6f6f70, // binderfs
  0xabba1974, // xenfs
  0x00009fa1, // openpromfs
  // CSR-WO-3006 R1. pidfs: on a current kernel a pidfd's file can be bind-mounted onto a path, so it is not only the
  // kernel's own; such a file is refused as one that is not regular, and now by its type too (PID_FS_MAGIC,
  // include/uapi/linux/magic.h). dlmfs, ocfs2's (DLMFS_MAGIC, fs/ocfs2/dlmfs/userdlm.h), and ipathfs, the qib driver's
  // (QIBFS_MAGIC, drivers/infiniband/hw/qib/qib_fs.c, in the kernel's source to 6.16 at least): from their sources,
  // not measured.
  0x50494446, // pidfs
  0x76a9f425, // dlmfs
  0x00726a77, // ipathfs
]);

/** Linux's O_PATH (`include/uapi/asm-generic/fcntl.h`), which Node does not name: a descriptor that holds a directory
 *  without reading it, so a directory the caller may create in but not list is judged too (CNT-20). */
const O_PATH = 0o10000000;

/** #heldInside's verdict on a descriptor: inside a root, refused, or (procfs only) moved since its resolve (CNT-19). */
type Held = "inside" | "outside" | "moved";

/** What an open or a listing resolved before it opened (R2-1): the real path and the file there, when there is one. */
interface BeforeOpen {
  readonly real: string;
  readonly dev: bigint;
  readonly ino: bigint;
}

/** The real path of `path` and its file, before an open; undefined where nothing resolves (a file the open creates). */
function beforeOpen(path: string): BeforeOpen | undefined {
  try {
    const real = realpathOwn(path);
    const st = lstatOwn(real, { bigint: true });
    return freezeOwn({ real, dev: st.dev, ino: st.ino });
  } catch {
    return undefined;
  }
}

/** CNT-17: an fs: root whose real path lies in /proc, /sys or /dev while its pinned spelling does not, or is the whole
 *  file system, which no spelling may be (the domain grammar refuses `fs:/`). */
export class KernelRootRefused extends Error {
  override name = "KernelRootRefused";
}

/**
 * CNT-17 (CSR-WO-3000 R1-3): a root's real path, as `resolveReal` gives it; refused where it is the whole file system (a
 * link to `/`, or to a drive's root on Windows, holds the kernel's file systems too), or lies in /proc, /sys or /dev
 * and the root as pinned does not name it there. The pinned spelling is what an operator reviewed: a root that is a link
 * (or lies below one) into the kernel's own file systems would serve every same-user process's environment. A root that
 * names one (a single /proc file a tool reads) is honest and stays.
 */
export function realRoot(root: string): string {
  const real = resolveReal(root);
  if ((process.platform === "win32" ? win32.parse(real).root : "/") === real) {
    throw new KernelRootRefused(`the fs: root ${root} resolves to ${real}, the whole file system, which no root may be (CNT-17)`);
  }
  if (process.platform !== "win32" && KERNEL_FS.some((k) => within(real, k)) && !KERNEL_FS.some((k) => within(root, k))) {
    throw new KernelRootRefused(`the fs: root ${root} resolves to ${real}, in /proc, /sys or /dev, which the pinned root does not name (CNT-17)`);
  }
  return real;
}

let unresolvableCount = 0;
/** A spelling no path or root can match: it starts with NUL, which no real path contains, has no
 *  separator, and is never issued twice, so it is neither equal to nor below anything. */
function unresolvable(): string {
  unresolvableCount += 1;
  return `\u0000unresolvable-${String(unresolvableCount)}`;
}

/**
 * The core's in-process cage. It enforces the declared domain: an undeclared reach throws
 * ContainmentRefusal and never happens. It records every reach, allowed or refused.
 *
 * It is NOT an OS boundary. A handler that calls `fs` or `net` directly bypasses it; the reach
 * harness catches that in tests, and an edition's OS-level Cage stops it in production.
 *
 * Matching rules:
 * - fs: the path must be absolute. It is normalized (so `..` cannot climb out), and its real path
 *   (symlinks, and on Windows junctions, resolved) must also lie under a root, compared with the
 *   roots' real paths. Only a regular file opens.
 * - net: the host is compared by name, lower-cased, never by address. A declared port must match;
 *   an entry without a port allows any port.
 * - svc: the name must be declared exactly.
 */
export class RecordingCage implements Cage {
  readonly #domain: Domain;
  readonly #effects: CageEffects;
  readonly #reached: Reach[] = [];
  /** Round 3 (F117): the appends a native write took short, for dispatch, which fails the call with their rows. */
  readonly #short: ShortWrite[] = [];
  readonly #realRoots: readonly string[];
  readonly #onRefused: ((reach: Reach) => void) | undefined;
  readonly #readOnly: boolean;
  readonly #onService: ((call: ServiceCall) => void) | undefined;
  readonly #onRevoked: ((use: RevokedUse) => void) | undefined;
  #revoked = false;
  /** SYS-14 (item 5): the call's handler has settled; no new operation starts, and those in flight run on. */
  #closing = false;
  /** SYS-14 (item 5): operations started and not yet settled, and who waits for none to be left. */
  #inFlight = 0;
  readonly #idle: (() => void)[] = [];
  #call: object | undefined;
  /** SYS-14 (R7, R8): how to end each file and socket this cage holds for a handler, run when it is revoked. */
  readonly #ends: (() => void)[] = [];

  /** `realRoots`, when given, are the domain's roots already resolved (see recordingCageFactory);
   *  `onRefused` hears every refusal as it happens. `policy` carries the tool's class: a read_only tool's cage opens
   *  files for reading only. `onService` is the call's service-call hook (SYS-9); `onRevoked` hears a use of the cage
   *  or of a handle it gave after RecordingCage.revoke (SYS-14), which no other hook of the call hears. */
  constructor(domain: Domain = EMPTY_DOMAIN, effects: CageEffects = DEFAULT_EFFECTS, realRoots?: readonly string[], onRefused?: (reach: Reach) => void, policy?: CagePolicy, onService?: (call: ServiceCall) => void, onRevoked?: (use: RevokedUse) => void) {
    this.#domain = domain;
    this.#effects = effects;
    this.#realRoots = realRoots ?? domain.fs.map(realRoot);
    this.#onRefused = onRefused;
    this.#readOnly = policy?.capabilityClass === "read_only";
    this.#onService = onService;
    this.#onRevoked = onRevoked;
    freezeOwn(this);
  }

  /** SYS-14 (R1): ends a cage once its call has settled. Every later operation on it, and on everything it gave (a
   *  service unit; since R8 the file and connection objects of #file and #connected), refuses (CageRevoked): no
   *  step starts and nothing is spawned, heard by `onRevoked` alone. Each socket it holds is destroyed now, and each file
   *  closed once no step of it is running (#hold). Dispatch and the reach harness call this for their own cage; on
   *  any other object it does nothing. */
  static revoke(cage: unknown): void {
    if (typeof cage !== "object" || cage === null || !(#revoked in cage) || cage.#revoked) return;
    cage.#revoked = true;
    for (let i = 0; i < cage.#ends.length; i++) {
      try {
        (cage.#ends[i] as () => void)();
      } catch {
        // An end that throws (a handle already closed) leaves the others to end.
      }
    }
  }

  /** SYS-14 (CSR-WO-3004 item 5): the call's handler has settled. From now on an operation on the cage, or on a file,
   *  connection or service handle it gave, is refused as a use after the end (CageRevoked, heard by `onRevoked`), while
   *  the operations already in flight run on to their outcomes. Dispatch calls this for its own cage, then waits for
   *  `settled` within the call's limit, and only then revokes. On any other object it does nothing. */
  static close(cage: unknown): void {
    if (typeof cage === "object" && cage !== null && #closing in cage) cage.#closing = true;
  }

  /** Round 3 (F117): the appends of this cage that a native write took short, in order: none for any other object. A
   *  copy by index (SYS-13). Dispatch reads it once the handler has settled and fails the call on any. */
  static shortWrites(cage: unknown): readonly ShortWrite[] {
    const out: ShortWrite[] = [];
    if (typeof cage !== "object" || cage === null || !(#short in cage)) return out;
    for (let i = 0; i < cage.#short.length; i++) appendOwn(out, cage.#short[i] as ShortWrite);
    return out;
  }

  /** SYS-14 (item 5): settles once no operation of the cage is in flight: at once for any other object, or when none
   *  is. Once the cage is closed no operation starts, so the count only falls. */
  static settled(cage: unknown): Promise<void> {
    if (typeof cage !== "object" || cage === null || !(#inFlight in cage) || cage.#inFlight === 0) return PromiseOwn.resolve();
    const own = cage;
    return new PromiseOwn<void>((resolve) => {
      appendOwn(own.#idle, resolve);
    });
  }

  /** One operation fewer in flight; the waiters hear when none is left. */
  #landed(): void {
    this.#inFlight -= 1;
    if (this.#inFlight !== 0) return;
    for (let i = 0; i < this.#idle.length; i++) (this.#idle[i] as () => void)();
    this.#idle.length = 0;
  }

  /** SYS-14, SYS-15 and item 5: the check at the start of an operation. Refused once revoked, from another call, or once
   *  the call's handler has settled (#closing), each heard by `onRevoked`. A check inside an operation already started
   *  is #live alone, so an operation in flight runs on while dispatch waits for it. */
  #enter(use: RevokedUse): void {
    this.#live(use);
    // belt-and-suspenders: an operation started after the handler settled is refused here; without this it would run
    // until its next check, which the end that follows the wait refuses (measured: the containment and transport suites
    // stay green with it deleted). It keeps the count dispatch waits on falling once the handler has settled.
    if (this.#closing) {
      this.#onRevoked?.(use);
      throw new CageRevoked(use);
    }
  }

  /**
   * SYS-14 (CSR-WO-3004 item 5): one operation of the cage: checked as it starts (#enter), counted in flight until its
   * outcome settles when `waited` (what can land after the end: a file, a directory's read, a service operation), and
   * its outcome refused when it settles after the cage's end, success or failure alike, heard by `onRevoked` once. A
   * refusal the operation made itself (CageRevoked, CageForeign) passes through, already heard.
   */
  #operation<T>(use: RevokedUse, waited: boolean, start: () => Promise<T>): Promise<T> {
    try {
      this.#enter(use);
    } catch (err) {
      return PromiseOwn.reject(handedError(err));
    }
    if (waited) this.#inFlight += 1;
    let running: Promise<T>;
    try {
      running = start();
    } catch (err) {
      running = PromiseOwn.reject(errorOf(err));
    }
    return new PromiseOwn<T>((resolve, reject) => {
      const settle = (answer: () => void, reason?: unknown): void => {
        if (waited) this.#landed();
        if (this.#revoked && !(reason instanceof CageRevoked) && !(reason instanceof CageForeign)) {
          // F109: a hook that throws reaches the handler only as handedError hands it (as the facade's, F108).
          reject(handedError(this.#heard(use) ?? new CageRevoked(use)));
          return;
        }
        answer();
      };
      thenOwn(running, (value) => {
        settle(() => {
          // SYS-22 (round 2): the gate, as the operation's answer is handed.
          if (admitted(value)) resolve(value);
          else reject(handedError(this.#withheld(use)));
        });
      }, (reason) => {
        settle(() => {
          // SYS-21 (R13-2): after the core's own check of it above, as the handler is handed it.
          reject(handedError(reason));
        }, reason);
      });
    });
  }

  /** SYS-14 (R8): the steps of one handle the cage holds behind a facade, and its end. `step` runs one operation:
   *  it checks the call first (#live), and an operation that settles after the cage's end is refused, heard by
   *  `onRevoked` like any use after the end, whatever it would have answered. `shut` closes the handle; `idle` says
   *  whether it must wait until no step is running (a file: a descriptor closed under a step can be reused by the next
   *  open before the step runs, and the step then lands in that other file, measured in FEEDBACK §16) or may run at
   *  once (a socket: its writes run on this thread, and a destroy cancels them). A file's steps also run one at a
   *  time, each checking the call again as it starts, so at the end at most one is running and the rest never start.
   *  The end is added to the cage's ends; one that lands after the cage ended is shut at once and refused.
   *  Round 3 (F118): a file counts operations, not steps. `operation` runs one of the file's methods, whose `part`s are
   *  its steps: it is checked once, when it is called, and is in flight until its last step settles, so the handler's
   *  close and the call's end (dispatch's wait) wait for the whole of it. Each step checks only that the call is live,
   *  so the steps after the cage's revocation (the call's limit) are still refused. */
  #hold(kind: "fs" | "net", shut: () => unknown, idle: boolean): { step: <T>(op: string, run: () => T | Promise<T>) => Promise<T>; operation: <T>(op: string, body: (part: <U>(run: () => U | Promise<U>) => Promise<U>) => Promise<T>) => Promise<T>; close: (op: string) => Promise<void> } {
    let busy = 0;
    let closing = false;
    let started = false;
    let done!: () => void;
    const closed = new PromiseOwn<void>((resolve) => {
      done = resolve;
    });
    const shutWhenIdle = (): void => {
      // belt-and-suspenders: Node's own FileHandle.close also waits for that handle's operations in flight (measured,
      // FEEDBACK §16); the cage issues its close only once its own steps have settled, so the order is its own.
      if (!closing || started || (idle && busy > 0)) return;
      started = true;
      try {
        // SYS-22 (round 2, F114): the close settles with nothing, whatever the shut step settled with: a socket's
        // destroy returns the socket, and a failed file close Node's error.
        thenOwn(PromiseOwn.resolve(shut()), () => done(), () => done());
      } catch {
        done();
      }
    };
    const end = (): void => {
      closing = true;
      shutWhenIdle();
    };
    if (this.#revoked) {
      end();
      this.#live({ kind, op: kind === "fs" ? "open" : "connect" });
    }
    appendOwn(this.#ends, end);
    // One step. `held`: a step of a file's operation, which counted itself as busy and checked the close when it was
    // called (round 3: the operation, not the step, so a close waits for all of it).
    const begin = <T>(op: string, run: () => T | Promise<T>, held: boolean): Promise<T> => {
      let pending: Promise<T>;
      try {
        // A held step was checked as it was asked for and is in flight; a connection's step starts here.
        if (held) this.#live({ kind, op });
        else this.#enter({ kind, op });
        if (!held) {
          if (closing) throw closedError();
          busy += 1;
        }
        try {
          pending = PromiseOwn.resolve(run());
        } catch (err) {
          pending = PromiseOwn.reject(errorOf(err));
        }
      } catch (err) {
        return PromiseOwn.reject(errorOf(err));
      }
      return new PromiseOwn<T>((resolve, reject) => {
        const settle = (answer: () => void): void => {
          if (!held) busy -= 1;
          if (this.#revoked) {
            const use: RevokedUse = { kind, op };
            // F109: a hook that throws is converted, and the handle is still shut below.
            reject(handedError(this.#heard(use) ?? new CageRevoked(use)));
          } else {
            answer();
          }
          if (!held) shutWhenIdle();
        };
        thenOwn(pending, (value) => {
          settle(() => {
            resolve(value);
          });
        }, (reason) => {
          settle(() => {
            reject(errorOf(reason));
          });
        });
      });
    };
    // A file's queue: the settle of the step before, which never rejects.
    let last: Promise<unknown> = PromiseOwn.resolve();
    // One step of a file's operation, after the steps asked for before it.
    const part = <U>(op: string, run: () => U | Promise<U>): Promise<U> => {
      const queued = new PromiseOwn<U>((resolve, reject) => {
        const go = (): void => {
          thenOwn(begin(op, run, true), resolve, (reason) => {
            reject(errorOf(reason));
          });
        };
        thenOwn(last, go, go);
      });
      last = new PromiseOwn<void>((resolve) => {
        thenOwn(queued, () => resolve(), () => resolve());
      });
      return queued;
    };
    const operation = <T>(op: string, body: (part: <U>(run: () => U | Promise<U>) => Promise<U>) => Promise<T>): Promise<T> => {
      // Checked at the call, so a use after the end, or after the handler's own close, is refused then; each of its
      // steps checks again that the call is live as it starts (begin), which refuses the steps left at the cage's end.
      try {
        this.#enter({ kind, op });
        if (closing) throw closedError();
      } catch (err) {
        return PromiseOwn.reject(errorOf(err));
      }
      busy += 1;
      // Item 5, round 3: in flight from when it was called until its last step settles, so dispatch waits for all of it.
      this.#inFlight += 1;
      const finish = (): void => {
        busy -= 1;
        this.#landed();
        shutWhenIdle();
      };
      let running: Promise<T>;
      try {
        running = PromiseOwn.resolve(body((run) => part(op, run)));
      } catch (err) {
        running = PromiseOwn.reject(errorOf(err));
      }
      return new PromiseOwn<T>((resolve, reject) => {
        thenOwn(running, (value) => {
          finish();
          resolve(value);
        }, (reason) => {
          finish();
          reject(errorOf(reason));
        });
      });
    };
    const step = <T>(op: string, run: () => T | Promise<T>): Promise<T> => (idle ? operation(op, (one) => one(run)) : begin(op, run, false));
    const close = (op: string): Promise<void> => {
      try {
        this.#enter({ kind, op });
      } catch (err) {
        return PromiseOwn.reject(errorOf(err));
      }
      end();
      return closed;
    };
    return { step, operation, close };
  }

  /** SYS-15 (R2): binds a cage to the call `token` names (call.ts), once. Every later operation on it, and on every
   *  service handle it gave, from any other call or from outside every call, refuses (CageForeign), heard by
   *  `onRevoked` alone. Dispatch calls this for its own cage; on any other object, or a cage already bound, it does
   *  nothing. */
  static bind(cage: unknown, token: object): void {
    if (typeof cage === "object" && cage !== null && #call in cage) cage.#call ??= token;
  }

  /** SYS-14: throws CageRevoked, heard by `onRevoked`, once the cage is revoked; SYS-15: throws CageForeign, heard by
   *  `onRevoked`, when a bound cage is used from another call. */
  #live(use: RevokedUse): void {
    if (this.#revoked) {
      this.#onRevoked?.(use);
      throw new CageRevoked(use);
    }
    if (this.#call !== undefined && !inCall(this.#call)) {
      const foreign: RevokedUse = { ...use, foreign: true };
      this.#onRevoked?.(foreign);
      throw new CageForeign(foreign);
    }
  }

  /** Round 3 (F117): an append whose one native write took `wrote` of `asked` bytes. Recorded for dispatch, which fails
   *  the call with a row of its own whatever the handler does with the error answered here; the rest is never written. */
  #shortWrite(op: string, wrote: number, asked: number): Error {
    appendOwn(this.#short, plainRecord({ kind: "fs" as const, op, wrote, asked }));
    const err = new Error(`the append was short: ${String(wrote)} of ${String(asked)} bytes were written and the rest was not; the call fails`) as Error & { code: string };
    err.code = "ESHORTWRITE";
    return err;
  }

  /** Tells `onRevoked` of `use`; answers what the hook threw, if it threw (F108, F109: converted by the caller). */
  #heard(use: RevokedUse): unknown {
    try {
      this.#onRevoked?.(use);
    } catch (err) {
      return err;
    }
    return undefined;
  }

  /** SYS-22 (round 2): the refusal a handle's method hands when the gate refuses what it answered (handedCall). */
  #withhold(kind: "fs" | "net", op: string): () => Error {
    return () => this.#withheld({ kind, op }) as Error;
  }

  /** SYS-22 (round 2): the gate refused what `use` answered. Heard by `onRevoked` as withheld, the node's row; answers
   *  the error the handler is handed in its place. */
  #withheld(use: RevokedUse): unknown {
    return this.#heard({ ...use, withheld: true }) ?? new CageWithheld(use);
  }

  #record(reach: Reach): void {
    // Captured at load (SYS-13): the record dispatch reads after the call is never a replaced push or freeze.
    appendOwn(this.#reached, mintedRecord(reach));
    // Item 5: a check that refuses once the cage has ended is a use after the end, the node's cage-revoked row, never a
    // containment-refused row in the call's name written after the call's own row.
    if (!reach.allowed && this.#revoked) {
      const use: RevokedUse = { kind: reach.kind, op: reach.kind === "fs" ? (reach.list === true ? "list" : "open") : reach.kind === "net" ? "connect" : "service" };
      this.#onRevoked?.(use);
      throw new CageRevoked(use);
    }
    if (!reach.allowed) {
      this.#onRefused?.(reach);
      throw new ContainmentRefusal(reach);
    }
  }

  #inside(real: string): boolean {
    return this.#realRoots.some((root) => within(real, root));
  }

  /** A normalized path's reach is inside: its real path is, or (CNT-16) resolution was denied below an ancestor whose
   *  real path is, so the open answers the kernel's permission error, not a containment refusal. */
  #reachesInside(normalized: string, reading: boolean): boolean {
    if (this.#inside(resolveReal(normalized))) return true;
    // Linux's only: there the checks after the open back it (CNT-2, CNT-13); Windows has none (CNT-3). A read only: a
    // write-mode open creates its file before those checks, so a permission changed between could leave one outside.
    if (process.platform !== "linux" || !reading) return false;
    const ancestor = deniedBelow(normalized);
    return ancestor !== undefined && this.#inside(ancestor);
  }

  /**
   * The check before an open, shared by `open` and `replace` so a replace is never judged more weakly
   * than a write-mode open of the same path (CSR-WO-2013 §1.1, CNT-4). It records the reach, allowed or
   * refused, and throws on a refusal. Returns the normalized path and the open flags of an admitted reach.
   */
  #admit(path: string, given: string, again = false): { normalized: string | undefined; flags: number | undefined } {
    // SYS-21 (R13-2): a mode that is an object is recorded as null, so no record holds anything of the handler's.
    const mode = (typeof given === "object" || typeof given === "function" ? null : given) as string;
    const normalized = posix.isAbsolute(path) && !path.includes("\\") && !/^[a-zA-Z]:/.test(path) ? posix.normalize(path) : undefined;
    let leafIsLink = false;
    let leafType: FileType | undefined;
    if (normalized !== undefined) {
      try {
        const st = lstatOwn(normalized);
        leafIsLink = typeOfMode(st.mode) === "symlink";
        leafType = leafIsLink ? undefined : nonRegular(st);
      } catch {
        // Nothing there yet: no link to follow, nothing to wait on.
      }
    }
    // CNT-1 before the open (CSR-WO-2013a R5): on Linux a leaf named "<x> (deleted)" is refused here, before
    // any open, so `open(w)` never truncates it and `replace` refuses what `open` refuses.
    // CSR-WO-2015 §1.3 item 1: judged as deletedSuffix says, so no ignorable code point, case or compatibility form slips one past.
    if (process.platform === "linux" && normalized !== undefined && deletedSuffix(normalized)) this.#record({ kind: "fs", sink: path, mode, allowed: false });
    // On Windows a reserved device name anywhere in the path is a device, never a regular file,
    // whether or not it exists as an entry: refused by name, before any open.
    if (normalized !== undefined && process.platform === "win32" && normalized.split("/").some(isWin32DeviceName)) leafType = "character-device";
    const flags = flagsFor(mode);
    // A plain comparison, not a Set lookup: no mutable built-in stands between a handler and this.
    const modeAllowed = !this.#readOnly || isReadOnlyMode(mode);
    const permitted = normalized !== undefined && flags !== undefined && modeAllowed && !leafIsLink && this.#reachesInside(normalized, isReadOnlyMode(mode));
    // Permitted by the domain but not a regular file: refused before any open, so nothing waits on
    // it, and the record names what it is.
    // CNT-19 (CSR-WO-3006 L1): a retry runs these checks again before its open, recording only a refusal: its allowed
    // reach is the retry's own record.
    if (!again || !permitted || leafType !== undefined) this.#record({ kind: "fs", sink: path, mode, allowed: permitted && leafType === undefined, ...(permitted && leafType !== undefined ? { fileType: leafType } : {}) });
    return { normalized, flags };
  }

  /**
   * Four layers, and one limit.
   * - Before the open: a symlink leaf is refused (lstat), and the path's real path must lie under a
   *   root's real path.
   * - The open itself: on POSIX it carries O_NOFOLLOW, so a symlink swapped into the final path
   *   component between the check and the open is refused by the kernel, atomically. Nothing is
   *   created or truncated through it.
   *   The kernel's refusal (ELOOP, or EMLINK on the BSDs) is recorded as a refused reach, heard by
   *   the audit seam and thrown as a ContainmentRefusal, like any other attempted escape.
   * - After the open (Linux): the descriptor's own name must not be an unlinked one, its real path must
   *   lie under a root, and its dev/ino must be that real path's, or the file is closed and the reach
   *   refused (#heldInside).
   * - Last (CNT-11): a mode that truncates (`w`, `w+`) is opened without O_TRUNC and its descriptor
   *   truncated only once every check above has passed, so a refusal destroys nothing. `wx` and `wx+`
   *   (O_EXCL) carry no O_TRUNC at all: the file is new. A file
   *   the open created (O_CREAT on a name that was absent) is left, empty, where a refusal finds it: it is
   *   never unlinked by a name that may resolve elsewhere (CNT-8's rule).
   *
   * Regular files only (CSR-WO-1006 §1.2): a directory, FIFO, socket or device inside a root is a
   * refused reach naming its type, recorded and heard by the audit seam. The lstat refuses it before
   * any open; the open carries O_NONBLOCK on POSIX, so one swapped in after the check cannot make
   * the open wait (a write open with no reader fails ENXIO, also a refusal); and the descriptor is
   * fstat-ed after the open and closed before the refusal if it is not a regular file.
   *
   * A read_only tool's cage admits mode `r` only; any other mode is a refused reach naming it,
   * even under a declared root. The cage governs the open: a descriptor opened `r` refuses data
   * writes at the OS, but its owner can still change metadata through it (fchmod, futimes, fchown).
   * Stopping that, like the limits below, is the edition OS cage's job (a read-only mount).
   *
   * Further limits, stated: a hard link inside a root to a file outside it is not a symlink, so
   * nothing here sees it, and a tool that may write can write through it. A path whose real path
   * cannot be resolved for a reason other than absence (a symlink loop in an intermediate
   * directory, a real path longer than PATH_MAX) is refused at the check, a false positive that
   * fails closed. A link swapped in and out again before the post-failure lstat leaves an EEXIST
   * unrecorded; nothing escapes, but the attempt goes unrecorded.
   *
   * The limit, stated plainly: O_NOFOLLOW covers the final component only. If an intermediate
   * directory is swapped for a symlink between the check and the open, the open follows it. In a
   * write mode, a file outside the root can then be created (empty) before the post-open check
   * refuses the handle; since CNT-11 an existing one is never truncated, because the open carries no
   * O_TRUNC and the truncate waits for every check. Closing that needs an open resolved beneath a directory (openat2 with
   * RESOLVE_BENEATH), which Node does not expose. It is the edition's OS-level Cage's job, not this
   * in-process one's.
   *
   * On Windows (CSR-WO-1006 §1.3) the check before the open applies: the leaf lstat refuses a
   * symlink or a junction, and the real path, resolved by realpathSync.native through every link and
   * junction on the way, must lie under a root's. So does the regular-file check on the descriptor.
   * The kernel layers do not: there is no O_NOFOLLOW and no post-open path check, so a link swapped
   * in between the check and the open is followed. That race is the edition OS cage's job.
   */
  open(path: string, mode = "r"): Promise<CageFile> {
    return this.#operation({ kind: "fs", op: "open" }, true, async () => {
      const { handle, flags } = await this.#openChecked(path, mode);
      // Round 3 (F117): whether every write of the handle goes to the file's end, from the flags it was opened with.
      return this.#file(handle, (flags & constants.O_APPEND) !== 0);
    });
  }

  /** SYS-14 (R8): the CageFile over a handle this cage opened. The handle never leaves the cage: the facade's methods
   *  close over it and call the methods its own prototype had at the open. readFile and writeFile are the cage's own
   *  loops of single steps, so the call is checked before every read or write. At the cage's end no new step starts;
   *  a step already running settles, its result is refused and heard by `onRevoked`, and the handle is closed then,
   *  never under it. Steps run one at a time, so at most one step lands after the end; a read or a write moves at most
   *  STEP_BYTES, and so does a truncate that grows the file (CSR-WO-3004 item 5); an append is one write of at most
   *  APPEND_BYTES (round 3, F117; `appends`: the handle was opened with O_APPEND). Since item 5 dispatch waits for a
   *  held operation, since round 3 to its last step (F118), within the call's limit, so a step lands after the end
   *  only at the limit. */
  #file(handle: FileHandle, appends: boolean): CageFile {
    const own = handle as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    const [readOp, writeOp, statOp, syncOp, closeOp] = [own["read"], own["write"], own["stat"], own["sync"], own["close"]] as ((...a: unknown[]) => Promise<unknown>)[];
    const { step, operation, close } = this.#hold("fs", () => applyOwn(closeOp as () => Promise<unknown>, handle, []), true);
    type Part = <U>(run: () => U | Promise<U>) => Promise<U>;
    // Each read or write runs as steps of at most STEP_BYTES, so what lands after the end is bounded by the cage, not by
    // the buffer a handler passed. A short read (the file's end) ends a read; a write goes on until all is written.
    // SYS-20 (R13-1): a step is given only the cage's own bytes (CoreBytes): a read reads into a buffer of its own, copied
    // out into the handler's view once it has settled, and a write's bytes were copied in when it was called.
    const readStep = (part: Part, size: number, position: number | null): Promise<{ bytes: CoreBytes; count: number }> =>
      part(async () => {
        const bytes = coreBytes(size);
        const { bytesRead } = await applyOwn(readOp as () => Promise<{ bytesRead: number }>, handle, [bytes, 0, size, position]);
        return { bytes, count: bytesRead };
      });
    const writeStep = (part: Part, bytes: CoreBytes, offset: number, length: number, position: number | null): Promise<number> =>
      part(async () => ((await applyOwn(writeOp as () => Promise<{ bytesWritten: number }>, handle, [bytes, offset, length, position])).bytesWritten));
    const read = async (part: Part, view: Uint8Array, offset: number, length: number, position: number | null): Promise<number> => {
      let done = 0;
      for (;;) {
        const size = length - done < STEP_BYTES ? length - done : STEP_BYTES;
        const { bytes, count } = await readStep(part, size, position === null ? null : position + done);
        copyOut(bytes, count, view, offset + done);
        done += count;
        if (count === 0 || done >= length || count < size) return done;
      }
    };
    const write = async (op: string, part: Part, bytes: CoreBytes, length: number, position: number | null): Promise<number> => {
      // Round 3 (F117): on a file opened for append every write goes to the file's end, so it is one native write, as
      // Node's own handle makes it, and appends from other calls never land inside it. It is bounded before it starts,
      // not by splitting; one the kernel takes short fails the call (#shortWrite), never finished by a second write.
      if (appends) {
        if (length > APPEND_BYTES) throw new RangeError(`an append writes at most ${String(APPEND_BYTES)} bytes at a time (one write, so that appends never interleave)`);
        const n = await writeStep(part, bytes, 0, length, position);
        if (n !== length) throw this.#shortWrite(op, n, length);
        return n;
      }
      let done = 0;
      for (;;) {
        const size = length - done < STEP_BYTES ? length - done : STEP_BYTES;
        const n = await writeStep(part, bytes, done, size, position === null ? null : position + done);
        done += n;
        if (n === 0 || done >= length) return done;
      }
    };
    // SYS-21 (R13-2): every method answers in a promise of its own, with a frozen record or a copy, and rejects only with
    // an error as handedError hands it (handedCall).
    const methods: Record<string, (...a: unknown[]) => Promise<unknown>> = nullObject();
    methods["read"] = handedCall(async (buffer: unknown, offset?: unknown, length?: unknown, position?: unknown) => {
      if (!isUint8ArrayOwn(buffer)) throw new TypeError("read needs a Uint8Array to read into");
      const size = lengthOf(buffer);
      const at = counted(offset, 0, size, "an offset");
      const count = counted(length, size - at, size - at, "a length");
      const where = positioned(position);
      const bytesRead = await operation("read", (part) => read(part, buffer, at, count, where));
      // SYS-22 (round 2): the count alone. The handler holds its view already; handing it back would hand an object the
      // core did not build.
      return plainRecord({ bytesRead });
    }, this.#withhold("fs", "read"));
    methods["write"] = handedCall(async (data: unknown, offsetOrPosition?: unknown, length?: unknown, position?: unknown) => {
      if (typeof data === "string") {
        const bytes = bytesIn(data);
        const where = positioned(offsetOrPosition);
        return plainRecord({ bytesWritten: await operation("write", (part) => write("write", part, bytes, lengthOf(bytes), where)) });
      }
      if (!isUint8ArrayOwn(data)) throw new TypeError("the data must be a Uint8Array or a string");
      const size = lengthOf(data);
      const at = counted(offsetOrPosition ?? undefined, 0, size, "an offset");
      const count = counted(length, size - at, size - at, "a length");
      // Checked first, then copied, before the first await: the bytes written are the view's as the call found them.
      const where = positioned(position);
      const bytes = copyIn(data, at, count);
      return plainRecord({ bytesWritten: await operation("write", (part) => write("write", part, bytes, count, where)) });
    }, this.#withhold("fs", "write"));
    methods["readFile"] = handedCall(async (encoding?: unknown) => {
      if (encoding !== undefined && (typeof encoding !== "string" || !applyOwn(isEncodingOwn, Buffer, [encoding]))) throw new TypeError("readFile takes an encoding name or nothing");
      const chunks: { bytes: CoreBytes; count: number }[] = [];
      let total = 0;
      await operation("readFile", async (part) => {
        for (;;) {
          const chunk = await readStep(part, STEP_BYTES, null);
          if (chunk.count === 0) return;
          appendOwn(chunks, chunk);
          total += chunk.count;
        }
      });
      // A buffer of its own for the handler, zeroed and never pooled, holding a copy of each step's bytes.
      const whole = applyOwn(bufferAllocOwn, Buffer, [total]);
      let at = 0;
      for (let i = 0; i < chunks.length; i++) {
        const { bytes, count } = chunks[i] as { bytes: CoreBytes; count: number };
        applyOwn(typedSetOwn, whole, [windowOf(bytes, 0, count), at]);
        at += count;
      }
      return encoding === undefined ? mintedBytes(whole) : applyOwn(toStringOwn, whole, [encoding]);
    }, this.#withhold("fs", "readFile"));
    methods["writeFile"] = handedCall(async (data: unknown) => {
      const bytes = bytesIn(data);
      await operation("writeFile", (part) => write("writeFile", part, bytes, lengthOf(bytes), null));
    }, this.#withhold("fs", "writeFile"));
    methods["stat"] = handedCall(() => step("stat", async () => statRecord((await applyOwn(statOp as () => Promise<unknown>, handle, [])) as Record<string, unknown>)), this.#withhold("fs", "stat"));
    methods["truncate"] = handedCall(async (length?: unknown) => {
      const to = counted(length, 0, Number.MAX_SAFE_INTEGER, "a length");
      // Item 5 (F101): one synchronous step after its check, so it never lands after the end, and like a write it moves
      // at most STEP_BYTES: a file grows by at most that much past its size.
      await step("truncate", () => {
        const size = fstatSyncOwn(handle.fd).size;
        if (to > size + STEP_BYTES) throw new RangeError(`truncate grows a file by at most ${String(STEP_BYTES)} bytes at a time`);
        ftruncateSyncOwn(handle.fd, to);
      });
    }, this.#withhold("fs", "truncate"));
    methods["sync"] = handedCall(async () => {
      await step("sync", () => applyOwn(syncOp as () => Promise<unknown>, handle, []));
    }, this.#withhold("fs", "sync"));
    methods["close"] = handedCall(() => close("close"), this.#withhold("fs", "close"));
    return mintedRecord(methods) as unknown as CageFile;
  }

  /** `open`'s checks and open, before the facade: `replace` holds its temporary file's handle itself and never gives
   *  it to a handler. */
  async #openChecked(path: string, mode: string, opened?: () => void): Promise<{ handle: FileHandle; flags: number }> {
    this.#live({ kind: "fs", op: "open" });
    const { normalized, flags } = this.#admit(path, mode);
    // CNT-11 (CSR-WO-2016 §1.1): never O_TRUNC in the open itself. The kernel would truncate during the open, before
    // any check below, so a file the checks refuse would already have lost its contents. Truncated at the end instead.
    const truncate = ((flags ?? 0) & constants.O_TRUNC) !== 0;
    // CNT-19 (CSR-WO-3006 L1): retried once on procfs, never for an open that creates.
    // The retry runs #admit's checks before its open again, so the second open is admitted as the first was.
    let tries = 0;
    const attempt = (): Promise<{ handle: FileHandle; held: Held }> => {
      if (tries++ > 0) this.#admit(path, mode, true);
      return this.#openHeld(path, mode, normalized, flags, opened);
    };
    const { handle, held } = ((flags ?? 0) & constants.O_CREAT) !== 0 ? await attempt() : await this.#onceMore(attempt, "open", { kind: "fs", sink: path, mode, allowed: true, retried: true });
    if (held !== "inside") {
      await handle.close();
      this.#record({ kind: "fs", sink: path, mode, allowed: false });
    }
    // CNT-11: every check passed, so the descriptor they examined is truncated now, and only now.
    if (truncate) {
      try {
        // SYS-14, SYS-15 (R9): the open's one destructive step. The cage is live, for this call, again here, and
        // (item 5) Node's own truncate runs synchronously in the same step, so it never starts before the end and lands
        // after it. Refused, the handle is closed, and the use is the node's row. An effect's own truncate (a test's) is
        // awaited.
        this.#live({ kind: "fs", op: "open" });
        if (this.#effects.truncate !== undefined) await this.#effects.truncate(handle);
        else ftruncateSyncOwn(handle.fd, 0);
      } catch (err) {
        await handle.close();
        throw err;
      }
    }
    return { handle, flags: flags ?? constants.O_RDONLY };
  }

  /** CNT-19 (CSR-WO-3006 L1): an attempt (a resolve, an open and every check after it) whose verdict is "moved", a file
   *  on procfs whose device and inode changed between its resolve and its open (pid reuse, or the kernel evicting and
   *  re-creating the inode), is closed and made once more, the cage live again for the call, so every check runs on the
   *  new descriptor. A retry that is inside is recorded as `retried`, an allowed reach; any other verdict, a second
   *  "moved" included, is returned for the caller to refuse. */
  async #onceMore(attempt: () => Promise<{ handle: FileHandle; held: Held }>, op: "open" | "list", retried: Reach): Promise<{ handle: FileHandle; held: Held }> {
    const first = await attempt();
    if (first.held !== "moved") return first;
    await first.handle.close();
    this.#live({ kind: "fs", op });
    const again = await attempt();
    if (again.held === "inside") this.#record(retried);
    return again;
  }

  /** One resolve and open of `#openChecked`'s, with every check after it but #heldInside's verdict, which it returns: a
   *  refusal before that verdict is recorded (and thrown) here, and the descriptor is closed first. `madeOpen` hears
   *  an open that succeeded, before any check after it (CSR-WO-3006 R1: `replace` removes the temporary file it made). */
  async #openHeld(path: string, mode: string, normalized: string | undefined, flags: number | undefined, madeOpen?: () => void): Promise<{ handle: FileHandle; held: Held }> {
    // CNT-20 (CSR-WO-3006 L3): an open that may create judges the directory it would create in first, so nothing is
    // made on a kernel file system that CNT-18 would refuse only after the open.
    if (process.platform === "linux" && ((flags ?? 0) & constants.O_CREAT) !== 0 && !this.#mayCreateAt(normalized ?? path)) this.#record({ kind: "fs", sink: path, mode, allowed: false });
    let handle: FileHandle;
    let before: BeforeOpen | undefined;
    try {
      before = process.platform === "linux" ? beforeOpen(normalized ?? path) : undefined;
      handle = await this.#effects.open(normalized ?? path, (flags ?? constants.O_RDONLY) & ~constants.O_TRUNC);
      madeOpen?.();
    } catch (err) {
      // A link swapped into the leaf after the check: the kernel refused it under O_NOFOLLOW (ELOOP,
      // or EMLINK on the BSDs). With O_CREAT|O_EXCL the kernel answers EEXIST for a link instead,
      // which is also the ordinary answer for an existing file, so that one counts only when a link
      // now sits at the leaf. Either is an attempted escape and is recorded as one; any other open
      // error passes through unchanged.
      const code = (err as { code?: unknown } | null)?.code;
      const noFollow = process.platform !== "win32" && ((flags ?? 0) & constants.O_NOFOLLOW) !== 0;
      const exclusive = ((flags ?? 0) & constants.O_EXCL) !== 0;
      if (noFollow && (code === "ELOOP" || code === "EMLINK" || (code === "EEXIST" && exclusive && linkAt(normalized ?? path)))) {
        this.#record({ kind: "fs", sink: path, mode, allowed: false });
      }
      // Something that is not a regular file, swapped in after the check, and refused by the open
      // itself rather than by the fstat below. ENXIO under O_NONBLOCK: a FIFO opened for writing with
      // no reader, a socket, or a device with nothing behind it. EISDIR: a directory, in a write mode.
      // EEXIST under O_EXCL is also the ordinary answer for an existing regular file, so it counts
      // only when what now sits at the leaf is not one (a link there was recorded just above).
      // Each is a refusal naming the type (CSR-WO-1006 adversarial P6-REC).
      const leaf = normalized ?? path;
      const swapped = code === "ENXIO" || code === "EISDIR" ? typeAt(leaf) : code === "EEXIST" && exclusive && !linkAt(leaf) ? nonRegularAt(leaf) : undefined;
      if (swapped !== undefined) this.#record({ kind: "fs", sink: path, mode, allowed: false, fileType: swapped });
      throw err;
    }
    // The descriptor, not the name: a path swapped for a FIFO or a device between the lstat and the
    // open is caught here, and the descriptor is closed before the refusal.
    let opened: FileType | undefined;
    try {
      opened = nonRegular(await handle.stat());
    } catch {
      opened = "unknown";
    }
    if (opened !== undefined) {
      await handle.close();
      this.#record({ kind: "fs", sink: path, mode, allowed: false, fileType: opened });
    }
    return { handle, held: process.platform === "linux" && typeof handle.fd === "number" ? await this.#heldInside(handle, before) : "inside" };
  }

  /**
   * Linux, after an open: is the file this descriptor holds inside a root, judged by the descriptor and not
   * by the name it was opened under (CSR-WO-2013 §1.2)? Each check refuses on its own:
   * - the kernel's name for the descriptor (`/proc/self/fd/N`) must not end in ` (deleted)`. That is how the
   *   kernel names a file whose last name is gone, so it is a name the file no longer has. A file of that
   *   name, planted in a root, would otherwise resolve inside it. Refused whether or not one exists;
   * - that name's real path must lie under a root's real path;
   * - the descriptor's dev and ino (fstat) must equal those of that real path (lstat), so the name judged is
   *   the file held;
   * - R2-1: on procfs, by the descriptor's file system type and never a path, no name is read. The kernel names a live
   *   descriptor "(deleted)" once another open of the same `/proc/<pid>/net` file, by any process, revalidates its
   *   entry, at any moment, so a name read there can change between two reads of it. The descriptor is judged instead by
   *   its device and inode against `before`, the real path and file resolved before the open, which must be inside;
   * - CNT-18 (R2-2): the file system the descriptor holds (statfs) is not one of the kernel's own, unless a root
   *   holding it names /proc, /sys or /dev, as pinned and by its real path.
   * Anything that cannot be read is refused. On Windows there is no `/proc`, and none of them runs
   * (containment/RULES.md, CNT-3). The verdict is "inside", "outside" (refused), or, on procfs only, "moved": the
   * descriptor's device and inode differ from `before`'s, which its caller may retry once (CNT-19) and otherwise
   * refuses.
   */
  async #heldInside(handle: FileHandle, before: BeforeOpen | undefined): Promise<Held> {
    const link = `/proc/self/fd/${String(handle.fd)}`;
    let type: number;
    let held: { dev: bigint; ino: bigint };
    try {
      held = await handle.stat({ bigint: true });
      type = this.#fsTypeAt(link);
    } catch {
      return "outside";
    }
    let real: string;
    if (type === PROC_SUPER_MAGIC && before !== undefined) {
      if (held.dev !== before.dev || held.ino !== before.ino) return "moved";
      // belt-and-suspenders: backs up the device and inode check above. The kernel's name for the descriptor, read once,
      // is the file resolved before the open, renamed "(deleted)" or not, so no change between two reads matters.
      try {
        const name = readlinkOwn(link);
        if (name !== before.real && name !== `${before.real} (deleted)`) return "outside";
      } catch {
        return "outside";
      }
      real = before.real;
    } else {
      let named: { dev: bigint; ino: bigint };
      try {
        if (readlinkOwn(link).endsWith(" (deleted)")) return "outside";
        real = realpathOwn(link);
        named = lstatOwn(real, { bigint: true });
      } catch {
        return "outside";
      }
      if (held.dev !== named.dev || held.ino !== named.ino) return "outside";
    }
    if (!this.#inside(real)) return "outside";
    return !KERNEL_FS_TYPES.has(type) || this.#kernelRootHolds(real) ? "inside" : "outside";
  }

  /** CNT-20 (CSR-WO-3006 L3): whether a file may be created at `path`, judged as CNT-18 judges a file: its directory,
   *  held by an O_PATH descriptor, is on no kernel file system, or the root holding the file's would-be real path (the
   *  directory's real path and the file's name) names /proc, /sys or /dev. A type that cannot be read refuses. A directory that is not there (or not a directory) is left to the open,
   *  which fails on it as before. CNT-18 still judges the file after its open. */
  #mayCreateAt(path: string): boolean {
    let fd: number;
    try {
      fd = openSyncOwn(posix.dirname(path), O_PATH | constants.O_DIRECTORY);
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      return code === "ENOENT" || code === "ENOTDIR";
    }
    try {
      const link = `/proc/self/fd/${String(fd)}`;
      const type = this.#fsTypeAt(link);
      // The file's would-be real path, not its directory's: a root that names one kernel file (CNT-17) holds the file,
      // not the directory it is in.
      return !KERNEL_FS_TYPES.has(type) || this.#kernelRootHolds(posix.join(realpathOwn(link), posix.basename(path)));
    } catch {
      return false;
    } finally {
      closeSyncOwn(fd);
    }
  }

  /** The file system type of what `link` (`/proc/self/fd/N`) names, by statfs or the effects' stand-in; throws as statfs
   *  does. */
  #fsTypeAt(link: string): number {
    return (this.#effects.fsType === undefined ? statfsOwn(link).type : this.#effects.fsType(link)) >>> 0;
  }

  /** CNT-18: whether a root whose real path holds `real` names /proc, /sys or /dev both as pinned and by its real path:
   *  a root spelled there that resolves elsewhere (`/proc/self/cwd/...`) exempts nothing below it. */
  #kernelRootHolds(real: string): boolean {
    for (let i = 0; i < this.#realRoots.length; i++) {
      const r = this.#realRoots[i];
      const spelled = this.#domain.fs[i];
      if (r !== undefined && spelled !== undefined && within(real, r) && KERNEL_FS.some((k) => within(spelled, k)) && KERNEL_FS.some((k) => within(r, k))) return true;
    }
    return false;
  }

  /**
   * Writes `bytes` as the whole file at `path`, atomically or not at all (CSR-WO-2013 §1.1). Nothing is
   * ever truncated or written in place: a reader sees the old file or the new one, a hard link at `path`
   * keeps its other name's bytes, and two writers each leave one writer's whole bytes.
   * 1. `path` is judged as a write-mode (`w`) open of it is, by the same code (#admit), and recorded as
   *    one: the domain must allow writes there, the leaf must not be a link or a non-regular file, and its
   *    real path must lie inside a root (CNT-4). An existing file must be writable by this process, as
   *    `open(path, "w")` would need (EACCES otherwise), and its permission bits are kept (CNT-10).
   * 2. A temporary file is created in the same directory through this cage's own `open` with mode `wx`
   *    (O_CREAT|O_EXCL, and O_NOFOLLOW on POSIX), under REPLACE_PREFIX and 24 random hex digits, so it
   *    is checked like any open and cannot be an existing file (CNT-5). Every byte is written and synced.
   * 3. Before the rename the temporary file's descriptor is checked again as an open's is: a regular file,
   *    and on Linux #heldInside; and the temporary file's name must still name it. A temporary file moved,
   *    unlinked or swapped after its open is refused before anything is renamed (CNT-6).
   * 4. After the rename (and, on POSIX, a sync of the directory), `path` must name the temporary file's
   *    dev/ino, its real path must lie inside a root, and the file written must have that one name. If
   *    not, the write landed somewhere the cage did not intend: a refusal naming `path` is recorded and
   *    thrown. This is detection after the fact; it undoes nothing (CNT-7).
   * 5. On any failure before the rename, the temporary file is removed, even if closing it fails, unless its
   *    name now resolves outside every root: then it is left where it is (CNT-8).
   */
  replace(path: string, bytes: Uint8Array): Promise<void> {
    // SYS-20 (R13-1): the bytes are copied into the cage's own buffer as the call starts, before any step of it.
    return this.#operation({ kind: "fs", op: "replace" }, true, () => this.#replace(path, bytesIn(bytes)));
  }

  async #replace(path: string, bytes: CoreBytes): Promise<void> {
    this.#live({ kind: "fs", op: "replace" });
    // CNT-9 (CSR-WO-2013a R7): the temporary file goes in `path`'s directory, so that directory must lie in a
    // root. A root that is a single file is refused here, naming `path`, before anything is created, and before
    // #admit records the path, so the refusal is the only reach recorded (CSR-WO-2013c item 5, N7). A path #admit
    // would not normalize is left to it.
    if (posix.isAbsolute(path) && !this.#inside(resolveReal(posix.dirname(posix.normalize(path))))) this.#record({ kind: "fs", sink: path, mode: "w", allowed: false });
    // #admit throws unless the path was normalized, so `?? path` is only `open`'s own spelling of the type.
    const normalized = this.#admit(path, "w").normalized ?? path;
    const mode = modeAt(normalized);
    if (mode !== undefined) accessOwn(normalized, constants.W_OK);
    const temp = `${posix.dirname(normalized)}/${REPLACE_PREFIX}${randomBytes(12).toString("hex")}`;
    // CNT-8, CNT-20 (CSR-WO-3006 R1): a refusal after the temporary file's open succeeded (CNT-18's, of a directory
    // swapped onto a kernel file system between CNT-20's check and the open) removes the file it made, as any failure
    // before the rename does. Its exclusive open made it, so the name is this call's own.
    let made = false;
    let handle: FileHandle;
    try {
      ({ handle } = await this.#openChecked(temp, "wx", () => {
        made = true;
      }));
    } catch (err) {
      if (made && this.#inside(resolveReal(posix.dirname(temp)))) await unlinkFile(temp).catch(() => undefined);
      throw err;
    }
    let renamed = false;
    try {
      if (mode !== undefined && process.platform !== "win32") await handle.chmod(mode);
      await handle.writeFile(bytes);
      await handle.sync();
      if (nonRegular(await handle.stat()) !== undefined || (process.platform === "linux" && (await this.#heldInside(handle, undefined)) !== "inside")) {
        this.#record({ kind: "fs", sink: path, mode: "w", allowed: false });
      }
      if (!(await names(temp, handle))) this.#record({ kind: "fs", sink: path, mode: "w", allowed: false });
      // SYS-14, SYS-15 (R3): the cage is live, for this call, again here, with no await before the rename: a replace
      // still in flight when its call ended (since item 5, at the call's limit) never lands after it. Refused, the
      // temporary file is removed below (nothing was renamed), and the use is the node's row.
      this.#live({ kind: "fs", op: "replace" });
      // CNT-7 (CSR-WO-2013b item 5): a rename the platform refuses with EPERM (on Windows, a rename over a file
      // another handle holds open, as a concurrent reader or writer does) is the cage's refusal naming `path`,
      // not a raw error. Nothing was renamed: the old file is whole, and the temporary file is removed (CNT-8).
      const refusedRename = (err: unknown): never => {
        if ((err as { code?: unknown } | null)?.code === "EPERM") this.#record({ kind: "fs", sink: path, mode: "w", allowed: false });
        throw err;
      };
      // Item 5 (F98): Node's own rename, synchronous, in the same step as the check above, so a rename never starts
      // before the end and lands after it. An effect's own rename (a test's) is awaited.
      if (this.#effects.rename !== undefined) await this.#effects.rename(temp, normalized).catch(refusedRename);
      else {
        try {
          renameSyncOwn(temp, normalized);
        } catch (err) {
          refusedRename(err);
        }
      }
      renamed = true;
      if (process.platform !== "win32") await syncDirectory(posix.dirname(normalized));
      if (!(await names(normalized, handle)) || !this.#inside(resolveReal(normalized))) {
        this.#record({ kind: "fs", sink: path, mode: "w", allowed: false });
      }
      if ((await handle.stat({ bigint: true })).nlink !== 1n) this.#record({ kind: "fs", sink: path, mode: "w", allowed: false });
    } finally {
      try {
        await handle.close();
      } finally {
        // CNT-8 (CSR-WO-2013a R8): where the name's directory resolves is checked first. A temporary file reached
        // only through a directory that now resolves outside every root is never removed by that name; it is
        // left where it lies. The leaf itself is not followed: unlink removes a link, never its target.
        if (!renamed && this.#inside(resolveReal(posix.dirname(temp)))) await unlinkFile(temp).catch(() => undefined);
      }
    }
  }

  connect(host: string, port: number): Promise<CageSocket> {
    // Item 5: not waited for. A connection that lands after the end is destroyed as it lands, and its writes run on the
    // event loop, which a destroy cancels; its outcome after the end is refused like any operation's.
    return this.#operation({ kind: "net", op: "connect" }, false, () => {
      // SYS-21 (R13-2): primitives only, so building the sink runs no code of the handler's.
      if (typeof host !== "string") throw new TypeError("a host is named by a string");
      const at = typeof port === "number" ? port : NaN;
      if (!Number.isInteger(at) || at < 1 || at > 65535) {
        this.#record({ kind: "net", sink: `${host}:${StringOwn(at)}`, allowed: false });
      }
      const name = host.toLowerCase();
      const allowed = this.#domain.hosts.some((h) => h.host === name && (h.port === undefined || h.port === at));
      this.#record({ kind: "net", sink: `${host}:${StringOwn(at)}`, allowed });
      return this.#connected(this.#effects.connect(name, port));
    });
  }

  /** SYS-14 (R8): the CageSocket over the socket a connect made. The socket never leaves the cage; Node's own methods,
   *  read at load, are called on it. It is read in paused mode, and an error on it is kept for the next step rather
   *  than thrown. At the cage's end it is destroyed at once. */
  async #connected(made: Promise<Socket>): Promise<CageSocket> {
    const socket = await made;
    let failure: Error | undefined;
    applyOwn(onOwn, socket, ["error", (err: unknown) => {
      failure ??= errorOf(err);
    }]);
    const { step, close } = this.#hold("net", () => applyOwn(destroySocketOwn, socket, []), false);
    const next = (): Promise<Uint8Array | null> =>
      new PromiseOwn((resolve, reject) => {
        const attempt = (): void => {
          applyOwn(offOwn, socket, ["readable", attempt]);
          applyOwn(offOwn, socket, ["close", attempt]);
          if (failure !== undefined) {
            reject(failure);
            return;
          }
          const chunk = applyOwn(readSocketOwn, socket, []);
          if (chunk !== null) resolve(chunk);
          else if (socket.readableEnded || socket.destroyed) resolve(null);
          else {
            applyOwn(onceOwn, socket, ["readable", attempt]);
            applyOwn(onceOwn, socket, ["close", attempt]);
          }
        };
        attempt();
      });
    const methods: Record<string, (...a: unknown[]) => Promise<unknown>> = nullObject();
    // SYS-20 (R13-1): the socket holds a write's bytes until the kernel takes them, so they are the cage's copy; and a
    // read hands a copy of the chunk, never Node's own. SYS-21: each method as handedCall hands it.
    methods["write"] = handedCall(async (data: unknown) => {
      const bytes = bytesIn(data);
      await step("write", () => new PromiseOwn<void>((resolve, reject) => {
        applyOwn(writeSocketOwn, socket, [bytes, (err?: Error | null) => {
          if (err) reject(err);
          else resolve();
        }]);
      }));
    }, this.#withhold("net", "write"));
    methods["read"] = handedCall(async () => {
      const chunk = await step("read", next);
      if (chunk === null) return null;
      // Round 3 (F119): a Buffer of its own, zeroed and never pooled, as readFile answers, so the two read alike.
      const copy = applyOwn(bufferAllocOwn, Buffer, [lengthOf(chunk)]);
      applyOwn(typedSetOwn, copy, [chunk, 0]);
      return mintedBytes(copy);
    }, this.#withhold("net", "read"));
    methods["end"] = handedCall(() => step("end", () => new PromiseOwn<void>((resolve) => {
      applyOwn(endSocketOwn, socket, [() => {
        resolve();
      }]);
    })), this.#withhold("net", "end"));
    methods["close"] = handedCall(() => close("close"), this.#withhold("net", "close"));
    return mintedRecord(methods) as unknown as CageSocket;
  }

  service(name: string): Promise<unknown> {
    return this.#operation({ kind: "svc", op: "service" }, true, () => {
      // SYS-21 (R13-2): a primitive, so the refusal's message runs no code of the handler's.
      if (typeof name !== "string") throw new TypeError("a service is named by a string");
      // By index and ===, never Array.prototype.includes (SYS-13): an edition may have replaced it.
      this.#record({ kind: "svc", sink: name, allowed: holdsOwn(this.#domain.services, name) });
      // The handle's operations hear this call's hook (SYS-9), are live while this cage is (SYS-14), and are each the
      // cage's operation, counted in flight (item 5).
      return this.#effects.service(name, this.#onService, (op) => this.#live({ kind: "svc", op, unit: name }), (op, start) => this.#operation({ kind: "svc", op, unit: name }, true, start));
    });
  }

  reached(): readonly Reach[] {
    // A copy by index (SYS-13), never a spread through a replaceable iterator.
    const copy: Reach[] = [];
    for (let i = 0; i < this.#reached.length; i++) appendOwn(copy, this.#reached[i] as Reach);
    // SYS-21 (R13-2): frozen, as every record in it. SYS-22 (round 2): through the gate, as every value handed.
    const list = mintedList(copy);
    // belt-and-suspenders: #record mints every record, so the list passes; this refuses one a later change left unminted,
    // as every other path's check does.
    if (!admitted(list)) throw handedError(this.#withheld({ kind: "cage", op: "reached" }));
    return list;
  }

  /**
   * CSR-WO-3003 §4 (RULES.md CNT-13 to CNT-15): the names in a directory, judged as a read-mode open is.
   * - Before (CNT-13): the path is absolute and normalized as #admit normalizes it; the leaf is not a link
   *   (lstat), and is a directory (anything else is refused, naming its type); its real path lies under a
   *   root's. The reach is recorded as `fs` in mode `r`, allowed or refused, so a read_only tool may list.
   * - The read (CNT-14): on Linux the directory is opened with O_DIRECTORY and O_NOFOLLOW, the descriptor is
   *   judged as an open's is (#heldInside: its kernel name inside a root, the same dev/ino), and the names
   *   are read through `/proc/self/fd/N`, so the directory read is the one judged. On Windows (CNT-3's rule)
   *   the directory is read by its path after the check: a link swapped in between is followed, the stated
   *   limit `open` has there.
   * - The bound (CNT-15): more than LIST_MAX_ENTRIES names is a ListTooLarge error, never a truncated list.
   * Names only, sorted by UTF-16 code units; `.` and `..` are never names.
   */
  list(path: string): Promise<readonly string[]> {
    // SYS-14, SYS-15 (R9, item 5): a list that answers or fails once its call has ended is refused, and heard; its
    // outcome is its caller's only while the call is live.
    return this.#operation({ kind: "fs", op: "list" }, true, () => this.#listing(path));
  }

  async #listing(path: string): Promise<readonly string[]> {
    // CNT-13 (R1): trailing slashes go before the final-link check. `l/` would make lstat, and the open below, follow
    // the link l, so a final link spelled with one would be listed through (measured: open and replace refuse it).
    const normalized = posix.isAbsolute(path) && !path.includes("\\") && !/^[a-zA-Z]:/.test(path) ? withoutTrailingSlash(posix.normalize(path)) : undefined;
    let leafIsLink = false;
    let leafType: FileType | undefined;
    if (normalized !== undefined) {
      try {
        const type = typeOfMode(lstatOwn(normalized).mode);
        leafIsLink = type === "symlink";
        leafType = type === "directory" || leafIsLink ? undefined : type;
      } catch {
        // Nothing there: the read below reports it, as an open's does.
      }
    }
    const permitted = normalized !== undefined && !leafIsLink && this.#reachesInside(normalized, true);
    this.#record({ kind: "fs", sink: path, mode: "r", list: true, allowed: permitted && leafType === undefined, ...(permitted && leafType !== undefined ? { fileType: leafType } : {}) });
    const dir = normalized ?? path;
    let held: FileHandle | undefined;
    let from = dir;
    let onProc = false;
    if (process.platform === "linux") {
      const openDir = async (): Promise<{ handle: FileHandle; held: Held }> => {
        const before = beforeOpen(dir);
        let dirHandle: FileHandle;
        try {
          dirHandle = await openFile(dir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        } catch (err) {
          const code = (err as { code?: unknown } | null)?.code;
          // A link or a non-directory swapped in after the check: the kernel refused it, an attempted escape.
          if (code === "ELOOP" || code === "ENOTDIR") this.#record({ kind: "fs", sink: path, mode: "r", list: true, allowed: false, fileType: typeAt(dir) });
          throw err;
        }
        return { handle: dirHandle, held: await this.#heldInside(dirHandle, before) };
      };
      // CNT-19 (CSR-WO-3006 L1): retried once on procfs, as an open is. The checks before the first open are not run
      // again: O_DIRECTORY and O_NOFOLLOW keep the second open from opening a link, a device or a FIFO swapped in, and
      // every check after the open runs on the new descriptor.
      const { handle: dirHandle, held: verdict } = await this.#onceMore(openDir, "list", { kind: "fs", sink: path, mode: "r", list: true, allowed: true, retried: true });
      held = dirHandle;
      if (verdict !== "inside") {
        await dirHandle.close();
        this.#record({ kind: "fs", sink: path, mode: "r", list: true, allowed: false });
      }
      from = `/proc/self/fd/${String(dirHandle.fd)}`;
      try {
        onProc = this.#fsTypeAt(from) === PROC_SUPER_MAGIC;
      } catch {
        // Unreadable: no entry is skipped.
      }
    }
    try {
      // belt-and-suspenders: SYS-14, SYS-15 (R9): checked again before the read, after the directory's open and its
      // checks. The list's answer after the end is refused by its operation's settle (item 5); this keeps a list still
      // in flight then from reading the directory at all. Up to the open the entry's check holds: nothing awaits.
      this.#live({ kind: "fs", op: "list" });
      // CSR-WO-3006 L2 (CNT-15): one entry a read, so on procfs an entry gone before Node could type it (a process
      // that exited) is skipped, not the listing failed (names.ts). Elsewhere such an entry fails the listing as before.
      return mintedList((await listNames(opendirOwn, from, LIST_MAX_ENTRIES, () => new ListTooLarge(path), onProc)).sort());
    } finally {
      await held?.close();
    }
  }
}

Object.freeze(RecordingCage.prototype);
// SYS-14 (R1): the class too, so its static revoke, which dispatch and the reach harness call when a call settles,
// cannot be replaced by tool code (it is a public export).
Object.freeze(RecordingCage);

/** A cage factory for one tool's domain and policy: the roots' real paths are resolved once, here,
 *  not per call. A root that is a symlink is followed once, at registration; the resolved bound
 *  then holds. The policy is required, so a factory cannot forget the tool's class. */
/** What a registered entry holds: a fresh cage per call, hearing refusals, service calls for the audit row (SYS-9), and
 *  any use after it is revoked (SYS-14). */
export type CageFactory = (onRefused?: (reach: Reach) => void, onService?: (call: ServiceCall) => void, onRevoked?: (use: RevokedUse) => void) => Cage;

export function recordingCageFactory(domain: Domain, policy: CagePolicy, effects: CageEffects = DEFAULT_EFFECTS): CageFactory {
  const realRoots = Object.freeze(domain.fs.map(realRoot));
  return (onRefused, onService, onRevoked) => new RecordingCage(domain, effects, realRoots, onRefused, policy, onService, onRevoked);
}

/** The node's default effects with another service effect: the systemd binding's, for a tool whose domain names
 *  units (CSR-WO-3003 §1). */
export function withService(service: CageEffects["service"], base: CageEffects = DEFAULT_EFFECTS): CageEffects {
  return { ...base, service };
}

/** A normalized absolute path without its trailing slashes; the root stays "/" (CNT-13). */
function withoutTrailingSlash(path: string): string {
  let end = path.length;
  while (end > 1 && path[end - 1] === "/") end--;
  return path.slice(0, end);
}

/** The most names `list` returns (CNT-15): past it, a refusal, never a truncated list. */
export const LIST_MAX_ENTRIES = 4096;

/** A directory with more than LIST_MAX_ENTRIES names (CNT-15). */
export class ListTooLarge extends Error {
  override name = "ListTooLarge";
  constructor(path: string) {
    super(`${path} holds more than ${String(LIST_MAX_ENTRIES)} names: the cage lists a directory whole or not at all`);
    freezeOwn(this);
  }
}

/** SYS-21 (R13-2): the cage's error classes, which reach a handler as rejections: each instance frozen as it is made, and
 *  each class frozen with its prototype here, at load, so no handler can change what the core's checks (`instanceof`)
 *  or any other holder of one reads. The lockdown freezes them again with the node's roots (node/RULES.md NODE-3). */
export const CAGE_ERRORS: readonly (abstract new (...a: never[]) => Error)[] = freezeOwn([CageRevoked, CageForeign, CageWithheld, ContainmentRefusal, ListTooLarge]);
for (let i = 0; i < CAGE_ERRORS.length; i++) handedClass(CAGE_ERRORS[i] as abstract new (...a: never[]) => Error);

/**
 * The Cage interface's methods, the one list (CSR-WO-3003 §6, F7): the supply-boundary test's `cage` kind
 * requires exactly these of an edition's class. The type below fails the build if Cage gains or loses a method
 * this list does not, and the test compares the list with RecordingCage's own methods.
 */
export const CAGE_METHODS = Object.freeze(["connect", "list", "open", "reached", "replace", "service"] as const) satisfies readonly (keyof Cage)[];
type CageMethodsCover = Exclude<keyof Cage, (typeof CAGE_METHODS)[number]> extends never ? true : false;
export const CAGE_METHODS_COVER_THE_INTERFACE: CageMethodsCover = true;
