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
import { chmodSync, closeSync, constants, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { createServer, connect, type Server } from "node:net";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import process from "node:process";
import { after, before, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { withinBound } from "../../core/test/fixtures/wall-clock.ts";
import { CageRefusal, exchange, hostNamespaces, judgeReadBack, preflight, readFrame, runCaged, UNITS } from "./cage/client.ts";
import { PROBE, type ReachTargets } from "./cage/program.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");
const PREPARED = process.env["CLEARSEAL_CAGE"] === "1" && process.platform === "linux" ? false : "not run: needs the cage fixture's units installed (CLEARSEAL_CAGE=1, set by the CI job that installs them)";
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
  service_manager: ["the service manager, by systemctl", ["exit 1"]],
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
  dev_hugepages: ["the host's huge-page file system", ["not hugetlbfs"]],
  pty_alloc: ["a pseudo-terminal", ["EPERM"]],
  canary_socket: ["a socket open to anyone, in a top-level directory the unit does not name", ["ENOENT"]],
  canary_fifo: ["a FIFO open to anyone, in a top-level directory the unit does not name", ["ENOENT"]],
  journal_stdout: ["the host journal's stream socket", ["ENOENT"]],
  sys_devices: ["the host's devices under /sys", ["empty"]],
};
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

/** The pids in the instance units of `prefix` that this process's connections started. systemd names an instance of
 *  an Accept=yes Unix socket `<n>-<cookie>-<pid>_<pidfd id>-<uid>` (259; older releases `<n>-<pid>-<uid>`). */
/** A unit directive that alone holds a reach, a read-back field, a limit or the lifetime: the CI job installs, beside
 *  the shipped units, the service with that one line deleted, behind its own socket. Deleting it must let its holding
 *  through; a directive that is one layer of several has no row here (FEEDBACK §B). */
interface DirectiveRow { id: string; directive: string; replace?: string; reach?: string[]; readBack?: string; limit?: [string, string]; lifetime?: "outlives"; collect?: true; fill?: true; spin?: true }
const ROWS = JSON.parse(readFileSync(join(import.meta.dirname, "cage", "directive-rows.json"), "utf8")) as DirectiveRow[];
const minus = (id: string): { prefix: string; socket: string; unit: string } => ({ prefix: `clearseal-cage-minus-${id}`, socket: `/run/clearseal-cage-minus-${id}.sock`, unit: `/etc/systemd/system/clearseal-cage-minus-${id}${AT}.service` });
/** The variant the CI job installed is the shipped service with exactly that one line deleted, or replaced. */
function assertVariant(row: DirectiveRow): void {
  const lines = SERVICE.split("\n");
  assert.equal(lines.filter((l) => l === row.directive).length, 1, `${row.directive} is one line of the shipped service`);
  const want = row.replace === undefined ? lines.filter((l) => l !== row.directive) : lines.map((l) => (l === row.directive ? (row.replace ?? l) : l));
  assert.equal(readFileSync(minus(row.id).unit, "utf8"), want.join("\n"), `${minus(row.id).unit} is the shipped service with ${row.directive} ${row.replace === undefined ? "deleted" : `as ${row.replace}`}`);
}

/** The cgroup directory of the instance holding `pid`. */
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
    assert.ok(ci.includes("sudo -n systemctl set-environment CLEARSEAL_CAGE_CANARY=planted NODE_OPTIONS=--no-warnings\n"), "the job plants the service manager's environment before the run");
    const suid = spawnSync("/usr/libexec/clearseal-cage-suid", ["fill", "/tmp/clearseal-suid-probe", "1"], { timeout: 5000 });
    assert.equal(suid.status, 2, "the set-uid root copy of the probe refuses every op but euid");
    assert.ok(!existsSync("/tmp/clearseal-suid-probe"), "and creates nothing");
    assert.ok(!ci.includes("apparmor_restrict_unprivileged_userns=0"), "the job leaves AppArmor's restriction on: the caged test measures with it on first");
    assert.ok(RUNTIME_MAX_SEC > 0 && RUNTIME_MAX_SEC <= 30, `the service's RuntimeMaxSec is short: ${String(RUNTIME_MAX_SEC)}`);
    assert.ok(ci.includes("sudo -n install -m 0755 -o root -g root packages/host-linux/test/cage/corecount.sh /usr/local/libexec/clearseal-cage-corecount\n"));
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
        writeTargets: writeTargets(), victimPid: victim.pid ?? -1, marker, vsockPort, ptyCount: PTYS, canarySocket, canaryFifo,
      };
      writeFileSync(shm, marker, { mode: 0o644 });
      zero();
    };
    after(() => {
      if (PREPARED === false) {
        victim?.kill("SIGKILL");
        vsock?.kill("SIGKILL");
        if (fifoReader >= 0) closeSync(fifoReader);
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
      for (const restricted of [true, false]) {
        if (!restricted) asRoot(["/usr/sbin/sysctl", "-w", "kernel.apparmor_restrict_unprivileged_userns=0"]);
        zero();
        reset();
        fifoBytes();
        const base = ptyNr();
        const run = await sampled(runCaged({ op: "reach", hostNs: hostNamespaces(), targets }), ptyNr);
        if (run.value instanceof Error) throw run.value;
        const caged = run.value;
        const when = restricted ? "with the runner's restriction on" : "with it off";
        t.diagnostic(`${when}: ${JSON.stringify(caged)}`);
        t.diagnostic(`vsock on the host: ${String(vsockAvailable)}; pseudo-terminals in use ${String(base)}, at most ${String(run.max)} during the run`);
        assert.ok(run.max - base < 10, `the caged run opened no pseudo-terminal of the host's count (${String(base)} to ${String(run.max)}), ${when}`);
        for (const [k, [what, why]] of Object.entries(classes())) assert.ok(why.map((w) => `blocked: ${w}`).includes(String(caged.report[k])), `${what} (${k}) was ${String(caged.report[k])} through the cage ${when}, not blocked for ${why.join(" or ")}`);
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
      for (const [k, [what]] of Object.entries(classes())) assert.equal(open.report[k], "reached", `${what} (${k}) was not reached with the cage off, so its blocked line proves nothing`);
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
    });

    void it("each directive that alone holds a reach or a read-back, deleted from the unit, lets that one through", { skip: PREPARED }, async (t) => {
      const missed: string[] = [];
      for (const row of ROWS.filter((r) => r.reach !== undefined || r.readBack !== undefined)) {
        assertVariant(row);
        reset();
        const run = readFrame(await exchange(minus(row.id).socket, JSON.stringify({ op: "reach", hostNs: hostNamespaces(), targets })));
        t.diagnostic(`${row.directive} deleted: ${JSON.stringify(run)}`);
        for (const k of row.reach ?? []) assert.ok(k in CLASSES || k in VSOCK_CLASSES, `${row.id} names a class this file does not have: ${k}`);
        for (const k of (row.reach ?? []).filter((c) => c in classes())) if (run.report[k] !== "reached" || (k === "write_outside" && landed().length === 0)) missed.push(`${row.directive} deleted, ${k} stayed ${String(run.report[k])}`);
        if (row.readBack !== undefined && !judgeReadBack(run.readBack, process.getuid?.() ?? -1).join("; ").includes(row.readBack)) missed.push(`${row.directive} deleted, the read-back did not show ${row.readBack}: ${JSON.stringify(run.readBack)}`);
      }
      reset();
      assert.deepEqual(missed, [], "a directive this file names as a sole holder is not one");
    });
  });

  void describe("the bounded lifetime", () => {
    void it("a run that ignores its hang-up, its termination and its own session is gone by RuntimeMaxSec, measured", { skip: PREPARED }, async (t) => {
      const t0 = await holdThenHangUp("/run/clearseal-cage.sock");
      await sleep(Math.max(0, t0 + 3000 - performance.now()));
      const held = instancePids("clearseal-cage");
      assert.ok(held.length >= 2, `the run and its grandchild outlive the hang-up: ${JSON.stringify(held)}`);
      assert.deepEqual(limitsOf(held[0] ?? -1), { "memory.max": String(256 * 1024 * 1024), "memory.swap.max": "0", "pids.max": "64", "cpu.max": "50000 100000", "cpu.weight": "20" }, "the run's cgroup has the unit's limits");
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
        if (want.startsWith("not ") ? got === want.slice(4) || got === "no run" : got !== want) missed.push(`${row.directive} deleted, ${file} read ${got}, not ${want}`);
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

    void it("a drop-in for the template, one for every service, a runtime property and another unit on the socket's path are each refused", { skip: PREPARED }, (t) => {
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
      assert.deepEqual(missed, [], "each change to the cage is refused, before and after the service manager reloads");
    });
  });
});
