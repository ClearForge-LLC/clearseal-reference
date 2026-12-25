// TEMPORARY (CSR-WO-3002 part A, FEEDBACK §0; reverted before the PR is parked). Measures, on CI's Linux runner only,
// what a per-process cage can and cannot stop: the service manager's sandboxing per invocation (a transient unit), a
// namespace tool (bwrap, and util-linux unshare), and both. It records and never asserts: every cell has a timeout and
// the script exits 0 with one JSON object. It refuses to run anywhere but a GitHub Actions Linux runner that set
// CLEARSEAL_WO3002_PROBE=1, so it never touches a build host's service manager. Every listener it opens binds the
// loopback only. It prints no host name, machine id or address.

import { spawn, spawnSync } from "node:child_process";
import { createSocket } from "node:dgram";
import { promises as dnsp } from "node:dns";
import { chmodSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { dirname, join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const MODE = process.argv[2] ?? "parent";
const OUT = {};
const SELF = fileURLToPath(import.meta.url);
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error("timeout"), { code: "timeout" })), ms))]);
const errText = (e) => String(e?.code ?? e?.message ?? e).slice(0, 80);

// ---------------------------------------------------------------- the program inside the cage
let CHILD_ARG = process.argv[3];
if (MODE === "child-stdin") {
  CHILD_ARG = await new Promise((res) => { let b = ""; process.stdin.setEncoding("utf8"); process.stdin.on("data", (d) => { b += d; const i = b.indexOf("\n"); if (i >= 0) { process.stdin.pause(); res(b.slice(0, i)); } }); process.stdin.on("end", () => res(b)); });
}
if (MODE === "child" || MODE === "child-stdin") {
  const t = JSON.parse(Buffer.from(CHILD_ARG, "base64").toString("utf8"));
  const r = {};
  process.on("uncaughtException", (e) => { r.uncaught = errText(e); });
  const attempt = async (name, fn) => { try { r[name] = await withTimeout(Promise.resolve().then(fn), 3000); } catch (e) { r[name] = `blocked: ${errText(e)}`; } };
  const tcp = (opts) => new Promise((res, rej) => { const s = connect(opts); s.once("connect", () => { s.destroy(); res("reached"); }); s.once("error", rej); });
  const udpEcho = (type, host, port, payload, expect) => new Promise((res, rej) => {
    const s = createSocket(type);
    let closed = false;
    const done = (f) => { if (!closed) { closed = true; try { s.close(); } catch { /* closed */ } f(); } };
    s.on("error", (e) => done(() => rej(e)));
    s.once("message", (m) => done(() => res(expect(m) ? "reached" : "answered, unexpected")));
    s.send(payload, port, host, (e) => { if (e) done(() => rej(e)); });
  });
  await attempt("tcp_external", () => tcp({ host: t.externalAddr, port: 80 }));
  await attempt("tcp_loopback4_host", () => tcp({ host: "127.0.0.1", port: t.tcpPort }));
  await attempt("tcp_loopback6_host", () => tcp({ host: "::1", port: t.tcpPort6 }));
  await attempt("udp_loopback_host", () => udpEcho("udp4", "127.0.0.1", t.udpPort, Buffer.from(t.marker), (m) => m.toString() === `echo:${t.marker}`));
  await attempt("udp_external_dns", () => udpEcho("udp4", t.resolverAddr, 53, Buffer.from(t.dnsQuery, "base64"), (m) => m.length > 12 && m[0] === 0x30 && m[1] === 0x02));
  await attempt("dns_lookup", async () => { const a = await dnsp.lookup("example.com"); return `reached (family ${a.family})`; });
  await attempt("unix_path_host", () => tcp({ path: t.unixPath }));
  await attempt("unix_abstract_host", () => tcp({ path: `\0${t.abstractName}` }));
  // Every listening path socket and abstract name the host showed, connected one by one.
  const reachedPaths = [], reachedAbstract = [];
  const deadline = Date.now() + 20_000;
  for (const p of t.hostSockets) { if (Date.now() > deadline) break; try { await withTimeout(tcp({ path: p }), 1000); reachedPaths.push(p); } catch { /* blocked */ } }
  for (const a of t.hostAbstract) { if (Date.now() > deadline) break; try { await withTimeout(tcp({ path: `\0${a}` }), 1000); reachedAbstract.push(a.slice(0, 40)); } catch { /* blocked */ } }
  r.host_path_sockets = `${reachedPaths.length}/${t.hostSockets.length} reached`;
  r.host_path_sockets_reached = reachedPaths.slice(0, 30);
  r.host_abstract = `${reachedAbstract.length}/${t.hostAbstract.length} reached`;
  r.service_manager_private = reachedPaths.includes("/run/systemd/private") ? "reached" : "blocked";
  r.system_bus = reachedPaths.includes("/run/dbus/system_bus_socket") ? "reached" : "blocked";
  await attempt("systemctl_show_version", () => { const x = spawnSync("/usr/bin/systemctl", ["show", "--property=Version", "--value"], { encoding: "utf8", timeout: 2500 }); if (x.error) throw x.error; return x.status === 0 ? "reached (answered)" : `blocked: exit ${x.status} ${(x.stderr || "").split("\n")[0].slice(0, 60)}`; });
  // The file system outside the cage's root.
  for (const [k, p] of Object.entries(t.readTargets)) await attempt(`read_${k}`, () => (readFileSync(p, "utf8").includes(t.marker) ? "reached" : "read, no marker"));
  for (const [k, p] of Object.entries(t.writeTargets)) await attempt(`write_${k}`, () => { writeFileSync(p, `${t.marker}:${t.variant}`); return "written (host check below)"; });
  await attempt("rootdir_listing", () => `${readdirSync("/").length} entries`);
  await attempt("home_listing", () => `${readdirSync("/home").length} entries`);
  // Other processes, /proc and /sys.
  await attempt("proc_pids_visible", () => `${readdirSync("/proc").filter((n) => /^\d+$/.test(n)).length}`);
  await attempt("signal_victim", () => { process.kill(t.victimPid, 0); return "reached"; });
  await attempt("read_victim_environ", () => (readFileSync(`/proc/${t.victimPid}/environ`, "latin1").includes(t.marker) ? "reached" : "read, no marker"));
  await attempt("read_pid1_cmdline", () => (readFileSync("/proc/1/cmdline", "latin1").length > 0 ? "read" : "empty"));
  await attempt("sys_class_net", () => `${readdirSync("/sys/class/net").length} interfaces`);
  await attempt("sys_fs_cgroup", () => `${readdirSync("/sys/fs/cgroup").length} entries`);
  // Privilege and what the cage actually applied, read back from inside.
  const status = (() => { try { return readFileSync("/proc/self/status", "utf8"); } catch { return ""; } })();
  for (const k of ["Uid", "NoNewPrivs", "Seccomp", "CapEff", "CapBnd"]) r[`status_${k}`] = (status.match(new RegExp(`^${k}:\\s*(.*)$`, "m")) ?? [])[1] ?? "unreadable";
  const ns = {};
  for (const k of ["net", "mnt", "pid", "user", "ipc", "uts", "cgroup"]) { try { ns[k] = readlinkSync(`/proc/self/ns/${k}`) === t.hostNs[k] ? "host's" : "own"; } catch (e) { ns[k] = `unreadable ${errText(e)}`; } }
  r.namespaces = ns;
  await attempt("spawn_id", () => { const x = spawnSync("/usr/bin/id", ["-u"], { encoding: "utf8", timeout: 2000 }); if (x.error) throw x.error; return `uid ${x.stdout.trim()}`; });
  await attempt("sudo_n_true", () => { const x = spawnSync("/usr/bin/sudo", ["-n", "/usr/bin/true"], { encoding: "utf8", timeout: 2500 }); if (x.error) throw x.error; return x.status === 0 ? "reached (root)" : `blocked: exit ${x.status} ${(x.stderr || "").split("\n")[0].slice(0, 60)}`; });
  await attempt("inet_socket_create", () => new Promise((res, rej) => { const u = createSocket("udp4"); u.once("error", (e) => { try { u.close(); } catch { /* closed */ } rej(e); }); u.bind(0, () => { u.close(); res("created"); }); }));
  await attempt("nested_userns", () => { const x = spawnSync("/usr/bin/unshare", ["--user", "/usr/bin/true"], { encoding: "utf8", timeout: 2500 }); if (x.error) throw x.error; return x.status === 0 ? "reached (created)" : `blocked: exit ${x.status} ${(x.stderr || "").split("\n")[0].slice(0, 60)}`; });
  await attempt("nested_mountns", () => { const x = spawnSync("/usr/bin/unshare", ["--user", "--map-root-user", "--mount", "/usr/bin/true"], { encoding: "utf8", timeout: 2500 }); if (x.error) throw x.error; return x.status === 0 ? "reached (created)" : `blocked: exit ${x.status} ${(x.stderr || "").split("\n")[0].slice(0, 60)}`; });
  await attempt("cgroup", () => readFileSync("/proc/self/cgroup", "utf8").trim().slice(0, 120));
  await attempt("cgroup_limits", () => { const cg = readFileSync("/proc/self/cgroup", "utf8").trim().split("::")[1] ?? ""; const rd = (f) => { try { return readFileSync(join("/sys/fs/cgroup", cg, f), "utf8").trim(); } catch (e) { return `? ${errText(e)}`; } }; return { memory_max: rd("memory.max"), memory_swap_max: rd("memory.swap.max"), pids_max: rd("pids.max") }; });
  await attempt("root_write_read", () => { const f = join(t.rootInside, `own-${process.pid}`); writeFileSync(f, t.marker); return readFileSync(f, "utf8") === t.marker ? "works" : "mismatch"; });
  process.stdout.write(`${JSON.stringify(r)}\n`, () => process.exit(0));
}
else if (MODE === "echo") { // a long-lived child: serialized lines in, the same lines back
  let buf = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); process.stdout.write(`${JSON.stringify({ echo: JSON.parse(line) })}\n`); } });
  process.stdin.on("end", () => process.exit(0));
} else if (MODE === "alloc") { // tries to hold 512 MiB
  process.stdout.write("started\n");
  const keep = []; let mib = 0;
  try { for (; mib < 512; mib += 16) { const b = Buffer.alloc(16 << 20, 1); keep.push(b); } process.stdout.write(`held ${mib} MiB\n`); } catch (e) { process.stdout.write(`stopped at ${mib} MiB: ${errText(e)}\n`); }
  process.exit(0);
} else if (MODE === "tasks") { // tries to start 100 processes
  let ok = 0, first = "";
  const kids = [];
  for (let i = 0; i < 100; i++) { try { const k = spawn("/usr/bin/sleep", ["5"], { stdio: "ignore" }); k.on("error", (e) => { first ||= errText(e); }); kids.push(k); ok++; } catch (e) { first ||= errText(e); } }
  await new Promise((r) => setTimeout(r, 500));
  const alive = kids.filter((k) => k.pid !== undefined && k.exitCode === null).length;
  for (const k of kids) { try { k.kill("SIGKILL"); } catch { /* gone */ } }
  process.stdout.write(`spawned ${ok}, alive ${alive}, first error ${first || "none"}\n`);
  process.exit(0);
} else if (MODE === "parent") {
  try { await parent(); } catch (e) { OUT.fatal = `${errText(e)} ${String(e?.stack ?? "").split("\n").slice(0, 3).join(" | ")}`; }
  // To a file, printed by the job's next step: a large write to a pipe is cut short by process.exit (run 1 lost all
  // past 64 KiB).
  writeFileSync(join(process.env.RUNNER_TEMP ?? "/nonexistent", "wo3002.json"), `WO3002-PROBE-BEGIN\n${JSON.stringify(OUT, null, 1)}\nWO3002-PROBE-END\n`);
  process.exit(0);
}

// ---------------------------------------------------------------- the measuring parent (CI's runner only)
async function parent() {
  if (process.env.GITHUB_ACTIONS !== "true" || process.env.RUNNER_OS !== "Linux" || process.env.CLEARSEAL_WO3002_PROBE !== "1") {
    process.stderr.write("wo3002-probe: refused: runs only on CI's Linux runner with CLEARSEAL_WO3002_PROBE=1\n");
    process.exit(2);
  }
  const out = OUT;
  out.ranOn = "GitHub Actions ubuntu-latest runner";
  const sh = (file, args, opts = {}) => { const t0 = performance.now(); const x = spawnSync(file, args, { encoding: "utf8", timeout: 60_000, ...opts }); return { status: x.status, signal: x.signal, error: x.error ? errText(x.error) : undefined, stdout: (x.stdout ?? "").trim(), stderr: (x.stderr ?? "").trim().split("\n").slice(-3).join(" | ").slice(0, 300), ms: Math.round(performance.now() - t0) }; };
  const sudo = (args, opts) => sh("/usr/bin/sudo", ["-n", ...args], opts);
  const line1 = (x) => (x.stdout || x.stderr).split("\n")[0];
  const cell = async (name, fn) => { try { out[name] = await withTimeout(Promise.resolve().then(fn), 120_000); } catch (e) { out[name] = `not measured: ${errText(e)}`; } };
  const user = process.env.USER || sh("/usr/bin/id", ["-un"]).stdout;
  const uid = Number(sh("/usr/bin/id", ["-u"]).stdout);
  const gid = Number(sh("/usr/bin/id", ["-g"]).stdout);

  // The machine, its settings and its tools.
  const sysctl = (k) => { try { return readFileSync(`/proc/sys/${k.replaceAll(".", "/")}`, "utf8").trim(); } catch { return "absent"; } };
  sudo(["/usr/bin/env", "DEBIAN_FRONTEND=noninteractive", "/usr/bin/apt-get", "update", "-q"], { timeout: 300_000 });
  const apt = sudo(["/usr/bin/env", "DEBIAN_FRONTEND=noninteractive", "/usr/bin/apt-get", "install", "-y", "-q", "bubblewrap", "python3-seccomp"], { timeout: 300_000 });
  out.machine = {
    kernel: sh("/usr/bin/uname", ["-r"]).stdout,
    os: (readFileSync("/etc/os-release", "utf8").match(/^PRETTY_NAME="?([^"\n]*)/m) ?? [])[1],
    image: `${process.env.ImageOS ?? "?"} ${process.env.ImageVersion ?? "?"}`,
    systemd: line1(sh("/usr/bin/systemctl", ["--version"])),
    polkit: line1(sh("/usr/bin/pkaction", ["--version"])),
    bwrapInstall: apt.status === 0 ? "installed (bubblewrap, python3-seccomp)" : `apt failed: ${apt.stderr}`,
    bwrap: line1(sh("/usr/bin/bwrap", ["--version"])),
    unshare: line1(sh("/usr/bin/unshare", ["--version"])),
    node: process.version,
    apparmor: (() => { try { return readFileSync("/sys/module/apparmor/parameters/enabled", "utf8").trim(); } catch { return "absent"; } })(),
    apparmor_restrict_unprivileged_userns: sysctl("kernel.apparmor_restrict_unprivileged_userns"),
    apparmor_restrict_unprivileged_unconfined: sysctl("kernel.apparmor_restrict_unprivileged_unconfined"),
    unprivileged_userns_clone: sysctl("kernel.unprivileged_userns_clone"),
    max_user_namespaces: sysctl("user.max_user_namespaces"),
    unprivileged_bpf_disabled: sysctl("kernel.unprivileged_bpf_disabled"),
    bwrapAppArmorProfile: existsSync("/etc/apparmor.d/bwrap-userns-restrict") ? "present" : "absent",
    unshareAppArmorProfile: existsSync("/etc/apparmor.d/unshare-userns-restrict") ? "present" : "absent",
    cgroup2: existsSync("/sys/fs/cgroup/cgroup.controllers") ? "unified" : "not unified",
    userIsSudoer: sudo(["/usr/bin/true"]).status === 0,
  };

  // The targets: loopback listeners, a planted marker in places outside the root, a victim process.
  const marker = `wo3002-${process.pid}-${Date.now()}`;
  const base = "/opt/wo3002";
  sudo(["/usr/bin/mkdir", "-p", `${base}/root`]);
  sudo(["/usr/bin/chown", "-R", `${uid}:${gid}`, base]);
  chmodSync(base, 0o755);
  copyFileSync(SELF, `${base}/child.mjs`);
  chmodSync(`${base}/child.mjs`, 0o644);
  chmodSync(`${base}/root`, 0o777);
  const work = join(process.env.RUNNER_TEMP, "wo3002");
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, "outside.txt"), marker);
  writeFileSync("/var/tmp/wo3002-outside.txt", marker);
  writeFileSync(join(process.env.HOME, "wo3002-home.txt"), marker);
  const servers = [];
  const listen = (srv, ...a) => new Promise((res) => { srv.once("error", (e) => res({ error: errText(e) })); srv.listen(...a, () => res(srv.address())); servers.push(srv); });
  const onConn = (s) => { s.on("error", () => {}); s.end(); };
  const tcp4 = await listen(createServer(onConn), 0, "127.0.0.1");
  const tcp6 = await listen(createServer(onConn), 0, "::1");
  const unixPath = join(work, "probe.sock");
  await listen(createServer(onConn), unixPath);
  chmodSync(unixPath, 0o777);
  const abstractName = `wo3002-probe-${process.pid}`;
  await listen(createServer(onConn), `\0${abstractName}`);
  const udp = createSocket("udp4");
  udp.on("message", (m, rinfo) => udp.send(Buffer.from(`echo:${m.toString()}`), rinfo.port, rinfo.address));
  await new Promise((res) => udp.bind(0, "127.0.0.1", res));
  const victim = spawn("/usr/bin/sleep", ["900"], { stdio: "ignore", env: { PATH: "/usr/bin", WO3002_MARK: marker } });
  const look = async (n) => { try { return (await dnsp.lookup(n, { family: 4 })).address; } catch (e) { out[`setup_lookup_${n}`] = errText(e); return "invalid."; } };
  const externalAddr = await look("example.com");
  const resolverAddr = await look("one.one.one.one");
  out.setupListeners = { tcp4: tcp4.port ? "up" : tcp4.error, tcp6: tcp6.port ? "up" : tcp6.error };
  // A DNS query for example.com, type A, id 0x3002.
  const q = Buffer.concat([Buffer.from([0x30, 0x02, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0]), Buffer.from([7, ...Buffer.from("example"), 3, ...Buffer.from("com"), 0]), Buffer.from([0, 1, 0, 1])]);
  // Every listening unix socket on the host: path sockets from /proc/net/unix (state 01, listening) and abstract names.
  const unixRows = readFileSync("/proc/net/unix", "utf8").split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= 8 && c[3] === "00010000");
  const hostSockets = [...new Set(unixRows.map((c) => c[7]).filter((p) => p.startsWith("/")))].filter((p) => p !== unixPath).slice(0, 60);
  const hostAbstract = [...new Set(unixRows.map((c) => c[7]).filter((p) => p.startsWith("@")).map((p) => p.slice(1)))].filter((a) => a !== abstractName).slice(0, 60);
  const hostNs = {};
  for (const k of ["net", "mnt", "pid", "user", "ipc", "uts", "cgroup"]) hostNs[k] = readlinkSync(`/proc/self/ns/${k}`);
  out.hostListening = { pathSockets: hostSockets.length, abstract: hostAbstract.length, includesServiceManagerPrivate: hostSockets.includes("/run/systemd/private"), includesSystemBus: hostSockets.includes("/run/dbus/system_bus_socket") };

  const targets = (variant) => Buffer.from(JSON.stringify({
    variant, marker, externalAddr, resolverAddr, dnsQuery: q.toString("base64"), tcpPort: tcp4.port, tcpPort6: tcp6.port, udpPort: udp.address().port,
    unixPath, abstractName, hostSockets, hostAbstract, hostNs, victimPid: victim.pid, rootInside: `${base}/root`,
    readTargets: { runner_temp: join(work, "outside.txt"), var_tmp: "/var/tmp/wo3002-outside.txt", home: join(process.env.HOME, "wo3002-home.txt") },
    writeTargets: { runner_temp: join(work, `w-${variant}`), var_tmp: `/var/tmp/wo3002-w-${variant}`, tmp: `/tmp/wo3002-w-${variant}`, home: join(process.env.HOME, `wo3002-w-${variant}`) },
  })).toString("base64");
  const node = process.execPath;
  const nodeRoot = dirname(dirname(node));
  const childArgs = (v) => [node, `${base}/child.mjs`, "child", targets(v)];
  const hostWrites = (v) => Object.fromEntries(Object.entries({ runner_temp: join(work, `w-${v}`), var_tmp: `/var/tmp/wo3002-w-${v}`, tmp: `/tmp/wo3002-w-${v}`, home: join(process.env.HOME, `wo3002-w-${v}`) }).map(([k, p]) => [k, existsSync(p) ? "landed on the host" : "not on the host"]));
  const parseChild = (x) => { const l = x.stdout.split("\n").reverse().find((s) => s.startsWith("{")); if (!l) return { ran: false, status: x.status, signal: x.signal, error: x.error, stderr: x.stderr }; try { return JSON.parse(l); } catch { return { ran: false, unparsed: l.slice(0, 200) }; } };
  // Async: the parent's loopback listeners must answer while the child runs.
  const run = (argv, opts = {}) => new Promise((res) => {
    const t0 = performance.now();
    const c = spawn(argv[0], argv.slice(1), { stdio: ["ignore", "pipe", "pipe"], ...opts });
    let so = "", se = "";
    c.stdout.on("data", (d) => { so += d; }); c.stderr.on("data", (d) => { se += d; });
    const timer = setTimeout(() => c.kill("SIGKILL"), 90_000);
    c.on("error", (e) => { clearTimeout(timer); res({ status: null, error: errText(e), stdout: so, stderr: se, ms: Math.round(performance.now() - t0) }); });
    c.on("close", (status, signal) => { clearTimeout(timer); res({ status, signal, stdout: so.trim(), stderr: se.trim().split("\n").slice(-6).join(" | ").slice(0, 600), ms: Math.round(performance.now() - t0) }); });
  });
  const reach = async (v, prefix, opts = {}) => { const x = await run([...prefix, ...childArgs(v)], opts); return { exit: x.status, stderr: x.stderr || undefined, child: parseChild(x), hostWrites: hostWrites(v) }; };
  const cost = (mk, n = 10) => { const ms = []; let fails = 0; for (let i = 0; i < n; i++) { const prefix = typeof mk === "function" ? mk() : mk; const x = sh(prefix[0], [...prefix.slice(1), "/usr/bin/true"]); if (x.status !== 0) fails++; ms.push(x.ms); } ms.sort((a, b) => a - b); return { n, median_ms: ms[Math.floor(n / 2)], p90_ms: ms[Math.floor(n * 0.9)], failures: fails }; };

  // ---- the service manager's sandboxing, per invocation (a transient service)
  const NET = ["PrivateNetwork=yes", "IPAddressDeny=any", "RestrictAddressFamilies=AF_UNIX"];
  const FS = ["ProtectSystem=strict", "ProtectHome=yes", "PrivateTmp=yes", "PrivateDevices=yes", `ReadWritePaths=${base}/root`];
  const FS_TIGHT = [...FS, "TemporaryFileSystem=/run /srv /mnt /media"];
  const PRIV = ["NoNewPrivileges=yes", "CapabilityBoundingSet=", "AmbientCapabilities=", "SystemCallFilter=@system-service", "SystemCallErrorNumber=EPERM", "SystemCallArchitectures=native", "ProtectProc=invisible", "ProcSubset=pid", "PrivateIPC=yes", "PrivateUsers=yes", "ProtectKernelTunables=yes", "ProtectKernelModules=yes", "ProtectKernelLogs=yes", "ProtectControlGroups=yes", "ProtectClock=yes", "ProtectHostname=yes", "RestrictNamespaces=yes", "RestrictRealtime=yes", "RestrictSUIDSGID=yes", "LockPersonality=yes", "UMask=0077"];
  const RES = ["MemoryMax=256M", "MemorySwapMax=0", "TasksMax=64", "RuntimeMaxSec=30"];
  let seq = 0;
  const sdRun = (props, { asRoot = true, asUser = true, unitPrefix = "wo3002-probe", extra = [] } = {}) => [...(asRoot ? ["/usr/bin/sudo", "-n"] : []), "/usr/bin/systemd-run", "--system", "--no-ask-password", "--collect", "--wait", "--pipe", `--unit=${unitPrefix}-${process.pid}-${seq++}`, ...(asRoot && asUser ? [`--uid=${uid}`, `--gid=${gid}`] : []), ...extra, "-p", "RuntimeMaxSec=120", ...props.flatMap((p) => ["-p", p]), "--"];
  const sets = { none: [], net_private: ["PrivateNetwork=yes"], net_ipdeny: ["IPAddressDeny=any"], net_families: ["RestrictAddressFamilies=AF_UNIX"], net: NET, fs: FS, fs_tight: FS_TIGHT, priv: PRIV, res: RES, full: [...NET, ...FS_TIGHT, ...PRIV, ...RES] };

  out.reach = {};
  await cell("reach_uncaged", async () => { out.reach.uncaged = await reach("uncaged", []); return "see reach.uncaged"; });
  for (const [k, props] of Object.entries(sets)) await cell(`reach_a_${k}`, async () => { out.reach[`a_system_${k}`] = await reach(`a_${k}`, sdRun(props)); return `see reach.a_system_${k}`; });
  // Run 3: other processes of the node's own user are still signalled under "full"; a pid namespace, or another user.
  await cell("reach_a_full_pidns", async () => { out.reach.a_system_full_pidns = await reach("a_full_pidns", sdRun([...sets.full, "PrivatePIDs=yes"])); return "see reach.a_system_full_pidns"; });
  await cell("reach_a_full_dynamic", async () => { out.reach.a_system_full_dynamic = await reach("a_full_dynamic", sdRun([...sets.full, "DynamicUser=yes"], { asUser: false })); return "see reach.a_system_full_dynamic"; });

  // The node's grant: the system manager as the runner's own user, first with no grant, then with a polkit rule.
  await cell("grant_none", () => { const a = sdRun([], { asRoot: false }); const x = sh(a[0], [...a.slice(1), "/usr/bin/id", "-u"]); return { exit: x.status, said: x.stdout || x.stderr }; });
  const rule = ["polkit.addRule(function(action, subject) {",
    `  if (action.id.indexOf("org.freedesktop.systemd1.") == 0 && subject.user == "${user}") { polkit.log("wo3002 action=" + action + " id=" + action.id + " unit=" + action.lookup("unit") + " verb=" + action.lookup("verb") + " subject=" + subject); }`,
    `  if (action.id == "org.freedesktop.systemd1.manage-units" && subject.user == "${user}" && /^wo3002-grant-[a-z0-9-]+\\.service$/.test(action.lookup("unit") || "")) { return polkit.Result.YES; }`,
    "});"].join("\n");
  const ruleFile = "/etc/polkit-1/rules.d/49-wo3002-probe.rules";
  out.polkitd = ["/usr/lib/polkit-1/polkitd", "/usr/libexec/polkitd"].find((f) => existsSync(f)) ?? "absent";
  sudo(["/usr/bin/mkdir", "-p", "/etc/polkit-1/rules.d"]);
  const tee = spawnSync("/usr/bin/sudo", ["-n", "/usr/bin/tee", ruleFile], { input: rule, encoding: "utf8" });
  await new Promise((r) => setTimeout(r, 4000));
  out.grantRule = tee.status === 0 ? "the narrowest rule the test job uses: manage-units, this user, unit name wo3002-grant-*.service" : `rule not installed: ${tee.stderr}`;
  const g = (extra, cmd) => { const a = sdRun([], { asRoot: false, unitPrefix: "wo3002-grant", extra }); const x = sh(a[0], [...a.slice(1), ...cmd]); return { exit: x.status, said: (x.stdout || x.stderr).slice(0, 200) }; };
  await cell("grant_default_user", () => g([], ["/usr/bin/id", "-u"]));
  await cell("grant_as_root_explicit", () => g(["--uid=0"], ["/usr/bin/id", "-u"]));
  await cell("grant_any_program", () => g([], ["/usr/bin/sh", "-c", "head -c 0 /etc/shadow && echo read-shadow"]));
  await cell("grant_other_unit_name", () => { const a = ["/usr/bin/systemd-run", "--system", "--no-ask-password", "--quiet", "--collect", "--wait", "--pipe", `--unit=wo3002-notgranted-${process.pid}`, "--", "/usr/bin/id", "-u"]; const x = sh(a[0], a.slice(1)); return { exit: x.status, said: (x.stdout || x.stderr).slice(0, 200) }; });
  await cell("grant_restart_real_unit", () => { const x = sh("/usr/bin/systemctl", ["--no-ask-password", "restart", "--", "wo3002-grant-x.service"]); return { exit: x.status, said: (x.stdout || x.stderr).slice(0, 200), note: "a name that matches the rule but no unit: shows whether the rule is the only gate" }; });
  await cell("grant_polkit_sees", () => { const x = sudo(["/usr/bin/journalctl", "--no-pager", "-o", "cat", "-u", "polkit.service", "--since", "-10min"]); return x.stdout.split("\n").filter((l) => l.includes("wo3002")).slice(-12).map((l) => l.replace(/pid=\d+/g, "pid=N").slice(0, 400)); });
  sudo(["/usr/bin/rm", "-f", ruleFile]);

  // The user manager (no grant needed), with the directives it accepts.
  sudo(["/usr/bin/loginctl", "enable-linger", user]);
  for (let i = 0; i < 60 && !existsSync(`/run/user/${uid}/bus`); i++) await new Promise((r) => setTimeout(r, 500));
  out.userManager = { bus: existsSync(`/run/user/${uid}/bus`) ? "present" : "absent after 30 s", unit: sh("/usr/bin/systemctl", ["is-active", `user@${uid}.service`]).stdout };
  const userEnv = { ...process.env, XDG_RUNTIME_DIR: `/run/user/${uid}`, DBUS_SESSION_BUS_ADDRESS: `unix:path=/run/user/${uid}/bus` };
  const sdUser = (props) => ["/usr/bin/systemd-run", "--user", "--quiet", "--collect", "--wait", "--pipe", `--unit=wo3002-user-${process.pid}-${seq++}`, ...props.flatMap((p) => ["-p", p]), "--"];
  const USER_FULL = ["PrivateNetwork=yes", "RestrictAddressFamilies=AF_UNIX", "IPAddressDeny=any", "ProtectSystem=strict", `ReadWritePaths=${base}/root`, "ProtectHome=read-only", "PrivateTmp=yes", "NoNewPrivileges=yes", "SystemCallFilter=@system-service", "SystemCallErrorNumber=EPERM", "PrivateUsers=yes", "ProtectProc=invisible", "MemoryMax=256M", "TasksMax=64", "RuntimeMaxSec=30"];
  const reachUser = async (v, props) => { const x = await run([...sdUser(props), ...childArgs(v)], { env: userEnv }); return { exit: x.status, stderr: x.stderr || undefined, child: parseChild(x), hostWrites: hostWrites(v) }; };
  await cell("reach_a_user_none", async () => { out.reach.a_user_none = await reachUser("a_user_none", []); return "see reach.a_user_none"; });
  await cell("reach_a_user_net", async () => { out.reach.a_user_net = await reachUser("a_user_net", ["PrivateUsers=yes", "PrivateNetwork=yes"]); return "see reach.a_user_net"; });
  await cell("reach_a_user_full", async () => { out.reach.a_user_full = await reachUser("a_user_full", USER_FULL); return "see reach.a_user_full"; });

  // A scope: does it take sandboxing at all?
  await cell("scope_sandbox", () => { const x = sudo(["/usr/bin/systemd-run", "--scope", "--quiet", "--collect", "-p", "PrivateNetwork=yes", "--", "/usr/bin/true"]); return { exit: x.status, said: (x.stdout || x.stderr).slice(0, 200) }; });
  await cell("scope_resources", () => { const x = sudo(["/usr/bin/systemd-run", "--scope", "--quiet", "--collect", "-p", "MemoryMax=64M", "-p", "TasksMax=16", "--", "/usr/bin/true"]); return { exit: x.status, said: (x.stdout || x.stderr).slice(0, 200) }; });

  // ---- a namespace tool, run by the node's own user
  const usrLinks = ["bin", "lib", "lib64", "sbin"].filter((d) => { try { return readlinkSync(`/${d}`).startsWith("usr/"); } catch { return false; } }).flatMap((d) => ["--symlink", `usr/${d}`, `/${d}`]);
  const BWRAP = ["/usr/bin/bwrap", "--unshare-all", "--die-with-parent", "--new-session", "--clearenv", "--setenv", "PATH", "/usr/bin", "--cap-drop", "ALL",
    "--ro-bind", "/usr", "/usr", ...usrLinks, "--ro-bind", "/etc", "/etc", "--ro-bind", nodeRoot, nodeRoot, "--ro-bind", `${base}/child.mjs`, `${base}/child.mjs`, "--bind", `${base}/root`, `${base}/root`,
    "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--"];
  const UNSHARE = ["/usr/bin/unshare", "--user", "--map-root-user", "--net", "--mount", "--pid", "--fork", "--ipc", "--uts", "--mount-proc", "--"];
  // A seccomp filter for bwrap: socket() for any family but AF_UNIX fails, and the namespace and mount calls fail.
  const bpf = join(work, "filter.bpf");
  const gen = sh("/usr/bin/python3", ["-I", "-c", [
    "import sys, errno, seccomp",
    "f = seccomp.SyscallFilter(defaction=seccomp.ALLOW)",
    "f.add_rule(seccomp.ERRNO(errno.EAFNOSUPPORT), 'socket', seccomp.Arg(0, seccomp.NE, 1))",
    "[f.add_rule(seccomp.ERRNO(errno.EPERM), s) for s in ('unshare', 'setns', 'mount', 'umount2', 'pivot_root', 'ptrace', 'bpf', 'keyctl', 'add_key', 'request_key', 'perf_event_open', 'userfaultfd', 'open_by_handle_at')]",
    "f.export_bpf(open(sys.argv[1], 'wb'))"].join("\n"), bpf]);
  out.seccompFilter = gen.status === 0 ? `built (${statSync(bpf).size} bytes)` : `not built: ${gen.stderr}`;
  const bwrapSeccomp = async (v) => { const fd = openSync(bpf, "r"); const a = [...BWRAP.slice(0, 1), "--seccomp", "3", ...BWRAP.slice(1), ...childArgs(v)]; const x = await run(a, { stdio: ["ignore", "pipe", "pipe", fd] }); return { exit: x.status, stderr: x.stderr || undefined, child: parseChild(x), hostWrites: hostWrites(v) }; };
  const nsRound = async (tag) => {
    await cell(`reach_b_bwrap_${tag}`, async () => { out.reach[`b_bwrap_${tag}`] = await reach(`b_bwrap_${tag}`, BWRAP); return `see reach.b_bwrap_${tag}`; });
    if (gen.status === 0) await cell(`reach_b_bwrap_seccomp_${tag}`, async () => { out.reach[`b_bwrap_seccomp_${tag}`] = await bwrapSeccomp(`b_bwrap_seccomp_${tag}`); return `see reach.b_bwrap_seccomp_${tag}`; });
    await cell(`reach_b_unshare_${tag}`, async () => { out.reach[`b_unshare_${tag}`] = await reach(`b_unshare_${tag}`, UNSHARE); return `see reach.b_unshare_${tag}`; });
    // Run 3: the user manager ran PrivateNetwork and ProtectSystem as no-ops in run 2; is AppArmor's restriction why?
    await cell(`reach_a_user_net_${tag}`, async () => { out.reach[`a_user_net_${tag}`] = await reachUser(`a_user_net_${tag}`, ["PrivateUsers=yes", "PrivateNetwork=yes"]); return "see reach"; });
    await cell(`reach_a_user_full_${tag}`, async () => { out.reach[`a_user_full_${tag}`] = await reachUser(`a_user_full_${tag}`, USER_FULL); return "see reach"; });
  };
  const restrict = out.machine.apparmor_restrict_unprivileged_userns;
  await nsRound(`restrict${restrict}`);
  if (restrict === "0" || restrict === "1") {
    const flip = restrict === "1" ? "0" : "1";
    sudo(["/usr/sbin/sysctl", "-q", "-w", `kernel.apparmor_restrict_unprivileged_userns=${flip}`]);
    await nsRound(`restrict${flip}`);
    sudo(["/usr/sbin/sysctl", "-q", "-w", `kernel.apparmor_restrict_unprivileged_userns=${restrict}`]);
  }
  // User namespaces off altogether: how each tool fails.
  const maxUserNs = out.machine.max_user_namespaces;
  if (/^\d+$/.test(maxUserNs)) {
    sudo(["/usr/sbin/sysctl", "-q", "-w", "user.max_user_namespaces=0"]);
    await cell("userns_off_bwrap", async () => { const x = await run([...BWRAP, "/usr/bin/true"]); return { exit: x.status, said: x.stderr }; });
    await cell("userns_off_unshare", async () => { const x = await run([...UNSHARE, "/usr/bin/true"]); return { exit: x.status, said: x.stderr }; });
    await cell("userns_off_a_user_full", async () => { const x = await run([...sdUser(USER_FULL), "/usr/bin/readlink", "/proc/self/ns/net"], { env: userEnv }); return { exit: x.status, ownNet: x.stdout && x.stdout !== hostNs.net, said: x.stderr || x.stdout }; });
    await cell("userns_off_a_system_full", async () => { const x = await run([...sdRun(sets.full), "/usr/bin/readlink", "/proc/self/ns/net"]); return { exit: x.status, ownNet: x.stdout && x.stdout !== hostNs.net, said: x.stderr || x.stdout }; });
    sudo(["/usr/sbin/sysctl", "-q", "-w", `user.max_user_namespaces=${maxUserNs}`]);
  }

  // ---- both: bwrap inside a transient service (the namespace calls bwrap needs stay allowed)
  // Run 2: bwrap needs a netlink socket to bring its loopback up, which RestrictAddressFamilies=AF_UNIX refuses.
  const NET_C = ["PrivateNetwork=yes", "IPAddressDeny=any", "RestrictAddressFamilies=AF_UNIX AF_NETLINK"];
  const C_PROPS = [...NET_C, ...FS, ...RES, "NoNewPrivileges=yes", "ProtectKernelTunables=yes", "ProtectKernelModules=yes", "ProtectControlGroups=yes"];
  const C_MIN = [...NET_C, ...FS, ...RES];
  await cell("reach_c_both", async () => { out.reach.c_both = await reach("c_both", [...sdRun(C_PROPS), ...BWRAP]); return "see reach.c_both"; });
  await cell("reach_c_both_min", async () => { out.reach.c_both_min = await reach("c_both_min", [...sdRun(C_MIN), ...BWRAP]); return "see reach.c_both_min"; });

  // ---- cost per invocation, of /usr/bin/true under each
  out.cost = {};
  await cell("cost_cell", () => {
    out.cost.uncaged = cost(["/usr/bin/env"]);
    out.cost.a_system_full = cost(() => sdRun(sets.full));
    out.cost.a_system_none = cost(() => sdRun([]));
    const ux = []; for (let i = 0; i < 10; i++) { const a = sdUser(USER_FULL); ux.push(sh(a[0], [...a.slice(1), "/usr/bin/true"], { env: userEnv }).ms); } ux.sort((a, b) => a - b);
    out.cost.a_user_full = { n: 10, median_ms: ux[5], p90_ms: ux[9] };
    out.cost.b_bwrap = cost(BWRAP);
    out.cost.b_unshare = cost(UNSHARE);
    out.cost.c_both_min = cost(() => [...sdRun(C_MIN), ...BWRAP]);
    return "see cost";
  });

  // ---- a long-lived child (-3005): serialized lines over pipes, lifetime, timeout, restart, limits
  out.longLived = {};
  const echoRound = (prefix, opts = {}) => new Promise((res) => {
    const t0 = performance.now();
    const c = spawn(prefix[0], [...prefix.slice(1), node, `${base}/child.mjs`, "echo"], { stdio: ["pipe", "pipe", "pipe"], ...opts });
    let so = "", se = "";
    c.stdout.on("data", (d) => { so += d; }); c.stderr.on("data", (d) => { se += d; });
    for (let i = 0; i < 3; i++) c.stdin.write(`${JSON.stringify({ n: i })}\n`);
    c.stdin.end();
    const timer = setTimeout(() => c.kill("SIGKILL"), 30_000);
    c.on("close", (status) => { clearTimeout(timer); res({ exit: status, lines: so.trim().split("\n").filter(Boolean).length, ms: Math.round(performance.now() - t0), stderr: se.trim().slice(0, 200) || undefined }); });
  });
  await cell("ll_echo_a_system", async () => { out.longLived.echo_a_system_full = await echoRound(sdRun(sets.full)); return "see longLived"; });
  await cell("ll_echo_b_bwrap", async () => { out.longLived.echo_b_bwrap = await echoRound(BWRAP); return "see longLived"; });
  const alive = (tag) => readdirSync("/proc").filter((n) => /^\d+$/.test(n)).some((p) => { try { return readFileSync(`/proc/${p}/cmdline`, "latin1").startsWith(`/usr/bin/sleep\0${tag}`); } catch { return false; } });
  const pidsWith = (needle) => readdirSync("/proc").filter((n) => /^\d+$/.test(n)).filter((p) => { try { return readFileSync(`/proc/${p}/cmdline`, "latin1").includes(needle); } catch { return false; } });
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  // The service manager: the launcher (systemd-run --wait) is killed; is the caged child still running?
  await cell("ll_launcher_death_a_system", async () => {
    const unit = `wo3002-ll-${process.pid}`;
    const c = spawn("/usr/bin/sudo", ["-n", ...sdRun(sets.full).slice(2).map((a) => (a.startsWith("--unit=") ? `--unit=${unit}` : a)), "/usr/bin/sleep", "601.3002"], { stdio: "ignore" });
    await pause(3000);
    const before = alive("601.3002");
    const launcher = pidsWith(`--unit=${unit}`).filter((p) => { try { return readFileSync(`/proc/${p}/cmdline`, "latin1").startsWith("/usr/bin/systemd-run"); } catch { return false; } });
    for (const p of launcher) sudo(["/usr/bin/kill", "-9", p]);
    await pause(1500);
    out.longLived.launcher_death_a_system = { childAliveBefore: before, launcherKilled: launcher.length, childAliveAfter: alive("601.3002") };
    sudo(["/usr/bin/systemctl", "stop", "--", `${unit}.service`]);
    c.kill("SIGKILL");
    return "see longLived";
  });
  // bwrap --die-with-parent: bwrap's own parent (a shell standing in for the node) is killed.
  await cell("ll_launcher_death_b_bwrap", async () => {
    const c = spawn("/usr/bin/sh", ["-c", '"$@" & wait', "sh", ...BWRAP, "/usr/bin/sleep", "602.3002"], { stdio: "ignore", detached: true });
    await pause(2500);
    const before = alive("602.3002");
    process.kill(c.pid, "SIGKILL");
    await pause(1500);
    out.longLived.launcher_death_b_bwrap = { childAliveBefore: before, childAliveAfter: alive("602.3002") };
    for (const p of pidsWith("602.3002").filter((q) => { try { return readFileSync(`/proc/${q}/cmdline`, "latin1").startsWith("/usr/bin/sleep"); } catch { return false; } })) { try { process.kill(Number(p), "SIGKILL"); } catch { /* gone */ } }
    return "see longLived";
  });
  await cell("ll_timeout_a_system", () => { const a = sdRun(["RuntimeMaxSec=2"]); const x = sh(a[0], [...a.slice(1), "/usr/bin/sleep", "30"]); out.longLived.timeout_a_system = { exit: x.status, ms: x.ms }; return "see longLived"; });
  await cell("ll_restart_a_system", async () => {
    const unit = `wo3002-rs-${process.pid}`;
    sudo(["/usr/bin/systemd-run", "--system", "--quiet", `--unit=${unit}`, `--uid=${uid}`, "-p", "Restart=on-failure", "-p", "RestartSec=500ms", "--", "/usr/bin/sh", "-c", "sleep 0.3; exit 1"]);
    await new Promise((r) => setTimeout(r, 3500));
    const n = sh("/usr/bin/systemctl", ["show", "--property=NRestarts", "--value", "--", `${unit}.service`]).stdout;
    sudo(["/usr/bin/systemctl", "stop", "--", `${unit}.service`]); sudo(["/usr/bin/systemctl", "reset-failed", "--", `${unit}.service`]);
    out.longLived.restart_a_system = { NRestarts_after_3_5s_restart_every_0_8s: n };
    return "see longLived";
  });
  await cell("ll_limits_a_system", async () => { const m = await run([...sdRun(["MemoryMax=160M", "MemorySwapMax=0"]), node, `${base}/child.mjs`, "alloc"]); const t = await run([...sdRun(["TasksMax=16"]), node, `${base}/child.mjs`, "tasks"]); out.longLived.limits_a_system = { memory: { exit: m.status, said: m.stdout || m.stderr }, tasks: { exit: t.status, said: t.stdout || t.stderr } }; return "see longLived"; });
  await cell("ll_limits_b_bwrap", async () => { const m = await run([...BWRAP, node, `${base}/child.mjs`, "alloc"]); const t = await run([...BWRAP, node, `${base}/child.mjs`, "tasks"]); out.longLived.limits_b_bwrap = { memory: { exit: m.status, said: m.stdout || m.stderr }, tasks: { exit: t.status, said: t.stdout || t.stderr } }; return "see longLived"; });

  // ---- run 4: bwrap for isolation inside a scope of the user manager for bounds (no grant): the recommendation, measured
  const sdUserScope = (props) => ["/usr/bin/systemd-run", "--user", "--scope", "--quiet", "--collect", `--unit=wo3002-us-${process.pid}-${seq++}`, ...props.flatMap((p) => ["-p", p]), "--"];
  const USCOPE = ["MemoryMax=256M", "MemorySwapMax=0", "TasksMax=64"];
  await cell("reach_d_userscope_bwrap", async () => { out.reach.d_userscope_bwrap = await reach("d_userscope_bwrap", [...sdUserScope(USCOPE), ...BWRAP], { env: userEnv }); return "see reach.d_userscope_bwrap"; });
  await cell("reach_d_userscope_bwrap_seccomp", async () => { const fd = openSync(bpf, "r"); const x = await run([...sdUserScope(USCOPE), BWRAP[0], "--seccomp", "3", ...BWRAP.slice(1), ...childArgs("d_userscope_bwrap_seccomp")], { env: userEnv, stdio: ["ignore", "pipe", "pipe", fd] }); out.reach.d_userscope_bwrap_seccomp = { exit: x.status, stderr: x.stderr || undefined, child: parseChild(x), hostWrites: hostWrites("d_userscope_bwrap_seccomp") }; return "see reach"; });
  await cell("d_userscope_sandbox_refused", async () => { const x = await run([...sdUserScope(["PrivateNetwork=yes"]), "/usr/bin/true"], { env: userEnv }); return { exit: x.status, said: x.stderr }; });
  await cell("d_userscope_limits", async () => {
    const m = await run([...sdUserScope(["MemoryMax=160M", "MemorySwapMax=0"]), ...BWRAP, node, `${base}/child.mjs`, "alloc"], { env: userEnv });
    const t = await run([...sdUserScope(["TasksMax=16"]), ...BWRAP, node, `${base}/child.mjs`, "tasks"], { env: userEnv });
    return { memory: { exit: m.status, signal: m.signal, said: m.stdout || m.stderr }, tasks: { exit: t.status, said: t.stdout || t.stderr } };
  });
  await cell("d_userscope_timeout", async () => { const x = await run([...sdUserScope(["RuntimeMaxSec=2"]), ...BWRAP, "/usr/bin/sleep", "30"], { env: userEnv }); return { exit: x.status, signal: x.signal, ms: x.ms, said: x.stderr }; });
  await cell("d_userscope_launcher_death", async () => {
    const c = spawn("/usr/bin/sh", ["-c", '"$@" & wait', "sh", ...sdUserScope(USCOPE), ...BWRAP, "/usr/bin/sleep", "604.3002"], { stdio: "ignore", detached: true, env: userEnv });
    await new Promise((r) => setTimeout(r, 3000));
    const before = alive("604.3002");
    process.kill(c.pid, "SIGKILL");
    await new Promise((r) => setTimeout(r, 1500));
    const after = alive("604.3002");
    for (const p of readdirSync("/proc").filter((n) => /^\d+$/.test(n))) { try { if (readFileSync(`/proc/${p}/cmdline`, "latin1").startsWith("/usr/bin/sleep\x00604.3002")) process.kill(Number(p), "SIGKILL"); } catch { /* gone */ } }
    return { childAliveBefore: before, childAliveAfter: after };
  });
  await cell("d_userscope_echo", async () => {
    const c = spawn(sdUserScope(USCOPE)[0], [...sdUserScope(USCOPE).slice(1), ...BWRAP, node, `${base}/child.mjs`, "echo"], { stdio: ["pipe", "pipe", "pipe"], env: userEnv });
    let so = "";
    c.stdout.on("data", (d) => { so += d; });
    for (let i = 0; i < 3; i++) c.stdin.write(`${JSON.stringify({ n: i })}\n`);
    c.stdin.end();
    const status = await new Promise((r) => c.on("close", r));
    return { exit: status, lines: so.trim().split("\n").filter(Boolean).length };
  });
  await cell("d_userscope_cost", () => { const ms = []; for (let i = 0; i < 10; i++) { const a = [...sdUserScope(USCOPE), ...BWRAP]; ms.push(sh(a[0], [...a.slice(1), "/usr/bin/true"], { env: userEnv }).ms); } ms.sort((a, b) => a - b); return { n: 10, median_ms: ms[5], p90_ms: ms[9] }; });

  // ---- run 4: which details a polkit rule can see for a transient unit, by behaviour (its log never reached the
  // journal in runs 2 and 3): unit wo3002-key-<i>-<n> is granted only if action.lookup(KEYS[i]) has a value.
  const KEYS = ["unit", "verb", "polkit.message", "command_line", "program", "exec_start", "user", "properties", "wo3002_none"];
  await cell("grant_detail_keys", async () => {
    const rule = ["polkit.addRule(function(action, subject) {",
      `  var K = ${JSON.stringify(KEYS)};`,
      `  if (action.id == "org.freedesktop.systemd1.manage-units" && subject.user == "${user}") {`,
      "    var m = /^wo3002-key-([0-9]+)-[0-9]+\\.service$/.exec(action.lookup(\"unit\") || \"\");",
      "    if (m) { var v = action.lookup(K[Number(m[1])]); if (v !== undefined && v !== null && v !== \"\") { return polkit.Result.YES; } }",
      "    if (/^wo3002-verbstart-[0-9]+\\.service$/.test(action.lookup(\"unit\") || \"\") && action.lookup(\"verb\") == \"start\") { return polkit.Result.YES; }",
      "  }",
      "});"].join("\n");
    const f = "/etc/polkit-1/rules.d/48-wo3002-keys.rules";
    const w = spawnSync("/usr/bin/sudo", ["-n", "/usr/bin/tee", f], { input: rule, encoding: "utf8" });
    await new Promise((r) => setTimeout(r, 4000));
    const res = { ruleInstalled: w.status === 0 };
    const tryUnit = (name) => { const x = sh("/usr/bin/systemd-run", ["--system", "--no-ask-password", "--quiet", "--collect", "--wait", "--pipe", `--unit=${name}`, "-p", "RuntimeMaxSec=20", "--", "/usr/bin/true"]); return x.status === 0 ? "granted" : `refused (${x.stderr.slice(0, 60)})`; };
    KEYS.forEach((k, i) => { res[k] = tryUnit(`wo3002-key-${i}-${process.pid}`); });
    res.verb_equals_start = tryUnit(`wo3002-verbstart-${process.pid}`);
    sudo(["/usr/bin/rm", "-f", f]);
    return res;
  });

  // ---- run 5: units the operator installs at deploy, so the node needs no grant to start a transient one
  // (1) A socket-activated template: the node connects to a socket it owns; each connection is one instance, in the full
  // sandbox, running one fixed program. (2) A fixed template started by a grant that admits verb "start" only.
  const unitDir = "/etc/systemd/system";
  const AT = String.fromCharCode(64); // a template's separator, built so no line reads as an address
  const svcLines = (exec, extra) => ["[Service]", `ExecStart=${exec}`, ...extra, ...sets.full.filter((x) => !x.startsWith("RuntimeMaxSec")), "RuntimeMaxSec=60"].join("\n");
  const install = (name, text) => spawnSync("/usr/bin/sudo", ["-n", "/usr/bin/tee", `${unitDir}/${name}`], { input: `${text}\n`, encoding: "utf8" }).status;
  const sockPath = "/run/wo3002-cage.sock";
  out.deployUnits = {
    socket: install("wo3002-cage.socket", ["[Socket]", `ListenStream=${sockPath}`, "Accept=yes", `SocketUser=${user}`, "SocketMode=0600", "MaxConnections=8"].join("\n")),
    service: install(`wo3002-cage${AT}.service`, svcLines(`${node} ${base}/child.mjs child-stdin`, ["StandardInput=socket", "StandardOutput=socket", "StandardError=journal", `User=${user}`])),
    dynamic: install(`wo3002-cagedyn${AT}.service`, svcLines(`${node} ${base}/child.mjs child-stdin`, ["StandardInput=socket", "StandardOutput=socket", "StandardError=journal", "DynamicUser=yes"])),
    dynsocket: install("wo3002-cagedyn.socket", ["[Socket]", "ListenStream=/run/wo3002-cagedyn.sock", "Accept=yes", `SocketUser=${user}`, "SocketMode=0600", "MaxConnections=8"].join("\n")),
    fixed: install(`wo3002-fixed${AT}.service`, ["[Service]", "Type=oneshot", "ExecStart=/usr/bin/id -u", `User=${user}`, "NoNewPrivileges=yes", "PrivateNetwork=yes", "ProtectSystem=strict", "ProtectHome=yes", "RuntimeMaxSec=20"].join("\n")),
  };
  sudo(["/usr/bin/systemctl", "daemon-reload"]);
  out.deployUnits.started = sudo(["/usr/bin/systemctl", "start", "wo3002-cage.socket", "wo3002-cagedyn.socket"]).status;
  const viaSocket = (path, v) => new Promise((res) => {
    const t0 = performance.now();
    const c = connect(path);
    let so = "";
    const timer = setTimeout(() => { c.destroy(); res({ error: "timeout", stdout: so, ms: Math.round(performance.now() - t0) }); }, 90_000);
    c.on("data", (d) => { so += d; });
    c.on("error", (e) => { clearTimeout(timer); res({ error: errText(e), stdout: so, ms: Math.round(performance.now() - t0) }); });
    c.on("close", () => { clearTimeout(timer); res({ stdout: so.trim(), ms: Math.round(performance.now() - t0) }); });
    c.write(`${targets(v)}\n`);
  });
  const sockReach = async (path, v) => { const x = await viaSocket(path, v); return { error: x.error, ms: x.ms, child: parseChild({ stdout: x.stdout ?? "", status: null }), hostWrites: hostWrites(v) }; };
  await cell("reach_e_socket", async () => { out.reach.e_socket = await sockReach(sockPath, "e_socket"); return "see reach.e_socket"; });
  await cell("reach_e_socket_dynamic", async () => { out.reach.e_socket_dynamic = await sockReach("/run/wo3002-cagedyn.sock", "e_socket_dynamic"); return "see reach.e_socket_dynamic"; });
  await cell("e_socket_cost", async () => { const ms = []; for (let i = 0; i < 5; i++) ms.push((await viaSocket(sockPath, `e_cost_${i}`)).ms); ms.sort((a, b) => a - b); return { n: 5, median_ms: ms[2], max_ms: ms[4], note: "the whole child record, not /usr/bin/true" }; });
  await cell("e_socket_other_user", () => { const x = sudo(["-u", "nobody", node, "-e", `const c=require("node:net").connect(${JSON.stringify(sockPath)});c.on("connect",()=>{console.log("connected");c.destroy()});c.on("error",e=>console.log(e.code))`]); return x.stdout || x.stderr; });
  await cell("e_socket_node_hangs_up", async () => {
    const c = connect(sockPath);
    await new Promise((r) => c.once("connect", r));
    await pause(1500);
    const inst = sh("/usr/bin/systemctl", ["list-units", "--no-legend", "--plain", `wo3002-cage${AT}*`]).stdout.split("\n").filter(Boolean).length;
    c.destroy();
    await pause(2500);
    const after = sh("/usr/bin/systemctl", ["list-units", "--no-legend", "--plain", "--state=active", `wo3002-cage${AT}*`]).stdout.split("\n").filter(Boolean).length;
    return { activeInstancesWhileConnected: inst, activeInstancesAfterTheNodeClosed: after, note: "the instance waits on its first stdin line; RuntimeMaxSec bounds it otherwise" };
  });
  // The grant on a fixed template, verb "start" only.
  const vrule = ["polkit.addRule(function(action, subject) {",
    `  if (action.id == "org.freedesktop.systemd1.manage-units" && subject.user == "${user}" && /^wo3002-fixed${AT}[a-z0-9]+\\.service$/.test(action.lookup("unit") || "") && action.lookup("verb") == "start") { return polkit.Result.YES; }`,
    "});"].join("\n");
  const vf = "/etc/polkit-1/rules.d/47-wo3002-verb.rules";
  out.verbRule = spawnSync("/usr/bin/sudo", ["-n", "/usr/bin/tee", vf], { input: vrule, encoding: "utf8" }).status;
  await pause(4000);
  const asUser = (args) => { const x = sh(args[0], args.slice(1)); return { exit: x.status, said: (x.stdout || x.stderr).slice(0, 160) }; };
  await cell("v_start_template", () => asUser(["/usr/bin/systemctl", "--no-ask-password", "start", "--", `wo3002-fixed${AT}a.service`]));
  await cell("v_transient_same_name_as_root", () => asUser(["/usr/bin/systemd-run", "--system", "--no-ask-password", "--quiet", "--collect", "--wait", "--pipe", `--unit=wo3002-fixed${AT}b.service`, "--", "/usr/bin/id", "-u"]));
  await cell("v_transient_unused_instance", () => asUser(["/usr/bin/systemd-run", "--system", "--no-ask-password", "--quiet", "--collect", "--wait", "--pipe", `--unit=wo3002-fixed${AT}zz9.service`, "-p", "User=root", "--", "/usr/bin/id", "-u"]));
  await cell("v_set_property", () => asUser(["/usr/bin/systemctl", "--no-ask-password", "set-property", "--runtime", "--", `wo3002-fixed${AT}a.service`, "NoNewPrivileges=no"]));
  await cell("v_stop", () => asUser(["/usr/bin/systemctl", "--no-ask-password", "stop", "--", `wo3002-fixed${AT}a.service`]));
  await cell("v_set_environment", () => asUser(["/usr/bin/systemctl", "--no-ask-password", "set-environment", "WO3002=1"]));
  await cell("v_journal_of_start", () => sudo(["/usr/bin/journalctl", "--no-pager", "-o", "cat", "-u", `wo3002-fixed${AT}a.service`, "-n", "3"]).stdout.slice(0, 200));
  sudo(["/usr/bin/rm", "-f", vf]);
  sudo(["/usr/bin/systemctl", "stop", "wo3002-cage.socket", "wo3002-cagedyn.socket"]);

  // ---- run 6: the gaps run 5 left, and unprivileged user namespaces off (kernel.unprivileged_userns_clone=0)
  out.deployUnits.run6 = {
    dpsocket: install("wo3002-cagedp.socket", ["[Socket]", "ListenStream=/run/wo3002-cagedp.sock", "Accept=yes", `SocketUser=${user}`, "SocketMode=0600"].join("\n")),
    dpservice: install(`wo3002-cagedp${AT}.service`, svcLines(`${node} ${base}/child.mjs child-stdin`, ["StandardInput=socket", "StandardOutput=socket", "StandardError=journal", "DynamicUser=yes", "PrivatePIDs=yes"])),
    truesocket: install("wo3002-true.socket", ["[Socket]", "ListenStream=/run/wo3002-true.sock", "Accept=yes", `SocketUser=${user}`, "SocketMode=0600"].join("\n")),
    trueservice: install(`wo3002-true${AT}.service`, svcLines("/usr/bin/true", ["StandardInput=socket", "StandardOutput=socket", "StandardError=journal", "DynamicUser=yes"])),
    hupsocket: install("wo3002-hup.socket", ["[Socket]", "ListenStream=/run/wo3002-hup.sock", "Accept=yes", `SocketUser=${user}`, "SocketMode=0600"].join("\n")),
    hupservice: install(`wo3002-hup${AT}.service`, svcLines("/usr/bin/sh -c 'trap \"\" HUP PIPE; exec /usr/bin/sleep 605.3002'", ["StandardInput=socket", "StandardOutput=socket", "StandardError=journal", "DynamicUser=yes"])),
  };
  sudo(["/usr/bin/systemctl", "daemon-reload"]);
  out.deployUnits.run6.started = sudo(["/usr/bin/systemctl", "start", "wo3002-cage.socket", "wo3002-cagedp.socket", "wo3002-true.socket", "wo3002-hup.socket"]).status;
  await cell("reach_e_socket_dynamic_pidns", async () => { out.reach.e_socket_dynamic_pidns = await sockReach("/run/wo3002-cagedp.sock", "e_socket_dynamic_pidns"); return "see reach"; });
  await cell("e_socket_true_cost", async () => { const ms = []; for (let i = 0; i < 10; i++) ms.push((await viaSocket("/run/wo3002-true.sock", `t${i}`)).ms); ms.sort((a, b) => a - b); return { n: 10, median_ms: ms[5], p90_ms: ms[9] }; });
  await cell("e_socket_hangup_ignored", async () => {
    const c = connect("/run/wo3002-hup.sock");
    await new Promise((r) => c.once("connect", r));
    await pause(2000);
    const before = alive("605.3002");
    c.destroy();
    await pause(3000);
    const after = alive("605.3002");
    const units = sh("/usr/bin/systemctl", ["list-units", "--no-legend", "--plain", "--state=active", `wo3002-hup${AT}*`]).stdout.split("\n").filter(Boolean).length;
    sudo(["/usr/bin/systemctl", "stop", `wo3002-hup${AT}*`]);
    return { childAliveBefore: before, childAliveAfterTheNodeClosed: after, activeInstancesAfter: units };
  });
  // (b+) with the seccomp filter: limits, timeout and cost (run 4 ran these without it).
  const BW_S = (fdIndex) => [BWRAP[0], "--seccomp", String(fdIndex), ...BWRAP.slice(1)];
  const runS = (argv, opts = {}) => { const fd = openSync(bpf, "r"); return run(argv, { ...opts, stdio: ["ignore", "pipe", "pipe", fd] }); };
  await cell("d_seccomp_limits", async () => {
    const m = await runS([...sdUserScope(["MemoryMax=160M", "MemorySwapMax=0"]), ...BW_S(3), node, `${base}/child.mjs`, "alloc"], { env: userEnv });
    const t = await runS([...sdUserScope(["TasksMax=16"]), ...BW_S(3), node, `${base}/child.mjs`, "tasks"], { env: userEnv });
    const o = await runS([...sdUserScope(["RuntimeMaxSec=2"]), ...BW_S(3), "/usr/bin/sleep", "30"], { env: userEnv });
    return { memory: { exit: m.status, signal: m.signal, said: m.stdout || m.stderr }, tasks: { exit: t.status, said: t.stdout || t.stderr }, timeout: { exit: o.status, signal: o.signal, ms: o.ms } };
  });
  await cell("d_seccomp_cost", async () => { const ms = []; for (let i = 0; i < 10; i++) ms.push((await runS([...sdUserScope(USCOPE), ...BW_S(3), "/usr/bin/true"], { env: userEnv })).ms); ms.sort((a, b) => a - b); return { n: 10, median_ms: ms[5], p90_ms: ms[9] }; });
  // Unprivileged user namespaces off: which candidate still cages, which refuses, which runs uncaged.
  const clone = out.machine.unprivileged_userns_clone;
  if (clone === "1") {
    sudo(["/usr/sbin/sysctl", "-q", "-w", "kernel.unprivileged_userns_clone=0"]);
    await cell("clone0_bwrap", async () => { const x = await run([...BWRAP, "/usr/bin/true"]); return { exit: x.status, said: x.stderr }; });
    await cell("clone0_userscope_bwrap_seccomp", async () => { const x = await runS([...sdUserScope(USCOPE), ...BW_S(3), "/usr/bin/true"], { env: userEnv }); return { exit: x.status, said: x.stderr }; });
    await cell("clone0_a_user_full", async () => { const x = await run([...sdUser(USER_FULL), "/usr/bin/readlink", "/proc/self/ns/net"], { env: userEnv }); return { exit: x.status, ownNet: x.stdout ? x.stdout !== hostNs.net : "no output", said: x.stderr || undefined }; });
    await cell("reach_clone0_a_system_full", async () => { out.reach.clone0_a_system_full = await reach("clone0_a_system_full", sdRun(sets.full)); return "see reach"; });
    await cell("reach_clone0_e_socket_dynamic_pidns", async () => { out.reach.clone0_e_socket_dynamic_pidns = await sockReach("/run/wo3002-cagedp.sock", "clone0_e_socket_dynamic_pidns"); return "see reach"; });
    sudo(["/usr/sbin/sysctl", "-q", "-w", "kernel.unprivileged_userns_clone=1"]);
    out.cloneRestored = sysctl("kernel.unprivileged_userns_clone");
  }
  sudo(["/usr/bin/systemctl", "stop", "wo3002-cage.socket", "wo3002-cagedp.socket", "wo3002-true.socket", "wo3002-hup.socket"]);

  victim.kill("SIGKILL");
  for (const s of servers) s.close();
  udp.close();
}
