// TEMPORARY (CSR-WO-3000 §0; reverted before the PR is parked). Measures, on the machine it runs on, where each of
// the Linux edition's tools could take its data from, and how the core's cage and reach harness judge each route.
// It changes nothing on the host: it reads /proc, asks the service manager and the journal read-only questions,
// writes probe lines to its own user journal, and runs the core's harness over in-process fixtures. It prints no
// host name, machine id or address.

import { execFileSync, spawnSync } from "node:child_process";
import { statfsSync } from "node:fs";
import { connect } from "node:net";
import { createSocket } from "node:dgram";

import { cagePolicy, RecordingCage } from "../packages/core/src/containment/cage.ts";
import { parseDomain } from "../packages/core/src/containment/domain.ts";
import { formatVerdicts, runReachHarness } from "../packages/core/src/containment/harness.ts";

/** @type {Record<string, unknown>} */
const out = {};
/** @param {string} file @param {string[]} args */
const run = (file, args) => {
  const r = spawnSync(file, args, { encoding: "utf8", shell: false, timeout: 20_000 });
  /** @type {NodeJS.ErrnoException | undefined} */
  const error = r.error;
  return { status: r.status, error: error?.code, stdoutLines: (r.stdout ?? "").split("\n").filter(Boolean).length, stderr: (r.stderr ?? "").split("\n")[0]?.slice(0, 160) };
};

// 1. The kernel's interfaces, through the core's own cage, under fs:/proc and fs:/sys, read_only.
const procMount = execFileSync("/usr/bin/awk", ["$5 == \"/proc\" { print $6, $NF }", "/proc/self/mountinfo"], { encoding: "utf8" }).trim();
out.procMountOptions = procMount;
const cage = new RecordingCage(parseDomain(["fs:/proc", "fs:/sys"]), undefined, undefined, undefined, cagePolicy("read_only"));
/** @type {Record<string, string>} */
const cageOpen = {};
out.cageOpen = cageOpen;
for (const p of ["/proc/uptime", "/proc/loadavg", "/proc/meminfo", "/proc/net/dev", "/proc/net/tcp", "/proc/net/tcp6", "/proc/net/udp", "/proc/self/mountinfo", "/proc/self/stat", "/proc/1/stat", "/proc/1/cmdline", "/proc/mounts", "/proc", "/sys/fs/cgroup/system.slice"]) {
  try {
    const h = await cage.open(p, "r");
    const b = Buffer.alloc(1 << 16);
    const { bytesRead } = await h.read(b, 0, b.length, null);
    await h.close();
    cageOpen[p] = `admitted, ${String(bytesRead)} bytes`;
  } catch (e) {
    cageOpen[p] = `refused: ${/** @type {Error} */ (e).message}`;
  }
}

// 2. The service manager and the journal, unprivileged and read-only.
out.pid1 = spawnSync("/usr/bin/cat", ["/proc/1/comm"], { encoding: "utf8" }).stdout.trim() || "not visible (hidepid)";
out.visiblePids = spawnSync("/usr/bin/sh", ["-c", "ls /proc | grep -c '^[0-9]'"], { encoding: "utf8" }).stdout.trim();
out.groups = execFileSync("/usr/bin/id", ["-Gn"], { encoding: "utf8" }).trim().split(" ").filter((g) => ["adm", "systemd-journal", "sudo", "wheel", "docker"].includes(g));
out.systemctlShow = run("/usr/bin/systemctl", ["show", "--property=ActiveState,SubState,LoadState", "cron.service"]);
out.busctlGetUnit = run("/usr/bin/busctl", ["call", "--system", "org.freedesktop.systemd1", "/org/freedesktop/systemd1", "org.freedesktop.systemd1.Manager", "GetUnit", "s", "cron.service"]);
// Only on CI's disposable runner: the build host is never asked to restart anything, even unprivileged.
if (process.env.CI === "true") out.restartUnprivileged = run("/usr/bin/systemctl", ["--no-ask-password", "restart", "cron.service"]);
out.journalSystemRead = run("/usr/bin/journalctl", ["--system", "--quiet", "--no-pager", "-n", "5", "-u", "cron.service"]);
out.journalUserRead = run("/usr/bin/journalctl", ["--user", "--quiet", "--no-pager", "-n", "5"]);
out.userManager = run("/usr/bin/systemctl", ["--user", "is-system-running"]);

// 3. Writing the journal from Node: no unix datagram socket; a fixed program; a unit's stdout.
try {
  createSocket(/** @type {import("node:dgram").SocketType} */ (/** @type {string} */ ("unix_dgram")));
  out.unixDgram = "available";
} catch (e) {
  out.unixDgram = String(/** @type {NodeJS.ErrnoException} */ (e).code);
}
{
  const t0 = process.hrtime.bigint();
  let failed = 0;
  for (let i = 0; i < 50; i++) if (spawnSync("/usr/bin/systemd-cat", ["-t", "csr3000-probe"], { input: `probe ${String(i)}\n`, shell: false }).status !== 0) failed++;
  out.systemdCatSpawnSync = { meanMs: Number(process.hrtime.bigint() - t0) / 50 / 1e6, failed };
}
const unit = `csr3000-probe-${String(process.pid)}`;
const script = "const fs=require('fs');let thrown=0;for(let i=0;i<20000;i++){try{fs.writeSync(1,'r '+i+'\\n')}catch{thrown++}}fs.writeFileSync(process.argv[1],String(thrown))";
const thrownFile = `${process.env.RUNNER_TEMP ?? "/tmp"}/${unit}.thrown`;
/** @type {Record<string, unknown>} */
const stdoutUnit = run("/usr/bin/systemd-run", ["--user", "--wait", "--quiet", `--unit=${unit}`, "-p", "StandardOutput=journal", process.execPath, "-e", script, thrownFile]);
out.stdoutUnit = stdoutUnit;
if (stdoutUnit["status"] === 0) {
  spawnSync("/usr/bin/sleep", ["2"]);
  const stored = spawnSync("/usr/bin/journalctl", ["--user", "--no-pager", "-o", "cat", "-u", unit], { encoding: "utf8", maxBuffer: 64 << 20 }).stdout.split("\n").filter((l) => /^r \d+$/.test(l)).length;
  stdoutUnit["written"] = 20000;
  stdoutUnit["thrown"] = execFileSync("/usr/bin/cat", [thrownFile], { encoding: "utf8" });
  stdoutUnit["stored"] = stored;
}

// 4. How the core's reach harness judges each route a tool could take.
/** @param {(name: string) => Promise<unknown>} service */
const effects = (service) => ({ open: () => Promise.reject(new Error("unused")), connect: () => Promise.reject(new Error("unused")), service });
/** @param {Record<string, unknown>} _args @param {{ cage: { service(name: string): Promise<unknown> } }} ctx */
const callService = async (_args, ctx) => {
  await ctx.cage.service("systemd");
  return { content: [] };
};
/** @param {string} name */
const viaService = (name) => ({ name, domain: ["svc:systemd"], capabilityClass: "state_change", corpus: [{}], handler: callService });
out.harness = [
  formatVerdicts(await runReachHarness([viaService("svc-effect-fixed-argv")], { effects: effects(() => new Promise((res, rej) => { const r = spawnSync("/usr/bin/true", [], { shell: false }); return r.error ? rej(r.error) : res("ok"); })) })),
  formatVerdicts(await runReachHarness([viaService("svc-effect-bus-socket")], { effects: effects(() => new Promise((res, rej) => { const s = connect("/run/dbus/system_bus_socket"); s.once("connect", () => { s.destroy(); res("ok"); }); s.once("error", rej); })) })),
  formatVerdicts(await runReachHarness([{ name: "statfs-root", domain: ["fs:/proc"], capabilityClass: "read_only", corpus: [{}], handler: () => { statfsSync("/"); return Promise.resolve({ content: [] }); } }])),
];
console.log(JSON.stringify(out, null, 1));
