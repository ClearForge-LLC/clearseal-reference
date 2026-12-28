// CSR-WO-3002 part B: the node's side of the per-process cage fixture. The node holds no grant and no polkit rule: it
// connects to the socket systemd listens on for clearseal-cage.socket, and each connection is one caged run of the
// fixed program (program.ts) under clearseal-cage@.service. Nothing here sets a cage setting: they are all in the two
// shipped unit files (packages/host-linux/cage/), and the client refuses to use a cage whose installed units are not
// those files byte for byte, or that a drop-in changes.
//
// This file is test code, under the package's top-level test/ (FEEDBACK §1.1): it needs node:net, node:fs and a fixed
// call to systemctl, which an edition may not import, and the fixture is a test fixture, never served. Its controls are
// a test-code control of the deletion runner (scripts/control-deletion.mjs, TEST_CODE_CONTROLS), each a small exported
// function a row's stub deletes:
// - CAGE-1 judgeSocket: the socket is a socket, the node's own, mode 0600, in a directory only root writes;
// - CAGE-2 judgeUnits: the installed units are the shipped files and nothing overrides or extends the service;
// - CAGE-3 readFrame: a run's result is its completion frame and nothing else; a close without one is a refusal;
// - CAGE-4 exchange's cap and CAGE-5 its timeout: at most CAP_BYTES back, within TIMEOUT_MS;
// - CAGE-6 judgeReadBack: the run's own read-back shows the cage (its own namespaces, NoNewPrivs, a seccomp filter, no
//   capabilities, a uid not the node's), each field matched to a strict pattern before any is judged;
// - CAGE-7 judgeControllers: the host enforces the unit's limits (the memory, pids and cpu controllers);
// - CAGE-8 judgeSocketUnit: the socket on the path is clearseal-cage.socket's, active, listening, one run a connection;
// - CAGE-9 judgeTrust: every path the kernel visits to reach the socket, the units, the launcher and its recorded
//   digest, the interpreter, the program and systemctl is root's, and no directory on the way is writable by others;
// - CAGE-10 judgeInterpreter: the installed interpreter is byte for byte the executable running this client (its
//   /proc/self/exe, the file the kernel runs, not a path name);
// - CAGE-11 judgeSkeleton: the run's root (the unit's RootDirectory) holds only empty directories only root writes;
// - CAGE-12 judgeCorePattern: the host's core_pattern is a file template, not a pipe or a socket (a crash in a run
//   would otherwise reach a program on the host, outside the run's limits and lifetime, fed the run's memory:
//   LimitCORE=0 does not stop it);
// - CAGE-13 judgeArch: the host is x86-64, the one architecture the cage is measured on;
// - CAGE-14 judgeSystemd: the service manager is systemd 259 or later, the release measured (an older one ignores
//   directives it does not know, with a warning, and loads the unit all the same);
// - CAGE-15 judgeHugePages: the host has no huge pages to give, reserved or surplus (a mapping of them needs no file
//   system, and MemoryMax does not bound them);
// - CAGE-16 judgeAccount: the host has no static account or group of the dynamic user's name (systemd would run
//   every run as it);
// - CAGE-17 judgeCiOnly: the host has no set-uid copy of the CI job's probe helper (the job's other units, the open and
//   minus ones, are not checked: the job keeps them installed while every test runs);
// - CAGE-19 judgeTipc: the host has no TIPC protocol module loaded (a run's socketpair(2) would get TIPC sockets);
// - CAGE-20 judgeLauncher (CSR-WO-3005a): the installed launcher's SHA-256 is the digest its install recorded beside it;
//   and judgeLauncherSource (fix round R2): the digest of the launcher.c it was built from, which its install also
//   recorded, is the shipped launcher.c's (a launcher built from an older source gives the same read-back);
// - CAGE-21 judgeFilters and judgeLock (CSR-WO-3005a): the run's read-back shows the launcher's filter, one more than
//   systemd makes (a lower bound), and its own lock attempt answered with the launcher's EPERM, whatever systemd's count.
//   Both are the run's own word: they catch an install that lost the launcher, not a hostile program;
// - CAGE-22 judgeOvercommit (fix round R2): the host does not count memory strictly (vm.overcommit_memory is not 2),
//   where a run's untouched shared mappings would spend the host's commit budget while it is charged almost nothing;
// - CAGE-23 judgeSignalBudget (fix round R2): the host root user's pending-signal limit (PID 1's) holds what
//   MaxConnections runs at once may queue of the ordinary signals the kernel queues past a run's own limit (and
//   still counts against root), with a margin;
// - CAGE-24 judgeHostMemory (fix round R3): the host's MemTotal holds MaxConnections runs at once, each its MemoryMax and
//   the most kernel memory a run was measured to hold uncharged (slab pages each held by one object), the inodes runs
//   may pin by mapping, once (fix round R4), with a margin; and judgeSocketBuffers (fix round R4): the host's
//   net.core.wmem_max and wmem_default are no larger than the figure was measured with; and judgeUsrLayout (fix round
//   R4): no mount below /usr, and the bound links point into it, so the inode term counts every inode a run sees.
// Every refusal is a CageRefusal naming what is missing or wrong, never longer than REFUSAL_MAX; text read from the host
// is quoted and cut short, and a read-back field that does not match its pattern is never echoed.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statfsSync, statSync, type Stats } from "node:fs";
import { connect } from "node:net";
import { userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import process from "node:process";

import { NAMESPACES, SETUID, type Namespace, type ReadBack, type Request } from "./program.ts";

/** Where systemd listens for the cage (clearseal-cage.socket's ListenStream). */
export const CAGE_SOCKET = "/run/clearseal-cage.sock";
/** The shipped units, and where they are installed. */
export const UNITS = Object.freeze([
  Object.freeze({ name: "clearseal-cage.socket", shipped: fileURLToPath(new URL("../../cage/clearseal-cage.socket", import.meta.url)), installed: "/etc/systemd/system/clearseal-cage.socket" }),
  Object.freeze({ name: "clearseal-cage@.service", shipped: fileURLToPath(new URL("../../cage/clearseal-cage@.service", import.meta.url)), installed: "/etc/systemd/system/clearseal-cage@.service" }),
]);
/** The unit's one program (its ExecStart's script), and where it is installed. */
export const PROGRAM = Object.freeze({ shipped: fileURLToPath(new URL("./program.ts", import.meta.url)), installed: "/usr/local/libexec/clearseal-cage/program.ts" });
/** The most a run may send back, and how long it may take. The unit's RuntimeMaxSec is 10 s. */
export const CAP_BYTES = 1 << 20;
export const TIMEOUT_MS = 15_000;

/** CSR-WO-3005a: the unit's ExecStart, in front of the interpreter, and the digest its install recorded beside it. */
export const LAUNCHER = "/usr/local/libexec/clearseal-cage/launcher";
export const LAUNCHER_DIGEST = `${LAUNCHER}.sha256`;
/** Fix round R2: the digest of the source the installed launcher was built from, recorded by its install, and the source shipped. */
export const LAUNCHER_SOURCE_DIGEST = `${LAUNCHER}.c.sha256`;
export const LAUNCHER_SOURCE = fileURLToPath(new URL("../../cage/launcher.c", import.meta.url));
/** Fix round R2, CAGE-23: the most queued signals one run holds counted against the host root user. The kernel queues
 *  an ordinary signal with kill's code past the run's limit, one of each of 28 per process; the kernel's own SIGPIPE
 *  and SIGXFSZ, one each per thread; and the 64 the run's limit allows. Under the unit's TasksMax of 64, at most
 *  28 × 64 + 2 × 64 + 64. CI's runner measured 1599 for 60 processes (the cage job's ordinary-signal shape, which asserts
 *  no run holds more than this). SIGNAL_MARGIN is the margin over MaxConnections runs of it that the host root user's
 *  pending-signal limit must leave. */
export const SIGNALS_PER_RUN = 28 * 64 + 2 * 64 + 64;
export const SIGNAL_MARGIN = 2;
/** Fix rounds R3 and R5, CAGE-24: the most kernel memory one run was shown to hold that is not charged to it, in bytes,
 *  with headroom. A run that fills a slab cache and frees all but one object in each page is refunded the rest while
 *  the pages stay. A measured floor, not a ceiling: the worst order shown (fix round R5, the slab shape's ordered form)
 *  and the figure measured elsewhere (1,096 MB in one run), rounded up; a later, better-ordered fill may pass it. The
 *  cage job asserts no run of its forms exceeds it. HOST_MARGIN is what the host keeps beside MaxConnections runs of
 *  MemoryMax and that. Both are the operator's to confirm. */
export const UNCHARGED_PER_RUN = 1536 * 2 ** 20;
export const HOST_MARGIN = 2 * 2 ** 30;
/** Fix rounds R4 and R5, CAGE-24: what one ext4 inode holds when a run keeps it by a mapping, in bytes (about 1.4 KB
 *  measured, rounded up). The inode was cached already and is charged elsewhere; the run pays only for the mapping. Every
 *  ext4 file system shares one inode cache, so a pinned inode can keep a page whose other inodes are another file
 *  system's (fix round R5): CAGE-24 counts every inode in use on every mounted ext4 file system, once for the host. */
export const INODE_PIN = 2048;
/** Fix round R5, CAGE-24: what one pinned dentry may hold is its whole slab, when reclaim frees the dentries beside it,
 *  which may be any file system's; counted for each inode in use on the file system holding /usr, the most a run can see
 *  and pin. The slab is DENTRY_PIN (a page) on CI's runner; dentryPage gives it for the host. */
export const DENTRY_PIN = 4096;
/** The dentry cache's object size on x86-64 without slab debugging, in bytes. */
export const DENTRY_SIZE = 192;
/** Fix round R5, CAGE-24: the dentry cache's slab size on this host, in bytes, as SLUB chooses it (calculate_order): the
 *  smallest order, up to 3, whose slab holds 4 × (fls(possible CPUs) + 1) objects of DENTRY_SIZE, from the kernel's
 *  possible-CPU list (its /sys/devices/system/cpu/possible) and command line (its /proc/cmdline, readOr's "absent" when
 *  one cannot be read). The slab's own order is root's to read; a command line that sets the slab order, its object
 *  count or slab debugging (which grows the object) is refused, as is a list that does not parse. */
export function dentryPage(possible: string, cmdline: string): number | string {
  const cpus = /^0(?:-(\d{1,5}))?\n?$/.exec(possible);
  if (cpus === null || cmdline === "absent") return "the host's possible CPUs or kernel command line could not be read: the dentry cache's slab size follows them";
  const set = /(?:^|\s)(sl[au]b_(?:min_order|max_order|min_objects|debug))(?:[=\s]|$)/.exec(cmdline);
  if (set !== null) return `the kernel command line sets ${String(set[1])}: the dentry cache's slab size is not the one CAGE-24 computes`;
  const n = Number(cpus[1] ?? 0) + 1;
  const want = 4 * (32 - Math.clz32(n) + 1);
  let order = 0;
  while (order < 3 && Math.floor((DENTRY_PIN << order) / DENTRY_SIZE) < want) order++;
  return DENTRY_PIN << order;
}
/** The file system types that share ext4's inode cache, by their mount table names (ext2 and ext3 are ext4's driver). */
export const EXT4_TYPES: readonly string[] = ["ext4", "ext3", "ext2"];
/** Fix round R4, CAGE-24: the host's net.core.wmem_max that UNCHARGED_PER_RUN was measured with. A run's socket
 *  buffers grow with it, and with them what it may hold uncharged. */
export const WMEM_MAX_MEASURED = 4 * 2 ** 20;
/** Fix round R4: the file system types INODE_PIN was measured on, by statfs magic: ext4 (CI's runner). */
export const INODE_PIN_TYPES: readonly number[] = [0xef53];
/** The paths the service binds beside /usr (its BindReadOnlyPaths=), each a link into /usr on a merged-/usr host. */
export const USR_LINKS = ["/bin", "/sbin", "/lib", "/lib32", "/lib64"] as const;
/** How many seccomp filters systemd 259 gives a run of the shipped unit without the launcher: 31, measured on CI's
 *  runner (systemd 259.9, the launcher-deleted row). A run under the launcher has one more. Another systemd release
 *  may make more or fewer, and the cage job measures it again. */
export const SECCOMP_FILTERS_SYSTEMD = 31;

/** The longest a refusal's message may be. */
export const REFUSAL_MAX = 4096;
export class CageRefusal extends Error {
  override readonly name = "CageRefusal";
  constructor(message: string) {
    super(message.length > REFUSAL_MAX ? `${message.slice(0, REFUSAL_MAX - 12)} (cut short)` : message);
  }
}
/** Text read from the host, quoted (control characters escaped) and at most 120 characters. */
const shown = (v: string): string => JSON.stringify(v.length > 120 ? `${v.slice(0, 120)}...` : v);

/** A socket's identity as lstat gives it, and its directory's. */
export interface SocketFacts {
  socket: Pick<Stats, "uid" | "mode"> & { isSocket: boolean } | "absent";
  dir: Pick<Stats, "uid" | "mode"> & { isDirectory: boolean };
}

/** CAGE-1: the node's own socket, and nobody else's. Returns what is wrong; empty means it holds. */
export function judgeSocket(facts: SocketFacts, uid: number): string[] {
  const out: string[] = [];
  if (facts.socket === "absent") return [`the cage's socket ${CAGE_SOCKET} is absent: clearseal-cage.socket is not installed or not started`];
  if (!facts.socket.isSocket) out.push(`${CAGE_SOCKET} is not a socket`);
  if (facts.socket.uid !== uid) out.push(`${CAGE_SOCKET} is owned by uid ${String(facts.socket.uid)}, not the node's (${String(uid)}): the socket unit's SocketUser drop-in is missing or names another user`);
  if ((facts.socket.mode & 0o777) !== 0o600) out.push(`${CAGE_SOCKET} has mode ${(facts.socket.mode & 0o777).toString(8)}, not 600`);
  if (!facts.dir.isDirectory || facts.dir.uid !== 0 || (facts.dir.mode & 0o022) !== 0) out.push(`the socket's directory is not a directory only root may write`);
  return out;
}

/** What systemd says it loaded for each unit: `systemctl show -p FragmentPath,DropInPaths,LoadState`. */
export interface UnitFacts {
  name: string;
  installedText: string; // "absent" when not installed
  shippedText: string;
  fragmentPath: string;
  dropInPaths: string;
  loadState: string;
  needDaemonReload: string;
}

/** An installed file the cage runs (the interpreter, the program, their directory), as lstat gives it. */
export interface InstalledFile { path: string; isLink: boolean; uid: number; mode: number }

/** The socket unit may carry exactly one drop-in, the install's SocketUser=. */
const SOCKET_DROP_IN = "/etc/systemd/system/clearseal-cage.socket.d/user.conf";

/** CAGE-2: the installed units are the shipped files, loaded from where they were installed, and nothing else changes
 *  them. Returns what is wrong; empty means it holds. */
export function judgeUnits(units: readonly UnitFacts[], installedPath: (name: string) => string, user: string, socketDropIn: string, files: readonly InstalledFile[] = []): string[] {
  const out: string[] = [];
  for (const u of units) {
    if (u.installedText === "absent") { out.push(`${u.name} is not installed (expected at ${installedPath(u.name)})`); continue; }
    if (u.installedText !== u.shippedText) out.push(`the installed ${u.name} differs from the shipped file: the cage's settings are the shipped ones only`);
    if (u.loadState !== "loaded") out.push(`${u.name} is not loaded (LoadState=${shown(u.loadState)})`);
    if (u.needDaemonReload !== "no") out.push(`${u.name} changed on disk since the service manager loaded it (NeedDaemonReload=${shown(u.needDaemonReload)})`);
    if (u.fragmentPath !== installedPath(u.name)) out.push(`${u.name} is loaded from ${u.fragmentPath === "" ? "nowhere" : shown(u.fragmentPath)}, not ${installedPath(u.name)}`);
    const dropIns = u.dropInPaths.split(/\s+/).filter((p) => p !== "");
    const allowed = u.name.endsWith(".socket") ? [SOCKET_DROP_IN] : [];
    for (const p of dropIns) if (!allowed.includes(p)) out.push(`${u.name} has a drop-in, ${shown(p)}: nothing may change the cage's settings`);
  }
  for (const f of files) if (f.isLink || f.uid !== 0 || (f.mode & 0o022) !== 0) out.push(`${f.path} is not root's alone (a link, another owner, or writable by others)`);
  if (socketDropIn !== `[Socket]\nSocketUser=${user}\n`) out.push(`the socket's drop-in ${SOCKET_DROP_IN} is not exactly SocketUser=${user}`);
  return out;
}

/** CAGE-7: the cgroup controllers the unit's limits need, which the host must enforce. */
export const CONTROLLERS = Object.freeze(["memory", "pids", "cpu"]);
/** CAGE-7: the host's cgroup.controllers holds every controller the unit's limits need, and the host accounts swap
 *  (system.slice has a memory.swap.max: without it MemorySwapMax does nothing). Returns what is wrong. */
export function judgeControllers(text: string, swapAccounted: boolean): string[] {
  const have = text.trim().split(/\s+/);
  const missing = CONTROLLERS.filter((c) => !have.includes(c));
  const out = missing.length === 0 ? [] : [`the host's cgroup has no ${missing.join(", ")} controller: the unit's MemoryMax, MemorySwapMax, TasksMax and CPUQuota would do nothing`];
  if (!swapAccounted) out.push("the host does not account swap (no memory.swap.max): the unit's MemorySwapMax would do nothing");
  return out;
}

/** What systemd says of clearseal-cage.socket: `systemctl show -p ActiveState,SubState,Listen,Accept`. */
export interface SocketUnitFacts { activeState: string; subState: string; listen: string; accept: string; listeners: number }
/** CAGE-8: the socket on CAGE_SOCKET is clearseal-cage.socket's own, listening, one run a connection. Returns what is
 *  wrong; empty means it holds. */
export function judgeSocketUnit(f: SocketUnitFacts): string[] {
  const out: string[] = [];
  if (f.activeState !== "active" || f.subState !== "listening") out.push(`clearseal-cage.socket is not active and listening (${shown(f.activeState)}, ${shown(f.subState)}): what listens on ${CAGE_SOCKET} is not the cage`);
  if (f.listen !== `${CAGE_SOCKET} (Stream)`) out.push(`clearseal-cage.socket does not listen on exactly ${CAGE_SOCKET} (Listen=${shown(f.listen)})`);
  if (f.accept !== "yes") out.push(`clearseal-cage.socket does not start one run a connection (Accept=${shown(f.accept)})`);
  if (f.listeners !== 1) out.push(`${String(f.listeners)} sockets listen on ${CAGE_SOCKET}, not one: another unit may have taken the path over`);
  return out;
}

/** CAGE-9: every path the kernel visits on the way to a file the cage depends on is root's, and none but a link is
 *  writable by group or others (a link's own mode is meaningless). Returns what is wrong; empty means it holds. */
export function judgeTrust(visited: readonly InstalledFile[]): string[] {
  const out: string[] = [];
  for (const f of visited) if (f.uid !== 0 || (!f.isLink && (f.mode & 0o022) !== 0)) out.push(`${shown(f.path)} is ${f.uid < 0 ? "absent" : "not root's alone (another owner, or writable by others)"}: the cage depends on it`);
  return out;
}

/** One huge-page size of the host's (a directory of /sys/kernel/mm/hugepages) and its two counts as read. */
export interface HugePageSize { name: string; nr: string; overcommit: string }
/** CAGE-15: every huge-page size has nr_hugepages and nr_overcommit_hugepages 0; "unreadable" when the sizes cannot be
 *  listed. With no sizes directory (`absent`: /proc/filesystems as read), the host passes only if its kernel lists no
 *  hugetlbfs: a node whose view hides /sys/kernel must not pass a host that has huge pages. */
export function judgeHugePages(sizes: HugePageSize[] | "unreadable" | { absent: string }): string[] {
  if (!Array.isArray(sizes) && sizes !== "unreadable") sizes = /^nodev\s/m.test(sizes.absent) && !/\shugetlbfs$/m.test(sizes.absent) ? [] : "unreadable";
  if (sizes === "unreadable") return ["the host's huge-page sizes cannot be read: huge pages a run could take outside its memory limit cannot be ruled out"];
  return sizes.flatMap((z) => (["nr", "overcommit"] as const).filter((k) => !/^0\n?$/.test(z[k])).map((k) => `the host gives huge pages of ${shown(z.name)} (${k === "nr" ? "nr_hugepages" : "nr_overcommit_hugepages"} ${shown(z[k].trim())}): a run could take them outside its memory limit; set it to 0`));
}

/** The dynamic user's name: the unit's name before the "@" (systemd's rule without User=). */
export const DYNAMIC_USER = "clearseal-cage";
/** systemd's range for dynamic users. */
const DYNAMIC_UIDS = [61184, 65519] as const;
/** The host's account entry for a name: getent passwd's line, "none", or "unknown" when the lookup failed. */
export type Account = { line: string } | "none" | "unknown";
/** CAGE-16: the host has no account named DYNAMIC_USER, or only the dynamic user itself (while a run holds it). */
export function judgeAccount(user: Account, group: Account): string[] {
  const out: string[] = [];
  for (const [db, a] of [["account", user], ["group", group]] as const) {
    if (a === "none") continue;
    if (a === "unknown") { out.push(`the host's ${db} database cannot be read: a static ${db} named ${DYNAMIC_USER} cannot be ruled out`); continue; }
    const f = a.line.split(":");
    const id = /^\d+$/.test(f[2] ?? "") ? Number(f[2]) : Number.NaN;
    // systemd's own entry for a dynamic user, while a run holds it: an id in its range, and (for the account) its name.
    const dynamic = id >= DYNAMIC_UIDS[0] && id <= DYNAMIC_UIDS[1] && (db === "group" || f[4] === "Dynamic User");
    // Measured: a static account is what systemd runs every run as; a lone static group makes it start none.
    if (!dynamic) out.push(`the host has a static ${db} named ${DYNAMIC_USER} (id ${shown(f[2] ?? "")}): ${db === "account" ? "systemd would run every run as it, not as a dynamic user" : "systemd starts no run while the name exists"}`);
  }
  return out;
}

/** CAGE-19: the TIPC protocol module is not loaded on the host. A check here does not stop a later load: blocking
 *  unused protocol modules is an install requirement for -3001. */
export function judgeTipc(loaded: boolean | "unreadable"): string[] {
  if (loaded === "unreadable") return ["the host's protocol list (/proc/net/protocols) cannot be read: a loaded TIPC module cannot be ruled out"];
  return loaded ? ["the host has the TIPC protocol module loaded (/sys/module/tipc): a run's socketpair(2), which the address-family filter does not see, would get working TIPC sockets; unload it and block it at install"] : [];
}

/** CAGE-17: the CI job's set-uid probe copy is not on the host (the paths of it that exist). */
export function judgeCiOnly(present: string[]): string[] {
  return present.map((p) => `the host has ${shown(p)}, a file of the fixture's CI measurement only (a set-uid root program): remove it`);
}

/** CAGE-10: the installed interpreter is byte for byte the node running this client (their SHA-256). */
export function judgeInterpreter(installed: string, running: string): string[] {
  return installed !== "" && installed === running ? [] : ["the installed interpreter /usr/local/libexec/clearseal-cage/node is absent or not the node running this client"];
}

/** CAGE-12: the host's kernel.core_pattern (null when it cannot be read) is a file template: the kernel hands a dump
 *  to a program for a pattern that starts with |, and to a socket for one that starts with @. Returns what is wrong. */
export function judgeCorePattern(pattern: string | null): string[] {
  if (pattern === null) return ["the host's kernel.core_pattern cannot be read: a pattern that hands core dumps to a program or a socket cannot be ruled out"];
  return pattern.startsWith("|") || pattern.startsWith("@") ? ["the host's kernel.core_pattern hands core dumps to a program or a socket: a crash in a run would reach it on the host, outside the cage; set a pattern that is a file template"] : [];
}

/** The systemd release the cage is measured on, and the oldest it accepts. */
export const SYSTEMD_MEASURED = 259;
/** CAGE-14: the service manager's Version (systemctl show --property=Version) is SYSTEMD_MEASURED or later. */
export function judgeSystemd(version: string): string[] {
  const major = /^(\d+)(?:[.~-]|$)/.exec(version)?.[1];
  return major !== undefined && Number(major) >= SYSTEMD_MEASURED ? [] : [`the service manager is systemd ${shown(version)}, not ${String(SYSTEMD_MEASURED)} or later: an older one ignores directives of the unit's it does not know`];
}

/** CAGE-13: the host is x86-64 (process.arch x64): the unit's restrictions are measured there only, and some are
 *  partial on other architectures. Returns what is wrong. */
export function judgeArch(arch: string): string[] {
  return arch === "x64" ? [] : [`the host's architecture is ${shown(arch)}, not x86-64: the cage is measured on x86-64 only`];
}

/** The run's root: an empty directory, which the unit's RootDirectory names. */
export const ROOT_SKELETON = "/usr/local/lib/clearseal-cage-root";
/** One entry under the root, as lstat gives it; `readable` is false for a directory the node cannot list. */
export interface SkeletonEntry { name: string; isDirectory: boolean; uid: number; mode: number; readable: boolean }
/** CAGE-11: the run's root holds directories only root may write (the mount points systemd makes there) and nothing
 *  else, at any depth: no file, link, socket, FIFO or device, so nothing of the host's is inside but what the unit
 *  binds there. A directory the node cannot list is refused, since what it holds cannot be seen. Returns what is wrong;
 *  empty means it holds. */
export function judgeSkeleton(entries: readonly SkeletonEntry[]): string[] {
  const out: string[] = [];
  for (const e of entries) if (!e.isDirectory || e.uid !== 0 || (e.mode & 0o022) !== 0 || !e.readable) out.push(`the run's root ${ROOT_SKELETON} holds ${shown(e.name)}, not a directory only root may write that the node can list: what is in the root is in every run`);
  return out;
}

/** Every entry under `dir`, at most `depth` levels down, as lstat gives it. */
export function skeleton(dir: string, list: (p: string) => string[] = (p) => readdirSync(p), depth = 4, prefix = ""): SkeletonEntry[] {
  let names: string[];
  try {
    names = list(dir);
  } catch (e) {
    // An absent root is refused by the path walk; one the node cannot list is refused here.
    return prefix === "" && (e as NodeJS.ErrnoException).code !== "ENOENT" ? [{ name: ".", isDirectory: true, uid: -1, mode: 0, readable: false }] : [];
  }
  return names.flatMap((n): SkeletonEntry[] => {
    const name = `${prefix}${n}`;
    const st = lstatSync(`${dir}/${n}`);
    if (!st.isDirectory()) return [{ name, isDirectory: false, uid: st.uid, mode: st.mode, readable: false }];
    let readable = true;
    try { list(`${dir}/${n}`); } catch { readable = false; }
    const here: SkeletonEntry = { name, isDirectory: true, uid: st.uid, mode: st.mode, readable: readable && depth > 0 };
    return [here, ...(readable && depth > 0 ? skeleton(`${dir}/${n}`, list, depth - 1, `${name}/`) : [])];
  });
}

/** Every path the kernel visits resolving an absolute `path`: each directory, each link (followed as the kernel follows
 *  it, a `..` after a link going up from where the link led), and the file, as lstat gives them. An absent component
 *  ends the walk with uid -1. */
export function visited(path: string, stat: (p: string) => Pick<Stats, "uid" | "mode"> & { isSymbolicLink(): boolean } = lstatSync, readlink: (p: string) => string = readlinkSync): InstalledFile[] {
  const parts = (p: string): string[] => p.split("/").filter((c) => c !== "" && c !== ".");
  const out: InstalledFile[] = [];
  const root = stat("/");
  out.push({ path: "/", isLink: false, uid: root.uid, mode: root.mode });
  let todo = parts(path);
  let real: string[] = [];
  let links = 0;
  while (todo.length > 0) {
    const c = todo.shift() ?? "";
    if (c === "..") { real.pop(); continue; }
    const p = `/${[...real, c].join("/")}`;
    let st: ReturnType<typeof stat>;
    try {
      st = stat(p);
    } catch {
      out.push({ path: p, isLink: false, uid: -1, mode: 0o777 });
      return out;
    }
    out.push({ path: p, isLink: st.isSymbolicLink(), uid: st.uid, mode: st.mode });
    if (!st.isSymbolicLink()) { real.push(c); continue; }
    if (++links > 16) { out.push({ path: `${p} (more than 16 links)`, isLink: false, uid: -1, mode: 0o777 }); return out; }
    const target = readlink(p);
    if (target.startsWith("/")) real = [];
    todo = [...parts(target), ...todo];
  }
  return out;
}

/** CAGE-3: the result of a run is its completion frame: one JSON line, `done: true`, and nothing after it. */
export function readFrame(bytes: Buffer): { readBack: ReadBack; report: Record<string, unknown> } {
  const text = bytes.toString("utf8");
  const end = text.indexOf("\n");
  if (end < 0) throw new CageRefusal(text.length === 0 ? "the run closed without its completion frame: it did not run, or died before it finished" : "the run's completion frame was cut short");
  if (end !== text.length - 1) throw new CageRefusal("the run sent something after its completion frame");
  let frame: unknown;
  try {
    frame = JSON.parse(text.slice(0, end));
  } catch {
    throw new CageRefusal("the run's completion frame is not JSON");
  }
  const f = frame as { done?: unknown; readBack?: unknown; report?: unknown } | null;
  if (f === null || typeof f !== "object" || f.done !== true || typeof f.readBack !== "object" || f.readBack === null || typeof f.report !== "object" || f.report === null) throw new CageRefusal("the run's last line is not a completion frame");
  return { readBack: f.readBack as ReadBack, report: f.report as Record<string, unknown> };
}

/** CAGE-6: the run was caged, by its own read-back. Returns what is wrong; empty means it holds. */
export function judgeReadBack(rb: ReadBack, uid: number): string[] {
  const shape = rb as Partial<Record<keyof ReadBack, unknown>> | null;
  const ns = shape?.namespaces as Record<string, unknown> | null | undefined;
  const matches = (v: unknown, re: RegExp): boolean => typeof v === "string" && re.test(v);
  // Every field matches its pattern before any is judged, and one that does not is never echoed.
  if (typeof ns !== "object" || ns === null || NAMESPACES.some((k) => !matches(ns[k], /^(?:own|host|unreadable)$/)) || !matches(shape?.noNewPrivs, /^[01]$/) || !matches(shape?.seccomp, /^[0-2]$/) || !matches(shape?.capBnd, /^[0-9a-f]{1,16}$/) || !Number.isSafeInteger(shape?.uid)) return ["the run's read-back is not well formed"];
  const out: string[] = [];
  for (const k of NAMESPACES) if (rb.namespaces[k] !== "own") out.push(`the run had the host's ${k} namespace (${rb.namespaces[k]})`);
  if (rb.noNewPrivs !== "1") out.push(`the run had NoNewPrivs ${rb.noNewPrivs}`);
  if (rb.seccomp !== "2") out.push(`the run had no seccomp filter (Seccomp ${rb.seccomp})`);
  if (!/^0+$/.test(rb.capBnd)) out.push(`the run had a capability bounding set (${rb.capBnd})`);
  if (rb.uid === uid || rb.uid < DYNAMIC_UIDS[0] || rb.uid > DYNAMIC_UIDS[1]) out.push(`the run's uid was ${String(rb.uid)}, not one of its own (a dynamic user's, ${String(DYNAMIC_UIDS[0])} to ${String(DYNAMIC_UIDS[1])})`);
  return out;
}

/** CAGE-4 and CAGE-5: send one request line, read what comes back until the run closes, at most CAP_BYTES, within
 *  TIMEOUT_MS. A cap or a timeout is a refusal, and the connection is destroyed. */
export function exchange(socketPath: string, line: string, limits: { capBytes: number; timeoutMs: number } = { capBytes: CAP_BYTES, timeoutMs: TIMEOUT_MS }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const s = connect(socketPath);
    const finish = (f: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      s.destroy();
      f();
    };
    const timer = setTimeout(() => finish(() => reject(new CageRefusal(`the run did not finish within ${String(limits.timeoutMs)} ms`))), limits.timeoutMs);
    s.on("data", (d: Buffer) => {
      size += d.length;
      if (size > limits.capBytes) { finish(() => reject(new CageRefusal(`the run sent more than ${String(limits.capBytes)} bytes`))); return; }
      chunks.push(d);
    });
    s.on("error", (e: NodeJS.ErrnoException) => finish(() => reject(new CageRefusal(`the cage's socket refused the connection (${e.code ?? e.message})`))));
    s.on("end", () => finish(() => resolve(Buffer.concat(chunks))));
    s.write(`${line}\n`);
  });
}

/** CAGE-20: the installed launcher's SHA-256 (empty when it cannot be read) is the digest the install recorded beside
 *  it (the file's text, one lower-case hex digest and an optional line end). */
export function judgeLauncher(installed: string, recorded: string): string[] {
  const want = /^([0-9a-f]{64})\n?$/.exec(recorded)?.[1];
  return installed !== "" && want !== undefined && installed === want ? [] : [`the installed launcher ${LAUNCHER} is absent, or its digest is not the one its install recorded in ${LAUNCHER_DIGEST}`];
}

/** CAGE-21: the run's own count of seccomp filters (its read-back's Seccomp_filters) is at least systemd's and the
 *  launcher's one: fewer means the unit ran the program without the launcher, or the launcher installed nothing. A
 *  value that does not match its strict pattern is never echoed. */
export function judgeFilters(seccompFilters: unknown): string[] {
  if (typeof seccompFilters !== "string" || !/^\d{1,3}$/.test(seccompFilters)) return ["the run's read-back has no well-formed seccomp filter count"];
  const min = SECCOMP_FILTERS_SYSTEMD + 1;
  return Number(seccompFilters) >= min ? [] : [`the run had ${seccompFilters} seccomp filters, not the ${String(min)} or more the launcher's makes (systemd's ${String(SECCOMP_FILTERS_SYSTEMD)} and its one)`];
}

/** The host's namespaces, which the run compares its own to. */
export function hostNamespaces(): Record<Namespace, string> {
  const ns = {} as Record<Namespace, string>;
  for (const k of NAMESPACES) ns[k] = readlinkSync(`/proc/self/ns/${k}`);
  return ns;
}

const lstatOr = (p: string): Stats | "absent" => {
  try {
    return lstatSync(p);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "absent";
    throw e;
  }
};
const readOr = (p: string): string => {
  try {
    return readFileSync(p, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "absent";
    throw e;
  }
};
/** The one program the client runs, at its fixed path, with a fixed vector: systemctl's view of a unit. */
const show = (unit: string, properties = "FragmentPath,DropInPaths,LoadState,NeedDaemonReload"): Record<string, string> => {
  // An empty unit is the service manager itself.
  const text = execFileSync("/usr/bin/systemctl", ["show", `--property=${properties}`, ...(unit === "" ? [] : ["--", unit])], { encoding: "utf8", env: { LANG: "C" }, timeout: 10_000 });
  return Object.fromEntries(text.split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
};

/** Every check before a run, against this host. Throws a CageRefusal naming everything wrong. */
export function preflight(): void {
  asRefusal(checkHost);
}

/** Runs `check`; an error it throws that is not a refusal, a program that failed or a file that vanished, becomes a
 *  refusal too: bounded, naming the error's code only, never its text. */
export function asRefusal(check: () => void): void {
  try {
    check();
  } catch (e) {
    if (e instanceof CageRefusal) throw e;
    const code = (e as NodeJS.ErrnoException | null)?.code;
    throw new CageRefusal(`the cage is not available: its checks could not read the host's state${typeof code === "string" ? ` (${shown(code)})` : ""}`);
  }
}

/** The host's huge-page sizes and their counts, or "unreadable". */
function hugePageSizes(): HugePageSize[] | "unreadable" | { absent: string } {
  const dir = "/sys/kernel/mm/hugepages";
  let names: string[];
  try { names = readdirSync(dir); } catch (e) { return (e as NodeJS.ErrnoException).code === "ENOENT" ? { absent: readOr("/proc/filesystems") } : "unreadable"; }
  if (names.length === 0) return { absent: readOr("/proc/filesystems") };
  return names.map((name) => ({ name, nr: readOr(`${dir}/${name}/nr_hugepages`), overcommit: readOr(`${dir}/${name}/nr_overcommit_hugepages`) }));
}

/** getent passwd's entry for `name` (exit 2: there is none). */
function account(db: "passwd" | "group", name: string): Account {
  try {
    return { line: execFileSync("/usr/bin/getent", [db, "--", name], { encoding: "utf8", env: { LANG: "C" }, timeout: 10_000 }).trim() };
  } catch (e) {
    return (e as { status?: unknown }).status === 2 ? "none" : "unknown";
  }
}

/** The listening Unix sockets bound to `path`, from /proc/net/unix (state 01, flags __SO_ACCEPTCON). */
const listenersOn = (path: string): number => readFileSync("/proc/net/unix", "utf8").split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= 8 && c[3] === "00010000" && c[7] === path).length;

function checkHost(): void {
  const uid = process.getuid?.() ?? -1;
  const user = userInfo().username;
  const sock = lstatOr(CAGE_SOCKET);
  // No socket, no cage: refuse before asking the service manager anything (a host without the fixture, the build host
  // among them, is never queried).
  if (sock === "absent") throw new CageRefusal(`the cage is not available: ${judgeSocket({ socket: "absent", dir: { isDirectory: true, uid: 0, mode: 0o755 } }, uid).join("; ")}`);
  const dir = lstatSync("/run");
  const problems = judgeSocket({ socket: { isSocket: sock.isSocket(), uid: sock.uid, mode: sock.mode }, dir: { isDirectory: dir.isDirectory(), uid: dir.uid, mode: dir.mode } }, uid);
  problems.push(...judgeArch(process.arch));
  problems.push(...judgeSystemd(show("", "Version")["Version"] ?? ""));
  let corePattern: string | null = null;
  try { corePattern = readFileSync("/proc/sys/kernel/core_pattern", "utf8"); } catch { /* unreadable: refused below */ }
  problems.push(...judgeCorePattern(corePattern));
  problems.push(...judgeControllers(readOr("/sys/fs/cgroup/cgroup.controllers"), readOr("/sys/fs/cgroup/system.slice/memory.swap.max") !== "absent"));
  const su = show("clearseal-cage.socket", "ActiveState,SubState,Listen,Accept");
  problems.push(...judgeSocketUnit({ activeState: su["ActiveState"] ?? "", subState: su["SubState"] ?? "", listen: su["Listen"] ?? "", accept: su["Accept"] ?? "", listeners: listenersOn(CAGE_SOCKET) }));
  // An instance name loads the template; systemd says where it found the unit and every drop-in it applies.
  const facts: UnitFacts[] = UNITS.map((u) => {
    const s = show(u.name.replace("@.service", "@preflight.service"));
    return { name: u.name, installedText: readOr(u.installed), shippedText: readFileSync(u.shipped, "utf8"), fragmentPath: s["FragmentPath"] ?? "", dropInPaths: s["DropInPaths"] ?? "", loadState: s["LoadState"] ?? "", needDaemonReload: s["NeedDaemonReload"] ?? "" };
  });
  const files = ["/usr/local/libexec/clearseal-cage", LAUNCHER, LAUNCHER_DIGEST, LAUNCHER_SOURCE_DIGEST, "/usr/local/libexec/clearseal-cage/node", PROGRAM.installed].map((path): InstalledFile => {
    const st = lstatOr(path);
    return st === "absent" ? { path, isLink: true, uid: -1, mode: 0o777 } : { path, isLink: st.isSymbolicLink(), uid: st.uid, mode: st.mode };
  });
  problems.push(...judgeUnits(facts, (name) => `/etc/systemd/system/${name}`, user, readOr(SOCKET_DROP_IN), files));
  const NODE = "/usr/local/libexec/clearseal-cage/node";
  const walked = ["/run", ...UNITS.map((u) => u.installed), SOCKET_DROP_IN, LAUNCHER, LAUNCHER_DIGEST, LAUNCHER_SOURCE_DIGEST, NODE, PROGRAM.installed, ROOT_SKELETON, "/usr/bin/systemctl"].flatMap((p) => visited(p));
  problems.push(...judgeTrust([...new Map(walked.map((f) => [f.path, f])).values()]));
  // An absent root is refused by the walk above.
  problems.push(...judgeSkeleton(skeleton(ROOT_SKELETON)));
  const digest = (p: string): string => { try { return createHash("sha256").update(readFileSync(p)).digest("hex"); } catch { return ""; } };
  problems.push(...judgeInterpreter(digest(NODE), digest("/proc/self/exe")));
  problems.push(...judgeLauncher(digest(LAUNCHER), readOr(LAUNCHER_DIGEST)));
  problems.push(...judgeLauncherSource(readOr(LAUNCHER_SOURCE_DIGEST), digest(LAUNCHER_SOURCE)));
  problems.push(...judgeOvercommit(readOr("/proc/sys/vm/overcommit_memory")));
  problems.push(...judgeSignalBudget(readOr("/proc/1/limits"), readFileSync(UNITS[0]?.shipped ?? "", "utf8")));
  const mountinfo = readOr("/proc/self/mountinfo");
  const inodes = hostInodes(mountinfo);
  problems.push(...judgeHostMemory(readOr("/proc/meminfo"), readFileSync(UNITS[0]?.shipped ?? "", "utf8"), readFileSync(UNITS[1]?.shipped ?? "", "utf8"), inodes));
  problems.push(...judgeUsrLayout(mountinfo, usrPath(), Object.fromEntries(USR_LINKS.map((l) => [l, linkEnd(l)]))));
  problems.push(...judgeSocketBuffers(readOr("/proc/sys/net/core/wmem_max"), readOr("/proc/sys/net/core/wmem_default")));
  problems.push(...judgeHugePages(hugePageSizes()));
  problems.push(...judgeAccount(account("passwd", DYNAMIC_USER), account("group", DYNAMIC_USER)));
  problems.push(...judgeCiOnly([SETUID].filter((p) => lstatOr(p) !== "absent")));
  // The module's directory, or TIPC's row in the protocol list: either says it is loaded, and the list also shows a
  // built-in TIPC and is there when a view hides /sys/module.
  const protocols = readOr("/proc/net/protocols");
  problems.push(...judgeTipc(lstatOr("/sys/module/tipc") !== "absent" || /^TIPC\s/m.test(protocols) ? true : /^protocol\s/m.test(protocols) ? false : "unreadable"));
  if (readOr(PROGRAM.installed) !== readFileSync(PROGRAM.shipped, "utf8")) problems.push(`the installed program ${PROGRAM.installed} is absent or differs from the fixture's program.ts`);
  if (problems.length > 0) throw new CageRefusal(`the cage is not available: ${problems.join("; ")}`);
}

/** One caged run: every check, the exchange, the frame and the read-back. Throws a CageRefusal on any of them. */
export async function runCaged(request: Request): Promise<{ readBack: ReadBack; report: Record<string, unknown> }> {
  preflight();
  const result = readFrame(await exchange(CAGE_SOCKET, JSON.stringify(request)));
  const wrong = judgeRun(result.readBack, process.getuid?.() ?? -1);
  if (wrong.length > 0) throw new CageRefusal(`the run was not caged: ${wrong.join("; ")}`);
  return result;
}

/** CAGE-21's second part (fix round R1): the run tried a byte-range lock, which the launcher denies, and its read-back
 *  says how that was answered. Only the launcher's EPERM passes; a lock taken, another failure, or a value not exactly
 *  one of those words is refused, and a value that is not one of them is never echoed. */
export function judgeLock(lock: unknown): string[] {
  if (lock === "EPERM") return [];
  return [lock === "taken" || lock === "failed" ? `the run's lock attempt was ${lock}, not refused with the launcher's EPERM` : "the run's read-back has no well-formed lock answer"];
}

/** Every judge of a run's read-back, as runCaged applies them: CAGE-6, then CAGE-21's two parts. */
export function judgeRun(readBack: ReadBack, nodeUid: number): string[] {
  return [...judgeReadBack(readBack, nodeUid), ...judgeFilters(readBack.seccompFilters), ...judgeLock(readBack.lock)];
}

/** CAGE-20, fix round R2: the source digest the launcher's install recorded (one lower-case hex digest and an optional
 *  line end) is the shipped launcher.c's SHA-256 (empty when it cannot be read). */
export function judgeLauncherSource(recorded: string, shipped: string): string[] {
  const want = /^([0-9a-f]{64})\n?$/.exec(recorded)?.[1];
  return want !== undefined && shipped === want ? [] : [`the installed launcher was not built from the shipped launcher.c: the source digest its install recorded in ${LAUNCHER_SOURCE_DIGEST} is absent or another source's`];
}

/** CAGE-22: vm.overcommit_memory, as /proc/sys/vm reads (readOr's "absent" when it cannot be read), is 0 or 1. Under 2
 *  the kernel counts a shared mapping against the host's commit limit when it is made, untouched or not, and the run's
 *  memory limit is charged only what it touches. */
export function judgeOvercommit(value: string): string[] {
  const v = value.trim();
  return v === "0" || v === "1" ? [] : [v === "2" ? "the host counts memory strictly (vm.overcommit_memory is 2): a run's untouched shared mappings would spend the host's commit budget" : "the host's vm.overcommit_memory could not be read"];
}

/** CAGE-23: PID 1's limits (its /proc file, readOr's "absent" when it cannot be read) give a soft pending-signal
 *  limit, the host root user's budget, of at least the shipped socket's MaxConnections runs of SIGNALS_PER_RUN each,
 *  times SIGNAL_MARGIN ("unlimited" passes). */
export function judgeSignalBudget(limits: string, socketUnit: string): string[] {
  const runs = maxConnections(socketUnit);
  const soft = /^Max pending signals\s+(\d+|unlimited)\s/m.exec(limits)?.[1];
  if (soft === undefined || !Number.isInteger(runs)) return ["the host root user's pending-signal limit, or the socket's MaxConnections, could not be read"];
  const need = runs * SIGNALS_PER_RUN * SIGNAL_MARGIN;
  return soft === "unlimited" || Number(soft) >= need ? [] : [`the host root user's pending-signal limit is ${soft}, under the ${String(need)} that ${String(runs)} runs at once may hold (${String(SIGNALS_PER_RUN)} each, ${String(SIGNAL_MARGIN)} times over)`];
}

/** The value of a unit's one `key=` line, if it matches `pattern`; undefined when there is no such line, or more than
 *  one (systemd takes the last, so a second line would decide unseen: fix round R4). */
function onlySetting(unit: string, key: string, pattern: RegExp): RegExpExecArray | undefined {
  const values = unit.split("\n").map((l) => new RegExp(`^\\s*${key}\\s*=\\s*(.*?)\\s*$`).exec(l)?.[1]).filter((v) => v !== undefined);
  return values.length === 1 ? pattern.exec(values[0] ?? "") ?? undefined : undefined;
}
/** The socket unit's MaxConnections: its one line, at least 1; NaN otherwise. */
function maxConnections(socketUnit: string): number {
  return Number(onlySetting(socketUnit, "MaxConnections", /^([1-9]\d{0,5})$/)?.[1] ?? Number.NaN);
}

/** The inode count and type of the file system holding /usr, as statfs reports them, or "unreadable". */
export type UsrInodes = { files: number; free: number; type: number } | "unreadable";
function usrInodes(): UsrInodes {
  try {
    const s = statfsSync("/usr");
    return { files: s.files, free: s.ffree, type: s.type };
  } catch {
    return "unreadable";
  }
}
/** CSR-WO-3006: the verdict on the slab a run pinned by mapping inodes of the file system holding /usr (the R4 inode-pin
 *  shape), against what CAGE-24 budgets for each such inode: INODE_PIN in the ext4 term and the dentry slab's size
 *  (`dentry`, as hostInodes computes it) in /usr's dentry term. The measure is the inode and dentry caches together, so a
 *  bound of INODE_PIN alone failed a slow-disk runner (2,166 and 2,106 B an inode) though CAGE-24 counted both. Fails on
 *  a dentry size that could not be computed, a count that is not a positive integer, or slab over the budget. */
export function judgeInodePin(pinnedSlab: number, mapped: number, dentry: number | string): string[] {
  if (typeof dentry === "string") return [dentry];
  if (!Number.isSafeInteger(mapped) || mapped <= 0 || !Number.isFinite(pinnedSlab)) return [`the inodes mapped (${String(mapped)}) or the slab they left (${String(pinnedSlab)} B) is not a count`];
  const budget = mapped * (INODE_PIN + dentry);
  return pinnedSlab <= budget ? [] : [`held ${String(pinnedSlab)} B, over CAGE-24's budget for the ${String(mapped)} inodes mapped (${String(budget)} B: INODE_PIN ${String(INODE_PIN)} B and the dentry slab ${String(dentry)} B each): ${(pinnedSlab / mapped).toFixed(0)} B an inode`];
}

/** A device as the mount table names it, major:minor, from a stat's st_dev (glibc's encoding). */
export function devName(dev: bigint): string {
  const major = ((dev >> 8n) & 0xfffn) | ((dev >> 32n) & 0xfffff000n);
  const minor = (dev & 0xffn) | ((dev >> 12n) & 0xffffff00n);
  return `${String(major)}:${String(minor)}`;
}
/** Each mount's device, point and type in a mount table's text (proc's mountinfo: the reading process's own mount
 *  namespace, the node's here), or undefined if a line does not parse. */
export function mountsOf(mountinfo: string): { dev: string; point: string; type: string }[] | undefined {
  const unescape = (m: string): string => m.replace(/\\([0-7]{3})/g, (_, o: string) => String.fromCharCode(parseInt(o, 8)));
  const out: { dev: string; point: string; type: string }[] = [];
  for (const line of mountinfo.split("\n").filter((l) => l.trim() !== "")) {
    const f = line.split(" ");
    const sep = f.indexOf("-");
    const [dev, point, type] = [f[2], f[4], sep > 5 ? f[sep + 1] : undefined];
    if (dev === undefined || !/^\d+:\d+$/.test(dev) || point === undefined || !point.startsWith("/") || type === undefined) return undefined;
    out.push({ dev, point: unescape(point), type });
  }
  return out.length > 0 ? out : undefined;
}
/** An ext4 file system's inode counts, by device, read through a mount point whose own st_dev is that device (a point
 *  another mount covers would read the other's), or "unreadable". */
export type Ext4Count = { dev: string; files: number; free: number } | { dev: string; unreadable: true };
/** What CAGE-24's pin terms read of the host: /usr's file system's inode counts, each mounted ext4 file system's, and
 *  the dentry cache's slab size. */
export type HostPins = { usr: UsrInodes; ext4: readonly Ext4Count[]; dentry: number | string };
export function hostInodes(mountinfo = readOr("/proc/self/mountinfo")): HostPins {
  return { usr: usrInodes(), ext4: ext4Counts(mountinfo), dentry: dentryPage(readOr("/sys/devices/system/cpu/possible"), readOr("/proc/cmdline")) };
}
function ext4Counts(mountinfo: string): Ext4Count[] {
  const byDev = new Map<string, string[]>();
  for (const m of mountsOf(mountinfo) ?? []) if (EXT4_TYPES.includes(m.type)) byDev.set(m.dev, [...(byDev.get(m.dev) ?? []), m.point]);
  return [...byDev].map(([dev, points]): Ext4Count => {
    for (const p of points) {
      try {
        if (devName(statSync(p, { bigint: true }).dev) !== dev) continue;
        const s = statfsSync(p);
        return { dev, files: s.files, free: s.ffree };
      } catch { /* the next point */ }
    }
    return { dev, unreadable: true };
  });
}

/** Where a path ends: "absent", "not a link", "unresolved", or its real path and device (fix round R5, R5-3: a link is
 *  followed to its end, however many hops). */
export type LinkEnd = "absent" | "not a link" | "unresolved" | { real: string; dev: string };
export function linkEnd(path: string): LinkEnd {
  let st: Stats;
  try { st = lstatSync(path); } catch { return "absent"; }
  if (!st.isSymbolicLink()) return "not a link";
  try {
    const real = realpathSync.native(path);
    return { real, dev: devName(statSync(real, { bigint: true }).dev) };
  } catch {
    return "unresolved";
  }
}
/** /usr itself: a directory (not a link), its real path and device, or "unreadable". */
export type UsrPath = { dir: boolean; real: string; dev: string } | "unreadable";
function usrPath(): UsrPath {
  try {
    const dir = lstatSync("/usr").isDirectory();
    const real = realpathSync.native("/usr");
    return { dir, real, dev: devName(statSync(real, { bigint: true }).dev) };
  } catch {
    return "unreadable";
  }
}

/** CAGE-24's inode terms count what a run sees (fix rounds R4 and R5): in the node's own mount namespace (its
 *  mountinfo, readOr's "absent" when it cannot be read; statfs reads the same), /usr is a directory, not a link, no file
 *  system is mounted below it but under /usr/local, which the unit hides, and each of USR_LINKS is absent or ends,
 *  however many links on, inside /usr on /usr's own device and not under /usr/local, whose mounts are not judged
 *  (fix round R5's review). */
export function judgeUsrLayout(mountinfo: string, usr: UsrPath, links: Record<string, LinkEnd>): string[] {
  const mounts = mountsOf(mountinfo);
  if (mounts === undefined) return ["the host's mount table could not be read"];
  if (usr === "unreadable" || !usr.dir) return ["/usr is not a directory (it is a link, or cannot be read): a run sees what CAGE-24's inode terms do not count"];
  const below = mounts.map((m) => m.point).filter((m) => m.startsWith("/usr/") && m !== "/usr/local" && !m.startsWith("/usr/local/"));
  const problems = below.length === 0 ? [] : [`a file system is mounted below /usr (${below.slice(0, 3).join(", ")}): a run sees inodes CAGE-24's inode term does not count`];
  for (const l of USR_LINKS) {
    const t = links[l];
    if (t === "absent") continue;
    const into = typeof t === "object" && t.real.startsWith(`${usr.real}/`) && t.dev === usr.dev && t.real !== `${usr.real}/local` && !t.real.startsWith(`${usr.real}/local/`);
    if (!into) problems.push(`${l} is ${t === undefined || t === "unresolved" ? "a link that does not resolve" : t === "not a link" ? "not a link" : `a link to ${t.real} on ${t.dev}`}, not a link into /usr on its device: a run sees inodes CAGE-24's inode term does not count`);
  }
  return problems;
}

/** CAGE-24: the host's MemTotal (its /proc/meminfo, readOr's "absent" when it cannot be read) is at least the shipped
 *  socket's MaxConnections runs, each the service's MemoryMax plus UNCHARGED_PER_RUN; the inodes in use on every mounted
 *  ext4 file system at INODE_PIN each and those on the file system holding /usr at the dentry slab's size, once for the host
 *  (fix rounds R4 and R5); and HOST_MARGIN beside them. /usr's file system reporting no inode count (as btrfs does), none
 *  in use, or a type INODE_PIN was not measured on is refused, as is an ext4 file system whose count cannot be read,
 *  and a unit with no MaxConnections or MemoryMax line, or two. */
export function judgeHostMemory(meminfo: string, socketUnit: string, serviceUnit: string, pins: HostPins): string[] {
  const units: Record<string, number> = { K: 2 ** 10, M: 2 ** 20, G: 2 ** 30 };
  const runs = maxConnections(socketUnit);
  const max = onlySetting(serviceUnit, "MemoryMax", /^(\d+)([KMG])$/);
  const total = Number(/^MemTotal:\s+(\d+) kB$/m.exec(meminfo)?.[1] ?? Number.NaN) * 1024;
  if (!Number.isInteger(runs) || max === undefined || !Number.isFinite(total)) return ["the host's MemTotal, or the units' one MaxConnections (at least 1) or MemoryMax line, could not be read"];
  const pinned = pinTerm(pins);
  if (typeof pinned === "string") return [pinned];
  const need = runs * (Number(max[1]) * (units[max[2] ?? "M"] ?? 2 ** 20) + UNCHARGED_PER_RUN) + pinned + HOST_MARGIN;
  return total >= need ? [] : [`the host's memory (MemTotal ${String(Math.floor(total / 2 ** 20))} MiB) is under the ${String(Math.ceil(need / 2 ** 20))} MiB that ${String(runs)} runs at once may hold, charged and not, with the inodes and dentries they may pin (${String(Math.ceil(pinned / 2 ** 20))} MiB) and ${String(HOST_MARGIN / 2 ** 30)} GiB beside them`];
}

/** CAGE-24's inode and dentry terms, in bytes, once for the host (fix rounds R4 and R5): the inodes in use on every
 *  mounted ext4 file system at INODE_PIN each, and those on the file system holding /usr at the dentry cache's slab
 *  size each; or why they cannot be counted. */
export function pinTerm({ usr, ext4, dentry }: HostPins): number | string {
  if (typeof dentry === "string") return dentry;
  const inUse = (c: { files: number; free: number }): number => (Number.isSafeInteger(c.files) && Number.isSafeInteger(c.free) && c.free >= 0 && c.free < c.files ? c.files - c.free : Number.NaN);
  const usrInUse = usr !== "unreadable" && INODE_PIN_TYPES.includes(usr.type) ? inUse(usr) : Number.NaN;
  if (!Number.isFinite(usrInUse)) return `the inode count of the file system holding /usr could not be read (statfs failed, it reports none in use or none at all, as btrfs does, or its type${usr === "unreadable" ? "" : ` 0x${usr.type.toString(16)}`} is not one INODE_PIN was measured on)`;
  const bad = ext4.length === 0 ? "none found" : ext4.filter((c) => "unreadable" in c || !Number.isFinite(inUse(c))).map((c) => c.dev).join(", ");
  if (bad !== "") return `the inode counts of the host's ext4 file systems could not be read (${bad}): every one shares the inode cache a run's pinned inodes keep pages of`;
  return ext4.reduce((n, c) => n + ("unreadable" in c ? Number.NaN : inUse(c)), 0) * INODE_PIN + usrInUse * dentry;
}

/** CAGE-24's socket buffers (fix round R4): the host's net.core.wmem_max, and wmem_default, which a new socket starts
 *  with whatever wmem_max says (readOr's "absent" when one cannot be read), are each at most WMEM_MAX_MEASURED, the
 *  value UNCHARGED_PER_RUN was measured with. */
export function judgeSocketBuffers(wmemMax: string, wmemDefault: string): string[] {
  const problems: string[] = [];
  for (const [name, text] of [["wmem_max", wmemMax], ["wmem_default", wmemDefault]] as const) {
    const v = /^(\d{1,15})\n?$/.exec(text)?.[1];
    if (v === undefined) problems.push(`the host's net.core.${name} could not be read`);
    else if (Number(v) > WMEM_MAX_MEASURED) problems.push(`the host's net.core.${name} is ${v}, over the ${String(WMEM_MAX_MEASURED)} the uncharged figure was measured with: a run's socket buffers, and what it may hold uncharged in them, grow with it`);
  }
  return problems;
}

/** Fix round R4 (R4-2): the verdict on one measurement of the slab shape's filling forms (cage-real.test.ts), pure so
 *  a measurement that filled nothing is shown red hermetically. It fails when the host's watchdog fired or too few
 *  samples were counted while the runs were there, and, through the shipped unit: for SysV messages, a run not refused
 *  with EPERM before it sent one; for every other form, a run without its completion frame, a phase that kept nothing,
 *  less than FILL_FLOOR_PER_RUN uncharged a run (it filled nothing), or more than the bound a run. Without the launcher
 *  (the before of a deny) a measurement is measured, not bounded. */
/** The least a filling form must leave uncharged a run, in bytes: every form measured on CI's runner held more than
 *  twice this in fix round R3; a form that holds less filled nothing. */
export const FILL_FLOOR_PER_RUN = 100_000_000;
/** The fewest samples a measurement must count while its runs are there: a run that holds 1.5 s gives about 15. */
export const FILL_SAMPLES = 10;

export type FillKind = Extract<Request, { op: "slabfrag" }>["kind"];

export interface FillMeasurement {
  /** How the measurement is named in a failure. */
  name: string;
  kind: FillKind;
  /** Runs at once. */
  count: number;
  /** The lines each run printed, parsed: one list a run (fix round R5, R5-4: each run is judged on its own). */
  runs: readonly (readonly Record<string, unknown>[])[];
  /** The greatest uncharged figure of the measurement, in bytes. */
  worst: number;
  /** Samples counted while its runs were there. */
  counted: number;
  /** Whether the host's watchdog killed the runs. */
  fired: boolean;
  /** The most a run may hold uncharged, in bytes; undefined for a measurement without the launcher. */
  bound: number | undefined;
  /** How each run ended (CSR-WO-3006), for the reason a run whose report has no end names; absent when not read. */
  ends?: readonly RunEnd[];
  /** CSR-WO-3006 R1: the phases each run asked for, as the probe's spec gives them (`L:N`, `fN`, `vNxK`, or the files
   *  form's two plain numbers); absent where the measurement does not judge its phases. */
  asked?: readonly string[];
}

/** CSR-WO-3006: what a run sent back and how its measurement's units ended, for whyNothing. */
export interface RunEnd {
  /** The run's report (its completion frame's), or the refusal its exchange ended with. */
  said: unknown;
  /** The results the service manager gave the measurement's units that ended in failure (oom-kill, timeout, ...);
   *  undefined when they were not read. */
  failed?: readonly string[];
  /** The host's walk of /usr before the run (the inode pin's), when there was one. */
  hostWalk?: Record<string, unknown>;
}

/** What the service manager's results mean for a run of the cage. */
const UNIT_RESULTS: Readonly<Record<string, string>> = {
  "oom-kill": "the kernel's OOM killer, at the unit's MemoryMax",
  timeout: "the unit's RuntimeMaxSec",
  "exit-code": "the program exited non-zero, or the launcher refused before it",
  signal: "a signal ended the program",
};

/** CSR-WO-3006: why a run did nothing it reported (or reported less than its form needs), from what came back: so such
 *  a run fails by its cause, never passes and is never judged as a measure. Each of this work order's cage flakes was a
 *  run ended by something outside what it measures (the kernel's OOM killer, the program's stop of its probe at its
 *  deadline, a walk that used the run's time), which the verdict read as a measure of nothing. */
export function whyNothing(e: RunEnd): string {
  const facts: string[] = [];
  if (typeof e.said === "string") facts.push(`it sent no completion frame (${e.said.slice(0, 120)})`);
  const r = typeof e.said === "object" && e.said !== null ? (e.said as { lines?: unknown; status?: unknown; signal?: unknown }) : undefined;
  const ls = (Array.isArray(r?.lines) ? r.lines : []).flatMap((l): Record<string, unknown>[] => {
    try {
      const v: unknown = JSON.parse(String(l));
      return typeof v === "object" && v !== null && !Array.isArray(v) ? [v as Record<string, unknown>] : [];
    } catch { return []; }
  });
  const walkOf = (w: Record<string, unknown>): string => `${String(w["walked"])} files in ${String(w["walk_ms"])} ms`;
  const walk = ls.find((l) => "walked" in l);
  if (e.hostWalk !== undefined && e.hostWalk["complete"] !== true) facts.push("walked" in e.hostWalk ? `the host's walk of /usr did not complete (${walkOf(e.hostWalk)}), so the run's own walk was cold` : "the host's walk of /usr printed nothing, so the run's own walk was cold");
  if (walk !== undefined && walk["complete"] !== true) facts.push(`its walk of /usr did not complete in its time (${walkOf(walk)})`);
  if (r !== undefined && ls.length === 0) facts.push("its probe printed no line");
  if (r !== undefined && typeof r.signal === "string") facts.push(`the program stopped its probe with ${r.signal} at its deadline`);
  else if (r !== undefined && r.status !== 0) facts.push(`its probe ended with status ${String(r.status)}`);
  const stops = [...new Set(ls.map((l) => l["stopped"]).filter((x) => x === "deadline" || x === "end" || x === "unreadable" || x === "child"))];
  for (const x of stops) facts.push(x === "unreadable" ? "its probe could not read its own charge, so it stopped" : x === "child" ? "a child of its probe failed, so it stopped" : `its probe stopped at its ${String(x)}`);
  if (e.failed === undefined) facts.push("the service manager's results were not read");
  else if (e.failed.length > 0) facts.push(`the service manager ended ${e.failed.map((x) => `a unit with '${x}'${UNIT_RESULTS[x] === undefined ? "" : ` (${UNIT_RESULTS[x]})`}`).join(", ")}`);
  else if (typeof e.said === "string") facts.push("the service manager ended none of its units in failure");
  return facts.length > 0 ? facts.join("; ") : "its probe ended cleanly and reported nothing it did";
}

/** CSR-WO-3006 R1: each phase a run of `kind` asks for by its spec, named, and how its line is known. The files form's
 *  two plain numbers are its files phase and its mappings phase; an ordered `vNxK` phase's lines are its children's. */
export function phasesOf(kind: FillKind, spec: readonly string[]): { name: string; ran: (l: Record<string, unknown>) => boolean }[] {
  const out: { name: string; ran: (l: Record<string, unknown>) => boolean }[] = [];
  let plain = 0;
  for (const p of spec) {
    const sized = /^(\d+):\d+$/.exec(p);
    if (sized !== null) {
      const size = Number(sized[1]);
      const k = kind === "msg" ? "msg" : "dgram";
      out.push({ name: `${k} ${String(size)}`, ran: (l) => l["kind"] === k && l["size"] === size });
    } else if (kind === "ordered" && /^f\d+$/.test(p)) out.push({ name: "files", ran: (l) => l["kind"] === "files" });
    else if (kind === "ordered" && /^v\d+x\d+$/.test(p)) out.push({ name: "mappings", ran: (l) => l["kind"] === "vmas" && "proc" in l });
    // CSR-WO-3006 R1: the cap (c<K>) is no phase, in every form that takes it.
    else if (/^c\d$/.test(p)) continue;
    else if (kind !== "ordered" && /^\d+$/.test(p) && plain < 2) out.push(plain++ === 0 ? { name: "files", ran: (l) => l["kind"] === "files" } : { name: "mappings", ran: (l) => l["kind"] === "vmas" && !("proc" in l) });
    else out.push({ name: `${p} (not a phase the probe knows)`, ran: () => false });
  }
  return out;
}

/** The cap at four runs at once: each phase fills a third of the room it began with (c3). */
export const CAP_AT_FOUR = 3;

/** CSR-WO-3006 R1 (the architect's ruling on decision 7), extended to every form that runs more than one phase: the
 *  spec a slab run of `kind` is sent at `count` runs at once. At four, every form with more than one phase (datagrams,
 *  files, all, ordered) is capped, so each run completes every phase in its time; one run fills each phase to its
 *  budget. The SysV form is not capped: refused through the shipped unit, and measured, not judged, without the
 *  launcher. */
export function specAt(kind: FillKind, spec: readonly string[], count: number): string[] {
  return count === 4 && kind !== "msg" && phasesOf(kind, spec).length > 1 ? [`c${String(CAP_AT_FOUR)}`, ...spec] : [...spec];
}

/** CSR-WO-3006 R1: why a run's frame says it stopped, for the stops that end a run as no measure. */
const STOPPED_AS: Readonly<Record<string, string>> = {
  unreadable: "its probe could not read its own charge",
  child: "a child of its probe failed",
};

export function judgeFill(m: FillMeasurement): string[] {
  const missed: string[] = [];
  if (m.fired) missed.push(`${m.name}: the watchdog killed the runs at the host's floor`);
  if (!Number.isInteger(m.counted) || m.counted < FILL_SAMPLES) missed.push(`${m.name}: ${String(m.counted)} samples counted while the runs were there`);
  // CSR-WO-3006 R1: a unit the service manager ended in failure (the OOM killer, a signal) ended a run before its own
  // end: the measurement fails, naming it, with the launcher or without it.
  const failed = [...new Set((m.ends ?? []).flatMap((e) => e.failed ?? []))];
  if (failed.length > 0) missed.push(`${m.name}: the service manager ended ${failed.map((x) => `a unit with '${x}'${UNIT_RESULTS[x] === undefined ? "" : ` (${UNIT_RESULTS[x]})`}`).join(", ")}`);
  if (m.bound === undefined) return missed;
  if (m.runs.length !== m.count) missed.push(`${m.name}: ${String(m.runs.length)} of ${String(m.count)} runs answered`);
  m.runs.forEach((out, r) => {
    const run = `${m.name}, run ${String(r + 1)}`;
    if (m.kind === "msg") {
      const sends = out.filter((l) => l["kind"] === "msg");
      if (sends.length !== 1 || sends.some((l) => l["sent"] !== 0 || l["stopped"] !== "EPERM")) missed.push(`${run}: not refused with EPERM: ${JSON.stringify(out).slice(0, 300)}`);
      return;
    }
    const frames = out.filter((l) => l["slabfrag"] === m.kind).length;
    if (frames !== 1) missed.push(`${run}: ${String(frames)} frames, not one`);
    // CSR-WO-3006: a run whose report has no end is not a measure of anything: it fails by its own cause.
    if (frames === 0) missed.push(`${run}: the run did nothing it reported: ${m.ends?.[r] === undefined ? "how it ended was not read" : whyNothing(m.ends[r])}`);
    const phases = out.filter((l) => "kept" in l);
    if (phases.length === 0 || phases.some((l) => typeof l["kept"] !== "number" || l["kept"] <= 0)) missed.push(`${run}: a phase kept nothing, or it reached none: ${JSON.stringify(phases).slice(0, 300)}`);
    // CSR-WO-3006 R1: a run cut short is no measure of the bound. A stop the probe could not fill past fails by its
    // name; a run that did not run every phase it asked for fails as truncated, whatever stopped it (the architect's
    // ruling on R1 decision 7: every phase runs, at one run and at four). A deadline, end or budget stop after every
    // phase ran is the fill's own end.
    const frame = out.find((l) => l["slabfrag"] === m.kind);
    if (frame === undefined) return;
    const stopped = String(frame["stopped"]);
    if (Object.hasOwn(STOPPED_AS, stopped)) {
      missed.push(`${run}: it stopped as ${stopped}: ${STOPPED_AS[stopped]}`);
      return;
    }
    if (m.asked === undefined) return;
    const asked = phasesOf(m.kind, m.asked);
    const ran = asked.filter((p) => out.some(p.ran)).map((p) => p.name);
    if (ran.length < asked.length) missed.push(`${run}: truncated: it ran ${ran.length === 0 ? "no phase" : ran.join(", ")} of ${asked.map((p) => p.name).join(", ")}, and stopped at ${stopped}`);
  });
  if (m.kind === "msg") return missed;
  if (!(m.worst >= m.count * FILL_FLOOR_PER_RUN)) missed.push(`${m.name}: ${String(m.worst)} B uncharged, under ${String(m.count)} × ${String(FILL_FLOOR_PER_RUN)} B: it filled nothing`);
  if (m.worst > m.count * m.bound) missed.push(`${m.name}: ${String(m.worst)} B uncharged, over ${String(m.count)} × ${String(m.bound)} B`);
  return missed;
}
