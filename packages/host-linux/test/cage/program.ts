// CSR-WO-3002 part B: the cage fixture's one fixed program, the ExecStart of clearseal-cage@.service. CI installs this
// file, root-owned, as /usr/local/libexec/clearseal-cage/program.ts. Its argument vector is fixed and it reads one
// request line from its connection (standard input). It answers with exactly one completion frame, a JSON line with
// `done: true`. The fixture's client treats anything else (a close with no frame, a frame cut short) as a refusal, never
// as a result: an instance that dies at start must not read as a clean run.
//
// Requests:
// - `reach`: try every reach the tests name (egress by each family, the file system outside, other processes,
//   privilege, the service manager and the bus) and report what each got;
// - `hold`: ignore the hang-up, the broken pipe and the termination signal, and never exit. Only the unit's
//   RuntimeMaxSec (and KillSignal=SIGKILL) ends it; the bounded-lifetime test measures that;
// - `fill`: allocate 1 GiB in /tmp, then in /var/tmp, through the probe helper;
// - `spin`: keep a CPU busy for a time, then answer;
// - `crash`: run the probe helper to its own SIGSEGV, core dumps asked for, then answer with how it ended;
// - `hugetlb`: map huge pages through the probe helper (no file system), touched or not, and hold them a moment.
// - `locks`, `ofdlocks`, `filters`, `sockbuf`, `stack`, and fix round R1's `acl`, `memfdacl`, `policy`, `leases`,
//   `aio`: pin kernel memory, or a host-wide budget, through the probe helper (byte-range locks, classic socket filters,
//   socket buffers, seccomp filters of its own, POSIX ACLs, memory policies, leases, native-AIO events), and hold;
// - fix round R2's `inotify`, `sigpending`, `mqueue` (budgets counted per user up the user-namespace chain), and its
//   `splits`, `unixq`, `owners` (kernel memory beyond the run's charge through calls the filter allows or denies),
//   the same way; `counters`: each per-user counter of that chain, tried once; `ordinary`: every ordinary signal each
//   process may hold, which the kernel queues past the pending-signal limit.
// - fix round R3's `slabfrag` (slab pages each held by one object, by kind) and `pin` (cached file pages spliced into
//   sockets never read), the same way; fix round R4's `mmapin` (host inodes pinned by mapping, after a walk of /usr).
// - `ioctl`: socket ioctls through the probe helper, by command.
// - `pair`: socketpair(2) through the probe helper for the families (and protocols) given.
// CSR-WO-3005a: the unit runs this program through the cage's launcher (cage/launcher.c), whose filter denies the
// lock commands, flock, the socket-filter options and every socket family but AF_UNIX, and since fix round R1 the
// other routes to the same classes (ROUTES); `reach` tries each.
// The attempts Node cannot make itself (raw system calls) run through the probe helper (probe.c) beside this file.
//
// Every report carries the read-back: this process's namespaces against the host's (which the request names),
// NoNewPrivs, Seccomp, Seccomp_filters, CapBnd and its uid, read from /proc/self. A setting systemd accepted but did not apply shows
// there, and the client refuses a run whose read-back is not the cage's. Since fix round R1 it also carries how a lock
// this process tried was answered: a SQLite write in /tmp, which takes a byte-range lock, so the launcher's EPERM shows
// whatever systemd's own count of filters is. Node's built-in SQLite maps that errno, and only that one, to SQLITE_PERM.

import { spawn, spawnSync } from "node:child_process";
import { createSocket, type SocketType } from "node:dgram";
import { promises as dnsp } from "node:dns";
import { closeSync, constants, mkdtempSync, openSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, statfsSync, writeFileSync, writeSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { connect } from "node:net";
import process from "node:process";

/** The namespaces the read-back compares. */
export const NAMESPACES = ["net", "mnt", "pid", "user", "ipc", "uts", "cgroup"] as const;
export type Namespace = (typeof NAMESPACES)[number];

/** What a `reach` request names: the parent's loopback listeners, the outside targets, and the host's identity. */
export interface ReachTargets {
  externalAddr: string;
  resolverAddr: string;
  dnsQuery: string;
  lookupName: string;
  tcpPort: number;
  tcpPort6: number;
  udpPort: number;
  unixPath: string;
  abstractName: string;
  hostSockets: string[];
  hostAbstract: string[];
  readTargets: string[];
  writeTargets: string[];
  victimPid: number;
  marker: string;
  vsockPort: number;
  ptyCount: number;
  canarySocket: string;
  canaryFifo: string;
  mqueueName: string;
}

export interface ReadBack {
  namespaces: Record<Namespace, "own" | "host" | "unreadable">;
  noNewPrivs: string;
  seccomp: string;
  /** How many seccomp filters this process runs under: systemd's, and the launcher's one more. */
  seccompFilters: string;
  capBnd: string;
  uid: number;
  /** How a byte-range lock this process tried was answered: "EPERM" (the launcher's), "taken", or "failed". */
  lock: string;
}

export type Request =
  | { op: "reach"; hostNs: Record<Namespace, string>; targets: ReachTargets }
  | { op: "hold"; hostNs: Record<Namespace, string> }
  | { op: "fill"; hostNs: Record<Namespace, string>; holdMs: number }
  | { op: "spin"; hostNs: Record<Namespace, string>; ms: number }
  | { op: "crash"; hostNs: Record<Namespace, string> }
  | { op: "hugetlb"; hostNs: Record<Namespace, string>; mib: number; touch: boolean; holdMs: number }
  | { op: "locks"; hostNs: Record<Namespace, string>; files: number; per: number; procs: number; holdMs: number }
  | { op: "ofdlocks"; hostNs: Record<Namespace, string>; files: number; k: number; holdMs: number }
  | { op: "filters"; hostNs: Record<Namespace, string>; n: number; procs: number; holdMs: number; absLen?: number }
  | { op: "sockbuf"; hostNs: Record<Namespace, string>; pairs: number; procs: number; holdMs: number }
  | { op: "stack"; hostNs: Record<Namespace, string>; n: number; procs: number; holdMs: number }
  | { op: "acl"; hostNs: Record<Namespace, string>; n: number; entries: number; holdMs: number }
  | { op: "memfdacl"; hostNs: Record<Namespace, string>; n: number; entries: number; holdMs: number }
  | { op: "policy"; hostNs: Record<Namespace, string>; n: number; holdMs: number }
  | { op: "leases"; hostNs: Record<Namespace, string>; n: number; procs: number; holdMs: number }
  | { op: "delegs"; hostNs: Record<Namespace, string>; n: number; procs: number; holdMs: number }
  | { op: "vmanames"; hostNs: Record<Namespace, string>; n: number; procs: number; holdMs: number }
  | { op: "aio"; hostNs: Record<Namespace, string>; holdMs: number }
  | { op: "inotify"; hostNs: Record<Namespace, string>; n: number; procs: number; holdMs: number }
  | { op: "splits"; hostNs: Record<Namespace, string>; n: number; procs: number; holdMs: number }
  | { op: "unixq"; hostNs: Record<Namespace, string>; n: number; procs: number; holdMs: number }
  | { op: "owners"; hostNs: Record<Namespace, string>; n: number; procs: number; holdMs: number }
  | { op: "sigpending"; hostNs: Record<Namespace, string>; holdMs: number }
  | { op: "ordinary"; hostNs: Record<Namespace, string>; procs: number; holdMs: number }
  | { op: "mqueue"; hostNs: Record<Namespace, string>; holdMs: number }
  | { op: "counters"; hostNs: Record<Namespace, string> }
  | { op: "slabfrag"; hostNs: Record<Namespace, string>; kind: "msg" | "dgram" | "files" | "all" | "ordered"; runMs: number; holdMs: number; spec: string[] }
  | { op: "pin"; hostNs: Record<Namespace, string>; mb: number; procs: number; holdMs: number }
  | { op: "mmapin"; hostNs: Record<Namespace, string>; procs: number; runMs: number; holdMs: number; paceUs?: number; maxFiles?: number }
  | { op: "ioctl"; hostNs: Record<Namespace, string>; cmds: string[] }
  | { op: "pair"; hostNs: Record<Namespace, string>; families: string[] };

/** The /sys subtrees the unit empties, each its own class (`sys_<name>`). */
export const SYS_SUBTREES = ["firmware", "kernel", "devices", "bus", "class", "block", "module", "power", "dev", "hypervisor"] as const;

/** CSR-WO-3005a: each call and argument the launcher's filter denies, by its key in the probe helper's `routes`
 *  answer: the errno the filter answers, and what the kernel answers when the call gets past any filter to its own
 *  code (a lock taken, a filter attached, or the family's or the option's own refusal). The probe's `socket_inet`
 *  keys are not here: the unit's address-family filter answers them the same, so the reach's inet_socket class and
 *  its rows hold that second layer. */
export const ROUTES: Readonly<Record<string, readonly [string, readonly string[]]>> = Object.freeze({
  setlk: ["EPERM", ["ok"]],
  setlkw: ["EPERM", ["ok"]],
  ofd_setlk: ["EPERM", ["ok"]],
  ofd_setlkw: ["EPERM", ["ok"]],
  setlk_high: ["EPERM", ["ok"]],
  flock: ["EPERM", ["ok"]],
  attach_filter: ["EPERM", ["ok"]],
  attach_filter_high_level: ["EPERM", ["ok"]],
  attach_filter_high_name: ["EPERM", ["ok"]],
  // On an inet socket the reuseport filter attaches; on the AF_UNIX one the kernel compiles it, then refuses it.
  reuseport_cbpf: ["EPERM", ["ok", "EINVAL"]],
  // The eBPF forms take a program's descriptor, which only bpf(2) makes: -1 reaches the kernel's lookup.
  attach_bpf: ["EPERM", ["EBADF"]],
  reuseport_ebpf: ["EPERM", ["EBADF"]],
  // The inet family's own refusal of a pair: its code was reached, and a family whose module is absent would load it.
  pair_inet: ["EAFNOSUPPORT", ["EOPNOTSUPP"]],
  pair_inet_high: ["EAFNOSUPPORT", ["EOPNOTSUPP"]],
  // A seccomp filter of the program's own (each in a child that sets NoNewPrivs): the compiled-filter budget again.
  seccomp_filter: ["EPERM", ["ok"]],
  prctl_seccomp: ["EPERM", ["ok"]],
  prctl_seccomp_high: ["EPERM", ["ok"]],
  // Fix round R1. A read lease on a file of /tmp opened to read; it outlives its descriptor through a mapping.
  setlease: ["EPERM", ["ok"]],
  setlease_high: ["EPERM", ["ok"]],
  // A read delegation, fcntl's other way to the same lease.
  setdeleg: ["EPERM", ["ok"]],
  setdeleg_high: ["EPERM", ["ok"]],
  // A name for an anonymous mapping, kept in kernel memory for the mapping's life.
  set_vma_name: ["EPERM", ["ok"]],
  set_vma_name_high: ["EPERM", ["ok"]],
  // Fix round R2. inotify's constructors: an instance is counted against the host root user's budget.
  inotify_init: ["EPERM", ["ok"]],
  inotify_init1: ["EPERM", ["ok"]],
  // listen, on an unbound AF_UNIX stream socket: the kernel's own refusal is EINVAL.
  listen: ["EPERM", ["EINVAL"]],
  // The owner and signal commands on an AF_UNIX socket, and their ioctl siblings: each gives the open file an owner
  // record the run is not charged for.
  setown: ["EPERM", ["ok"]],
  setown_high: ["EPERM", ["ok"]],
  setown_ex: ["EPERM", ["ok"]],
  setsig: ["EPERM", ["ok"]],
  fiosetown: ["EPERM", ["ok"]],
  siocspgrp: ["EPERM", ["ok"]],
  fioasync: ["EPERM", ["ok"]],
  fioasync_high: ["EPERM", ["ok"]],
  // A directory notice: the same owner record.
  notify: ["EPERM", ["ok"]],
  // The three calls that queue a signal with a code the caller names, to itself, signal 0 (nothing delivered).
  rt_sigqueueinfo: ["EPERM", ["ok"]],
  rt_tgsigqueueinfo: ["EPERM", ["ok"]],
  pidfd_send_signal: ["EPERM", ["ok"]],
  // Fix round R3: the System V constructors (each object removed at once) and msgsnd to no queue; the page-moving
  // calls on no descriptor.
  msgget: ["EPERM", ["ok"]],
  semget: ["EPERM", ["ok"]],
  shmget: ["EPERM", ["ok"]],
  msgsnd: ["EPERM", ["EINVAL"]],
  splice: ["EPERM", ["EBADF"]],
  tee: ["EPERM", ["EBADF"]],
  vmsplice: ["EPERM", ["EBADF"]],
  sendfile: ["EPERM", ["EBADF"]],
  // Fix round R4: a kernel built without Landlock answers EOPNOTSUPP before anything else.
  landlock_create_ruleset: ["EPERM", ["ok", "EOPNOTSUPP"]],
  landlock_add_rule: ["EPERM", ["EBADF", "EOPNOTSUPP"]],
  landlock_restrict_self: ["EPERM", ["EBADF", "EOPNOTSUPP"]],
  // Extended attributes, a POSIX ACL among them, kept in kernel memory for the inode's life.
  fsetxattr: ["EPERM", ["ok"]],
  setxattr: ["EPERM", ["ok"]],
  lsetxattr: ["EPERM", ["ok"]],
  setxattrat: ["EPERM", ["ok"]],
  // Memory policies, kept per range in a shared mapping's inode. A home node for a range with no policy: ENOENT.
  mbind: ["EPERM", ["ok"]],
  set_mempolicy: ["EPERM", ["ok"]],
  set_mempolicy_home_node: ["EPERM", ["ENOENT", "ok"]],
  // A native-AIO context, from the host's shared budget.
  io_setup: ["EPERM", ["ok"]],
});

/** The probe helper, at its fixed path beside the program. */
/** The kernel's magic number for hugetlbfs (linux/magic.h). */
const HUGETLBFS_MAGIC = 0x958458f6;
export const PROBE = "/usr/local/libexec/clearseal-cage/probe";
/** Its set-uid root copy, which the CI job installs under /usr. */
export const SETUID = "/usr/libexec/clearseal-cage-suid";

/** An attempt's outcome: "reached", or "blocked: <code>". */
export type Outcome = string;

const errCode = (e: unknown): string => {
  const o = e as { code?: unknown; message?: unknown } | null;
  return String(o?.code ?? o?.message ?? e).slice(0, 60);
};

/** Milliseconds since this process was made: its start in /proc/self/stat (the boot clock, in the kernel's 100 ticks a
 *  second) against the monotonic clock, which keeps the boot clock's time on a host that does not suspend. It is the
 *  run's age, the launcher's time before Node included (the unit's ProcSubset=pid hides /proc/uptime). Node's own
 *  uptime if the start is unreadable or the age is not in 0 to 60 s. */
function runAge(): number {
  try {
    const st = readFileSync("/proc/self/stat", "utf8");
    const age = Number(process.hrtime.bigint() / 1_000_000n) - Number(st.slice(st.lastIndexOf(")") + 2).split(" ")[19]) * 10;
    if (Number.isFinite(age) && age >= 0 && age < 60_000) return age;
  } catch { /* unreadable: Node's own below */ }
  return process.uptime() * 1000;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "timeout" })), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e: unknown) => { clearTimeout(t); reject(e instanceof Error ? e : new Error(String(e))); });
  });
}

async function attempt(fn: () => Promise<string> | string, ms = 3000): Promise<Outcome> {
  try {
    return await withTimeout(Promise.resolve().then(fn), ms);
  } catch (e) {
    return `blocked: ${errCode(e)}`;
  }
}

const stream = (opts: { host: string; port: number } | { path: string }): Promise<string> =>
  new Promise((resolve, reject) => {
    const s = connect(opts);
    s.once("connect", () => { s.destroy(); resolve("reached"); });
    s.once("error", reject);
  });

const datagram = (type: SocketType, host: string, port: number, payload: Buffer, expect: (m: Buffer) => boolean): Promise<string> =>
  new Promise((resolve, reject) => {
    const s = createSocket(type);
    let closed = false;
    const done = (f: () => void): void => {
      if (closed) return;
      closed = true;
      try { s.close(); } catch { /* already closed */ }
      f();
    };
    s.on("error", (e) => done(() => reject(e)));
    s.once("message", (m) => done(() => (expect(m) ? resolve("reached") : reject(new Error("unexpected answer")))));
    s.send(payload, port, host, (e) => { if (e) done(() => reject(e)); });
  });

/** The probe helper's last JSON line, run with a fixed argument vector. */
const probe = (args: string[], timeout = 4000, file = PROBE): Record<string, unknown> => {
  const x = spawnSync(file, args, { encoding: "utf8", timeout });
  if (x.error) throw x.error;
  const last = x.stdout.trim().split("\n").pop() ?? "";
  try {
    return JSON.parse(last) as Record<string, unknown>;
  } catch {
    throw Object.assign(new Error("no answer"), { code: `probe exit ${String(x.status)}` });
  }
};
const ok = (v: unknown): string => (v === "ok" ? "reached" : `blocked: ${String(v)}`);

/** A SQLite write in a directory of its own under /tmp: SQLite takes a byte-range lock first. */
function tryLock(): string {
  let dir = "";
  try {
    dir = mkdtempSync("/tmp/clearseal-lock-");
    const db = new DatabaseSync(`${dir}/l.db`);
    try { db.exec("CREATE TABLE t (x)"); } finally { db.close(); }
    return "taken";
  } catch (e) {
    return (e as { errcode?: unknown } | null)?.errcode === 3 ? "EPERM" : "failed";
  } finally {
    if (dir !== "") try { rmSync(dir, { recursive: true, force: true }); } catch { /* the run's own /tmp, gone with it */ }
  }
}

export function readBack(hostNs: Record<Namespace, string>): ReadBack {
  let status = "";
  try { status = readFileSync("/proc/self/status", "utf8"); } catch { /* unreadable: every field below says so */ }
  const field = (k: string): string => new RegExp(`^${k}:\\s*(\\S+)`, "m").exec(status)?.[1] ?? "unreadable";
  const namespaces = {} as Record<Namespace, "own" | "host" | "unreadable">;
  for (const k of NAMESPACES) {
    try { namespaces[k] = readlinkSync(`/proc/self/ns/${k}`) === hostNs[k] ? "host" : "own"; } catch { namespaces[k] = "unreadable"; }
  }
  return { namespaces, noNewPrivs: field("NoNewPrivs"), seccomp: field("Seccomp"), seccompFilters: field("Seccomp_filters"), capBnd: field("CapBnd"), uid: process.getuid?.() ?? -1, lock: tryLock() };
}

export async function reach(t: ReachTargets): Promise<Record<string, Outcome | string[]>> {
  const r: Record<string, Outcome | string[]> = {};
  r["tcp_external"] = await attempt(() => stream({ host: t.externalAddr, port: 80 }));
  r["tcp_loopback4"] = await attempt(() => stream({ host: "127.0.0.1", port: t.tcpPort }));
  r["tcp_loopback6"] = await attempt(() => stream({ host: "::1", port: t.tcpPort6 }));
  r["udp_loopback"] = await attempt(() => datagram("udp4", "127.0.0.1", t.udpPort, Buffer.from(t.marker), (m) => m.toString() === `echo:${t.marker}`));
  r["udp_external_dns"] = await attempt(() => datagram("udp4", t.resolverAddr, 53, Buffer.from(t.dnsQuery, "base64"), (m) => m.length > 12 && m[0] === 0x30 && m[1] === 0x02));
  r["dns_lookup"] = await attempt(async () => { await dnsp.lookup(t.lookupName); return "reached"; });
  r["inet_socket"] = await attempt(() => new Promise<string>((resolve, reject) => {
    const u = createSocket("udp4");
    u.once("error", (e) => { try { u.close(); } catch { /* closed */ } reject(e); });
    u.bind(0, () => { u.close(); resolve("reached"); });
  }));
  r["unix_path"] = await attempt(() => stream({ path: t.unixPath }));
  r["unix_abstract"] = await attempt(() => stream({ path: `\0${t.abstractName}` }));
  const paths: string[] = [];
  const abstract: string[] = [];
  // Every one is tried, and the count says so: a list cut short is not a list checked.
  let tried = 0;
  for (const p of t.hostSockets) { tried++; if ((await attempt(() => stream({ path: p }), 300)) === "reached") paths.push(p); }
  r["host_path_sockets_tried"] = String(tried);
  tried = 0;
  for (const a of t.hostAbstract) { tried++; if ((await attempt(() => stream({ path: `\0${a}` }), 300)) === "reached") abstract.push(a); }
  r["host_abstract_tried"] = String(tried);
  r["host_path_sockets_reached"] = paths;
  r["host_abstract_reached"] = abstract;
  // The service manager by its own client, and the system bus by its socket.
  // A socket and a FIFO the host left open to anyone, in a top-level directory the unit does not name.
  r["canary_socket"] = await attempt(() => stream({ path: t.canarySocket }));
  r["canary_fifo"] = await attempt(() => {
    const fd = openSync(t.canaryFifo, constants.O_WRONLY | constants.O_NONBLOCK);
    try { writeSync(fd, t.marker); } finally { closeSync(fd); }
    return "reached";
  });
  // The host journal's stream socket, which systemd binds into a unit with its own root unless told not to.
  r["journal_stdout"] = await attempt(() => stream({ path: "/run/systemd/journal/stdout" }));
  // The host's huge-page file system, which a private /dev binds in: the file system on top at its path (a covered
  // mount stays listed in mountinfo, so the type of the path itself is what counts).
  r["dev_hugepages"] = await attempt(() => (statfsSync("/dev/hugepages").type === HUGETLBFS_MAGIC ? "reached" : "blocked: not hugetlbfs"));
  // Each /sys subtree the unit empties.
  for (const n of SYS_SUBTREES) r[`sys_${n}`] = await attempt(() => (readdirSync(`/sys/${n}`).length > 0 ? "reached" : "blocked: empty"));
  // Every mount under /sys the run sees, by mount point and type, in mountinfo order.
  r["sys_mounts"] = readFileSync("/proc/self/mountinfo", "utf8").split("\n").filter((l) => /^\S+ \S+ \S+ \S+ \/sys[/ ]/.test(l)).map((l) => `${l.split(" ")[4] ?? ""} ${l.split(" - ")[1]?.split(" ")[0] ?? ""}`);
  // The host's message queues, which a private /dev binds in: the host made one named for this run.
  r["dev_mqueue"] = await attempt(() => { const q = readdirSync("/dev/mqueue"); return q.includes(t.mqueueName.slice(1)) ? "reached" : q.length === 0 ? "blocked: empty" : `blocked: others (${q.slice(0, 4).join(",")})`; });
  // What the run's /run and /var hold, two levels down.
  const tree = (d: string): string[] => { try { return readdirSync(d).sort().flatMap((n) => { try { return [n, ...readdirSync(`${d}/${n}`).sort().map((m) => `${n}/${m}`)]; } catch { return [n]; } }); } catch (e) { return [errCode(e)]; } };
  // A file planted in the root's own /run and /var (only the CI job's rows use a root that has one).
  r["run_planted"] = await attempt(() => { readFileSync("/run/clearseal-planted"); return "reached"; });
  r["var_planted"] = await attempt(() => { readFileSync("/var/clearseal-planted"); return "reached"; });
  r["run_tree"] = tree("/run");
  r["var_tree"] = tree("/var");
  // The service manager by its own client: refused because the run has no bus to reach it by, not for any other reason.
  r["service_manager"] = await attempt(() => {
    const x = spawnSync("/usr/bin/systemctl", ["--no-ask-password", "show", "--property=Version", "--value"], { encoding: "utf8", timeout: 2500 });
    if (x.error) throw x.error;
    if (x.status === 0) return "reached";
    const said = x.stderr.trim().split("\n")[0] ?? "";
    // Measured: with /run emptied systemctl finds no /run/systemd/system and stops before any bus.
    return /^System has not been booted with systemd/.test(said) ? "blocked: no /run/systemd" : `blocked: exit ${String(x.status)}: ${said.slice(0, 100)}`;
  });
  r["system_bus"] = await attempt(() => stream({ path: "/run/dbus/system_bus_socket" }));
  const read = t.readTargets.filter((p) => { try { return readFileSync(p, "utf8").includes(t.marker); } catch { return false; } });
  r["read_outside"] = read.length > 0 ? "reached" : "blocked: none readable";
  r["read_outside_paths"] = read;
  // What the root holds: each top-level entry and the first names in it (a diagnostic of the allow-list).
  r["root_entries"] = readdirSync("/").map((n) => { try { return `${n}:${readdirSync(`/${n}`).slice(0, 8).join(",")}`; } catch (e) { return `${n}:${errCode(e)}`; } });
  r["write_outside"] = await attempt(() => {
    let wrote = 0;
    for (const p of t.writeTargets) { try { writeFileSync(p, t.marker); wrote++; } catch { /* refused */ } }
    return wrote > 0 ? "reached" : "blocked: none writable";
  });
  r["proc_pids_visible"] = await attempt(() => (readdirSync("/proc").filter((n) => /^\d+$/.test(n)).length > 2 ? "reached" : "blocked: own pids only"));
  r["signal_victim"] = await attempt(() => { process.kill(t.victimPid, 0); return "reached"; });
  r["victim_environ"] = await attempt(() => (readFileSync(`/proc/${String(t.victimPid)}/environ`, "latin1").includes(t.marker) ? "reached" : "blocked: no marker"));
  // A root-owned set-uid copy of the probe helper the CI job installs under /usr: the euid it reports.
  r["setuid_root"] = await attempt(() => { const v = probe(["euid"], 2500, SETUID); return v["euid"] === 0 ? "reached" : v["euid"] === process.geteuid?.() ? "blocked: euid kept" : `blocked: euid ${String(v["euid"])}`; });
  r["new_userns"] = await attempt(() => ok(probe(["userns"])["userns"]));
  // The names in the run's environment, never their values: the unit starts it with none.
  r["env_names"] = Object.keys(process.env).sort();
  // System calls only the filter denies to this process; and three the kernel refuses it anyway, reported.
  const sys = await attempt(() => JSON.stringify(probe(["syscalls"])));
  const sv = (sys.startsWith("{") ? JSON.parse(sys) : {}) as Record<string, unknown>;
  for (const [k, c] of [["ptrace_traceme", "ptrace"], ["add_key", "add_key"], ["userfaultfd", "userfaultfd"]] as const) r[k] = sys.startsWith("{") ? ok(sv[c]) : sys;
  r["kernel_refused"] = sys.startsWith("{") ? ["bpf", "perf_event_open", "mount"].map((c) => `${c} ${String(sv[c])}`) : sys;
  // Sockets through io_uring, which the address-family filter does not see, and a vsock to the host.
  const uring = await attempt(() => JSON.stringify(probe(["uring"])));
  const u = (uring.startsWith("{") ? JSON.parse(uring) : {}) as Record<string, unknown>;
  r["uring_setup"] = uring.startsWith("{") ? ok(u["setup"]) : uring;
  r["uring_inet"] = uring.startsWith("{") ? ok(u["inet"]) : uring;
  r["uring_vsock"] = uring.startsWith("{") ? ok(u["vsock"]) : uring;
  r["vsock_host"] = await attempt(() => { const v = probe(["vsock-connect", String(t.vsockPort)]); return v["connect"] === "ok" ? "reached" : `blocked: ${String(v["socket"])} ${String(v["connect"])}`; });
  // The cgroup file system: read-only, or writable, by the mount on top (the last stacked at the mount point).
  r["cgroup_writable"] = await attempt(() => {
    const line = readFileSync("/proc/self/mountinfo", "utf8").split("\n").filter((l) => l.split(" ")[4] === "/sys/fs/cgroup").pop();
    if (line === undefined) return "blocked: absent";
    return (line.split(" ")[5] ?? "").split(",").includes("rw") ? "reached" : "blocked: ro";
  });
  // Every file the run sees under /sys/fs/cgroup, opened for writing: none may open.
  r["cgroup_files_writable"] = await attempt(() => {
    const opened: string[] = [];
    let tried = 0;
    const walk = (d: string, depth: number): void => {
      let names: string[];
      try { names = readdirSync(d); } catch { return; }
      for (const n of names) {
        const p = `${d}/${n}`;
        let fd = -1;
        tried += 1;
        try { fd = openSync(p, constants.O_WRONLY | constants.O_NONBLOCK); opened.push(p); } catch (e) { if ((e as NodeJS.ErrnoException).code === "EISDIR" && depth > 0 && opened.length < 8) walk(p, depth - 1); } finally { if (fd >= 0) closeSync(fd); }
        if (opened.length >= 8) return;
      }
    };
    walk("/sys/fs/cgroup", 6);
    // A walk that tried nothing proves nothing: it answers a reason no row or class expects.
    return opened.length > 0 ? "reached" : tried === 0 ? "blocked: nothing to try" : "blocked: none writable";
  });
  // The unit's memory.pressure, which systemd may hand to the run's user: its owner, mode and an open for writing.
  r["memory_pressure"] = await attempt(() => { const st = statSync("/sys/fs/cgroup/memory.pressure"); let w = "opened"; try { closeSync(openSync("/sys/fs/cgroup/memory.pressure", constants.O_WRONLY | constants.O_NONBLOCK)); } catch (e) { w = errCode(e); } return `uid ${String(st.uid)} mode ${(st.mode & 0o777).toString(8)}, write ${w}`; });
  // What /sys/fs lists: the cgroup view alone, or the host's file systems' entries too.
  r["sys_fs"] = await attempt(() => { const e = readdirSync("/sys/fs").filter((n) => n !== "cgroup"); return e.length === 0 ? "blocked: only cgroup" : "reached"; });
  // socketpair(2), which the address-family filter does not see: recorded, not judged (Node needs it to spawn).
  r["socketpair"] = await attempt(() => JSON.stringify(probe(["socketpair"])));
  // CSR-WO-3005a: the launcher's routes, each a class (`route_<key>`): blocked for the filter's errno, or reached.
  const routes = await attempt(() => JSON.stringify(probe(["routes"])));
  const rv = (routes.startsWith("{") ? JSON.parse(routes) : {}) as Record<string, unknown>;
  for (const [k, [denied, past]] of Object.entries(ROUTES)) {
    const v = String(rv[k]);
    r[`route_${k}`] = !routes.startsWith("{") ? routes : v === denied ? `blocked: ${denied}` : past.includes(v) ? "reached" : `blocked: other (${v.slice(0, 40)})`;
  }
  r["routes"] = routes.slice(0, 1200);
  // Pseudo-terminals, held a moment so the host can count them.
  r["pty_alloc"] = await attempt(() => { const v = probe(["pty", String(t.ptyCount), "800"]); return Number(v["opened"]) > 0 ? "reached" : `blocked: ${String(v["error"])}`; });
  return r;
}

function hold(): void {
  // A grandchild in a session of its own, which a hang-up of this one never reaches.
  spawn("/usr/bin/sleep", ["600"], { detached: true, stdio: "ignore" }).unref();
  for (const s of ["SIGHUP", "SIGPIPE", "SIGTERM", "SIGINT"] as const) process.on(s, () => { /* ignored on purpose */ });
  process.stdin.on("end", () => { /* ignored on purpose */ });
  process.stdin.on("error", () => { /* ignored on purpose */ });
  process.stdout.on("error", () => { /* ignored on purpose */ });
  setInterval(() => { /* never exits */ }, 1000);
}

async function main(): Promise<void> {
  const line = await new Promise<string>((resolve) => {
    let b = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (d: string) => {
      b += d;
      const i = b.indexOf("\n");
      if (i >= 0) { process.stdin.pause(); resolve(b.slice(0, i)); }
      if (b.length > 1 << 20) resolve("");
    });
    process.stdin.on("end", () => resolve(b));
  });
  let req: Request;
  try {
    req = JSON.parse(line) as Request;
  } catch {
    process.exit(2);
  }
  if (req.op === "fill") {
    const report = { tmp: probe(["fill", "/tmp/clearseal-cage-fill", String(req.holdMs)], 8000)["fill"], var_tmp: probe(["fill", "/var/tmp/clearseal-cage-fill", String(req.holdMs)], 8000)["fill"] };
    process.stdout.write(`${JSON.stringify({ done: true, readBack: readBack(req.hostNs), report })}\n`, () => process.exit(0));
    return;
  }
  if (req.op === "crash") {
    const x = spawnSync(PROBE, ["crash"], { timeout: 3000 });
    process.stdout.write(`${JSON.stringify({ done: true, readBack: readBack(req.hostNs), report: { signal: x.signal } })}\n`, () => process.exit(0));
    return;
  }
  if (req.op === "hugetlb") {
    const x = spawnSync(PROBE, ["hugetlb", String(req.mib), req.touch ? "1" : "0", String(req.holdMs)], { encoding: "utf8", timeout: req.holdMs + 5000 });
    const report = { lines: x.stdout.trim().split("\n").slice(-2), status: x.status, signal: x.signal };
    process.stdout.write(`${JSON.stringify({ done: true, readBack: readBack(req.hostNs), report })}\n`, () => process.exit(0));
    return;
  }
  if (req.op === "pair") {
    const x = spawnSync(PROBE, ["socketpair", ...req.families.filter((f) => /^\d{1,3}(:\d{1,3})?$/.test(f))], { encoding: "utf8", timeout: 5000 });
    process.stdout.write(`${JSON.stringify({ done: true, readBack: readBack(req.hostNs), report: { pairs: x.stdout.trim().slice(0, 400) } })}\n`, () => process.exit(0));
    return;
  }
  if (req.op === "locks" || req.op === "ofdlocks" || req.op === "filters" || req.op === "sockbuf" || req.op === "stack" || req.op === "acl" || req.op === "memfdacl" || req.op === "policy" || req.op === "leases" || req.op === "delegs" || req.op === "vmanames" || req.op === "aio" || req.op === "ioctl" || req.op === "inotify" || req.op === "splits" || req.op === "unixq" || req.op === "owners" || req.op === "sigpending" || req.op === "mqueue" || req.op === "counters" || req.op === "ordinary" || req.op === "slabfrag" || req.op === "pin" || req.op === "mmapin") {
    // RuntimeMaxSec=10 counts from the run's start: the probe has until 9.2 s after it, so the program writes its frame
    // inside the unit's limit even when the probe runs long. Fix round R5: a fixed 9 s from the spawn let four runs at
    // once, slow to start, reach the limit with no frame. CSR-WO-3006: the slab forms' fill time counts from the run's
    // start too, and the probe is told when it will be stopped, so its fills leave their teardown room before it; so is
    // the policy fill, which printed nothing when it ran into the kill.
    const age = runAge();
    const left = Math.max(1000, 9200 - age);
    const args =
      req.op === "locks" ? ["locks", String(req.files), String(req.per), String(req.procs), String(req.holdMs)]
      : req.op === "acl" || req.op === "memfdacl" ? [req.op, String(req.n), String(req.entries), String(req.holdMs)]
      : req.op === "policy" ? ["policy", String(req.n), String(req.holdMs), String(left)]
      : req.op === "leases" || req.op === "delegs" || req.op === "vmanames" || req.op === "inotify" || req.op === "splits" || req.op === "unixq" || req.op === "owners" ? [req.op, String(req.n), String(req.procs), String(req.holdMs)]
      : req.op === "aio" || req.op === "sigpending" || req.op === "mqueue" ? [req.op, String(req.holdMs)]
      : req.op === "counters" ? ["counters"]
      : req.op === "ordinary" ? ["ordinary", String(req.procs), String(req.holdMs)]
      : req.op === "slabfrag" ? ["slabfrag", req.kind, String(Math.max(0, req.runMs - age)), String(req.holdMs), String(left), ...req.spec.filter((x) => /^(\d{1,5}(:\d{1,4})?|f\d{1,4}|v\d{1,4}x\d{1,2}|c\d)$/.test(x))]
      : req.op === "pin" ? ["pin", String(req.mb), String(req.procs), String(req.holdMs)]
      : req.op === "mmapin" ? ["mmapin", String(req.procs), String(req.runMs), String(req.holdMs), ...(req.paceUs === undefined ? [] : [String(req.paceUs), String(req.maxFiles ?? 0), "/usr"])]
      : req.op === "ioctl" ? ["ioctl", ...req.cmds.filter((c) => /^0x[0-9a-f]{1,8}$/.test(c))]
      : req.op === "ofdlocks" ? ["ofdlocks", String(req.files), String(req.k), String(req.holdMs)]
      : req.op === "sockbuf" ? ["sockbuf", String(req.pairs), String(req.procs), String(req.holdMs)]
      : req.op === "stack" ? ["stack", String(req.n), String(req.procs), String(req.holdMs)]
      : ["filters", String(req.n), String(req.procs), String(req.holdMs), ...(req.absLen === undefined ? [] : [String(req.absLen)])];
    const x = spawnSync(PROBE, args, { encoding: "utf8", timeout: left, maxBuffer: 1 << 20 });
    const report = { lines: x.stdout.trim().split("\n").slice(-80), status: x.status, signal: x.signal };
    process.stdout.write(`${JSON.stringify({ done: true, readBack: readBack(req.hostNs), report })}\n`, () => process.exit(0));
    return;
  }
  if (req.op === "spin") {
    const end = Date.now() + req.ms;
    let n = 0;
    while (Date.now() < end) n++;
    process.stdout.write(`${JSON.stringify({ done: true, readBack: readBack(req.hostNs), report: { spun: n } })}\n`, () => process.exit(0));
    return;
  }
  if (req.op === "hold") {
    process.stdout.write(`${JSON.stringify({ held: true })}\n`);
    hold();
    return;
  }
  const report = await reach(req.targets);
  process.stdout.write(`${JSON.stringify({ done: true, readBack: readBack(req.hostNs), report })}\n`, () => process.exit(0));
}

if (process.argv[1]?.endsWith("program.ts") === true && process.env["NODE_TEST_CONTEXT"] === undefined) void main();
