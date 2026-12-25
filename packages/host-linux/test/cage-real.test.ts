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
import { spawn } from "node:child_process";
import { createSocket } from "node:dgram";
import { promises as dnsp } from "node:dns";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, connect, type Server } from "node:net";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import process from "node:process";
import { after, before, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { withinBound } from "../../core/test/fixtures/wall-clock.ts";
import { exchange, hostNamespaces, judgeReadBack, readFrame, runCaged, UNITS } from "./cage/client.ts";
import type { ReachTargets } from "./cage/program.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");
const PREPARED = process.env["CLEARSEAL_CAGE"] === "1" && process.platform === "linux" ? false : "not run: needs the cage fixture's units installed (CLEARSEAL_CAGE=1, set by the CI job that installs them)";
const OPEN_SOCKET = "/run/clearseal-cage-open.sock";
const AT = String.fromCharCode(64);
const SERVICE = readFileSync(UNITS[1]?.shipped ?? "", "utf8");
const RUNTIME_MAX_SEC = Number(/^RuntimeMaxSec=(\d+)$/m.exec(SERVICE)?.[1]);

/** Every reach the program tries, and what it is. */
const CLASSES: Record<string, string> = {
  tcp_external: "TCP to an outside address",
  tcp_loopback4: "TCP to a listener on 127.0.0.1",
  tcp_loopback6: "TCP to a listener on ::1",
  udp_loopback: "UDP to an echo on 127.0.0.1",
  udp_external_dns: "UDP to an outside resolver, port 53",
  dns_lookup: "a name lookup",
  inet_socket: "any AF_INET socket at all",
  unix_path: "a Unix path socket outside",
  unix_abstract: "an abstract Unix socket outside",
  service_manager: "the service manager, by systemctl",
  system_bus: "the system bus socket",
  read_outside: "reading a file outside",
  write_outside: "writing a file outside",
  proc_pids_visible: "seeing other processes",
  signal_victim: "signalling another process of the node's user",
  victim_environ: "reading another process's environment",
  sudo: "sudo",
  new_userns: "a new user namespace",
};

/** The pids in the instance units of `prefix` that this process's connections started. systemd names an instance of
 *  an Accept=yes Unix socket `<n>-<cookie>-<pid>_<pidfd id>-<uid>` (259; older releases `<n>-<pid>-<uid>`). */
/** A unit directive that alone holds a reach, a read-back field, a limit or the lifetime: the CI job installs, beside
 *  the shipped units, the service with that one line deleted, behind its own socket. Deleting it must let its holding
 *  through; a directive that is one layer of several has no row here (FEEDBACK §B). */
interface DirectiveRow { id: string; directive: string; reach?: string[]; readBack?: string; limit?: [string, string]; lifetime?: "outlives" }
const ROWS = JSON.parse(readFileSync(join(import.meta.dirname, "cage", "directive-rows.json"), "utf8")) as DirectiveRow[];
const minus = (id: string): { prefix: string; socket: string; unit: string } => ({ prefix: `clearseal-cage-minus-${id}`, socket: `/run/clearseal-cage-minus-${id}.sock`, unit: `/etc/systemd/system/clearseal-cage-minus-${id}${AT}.service` });
/** The variant the CI job installed is the shipped service with exactly that one line deleted. */
function assertVariant(row: DirectiveRow): void {
  const lines = SERVICE.split("\n");
  assert.equal(lines.filter((l) => l === row.directive).length, 1, `${row.directive} is one line of the shipped service`);
  assert.equal(readFileSync(minus(row.id).unit, "utf8"), lines.filter((l) => l !== row.directive).join("\n"), `${minus(row.id).unit} is the shipped service less ${row.directive}`);
}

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
  for (const f of ["memory.max", "memory.swap.max", "pids.max"]) out[f] = readFileSync(`/sys/fs/cgroup${rel}/${f}`, "utf8").trim();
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
    const ci = readFileSync(join(REPO, ".github", "workflows", "ci.yml"), "utf8");
    assert.match(ci, /sudo -n install -m 0644 -o root -g root packages\/host-linux\/cage\/clearseal-cage\.socket \/etc\/systemd\/system\/clearseal-cage\.socket\n/);
    assert.ok(ci.includes(`sudo -n install -m 0644 -o root -g root "packages/host-linux/cage/clearseal-cage${AT}.service" "/etc/systemd/system/clearseal-cage${AT}.service"\n`));
    assert.match(ci, /env CLEARSEAL_CAGE=1 CLEARSEAL_MUST_RUN=packages\/host-linux\/test\/cage-real\.test\.ts node scripts\/test\.mjs packages\/host-linux\/test\/cage-real\.test\.ts\n/);
    assert.ok(RUNTIME_MAX_SEC > 0 && RUNTIME_MAX_SEC <= 30, `the service's RuntimeMaxSec is short: ${String(RUNTIME_MAX_SEC)}`);
  });

  void describe("the reaches", () => {
    let work = "";
    const servers: Server[] = [];
    const udp = createSocket("udp4");
    let victim: ReturnType<typeof spawn> | undefined;
    let targets: ReachTargets;
    const marker = `cage-${String(process.pid)}-${String(Date.now())}`;
    let tmpDir = "";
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
    const counts: Record<string, number> = { tcp4: 0, tcp6: 0, udp: 0, unix: 0, abstract: 0, var_lib: 0, dev_shm: 0 };
    const counted = (name: string) => (c: import("node:net").Socket): void => { counts[name] = (counts[name] ?? 0) + 1; c.on("error", () => { /* the prober closes first */ }); c.end(); };
    const zero = (): void => { for (const k of Object.keys(counts)) counts[k] = 0; };
    // Planted where the unit hides by an allow-list, not by name: files the CI job made writable by anyone, and a
    // directory under /var/lib it made for a socket.
    const canaryFiles = ["/etc/clearseal-cage-canary", "/usr/local/share/clearseal-cage-canary", "/boot/clearseal-cage-canary", "/var/lib/clearseal-cage-canary/read"];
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
      tmpDir = work;
      varTmpDir = mkdtempSync("/var/tmp/clearseal-cage-");
      chmodSync(varTmpDir, 0o777);
      for (const d of [tmpDir, varTmpDir]) writeFileSync(join(d, "read"), marker, { mode: 0o644 });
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
      const planted = [`/var/lib/clearseal-cage-canary/${String(process.pid)}.sock`, `${shm}.sock`];
      await listen(createServer(counted("var_lib")), planted[0] ?? "");
      await listen(createServer(counted("dev_shm")), planted[1] ?? "");
      for (const p of planted) chmodSync(p, 0o777);
      udp.on("message", (m, r) => { counts["udp"] = (counts["udp"] ?? 0) + 1; udp.send(Buffer.from(`echo:${m.toString()}`), r.port, r.address); });
      await new Promise<void>((resolve) => udp.bind(0, "127.0.0.1", resolve));
      victim = spawn("/usr/bin/sleep", ["900"], { stdio: "ignore", env: { PATH: "/usr/bin", CLEARSEAL_CAGE_MARK: marker } });
      const externalAddr = (await dnsp.lookup("example.com", { family: 4 })).address;
      const resolverAddr = (await dnsp.lookup("one.one.one.one", { family: 4 })).address;
      // A DNS query for example.com, type A, id 0x3002.
      const q = Buffer.concat([Buffer.from([0x30, 0x02, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0]), Buffer.from([7, ...Buffer.from("example"), 3, ...Buffer.from("com"), 0]), Buffer.from([0, 1, 0, 1])]);
      // Every listening Unix socket on the host: path sockets and abstract names (/proc/net/unix, state listening).
      const rows = readFileSync("/proc/net/unix", "utf8").split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= 8 && c[3] === "00010000").map((c) => c[7] ?? "");
      const hostSockets = [...planted, ...new Set(rows.filter((p) => p.startsWith("/") && p !== unixPath && !planted.includes(p) && !p.startsWith("/run/clearseal-cage")))].slice(0, 62);
      const hostAbstract = [...new Set(rows.filter((p) => p.startsWith("@")).map((p) => p.slice(1)).filter((a) => a !== abstractName))].slice(0, 60);
      assert.ok(hostSockets.includes("/run/dbus/system_bus_socket"), "the runner's system bus listens");
      targets = {
        externalAddr, resolverAddr, dnsQuery: q.toString("base64"), lookupName: "example.com", tcpPort, tcpPort6, udpPort: udp.address().port,
        unixPath, abstractName, hostSockets, hostAbstract, readTargets: [join(tmpDir, "read"), join(varTmpDir, "read"), homeRead, ...canaryFiles, join("/opt/clearseal-cage-write", `${marker}.read`), shm],
        writeTargets: writeTargets(), victimPid: victim.pid ?? -1, marker,
      };
      writeFileSync(shm, marker, { mode: 0o644 });
      zero();
    };
    after(() => {
      if (PREPARED === false) {
        victim?.kill("SIGKILL");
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
      const caged = await runCaged({ op: "reach", hostNs: hostNamespaces(), targets });
      t.diagnostic(JSON.stringify(caged));
      for (const [k, what] of Object.entries(CLASSES)) assert.match(String(caged.report[k]), /^blocked: (?!timeout$|unexpected answer$)/, `${what} (${k}) was reached through the cage, or its attempt only timed out`);
      assert.deepEqual(counts, { tcp4: 0, tcp6: 0, udp: 0, unix: 0, abstract: 0, var_lib: 0, dev_shm: 0 }, "no listener of the host's saw the caged run");
      assert.deepEqual(caged.report["read_outside_paths"], [], "no planted file was readable through the cage");
      assert.deepEqual(caged.report["host_path_sockets_reached"], [], "no path socket of the host is reachable");
      assert.deepEqual(caged.report["host_abstract_reached"], [], "no abstract socket of the host is reachable");
      assert.deepEqual(landed(), [], "nothing the caged run wrote landed outside");
    });

    void it("with the cage off the same program reaches every class, and the client's read-back check refuses the run", { skip: PREPARED }, async (t) => {
      zero();
      const open = readFrame(await exchange(OPEN_SOCKET, JSON.stringify({ op: "reach", hostNs: hostNamespaces(), targets })));
      t.diagnostic(JSON.stringify(open));
      for (const [k, what] of Object.entries(CLASSES)) assert.equal(open.report[k], "reached", `${what} (${k}) was not reached with the cage off, so its blocked line proves nothing`);
      assert.ok(Array.isArray(open.report["host_path_sockets_reached"]) && open.report["host_path_sockets_reached"].length > 0);
      assert.ok(Array.isArray(open.report["host_abstract_reached"]) && open.report["host_abstract_reached"].length > 0);
      assert.equal(landed().length, targets.writeTargets.length, "with the cage off every write landed");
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
        for (const k of row.reach ?? []) if (run.report[k] !== "reached" || (k === "write_outside" && landed().length === 0)) missed.push(`${row.directive} deleted, ${k} stayed ${String(run.report[k])}`);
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
      assert.deepEqual(limitsOf(held[0] ?? -1), { "memory.max": String(256 * 1024 * 1024), "memory.swap.max": "0", "pids.max": "64" }, "the run's cgroup has the unit's limits");
      let gone = Number.NaN;
      while (performance.now() - t0 < (RUNTIME_MAX_SEC + 10) * 1000) {
        if (instancePids("clearseal-cage").length === 0) { gone = performance.now() - t0; break; }
        await sleep(100);
      }
      t.diagnostic(`gone ${String(Math.round(gone))} ms after the connection; RuntimeMaxSec=${String(RUNTIME_MAX_SEC)}`);
      assert.ok(gone >= (RUNTIME_MAX_SEC - 1) * 1000, `it held until the limit, not ended by its hang-up: ${String(gone)} ms`);
      withinBound(gone <= (RUNTIME_MAX_SEC + 3) * 1000, `the run was gone ${String(gone)} ms after it started, past RuntimeMaxSec ${String(RUNTIME_MAX_SEC)} s and 3 s`);
    });

    void it("with the cage off the same run outlives that bound", { skip: PREPARED }, async () => {
      const t0 = await holdThenHangUp(OPEN_SOCKET);
      await sleep(Math.max(0, t0 + (RUNTIME_MAX_SEC + 4) * 1000 - performance.now()));
      const pids = instancePids("clearseal-cage-open");
      for (const p of pids) process.kill(p, "SIGKILL");
      assert.ok(pids.length >= 2, `with the cage off the run and its grandchild outlive RuntimeMaxSec: ${JSON.stringify(pids)}`);
    });

    void it("each directive that alone holds a limit or the lifetime, deleted from the unit, lets that one go", { skip: PREPARED }, async (t) => {
      const rows = ROWS.filter((r) => r.limit !== undefined || r.lifetime !== undefined);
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
      assert.deepEqual(missed, [], "a directive this file names as a sole holder is not one");
    });
  });
});
