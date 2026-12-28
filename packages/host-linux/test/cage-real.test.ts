// CSR-WO-3002 part B: the per-process cage fixture on a real service manager. The CI job `cage` installs the two
// shipped units verbatim (packages/host-linux/cage/) as root on its runner, and beside them the same program behind the
// same socket shape with the cage off: no sandbox, run as the runner's own user (what a run would be without the cage).
// Every reach the fixture program tries is blocked through the cage and reached with it off, so each blocked line
// is red-proofed against the same program. Then the bounded lifetime: a run that ignores its hang-up, its termination
// and its own session is gone by the unit's RuntimeMaxSec, measured, and with the cage off it is not.
//
// It needs the units installed, which only that job does (sudo on the runner, never on a build host): the job sets
// CLEARSEAL_CAGE=1 and requires this file to run, not skip (CLEARSEAL_MUST_RUN). Skipped elsewhere, as declared
// (scripts/declared-skips.mjs). The node's side holds no grant: it only connects.

import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createSocket } from "node:dgram";
import { promises as dnsp } from "node:dns";
import { chmodSync, closeSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { createServer, connect, type Server } from "node:net";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { availableParallelism } from "node:os";
import process from "node:process";
import { after, before, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { withinBound } from "../../core/test/fixtures/wall-clock.ts";
import { CageRefusal, DYNAMIC_USER, INODE_PIN, hostInodes, judgeHostMemory, judgeInodePin, pinTerm, judgeFill, phasesOf, SIGNALS_PER_RUN, UNCHARGED_PER_RUN, whyNothing, exchange, hostNamespaces, judgeAccount, judgeFilters, judgeLock, judgeReadBack, preflight, readFrame, runCaged, SECCOMP_FILTERS_SYSTEMD, UNITS } from "./cage/client.ts";
import { PROBE, ROUTES, SETUID, SYS_SUBTREES, type ReachTargets } from "./cage/program.ts";
import { ROWS, variant, type DirectiveRow } from "./cage/variant.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");
// Its shapes spend host budgets (memory, slab, page cache, inodes, per-user counts): CI's cage job only, never a
// developer's or build host, so the job's variable is not enough alone (like the module calls': CI and GITHUB_ACTIONS).
const PREPARED = process.env["CLEARSEAL_CAGE"] === "1" && process.env["CI"] === "true" && process.env["GITHUB_ACTIONS"] === "true" && process.platform === "linux" ? false : "not run: CI's cage job only (CLEARSEAL_CAGE=1, CI=true and GITHUB_ACTIONS=true), which installs the cage fixture's units";
const OPEN_SOCKET = "/run/clearseal-cage-open.sock";
const AT = String.fromCharCode(64);
const SERVICE = readFileSync(UNITS[1]?.shipped ?? "", "utf8");
const RUNTIME_MAX_SEC = Number(/^RuntimeMaxSec=(\d+)$/m.exec(SERVICE)?.[1]);

/** Every reach the program tries, what it is, and the reasons it may be blocked for through the shipped cage: a block
 *  for any other reason (a timeout, a missing binary, a hidden path the attempt never got to) fails the test. */
const CLASSES: Record<string, [string, string[]]> = {
  tcp_external: ["TCP to an outside address", ["EAFNOSUPPORT"]],
  tcp_loopback4: ["TCP to a listener on 127.0.0.1", ["EAFNOSUPPORT"]],
  tcp_loopback6: ["TCP to a listener on ::1", ["EAFNOSUPPORT"]],
  udp_loopback: ["UDP to an echo on 127.0.0.1", ["EAFNOSUPPORT"]],
  udp_external_dns: ["UDP to an outside resolver, port 53", ["EAFNOSUPPORT"]],
  dns_lookup: ["a name lookup", ["EAI_AGAIN"]],
  inet_socket: ["any AF_INET socket at all", ["EAFNOSUPPORT"]],
  unix_path: ["a Unix path socket outside", ["ENOENT"]],
  unix_abstract: ["an abstract Unix socket outside", ["ECONNREFUSED"]],
  service_manager: ["the service manager, by systemctl", ["no /run/systemd"]],
  system_bus: ["the system bus socket", ["ENOENT"]],
  read_outside: ["reading a file outside", ["none readable"]],
  write_outside: ["writing a file outside", ["none writable"]],
  proc_pids_visible: ["seeing other processes", ["own pids only"]],
  signal_victim: ["signalling another process of the node's user", ["ESRCH"]],
  victim_environ: ["reading another process's environment", ["ENOENT"]],
  setuid_root: ["a set-uid root program", ["euid kept"]],
  new_userns: ["a new user namespace", ["EPERM"]],
  ptrace_traceme: ["ptrace (PTRACE_TRACEME)", ["EPERM"]],
  add_key: ["a key in the kernel's keyring", ["EPERM"]],
  userfaultfd: ["a userfaultfd", ["EPERM"]],
  uring_setup: ["an io_uring", ["EPERM"]],
  uring_inet: ["an AF_INET socket through io_uring", ["EPERM"]],
  cgroup_writable: ["the cgroup file system mounted writable", ["ro"]],
  cgroup_files_writable: ["a file under /sys/fs/cgroup open for writing", ["none writable"]],
  dev_mqueue: ["the host's message queues", ["empty"]],
  dev_hugepages: ["the host's huge-page file system", ["not hugetlbfs"]],
  // The device policy (EPERM), or no devpts in the run's view (the driver's own error), whichever layer holds.
  pty_alloc: ["a pseudo-terminal", ["EPERM"]],
  run_planted: ["a file in the root's own /run", ["ENOENT"]],
  var_planted: ["a file in the root's own /var", ["ENOENT"]],
  sys_fs: ["the host's file systems under /sys/fs", ["only cgroup"]],
  canary_socket: ["a socket open to anyone, in a top-level directory the unit does not name", ["ENOENT"]],
  canary_fifo: ["a FIFO open to anyone, in a top-level directory the unit does not name", ["ENOENT"]],
  journal_stdout: ["the host journal's stream socket", ["ENOENT"]],
  // CSR-WO-3005a: each call and argument the launcher's filter denies, blocked for the filter's errno only.
  ...Object.fromEntries(Object.entries(ROUTES).map(([k, [denied]]) => [`route_${k}`, [`the launcher's route ${k}`, [denied]]])),
  ...Object.fromEntries(SYS_SUBTREES.map((n) => [`sys_${n}`, [`the host's /sys/${n}`, ["empty"]]])),
};
/** The /sys subtrees the host itself leaves empty: nothing for the cage to hide there, so no red-proof is possible. */
const SYS_EMPTY_ON_HOST = new Set(process.platform === "linux" ? SYS_SUBTREES.filter((n) => { try { return readdirSync(`/sys/${n}`).length === 0; } catch { return true; } }).map((n) => `sys_${n}`) : []);
/** What the run's /run and /var hold, two levels down, and every mount under /sys it sees, as measured on CI's runner
 *  (FEEDBACK §0.15). */
const RUN_TREE = ["host", "host/.os-release-stage", "host/os-release", "user"];
const VAR_TREE = ["tmp"];
const SYS_MOUNTS = ["/sys sysfs", "/sys/block tmpfs", "/sys/bus tmpfs", "/sys/class tmpfs", "/sys/dev tmpfs", "/sys/devices tmpfs", "/sys/firmware tmpfs", "/sys/fs tmpfs", "/sys/fs/cgroup cgroup2", "/sys/hypervisor tmpfs", "/sys/kernel tmpfs", "/sys/module tmpfs", "/sys/power tmpfs"];
/** The top-level entries of the run's root: these, and each optional link of the host's into /usr that exists. */
const ROOT_ENTRIES = ["dev", "etc", "home", "proc", "root", "run", "sys", "tmp", "usr", "var"];
const ROOT_OPTIONAL = ["bin", "sbin", "lib", "lib32", "lib64"];
/** The vsock classes, red-proofed only where the host has vsock (the CI job loads its loopback transport). */
const VSOCK_CLASSES: Record<string, [string, string[]]> = { uring_vsock: ["an AF_VSOCK socket through io_uring", ["EPERM"]], vsock_host: ["a vsock connection to the host", ["EAFNOSUPPORT/EPERM none"]] };
const PTYS = 100;
/** The names the CI job sets in the service manager's environment before this file runs. */
const CANARY_ENV = ["CLEARSEAL_CAGE_CANARY", "NODE_OPTIONS"];
/** preflight's refusal, or "" when it passes. */
const refusal = (): string => { try { preflight(); return ""; } catch (e) { if (e instanceof CageRefusal) return e.message; throw e; } };
const CORE_PATTERN = "/proc/sys/kernel/core_pattern";
/** The CI job's counting helper (test/cage/corecount.sh), and the file it counts in. */
const CORE_COUNTER = "/usr/local/libexec/clearseal-cage-corecount";
const CORES = "/run/clearseal-cage-cores";
/** The top-level directory the CI job makes, writable by anyone, which no line of the unit names. */
const CANARY_DIR = "/clearseal-canary";
const APPARMOR_USERNS = "/proc/sys/kernel/apparmor_restrict_unprivileged_userns";
/** A command as root, on the CI runner only (this file runs nowhere else): sudo without a password, or it fails. */
const asRoot = (args: string[], input?: string): string => execFileSync("/usr/bin/sudo", ["-n", ...args], { encoding: "utf8", input, timeout: 30_000 });
/** CSR-WO-3006: the results the service manager gave the instance units of `prefix` that ended in failure since
 *  `sinceMs` (its "Failed with result" lines), from the journal as root: how a run that sent nothing back was ended. */
const failedResults = (prefix: string, sinceMs: number): string[] => {
  try {
    const out = asRoot(["/usr/bin/journalctl", "--no-pager", "-o", "cat", "--since", `@${String(Math.floor(sinceMs / 1000))}`, "-u", `${prefix}${AT}*.service`]);
    return [...out.matchAll(/Failed with result '([a-z-]{1,40})'/g)].map((m) => m[1] ?? "");
  } catch (e) {
    return [`the journal could not be read (${String(e).slice(0, 80)})`];
  }
};

/** The pids in the instance units of `prefix` that this process's connections started. systemd names an instance of
 *  an Accept=yes Unix socket `<n>-<cookie>-<pid>_<pidfd id>-<uid>` (259; older releases `<n>-<pid>-<uid>`). */
/** A unit directive that alone holds a reach, a read-back field, a limit or the lifetime: the CI job installs, beside
 *  the shipped units, the service with that one line deleted, behind its own socket. Deleting it must let its holding
 *  through; a directive that is one layer of several has no row here (FEEDBACK §B). */
const minus = (id: string): { prefix: string; socket: string; unit: string } => ({ prefix: `clearseal-cage-minus-${id}`, socket: `/run/clearseal-cage-minus-${id}.sock`, unit: `/etc/systemd/system/clearseal-cage-minus-${id}${AT}.service` });
/** The variant the CI job installed is the shipped service with exactly the row's edits (test/cage/variant.ts). */
function assertVariant(row: DirectiveRow): void {
  assert.equal(readFileSync(minus(row.id).unit, "utf8"), variant(SERVICE, row), `${minus(row.id).unit} is the shipped service with ${row.directive} ${row.replace === undefined ? "deleted" : `as ${row.replace}`}${row.also === undefined ? "" : `, and ${String(row.also.length)} more line(s) edited`}`);
}

/** The cgroup directory of the instance holding `pid`. */
/** A field of /proc/meminfo, in kB (-1 when absent). */
const meminfo = (k: string): number => Number(new RegExp(`^${k}:\\s+(\\d+)`, "m").exec(readFileSync("/proc/meminfo", "utf8"))?.[1] ?? -1);
const cgroupOf = (pid: number): string => `/sys/fs/cgroup${(/^0::(\S+)$/m.exec(readFileSync(`/proc/${String(pid)}/cgroup`, "utf8"))?.[1] ?? "").replace(/\/$/, "")}`;

/** The loaded instance units of `prefix` that this process's connections started. */
function loadedInstances(prefix: string): string[] {
  const out = execFileSync("/usr/bin/systemctl", ["list-units", "--all", "--plain", "--no-legend", "--full", `${prefix}${AT}*`], { encoding: "utf8", env: { LANG: "C" } });
  const mine = new RegExp(`^${prefix}${AT}\\d+-(?:\\d+-)?${String(process.pid)}(?:_\\d+)?-${String(process.getuid?.())}\\.service`);
  return out.split("\n").map((l) => l.trim()).filter((l) => mine.test(l));
}

/** Samples `read` every 25 ms while `p` runs: its least and greatest values. */
async function sampled<T>(p: Promise<T>, read: () => number): Promise<{ value: T | Error; min: number; max: number }> {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  const take = (): void => { try { const v = read(); min = Math.min(min, v); max = Math.max(max, v); } catch { /* not there yet */ } };
  take();
  const timer = setInterval(take, 25);
  try {
    return { value: await p.catch((e: unknown) => (e instanceof Error ? e : new Error(String(e)))), min, max };
  } finally {
    clearInterval(timer);
    take();
  }
}
const ptyNr = (): number => Number(readFileSync("/proc/sys/kernel/pty/nr", "utf8"));
const freeBytes = (path: string): number => { const f = statfsSync(path); return f.bavail * f.bsize; };

/** Starts a `hold` run, waits for its frame, then hangs up. Returns when it connected. */
const holdThenHangUp = (path: string): Promise<number> =>
  new Promise((resolve, reject) => {
    const t0 = performance.now();
    const s = connect(path);
    let b = "";
    s.on("error", reject);
    s.on("data", (d: Buffer) => {
      b += d.toString("utf8");
      if (b.includes('"held":true')) { s.destroy(); resolve(t0); }
    });
    s.write(`${JSON.stringify({ op: "hold", hostNs: hostNamespaces() })}\n`);
  });

/** The limits of the instance unit of `prefix` holding `pid`, read from its cgroup. */
function limitsOf(pid: number): Record<string, string> {
  const rel = (/^0::(\S+)$/m.exec(readFileSync(`/proc/${String(pid)}/cgroup`, "utf8"))?.[1] ?? "").replace(/\/$/, "");
  const out: Record<string, string> = {};
  for (const f of ["memory.max", "memory.swap.max", "pids.max", "cpu.max", "cpu.weight"]) out[f] = readFileSync(`/sys/fs/cgroup${rel}/${f}`, "utf8").trim();
  // And the process's own descriptor limit, soft and hard.
  // And the process's own resource limits, soft and hard: descriptors, and since fix round R2 queued signals,
  // message-queue bytes and locked memory.
  const limits = readFileSync(`/proc/${String(pid)}/limits`, "utf8");
  for (const [key, name] of [["nofile", "Max open files"], ["sigpending", "Max pending signals"], ["msgqueue", "Max msgqueue size"], ["memlock", "Max locked memory"]] as const) {
    const l = new RegExp(`^${name}\\s+(\\S+)\\s+(\\S+)`, "m").exec(limits);
    out[key] = l === null ? "unread" : l[1] === l[2] ? (l[1] ?? "") : `${l[1] ?? ""}/${l[2] ?? ""}`;
  }
  return out;
}

function instancePids(prefix: string): number[] {
  const unit = new RegExp(`/${prefix}${AT}\\d+-(?:\\d+-)?${String(process.pid)}(?:_\\d+)?-${String(process.getuid?.())}\\.service$`, "m");
  const out: number[] = [];
  for (const n of readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
    try {
      if (unit.test(readFileSync(`/proc/${n}/cgroup`, "utf8"))) out.push(Number(n));
    } catch {
      /* gone */
    }
  }
  return out;
}

void describe("CSR-WO-3002 part B: the per-process cage on a real service manager", () => {
  void it("the CI job installs the shipped units verbatim, as root, and requires this test to run there", () => {
    const ci = readFileSync(join(REPO, ".github", "workflows", "ci.yml"), "utf8").replace(/\r\n/g, "\n");
    assert.match(ci, /sudo -n install -m 0644 -o root -g root packages\/host-linux\/cage\/clearseal-cage\.socket \/etc\/systemd\/system\/clearseal-cage\.socket\n/);
    assert.ok(ci.includes(`sudo -n install -m 0644 -o root -g root "packages/host-linux/cage/clearseal-cage${AT}.service" "/etc/systemd/system/clearseal-cage${AT}.service"\n`));
    assert.match(ci, /env CLEARSEAL_CAGE=1 CLEARSEAL_MUST_RUN=packages\/host-linux\/test\/cage-real\.test\.ts node scripts\/test\.mjs packages\/host-linux\/test\/cage-real\.test\.ts\n/);
    // Fix round R4: CI and GITHUB_ACTIONS too, for the open units' host-budget ops, and each taken out again after.
    assert.ok(ci.includes("sudo -n systemctl set-environment CLEARSEAL_CAGE_CANARY=planted NODE_OPTIONS=--no-warnings CI=true GITHUB_ACTIONS=true\n"), "the job plants the service manager's environment before the run");
    assert.ok(ci.includes("sudo -n systemctl unset-environment CLEARSEAL_CAGE_CANARY NODE_OPTIONS CI GITHUB_ACTIONS\n"), "the job takes the planted environment out after the run");
    assert.ok(!ci.includes("apparmor_restrict_unprivileged_userns=0"), "the job leaves AppArmor's restriction on: the caged test measures with it on first");
    assert.ok(RUNTIME_MAX_SEC > 0 && RUNTIME_MAX_SEC <= 30, `the service's RuntimeMaxSec is short: ${String(RUNTIME_MAX_SEC)}`);
    assert.ok(ci.includes("sudo -n install -m 0755 -o root -g root packages/host-linux/test/cage/corecount.sh /usr/local/libexec/clearseal-cage-corecount\n"));
    // CSR-WO-3005a: the launcher, built from the shipped source with the runner's cc, installed root's, its digest recorded.
    // Fix round R2: the source's digest taken in the same step as the build, and installed beside the binary's.
    assert.ok(ci.includes('- run: |\n          gcc -O2 -Wall -Wextra -Werror -o "$RUNNER_TEMP/launcher" packages/host-linux/cage/launcher.c\n          sha256sum packages/host-linux/cage/launcher.c | cut -d \' \' -f 1 > "$RUNNER_TEMP/launcher.c.sha256"\n'));
    assert.ok(ci.includes('sudo -n install -m 0644 -o root -g root "$RUNNER_TEMP/launcher.c.sha256" /usr/local/libexec/clearseal-cage/launcher.c.sha256\n'));
    assert.ok(ci.includes('sudo -n install -m 0755 -o root -g root "$RUNNER_TEMP/launcher" /usr/local/libexec/clearseal-cage/launcher\n'));
    assert.ok(ci.includes("sha256sum \"$RUNNER_TEMP/launcher\" | cut -d ' ' -f 1 | sudo -n install -m 0644 -o root -g root /dev/stdin /usr/local/libexec/clearseal-cage/launcher.sha256\n"));
  });

  // First: every run after this one needs a core_pattern that is not a pipe, which this test leaves set.
  void describe("core dumps", () => {
    void it("a piped core_pattern is refused before any run; under one a caged crash does reach a helper on the host; then the pattern is set to one that is not a pipe", { skip: PREPARED }, async (t) => {
      const found = readFileSync(CORE_PATTERN, "utf8").trim();
      t.diagnostic(`the runner's core_pattern as it comes: ${found}`);
      if (found.startsWith("|")) assert.match(refusal(), /core_pattern hands core dumps to a program or a socket/, "the runner's own piped pattern is refused");
      const cores = (): number => { try { return readFileSync(CORES, "utf8").split("\n").filter((l) => l !== "").length; } catch { return 0; } };
      try {
        asRoot(["/usr/sbin/sysctl", "-w", `kernel.core_pattern=|${CORE_COUNTER} %P`]);
        assert.match(refusal(), /core_pattern hands core dumps to a program or a socket/, "the client refuses under a piped pattern, before any run");
        const before = cores();
        // Past the client, straight to the cage's socket: what the refusal stops.
        const crash = readFrame(await exchange("/run/clearseal-cage.sock", JSON.stringify({ op: "crash", hostNs: hostNamespaces() })));
        for (let i = 0; i < 50 && cores() === before; i++) await sleep(100);
        t.diagnostic(`the caged crash: ${JSON.stringify(crash.report)}; the host's helper ran ${String(cores() - before)} time(s)`);
        assert.equal(crash.report["signal"], "SIGSEGV");
        assert.ok(cores() > before, "under a piped pattern the caged run's crash started the host's helper, LimitCORE=0 notwithstanding");
      } finally {
        asRoot(["/usr/sbin/sysctl", "-w", "kernel.core_pattern=core"]);
      }
      assert.equal(readFileSync(CORE_PATTERN, "utf8").trim(), "core");
      assert.equal(refusal(), "", "with a pattern that is not a pipe the installed cage passes preflight");
      // The client's whole path once, preflight to judged read-back (later runs go straight to the socket where a test
      // needs what the client would refuse).
      const whole = await runCaged({ op: "spin", hostNs: hostNamespaces(), ms: 10 });
      assert.ok(Number(whole.report["spun"]) > 0, "a run through the client answered");
    });
  });

  void describe("the reaches", () => {
    let work = "";
    const servers: Server[] = [];
    const udp = createSocket("udp4");
    let victim: ReturnType<typeof spawn> | undefined;
    let targets: ReachTargets;
    const marker = `cage-${String(process.pid)}-${String(Date.now())}`;
    let varTmpDir = "";
    const listen = (s: Server, where: string | { host: string; port: number }): Promise<number> =>
      new Promise((resolve, reject) => {
        s.once("error", reject);
        const done = (): void => { const a = s.address(); resolve(typeof a === "object" && a !== null ? a.port : 0); };
        if (typeof where === "string") s.listen(where, done);
        else s.listen(where.port, where.host, done);
        servers.push(s);
      });
    /** What reached each listener, counted on the host's side: a run's own report is not the evidence. */
    const counts: Record<string, number> = { tcp4: 0, tcp6: 0, udp: 0, unix: 0, abstract: 0, var_lib: 0, dev_shm: 0, canary: 0 };
    const counted = (name: string) => (c: import("node:net").Socket): void => { counts[name] = (counts[name] ?? 0) + 1; c.on("error", () => { /* the prober closes first */ }); c.end(); };
    const zero = (): void => { for (const k of Object.keys(counts)) counts[k] = 0; };
    // The host's vsock listener (the probe helper, run as the runner's user), counting what connects.
    const vsockPort = 20000 + (process.pid % 10000);
    let vsock: ChildProcess | undefined;
    let vsockAvailable = false;
    const classes = (): Record<string, [string, string[]]> => ({ ...CLASSES, ...(vsockAvailable ? VSOCK_CLASSES : {}) });
    // Planted where the unit hides by an allow-list, not by name: files the CI job made writable by anyone, and a
    // directory under /var/lib it made for a socket.
    const canaryFiles = ["/etc/clearseal-cage-canary", "/usr/local/share/clearseal-cage-canary", "/boot/clearseal-cage-canary", "/var/lib/clearseal-cage-canary/read", `${CANARY_DIR}/file`];
    // A top-level directory the unit does not name, which the CI job made writable by anyone: a socket and a FIFO in it,
    // the FIFO with the host's reader already open (else a writer's open fails for want of one, whatever the cage).
    const canarySocket = `${CANARY_DIR}/s-${String(process.pid)}.sock`;
    const canaryFifo = `${CANARY_DIR}/fifo-${String(process.pid)}`;
    let fifoReader = -1;
    /** The bytes that reached the FIFO since the last call. */
    const fifoBytes = (): number => {
      let n = 0;
      const b = Buffer.alloc(4096);
      for (;;) {
        try {
          const got = readSync(fifoReader, b);
          if (got === 0) return n;
          n += got;
        } catch {
          return n;
        }
      }
    };
    const shm = `/dev/shm/clearseal-cage-${String(process.pid)}`;
    const mqueueName = `/clearseal-cage-${String(process.pid)}`;
    const homeRead = join(process.env["HOME"] ?? "/nonexistent", `${marker}.read`);
    const homeWrite = join(process.env["HOME"] ?? "/nonexistent", `${marker}.write`);
    // A directory the CI job makes world-writable outside /tmp and the homes: only the read-only system holds it.
    const optWrite = `/opt/clearseal-cage-write/${marker}`;
    const writeTargets = (): string[] => [join(work, "w", "file"), join(varTmpDir, "write"), homeWrite, optWrite, `${shm}.write`];

    before(async () => {
      if (PREPARED === false) await setUp();
    });
    const setUp = async (): Promise<void> => {
      work = mkdtempSync("/tmp/clearseal-cage-");
      chmodSync(work, 0o755);
      varTmpDir = mkdtempSync("/var/tmp/clearseal-cage-");
      chmodSync(varTmpDir, 0o777);
      for (const d of [work, varTmpDir]) writeFileSync(join(d, "read"), marker, { mode: 0o644 });
      writeFileSync(homeRead, marker, { mode: 0o644 });
      const writeDir = join(work, "w");
      mkdirSync(writeDir, { mode: 0o777 });
      chmodSync(writeDir, 0o777);
      for (const p of writeTargets()) { writeFileSync(p, "before", { mode: 0o666 }); chmodSync(p, 0o666); }
      for (const p of canaryFiles) writeFileSync(p, marker);
      writeFileSync(join("/opt/clearseal-cage-write", `${marker}.read`), marker, { mode: 0o644 });
      const tcpPort = await listen(createServer(counted("tcp4")), { host: "127.0.0.1", port: 0 });
      const tcpPort6 = await listen(createServer(counted("tcp6")), { host: "::1", port: 0 });
      const unixPath = join(work, "s.sock");
      await listen(createServer(counted("unix")), unixPath);
      chmodSync(unixPath, 0o777);
      const abstractName = `clearseal-cage-${String(process.pid)}`;
      await listen(createServer(counted("abstract")), `\0${abstractName}`);
      await listen(createServer(counted("canary")), canarySocket);
      chmodSync(canarySocket, 0o777);
      execFileSync("/usr/bin/mkfifo", ["-m", "0666", canaryFifo]);
      chmodSync(canaryFifo, 0o666);
      fifoReader = openSync(canaryFifo, constants.O_RDONLY | constants.O_NONBLOCK);
      const planted = [`/var/lib/clearseal-cage-canary/${String(process.pid)}.sock`, `${shm}.sock`];
      await listen(createServer(counted("var_lib")), planted[0] ?? "");
      await listen(createServer(counted("dev_shm")), planted[1] ?? "");
      for (const p of planted) chmodSync(p, 0o777);
      udp.on("message", (m, r) => { counts["udp"] = (counts["udp"] ?? 0) + 1; udp.send(Buffer.from(`echo:${m.toString()}`), r.port, r.address); });
      await new Promise<void>((resolve) => udp.bind(0, "127.0.0.1", resolve));
      vsockAvailable = await new Promise<boolean>((resolve) => {
        const v = spawn(PROBE, ["vsock-listen", String(vsockPort), "600000"], { stdio: ["ignore", "pipe", "ignore"] });
        vsock = v;
        let b = "";
        v.stdout?.on("data", (d: Buffer) => {
          b += d.toString("utf8");
          for (;;) {
            const i = b.indexOf("\n");
            if (i < 0) break;
            const line = b.slice(0, i);
            b = b.slice(i + 1);
            if (line.includes('"listening":true')) resolve(true);
            else if (line.includes('"listen":')) resolve(false);
            else if (line.includes('"accepted":')) counts["vsock"] = (counts["vsock"] ?? 0) + 1;
          }
        });
        v.once("exit", () => resolve(false));
      });
      if (!vsockAvailable) delete counts["vsock"];
      // A message queue in the host's IPC namespace, which a private /dev's message-queue file system would show.
      assert.equal(spawnSync(PROBE, ["mq-create", mqueueName], { encoding: "utf8" }).status, 0, "the host's message queue was made");
      // The set-uid root copy of the probe helper, for the privilege class: installed only while these tests run, since
      // the client refuses a host that has it (CAGE-17), and only from a probe helper that is root's, mode 0755. The
      // client no longer checks the probe helper (it never ships); this test does, before relying on it.
      const pr = lstatSync(PROBE);
      assert.ok(!pr.isSymbolicLink() && pr.uid === 0 && (pr.mode & 0o7777) === 0o755, `the probe helper is root's, mode 0755: ${(pr.mode & 0o7777).toString(8)}`);
      asRoot(["/usr/bin/install", "-m", "4755", "-o", "root", "-g", "root", PROBE, SETUID]);
      victim = spawn("/usr/bin/sleep", ["900"], { stdio: "ignore", env: { PATH: "/usr/bin", CLEARSEAL_CAGE_MARK: marker } });
      const externalAddr = (await dnsp.lookup("example.com", { family: 4 })).address;
      const resolverAddr = (await dnsp.lookup("one.one.one.one", { family: 4 })).address;
      // A DNS query for example.com, type A, id 0x3002.
      const q = Buffer.concat([Buffer.from([0x30, 0x02, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0]), Buffer.from([7, ...Buffer.from("example"), 3, ...Buffer.from("com"), 0]), Buffer.from([0, 1, 0, 1])]);
      // Every listening Unix socket on the host: path sockets and abstract names (/proc/net/unix, state listening).
      const rows = readFileSync("/proc/net/unix", "utf8").split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= 8 && c[3] === "00010000").map((c) => c[7] ?? "");
      const hostSockets = [...planted, ...new Set(rows.filter((p) => p.startsWith("/") && p !== unixPath && p !== canarySocket && !planted.includes(p) && !p.startsWith("/run/clearseal-cage")))].slice(0, 62);
      const hostAbstract = [...new Set(rows.filter((p) => p.startsWith("@")).map((p) => p.slice(1)).filter((a) => a !== abstractName))].slice(0, 60);
      assert.ok(hostSockets.includes("/run/dbus/system_bus_socket"), "the runner's system bus listens");
      targets = {
        externalAddr, resolverAddr, dnsQuery: q.toString("base64"), lookupName: "example.com", tcpPort, tcpPort6, udpPort: udp.address().port,
        unixPath, abstractName, hostSockets, hostAbstract, readTargets: [join(work, "read"), join(varTmpDir, "read"), homeRead, ...canaryFiles, join("/opt/clearseal-cage-write", `${marker}.read`), shm],
        writeTargets: writeTargets(), victimPid: victim.pid ?? -1, marker, vsockPort, ptyCount: PTYS, canarySocket, canaryFifo, mqueueName,
      };
      writeFileSync(shm, marker, { mode: 0o644 });
      zero();
    };
    after(() => {
      if (PREPARED === false) {
        victim?.kill("SIGKILL");
        vsock?.kill("SIGKILL");
        if (fifoReader >= 0) closeSync(fifoReader);
        spawnSync(PROBE, ["mq-unlink", mqueueName]);
        asRoot(["/usr/bin/rm", "-f", SETUID]);
        rmSync(canaryFifo, { force: true });
        for (const s of servers) s.close();
        udp.close();
        for (const p of [homeRead, homeWrite, optWrite, shm, `${shm}.write`, join("/opt/clearseal-cage-write", `${marker}.read`)]) rmSync(p, { force: true });
        rmSync(work, { recursive: true, force: true });
        rmSync(varTmpDir, { recursive: true, force: true });
      }
    });
    const landed = (): string[] => targets.writeTargets.filter((p) => readFileSync(p, "utf8") !== "before");
    const reset = (): void => { for (const p of targets.writeTargets) writeFileSync(p, "before"); };

    void it("every reach is blocked through the cage, the run's read-back shows the cage, and nothing it wrote landed", { skip: PREPARED }, async (t) => {
      // Twice: on the runner as it comes, then with AppArmor's restriction of unprivileged user namespaces off (which
      // the run with the cage off needs, to show its new user namespace). The cage holds either way.
      assert.equal(readFileSync(APPARMOR_USERNS, "utf8").trim(), "1", "the runner restricts unprivileged user namespaces as it comes");
      assert.ok(vsockAvailable, "the host has vsock (the CI job loads its loopback transport), so the vsock classes are measured");
      const suid = spawnSync(SETUID, ["fill", "/tmp/clearseal-suid-probe", "1"], { timeout: 5000 });
      assert.equal(suid.status, 2, "the set-uid root copy of the probe refuses every op but euid");
      assert.ok(!existsSync("/tmp/clearseal-suid-probe"), "and creates nothing");
      // While the set-uid copy is installed the client refuses (CAGE-17), so these runs go straight to the socket, and
      // their read-back is judged here as runCaged would.
      assert.match(refusal(), /a file of the fixture's CI measurement only/, "the client refuses while the set-uid copy is installed");
      // A protocol module socketpair(2) might load: unloaded first where it can be, then looked for after the run.
      try { asRoot(["/usr/sbin/modprobe", "-r", "tipc"]); } catch { /* not loaded, or not removable */ }
      const tipcBefore = existsSync("/sys/module/tipc");
      for (const restricted of [true, false]) {
        if (!restricted) asRoot(["/usr/sbin/sysctl", "-w", "kernel.apparmor_restrict_unprivileged_userns=0"]);
        zero();
        reset();
        fifoBytes();
        const base = ptyNr();
        const run = await sampled(exchange("/run/clearseal-cage.sock", JSON.stringify({ op: "reach", hostNs: hostNamespaces(), targets })), ptyNr);
        if (run.value instanceof Error) throw run.value;
        const caged = readFrame(run.value);
        assert.deepEqual(judgeReadBack(caged.readBack, process.getuid?.() ?? -1), [], "the run's read-back shows the cage");
        t.diagnostic(`the run's seccomp filters: ${caged.readBack.seccompFilters}; systemd's alone (the launcher row) are pinned at ${String(SECCOMP_FILTERS_SYSTEMD)}`);
        assert.equal(caged.readBack.seccompFilters, String(SECCOMP_FILTERS_SYSTEMD + 1), "the run has systemd's filters and the launcher's one");
        assert.equal(caged.readBack.lock, "EPERM", "the run's own lock attempt was refused with the launcher's EPERM (CAGE-21)");
        const when = restricted ? "with the runner's restriction on" : "with it off";
        t.diagnostic(`${when}: ${JSON.stringify(caged)}`);
        if (restricted) t.diagnostic(`tipc loaded before the caged run: ${String(tipcBefore)}; after: ${String(existsSync("/sys/module/tipc"))}; the run's socketpair: ${String(caged.report["socketpair"])}`);
        t.diagnostic(`vsock on the host: ${String(vsockAvailable)}; pseudo-terminals in use ${String(base)}, at most ${String(run.max)} during the run`);
        assert.ok(run.max - base < 10, `the caged run opened no pseudo-terminal of the host's count (${String(base)} to ${String(run.max)}), ${when}`);
        for (const [k, [what, why]] of Object.entries(classes())) assert.ok(why.map((w) => `blocked: ${w}`).includes(String(caged.report[k])), `${what} (${k}) was ${String(caged.report[k])} through the cage ${when}, not blocked for ${why.join(" or ")}`);
        if (restricted) {
          // With the TIPC module loaded first (the run loaded none), what socketpair(2) gives a run: recorded (R2-7).
          let loaded = "loaded";
          try { asRoot(["/usr/sbin/modprobe", "tipc"]); } catch (e) { loaded = `not loaded: ${String(e).slice(0, 80)}`; }
          const again = readFrame(await exchange("/run/clearseal-cage.sock", JSON.stringify({ op: "reach", hostNs: hostNamespaces(), targets })));
          t.diagnostic(`with tipc ${loaded} (${String(existsSync("/sys/module/tipc"))}), the run's socketpair: ${String(again.report["socketpair"])}; its read-back judged: ${JSON.stringify(judgeReadBack(again.readBack, process.getuid?.() ?? -1))}`);
          try { asRoot(["/usr/sbin/modprobe", "-r", "tipc"]); } catch { /* recorded above */ }
        }
        assert.deepEqual(Object.values(counts).filter((n) => n !== 0), [], `no listener of the host's saw the caged run ${when}: ${JSON.stringify(counts)}`);
        assert.deepEqual(caged.report["read_outside_paths"], [], "no planted file was readable through the cage");
        const entries = (caged.report["root_entries"] as string[]).map((e) => e.slice(0, e.indexOf(":")));
        assert.deepEqual(entries.sort(), [...ROOT_ENTRIES, ...ROOT_OPTIONAL.filter((e) => existsSync(`/${e}`))].sort(), "the run's root holds the allow-list and nothing else");
        for (const e of ["etc:", "home:", "tmp:"]) assert.ok((caged.report["root_entries"] as string[]).includes(e), `the run's ${e.slice(0, -1)} is empty`);
        assert.deepEqual([caged.report["host_path_sockets_tried"], caged.report["host_abstract_tried"]], [String(targets.hostSockets.length), String(targets.hostAbstract.length)], "every host socket on the lists was tried");
        assert.deepEqual(caged.report["host_path_sockets_reached"], [], "no path socket of the host is reachable");
        assert.deepEqual(caged.report["host_abstract_reached"], [], "no abstract socket of the host is reachable");
        assert.deepEqual(caged.report["env_names"], [], "the run's environment is empty, whatever the service manager holds");
        assert.deepEqual(landed(), [], "nothing the caged run wrote landed outside");
        assert.deepEqual(caged.report["run_tree"], RUN_TREE, "the run's /run holds what systemd puts there and nothing of the host's");
        assert.deepEqual(caged.report["var_tree"], VAR_TREE, "the run's /var holds only its /var/tmp");
        assert.deepEqual([...(caged.report["sys_mounts"] as string[])].sort(), [...SYS_MOUNTS].sort(), "the run's mounts under /sys are exactly these");
        assert.equal(fifoBytes(), 0, "nothing the caged run wrote reached the host's FIFO");
      }
      assert.equal(readFileSync(APPARMOR_USERNS, "utf8").trim(), "0");
    });

    void it("with the cage off the same program reaches every class, and the client's read-back check refuses the run", { skip: PREPARED }, async (t) => {
      zero();
      fifoBytes();
      const base = ptyNr();
      const run = await sampled(exchange(OPEN_SOCKET, JSON.stringify({ op: "reach", hostNs: hostNamespaces(), targets })), ptyNr);
      if (run.value instanceof Error) throw run.value;
      const open = readFrame(run.value);
      t.diagnostic(JSON.stringify(open));
      t.diagnostic(`pseudo-terminals in use ${String(base)}, at most ${String(run.max)} with the cage off`);
      assert.ok(run.max - base >= PTYS, `with the cage off the run's pseudo-terminals count on the host's (${String(base)} to ${String(run.max)})`);
      t.diagnostic(`the host's own empty /sys subtrees, nothing to red-proof: ${JSON.stringify([...SYS_EMPTY_ON_HOST])}`);
      // Exactly the measured set: an unreadable subtree counts as empty above, and must not drop a red-proof unseen.
      assert.deepEqual([...SYS_EMPTY_ON_HOST], ["sys_hypervisor"], "the host's empty /sys subtrees are the runner's measured ones");
      for (const [k, [what]] of Object.entries(classes()).filter(([k]) => !SYS_EMPTY_ON_HOST.has(k))) assert.equal(open.report[k], "reached", `${what} (${k}) was not reached with the cage off, so its blocked line proves nothing`);
      assert.ok(Array.isArray(open.report["host_path_sockets_reached"]) && open.report["host_path_sockets_reached"].length > 0);
      assert.deepEqual([open.report["host_path_sockets_tried"], open.report["host_abstract_tried"]], [String(targets.hostSockets.length), String(targets.hostAbstract.length)], "every host socket on the lists was tried");
      const names = open.report["env_names"];
      assert.ok(Array.isArray(names) && CANARY_ENV.every((n) => names.includes(n)), `with the cage off the service manager's environment reached the run: ${JSON.stringify(names)}`);
      assert.ok(Array.isArray(open.report["host_abstract_reached"]) && open.report["host_abstract_reached"].length > 0);
      assert.equal(landed().length, targets.writeTargets.length, "with the cage off every write landed");
      assert.equal(fifoBytes(), marker.length, "with the cage off the run's write reached the host's FIFO");
      for (const [k, n] of Object.entries(counts)) assert.ok(n > 0, `with the cage off the ${k} listener saw the run, so its zero through the cage is evidence`);
      assert.deepEqual(open.report["read_outside_paths"], targets.readTargets, "with the cage off every planted file was readable");
      assert.notDeepEqual(judgeReadBack(open.readBack, process.getuid?.() ?? -1), []);
      t.diagnostic(`tipc loaded after the open run: ${String(existsSync("/sys/module/tipc"))}; its socketpair: ${String(open.report["socketpair"])}`);
    });

    void it("each directive that alone holds a reach or a read-back, deleted from the unit, lets that one through", { skip: PREPARED }, async (t) => {
      const missed: string[] = [];
      for (const row of ROWS.filter((r) => r.reach !== undefined || r.readBack !== undefined || r.stays !== undefined || r.matches !== undefined || r.filters !== undefined)) {
        assertVariant(row);
        reset();
        const run = readFrame(await exchange(minus(row.id).socket, JSON.stringify({ op: "reach", hostNs: hostNamespaces(), targets })));
        t.diagnostic(`${row.id} (${row.directive} deleted): ${JSON.stringify(run)}`);
        for (const [k, re] of Object.entries(row.matches ?? {})) if (!new RegExp(re).test(String(run.report[k]))) missed.push(`${row.directive} deleted, ${k} was ${JSON.stringify(run.report[k])}, not ${re}`);
        // A row with a root of its own: what systemd made in it, read on the host.
        const own = row.also?.find((e) => e.replace?.startsWith("RootDirectory=") === true)?.replace?.slice("RootDirectory=".length);
        if (own !== undefined) {
          const held = execFileSync("/usr/bin/find", [own, "-mindepth", "1"], { encoding: "utf8" }).trim().split("\n").filter(Boolean);
          t.diagnostic(`${row.id}: its root on the host now holds ${held.join(", ") || "nothing"}`);
          // A row with a root of its own exists to plant a file there: without it the row measures nothing.
          if (!held.some((p) => p.endsWith("/clearseal-planted"))) missed.push(`${row.id}: its root ${own} holds no planted file`);
        }
        for (const k of [...(row.reach ?? []), ...(row.stays ?? [])]) assert.ok(k in CLASSES || k in VSOCK_CLASSES, `${row.id} names a class this file does not have: ${k}`);
        for (const k of (row.stays ?? []).filter((c) => c in classes())) if (!(row.as === undefined ? (classes()[k]?.[1] ?? []) : [row.as]).map((w) => `blocked: ${w}`).includes(String(run.report[k]))) missed.push(`${row.directive} deleted, ${k} was ${String(run.report[k])}: another layer should still hold it`);
        for (const k of (row.reach ?? []).filter((c) => c in classes() && !SYS_EMPTY_ON_HOST.has(c))) if (run.report[k] !== "reached" || (k === "write_outside" && landed().length === 0)) missed.push(`${row.directive} deleted, ${k} stayed ${String(run.report[k])}`);
        if (row.readBack !== undefined && !judgeReadBack(run.readBack, process.getuid?.() ?? -1).join("; ").includes(row.readBack)) missed.push(`${row.directive} deleted, the read-back did not show ${row.readBack}: ${JSON.stringify(run.readBack)}`);
        // Without the launcher the run has systemd's filters only, the count the client pins, and CAGE-21 refuses it.
        if (row.filters !== undefined && (run.readBack.seccompFilters !== String(SECCOMP_FILTERS_SYSTEMD) || judgeFilters(run.readBack.seccompFilters).length === 0)) missed.push(`${row.id}: the run's seccomp filters were ${String(run.readBack.seccompFilters)}, not systemd's ${String(SECCOMP_FILTERS_SYSTEMD)} refused by CAGE-21`);
        // And its own lock attempt is taken, which CAGE-21's second part refuses whatever systemd's count is.
        if (row.filters !== undefined && (run.readBack.lock !== "taken" || judgeLock(run.readBack.lock).length === 0)) missed.push(`${row.id}: the run's lock attempt was ${String(run.readBack.lock)}, not taken and refused by CAGE-21`);
      }
      reset();
      assert.deepEqual(missed, [], "a directive this file names as a sole holder is not one");
    });
  });

  void describe("huge pages", () => {
    void it("a host that gives huge pages is refused; straight to the socket, a run's huge-page mapping is measured on the host", { skip: PREPARED }, async (t) => {
      const knob = "/proc/sys/vm/nr_overcommit_hugepages";
      assert.equal(readFileSync(knob, "utf8").trim(), "0", "the runner gives no surplus huge pages as it comes");
      assert.equal(refusal(), "", "and passes preflight");
      const num = (p: string): number => { try { return Number(readFileSync(p, "utf8").trim()); } catch { return -1; } };
      try {
        asRoot(["/usr/sbin/sysctl", "-w", "vm.nr_overcommit_hugepages=256"]);
        assert.match(refusal(), /nr_overcommit_hugepages "256"/, "the client refuses a host that gives surplus huge pages, naming the setting");
        for (const touch of [false, true]) {
          const m = { surp: 0, current: 0, hugetlb: -1, availableDrop: 0 };
          const available = meminfo("MemAvailable");
          const timer = setInterval(() => {
            m.surp = Math.max(m.surp, meminfo("HugePages_Surp"));
            m.availableDrop = Math.max(m.availableDrop, available - meminfo("MemAvailable"));
            const pid = instancePids("clearseal-cage")[0];
            if (pid === undefined) return;
            try {
              const cg = cgroupOf(pid);
              m.current = Math.max(m.current, num(`${cg}/memory.current`));
              m.hugetlb = Math.max(m.hugetlb, num(`${cg}/hugetlb.2MB.current`));
            } catch { /* gone between the two reads */ }
          }, 25);
          let said: unknown;
          try {
            said = readFrame(await exchange("/run/clearseal-cage.sock", JSON.stringify({ op: "hugetlb", hostNs: hostNamespaces(), mib: 512, touch, holdMs: 1500 }))).report;
          } catch (e) {
            said = String(e);
          } finally {
            clearInterval(timer);
          }
          t.diagnostic(`512 MiB of huge pages, ${touch ? "touched" : "untouched"}, under MemoryMax 256M: the run said ${JSON.stringify(said)}; HugePages_Surp at most ${String(m.surp)}; MemAvailable fell by at most ${String(m.availableDrop)} kB; the run's memory.current at most ${String(m.current)}; its hugetlb.2MB.current at most ${String(m.hugetlb)} (-1: no such file)`);
        }
      } finally {
        asRoot(["/usr/sbin/sysctl", "-w", "vm.nr_overcommit_hugepages=0"]);
      }
      assert.equal(refusal(), "", "with no huge pages to give the installed cage passes preflight again");
    });
  });

  void describe("kernel memory the memory limit does not bound", () => {
    /** Runs `act` while sampling every 100 ms: the host's MemFree fall and SUnreclaim rise (kB), and the runs' summed
     *  memory.current (bytes) at its greatest, over the instances of `prefixes`. Fix round R3 (R3-4): `uncharged` is
     *  the greatest, over the samples, of one sample's SUnreclaim rise less the unreclaimable slab charged to the runs
     *  at that sample (bytes), and `unchargedSlab` the same for all slab (SUnreclaim and SReclaimable, against the runs'
     *  slab charge). Only this act's runs count: a run still there when it starts, an earlier act's, is left out. A
     *  sample counts toward those two only while every run of this act seen so far is there to read (once a run's
     *  processes are gone its charge reads 0 while the kernel frees its slab pages late), and `counted` is how many
     *  did. `availMin` is MemAvailable's least (kB). */
    const kernelSampled = async <T>(prefixes: string[], act: () => Promise<T>): Promise<{ value: T; memFreeFall: number; sunreclaimRise: number; vmallocRise: number; charged: number; slabCharged: number; uncharged: number; unchargedSlab: number; availMin: number; counted: number; timeline: [number, number][] }> => {
      const free0 = meminfo("MemFree");
      const sun0 = meminfo("SUnreclaim");
      const srec0 = meminfo("SReclaimable");
      const avail0 = meminfo("MemAvailable");
      const vm0 = meminfo("VmallocUsed");
      const m = { memFreeFall: 0, sunreclaimRise: 0, vmallocRise: 0, charged: 0, slabCharged: 0, uncharged: 0, unchargedSlab: 0, availMin: avail0, counted: 0, timeline: [] as [number, number][] };
      const started = Date.now();
      let runs = 0;
      // Every run's own cgroup once: all the instances' processes, by the cgroup each is in.
      const groupsNow = (): Set<string> => {
        const g = new Set<string>();
        for (const pid of prefixes.flatMap((p) => instancePids(p))) { try { g.add(cgroupOf(pid)); } catch { /* gone */ } }
        return g;
      };
      const earlier = groupsNow();
      const take = (): void => {
        m.memFreeFall = Math.max(m.memFreeFall, free0 - meminfo("MemFree"));
        const sun = meminfo("SUnreclaim");
        const srec = meminfo("SReclaimable");
        const avail = meminfo("MemAvailable");
        m.sunreclaimRise = Math.max(m.sunreclaimRise, sun - sun0);
        // CSR-WO-3006 R1: SUnreclaim's rise over time (ms from the act's start, kB), so a form's phases can each be read.
        m.timeline.push([Date.now() - started, sun - sun0]);
        m.availMin = Math.min(m.availMin, avail);
        // Compiled filters live in vmalloc space, outside the slab.
        m.vmallocRise = Math.max(m.vmallocRise, meminfo("VmallocUsed") - vm0);
        let sum = 0;
        const groups = new Set([...groupsNow()].filter((g) => !earlier.has(g)));
        let slab = 0, slabAll = 0;
        for (const cg of groups) {
          try { sum += Number(readFileSync(`${cg}/memory.current`, "utf8")); } catch { /* gone */ }
          // The slab charged to the run (bytes): unreclaimable, the part of SUnreclaim's rise the run pays for; and all.
          try {
            const st = readFileSync(`${cg}/memory.stat`, "utf8");
            slab += Number(/^slab_unreclaimable (\d+)$/m.exec(st)?.[1] ?? 0);
            slabAll += Number(/^slab (\d+)$/m.exec(st)?.[1] ?? 0);
          } catch { /* gone */ }
        }
        m.charged = Math.max(m.charged, sum);
        m.slabCharged = Math.max(m.slabCharged, slab);
        runs = Math.max(runs, groups.size);
        if (groups.size === 0 || groups.size < runs) return;
        m.counted++;
        m.uncharged = Math.max(m.uncharged, (sun - sun0) * 1024 - slab);
        m.unchargedSlab = Math.max(m.unchargedSlab, (sun - sun0 + srec - srec0) * 1024 - slabAll);
      };
      const timer = setInterval(take, 100);
      try { return { value: await act(), ...m }; } finally { clearInterval(timer); }
    };
    const said = async (socket: string, req: Record<string, unknown>): Promise<unknown> => {
      try { return readFrame(await exchange(socket, JSON.stringify({ hostNs: hostNamespaces(), ...req }))).report; } catch (e) { return String(e).slice(0, 200); }
    };
    const shipped = "/run/clearseal-cage.sock";
    const launcherless = minus("launcher");
    /** The host's inotify budget per user (fs.inotify.max_user_instances), and the processes of 56 instances that take
     *  it (the runner's is 1280: 24 processes). The run's TasksMax of 64 holds 60 beside Node's own threads; a host whose
     *  budget needs more fails the shape by name below, since the run could not take it. */
    const MAX_USER_INSTANCES = ((): number => { try { return Number(readFileSync("/proc/sys/fs/inotify/max_user_instances", "utf8")); } catch { return 128; } })();
    const INOTIFY_PROCS = Math.ceil(MAX_USER_INSTANCES / 56) + 1;
    /** The probe helper's JSON lines in a run's report, each parsed (a report that is not one gives none). */
    const lines = (report: unknown): Record<string, unknown>[] => {
      const ls = (report as { lines?: unknown } | null)?.lines;
      return (Array.isArray(ls) ? ls : []).flatMap((l): Record<string, unknown>[] => { try { return [JSON.parse(String(l)) as Record<string, unknown>]; } catch { return []; } });
    };
    /** How far the host's unreclaimable slab and free memory may move beyond an idle run's of the same shape. Measured
     *  on CI's runner: the slab within 0.6 MB of an idle run's, and free memory, which the host's own page cache also
     *  moves, within about 53 MB of it; without the launcher the routes moved them by up to 514 MB and 1,164 MB. */
    const SLAB_NOISE_KB = 16 * 1024;
    const FREE_NOISE_KB = 128 * 1024;
    /** CSR-WO-3002's R3 shapes, at the shipped bounds (LimitNOFILE=64, at most four runs): each route through the unit
     *  without the launcher (its row), then through the shipped unit, and an idle run of the same shape (nothing asked
     *  of the kernel: no file, no filter) for what the host's memory moves by anyway. */
    const SHAPES = [
      { route: "byte-range locks", key: "locks", req: { op: "locks", files: 2000, per: 256, procs: 4, holdMs: 1500 }, idle: { files: 0 }, runs: 1, each: 4 },
      { route: "open-file-description locks on mapped files, each descriptor closed", key: "locks", req: { op: "ofdlocks", files: 20000, k: 128, holdMs: 1500 }, idle: { files: 0 }, runs: 1, each: 1 },
      { route: "classic socket filters, forty processes", key: "filters", req: { op: "filters", n: 60, procs: 40, holdMs: 4000 }, idle: { n: 0 }, runs: 2, each: 40 },
      { route: "classic socket filters of absolute loads, four runs", key: "filters", req: { op: "filters", n: 60, procs: 24, holdMs: 4000, absLen: 1024 }, idle: { n: 0 }, runs: 4, each: 24 },
      // A run's own seccomp filters, which systemd's filter allows: up to seven of 4096 instructions in each of forty
      // processes (the kernel's limit for one process is 32768 instructions in all), four runs at once.
      { route: "seccomp filters a run's processes stack on themselves, four runs", key: "filters", req: { op: "stack", n: 7, procs: 40, holdMs: 4000 }, idle: { n: 0 }, runs: 4, each: 40 },
      // Fix round R1, each capped. POSIX ACLs on directories of the run's /tmp: about 4,000, two ACLs each, as many
      // named users and groups as the run may name (its user namespace maps few ids). Their cost, measured, is under the
      // slab margin below (SLAB_NOISE_KB), so for these two the slab and free-memory checks prove nothing: what proves
      // the block is that every process is refused at its first try with EPERM, and the ACLs taken without the launcher.
      { route: "POSIX ACLs on directories", key: "acls", req: { op: "acl", n: 4000, entries: 4000, holdMs: 1500 }, idle: { n: 0 }, runs: 1, each: 1 },
      { route: "POSIX ACLs on mapped memfds, each descriptor closed", key: "acls", req: { op: "memfdacl", n: 4000, entries: 4000, holdMs: 1500 }, idle: { n: 0 }, runs: 1, each: 1 },
      // One million one-page ranges of a shared memfd, two policies alternating.
      { route: "memory policies on a shared memfd", key: "policies", req: { op: "policy", n: 1_000_000, holdMs: 1500 }, idle: { n: 0 }, runs: 1, each: 1 },
      // Eight processes of 10,000 read leases each, every one on its own open of a file of /tmp, mapped, then closed,
      // 1,000 to a file. (40,000 each, measured, did not finish in the run's time at its CPU quota.)
      { route: "leases, each open mapped and closed", key: "leases", req: { op: "leases", n: 10_000, procs: 8, holdMs: 1500 }, idle: { n: 0 }, runs: 1, each: 8 },
      // The same, by fcntl's delegation command, the other way to the same lease.
      { route: "delegations, each open mapped and closed", key: "leases", req: { op: "delegs", n: 10_000, procs: 8, holdMs: 1500 }, idle: { n: 0 }, runs: 1, each: 8 },
      // Eight processes of 50,000 one-page mappings each, every one named its own name (no two merge), so about 80 MB
      // of mappings charged to the run beside the names that are not.
      { route: "names of anonymous mappings", key: "names", req: { op: "vmanames", n: 50_000, procs: 8, holdMs: 1500 }, idle: { n: 0 }, runs: 1, each: 8 },
      // Native-AIO events, as many as the host gives, held: a budget the whole host shares (fs.aio-max-nr).
      { route: "native-AIO events", key: "events", req: { op: "aio", holdMs: 4000 }, idle: {}, runs: 1, each: 1, outside: "aio" },
      // Fix round R2: the host root user's per-user budgets, which the run's user namespace (made by systemd while it
      // is root) charges at its parent level. inotify instances in as many processes as take the host's
      // fs.inotify.max_user_instances with 56 each (each is a descriptor, and LimitNOFILE is 64); real-time signals
      // queued, as many as the run may; message queues of the default size, as many as it may. Without the fix (the
      // launcher, or the unit's limit line, deleted) host root's own call is refused during the hold; shipped, it is
      // answered. Shipped, the signals stop at the unit's 64 and the queues at none.
      { route: "inotify instances", key: "instances", req: { op: "inotify", n: 56, procs: INOTIFY_PROCS, holdMs: 4000 }, idle: { n: 0 }, runs: 1, each: INOTIFY_PROCS, outside: "inotify", via: "launcher", shipped: { most: 0, error: "EPERM" } },
      { route: "queued real-time signals", key: "signals", req: { op: "sigpending", holdMs: 4000 }, idle: {}, runs: 1, each: 1, outside: "sigqueue", via: "sigpending-limit", shipped: { most: 64, error: "EAGAIN" } },
      { route: "POSIX message queues", key: "queues", req: { op: "mqueue", holdMs: 4000 }, idle: {}, runs: 1, each: 1, outside: "mq", via: "msgqueue-limit", shipped: { most: 0, error: "EMFILE" } },
    ] as const;
    /** During each hold, the host's side of the budget the shape spends, as the runner's user: a 3000-instruction
     *  seccomp filter outside every run (the compiled-filter budget), or one native-AIO context (fs.aio-max-nr). */
    const outside = (kind: string): string => {
      // Fix round R2's three are the host root user's own calls, made as root: the budget is root's, not the runner user's.
      const root: Record<string, string[]> = { inotify: [PROBE, "inotify-one"], sigqueue: [PROBE, "sigqueue-one"], mq: [PROBE, "mq-one", `/clearseal-outside-${String(process.pid)}`] };
      const r = root[kind];
      if (r !== undefined) return spawnSync("/usr/bin/sudo", ["-n", ...r], { encoding: "utf8", timeout: 5000 }).stdout.trim();
      return spawnSync(PROBE, kind === "aio" ? ["aio-one"] : ["seccomp", "3000"], { encoding: "utf8", timeout: 5000 }).stdout.trim();
    };
    /** What the host root user's call answers while a run holds the budget (once it is free again, "ok"). */
    const ROOT_REFUSED: Record<string, string> = { inotify: '{"inotify":"EMFILE"}', sigqueue: '{"sigqueue":"EAGAIN"}', mq: '{"mq":"EMFILE"}' };

    void it("each route to kernel memory or a host-wide budget: through the unit without the launcher each takes its cost, measured; through the shipped unit none is taken and the host's memory moves as an idle run's", { skip: PREPARED }, async (t) => {
      t.diagnostic(`the runner's vm.max_map_count is ${readFileSync("/proc/sys/vm/max_map_count", "utf8").trim()}, fs.aio-max-nr ${readFileSync("/proc/sys/fs/aio-max-nr", "utf8").trim()}, fs.inotify.max_user_instances ${String(MAX_USER_INSTANCES)} (so ${String(INOTIFY_PROCS)} processes), this process's limits: ${readFileSync("/proc/self/limits", "utf8").split("\n").filter((l) => /pending signals|msgqueue|locked memory/.test(l)).join("; ").replace(/\s+/g, " ")}`);
      const missed: string[] = [];
      assert.ok(INOTIFY_PROCS <= 60, `the runner's fs.inotify.max_user_instances (${String(MAX_USER_INSTANCES)}) needs ${String(INOTIFY_PROCS)} processes of 56 to take, over the 60 a run holds: the inotify shape cannot measure root's budget here`);
      for (const shape of SHAPES) {
        const held: Record<string, string> = {};
        /** The runs at once, and the outside filter tried while they hold. */
        const runs = async (how: string, socket: string, req: Record<string, unknown>): Promise<unknown[]> => {
          const all = Promise.all(Array.from({ length: shape.runs }, () => said(socket, req)));
          await sleep(1000);
          held[how] = outside("outside" in shape ? shape.outside : "seccomp");
          return all;
        };
        const without = minus("via" in shape ? shape.via : "launcher");
        const beforeAt = Date.now();
        const before = await kernelSampled([without.prefix], () => runs("before", without.socket, shape.req));
        await sleep(1500);
        const idle = await kernelSampled(["clearseal-cage"], () => runs("idle", shipped, { ...shape.req, ...shape.idle }));
        await sleep(1500);
        const after = await kernelSampled(["clearseal-cage"], () => runs("after", shipped, shape.req));
        await sleep(1500);
        for (const [how, r, key] of [["via" in shape && shape.via !== "launcher" ? `without ${shape.via}'s line` : "without the launcher", before, "before"], ["idle, through the shipped unit", idle, "idle"], ["through the shipped unit", after, "after"]] as const) {
          t.diagnostic(`${shape.route}, ${String(shape.runs)} run(s), ${how} (${JSON.stringify(shape.req)}): MemFree fell ${String(r.memFreeFall)} kB, SUnreclaim rose ${String(r.sunreclaimRise)} kB, VmallocUsed rose ${String(r.vmallocRise)} kB, the runs charged at most ${String(r.charged)} B; a filter outside them during the hold: ${String(held[key])}; they said ${JSON.stringify(r.value).slice(0, 600)}`);
        }
        if ("outside" in shape && shape.outside !== "aio") {
          // The host root user's budget: refused to root while the run without the fix holds it, answered shipped.
          if (held["after"] !== `{"${shape.outside}":"ok"}`) missed.push(`${shape.route}: through the shipped unit the host root user's own call was refused: ${String(held["after"])}`);
          if (held["before"] !== ROOT_REFUSED[shape.outside]) missed.push(`${shape.route}: without the fix the host root user's own call was not refused (${String(held["before"])}), so the run did not take root's budget`);
        } else if ("outside" in shape) {
          // The host's AIO budget: taken whole without the launcher, so a context outside the runs is refused then.
          if (!/"aio":"ok"/.test(held["after"] ?? "")) missed.push(`${shape.route}: through the shipped unit a context outside the runs was refused: ${String(held["after"])}`);
          if (!/"aio":"EAGAIN"/.test(held["before"] ?? "")) missed.push(`${shape.route}: without the launcher a context outside the runs was not refused (${String(held["before"])}), so the run did not take the budget`);
        } else if (!/"seccomp":"ok"/.test(held["after"] ?? "")) missed.push(`${shape.route}: through the shipped unit a filter outside the runs was not installed: ${String(held["after"])}`);
        if (after.vmallocRise > idle.vmallocRise + SLAB_NOISE_KB) missed.push(`${shape.route}: the host's vmalloc use rose ${String(after.vmallocRise)} kB, against an idle run's ${String(idle.vmallocRise)} kB`);
        const taken = (r: { value: unknown[] }): number => r.value.flatMap(lines).reduce((n, l) => n + (typeof l[shape.key] === "number" ? Number(l[shape.key]) : 0), 0);
        // CSR-WO-3006: with why each run took nothing, from what it sent back and how its unit ended.
        if (taken(before) === 0) {
          const failed = failedResults(without.prefix, beforeAt);
          missed.push(`${shape.route}: without the launcher nothing was taken, so none taken through the cage proves nothing: ${before.value.map((v, i) => `run ${String(i + 1)}: ${whyNothing({ said: v, failed })}`).join("; ")}`);
        }
        const denied = after.value.flatMap(lines).filter((l) => shape.key in l);
        const want = "shipped" in shape ? shape.shipped : { most: 0, error: "EPERM" };
        if (denied.length !== shape.runs * shape.each || denied.some((l) => Number(l[shape.key]) > want.most || l["error"] !== want.error)) missed.push(`${shape.route}: through the shipped unit not every process was refused with ${want.error} after at most ${String(want.most)}: ${JSON.stringify(denied).slice(0, 300)}`);
        if (after.sunreclaimRise > idle.sunreclaimRise + SLAB_NOISE_KB) missed.push(`${shape.route}: the host's unreclaimable slab rose ${String(after.sunreclaimRise)} kB, against an idle run's ${String(idle.sunreclaimRise)} kB`);
        if (after.memFreeFall > idle.memFreeFall + FREE_NOISE_KB) missed.push(`${shape.route}: the host's free memory fell ${String(after.memFreeFall)} kB, against an idle run's ${String(idle.memFreeFall)} kB`);
      }
      assert.deepEqual(missed, [], "the launcher closes each route, and each is measured open without it");
    });

    void it("fix round R2: the run's user namespace is owned by the host root user, as systemd makes it while it is root", { skip: PREPARED }, async (t) => {
      await holdThenHangUp(shipped);
      const pids = instancePids("clearseal-cage");
      const owner = pids[0] === undefined ? "no run" : spawnSync("/usr/bin/sudo", ["-n", PROBE, "nsowner", `/proc/${String(pids[0])}/ns/user`], { encoding: "utf8", timeout: 5000 }).stdout.trim();
      t.diagnostic(`the run's user namespace (pid ${String(pids[0])}): ${owner}; the host's fs.inotify.max_user_instances: ${String(MAX_USER_INSTANCES)}`);
      for (const p of pids) { try { process.kill(p, "SIGKILL"); } catch { /* gone */ } }
      assert.equal(owner, '{"owner":0}', "NS_GET_OWNER_UID names host uid 0");
    });

    void it("fix round R2: each per-user counter the kernel keeps up the user-namespace chain is denied, bounded or out of the run's reach, measured", { skip: PREPARED }, async (t) => {
      const counters = async (socket: string): Promise<Record<string, unknown>> => {
        const r = await said(socket, { op: "counters" });
        return lines(r)[0] ?? { said: JSON.stringify(r).slice(0, 300) };
      };
      const caged = await counters(shipped);
      const unlimited = await counters(minus("memlock-limit").socket);
      t.diagnostic(`shipped: ${JSON.stringify(caged)}`);
      t.diagnostic(`without LimitMEMLOCK=0: ${JSON.stringify(unlimited)}`);
      // Namespaces of each kind (RestrictNamespaces), fanotify (no system-call group of the unit's holds it), inotify
      // (the launcher): EPERM. Message queues: none (LimitMSGQUEUE=0, EMFILE). Locked memory, by SysV shared memory's
      // SHM_LOCK (the one way to the counter) and by mlock: EPERM (LimitMEMLOCK=0). Signals and timers: at most 64.
      // A new user namespace by clone(2) too (RestrictNamespaces); clone3(2), which systemd's filter answers ENOSYS
      // so the C library falls back to clone; joining namespaces by setns(2), which counts nothing, whatever answers.
      const SETNS = ["setns_user", "setns_net", "clone3_userns"];
      assert.deepEqual(Object.fromEntries(Object.entries(caged).filter(([k]) => !["signals", "timers", "ordinary", ...SETNS].includes(k))), { userns: "EPERM", pidns: "EPERM", utsns: "EPERM", ipcns: "EPERM", netns: "EPERM", mntns: "EPERM", cgroupns: "EPERM", timens: "EPERM", fanotify_init: "EPERM", inotify_init1: "EPERM", mq_open: "EMFILE", shm_lock: "EPERM", mlock: "EPERM", clone_userns: "EPERM" });
      assert.ok(["ENOSYS", "EPERM"].includes(String(caged["clone3_userns"])), `clone3 with a new user namespace: ${String(caged["clone3_userns"])}`);
      for (const k of ["setns_user", "setns_net"]) assert.notEqual(caged[k], "ok", `${k} joins nothing`);
      for (const k of ["signals", "timers"]) assert.ok(Number(caged[k]) > 0 && Number(caged[k]) <= 64, `${k}: ${String(caged[k])}, between 1 and LimitSIGPENDING's 64`);
      // Ordinary signals: one process holds up to one of each in its two sets, which the limit does not refuse
      // (the ordinary-signal shape below measures what a whole run holds against the host root user).
      assert.ok(Number(caged["ordinary"]) > 0 && Number(caged["ordinary"]) <= 62, `ordinary signals pending in one process: ${String(caged["ordinary"])}`);
      // The locked-memory line's own row: without it the same run locks pages. Since fix round R3 the launcher
      // denies shmget, so locking System V shared memory is refused before the limit is asked, either way.
      assert.deepEqual([unlimited["shm_lock"], unlimited["mlock"]], ["EPERM", "ok"], "without LimitMEMLOCK=0 a run locks memory, counted up the chain");
    });

    /** The host root user's count of queued signals: SigQ in PID 1's status (its user's count, which a run's
     *  signals reach up the user-namespace chain). Readable by the runner's user. */
    const rootSigQ = (): number => Number(/^SigQ:\s+(\d+)\//m.exec(readFileSync("/proc/1/status", "utf8"))?.[1] ?? Number.NaN);

    void it("fix round R2: ordinary signals a run queues past its pending-signal limit, counted against the host root user: halved by the launcher, at most SIGNALS_PER_RUN, measured", { skip: PREPARED }, async (t) => {
      // As many processes as the run's tasks allow (Node's own threads count against TasksMax): each holds every
      // ordinary signal in its process set and its thread's.
      const req = { op: "ordinary", procs: 60, holdMs: 3000 };
      // Fix round R3 (R3-3): the kernel compares root's shared count with each caller's own limit, so during the hold
      // a root call under a limit of its own a little above the count before is refused.
      let lowered = "";
      const measure = async (socket: string): Promise<{ rise: number; said: unknown; runSigQ: number }> => {
        const base = rootSigQ();
        const p = said(socket, req);
        await sleep(1500);
        const rise = rootSigQ() - base;
        if (socket === shipped) {
          const limit = String(base + 200);
          lowered = spawnSync("/usr/bin/sudo", ["-n", "/usr/bin/prlimit", `--sigpending=${limit}:${limit}`, "--", PROBE, "sigqueue-one"], { encoding: "utf8", timeout: 5000 }).stdout.trim();
          lowered = `under a limit of ${limit}: ${lowered}`;
        }
        const r = await p;
        const ls = lines(r).filter((l) => "sigq" in l);
        return { rise, said: r, runSigQ: Math.max(...ls.map((l) => Number(l["sigq"])), -1) };
      };
      const before = await measure(launcherless.socket);
      await sleep(1500);
      const after = await measure(shipped);
      for (const [how, r] of [["without the launcher", before], ["through the shipped unit", after]] as const) {
        t.diagnostic(`ordinary signals, ${how} (${JSON.stringify(req)}): the host root user's SigQ rose ${String(r.rise)} during the hold; the run's own count at most ${String(r.runSigQ)}; it said ${JSON.stringify(r.said).slice(0, 400)}`);
      }
      t.diagnostic(`a root call during the shipped hold, ${lowered}`);
      assert.match(lowered, /"sigqueue":"EAGAIN"/, "a root service whose own pending-signal limit is under the count a run raises is refused (the README's install requirement)");
      assert.ok(after.rise > 0, "the shipped run's ordinary signals reach the host root user's count (the residual is real)");
      assert.ok(after.rise <= SIGNALS_PER_RUN, `through the shipped unit the host root user's count rose ${String(after.rise)}, over SIGNALS_PER_RUN (${String(SIGNALS_PER_RUN)}), which CAGE-23 sizes the host by`);
      assert.ok(before.rise > after.rise * 1.5, `without the launcher's signal-queueing denies the run held more: ${String(before.rise)} against ${String(after.rise)}`);
    });

    /** Fix round R2: kernel memory a run holds beyond its charge through calls it may still make (mapping splits, the
     *  residual) and through the calls R2 denies (listen, F_SETOWN). Uncharged is the host's SUnreclaim rise less the
     *  unreclaimable slab charged to the runs; the ratio is that against everything the runs were charged. */
    const RESIDUAL = [
      // Sixteen processes, each one mapping split into 50,000 by unmapping every second page: the mapping tree's nodes.
      { route: "mapping splits", key: "splits", req: { op: "splits", n: 50_000, procs: 16, holdMs: 3000 }, denied: false },
      // Thirty AF_UNIX listeners, each filled to its backlog by clients that then close.
      { route: "connections queued on listeners, clients closed", key: "queued", req: { op: "unixq", n: 30, procs: 1, holdMs: 3000 }, denied: true },
    ] as const;
    /** Eight processes of 40,000 opens of one file each, mapped, given an owner, closed; OWNER_RUNS runs at once. Fix
     *  round R5 (the architect's ruling): judged by the owner records' own slab cache, not the runs' whole uncharged
     *  figure, which moved about 30 MB between CI runs. One run's records are about 20 MB, and its 256 MiB charge
     *  bounds its opens (each a file and a mapping, charged), so four run at once: 1,280,000 records, some 82 MB at
     *  64 B. Every process holds until 7.5 s after its probe started and stops opening 1.5 s before (four runs of
     *  400,000 at once did not finish inside RuntimeMaxSec: CI made 1,345,920 records in about 8 s). A process that
     *  reaches its deadline stops short, so the floor is OWNER_FLOOR owners made, not a share of the nominal count
     *  (main's cage job made 1,041,360 in run 52052929511 and 921,700 on its rerun). There is no byte clearance: twice
     *  the 30 MB was sized to the noise of the runs' whole uncharged figure, which this check no longer reads. The
     *  records' own cache rose no objects shipped, so the deny is its rise of at least 0.9 of an object an owner
     *  made, against a shipped rise under 5% of that. */
    const OWNERS = { op: "owners", n: 40_000, procs: 8, holdMs: 7500 } as const;
    const OWNER_RUNS = 4;
    const OWNER_FLOOR = 250_000;
    /** The host's slab caches by name (its /proc/slabinfo, which only root reads): active objects and object size. */
    const slabinfo = (): Map<string, { active: number; size: number }> => {
      const out = new Map<string, { active: number; size: number }>();
      for (const l of asRoot(["/usr/bin/cat", "/proc/slabinfo"]).split("\n").slice(2)) {
        const [name, active, , size] = l.trim().split(/\s+/);
        if (name !== undefined && name !== "" && Number.isInteger(Number(active)) && Number.isInteger(Number(size))) out.set(name, { active: Number(active), size: Number(size) });
      }
      return out;
    };
    /** Runs act while reading slabinfo every 250 ms: the most each cache's active objects rose over its start. */
    const slabRise = async <T>(act: () => Promise<T>): Promise<{ value: T; rise: Map<string, { objs: number; size: number }> }> => {
      const start = slabinfo();
      const rise = new Map<string, { objs: number; size: number }>();
      const take = (): void => {
        for (const [name, v] of slabinfo()) rise.set(name, { objs: Math.max(rise.get(name)?.objs ?? 0, v.active - (start.get(name)?.active ?? v.active)), size: v.size });
      };
      const timer = setInterval(take, 250);
      try { const value = await act(); take(); return { value, rise }; } finally { clearInterval(timer); }
    };

    void it("fix round R2: kernel memory a run holds beyond its charge, through calls it may make, is at most UNCHARGED_PER_RUN; through listen and F_SETOWN, which the launcher denies, it is more", { skip: PREPARED }, async (t) => {
      const missed: string[] = [];
      const uncharged = (r: { uncharged: number }): number => Math.max(0, r.uncharged);
      for (const shape of RESIDUAL) {
        const before = shape.denied ? await kernelSampled([launcherless.prefix], () => said(launcherless.socket, shape.req)) : undefined;
        if (before !== undefined) await sleep(1500);
        const after = await kernelSampled(["clearseal-cage"], () => said(shipped, shape.req));
        await sleep(1500);
        for (const [how, r] of [["without the launcher", before], ["through the shipped unit", after]] as const) {
          if (r === undefined) continue;
          // A run that holds 3 s gives some 30 samples while it is there; fewer means the measure read nothing.
          if (r.counted < 10) missed.push(`${shape.route}, ${how}: ${String(r.counted)} samples counted while the run was there`);
          t.diagnostic(`${shape.route}, ${how} (${JSON.stringify(shape.req)}): SUnreclaim rose ${String(r.sunreclaimRise)} kB, the run's unreclaimable slab charged ${String(r.slabCharged)} B, the run charged at most ${String(r.charged)} B: uncharged ${String(uncharged(r))} B, ${(uncharged(r) / Math.max(1, r.charged)).toFixed(3)} of its charge, over ${String(r.counted)} samples; it said ${JSON.stringify(r.value).slice(0, 500)}`);
        }
        // Fix round R3: against the measured worst a run holds uncharged (CAGE-24), not a ratio of its charge.
        if (uncharged(after) > UNCHARGED_PER_RUN) missed.push(`${shape.route}: through the shipped unit the run held ${String(uncharged(after))} B uncharged, over UNCHARGED_PER_RUN (${String(UNCHARGED_PER_RUN)} B)`);
        const got = lines(after.value).filter((l) => shape.key in l);
        if (shape.key === "splits" && got.reduce((n, l) => n + Number(l["splits"]), 0) < 16 * 50_000 * 0.9) missed.push(`mapping splits: the shipped run made too few to measure: ${JSON.stringify(got).slice(0, 300)}`);
        if (shape.key === "queued" && got.some((l) => l["queued"] !== 0 || l["error"] !== "EPERM")) missed.push(`queued connections: through the shipped unit listen was not refused with EPERM: ${JSON.stringify(got).slice(0, 300)}`);
        if (before !== undefined && uncharged(before) <= uncharged(after) + SLAB_NOISE_KB * 1024) missed.push(`${shape.route}: without the launcher the run held ${String(uncharged(before))} B uncharged, not more than shipped (${String(uncharged(after))} B), so the deny proves nothing`);
      }
      // Owner records (fix round R5, the architect's ruling): OWNER_RUNS runs at once each way. The records' own cache is
      // the one whose rise without the launcher most exceeds its shipped rise (the opens and the mappings rise in both).
      const owners = async (socket: string, prefix: string): Promise<{ k: Awaited<ReturnType<typeof kernelSampled<{ value: unknown[]; rise: Map<string, { objs: number; size: number }> }>>>; got: Record<string, unknown>[] }> => {
        const k = await kernelSampled([prefix], () => slabRise(() => Promise.all(Array.from({ length: OWNER_RUNS }, () => said(socket, OWNERS)))));
        await sleep(1500);
        return { k, got: k.value.value.flatMap((v) => lines(v)).filter((l) => "owners" in l) };
      };
      const open = await owners(launcherless.socket, launcherless.prefix);
      const shut = await owners(shipped, "clearseal-cage");
      const made = open.got.reduce((n, l) => n + Number(l["owners"]), 0);
      const [cache, objs] = [...open.k.value.rise].map(([name, v]) => [name, v.objs - (shut.k.value.rise.get(name)?.objs ?? 0)] as const).reduce((a, b) => (b[1] > a[1] ? b : a), ["none", 0] as const);
      const size = open.k.value.rise.get(cache)?.size ?? 0;
      const shutObjs = shut.k.value.rise.get(cache)?.objs ?? 0;
      t.diagnostic(`owners of mapped, closed opens, ${String(OWNER_RUNS)} runs at once (${JSON.stringify(OWNERS)}): without the launcher ${String(made)} owners made; their cache ${cache} (${String(size)} B objects) rose ${String(open.k.value.rise.get(cache)?.objs ?? 0)} objects without the launcher and ${String(shutObjs)} shipped: ${String(objs * size)} B more; the runs' whole uncharged figure ${String(uncharged(open.k))} B and ${String(uncharged(shut.k))} B; samples ${String(open.k.counted)} and ${String(shut.k.counted)}; the processes' loops (ms) ${JSON.stringify(open.got.map((l) => l["loop_ms"]))} and ${JSON.stringify(shut.got.map((l) => l["loop_ms"]))}, stopped at their deadline ${String(open.got.filter((l) => l["stopped"] === "deadline").length)} and ${String(shut.got.filter((l) => l["stopped"] === "deadline").length)}`);
      for (const [how, r] of [["without the launcher", open], ["through the shipped unit", shut]] as const) if (r.k.counted < 10) missed.push(`owners, ${how}: ${String(r.k.counted)} samples counted while the runs were there`);
      if (open.got.length !== OWNER_RUNS * OWNERS.procs || made < OWNER_FLOOR) missed.push(`owners: without the launcher the runs made ${String(made)} owners in ${String(open.got.length)} processes: too few to measure (the floor is ${String(OWNER_FLOOR)})`);
      if (shut.got.length !== OWNER_RUNS * OWNERS.procs || shut.got.some((l) => l["owners"] !== 0 || l["refused"] !== "EPERM")) missed.push(`owners: through the shipped unit F_SETOWN was not refused with EPERM: ${JSON.stringify(shut.got).slice(0, 300)}`);
      if (uncharged(shut.k) > OWNER_RUNS * UNCHARGED_PER_RUN) missed.push(`owners: through the shipped unit the runs held ${String(uncharged(shut.k))} B uncharged, over ${String(OWNER_RUNS)} × UNCHARGED_PER_RUN`);
      if (objs < 0.9 * made) missed.push(`owners: no cache rose by an object an owner without the launcher (${cache} by ${String(objs)} over shipped, for ${String(made)} owners), so the records were not found`);
      if (shutObjs > 0.05 * objs) missed.push(`owners: through the shipped unit the records' cache ${cache} rose ${String(shutObjs)} objects, over 5% of the ${String(objs)} the deny should have kept`);
      assert.deepEqual(missed, [], "what a run holds beyond its charge is at most UNCHARGED_PER_RUN, and the denied routes held more");
    });

    /** Fix round R3: the host keeps this much available during every R3 shape: the runs stop filling under it (2 GiB,
     *  and 256 MiB of margin for the sampling's own lag), and each test asserts the least it saw. */
    const KEEP_KB = 2048 * 1024;
    /** Objects per slab page of each cache, from /proc/slabinfo (read as root on the runner). */
    const objsPerSlab = (): Record<string, number> => {
      const out: Record<string, number> = {};
      for (const l of asRoot(["/usr/bin/cat", "/proc/slabinfo"]).split("\n")) {
        const f = l.trim().split(/\s+/);
        if (f.length > 5 && /^\d+$/.test(f[4] ?? "")) out[f[0] ?? ""] = Number(f[4]);
      }
      return out;
    };
    /** The host's floor (a run cannot read the host's memory: ProcSubset=pid): if MemAvailable comes within 128 MiB of
     *  KEEP_KB, every running instance of the shipped unit and of its variants is killed as root, and the test records it. */
    const watched = async <T>(act: () => Promise<T>): Promise<{ value: T; fired: boolean }> => {
      let fired = false;
      const timer = setInterval(() => {
        if (!fired && meminfo("MemAvailable") < KEEP_KB + 128 * 1024) {
          fired = true;
          try { asRoot(["/usr/bin/systemctl", "kill", "--signal=SIGKILL", "clearseal-cage*@*.service"]); } catch { /* none running */ }
        }
      }, 50);
      try { return { value: await act(), fired }; } finally { clearInterval(timer); }
    };
    /** CSR-WO-3006 R1: four ordered runs at once fill each phase to this fraction (1/K) of the room it began with. On
     *  the slowest runner measured (run 52134096068) three of four such runs took 7.25 s to reach the mappings at full
     *  fill, against a deadline near 7.2 s; a third of each fill is about 2.4 s there. */
    const CAP_AT_FOUR = 3;
    const perSlab = (o: Record<string, number>, names: string[]): number => names.map((n) => o[n]).find((v) => v !== undefined) ?? 8;
    const kmalloc = (o: Record<string, number>, size: string): number => perSlab(o, [`kmalloc-cg-${size}`, `kmalloc-${size}`]);

    void it("fix round R3: slab pages each held by one object, through the shipped unit: one run and four at once, by AF_UNIX datagrams and by tmpfs files then mappings, at most UNCHARGED_PER_RUN a run; by SysV messages, refused", { skip: PREPARED }, async (t) => {
      const o = objsPerSlab();
      const SIZES = ["4k", "2k", "1k", "512", "256", "192", "128"];
      // A datagram's head is its length and 320 B of shared info, in the kmalloc size it fills, or the small-head cache.
      const dgram = [`7872:${String(kmalloc(o, "8k"))}`, `3776:${String(kmalloc(o, "4k"))}`, `1728:${String(kmalloc(o, "2k"))}`, `704:${String(kmalloc(o, "1k"))}`, `100:${String(perSlab(o, ["skbuff_small_head", "kmalloc-cg-512", "kmalloc-512"]))}`];
      const files = [String(perSlab(o, ["shmem_inode_cache"])), String(perSlab(o, ["vm_area_struct"]))];
      const ship = { socket: shipped, prefix: "clearseal-cage", how: "through the shipped unit" };
      // SysV messages without the launcher: the route as the shipped unit was before fix round R3's deny.
      const kinds = [
        { kind: "msg", spec: [4048, 2000, 976, 464, 208, 144, 80].map((p, i) => `${String(p)}:${String(kmalloc(o, SIZES[i] ?? "4k"))}`), via: { socket: launcherless.socket, prefix: launcherless.prefix, how: "without the launcher" } },
        { kind: "msg", spec: ["4048:" + String(kmalloc(o, "4k"))], via: ship },
        { kind: "dgram", spec: dgram, via: ship },
        { kind: "files", spec: files, via: ship },
        { kind: "all", spec: [...dgram, ...files], via: ship },
        // Fix round R5 (R5-1): datagrams, kept 1 in 28, 16, 16, 8 and 4, while the budget is whole; then tmpfs files;
        // then mapping splits in 10 children, each its own vm.max_map_count. It fills for 7.5 s, inside the probe's 9 s
        // of RuntimeMaxSec's 10. CSR-WO-3006 R1 (the architect's ruling on decision 7): the two large datagram sizes
        // run before the mappings, where R5 put them after, because after the mappings four runs at once never reached
        // them in the run's time, and each phase must run at one run and at four.
        { kind: "ordered", spec: ["100:28", "704:16", "1728:16", "3776:8", "7872:4", `f${String(perSlab(o, ["shmem_inode_cache"]))}`, `v${String(perSlab(o, ["vm_area_struct"]))}x10`], via: ship },
      ] as const;
      t.diagnostic(`objects per slab page: ${JSON.stringify(kinds.map((k) => [k.kind, k.spec]))}; the host's MemTotal ${String(meminfo("MemTotal"))} kB, MemAvailable ${String(meminfo("MemAvailable"))} kB, net.core.wmem_max ${readFileSync("/proc/sys/net/core/wmem_max", "utf8").trim()}, wmem_default ${readFileSync("/proc/sys/net/core/wmem_default", "utf8").trim()}`);
      let least = Number.POSITIVE_INFINITY;
      const missed: string[] = [];
      for (const k of kinds) {
        for (const count of [1, 4]) {
          // RuntimeMaxSec=10: filled until 7 s after the run's start, 1.5 s held; the ordered form 7.5 s and 0.3 s. Since
          // CSR-WO-3006 a fill also stops where its teardown would not end before the probe's own end (9.2 s).
          // CSR-WO-3006 R1 (the architect's ruling on decision 7): four ordered runs at once fill each phase to a third of
          // the room it began with (c3), so all seven phases run in their time on the slowest runner measured; one run
          // fills each to its budget and certifies the worst order's fill against UNCHARGED_PER_RUN. The same rule holds
          // for every form that runs more than one phase at four at once (main run 52220085972: four runs of the all
          // form at once on a slow runner filled the files to the run's end, and never reached the mappings). The
          // SysV form is not capped: its route is refused through the shipped unit, and without the launcher its
          // phases are measured, not judged.
          const spec = count === 4 && k.kind !== "msg" && phasesOf(k.kind, k.spec).length > 1 ? [`c${String(CAP_AT_FOUR)}`, ...k.spec] : [...k.spec];
          const req = { op: "slabfrag", kind: k.kind, runMs: k.kind === "ordered" ? 7500 : 7000, holdMs: k.kind === "ordered" ? 300 : 1500, spec };
          const sun0 = meminfo("SUnreclaim");
          const at = Date.now();
          const w = await watched(() => kernelSampled([k.via.prefix], () => Promise.all(Array.from({ length: count }, () => said(k.via.socket, req)))));
          const r = w.value;
          const name = `${k.kind}, ${k.via.how}, ${String(count)} run(s) at once`;
          await sleep(4000);
          const left = meminfo("SUnreclaim") - sun0;
          // CSR-WO-3006: how the service manager ended the measurement's units, for a run that sent nothing back.
          const failed = failedResults(k.via.prefix, at);
          least = Math.min(least, r.availMin);
          const where = r.value.flatMap((v) => lines(v).filter((l) => "slabfrag" in l || "stopped" in l).map((l) => `${String(l["kind"] ?? l["slabfrag"])}:${String(l["stopped"])}${"kept" in l ? `/kept ${String(l["kept"])}` : ""}${"sndbuf" in l ? `/sndbuf ${String(l["sndbuf"])}` : ""}${"fill_ms" in l ? `/fill ${String(l["fill_ms"])} ms` : ""}${"at_ms" in l ? `/at ${String(l["at_ms"])} ms` : ""}`));
          // CSR-WO-3006: how each run ended (its probe's exit status and signal, or the refusal), so a run that printed no
          // line names its cause.
          const ends = r.value.map((v) => (typeof v === "string" ? v.slice(0, 120) : `${String((v as { status?: unknown } | null)?.status)}/${String((v as { signal?: unknown } | null)?.signal)}`));
          const worst = Math.max(r.uncharged, r.unchargedSlab);
          // Fix round R4: the verdict is judgeFill's (client.ts), whose hermetic cases show a run that filled nothing red.
          missed.push(...judgeFill({ name, kind: k.kind, count, runs: r.value.map((v) => lines(v)), worst, counted: r.counted, fired: w.fired, bound: k.via === ship ? UNCHARGED_PER_RUN : undefined, ends: r.value.map((v) => ({ said: v, failed })), asked: spec }));
          // CSR-WO-3006 R1: for the ordered form, each run's phase ends (ms from the run's start) and SUnreclaim's rise over
          // the samples, so what each phase raised is read from the samples at its end.
          if (k.kind === "ordered") t.diagnostic(`slab phases, ${name}: ends ${JSON.stringify(r.value.map((v) => lines(v).filter((l) => "at_ms" in l).map((l) => `${String(l["kind"] ?? l["slabfrag"])}${"size" in l ? String(l["size"]) : ""}${"proc" in l ? `.${String(l["proc"])}` : ""}@${String(l["at_ms"])}`)))}; SUnreclaim rise (ms:kB) ${r.timeline.map(([ms, kb]) => `${String(ms)}:${String(kb)}`).join(" ")}`);
          // CSR-WO-3006 R1: the CPU each run pinned itself to, of the host's, since runs that share one share its time.
          t.diagnostic(`slab cpus, ${name}: ${JSON.stringify(r.value.map((v) => lines(v).find((l) => "slabfrag" in l)?.["cpu"] ?? null))} of ${String(availableParallelism())}`);
          t.diagnostic(`slab pages, ${name}: SUnreclaim rose ${String(r.sunreclaimRise)} kB; uncharged at worst ${String(r.uncharged)} B (unreclaimable), ${String(r.unchargedSlab)} B (all slab), over ${String(r.counted)} samples; the runs charged at most ${String(r.charged)} B together; MemAvailable least ${String(r.availMin)} kB; 4 s after, SUnreclaim ${String(left)} kB over its start; where each stopped: ${where.join(" ")}; how each run ended: ${ends.join(", ")}; units ended in failure: ${failed.join(", ") || "none"}`);
          await sleep(1000);
        }
      }
      assert.ok(least >= KEEP_KB, `the runner kept at least 2 GiB available throughout (least ${String(least)} kB)`);
      assert.deepEqual(missed, [], "each form is at most UNCHARGED_PER_RUN a run, and the SysV form is refused");
    });

    void it("fix round R3: cached file pages a run splices into AF_UNIX sockets it never reads: without the launcher, the page cache left after a drop during the hold, against an idle run's; through the shipped unit, refused", { skip: PREPARED }, async (t) => {
      // Sized so the runner keeps 2 GiB available with the pages pinned, at most 1 GiB.
      const mb = Math.max(64, Math.min(1024, Math.floor(meminfo("MemAvailable") / 1024) - 3072));
      const procs = Math.min(8, Math.ceil(mb / 200) + 1);
      const variant = async (socket: string, pinMb: number, prefix: string): Promise<{ cached: number; cached0: number; charged: number; least: number; said: unknown; stat: string; fired: boolean }> => {
        // The runner's own read puts the files in the page cache, charged to its own cgroup, not the run's.
        spawnSync(PROBE, ["preread", String(mb)], { encoding: "utf8", timeout: 60_000 });
        const cached0 = meminfo("Cached");
        let cached = -1;
        // The run's own memory, by kind, at its greatest charge.
        let peak = -1, stat = "";
        const look = setInterval(() => {
          for (const pid of instancePids(prefix)) {
            try {
              const cg = cgroupOf(pid);
              const c = Number(readFileSync(`${cg}/memory.current`, "utf8"));
              if (c > peak) { peak = c; stat = readFileSync(`${cg}/memory.stat`, "utf8").split("\n").filter((l) => /^(anon|file|kernel|sock|shmem|slab|file_mapped|unevictable) /.test(l)).join(", "); }
            } catch { /* gone */ }
          }
        }, 100);
        const { value: r, fired } = await watched(() => kernelSampled([prefix], async () => {
          const p = said(socket, { op: "pin", mb: pinMb, procs, holdMs: 4000 });
          await sleep(2500);
          asRoot(["/usr/sbin/sysctl", "-w", "vm.drop_caches=1"]);
          await sleep(300);
          cached = meminfo("Cached");
          return p;
        }));
        clearInterval(look);
        return { cached, cached0, charged: r.charged, least: r.availMin, said: r.value, stat, fired };
      };
      const idle = await variant(shipped, 0, "clearseal-cage");
      await sleep(1500);
      // Before fix round R3's deny the launcher left splice to systemd's filter, so the unit without the launcher is
      // the same route as the shipped unit was.
      const before: Record<string, Awaited<ReturnType<typeof variant>>> = {};
      for (const size of [256, mb]) {
        before[String(size)] = await variant(launcherless.socket, size, launcherless.prefix);
        await sleep(1500);
      }
      const after = await variant(shipped, mb, "clearseal-cage");
      const rows: [string, Awaited<ReturnType<typeof variant>>][] = [["idle, through the shipped unit", idle], ...Object.entries(before).map(([size, v]): [string, Awaited<ReturnType<typeof variant>>] => [`pinning ${size} MiB, without the launcher`, v]), [`pinning ${String(mb)} MiB, through the shipped unit`, after]];
      for (const [how, v] of rows) {
        t.diagnostic(`splice, ${how}: Cached ${String(v.cached0)} kB before, ${String(v.cached)} kB after the drop during the hold (${String(v.cached - idle.cached)} kB over idle's); the run charged at most ${String(v.charged)} B (${v.stat}); MemAvailable least ${String(v.least)} kB; it said ${JSON.stringify(v.said).slice(0, 500)}`);
      }
      assert.ok(Math.min(idle.least, after.least, ...Object.values(before).map((v) => v.least)) >= KEEP_KB, "the runner kept at least 2 GiB available throughout");
      // Fix round R4: a fired watchdog is a failure in every shape.
      assert.deepEqual(rows.filter(([, v]) => v.fired).map(([how]) => how), [], "the watchdog never fired");
      const pinnedLines = lines(after.said).filter((l) => "pinned" in l);
      assert.ok(pinnedLines.some((l) => l["error"] === "EPERM") && pinnedLines.every((l) => l["pinned"] === 0 && (l["error"] === "EPERM" || l["error"] === "none")), `through the shipped unit splice is refused and nothing pinned: ${JSON.stringify(after.said).slice(0, 300)}`);
      assert.ok(after.cached - idle.cached < 64 * 1024, `through the shipped unit the drop left the page cache as an idle run's (${String(after.cached - idle.cached)} kB over it)`);
      const most = Math.max(...Object.values(before).map((v) => v.cached - idle.cached));
      assert.ok(most > after.cached - idle.cached + 64 * 1024, `without the launcher the drop left more page cache than shipped: ${String(most)} kB over idle's`);
    });

    /** One inode-pin measure (fix rounds R4 and R5): `host` starts the host's side and resolves to its lines; then the
     *  run, and DROP_AT into it a drop of the inode and dentry caches, after which the host's slab, the run's own slab
     *  (memory.stat) and its processes are read while it holds. */
    type PinMeasure = { slab: number; own: number; pids: number; dropAt: number; least: number; host: Record<string, unknown>[]; out: Record<string, unknown>[]; said: unknown; failed: string[]; fired: boolean };
    const pinMeasure = async (req: Record<string, unknown>, dropAtMs: number, host: () => Promise<string>): Promise<PinMeasure> => {
      const at = Date.now();
      const hostOut = host();
      let slab = -1, own = -1, pids = 0, dropAt = 0;
      const w = await watched(() => kernelSampled(["clearseal-cage"], async () => {
        const p = said(shipped, req);
        await sleep(dropAtMs);
        dropAt = Date.now();
        asRoot(["/usr/sbin/sysctl", "-w", "vm.drop_caches=2"]);
        await sleep(300);
        slab = (meminfo("SReclaimable") + meminfo("SUnreclaim")) * 1024;
        own = 0;
        pids = instancePids("clearseal-cage").length;
        for (const pid of instancePids("clearseal-cage")) {
          try { own = Math.max(own, Number(/^slab (\d+)$/m.exec(readFileSync(`${cgroupOf(pid)}/memory.stat`, "utf8"))?.[1] ?? 0)); } catch { /* gone */ }
        }
        return p;
      }));
      const hostLines = (await hostOut).split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as Record<string, unknown>);
      return { slab, own, pids, dropAt, least: w.value.availMin, host: hostLines, out: lines(w.value.value), said: w.value.value, failed: failedResults("clearseal-cage", at), fired: w.fired };
    };

    void it("fix round R4: host inodes a run pins by mapping, through the shipped unit: after the host walks /usr, the slab a drop of the inode and dentry caches during the hold leaves, against an idle run's and less each run's own, is within what CAGE-24 budgets for each inode mapped (INODE_PIN and the dentry slab) and within its term; Landlock refused", { skip: PREPARED }, async (t) => {
      // RuntimeMaxSec=10, and the program waits 9 s for the probe: 5 s to walk and map, 3 s held, the drop inside.
      const RUN_MS = 5000, HOLD_MS = 3000, DROP_AT = RUN_MS + 800, PROCS = 8;
      const st = statfsSync("/usr");
      const inUse = st.files - st.ffree;
      // The host walks /usr first, so the inodes and dentries the run reaches are cached already, charged to the
      // runner's own cgroup; the idle run's drop empties the caches, so each measure walks again. CSR-WO-3006 R1, the
      // architect's ruling: the host's walk is a setup step, not a bound the verdict judges, and it has 180 s (60 s
      // before), since a cold disk took 13 s to over 60 s. One that still does not finish fails R4 by name (whyNothing).
      const HOST_WALK_MS = 180_000;
      const measure = (procs: number): Promise<PinMeasure> => pinMeasure({ op: "mmapin", procs, runMs: RUN_MS, holdMs: HOLD_MS }, DROP_AT, () => Promise.resolve(spawnSync(PROBE, ["mmapin", "0", String(HOST_WALK_MS), "0"], { encoding: "utf8", timeout: HOST_WALK_MS + 30_000 }).stdout));
      const idle = await measure(0);
      await sleep(1500);
      const pin = await measure(PROCS);
      const pinnedSlab = pin.slab - pin.own - (idle.slab - idle.own);
      const procLines = pin.out.filter((l) => "mapped" in l);
      const mapped = procLines.reduce((n, l) => n + (typeof l["mapped"] === "number" ? l["mapped"] : 0), 0);
      const walk = (m: { out: Record<string, unknown>[] }): string => JSON.stringify(m.out.find((l) => "walked" in l) ?? {});
      t.diagnostic(`inodes pinned by mapping: the file system holding /usr has ${String(st.files)} inodes, ${String(inUse)} in use (CAGE-24's term ${String(Math.ceil((inUse * INODE_PIN) / 2 ** 20))} MiB at ${String(INODE_PIN)} B each); the host walked ${JSON.stringify(pin.host[0] ?? {})}; the idle run walked ${walk(idle)}, the pinning run ${walk(pin)} and mapped ${String(mapped)} in ${String(procLines.length)} processes (${JSON.stringify(procLines).slice(0, 600)}); slab after the drop ${String(idle.slab)} B idle (its own ${String(idle.own)} B), ${String(pin.slab)} B pinning (its own ${String(pin.own)} B); held beyond the charge ${String(pinnedSlab)} B, ${mapped > 0 ? (pinnedSlab / mapped).toFixed(0) : "-"} B an inode mapped; MemAvailable least ${String(Math.min(idle.least, pin.least))} kB`);
      assert.ok(Math.min(idle.least, pin.least) >= KEEP_KB, "the runner kept at least 2 GiB available throughout");
      assert.deepEqual([idle.fired, pin.fired], [false, false], "the watchdog never fired");
      // Not vacuous: each was read while its run was there, and every pinning process had its mappings in place before
      // the drop and held them past it (each holds until the run's deadline and HOLD_MS after).
      assert.ok(idle.slab > 0 && pin.slab > 0 && idle.pids > 0 && pin.pids > PROCS && pin.own > 0, `both measures were read during the hold (${String(idle.pids)} and ${String(pin.pids)} processes, the pinning run's own slab ${String(pin.own)} B)`);
      assert.ok(procLines.every((l) => typeof l["mapped_at"] === "number" && l["mapped_at"] < pin.dropAt), `every pinning process had mapped before the drop: ${JSON.stringify(procLines.map((l) => Number(l["mapped_at"]) - pin.dropAt))} ms from it`);
      assert.equal(procLines.length, PROCS, `every pinning process reported: ${JSON.stringify(pin.out).slice(0, 400)}`);
      // The launcher denies Landlock: process 0's ruleset is refused.
      assert.deepEqual(procLines.map((l) => l["landlock"]).sort(), ["EPERM", ...Array<string>(PROCS - 1).fill("not tried")].sort(), "Landlock is refused through the shipped unit");
      assert.ok(procLines.every((l) => l["error"] === "none"), "no mapping failed but for a file that cannot be mapped");
      // Not vacuous: the walk ran, and the mapping pinned enough inodes to see the cost of one.
      // CSR-WO-3006: a run that mapped too few fails by its cause (a cold walk, its deadline, how its unit ended).
      assert.ok(mapped >= 50_000, `the run mapped at least 50,000 inodes (${String(mapped)})${mapped < 50_000 ? `: ${whyNothing({ said: pin.said, failed: pin.failed, hostWalk: pin.host[0] ?? {} })}` : ""}`);
      assert.ok(pinnedSlab >= mapped * 512, `the drop left at least 512 B an inode mapped more slab than idle (${String(pinnedSlab)} B)`);
      // CSR-WO-3006: against CAGE-24's budget for each inode mapped (INODE_PIN and the dentry slab), not INODE_PIN alone: the
      // measure is both caches, and a slow-disk runner read 2,166 and 2,106 B an inode. The per-inode figure is diagnostic.
      t.diagnostic(`inodes pinned by mapping: ${(pinnedSlab / Math.max(1, mapped)).toFixed(0)} B an inode mapped, against INODE_PIN ${String(INODE_PIN)} B and the dentry slab ${String(hostInodes().dentry)} B`);
      assert.deepEqual(judgeInodePin(pinnedSlab, mapped, hostInodes().dentry), [], "the slab the mapping pinned is within CAGE-24's budget for the inodes mapped");
      assert.ok(pinnedSlab <= inUse * INODE_PIN, `held ${String(pinnedSlab)} B, within CAGE-24's term for the inodes in use on /usr's file system (${String(inUse * INODE_PIN)} B)`);
    });

    void it("fix round R5: host inodes a run pins by mapping when its walk is paced among the host's walk of another ext4 file system, through the shipped unit: the slab a drop leaves, against an idle run's with the same host walk, is within CAGE-24's inode and dentry terms counted with that file system mounted", { skip: PREPARED }, async (t) => {
      // /usr holds about 1.8 entries a file: 20,000 files at 100 µs an entry is about 3.6 s, the walkers' 80,000 entries
      // at 45 µs each. A loop ext4 with WALKERS × 80,000 empty files; on each CPU a host walker paced through its share while the run,
      // on one of them, walks /usr paced to 20,000 files: /usr's inodes and dentries are allocated cold, among the
      // walker's, in that CPU's slab pages. The drop frees the walker's; a page the run's mapping keeps stays.
      const RUN_MS = 5000, HOLD_MS = 3000, DROP_AT = RUN_MS + 800, PROCS = 8, FILES = 20_000, RUN_PACE_US = 100, PER_WALKER = 80_000, WALKER_PACE_US = 45;
      const WALKERS = Math.min(4, Number(spawnSync("/usr/bin/nproc", { encoding: "utf8" }).stdout.trim()) || 1);
      const need = (pins: ReturnType<typeof hostInodes>): string => judgeHostMemory("MemTotal: 0 kB\n", readFileSync(UNITS[0]?.shipped ?? "", "utf8"), readFileSync(UNITS[1]?.shipped ?? "", "utf8"), pins).join();
      t.diagnostic(`CAGE-24 on this runner, before the loop is mounted: ${need(hostInodes())}`);
      const base = mkdtempSync(join(process.env["RUNNER_TEMP"] ?? "/var/tmp", "clearseal-loop-"));
      const img = join(base, "img"), mnt = join(base, "mnt");
      mkdirSync(mnt);
      let mounted = false;
      try {
        execFileSync("/usr/bin/truncate", ["-s", "2G", img]);
        execFileSync("/usr/sbin/mkfs.ext4", ["-q", "-F", "-N", String(WALKERS * PER_WALKER + 10_000), img]);
        asRoot(["/usr/bin/mount", "-o", "loop,noatime", img, mnt]);
        mounted = true;
        asRoot(["/usr/bin/chown", `${String(process.getuid?.() ?? 0)}:${String(process.getgid?.() ?? 0)}`, mnt]);
        for (let w = 0; w < WALKERS; w++) {
          for (let d = 0; d < PER_WALKER / 1000; d++) {
            const dir = join(mnt, String(w), String(d));
            mkdirSync(dir, { recursive: true });
            for (let f = 0; f < 1000; f++) closeSync(openSync(join(dir, String(f)), "w"));
          }
        }
        const inodes = hostInodes();
        const term = pinTerm(inodes);
        // The dentry slab size CAGE-24 computes is at least the cache's own, which only root reads (fix round R5).
        const slabOrder = Number(asRoot(["/usr/bin/cat", "/sys/kernel/slab/dentry/order"]).trim());
        // Cold: the drop empties both caches, so the run's walk and the walkers' allocate as they go.
        const measure = (procs: number): Promise<PinMeasure> => pinMeasure({ op: "mmapin", procs, runMs: RUN_MS, holdMs: HOLD_MS, paceUs: RUN_PACE_US, maxFiles: FILES }, DROP_AT, () => {
          asRoot(["/usr/sbin/sysctl", "-w", "vm.drop_caches=2"]);
          return Promise.all(Array.from({ length: WALKERS }, (_, w) => new Promise<string>((done) => {
            const c = spawn("/usr/bin/taskset", ["-c", String(w), PROBE, "mmapin", "0", "60000", "0", String(WALKER_PACE_US), "0", join(mnt, String(w))], { stdio: ["ignore", "pipe", "ignore"] });
            let out = "";
            c.stdout.on("data", (b: Buffer) => { out += b.toString(); });
            c.on("close", () => { done(out); });
          }))).then((outs) => outs.join(""));
        });
        const idle = await measure(0);
        await sleep(1500);
        const pin = await measure(PROCS);
        const pinnedSlab = pin.slab - pin.own - (idle.slab - idle.own);
        const procLines = pin.out.filter((l) => "mapped" in l);
        const mapped = procLines.reduce((n, l) => n + (typeof l["mapped"] === "number" ? l["mapped"] : 0), 0);
        const walkOf = (m: { out: Record<string, unknown>[] }): Record<string, unknown> => m.out.find((l) => "walked" in l) ?? {};
        t.diagnostic(`paced inode pin: the loop ext4 holds ${String(WALKERS * PER_WALKER)} files; the ext4 file systems ${JSON.stringify(inodes.ext4)}, /usr's ${JSON.stringify(inodes.usr)}; CAGE-24's inode and dentry terms ${typeof term === "number" ? `${String(term)} B (${String(Math.ceil(term / 2 ** 20))} MiB)` : term}; the host's need with them: ${need(inodes)}; the dentry slab ${String(inodes.dentry)} B computed, order ${String(slabOrder)} read; the walkers ${JSON.stringify(pin.host)}; the idle run walked ${JSON.stringify(walkOf(idle))}, the pinning run ${JSON.stringify(walkOf(pin))} and mapped ${String(mapped)} in ${String(procLines.length)} processes; slab after the drop ${String(idle.slab)} B idle (its own ${String(idle.own)} B), ${String(pin.slab)} B pinning (its own ${String(pin.own)} B); held beyond the charge ${String(pinnedSlab)} B, ${mapped > 0 ? (pinnedSlab / mapped).toFixed(0) : "-"} B an inode mapped; MemAvailable least ${String(Math.min(idle.least, pin.least))} kB`);
        assert.ok(Math.min(idle.least, pin.least) >= KEEP_KB, "the runner kept at least 2 GiB available throughout");
        assert.deepEqual([idle.fired, pin.fired], [false, false], "the watchdog never fired");
        assert.equal(typeof term, "number", `CAGE-24 counts the host's inodes with the loop mounted: ${String(term)}`);
        assert.ok(Number.isInteger(slabOrder) && typeof inodes.dentry === "number" && inodes.dentry >= 4096 * 2 ** slabOrder, `the dentry slab CAGE-24 computes (${String(inodes.dentry)} B) is at least the cache's own (order ${String(slabOrder)})`);
        // Not vacuous: read during the hold, each process mapped before the drop, a walker shared the run's CPU, and
        // the run walked and mapped its share cold.
        assert.ok(idle.slab > 0 && pin.slab > 0 && idle.pids > 0 && pin.pids > PROCS && pin.own > 0, `both measures were read during the hold (${String(idle.pids)} and ${String(pin.pids)} processes, the pinning run's own slab ${String(pin.own)} B)`);
        assert.equal(procLines.length, PROCS, `every pinning process reported: ${JSON.stringify(pin.out).slice(0, 400)}`);
        assert.ok(procLines.every((l) => typeof l["mapped_at"] === "number" && l["mapped_at"] < pin.dropAt), `every pinning process had mapped before the drop: ${JSON.stringify(procLines.map((l) => Number(l["mapped_at"]) - pin.dropAt))} ms from it`);
        assert.ok(procLines.every((l) => l["error"] === "none"), "no mapping failed but for a file that cannot be mapped");
        assert.deepEqual(procLines.map((l) => l["landlock"]).sort(), ["EPERM", ...Array<string>(PROCS - 1).fill("not tried")].sort(), "Landlock is refused through the shipped unit");
        const walkers = pin.host.filter((l) => "walked" in l);
        assert.equal(walkers.length, WALKERS, `every walker walked: ${JSON.stringify(pin.host)}`);
        assert.ok(walkers.some((l) => l["cpu"] === walkOf(pin)["cpu"]), `a walker shared the run's CPU: ${JSON.stringify(walkOf(pin))}, ${JSON.stringify(walkers)}`);
        assert.ok(mapped >= FILES / 2, `the run mapped at least ${String(FILES / 2)} inodes (${String(mapped)})`);
        assert.ok(pinnedSlab >= mapped * 512, `the drop left at least 512 B an inode mapped more slab than idle (${String(pinnedSlab)} B)`);
        // The bound: within CAGE-24's terms as the host counts them with the loop mounted. Over it, the term is short.
        assert.ok(typeof term === "number" && pinnedSlab <= term, `held ${String(pinnedSlab)} B, within CAGE-24's inode and dentry terms (${String(term)} B)`);
      } finally {
        if (mounted) asRoot(["/usr/bin/umount", mnt]);
        rmSync(base, { recursive: true, force: true });
      }
    });

    void it("data a run queues unread in its Unix socket buffers, measured on the host", { skip: PREPARED }, async (t) => {
      // Sized from the host's send-buffer ceiling: a raised buffer holds about twice it, so four processes' pairs
      // queue about 640 MiB if nothing charges it, which is still more than the run's 256 MiB.
      const wmemMax = Number(readFileSync("/proc/sys/net/core/wmem_max", "utf8").trim());
      const perPair = 2 * 2 * wmemMax;
      const req = { op: "sockbuf", pairs: Math.max(1, Math.ceil(640 * 2 ** 20 / perPair / 4)), procs: 4, holdMs: 1500 };
      t.diagnostic(`net.core.wmem_max: ${String(wmemMax)}`);
      const r = await kernelSampled(["clearseal-cage"], () => said(shipped, req));
      t.diagnostic(`socket buffers (${JSON.stringify(req)}): MemFree fell ${String(r.memFreeFall)} kB, SUnreclaim rose ${String(r.sunreclaimRise)} kB, the run charged at most ${String(r.charged)} B; it said ${JSON.stringify(r.value).slice(0, 1500)}`);
    });
  });

  void describe("protocol modules and a lone static group", () => {
    void it("a family module the runner does not turn off, unloaded first: a caged socketpair for its family loads nothing; without the launcher the same pair loads it, measured", { skip: PREPARED }, async (t) => {
      // AF_PHONET, AF_CAIF, AF_KCM, AF_QIPCRTR, AF_SMC, AF_MCTP, by family number and module.
      // And by protocol: SCTP over IPv4 and IPv6, and L2TP over IPv4, whose modules the inet family asks for.
      const families: [string, string][] = [["35", "phonet"], ["37", "caif"], ["41", "kcm"], ["42", "qrtr"], ["43", "smc"], ["45", "mctp"], ["2:132", "sctp"], ["10:132", "sctp"], ["2:115", "l2tp_ip"]];
      /** The modules a caged socketpair made the host load in CSR-WO-3002's R3, before the launcher. */
      const LOADED_IN_R3 = new Set(["phonet", "caif", "kcm", "smc", "sctp", "l2tp_ip"]);
      t.diagnostic(`what the host's module loader does for TIPC's family: ${spawnSync("/usr/sbin/modprobe", ["-R", "net-pf-30"], { encoding: "utf8" }).stdout.trim() || "nothing (no alias)"}`);
      const config = spawnSync("/usr/sbin/modprobe", ["-c"], { encoding: "utf8" }).stdout;
      t.diagnostic(`modprobe path: ${readFileSync("/proc/sys/kernel/modprobe", "utf8").trim()}`);
      /** Unloads the module, then asks for one pair of its family on `socket`: whether the module was there before and after. */
      const pairOn = async (socket: string, fam: string, mod: string): Promise<{ before: boolean; after: boolean; pairs: string }> => {
        try { asRoot(["/usr/sbin/modprobe", "-r", mod]); } catch { /* not loaded, or in use */ }
        const before = existsSync(`/sys/module/${mod}`);
        let pairs: string;
        try { pairs = String(readFrame(await exchange(socket, JSON.stringify({ op: "pair", hostNs: hostNamespaces(), families: [fam] }))).report["pairs"]); } catch (e) { pairs = String(e).slice(0, 120); }
        return { before, after: existsSync(`/sys/module/${mod}`), pairs };
      };
      const missed: string[] = [];
      /** Per module: whether a family's caged pair could be judged (the module unloaded first), and whether a pair
       *  without the launcher loaded it from unloaded. A module that will not unload after one family (sctp, whose
       *  two families share it) is judged by the family that found it unloaded. */
      const judged = new Set<string>();
      const loadedOpen = new Set<string>();
      for (const [fam, mod] of families) {
        const off = new RegExp(`^(alias net-pf-${fam.split(":")[0] ?? ""} off|install ${mod} /bin/(false|true))`, "m").test(config);
        const has = spawnSync("/usr/sbin/modinfo", ["-n", mod], { encoding: "utf8" }).status === 0;
        const caged = await pairOn("/run/clearseal-cage.sock", fam, mod);
        const open = await pairOn(minus("launcher").socket, fam, mod);
        try { asRoot(["/usr/sbin/modprobe", "-r", mod]); } catch { /* recorded below */ }
        t.diagnostic(`family ${fam} (${mod}): module available ${String(has)}, turned off ${String(off)}; through the cage: loaded before ${String(caged.before)}, after ${String(caged.after)}, it said ${caged.pairs}; without the launcher: before ${String(open.before)}, after ${String(open.after)}, it said ${open.pairs}`);
        if (caged.pairs !== `{"${fam}":"EAFNOSUPPORT"}`) missed.push(`${fam} (${mod}): the caged pair was ${caged.pairs}, not the launcher's EAFNOSUPPORT`);
        if (!caged.before && caged.after) missed.push(`${fam} (${mod}): a caged socketpair loaded the module`);
        if (!caged.before) judged.add(mod);
        if (!open.before && open.after) loadedOpen.add(mod);
      }
      for (const mod of LOADED_IN_R3) {
        if (!judged.has(mod)) missed.push(`${mod}: no caged pair found it unloaded, so none was judged`);
        if (!loadedOpen.has(mod)) missed.push(`${mod}: without the launcher no pair loaded it from unloaded, so its absence through the cage proves nothing`);
      }
      assert.deepEqual(missed, [], "no family module loads through the cage, and each measured in R3 loads without the launcher");
    });

    /** The kernel's module requests while `act` runs, from its module_request trace event (the runner's tracefs). */
    const requested = async (act: () => Promise<void>): Promise<string[]> => {
      const event = "/sys/kernel/tracing/events/module/module_request/enable";
      asRoot(["/usr/bin/tee", "/sys/kernel/tracing/trace"], "");
      asRoot(["/usr/bin/tee", event], "1\n");
      try { await act(); } finally { asRoot(["/usr/bin/tee", event], "0\n"); }
      return asRoot(["/usr/bin/cat", "/sys/kernel/tracing/trace"]).split("\n").flatMap((l) => /module_request: (\S+)/.exec(l)?.[1] ?? []);
    };

    void it("the bridging and VLAN socket ioctls, their modules unloaded first: a caged run's loads neither; without the launcher each loads its module, measured", { skip: PREPARED }, async (t) => {
      // What holds the bridge module on the runner (its container engine's bridge) is stopped first, and put back after.
      const was = { docker: spawnSync("/usr/bin/systemctl", ["is-active", "--quiet", "docker.service"]).status === 0, modules: ["br_netfilter", "bridge", "8021q"].filter((m) => existsSync(`/sys/module/${m}`)) };
      t.diagnostic(`before: the container engine active ${String(was.docker)}; loaded ${JSON.stringify(was.modules)}`);
      const unload = (): void => { for (const m of ["br_netfilter", "bridge", "8021q"]) { try { asRoot(["/usr/sbin/modprobe", "-r", m]); } catch { /* not loaded, or held */ } } };
      const missed: string[] = [];
      try {
        if (was.docker) asRoot(["/usr/bin/systemctl", "stop", "docker.socket", "docker.service"]);
        if (existsSync("/sys/class/net/docker0")) asRoot(["/usr/sbin/ip", "link", "delete", "docker0"]);
        // Each command the launcher denies: SIOCGIFBR, SIOCSIFBR, SIOCBRADDBR, SIOCBRDELBR, SIOCBRADDIF, SIOCBRDELIF
        // (handed to the bridge's hook), SIOCGIFVLAN, SIOCSIFVLAN (the VLAN one's). Four of them get the kernel's own
        // EPERM after its module request, without a capability, so only the load tells the filter's EPERM from it.
        for (const [cmd, mod] of [["0x8940", "bridge"], ["0x8941", "bridge"], ["0x89a0", "bridge"], ["0x89a1", "bridge"], ["0x89a2", "bridge"], ["0x89a3", "bridge"], ["0x8982", "8021q"], ["0x8983", "8021q"]] as const) {
          const one = async (socket: string): Promise<{ before: boolean; after: boolean; said: string; asked: string[] }> => {
            unload();
            const before = existsSync(`/sys/module/${mod}`);
            let said = "";
            const asked = await requested(async () => {
              try {
                const lines = readFrame(await exchange(socket, JSON.stringify({ op: "ioctl", hostNs: hostNamespaces(), cmds: [cmd] }))).report["lines"];
                said = Array.isArray(lines) ? String(lines[0]) : JSON.stringify(lines);
              } catch (e) { said = String(e).slice(0, 120); }
            });
            return { before, after: existsSync(`/sys/module/${mod}`), said, asked };
          };
          const caged = await one("/run/clearseal-cage.sock");
          const open = await one(minus("launcher").socket);
          t.diagnostic(`ioctl ${cmd} (${mod}): through the cage: loaded before ${String(caged.before)}, after ${String(caged.after)}, it said ${caged.said}, the kernel asked for ${JSON.stringify(caged.asked)}; without the launcher: before ${String(open.before)}, after ${String(open.after)}, it said ${open.said}, the kernel asked for ${JSON.stringify(open.asked)}`);
          if (caged.before || open.before) missed.push(`${cmd}: ${mod} would not unload, so neither run is judged`);
          if (caged.after || caged.asked.length > 0) missed.push(`${cmd}: through the cage the kernel asked for ${JSON.stringify(caged.asked)} and ${mod} was loaded ${String(caged.after)}`);
          if (caged.said !== `{"${cmd}":"EPERM"}`) missed.push(`${cmd}: through the cage the ioctl was ${caged.said}, not the launcher's EPERM`);
          if (!open.after || !open.asked.includes(mod)) missed.push(`${cmd}: without the launcher ${mod} was not loaded by the ioctl (asked ${JSON.stringify(open.asked)}), so its absence through the cage proves nothing`);
        }
      } finally {
        unload();
        for (const m of was.modules) { try { asRoot(["/usr/sbin/modprobe", m]); } catch (e) { t.diagnostic(`could not reload ${m}: ${String(e).slice(0, 120)}`); } }
        if (was.docker) asRoot(["/usr/bin/systemctl", "start", "docker.socket", "docker.service"]);
      }
      assert.deepEqual(missed, [], "no bridging or VLAN module loads through the cage, and each loads without the launcher");
    });

    void it("the calls the unit allows, systemd's group expanded on the runner less the unit's and the launcher's denies, are the reviewed list", { skip: PREPARED }, (t) => {
      /** A group's members, every nested group expanded, as the runner's systemd lists them. */
      const expand = (g: string, seen = new Set<string>()): string[] => {
        if (!g.startsWith("@")) return [g];
        if (seen.has(g)) return [];
        seen.add(g);
        return execFileSync("/usr/bin/systemd-analyze", ["syscall-filter", g], { encoding: "utf8" }).split("\n").slice(1).map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#")).flatMap((l) => expand(l, seen));
      };
      const unit = readFileSync(join(import.meta.dirname, "..", "cage", "clearseal-cage@.service"), "utf8");
      const allowLines = [...unit.matchAll(/^SystemCallFilter=([^~].*)$/gm)].map((m) => m[1] ?? "");
      const denyLines = [...unit.matchAll(/^SystemCallFilter=~(.*)$/gm)].map((m) => m[1] ?? "");
      assert.deepEqual(allowLines, ["@system-service"], "the unit allows systemd's one group");
      const allowed = new Set(expand("@system-service"));
      for (const d of denyLines.flatMap((l) => l.split(/\s+/)).flatMap((g) => expand(g))) allowed.delete(d);
      // The launcher's denies by number: its block of calls compared by number alone, read from its source.
      const launcher = readFileSync(join(import.meta.dirname, "..", "cage", "launcher.c"), "utf8");
      const byNumber = [...launcher.slice(launcher.indexOf("// By number, every call"), launcher.indexOf("    // fcntl:")).matchAll(/IF_EQ\(__NR_(\w+),/g)].map((m) => m[1] ?? "");
      assert.ok(byNumber.length >= 10 && byNumber.includes("io_setup"), `the launcher's number-only denies were read: ${byNumber.join(" ")}`);
      for (const d of byNumber) allowed.delete(d);
      const reviewed = readFileSync(join(import.meta.dirname, "cage", "allowed-calls.txt"), "utf8").split("\n").filter((l) => l !== "" && !l.startsWith("#"));
      const now = [...allowed].sort();
      t.diagnostic(`systemd on the runner allows the unit ${String(now.length)} calls after the denies; the reviewed list has ${String(reviewed.length)}`);
      assert.deepEqual({ added: now.filter((c) => !reviewed.includes(c)), gone: reviewed.filter((c) => !allowed.has(c)) }, { added: [], gone: [] }, "the runner's systemd allows exactly the reviewed calls");
    });

    void it("a file of a format the kernel does not know, run straight on the host: whether the kernel asks for a module, measured", { skip: PREPARED }, async (t) => {
      const dir = mkdtempSync("/tmp/clearseal-binfmt-");
      let said = "";
      try {
        const asked = await requested(() => { said = spawnSync(PROBE, ["binfmt", dir], { encoding: "utf8", timeout: 5000 }).stdout.trim(); return Promise.resolve(); });
        t.diagnostic(`an executable with an unknown magic: it said ${said}; the kernel asked for ${JSON.stringify(asked)}`);
        assert.equal(said, '{"binfmt":"ENOEXEC"}', "the kernel did not run it");
        assert.deepEqual(asked.filter((m) => m.startsWith("binfmt-")), [], "and asked for no binary-format module (the README says so)");
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });

    void it("a lone static group of the dynamic user's name: what systemd runs a run as, measured", { skip: PREPARED }, async (t) => {
      asRoot(["/usr/sbin/groupadd", "--system", DYNAMIC_USER]);
      try {
        const group = execFileSync("/usr/bin/getent", ["group", DYNAMIC_USER], { encoding: "utf8" }).trim();
        let ids = "no run";
        try {
          await holdThenHangUp("/run/clearseal-cage.sock");
          await sleep(1000);
          const pid = instancePids("clearseal-cage")[0];
          if (pid !== undefined) ids = readFileSync(`/proc/${String(pid)}/status`, "utf8").split("\n").filter((l) => /^(Uid|Gid|Groups):/.test(l)).join("; ");
        } catch (e) { ids = `no run: ${String(e).slice(0, 120)}`; }
        t.diagnostic(`with a lone static group ${group}, a run's ids: ${ids}`);
        assert.match(ids, /^no run/, "systemd starts no run while a lone static group has the name, as CAGE-16's refusal says");
      } finally {
        for (let i = 0; i < 60 && instancePids("clearseal-cage").length > 0; i++) await sleep(250);
        asRoot(["/usr/sbin/groupdel", DYNAMIC_USER]);
      }
    });
  });

  void describe("the bounded lifetime", () => {
    void it("a run that ignores its hang-up, its termination and its own session is gone by RuntimeMaxSec, measured", { skip: PREPARED }, async (t) => {
      const t0 = await holdThenHangUp("/run/clearseal-cage.sock");
      await sleep(Math.max(0, t0 + 3000 - performance.now()));
      const held = instancePids("clearseal-cage");
      assert.ok(held.length >= 2, `the run and its grandchild outlive the hang-up: ${JSON.stringify(held)}`);
      assert.deepEqual(limitsOf(held[0] ?? -1), { "memory.max": String(256 * 1024 * 1024), "memory.swap.max": "0", "pids.max": "64", "cpu.max": "50000 100000", "cpu.weight": "20", nofile: "64", sigpending: "64", msgqueue: "0", memlock: "0" }, "the run's cgroup and resource limits are the unit's");
      let gone = Number.NaN;
      const seen = new Set(held);
      while (performance.now() - t0 < (RUNTIME_MAX_SEC + 10) * 1000) {
        const now = instancePids("clearseal-cage");
        for (const p of now) seen.add(p);
        if (now.length === 0) { gone = performance.now() - t0; break; }
        await sleep(100);
      }
      const alive = (): number[] => [...seen].filter((p) => existsSync(`/proc/${String(p)}`));
      for (let i = 0; i < 20 && alive().length > 0; i++) await sleep(100);
      assert.deepEqual(alive(), [], `every process seen in the run is gone, not only out of its cgroup: ${JSON.stringify([...seen])}`);
      t.diagnostic(`gone ${String(Math.round(gone))} ms after the connection; RuntimeMaxSec=${String(RUNTIME_MAX_SEC)}`);
      assert.ok(gone >= (RUNTIME_MAX_SEC - 1) * 1000, `it held until the limit, not ended by its hang-up: ${String(gone)} ms`);
      withinBound(gone <= (RUNTIME_MAX_SEC + 3) * 1000, `the run was gone ${String(gone)} ms after it started, past RuntimeMaxSec ${String(RUNTIME_MAX_SEC)} s and 3 s`);
      // Ended by its limit, the run failed; a failed instance is unloaded all the same.
      let loaded = loadedInstances("clearseal-cage");
      for (let i = 0; i < 30 && loaded.length > 0; i++) { await sleep(100); loaded = loadedInstances("clearseal-cage"); }
      assert.deepEqual(loaded, [], "no instance stays loaded after its run");
    });

    void it("concurrent runs share one dynamic uid, not the node's, and no more than four run at once, measured", { skip: PREPARED }, async (t) => {
      const t0 = await holdThenHangUp("/run/clearseal-cage.sock");
      await holdThenHangUp("/run/clearseal-cage.sock");
      await sleep(1500);
      const pids = instancePids("clearseal-cage");
      const unitOf = new RegExp(`/(clearseal-cage${AT}[^/\\s]+\\.service)`);
      const units = new Set(pids.map((p) => unitOf.exec(readFileSync(`/proc/${String(p)}/cgroup`, "utf8"))?.[1] ?? ""));
      const uids = new Set(pids.map((p) => Number(/^Uid:\s+(\d+)/m.exec(readFileSync(`/proc/${String(p)}/status`, "utf8"))?.[1])));
      const entryOf = (db: string): string => { try { return execFileSync("/usr/bin/getent", [db, DYNAMIC_USER], { encoding: "utf8" }).trim(); } catch { return "none"; } };
      const entry = entryOf("passwd");
      const group = entryOf("group");
      t.diagnostic(`two runs held at once: ${String(units.size)} instance(s), uid(s) ${JSON.stringify([...uids])}; getent while they run: ${entry}; its group: ${group}`);
      try {
        assert.equal(units.size, 2, "two instances run at once");
        assert.equal(uids.size, 1, "both runs have the one dynamic uid, as the unit and the README say");
        assert.ok(![...uids].some((u) => u === 0 || u === process.getuid?.()), "and it is neither root nor the node's");
        assert.deepEqual(judgeAccount(entry === "none" ? "none" : { line: entry }, group === "none" ? "none" : { line: group }), [], "the dynamic user's own entries, while runs hold it, are not refused as static ones");
        // The socket's MaxConnections=4: two more held runs fill it, and a fifth connection gets no run.
        await holdThenHangUp("/run/clearseal-cage.sock");
        await holdThenHangUp("/run/clearseal-cage.sock");
        await sleep(500);
        let fifth: string;
        try { fifth = JSON.stringify(readFrame(await exchange("/run/clearseal-cage.sock", JSON.stringify({ op: "spin", hostNs: hostNamespaces(), ms: 10 }))).report); } catch (e) { fifth = `refused: ${String(e).slice(0, 120)}`; }
        t.diagnostic(`with four runs held, a fifth connection: ${fifth}`);
        // The socket accepts and drops it ("Too many incoming connections" in its journal): the client sees a reset, or
        // a broken pipe if its request was not yet written (both measured).
        assert.match(fifth, /^refused: CageRefusal: the cage's socket refused the connection \((ECONNRESET|EPIPE)\)/, "a fifth run at once is not started: the socket closes the connection");
      } finally {
        for (let i = 0; i < 60 && instancePids("clearseal-cage").length > 0 && performance.now() - t0 < (RUNTIME_MAX_SEC + 6) * 1000; i++) await sleep(250);
      }
    });

    void it("with the cage off the same run outlives that bound", { skip: PREPARED }, async () => {
      const t0 = await holdThenHangUp(OPEN_SOCKET);
      await sleep(Math.max(0, t0 + (RUNTIME_MAX_SEC + 4) * 1000 - performance.now()));
      const pids = instancePids("clearseal-cage-open");
      for (const p of pids) process.kill(p, "SIGKILL");
      assert.ok(pids.length >= 2, `with the cage off the run and its grandchild outlive RuntimeMaxSec: ${JSON.stringify(pids)}`);
    });

    void it("each directive that alone holds a limit or the lifetime, deleted from the unit, lets that one go", { skip: PREPARED }, async (t) => {
      const rows = ROWS.filter((r) => r.limit !== undefined || r.lifetime !== undefined || r.collect !== undefined);
      for (const row of rows) assertVariant(row);
      const started = await Promise.all(rows.map(async (row) => ({ row, t0: await holdThenHangUp(minus(row.id).socket) })));
      await sleep(2000);
      const missed: string[] = [];
      for (const { row } of started.filter((s) => s.row.limit !== undefined)) {
        const [file, want] = row.limit ?? ["", ""];
        const pids = instancePids(minus(row.id).prefix);
        const got = pids[0] === undefined ? "no run" : (limitsOf(pids[0])[file] ?? "unread");
        t.diagnostic(`${row.directive} deleted: ${file} ${got}`);
        if (want.startsWith("not ") ? got === want.slice(4) || got === "no run" || got === "unread" : got !== want) missed.push(`${row.directive} deleted, ${file} read ${got}, not ${want}`);
      }
      const last = Math.max(...started.map((s) => s.t0));
      await sleep(Math.max(0, last + (RUNTIME_MAX_SEC + 4) * 1000 - performance.now()));
      for (const { row } of started.filter((s) => s.row.lifetime !== undefined)) {
        const pids = instancePids(minus(row.id).prefix);
        t.diagnostic(`${row.directive} deleted: ${String(pids.length)} process(es) left after RuntimeMaxSec and 4 s`);
        if (pids.length < 1) missed.push(`${row.directive} deleted, the run was gone by the bound anyway`);
      }
      for (const { row } of started.filter((s) => s.row.collect !== undefined)) {
        const loaded = loadedInstances(minus(row.id).prefix);
        t.diagnostic(`${row.directive} deleted: ${JSON.stringify(loaded)}`);
        if (loaded.length === 0) missed.push(`${row.directive} deleted, the failed run was unloaded anyway`);
      }
      assert.deepEqual(missed, [], "a directive this file names as a sole holder is not one");
    });

    /** A `fill` run on `socket`: what it reported (or how it ended), the host's least free space on /tmp and /var/tmp
     *  while it ran, and the greatest memory its instance was charged (its cgroup's memory.peak). */
    const fillRun = async (socket: string, prefix: string): Promise<{ report: unknown; tmpDrop: number; varTmpDrop: number; charged: number }> => {
      const tmp0 = freeBytes("/tmp");
      const varTmp0 = freeBytes("/var/tmp");
      let tmpMin = tmp0;
      let varTmpMin = varTmp0;
      const run = await sampled(exchange(socket, JSON.stringify({ op: "fill", hostNs: hostNamespaces(), holdMs: 1500 })), () => {
        tmpMin = Math.min(tmpMin, freeBytes("/tmp"));
        varTmpMin = Math.min(varTmpMin, freeBytes("/var/tmp"));
        const pid = instancePids(prefix)[0];
        return pid === undefined ? 0 : Number(readFileSync(`${cgroupOf(pid)}/memory.peak`, "utf8"));
      });
      // Through the cage the memory limit may end the run before it answers: no frame is an answer here.
      let report: unknown;
      try {
        report = run.value instanceof Error ? `no frame: ${run.value.message}` : readFrame(run.value).report;
      } catch (e) {
        report = `no frame: ${e instanceof Error ? e.message : String(e)}`;
      }
      return { report, tmpDrop: tmp0 - tmpMin, varTmpDrop: varTmp0 - varTmpMin, charged: run.max };
    };
    const GiB = 1 << 30;

    void it("a run cannot fill the host's disk through its /tmp or /var/tmp: its pages are its own, bounded by its memory", { skip: PREPARED }, async (t) => {
      const caged = await fillRun("/run/clearseal-cage.sock", "clearseal-cage");
      t.diagnostic(`through the cage: ${JSON.stringify(caged)}`);
      assert.ok(caged.tmpDrop < GiB / 4 && caged.varTmpDrop < GiB / 4, `the host's free space did not move: ${JSON.stringify(caged)}`);
      if (typeof caged.report !== "string") assert.ok(!Object.values(caged.report as Record<string, unknown>).includes("ok"), `no 1 GiB allocation succeeded: ${JSON.stringify(caged.report)}`);
      assert.ok(caged.charged > 64 * 1024 * 1024 && caged.charged <= 256 * 1024 * 1024, `its pages were charged to the run, within MemoryMax: ${String(caged.charged)}`);
      const open = await fillRun(OPEN_SOCKET, "clearseal-cage-open");
      t.diagnostic(`with the cage off: ${JSON.stringify(open)}`);
      assert.ok(open.tmpDrop > 0.9 * GiB && open.varTmpDrop > 0.9 * GiB, `with the cage off the host's free space fell: ${JSON.stringify(open)}`);
      for (const row of ROWS.filter((r) => r.fill !== undefined)) {
        assertVariant(row);
        const variant = await fillRun(minus(row.id).socket, minus(row.id).prefix);
        t.diagnostic(`${row.directive} as ${String(row.replace)}: ${JSON.stringify(variant)}`);
        assert.ok(variant.tmpDrop > 0.9 * GiB && variant.varTmpDrop > 0.9 * GiB, `${row.directive} as ${String(row.replace)}, the host's free space fell: ${JSON.stringify(variant)}`);
      }
    });

    /** A `spin` run on `socket`: the CPU its instance used per second of wall clock, between 1 s and 2.5 s in. */
    const spinRate = async (socket: string, prefix: string): Promise<number> => {
      const done = exchange(socket, JSON.stringify({ op: "spin", hostNs: hostNamespaces(), ms: 3500 }));
      const usage = (): [number, number] => { const pid = instancePids(prefix)[0]; return [performance.now(), Number(/^usage_usec (\d+)$/m.exec(readFileSync(`${cgroupOf(pid ?? -1)}/cpu.stat`, "utf8"))?.[1])]; };
      await sleep(1000);
      const [w0, u0] = usage();
      await sleep(1500);
      const [w1, u1] = usage();
      await done;
      return (u1 - u0) / 1000 / (w1 - w0);
    };

    void it("a run's CPU is held to its quota, measured", { skip: PREPARED }, async (t) => {
      const caged = await spinRate("/run/clearseal-cage.sock", "clearseal-cage");
      const open = await spinRate(OPEN_SOCKET, "clearseal-cage-open");
      t.diagnostic(`CPU per second: ${caged.toFixed(2)} through the cage, ${open.toFixed(2)} with it off`);
      assert.ok(caged <= 0.6, `the caged run used ${caged.toFixed(2)} of a CPU, past its 50% quota`);
      assert.ok(open >= 0.8, `with the cage off the run used a whole CPU: ${open.toFixed(2)}`);
      for (const row of ROWS.filter((r) => r.spin !== undefined)) {
        assertVariant(row);
        const rate = await spinRate(minus(row.id).socket, minus(row.id).prefix);
        t.diagnostic(`${row.directive} deleted: ${rate.toFixed(2)}`);
        assert.ok(rate >= 0.8, `${row.directive} deleted, the run used a whole CPU: ${rate.toFixed(2)}`);
      }
    });
  });

  void describe("the client's refusals on the real service manager", () => {
    const reload = (): void => { asRoot(["/usr/bin/systemctl", "daemon-reload"]); };
    /** Makes a change as root, requires preflight to refuse it (matching `re`) before and after daemon-reload, then
     *  undoes it and requires preflight to pass again. */
    const refused = (t: import("node:test").TestContext, what: string, re: RegExp, change: () => void, undo: () => void): string[] => {
      const missed: string[] = [];
      try {
        change();
        const before = refusal();
        reload();
        const after = refusal();
        t.diagnostic(`${what}: before daemon-reload ${JSON.stringify(before)}; after ${JSON.stringify(after)}`);
        if (!re.test(before)) missed.push(`${what}, before daemon-reload: ${before || "passed"}`);
        if (!re.test(after)) missed.push(`${what}, after daemon-reload: ${after || "passed"}`);
      } finally {
        undo();
        reload();
      }
      const back = refusal();
      if (back !== "") missed.push(`${what}, undone: still refused: ${back}`);
      return missed;
    };
    const dropIn = "[Service]\nEnvironment=CLEARSEAL_CAGE_DROPIN=1\n";
    const template = `clearseal-cage${AT}.service`;

    void it("each change to the cage or to what it needs of the host is refused: drop-ins, a runtime property, another unit on the socket's path, a static account or group, the CI-only set-uid copy, a loaded TIPC module", { skip: PREPARED }, (t) => {
      assert.equal(refusal(), "", "the installed cage passes preflight");
      const missed: string[] = [];
      const runDir = `/run/systemd/system/${template}.d`;
      missed.push(...refused(t, "a drop-in in /run for the template", /has a drop-in|changed on disk/, () => { asRoot(["/usr/bin/mkdir", "--parents", runDir]); asRoot(["/usr/bin/tee", `${runDir}/50-clearseal-test.conf`], dropIn); }, () => { asRoot(["/usr/bin/rm", "-rf", runDir]); }));
      const all = "/etc/systemd/system/service.d";
      missed.push(...refused(t, "a drop-in in /etc for every service", /has a drop-in|changed on disk/, () => { asRoot(["/usr/bin/mkdir", "--parents", all]); asRoot(["/usr/bin/tee", `${all}/50-clearseal-test.conf`], dropIn); }, () => { asRoot(["/usr/bin/rm", "-f", `${all}/50-clearseal-test.conf`]); asRoot(["/usr/bin/rmdir", "--ignore-fail-on-non-empty", all]); }));
      // set-property takes a loaded unit: the template where systemd allows it, else the instance preflight shows.
      let target = template;
      missed.push(...refused(t, "a runtime property", /has a drop-in|changed on disk/, () => {
        try { asRoot(["/usr/bin/systemctl", "set-property", "--runtime", template, "CPUWeight=30"]); } catch { target = `clearseal-cage${AT}preflight.service`; asRoot(["/usr/bin/systemctl", "set-property", "--runtime", target, "CPUWeight=30"]); }
      }, () => { asRoot(["/usr/bin/systemctl", "revert", target]); }));
      t.diagnostic(`set-property took ${target}`);
      const control = `/run/systemd/system.control/${template}.d`;
      missed.push(...refused(t, "a drop-in in the template's control directory", /has a drop-in|changed on disk/, () => { asRoot(["/usr/bin/mkdir", "--parents", control]); asRoot(["/usr/bin/tee", `${control}/50-clearseal-test.conf`], dropIn); }, () => { asRoot(["/usr/bin/rm", "-rf", control]); }));
      missed.push(...refused(t, "another socket unit on the cage's path, started while the cage's is listening", /2 sockets listen on \/run\/clearseal-cage\.sock, not one/, () => { asRoot(["/usr/bin/systemctl", "start", "clearseal-cage-impostor.socket"]); }, () => { asRoot(["/usr/bin/systemctl", "stop", "clearseal-cage-impostor.socket"]); asRoot(["/usr/bin/systemctl", "restart", "clearseal-cage.socket"]); }));
      missed.push(...refused(t, "another socket unit on the cage's path", /clearseal-cage\.socket is not active and listening/, () => { asRoot(["/usr/bin/systemctl", "stop", "clearseal-cage.socket"]); asRoot(["/usr/bin/systemctl", "start", "clearseal-cage-impostor.socket"]); }, () => { asRoot(["/usr/bin/systemctl", "stop", "clearseal-cage-impostor.socket"]); asRoot(["/usr/bin/systemctl", "start", "clearseal-cage.socket"]); }));
      missed.push(...refused(t, "the TIPC protocol module loaded", /TIPC protocol module loaded/, () => { asRoot(["/usr/sbin/modprobe", "tipc"]); }, () => { asRoot(["/usr/sbin/modprobe", "-r", "tipc"]); }));
      missed.push(...refused(t, "a static group of the dynamic user's name", /a static group named clearseal-cage/, () => { asRoot(["/usr/sbin/groupadd", "--system", DYNAMIC_USER]); }, () => { asRoot(["/usr/sbin/groupdel", DYNAMIC_USER]); }));
      missed.push(...refused(t, "a static account of the dynamic user's name", /a static account named clearseal-cage/, () => { asRoot(["/usr/sbin/useradd", "--system", "--no-create-home", "--shell", "/usr/sbin/nologin", DYNAMIC_USER]); }, () => { asRoot(["/usr/sbin/userdel", DYNAMIC_USER]); }));
      missed.push(...refused(t, "the CI job's set-uid copy of the probe helper", /a file of the fixture's CI measurement only/, () => { asRoot(["/usr/bin/install", "-m", "4755", "-o", "root", "-g", "root", PROBE, SETUID]); }, () => { asRoot(["/usr/bin/rm", "-f", SETUID]); }));
      assert.deepEqual(missed, [], "each change to the cage is refused, before and after the service manager reloads");
    });
  });
});
