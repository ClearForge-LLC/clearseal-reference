// CSR-WO-3002 part B: the cage fixture's client, without a service manager. Each control of test/cage/client.ts
// (CAGE-1 to CAGE-6) refuses here, by name, against facts or a local socket the test makes; each has a deletion row.
// The kernel's side, the cage itself, is cage-real.test.ts, which runs only where the CI job installed the units.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { after, describe, it } from "node:test";

import { ROWS, variant } from "./cage/variant.ts";
import { CageRefusal, exchange, judgeControllers, asRefusal, judgeArch, judgeCorePattern, judgeSystemd, judgeHugePages, judgeAccount, judgeCiOnly, judgeTipc, DYNAMIC_USER, skeleton, judgeInterpreter, judgeReadBack, judgeSkeleton, judgeSocket, judgeSocketUnit, judgeTrust, judgeUnits, judgeLauncher, judgeLauncherSource, judgeOvercommit, judgeSignalBudget, SIGNALS_PER_RUN, SIGNAL_MARGIN, judgeHostMemory, judgeInodePin, judgeSocketBuffers, judgeUsrLayout, FILL_FLOOR_PER_RUN, judgeFill, type FillKind, type FillMeasurement, specAt, whyNothing, UNCHARGED_PER_RUN, HOST_MARGIN, INODE_PIN, WMEM_MAX_MEASURED, LAUNCHER_SOURCE, LAUNCHER_SOURCE_DIGEST, judgeFilters, judgeLock, judgeRun, LAUNCHER, SECCOMP_FILTERS_SYSTEMD, preflight, readFrame, REFUSAL_MAX, UNITS, visited, type SocketFacts, type UnitFacts, DENTRY_PIN, dentryPage, devName, hostInodes, linkEnd, mountsOf, type Ext4Count, type UsrPath } from "./cage/client.ts";
import { NAMESPACES, SETUID, type ReadBack } from "./cage/program.ts";

const NODE_UID = 1001;
const ROOT_DIR = { isDirectory: true, uid: 0, mode: 0o40755 };
const OWN_SOCKET: SocketFacts = { socket: { isSocket: true, uid: NODE_UID, mode: 0o140600 }, dir: ROOT_DIR };
const CAGED: ReadBack = { namespaces: { net: "own", mnt: "own", pid: "own", user: "own", ipc: "own", uts: "own", cgroup: "own" }, noNewPrivs: "1", seccomp: "2", seccompFilters: String(SECCOMP_FILTERS_SYSTEMD + 1), capBnd: "0000000000000000", uid: 61234, lock: "EPERM" };
const SHIPPED = "[Service]\nExecStart=/fixed\n";
const unit = (over: Partial<UnitFacts> = {}): UnitFacts => ({ name: "clearseal-cage.service", installedText: SHIPPED, shippedText: SHIPPED, fragmentPath: "/etc/systemd/system/clearseal-cage.service", dropInPaths: "", loadState: "loaded", needDaemonReload: "no", ...over });
const DROP_IN = "[Socket]\nSocketUser=node\n";
const units = (u: UnitFacts[], dropIn: string = DROP_IN): string[] => judgeUnits(u, (n) => `/etc/systemd/system/${n}`, "node", dropIn);
const frame = (o: unknown): Buffer => Buffer.from(`${JSON.stringify(o)}\n`);
/** Every directive line of each shipped unit, by section, in file order: a line added, deleted, changed or moved is a
 *  change here too, so no directive can leave the cage with every test green (the CI job and the client both read the
 *  shipped files, so they change with them). Order matters: the two SystemCallFilter lines swapped deny nothing. */
const PINNED: Record<string, string[]> = {
  "clearseal-cage.socket": [
    "[Unit] Description=ClearSeal per-process cage fixture: one caged run per connection (CSR-WO-3002)",
    "[Socket] ListenStream=/run/clearseal-cage.sock",
    "[Socket] Accept=yes",
    "[Socket] SocketMode=0600",
    "[Socket] MaxConnections=4",
    "[Socket] RemoveOnStop=yes",
  ],
  "clearseal-cage@.service": [
    "[Unit] Description=ClearSeal per-process cage fixture: one caged run (CSR-WO-3002)",
    "[Unit] CollectMode=inactive-or-failed",
    "[Service] ExecStart=/usr/local/libexec/clearseal-cage/launcher /usr/local/libexec/clearseal-cage/node /usr/local/libexec/clearseal-cage/program.ts",
    "[Service] StandardInput=socket",
    "[Service] StandardOutput=socket",
    "[Service] StandardError=null",
    "[Service] UMask=0077",
    "[Service] LimitCORE=0",
    "[Service] DynamicUser=yes",
    "[Service] PrivatePIDs=yes",
    "[Service] PrivateNetwork=yes",
    "[Service] IPAddressDeny=any",
    "[Service] RestrictAddressFamilies=AF_UNIX",
    "[Service] RootDirectory=/usr/local/lib/clearseal-cage-root",
    "[Service] MountAPIVFS=yes",
    "[Service] BindLogSockets=no",
    "[Service] BindReadOnlyPaths=/usr -/bin -/sbin -/lib -/lib32 -/lib64",
    "[Service] TemporaryFileSystem=/usr/local:ro",
    "[Service] TemporaryFileSystem=/run",
    "[Service] TemporaryFileSystem=/var",
    "[Service] TemporaryFileSystem=/dev/shm",
    "[Service] TemporaryFileSystem=/dev/mqueue",
    "[Service] TemporaryFileSystem=/dev/hugepages",
    "[Service] TemporaryFileSystem=/dev/pts:ro",
    "[Service] BindReadOnlyPaths=/usr/local/libexec/clearseal-cage",
    "[Service] ProtectSystem=strict",
    "[Service] ProtectHome=tmpfs",
    "[Service] PrivateTmp=disconnected",
    "[Service] PrivateDevices=yes",
    "[Service] DevicePolicy=strict",
    "[Service] DeviceAllow=/dev/null rw",
    "[Service] DeviceAllow=/dev/zero rw",
    "[Service] DeviceAllow=/dev/full rw",
    "[Service] DeviceAllow=/dev/random r",
    "[Service] DeviceAllow=/dev/urandom r",
    "[Service] TemporaryFileSystem=/sys/firmware:ro /sys/kernel:ro /sys/devices:ro /sys/bus:ro /sys/class:ro /sys/block:ro /sys/module:ro /sys/power:ro /sys/dev:ro /sys/hypervisor:ro",
    "[Service] TemporaryFileSystem=/sys/fs:ro",
    "[Service] NoNewPrivileges=yes",
    "[Service] CapabilityBoundingSet=",
    "[Service] AmbientCapabilities=",
    "[Service] SystemCallFilter=@system-service",
    "[Service] SystemCallFilter=~io_uring_setup io_uring_enter io_uring_register @keyring userfaultfd",
    "[Service] SystemCallErrorNumber=EPERM",
    "[Service] SystemCallArchitectures=native",
    "[Service] ProtectProc=invisible",
    "[Service] ProcSubset=pid",
    "[Service] PrivateIPC=yes",
    "[Service] PrivateUsers=yes",
    "[Service] ProtectKernelTunables=yes",
    "[Service] ProtectKernelModules=yes",
    "[Service] ProtectKernelLogs=yes",
    "[Service] ProtectControlGroups=strict",
    "[Service] MemoryPressureWatch=no",
    "[Service] ProtectClock=yes",
    "[Service] ProtectHostname=yes",
    "[Service] RestrictNamespaces=yes",
    "[Service] RestrictRealtime=yes",
    "[Service] RestrictSUIDSGID=yes",
    "[Service] LockPersonality=yes",
    "[Service] CPUWeight=20",
    "[Service] CPUQuota=50%",
    "[Service] MemoryMax=256M",
    "[Service] MemorySwapMax=0",
    "[Service] TasksMax=64",
    "[Service] LimitNOFILE=64",
    "[Service] LimitSIGPENDING=64",
    "[Service] LimitMSGQUEUE=0",
    "[Service] LimitMEMLOCK=0",
    "[Service] RuntimeMaxSec=10",
    "[Service] KillSignal=SIGKILL",
  ],
};
/** A unit file's directive lines, each with its section, in file order. Comments and blank lines are not directives. */
const directives = (text: string): string[] => {
  let section = "";
  const out: string[] = [];
  for (const l of text.split(/\r?\n/)) {
    if (l === "" || l.startsWith("#")) continue;
    if (l.startsWith("[")) section = l;
    else out.push(`${section} ${l}`);
  }
  return out;
};

void describe("CSR-WO-3002 part B: the cage fixture's client fails closed", () => {
  void it("the shipped units hold exactly the pinned directives, each in its section, in order", () => {
    for (const u of UNITS) assert.deepEqual(directives(readFileSync(u.shipped, "utf8")), PINNED[u.name], `${u.name}'s directives`);
    // The two SystemCallFilter lines swapped: every line still there, and the pin still tells.
    // A checkout may give the file CRLF line ends (Windows): the swap works on LF.
    const service = readFileSync(UNITS[1]?.shipped ?? "", "utf8").replace(/\r\n/g, "\n");
    const allow = "SystemCallFilter=@system-service";
    const deny = service.split("\n").find((l) => l.startsWith("SystemCallFilter=~")) ?? "";
    const swapped = service.replace(`${allow}\n${deny}\n`, `${deny}\n${allow}\n`);
    assert.notEqual(swapped, service, "the two lines are adjacent in the shipped service");
    assert.notDeepEqual(directives(swapped), PINNED["clearseal-cage@.service"], "the pin fails with the two lines swapped");
  });

  void it("CAGE-1: a socket that is absent, not a socket, another user's, not mode 600, or in a directory others write is refused by name", () => {
    assert.deepEqual(judgeSocket(OWN_SOCKET, NODE_UID), []);
    assert.match(judgeSocket({ socket: "absent", dir: ROOT_DIR }, NODE_UID).join(), /is absent: clearseal-cage\.socket is not installed or not started/);
    assert.match(judgeSocket({ ...OWN_SOCKET, socket: { isSocket: false, uid: NODE_UID, mode: 0o100600 } }, NODE_UID).join(), /is not a socket/);
    assert.match(judgeSocket({ ...OWN_SOCKET, socket: { isSocket: true, uid: 0, mode: 0o140600 } }, NODE_UID).join(), /owned by uid 0, not the node's \(1001\)/);
    assert.match(judgeSocket({ ...OWN_SOCKET, socket: { isSocket: true, uid: NODE_UID, mode: 0o140666 } }, NODE_UID).join(), /has mode 666, not 600/);
    assert.match(judgeSocket({ ...OWN_SOCKET, dir: { isDirectory: true, uid: 0, mode: 0o41777 } }, NODE_UID).join(), /directory only root may write/);
    assert.match(judgeSocket({ ...OWN_SOCKET, dir: { isDirectory: true, uid: NODE_UID, mode: 0o40755 } }, NODE_UID).join(), /directory only root may write/);
  });

  void it("CAGE-1: on a host without the fixture the client refuses before it asks the service manager anything", () => {
    assert.throws(() => preflight(), (e: unknown) => e instanceof CageRefusal && /the cage is not available: the cage's socket \/run\/clearseal-cage\.sock is absent/.test(e.message));
  });

  void it("CAGE-2: units that are absent, differ from the shipped files, load from elsewhere or carry a drop-in are refused by name", () => {
    assert.deepEqual(units([unit()]), []);
    assert.match(units([unit({ installedText: "absent" })]).join(), /clearseal-cage\.service is not installed/);
    assert.match(units([unit({ installedText: `${SHIPPED}PrivateNetwork=no\n` })]).join(), /differs from the shipped file/);
    assert.match(units([unit({ loadState: "masked" })]).join(), /is not loaded \(LoadState="masked"\)/);
    assert.match(units([unit({ needDaemonReload: "yes" })]).join(), /changed on disk since the service manager loaded it/);
    const file = { path: "/usr/local/libexec/clearseal-cage/node", isLink: false, uid: 0, mode: 0o100755 };
    assert.deepEqual(judgeUnits([unit()], (n) => `/etc/systemd/system/${n}`, "node", DROP_IN, [file]), []);
    for (const bad of [{ ...file, isLink: true }, { ...file, uid: NODE_UID }, { ...file, mode: 0o100775 }, { ...file, mode: 0o100757 }]) assert.match(judgeUnits([unit()], (n) => `/etc/systemd/system/${n}`, "node", DROP_IN, [bad]).join(), /is not root's alone/);
    assert.match(units([unit({ fragmentPath: "/run/systemd/system/clearseal-cage.service" })]).join(), /is loaded from "\/run\/systemd\/system\/clearseal-cage\.service", not/);
    assert.match(units([unit({ dropInPaths: "/run/systemd/system/clearseal-cage.service.d/x.conf" })]).join(), /has a drop-in, "\/run\/systemd\/system\/clearseal-cage\.service\.d\/x\.conf"/);
    const socket = unit({ name: "clearseal-cage.socket", fragmentPath: "/etc/systemd/system/clearseal-cage.socket", dropInPaths: "/etc/systemd/system/clearseal-cage.socket.d/user.conf" });
    assert.deepEqual(units([socket]), [], "the socket's one drop-in, the install's SocketUser, is allowed");
    assert.match(units([{ ...socket, dropInPaths: `${socket.dropInPaths} /etc/systemd/system/clearseal-cage.socket.d/z.conf` }]).join(), /has a drop-in, .*z\.conf/);
    assert.match(units([socket], `${DROP_IN}SocketMode=0666\n`).join(), /is not exactly SocketUser=node/);
    assert.match(units([socket], "absent").join(), /is not exactly SocketUser=node/);
  });

  void it("CAGE-3: a close with no completion frame, a frame cut short, a line after it or a line that is not one is a refusal", () => {
    assert.deepEqual(readFrame(frame({ done: true, readBack: CAGED, report: { a: 1 } })), { readBack: CAGED, report: { a: 1 } });
    const refused = (b: Buffer, re: RegExp): void => assert.throws(() => readFrame(b), (e: unknown) => e instanceof CageRefusal && re.test(e.message));
    refused(Buffer.alloc(0), /closed without its completion frame/);
    refused(Buffer.from('{"done":true'), /cut short/);
    refused(Buffer.concat([frame({ done: true, readBack: CAGED, report: {} }), Buffer.from("x")]), /something after its completion frame/);
    refused(Buffer.from("not json\n"), /not JSON/);
    refused(frame({ held: true }), /not a completion frame/);
    refused(frame({ done: false, readBack: CAGED, report: {} }), /not a completion frame/);
    refused(frame({ done: true, report: {} }), /not a completion frame/);
  });

  void it("CAGE-6: a read-back with a host namespace, privileges left, no filter, a capability or the node's uid is refused by name", () => {
    assert.deepEqual(judgeReadBack(CAGED, NODE_UID), []);
    for (const k of NAMESPACES) assert.match(judgeReadBack({ ...CAGED, namespaces: { ...CAGED.namespaces, [k]: "host" } }, NODE_UID).join(), new RegExp(`the host's ${k} namespace`));
    assert.match(judgeReadBack({ ...CAGED, noNewPrivs: "0" }, NODE_UID).join(), /NoNewPrivs 0/);
    assert.match(judgeReadBack({ ...CAGED, seccomp: "0" }, NODE_UID).join(), /no seccomp filter/);
    assert.match(judgeReadBack({ ...CAGED, capBnd: "000001ffffffffff" }, NODE_UID).join(), /capability bounding set/);
    assert.match(judgeReadBack({ ...CAGED, uid: NODE_UID }, NODE_UID).join(), /uid was 1001, not one of its own/);
    assert.match(judgeReadBack({ ...CAGED, uid: 0 }, NODE_UID).join(), /uid was 0/);
    assert.match(judgeReadBack({ ...CAGED, uid: 998 }, NODE_UID).join(), /uid was 998, not one of its own \(a dynamic user's, 61184 to 65519\)/, "a static account's uid");
    assert.deepEqual(judgeReadBack({ ...CAGED, uid: 63107 }, NODE_UID), [], "a dynamic uid");
    for (const bad of [{ ...CAGED, capBnd: 0 }, { ...CAGED, uid: undefined }, { ...CAGED, uid: "61234" }, { ...CAGED, namespaces: undefined }, { ...CAGED, namespaces: { ...CAGED.namespaces, user: 1 } }, null]) assert.deepEqual(judgeReadBack(bad as unknown as ReadBack, NODE_UID), ["the run's read-back is not well formed"]);
  });

  void it("CAGE-6: a read-back field that does not match its strict pattern is refused without being echoed", () => {
    const hostile = "x".repeat(10_000);
    for (const bad of [{ ...CAGED, noNewPrivs: "2" }, { ...CAGED, noNewPrivs: hostile }, { ...CAGED, seccomp: "3" }, { ...CAGED, capBnd: "0".repeat(17) }, { ...CAGED, capBnd: "00000000000000G0" }, { ...CAGED, uid: 1.5 }, { ...CAGED, uid: 2 ** 60 }, { ...CAGED, namespaces: { ...CAGED.namespaces, uts: hostile } }, { ...CAGED, namespaces: { ...CAGED.namespaces, cgroup: "mine" } }]) {
      const wrong = judgeReadBack(bad as unknown as ReadBack, NODE_UID);
      assert.deepEqual(wrong, ["the run's read-back is not well formed"], JSON.stringify(bad).slice(0, 200));
    }
    assert.match(judgeReadBack({ ...CAGED, namespaces: { ...CAGED.namespaces, uts: "unreadable" } }, NODE_UID).join(), /the host's uts namespace \(unreadable\)/);
  });

  void it("every refusal is at most REFUSAL_MAX characters, and text from the host is quoted and cut short", () => {
    assert.equal(new CageRefusal("y".repeat(REFUSAL_MAX * 3)).message.length, REFUSAL_MAX);
    assert.equal(new CageRefusal("short").message, "short");
    const long = units([unit({ dropInPaths: `/etc/systemd/system/clearseal-cage.service.d/${"z".repeat(500)}.conf` })]).join();
    assert.ok(long.length < 250, long);
    assert.match(long, /has a drop-in, "\/etc\/systemd\/system\/clearseal-cage\.service\.d\/z+\.\.\."/);
    const escape = units([unit({ loadState: "x\u001b[2Jy" })]).join();
    assert.ok(!escape.includes("\u001b") && escape.includes('"x\\u001b[2Jy"'), escape);
  });

  void it("CAGE-7: a host without the memory, pids or cpu controller is refused by name", () => {
    assert.deepEqual(judgeControllers("cpuset cpu io memory hugetlb pids rdma misc\n", true), []);
    for (const c of ["memory", "pids", "cpu"]) assert.match(judgeControllers(`cpuset ${["cpu", "io", "memory", "pids"].filter((x) => x !== c).join(" ")}\n`, true).join(), new RegExp(`has no ${c} controller`));
    assert.match(judgeControllers("absent", true).join(), /has no memory, pids, cpu controller/);
    assert.match(judgeControllers("", true).join(), /has no memory, pids, cpu controller/);
    assert.match(judgeControllers("cpu memory pids", false).join(), /does not account swap/);
  });

  void it("CAGE-8: a socket unit that is not active and listening, listens elsewhere or does not accept each connection is refused", () => {
    const good = { activeState: "active", subState: "listening", listen: "/run/clearseal-cage.sock (Stream)", accept: "yes", listeners: 1 };
    assert.deepEqual(judgeSocketUnit(good), []);
    assert.match(judgeSocketUnit({ ...good, activeState: "inactive", subState: "dead" }).join(), /is not active and listening \("inactive", "dead"\)/);
    assert.match(judgeSocketUnit({ ...good, subState: "running" }).join(), /is not active and listening/);
    assert.match(judgeSocketUnit({ ...good, listen: "/run/clearseal-cage.sock (Stream) /run/other.sock (Stream)" }).join(), /does not listen on exactly \/run\/clearseal-cage\.sock/);
    assert.match(judgeSocketUnit({ ...good, listen: "" }).join(), /does not listen on exactly/);
    assert.match(judgeSocketUnit({ ...good, accept: "no" }).join(), /does not start one run a connection \(Accept="no"\)/);
    assert.match(judgeSocketUnit({ ...good, listeners: 2 }).join(), /2 sockets listen on \/run\/clearseal-cage\.sock, not one/);
    assert.match(judgeSocketUnit({ ...good, listeners: 0 }).join(), /0 sockets listen/);
  });

  void it("CAGE-9: a path the cage depends on that is absent, not root's, or under a directory others may write is refused", () => {
    const dir = (path: string, over: Partial<{ uid: number; mode: number; isLink: boolean }> = {}): { path: string; isLink: boolean; uid: number; mode: number } => ({ path, isLink: false, uid: 0, mode: 0o40755, ...over });
    assert.deepEqual(judgeTrust([dir("/"), dir("/usr"), dir("/usr/bin/env", { isLink: true, mode: 0o120777 }), dir("/usr/lib/env", { mode: 0o100755 })]), [], "a root-owned link is followed, its own mode is meaningless");
    assert.match(judgeTrust([dir("/"), dir("/usr", { mode: 0o40775 })]).join(), /"\/usr" is not root's alone/);
    assert.match(judgeTrust([dir("/"), dir("/usr", { mode: 0o40757 })]).join(), /"\/usr" is not root's alone/);
    assert.match(judgeTrust([dir("/"), dir("/opt", { uid: NODE_UID })]).join(), /"\/opt" is not root's alone/);
    assert.match(judgeTrust([dir("/"), dir("/usr/bin/env", { isLink: true, uid: NODE_UID, mode: 0o120777 })]).join(), /"\/usr\/bin\/env" is not root's alone/);
    assert.match(judgeTrust([dir("/"), dir("/run/x", { uid: -1 })]).join(), /"\/run\/x" is absent/);
  });

  void it("visited: the walk follows links as the kernel does, and records every directory, link and file", () => {
    const tree: Record<string, { uid: number; mode: number; link?: string }> = {
      "/": { uid: 0, mode: 0o40755 }, "/usr": { uid: 0, mode: 0o40755 }, "/usr/bin": { uid: 0, mode: 0o40755 }, "/usr/lib": { uid: 0, mode: 0o40755 },
      "/usr/bin/env": { uid: 0, mode: 0o120777, link: "../lib/cu/env" }, "/usr/lib/cu": { uid: 0, mode: 0o40755 }, "/usr/lib/cu/env": { uid: 0, mode: 0o120777, link: "/opt/real" },
      "/opt": { uid: NODE_UID, mode: 0o40755 }, "/opt/real": { uid: 0, mode: 0o100755 }, "/loop": { uid: 0, mode: 0o120777, link: "/loop" },
    };
    const stat = (p: string): { uid: number; mode: number; isSymbolicLink: () => boolean } => { const e = tree[p]; if (e === undefined) throw Object.assign(new Error("absent"), { code: "ENOENT" }); return { uid: e.uid, mode: e.mode, isSymbolicLink: () => e.link !== undefined }; };
    const readlink = (p: string): string => tree[p]?.link ?? "";
    assert.deepEqual(visited("/usr/bin/env", stat, readlink).map((f) => f.path), ["/", "/usr", "/usr/bin", "/usr/bin/env", "/usr/lib", "/usr/lib/cu", "/usr/lib/cu/env", "/opt", "/opt/real"]);
    assert.match(judgeTrust(visited("/usr/bin/env", stat, readlink)).join(), /"\/opt" is not root's alone/, "a directory reached only through a link is judged");
    assert.deepEqual(visited("/usr/none/x", stat, readlink).map((f) => [f.path, f.uid]), [["/", 0], ["/usr", 0], ["/usr/none", -1]]);
    assert.match(visited("/loop", stat, readlink).at(-1)?.path ?? "", /more than 16 links/);
  });

  void it("CAGE-11: a root that holds a file, a link, a socket, a directory others may write or one the node cannot list is refused, at any depth", () => {
    const d = { name: "usr", isDirectory: true, uid: 0, mode: 0o40755, readable: true };
    assert.deepEqual(judgeSkeleton([]), []);
    assert.deepEqual(judgeSkeleton([d, { ...d, name: "var" }, { ...d, name: "var/tmp" }]), [], "mount points, nested, are directories only root writes");
    assert.match(judgeSkeleton([{ ...d, name: "planted", isDirectory: false, mode: 0o100644 }]).join(), /holds "planted", not a directory only root may write/);
    assert.match(judgeSkeleton([d, { ...d, name: "var/tmp/s.sock", isDirectory: false, mode: 0o140777, readable: false }]).join(), /holds "var\/tmp\/s\.sock"/);
    assert.match(judgeSkeleton([{ ...d, name: "bin", isDirectory: false, mode: 0o120777, readable: false }]).join(), /holds "bin"/);
    assert.match(judgeSkeleton([{ ...d, readable: false, mode: 0o40750 }]).join(), /holds "usr"/);
    assert.match(judgeSkeleton([{ ...d, uid: NODE_UID }]).join(), /holds "usr"/);
    assert.match(judgeSkeleton([{ ...d, mode: 0o40777 }]).join(), /holds "usr"/);
    assert.match(judgeSkeleton([{ ...d, mode: 0o40775 }]).join(), /holds "usr"/);
    assert.match(judgeSkeleton([{ name: ".", isDirectory: true, uid: -1, mode: 0, readable: false }]).join(), /holds "\."/, "a root the node cannot list");
  });

  void it("CAGE-12: a host whose core_pattern hands core dumps to a program or a socket, or cannot be read, is refused by name", () => {
    assert.deepEqual(judgeCorePattern("core\n"), []);
    assert.deepEqual(judgeCorePattern("/var/crash/core.%p\n"), []);
    for (const p of ["|/usr/lib/systemd/systemd-coredump %P %u %g %s %t %c %h %d %F\n", "|x", "@/run/coredump.socket", "@@/run/coredump.socket"]) assert.match(judgeCorePattern(p).join(), /core_pattern hands core dumps to a program or a socket/, p);
    assert.match(judgeCorePattern(null).join(), /core_pattern cannot be read/);
  });

  void it("CAGE-11: a run's root the node cannot list is refused, not read as empty", () => {
    const failing = (code: string) => (p: string): string[] => { throw Object.assign(new Error(p), { code }); };
    assert.match(judgeSkeleton(skeleton("/r", failing("EACCES"))).join(), /holds "\."/);
    assert.deepEqual(skeleton("/r", failing("ENOENT")), [], "an absent root is the path walk's to refuse");
  });

  void it("an error preflight's checks meet that is not a refusal becomes a bounded refusal naming its code only", () => {
    const raw = Object.assign(new Error(`systemctl: ${"x".repeat(10_000)} host-text`), { code: "EACCES" });
    assert.throws(() => { asRefusal(() => { throw raw; }); }, (e: unknown) => e instanceof CageRefusal && /could not read the host's state \("EACCES"\)$/.test(e.message) && !e.message.includes("host-text"));
    const own = new CageRefusal("own");
    assert.throws(() => { asRefusal(() => { throw own; }); }, (e: unknown) => e === own);
    assert.doesNotThrow(() => { asRefusal(() => undefined); });
  });

  void it("CAGE-15: a host with huge pages to give, reserved or surplus, or whose counts cannot be read, is refused by name", () => {
    const z = (nr: string, overcommit: string, name = "hugepages-2048kB") => ({ name, nr, overcommit });
    assert.deepEqual(judgeHugePages([]), [], "a kernel without huge pages");
    assert.deepEqual(judgeHugePages([z("0\n", "0\n"), z("0\n", "0\n", "hugepages-1048576kB")]), []);
    assert.match(judgeHugePages([z("0\n", "256\n")]).join(), /huge pages of "hugepages-2048kB" \(nr_overcommit_hugepages "256"\)/);
    assert.match(judgeHugePages([z("0\n", "0\n"), z("4\n", "0\n", "hugepages-1048576kB")]).join(), /"hugepages-1048576kB" \(nr_hugepages "4"\)/);
    for (const v of ["absent", "", "00x", "-1"]) assert.equal(judgeHugePages([z(v, "0")]).length, 1, JSON.stringify(v));
    assert.match(judgeHugePages("unreadable").join(), /huge-page sizes cannot be read/);
    const fs = "nodev\tsysfs\nnodev\tproc\n\text4\n";
    assert.deepEqual(judgeHugePages({ absent: fs }), [], "no sizes directory, and a kernel without hugetlbfs");
    assert.match(judgeHugePages({ absent: `${fs}nodev\thugetlbfs\n` }).join(), /huge-page sizes cannot be read/, "no sizes directory in view, but the kernel has hugetlbfs");
    assert.match(judgeHugePages({ absent: "absent" }).join(), /huge-page sizes cannot be read/, "nor /proc/filesystems");
  });

  void it("CAGE-16: a static account or group of the dynamic user's name, or a database that cannot be read, is refused; the dynamic user itself is not", () => {
    assert.equal(DYNAMIC_USER, (UNITS[1]?.name ?? "").split(String.fromCharCode(64))[0], "the dynamic user is named for the service unit");
    assert.deepEqual(judgeAccount("none", "none"), []);
    assert.deepEqual(judgeAccount({ line: "clearseal-cage:x:61875:61875:Dynamic User:/:/usr/sbin/nologin" }, { line: "clearseal-cage:x:61875:" }), [], "a dynamic user while a run holds it");
    for (const uid of ["998", "0", "1001", "61183", "65520", "x", ""]) assert.match(judgeAccount({ line: `clearseal-cage:x:${uid}:998:Dynamic User:/:/usr/sbin/nologin` }, "none").join(), /a static account named clearseal-cage/, uid);
    assert.match(judgeAccount({ line: "clearseal-cage:x:61875:61875::/:/usr/sbin/nologin" }, "none").join(), /a static account named clearseal-cage/, "an id in the range is not enough");
    for (const gid of ["998", "65520", ""]) assert.match(judgeAccount("none", { line: `clearseal-cage:x:${gid}:` }).join(), /a static group named clearseal-cage/, gid);
    assert.match(judgeAccount("unknown", "none").join(), /account database cannot be read/);
    assert.match(judgeAccount("none", "unknown").join(), /group database cannot be read/);
  });

  void it("CAGE-19: a host with the TIPC protocol module loaded is refused by name", () => {
    assert.deepEqual(judgeTipc(false), []);
    assert.match(judgeTipc(true).join(), /TIPC protocol module loaded \(\/sys\/module\/tipc\)/);
    assert.match(judgeTipc("unreadable").join(), /protocol list .* cannot be read/);
  });

  void it("every directive row's variant differs from the shipped service by exactly the lines it names", () => {
    const service = readFileSync(UNITS[1]?.shipped ?? "", "utf8").replace(/\r\n/g, "\n");
    const count = (ls: string[]): Map<string, number> => { const m = new Map<string, number>(); for (const l of ls) m.set(l, (m.get(l) ?? 0) + 1); return m; };
    const minus = (a: string[], b: string[]): string[] => { const m = count(b); return a.filter((l) => { const n = m.get(l) ?? 0; if (n > 0) { m.set(l, n - 1); return false; } return true; }); };
    for (const row of ROWS) {
      const v = variant(service, row).split("\n");
      const s = service.split("\n");
      const edits = [{ line: row.directive, replace: row.replace }, ...(row.also ?? [])];
      assert.deepEqual(minus(s, v).sort(), edits.map((e) => e.line).sort(), `${row.id}: the lines it takes out`);
      assert.deepEqual(minus(v, s).sort(), edits.flatMap((e) => (e.replace === undefined ? [] : [e.replace])).sort(), `${row.id}: the lines it puts in`);
      // And every line it leaves keeps its place: the order of the unit's lines matters.
      const kept = new Set(s.filter((l) => !edits.some((e) => e.line === l)));
      assert.deepEqual(v.filter((l) => kept.has(l)), s.filter((l) => kept.has(l)), `${row.id}: the lines it leaves, in order`);
    }
  });

  void it("CAGE-17: a host with the CI job's set-uid copy of the probe helper is refused by name", () => {
    assert.deepEqual(judgeCiOnly([]), []);
    assert.match(judgeCiOnly([SETUID]).join(), /has "\/usr\/libexec\/clearseal-cage-suid", a file of the fixture's CI measurement only/);
  });

  void it("CAGE-14: a service manager older than the measured systemd, or one whose version cannot be read, is refused", () => {
    for (const v of ["259", "259.9", "259.9-1ubuntu1", "260~rc1", "261"]) assert.deepEqual(judgeSystemd(v), [], v);
    for (const v of ["258.4", "257", "255.4-1ubuntu8", "", "abc", "2590x"]) assert.match(judgeSystemd(v).join(), /not 259 or later/, v);
  });

  void it("CAGE-13: a host that is not x86-64 is refused by name", () => {
    assert.deepEqual(judgeArch("x64"), []);
    for (const a of ["arm64", "ia32", "riscv64", "s390x", "ppc64", ""]) assert.match(judgeArch(a).join(), new RegExp(`architecture is "${a}", not x86-64`));
  });

  void it("CAGE-20: a launcher that is absent, or whose digest is not the one its install recorded beside it, is refused", () => {
    const sha = (t: string): string => createHash("sha256").update(t).digest("hex");
    const built = sha("the launcher as built");
    assert.deepEqual(judgeLauncher(built, `${built}\n`), [], "the digest the install recorded, with its line end");
    assert.deepEqual(judgeLauncher(built, built), [], "and without one");
    for (const [installed, recorded] of [[sha("another launcher"), `${built}\n`], ["", `${built}\n`], ["", ""], [built, ""], [built, "absent"], [built, `${built}\n\n`], [built, ` ${built}`], [built, built.toUpperCase()], [built, `${built}  launcher\n`], [built.slice(0, 63), `${built.slice(0, 63)}\n`]] as const) {
      assert.match(judgeLauncher(installed, recorded).join(), new RegExp(`the installed launcher ${LAUNCHER.replace(/[/.]/g, "\\$&")} is absent, or its digest is not the one its install recorded`), JSON.stringify([installed.slice(0, 8), recorded.slice(0, 80)]));
    }
  });

  void it("CAGE-20, fix round R2: a launcher built from a source other than the shipped launcher.c, by the digest its install recorded, is refused", () => {
    const shipped = createHash("sha256").update(readFileSync(LAUNCHER_SOURCE)).digest("hex");
    assert.deepEqual(judgeLauncherSource(`${shipped}\n`, shipped), [], "the shipped source's digest, with its line end");
    assert.deepEqual(judgeLauncherSource(shipped, shipped), [], "and without one");
    // An older source: the same launcher.c with one line of its filter's text changed.
    const stale = createHash("sha256").update(readFileSync(LAUNCHER_SOURCE, "utf8").replace("DENY(EPERM),", "DENY(EACCES),")).digest("hex");
    assert.notEqual(stale, shipped);
    for (const [recorded, source] of [[`${stale}\n`, shipped], ["absent", shipped], ["", shipped], [`${shipped}\n`, ""], [shipped.toUpperCase(), shipped], [`${shipped}  launcher.c\n`, shipped], [`${shipped}\n\n`, shipped]] as const) {
      assert.match(judgeLauncherSource(recorded, source).join(), new RegExp(`the installed launcher was not built from the shipped launcher\\.c: the source digest its install recorded in ${LAUNCHER_SOURCE_DIGEST.replace(/[/.]/g, "\\$&")} is absent or another source's`), JSON.stringify([recorded.slice(0, 8), source.slice(0, 8)]));
    }
  });

  void it("CAGE-22, fix round R2: a host that counts memory strictly (vm.overcommit_memory 2), or whose setting cannot be read, is refused by name", () => {
    for (const v of ["0", "0\n", "1", "1\n"]) assert.deepEqual(judgeOvercommit(v), [], JSON.stringify(v));
    for (const v of ["2", "2\n"]) assert.match(judgeOvercommit(v).join(), /the host counts memory strictly \(vm\.overcommit_memory is 2\)/, JSON.stringify(v));
    for (const v of ["absent", "", "3", "02", "1 2"]) assert.match(judgeOvercommit(v).join(), /the host's vm\.overcommit_memory could not be read/, JSON.stringify(v));
  });

  void it("CAGE-23, fix round R2: a host whose root pending-signal limit is under what MaxConnections runs may hold, twice over, or unreadable, is refused by name", () => {
    const socket = readFileSync(UNITS[0]?.shipped ?? "", "utf8");
    const runs = Number(/^MaxConnections=(\d+)\r?$/m.exec(socket)?.[1]);
    assert.equal(runs, 4, "the shipped socket's MaxConnections");
    const need = runs * SIGNALS_PER_RUN * SIGNAL_MARGIN;
    const limits = (soft: string, hard = soft): string => `Limit                     Soft Limit           Hard Limit           Units     \nMax processes             63432                63432                processes \nMax pending signals       ${soft.padEnd(20)} ${hard.padEnd(20)} signals   \nMax msgqueue size         819200               819200               bytes     \n`;
    for (const soft of [String(need), String(need + 1), "63432", "unlimited"]) assert.deepEqual(judgeSignalBudget(limits(soft), socket), [], soft);
    // The soft limit is the one the kernel compares.
    assert.deepEqual(judgeSignalBudget(limits(String(need), "unlimited"), socket), []);
    for (const soft of [String(need - 1), "0", "8192"]) assert.match(judgeSignalBudget(limits(soft, "unlimited"), socket).join(), new RegExp(`the host root user's pending-signal limit is ${soft}, under the ${String(need)} that 4 runs at once may hold`), soft);
    // Twice the socket's runs needs twice the limit.
    assert.match(judgeSignalBudget(limits(String(need)), socket.replace("MaxConnections=4", "MaxConnections=8")).join(), /under the \d+ that 8 runs at once may hold/);
    // Fix round R4: no MaxConnections line, two (systemd takes the last), or 0.
    for (const [l, s] of [["absent", socket], ["", socket], [limits("lots"), socket], [limits(String(need)), socket.replace(/^MaxConnections=.*$/m, "")], [limits(String(need)), socket.replace("MaxConnections=4", "MaxConnections=4\nMaxConnections=64")], [limits(String(need)), socket.replace("MaxConnections=4", "MaxConnections=0")]] as const) assert.match(judgeSignalBudget(l, s).join(), /pending-signal limit, or the socket's MaxConnections, could not be read/);
  });

  void it("CAGE-24, fix rounds R3 to R5: a host whose memory is under what MaxConnections runs may hold, charged and not, with the inodes and dentries runs may pin once and the margin, or unreadable, is refused by name", () => {
    const socket = readFileSync(UNITS[0]?.shipped ?? "", "utf8");
    const service = readFileSync(UNITS[1]?.shipped ?? "", "utf8");
    assert.match(service, /^MemoryMax=256M$/m, "the shipped service's MemoryMax");
    // 4 runs of 256 MiB and 1.5 GiB uncharged; 524,288 inodes in use on /usr's ext4, the only one, at 2 KiB an inode and
    // 4 KiB a dentry; and 2 GiB: 12 GiB.
    const usr = { files: 1_000_000, free: 1_000_000 - 524_288, type: 0xef53 };
    const root: Ext4Count = { dev: "252:1", files: usr.files, free: usr.free };
    const need = 4 * (256 * 2 ** 20 + UNCHARGED_PER_RUN) + 524_288 * (INODE_PIN + DENTRY_PIN) + HOST_MARGIN;
    assert.equal(need, 12 * 2 ** 30);
    const mem = (kb: number): string => `MemTotal:       ${String(kb)} kB\nMemFree:        1000 kB\nMemAvailable:   1000 kB\n`;
    for (const kb of [need / 1024, need / 1024 + 1, 16366600]) assert.deepEqual(judgeHostMemory(mem(kb), socket, service, { usr: usr, ext4: [root], dentry: DENTRY_PIN }), [], String(kb));
    for (const kb of [need / 1024 - 1, 4 * 2 ** 20, 0]) assert.match(judgeHostMemory(mem(kb), socket, service, { usr: usr, ext4: [root], dentry: DENTRY_PIN }).join(), /the host's memory \(MemTotal \d+ MiB\) is under the 12288 MiB that 4 runs at once may hold, charged and not, with the inodes and dentries they may pin \(3072 MiB\)/, String(kb));
    // The inodes count once: enough for the runs and the margin, not for the inodes, is refused; one in use, a little more.
    assert.match(judgeHostMemory(mem((need - 3 * 2 ** 30) / 1024), socket, service, { usr: usr, ext4: [root], dentry: DENTRY_PIN }).join(), /under the 12288 MiB/);
    assert.deepEqual(judgeHostMemory(mem((need - 3 * 2 ** 30) / 1024 + 6), socket, service, { usr: { ...usr, free: usr.files - 1 }, ext4: [{ ...root, free: usr.files - 1 }], dentry: DENTRY_PIN }), []);
    // Fix round R5 (R5-2): every ext4 file system shares the inode cache. A second, with 524,288 in use, needs 1 GiB more;
    // one whose count cannot be read, or none found (the table missed /usr's), is refused.
    const second: Ext4Count = { dev: "7:0", files: 600_000, free: 600_000 - 524_288 };
    assert.match(judgeHostMemory(mem(need / 1024), socket, service, { usr: usr, ext4: [root, second], dentry: DENTRY_PIN }).join(), /under the 13312 MiB that 4 runs .* pin \(4096 MiB\)/);
    assert.deepEqual(judgeHostMemory(mem(need / 1024 + 2 ** 20), socket, service, { usr: usr, ext4: [root, second], dentry: DENTRY_PIN }), []);
    for (const [ext4, said] of [[[root, { dev: "7:0", unreadable: true }], "7:0"], [[], "none found"], [[root, { dev: "7:1", files: 10, free: 11 }], "7:1"], [[{ ...root, files: Number.NaN }], "252:1"]] as const) assert.match(judgeHostMemory(mem(16366600), socket, service, { usr: usr, ext4: ext4, dentry: DENTRY_PIN }).join(), new RegExp(`the inode counts of the host's ext4 file systems could not be read \\(${said}\\)`), said);
    // Fix round R5 (the change review): the dentry term counts a slab, not a page. A host whose dentry slab is 8 KiB
    // needs 2 GiB more; one whose slab size could not be computed is refused by the reason given.
    assert.match(judgeHostMemory(mem(need / 1024), socket, service, { usr, ext4: [root], dentry: 8192 }).join(), /under the 14336 MiB that 4 runs .* pin \(5120 MiB\)/);
    assert.match(judgeHostMemory(mem(16366600), socket, service, { usr, ext4: [root], dentry: "the reason" }).join(), /^the reason$/);
    // More runs or a larger MemoryMax need more.
    assert.match(judgeHostMemory(mem(need / 1024), socket.replace("MaxConnections=4", "MaxConnections=8"), service, { usr: usr, ext4: [root], dentry: DENTRY_PIN }).join(), /under the 19456 MiB that 8 runs/);
    assert.match(judgeHostMemory(mem(need / 1024), socket, service.replace("MemoryMax=256M", "MemoryMax=1G"), { usr: usr, ext4: [root], dentry: DENTRY_PIN }).join(), /under the 15360 MiB that 4 runs/);
    // No inode count (btrfs reports 0), none in use, statfs failed, a count that does not add up, or a type INODE_PIN
    // was not measured on (btrfs, overlayfs, FUSE).
    for (const u of [{ files: 0, free: 0, type: 0xef53 }, { files: 10, free: 10, type: 0xef53 }, "unreadable", { files: 10, free: 11, type: 0xef53 }, { files: 10, free: -1, type: 0xef53 }, { files: Number.NaN, free: 0, type: 0xef53 }, { ...usr, type: 0x9123683e }, { ...usr, type: 0x794c7630 }, { ...usr, type: 0x65735546 }] as const) assert.match(judgeHostMemory(mem(16366600), socket, service, { usr: u, ext4: [root], dentry: DENTRY_PIN }).join(), /the inode count of the file system holding \/usr could not be read/, JSON.stringify(u));
    // A unit with no line, two (systemd takes the last), MaxConnections 0, or a MemoryMax not in K, M or G.
    for (const [m, so, se] of [["absent", socket, service], ["", socket, service], [mem(need / 1024), socket.replace(/^MaxConnections=.*$/m, ""), service], [mem(need / 1024), socket.replace("MaxConnections=4", "MaxConnections=4\nMaxConnections=64"), service], [mem(need / 1024), socket.replace("MaxConnections=4", "MaxConnections=4\n  MaxConnections=64"), service], [mem(need / 1024), socket.replace("MaxConnections=4", "MaxConnections=0"), service], [mem(need / 1024), socket, service.replace(/^MemoryMax=.*$/m, "MemoryMax=infinity")], [mem(need / 1024), socket, service.replace("MemoryMax=256M", "MemoryMax=256M\nMemoryMax=8G")]] as const) assert.match(judgeHostMemory(m, so, se, { usr: usr, ext4: [root], dentry: DENTRY_PIN }).join(), /MemTotal, or the units' one MaxConnections \(at least 1\) or MemoryMax line, could not be read/);
  });

  void it("CSR-WO-3006: the inode pin by mapping is judged against what CAGE-24 budgets for each inode mapped, INODE_PIN and the dentry slab, not INODE_PIN alone", () => {
    const mapped = 147_279;
    const budget = INODE_PIN + DENTRY_PIN;
    // The slow-disk runners' figures (2,166 and 2,106 B an inode) failed the old bound, INODE_PIN alone; they pass this one.
    for (const each of [2166, 2106]) {
      assert.ok(mapped * each > mapped * INODE_PIN, `the old bound fails ${String(each)} B an inode`);
      assert.deepEqual(judgeInodePin(mapped * each, mapped, DENTRY_PIN), [], `${String(each)} B an inode is within the budget`);
    }
    assert.deepEqual(judgeInodePin(mapped * budget, mapped, DENTRY_PIN), [], "exactly the budget passes");
    // Twice the budget, and one byte over it, fail, naming the budget.
    for (const slab of [2 * mapped * budget, mapped * budget + 1]) {
      const v = judgeInodePin(slab, mapped, DENTRY_PIN);
      assert.equal(v.length, 1);
      assert.match(v[0] ?? "", new RegExp(`over CAGE-24's budget for the ${String(mapped)} inodes mapped \\(${String(mapped * budget)} B`));
    }
    // A larger dentry slab (more CPUs) is a larger budget, as CAGE-24 counts it.
    assert.deepEqual(judgeInodePin(mapped * (INODE_PIN + 2 * DENTRY_PIN), mapped, 2 * DENTRY_PIN), []);
    // A dentry size CAGE-24 could not compute fails with its reason; a count that is not one fails.
    assert.deepEqual(judgeInodePin(1, mapped, "the dentry slab could not be computed"), ["the dentry slab could not be computed"]);
    for (const [slab, n] of [[1, 0], [1, -1], [1, 1.5], [Number.NaN, mapped]] as const) assert.equal(judgeInodePin(slab, n, DENTRY_PIN).length, 1, `${String(slab)} over ${String(n)}`);
  });

  void it("fix round R5: a device is named as the mount table names it, and each mount's device, point and type are read from its line", () => {
    // glibc's makedev: 252:1, and a major and minor past 12 and 8 bits.
    assert.equal(devName(64513n), "252:1");
    assert.equal(devName((0x1000n << 32n) | (0x234n << 8n) | 0xabn | (0x1200n << 12n)), `${String(0x1234)}:${String(0x12ab)}`);
    const t = "29 1 252:1 / / rw shared:1 - ext4 /dev/vda1 rw\n30 29 7:0 / /mnt/a\\040b rw - ext3 /dev/loop0 rw\n31 29 0:5 / /dev rw shared:2 master:1 - devtmpfs udev rw\n";
    assert.deepEqual(mountsOf(t), [{ dev: "252:1", point: "/", type: "ext4" }, { dev: "7:0", point: "/mnt/a b", type: "ext3" }, { dev: "0:5", point: "/dev", type: "devtmpfs" }]);
    for (const bad of ["", "absent", "29 1 252:1 / / rw shared:1 ext4 /dev/vda1 rw\n", "29 1 x / / rw - ext4 /dev/vda1 rw\n", "29 1 252:1 / rel rw - ext4 /dev/vda1 rw\n"]) assert.equal(mountsOf(bad), undefined, JSON.stringify(bad));
  });

  void it("fix round R5: the dentry cache's slab size is SLUB's for the host's possible CPUs, and a command line that changes it, or input that does not parse, is refused", () => {
    // 4 × (fls(n) + 1) dentries of 192 B: one page holds 21.
    for (const [possible, size] of [["0\n", 4096], ["0-3\n", 4096], ["0-14\n", 4096], ["0-15\n", 8192], ["0-19\n", 8192], ["0-1023\n", 16384], ["0-99999", 16384]] as const) assert.equal(dentryPage(possible, "BOOT_IMAGE=/vmlinuz root=/dev/vda1 ro quiet\n"), size, possible);
    for (const possible of ["absent", "", "1-3\n", "0-3,5\n", "0-x\n"]) assert.match(String(dentryPage(possible, "ro\n")), /possible CPUs or kernel command line could not be read/, possible);
    assert.match(String(dentryPage("0-3\n", "absent")), /possible CPUs or kernel command line could not be read/);
    for (const [cmdline, said] of [["ro slub_min_order=3\n", "slub_min_order"], ["slab_debug ro\n", "slab_debug"], ["ro slub_debug=FZ", "slub_debug"], ["ro slab_min_objects=64\n", "slab_min_objects"], ["slub_max_order=0", "slub_max_order"]] as const) assert.match(String(dentryPage("0-3\n", cmdline)), new RegExp(`the kernel command line sets ${said}:`), cmdline);
    assert.equal(dentryPage("0-3\n", "ro foo=slub_debug noslub_debugx\n"), 4096, "another parameter's value, or a longer name, is not the setting");
  });

  void it("fix round R4: the slab shape's verdict fails a measurement that filled nothing, lost a run, kept nothing, fired the watchdog or counted too few samples, as well as one over the bound", () => {
    // What two runs at once of the datagram form print on CI's runner, in the shape of fix round R3's measures.
    const run = [{ kind: "dgram", size: 3776, kept: 4608, stopped: "budget" }, { kind: "dgram", size: 100, kept: 6857, stopped: "budget" }, { slabfrag: "dgram", stopped: "none", charged: 224501760 }];
    const good: FillMeasurement = { name: "dgram, 2 runs", kind: "dgram", count: 2, runs: [run, run], worst: 900_000_000, counted: 40, fired: false, bound: 768 * 2 ** 20 };
    assert.deepEqual(judgeFill(good), []);
    // A slabfrag that returns at once: its frame and nothing else, or nothing at all, and nothing uncharged.
    const atOnce = { slabfrag: "dgram", stopped: "none", charged: 40_000_000 };
    for (const runs of [[[atOnce], [atOnce]], [[], []]]) {
      const v = judgeFill({ ...good, runs, worst: 0 }).join("; ");
      assert.match(v, /run 1: a phase kept nothing, or it reached none/, JSON.stringify(runs));
      assert.match(v, new RegExp(`0 B uncharged, under 2 × ${String(FILL_FLOOR_PER_RUN)} B: it filled nothing`), JSON.stringify(runs));
    }
    assert.match(judgeFill({ ...good, runs: [run, run.slice(0, 2)] }).join(), /run 2: 0 frames, not one/);
    assert.match(judgeFill({ ...good, runs: [run] }).join(), /1 of 2 runs answered/);
    assert.match(judgeFill({ ...good, runs: [[...run.slice(0, 2), { kind: "dgram", size: 704, kept: 0, stopped: "descriptors" }, run[2] ?? {}], run] }).join(), /run 1: a phase kept nothing/);
    // Fix round R5 (R5-4): every frame and phase from one run, and none from the other, is not two runs that filled.
    assert.match(judgeFill({ ...good, runs: [[...run, ...run], []] }).join("; "), /run 1: 2 frames, not one;.*run 2: 0 frames, not one/);
    assert.match(judgeFill({ ...good, count: 4, runs: [[...run, ...run, ...run, ...run], [], [], []] }).join("; "), /run 1: 4 frames, not one/);
    assert.match(judgeFill({ ...good, worst: 2 * 768 * 2 ** 20 + 1 }).join(), /over 2 × 805306368 B/);
    assert.match(judgeFill({ ...good, fired: true }).join(), /the watchdog killed the runs/);
    assert.match(judgeFill({ ...good, counted: 9 }).join(), /9 samples counted/);
    assert.match(judgeFill({ ...good, counted: Number.NaN }).join(), /NaN samples counted/);
    // Without the launcher a measurement is not bounded, but the watchdog and the samples still are.
    assert.deepEqual(judgeFill({ ...good, kind: "msg", runs: [[], []], worst: 3e9, bound: undefined }), []);
    assert.match(judgeFill({ ...good, kind: "msg", runs: [[], []], bound: undefined, fired: true }).join(), /the watchdog killed the runs/);
    // SysV messages through the shipped unit: each run refused before it sent one.
    const refused = { kind: "msg", size: 4048, n: 8, sent: 0, kept: 0, stopped: "EPERM" };
    assert.deepEqual(judgeFill({ ...good, kind: "msg", runs: [[refused], [refused]], worst: 0 }), []);
    for (const runs of [[[refused, refused], []], [[refused], [{ ...refused, sent: 5, stopped: "budget" }]]]) assert.match(judgeFill({ ...good, kind: "msg", runs, worst: 0 }).join(), /not refused with EPERM/, JSON.stringify(runs));
  });

  void it("CSR-WO-3006: a run that did nothing it reported fails by its cause, named from what came back and how its unit ended, never as a measure", () => {
    const frameless = "CageRefusal: the run closed without its completion frame: it did not run, or died before it finished";
    // The ordered slab form on CI (run 52089068814): no frame, and the unit ended by the kernel's OOM killer.
    const oom = whyNothing({ said: frameless, failed: ["oom-kill"] });
    assert.match(oom, /^it sent no completion frame \(CageRefusal: the run closed without its completion frame/);
    assert.match(oom, /the service manager ended a unit with 'oom-kill' \(the kernel's OOM killer, at the unit's MemoryMax\)$/);
    assert.match(whyNothing({ said: frameless, failed: ["timeout", "exit-code"] }), /'timeout' \(the unit's RuntimeMaxSec\), a unit with 'exit-code'/);
    assert.match(whyNothing({ said: frameless, failed: [] }), /; the service manager ended none of its units in failure$/);
    assert.match(whyNothing({ said: frameless }), /; the service manager's results were not read$/);
    // The memory policies without the launcher (run 52079407661): no line, the probe stopped at the program's deadline.
    assert.equal(whyNothing({ said: { lines: [""], status: null, signal: "SIGTERM" }, failed: [] }), "its probe printed no line; the program stopped its probe with SIGTERM at its deadline");
    assert.equal(whyNothing({ said: { lines: ['{"policies":0,"error":"none","stopped":"deadline","at_ms":8900}'], status: 0, signal: null }, failed: [] }), "its probe stopped at its deadline");
    assert.equal(whyNothing({ said: { lines: [], status: 2, signal: null }, failed: [] }), "its probe printed no line; its probe ended with status 2");
    // The inode pin (run 52089068814): the host's walk did not complete, so the run's walk used its time, mapping none.
    const pin = { said: { lines: ['{"walked":137349,"seen":0,"complete":false,"walk_ms":5013,"cpu":0}', '{"proc":0,"mapped":0,"mapped_at":1,"landlock":"EPERM","stopped":"deadline","error":"none"}'], status: 0, signal: null }, failed: [], hostWalk: { walked: 451991, seen: 0, complete: false, walk_ms: 60037 } };
    assert.equal(whyNothing(pin), "the host's walk of /usr did not complete (451991 files in 60037 ms), so the run's own walk was cold; its walk of /usr did not complete in its time (137349 files in 5013 ms); its probe stopped at its deadline");
    assert.match(whyNothing({ ...pin, hostWalk: {} }), /^the host's walk of \/usr printed nothing, so the run's own walk was cold; /);
    assert.doesNotMatch(whyNothing({ ...pin, hostWalk: { ...pin.hostWalk, complete: true } }), /host's walk/);
    // The other stops a probe names, and a run that ended cleanly with no work and no reason.
    assert.equal(whyNothing({ said: { lines: ['{"slabfrag":"ordered","stopped":"unreadable","charged":-1,"at_ms":3}'], status: 0, signal: null }, failed: [] }), "its probe could not read its own charge, so it stopped");
    assert.equal(whyNothing({ said: { lines: ['{"slabfrag":"ordered","stopped":"child","charged":1,"at_ms":3}', '{"kind":"vmas","stopped":"end"}'], status: 0, signal: null }, failed: [] }), "a child of its probe failed, so it stopped; its probe stopped at its end");
    assert.equal(whyNothing({ said: { lines: ['{"slabfrag":"files","stopped":"none"}'], status: 0, signal: null }, failed: [] }), "its probe ended cleanly and reported nothing it did");
    // judgeFill: a run whose report has no end fails by its cause, beside every other verdict on the measurement.
    const run = [{ kind: "dgram", size: 3776, kept: 4608, stopped: "budget" }, { slabfrag: "dgram", stopped: "none", charged: 224501760 }];
    const good: FillMeasurement = { name: "dgram, 2 runs", kind: "dgram", count: 2, runs: [run, run], worst: 900_000_000, counted: 40, fired: false, bound: 768 * 2 ** 20 };
    const report = { lines: run.map((l) => JSON.stringify(l)), status: 0, signal: null };
    assert.deepEqual(judgeFill({ ...good, ends: [{ said: report, failed: [] }, { said: report, failed: [] }] }), []);
    const lost = judgeFill({ ...good, runs: [run, []], ends: [{ said: report, failed: ["oom-kill"] }, { said: frameless, failed: ["oom-kill"] }] });
    assert.ok(lost.includes(`dgram, 2 runs, run 2: the run did nothing it reported: ${oom}`), lost.join("; "));
    assert.ok(lost.includes("dgram, 2 runs, run 2: 0 frames, not one") && !lost.some((l) => l.startsWith("dgram, 2 runs, run 1")), lost.join("; "));
    assert.match(judgeFill({ ...good, runs: [run, run.slice(0, 1)] }).join("; "), /run 2: the run did nothing it reported: how it ended was not read/);
    assert.match(judgeFill({ ...good, runs: [run, run.slice(0, 1)], worst: 2 * 768 * 2 ** 20 + 1 }).join("; "), /run 2: the run did nothing it reported.*over 2 × 805306368 B/);
  });

  void it("red-proof (CSR-WO-3006 R1): the slab verdict fails a run cut short (a stop it could not fill past, a phase it asked for and did not run, a unit the service manager ended in failure) and passes one that ran every phase", () => {
    // The ordered form in the shapes CI's runner printed (runs 52103156665 and 52121370297), in R1's order (the
    // architect's ruling on decision 7): five datagram phases, the files phase, then the ten mapping children's lines.
    // Every phase ran, so the run passes, whatever stopped it after. `head` is the shape the four-at-once runs had:
    // the first three datagram sizes and the files, the rest never started.
    const spec = ["100:28", "704:16", "1728:16", "3776:8", "7872:4", "f21", "v21x10"];
    const kids = Array.from({ length: 10 }, (_, i) => ({ kind: "vmas", proc: i, n: 21, kept: 744, stopped: "deadline", at_ms: 7740 }));
    const head = [{ kind: "dgram", size: 100, kept: 8723, stopped: "budget" }, { kind: "dgram", size: 704, kept: 8912, stopped: "budget" }, { kind: "dgram", size: 1728, kept: 4672, stopped: "budget" }, { kind: "files", n: 21, kept: 7912, stopped: "budget", fill_ms: 2425, at_ms: 6005 }];
    const large = [{ kind: "dgram", size: 3776, kept: 4224, stopped: "budget" }, { kind: "dgram", size: 7872, kept: 3840, stopped: "budget" }];
    const whole = [...head.slice(0, 3), ...large, head[3] ?? {}, ...kids, { slabfrag: "ordered", stopped: "none", charged: 233865216, at_ms: 7841 }];
    const one: FillMeasurement = { name: "ordered, 1 run", kind: "ordered", count: 1, runs: [whole], worst: 404_476_424, counted: 91, fired: false, bound: UNCHARGED_PER_RUN, ends: [{ said: {}, failed: [] }], asked: spec };
    assert.deepEqual(judgeFill(one), []);
    for (const stopped of ["budget", "deadline", "end"]) assert.deepEqual(judgeFill({ ...one, runs: [[...whole.slice(0, -1), { slabfrag: "ordered", stopped, charged: 1 }]] }), [], `every phase ran, then ${stopped}`);
    // A run at its budget before every phase ran is truncated too (the ruling: every phase runs).
    assert.deepEqual(judgeFill({ ...one, runs: [[...head, { slabfrag: "ordered", stopped: "budget", charged: 233865216, at_ms: 7099 }, ...kids]] }), ["ordered, 1 run, run 1: truncated: it ran dgram 100, dgram 704, dgram 1728, files, mappings of dgram 100, dgram 704, dgram 1728, dgram 3776, dgram 7872, files, mappings, and stopped at budget"]);
    // Stopped by a phase's teardown room before its mappings (one of four runs at once on that runner): truncated.
    const cut = [...head.slice(0, 3), { kind: "files", n: 21, kept: 6913, stopped: "end", fill_ms: 2787, at_ms: 7193 }, { slabfrag: "ordered", stopped: "end", charged: 1, at_ms: 7194 }];
    assert.deepEqual(judgeFill({ ...one, runs: [cut] }), ["ordered, 1 run, run 1: truncated: it ran dgram 100, dgram 704, dgram 1728, files of dgram 100, dgram 704, dgram 1728, dgram 3776, dgram 7872, files, mappings, and stopped at end"]);
    // The same shape stopped at its deadline, or for no reason the frame gives, is truncated too.
    for (const stopped of ["deadline", "none"]) assert.match(judgeFill({ ...one, runs: [[...head, { slabfrag: "ordered", stopped, charged: 1 }]] }).join(), new RegExp(`run 1: truncated: it ran dgram 100, dgram 704, dgram 1728, files of .*, and stopped at ${stopped}$`), stopped);
    assert.match(judgeFill({ ...one, runs: [[head[0] ?? {}, { slabfrag: "ordered", stopped: "deadline", charged: 1 }]] }).join(), /run 1: truncated: it ran dgram 100 of /);
    // A stop the probe could not fill past fails by its name, whatever ran.
    assert.deepEqual(judgeFill({ ...one, runs: [[...head, { slabfrag: "ordered", stopped: "unreadable", charged: -1 }, ...kids]] }), ["ordered, 1 run, run 1: it stopped as unreadable: its probe could not read its own charge"]);
    assert.match(judgeFill({ ...one, runs: [[...head, { slabfrag: "ordered", stopped: "child", charged: 1 }, ...kids]] }).join(), /^ordered, 1 run, run 1: it stopped as child: a child of its probe failed$/);
    // The files form (two plain numbers): files, then mappings to the deadline, is the fill's own end; without its
    // mappings phase it is truncated, and a budget stop does not excuse it outside the ordered form.
    const files = [{ kind: "files", n: 21, kept: 9473, stopped: "budget", fill_ms: 2995, at_ms: 4688 }, { kind: "vmas", n: 21, kept: 12971, stopped: "deadline", at_ms: 7698 }];
    const f: FillMeasurement = { ...one, name: "files, 1 run", kind: "files", runs: [[...files, { slabfrag: "files", stopped: "deadline", charged: 1 }]], asked: ["21", "21"] };
    assert.deepEqual(judgeFill(f), []);
    // "end" is the shape main run 52220085972 printed for four uncapped files runs at once: the files to the run's end.
    for (const stopped of ["deadline", "budget", "end"]) assert.match(judgeFill({ ...f, runs: [[files[0] ?? {}, { slabfrag: "files", stopped, charged: 1 }]] }).join(), new RegExp(`files, 1 run, run 1: truncated: it ran files of files, mappings, and stopped at ${stopped}$`), stopped);
    // Four ordered runs at once, capped (c3, the architect's ruling on decision 7): the cap is no phase, a phase at its
    // cap ran, and a capped run without its mappings is truncated as any other.
    const capped = (whole as Record<string, unknown>[]).map((l) => ("kept" in l && l["kind"] === "dgram" ? { ...l, stopped: "cap" } : l));
    assert.deepEqual(judgeFill({ ...one, runs: [capped], asked: ["c3", ...spec] }), []);
    assert.deepEqual(judgeFill({ ...one, runs: [capped.filter((l) => l["kind"] !== "vmas")], asked: ["c3", ...spec] }), ["ordered, 1 run, run 1: truncated: it ran dgram 100, dgram 704, dgram 1728, dgram 3776, dgram 7872, files of dgram 100, dgram 704, dgram 1728, dgram 3776, dgram 7872, files, mappings, and stopped at none"]);
    // The same rule in every form that runs more than one phase at four at once (main run 52220085972): c3 is no phase
    // of the all form or the files form either. Four all runs at once, capped, in that run's shape: every phase ran,
    // so it passes; the shape that run printed, the files to the run's end and no mappings, is still truncated.
    // specAt: at four runs at once, every form with more than one phase is capped, the files form included; one run is
    // not, nor the SysV form, nor a form of one phase.
    const forms: [FillKind, string[]][] = [["dgram", ["7872:4", "3776:8", "100:23"]], ["files", ["21", "21"]], ["all", ["7872:4", "100:23", "21", "21"]], ["ordered", spec]];
    for (const [kind, s] of forms) {
      assert.deepEqual(specAt(kind, s, 4), ["c3", ...s], `${kind} at four is capped`);
      assert.deepEqual(specAt(kind, s, 1), s, `${kind} at one is not`);
    }
    assert.deepEqual(specAt("msg", ["4048:8", "2000:16"], 4), ["4048:8", "2000:16"]);
    assert.deepEqual(specAt("dgram", ["7872:4"], 4), ["7872:4"]);
    const allSpec = ["c3", "7872:4", "3776:8", "1728:16", "704:16", "100:23", "21", "21"];
    const sent = [7872, 3776, 1728, 704, 100].map((size) => ({ kind: "dgram", size, kept: 1728, stopped: "cap" }));
    const all: FillMeasurement = { ...one, name: "all, 1 run", kind: "all", asked: allSpec, runs: [[...sent, { kind: "files", n: 21, kept: 2597, stopped: "cap", fill_ms: 937, at_ms: 2716 }, { kind: "vmas", n: 21, kept: 5023, stopped: "deadline", at_ms: 7102 }, { slabfrag: "all", stopped: "deadline", charged: 1, at_ms: 7102 }]] };
    assert.deepEqual(judgeFill(all), []);
    assert.deepEqual(judgeFill({ ...all, runs: [[...sent, { kind: "files", n: 21, kept: 5279, stopped: "end", fill_ms: 2630, at_ms: 7419 }, { slabfrag: "all", stopped: "end", charged: 1, at_ms: 7419 }]] }), ["all, 1 run, run 1: truncated: it ran dgram 7872, dgram 3776, dgram 1728, dgram 704, dgram 100, files of dgram 7872, dgram 3776, dgram 1728, dgram 704, dgram 100, files, mappings, and stopped at end"]);
    assert.deepEqual(judgeFill({ ...f, asked: ["c3", "21", "21"], runs: [[{ ...files[0], stopped: "cap" }, files[1] ?? {}, { slabfrag: "files", stopped: "deadline", charged: 1 }]] }), []);
    assert.match(judgeFill({ ...f, asked: ["c3", "21", "21"], runs: [[{ ...files[0], stopped: "cap" }, { slabfrag: "files", stopped: "end", charged: 1 }]] }).join(), /files, 1 run, run 1: truncated: it ran files of files, mappings, and stopped at end$/);
    // In the ordered form only one digit is a cap (the program passes no other), and any other token is no phase it knows.
    for (const t of ["c10", "q1"]) assert.match(judgeFill({ ...one, runs: [whole], asked: [t, ...spec] }).join(), new RegExp(`of ${t} \\(not a phase the probe knows\\)`), t);
    // The datagram form: each size is a phase, matched by its size.
    const d: FillMeasurement = { ...one, name: "dgram, 1 run", kind: "dgram", runs: [[{ kind: "dgram", size: 7872, kept: 3972, stopped: "budget" }, { kind: "dgram", size: 100, kept: 6790, stopped: "budget" }, { slabfrag: "dgram", stopped: "none", charged: 1 }]], asked: ["7872:4", "3776:8", "100:23"] };
    assert.match(judgeFill(d).join(), /dgram, 1 run, run 1: truncated: it ran dgram 7872, dgram 100 of dgram 7872, dgram 3776, dgram 100, and stopped at none$/);
    assert.deepEqual(judgeFill({ ...d, asked: ["7872:4", "100:23"] }), []);
    // A unit the service manager ended in failure fails the measurement by its result, though every run's frame came.
    assert.deepEqual(judgeFill({ ...one, ends: [{ said: {}, failed: ["oom-kill"] }] }), ["ordered, 1 run: the service manager ended a unit with 'oom-kill' (the kernel's OOM killer, at the unit's MemoryMax)"]);
    assert.deepEqual(judgeFill({ ...one, ends: [{ said: {}, failed: ["signal"] }] }), ["ordered, 1 run: the service manager ended a unit with 'signal' (a signal ended the program)"]);
    assert.deepEqual(judgeFill({ ...one, ends: [{ said: {} }] }), [], "results not read: the frame's checks stand alone");
    // Without the launcher too: a unit ended in failure fails the measurement, which has no bound to judge.
    const bare: FillMeasurement = { name: "msg, without the launcher", kind: "msg", count: 1, runs: [[]], worst: 0, counted: 91, fired: false, bound: undefined, ends: [{ said: {}, failed: ["oom-kill"] }] };
    assert.deepEqual(judgeFill(bare), ["msg, without the launcher: the service manager ended a unit with 'oom-kill' (the kernel's OOM killer, at the unit's MemoryMax)"]);
    assert.deepEqual(judgeFill({ ...bare, ends: [{ said: {}, failed: [] }] }), []);
    // A stop named as an inherited member of an object is not a stop the verdict knows by name: it is judged as truncated.
    assert.match(judgeFill({ ...one, runs: [[...head, { slabfrag: "ordered", stopped: "toString", charged: 1 }, ...kids]] }).join(), /^ordered, 1 run, run 1: truncated: .*, and stopped at toString$/);
  });

  void it("CAGE-24, fix round R4: a host whose net.core.wmem_max is over the value the uncharged figure was measured with, or unreadable, is refused by name", () => {
    assert.equal(WMEM_MAX_MEASURED, 4 * 2 ** 20);
    const runner = "212992\n";
    for (const v of ["4194304", "4194304\n", "212992\n", "0\n"]) {
      assert.deepEqual(judgeSocketBuffers(v, runner), [], JSON.stringify(v));
      assert.deepEqual(judgeSocketBuffers(runner, v), [], JSON.stringify(v));
    }
    for (const v of ["4194305\n", "16777216\n", "2147483647"]) {
      assert.match(judgeSocketBuffers(v, runner).join(), new RegExp(`net\\.core\\.wmem_max is ${v.trim()}, over the 4194304 the uncharged figure was measured with`), v);
      // A new socket starts at wmem_default, whatever wmem_max says.
      assert.match(judgeSocketBuffers("4194304\n", v).join(), new RegExp(`net\\.core\\.wmem_default is ${v.trim()}, over the 4194304`), v);
    }
    for (const v of ["absent", "", "-1", "1e9", " 4096", "4096\n\n", "9".repeat(16)]) {
      assert.match(judgeSocketBuffers(v, runner).join(), /the host's net\.core\.wmem_max could not be read/, JSON.stringify(v));
      assert.match(judgeSocketBuffers(runner, v).join(), /the host's net\.core\.wmem_default could not be read/, JSON.stringify(v));
    }
  });

  void it("CAGE-24, fix rounds R4 and R5: a host with a file system mounted below /usr, /usr not a directory, or a bound path that does not end inside /usr on its device, is refused by name: the inode term would not count what a run sees", () => {
    const line = (point: string): string => `29 1 252:1 / ${point} rw,relatime shared:1 - ext4 /dev/vda1 rw`;
    const table = [line("/"), "22 29 0:21 / /proc rw,nosuid - proc proc rw", line("/usr/local"), line("/usr/local/lib/x"), line("/boot")].join("\n") + "\n";
    const usr: UsrPath = { dir: true, real: "/usr", dev: "252:1" };
    const at = (real: string, dev = "252:1"): { real: string; dev: string } => ({ real, dev });
    const merged = { "/bin": at("/usr/bin"), "/sbin": at("/usr/sbin"), "/lib": at("/usr/lib"), "/lib32": "absent", "/lib64": at("/usr/lib64") } as const;
    assert.deepEqual(judgeUsrLayout(table, usr, merged), []);
    assert.deepEqual(judgeUsrLayout(table + line("/usr") + "\n", usr, merged), [], "/usr itself mounted is the file system statfs counts");
    for (const point of ["/usr/share", "/usr/lib/modules", "/usr/local\\040x"]) assert.match(judgeUsrLayout(table + line(point) + "\n", usr, merged).join(), /a file system is mounted below \/usr \(\/usr\/[^)]+\): a run sees inodes CAGE-24's inode term does not count/, point);
    for (const [l, t, said] of [["/bin", "not a link", "not a link"], ["/lib", at("/opt/lib"), "a link to /opt/lib on 252:1"], ["/lib64", at("/usr2/lib64"), "a link to /usr2/lib64 on 252:1"], ["/sbin", at("/usr"), "a link to /usr on 252:1"], ["/lib", at("/usr/lib", "7:0"), "a link to /usr/lib on 7:0"], ["/lib", at("/usr/local/lib"), "a link to /usr/local/lib on 252:1"], ["/lib32", at("/usr/local"), "a link to /usr/local on 252:1"], ["/lib64", "unresolved", "a link that does not resolve"]] as const) assert.match(judgeUsrLayout(table, usr, { ...merged, [l]: t }).join(), new RegExp(`^${l} is ${said.replace(/[./]/g, "\\$&")}, not a link into /usr on its device`), `${l} ${JSON.stringify(t)}`);
    for (const t of ["absent", "", "garbage\n"]) assert.match(judgeUsrLayout(t, usr, merged).join(), /the host's mount table could not be read/, JSON.stringify(t));
    // Fix round R5 (R5-3): /usr a link, with a file system mounted under its target, or unreadable.
    const moved = [line("/"), line("/data/usr/share")].join("\n") + "\n";
    for (const u of [{ dir: false, real: "/data/usr", dev: "252:1" }, "unreadable"] as const) assert.match(judgeUsrLayout(moved, u, merged).join(), /\/usr is not a directory \(it is a link, or cannot be read\)/, JSON.stringify(u));
  });

  void it("fix round R5: a link is followed to its end however many hops, and a mount point another file system covers is not read for its count", { skip: process.platform !== "linux" ? "links and devices as Linux has them" : false }, () => {
    const line = (point: string): string => `29 1 252:1 / ${point} rw,relatime shared:1 - ext4 /dev/vda1 rw`;
    const table = [line("/"), line("/boot")].join("\n") + "\n";
    // Two hops are followed to the end: /lib64 to a link inside /usr that leads out of it, and one that leads back in.
    const dir = mkdtempSync(join(tmpdir(), "clearseal-cage-links-"));
    try {
      mkdirSync(join(dir, "usr", "lib"), { recursive: true });
      mkdirSync(join(dir, "opt"));
      symlinkSync(join(dir, "opt"), join(dir, "usr", "out"));
      symlinkSync("usr/out", join(dir, "lib64"));
      symlinkSync("usr/lib", join(dir, "lib"));
      const out = linkEnd(join(dir, "lib64"));
      assert.ok(typeof out === "object" && out.real === join(dir, "opt"), JSON.stringify(out));
      const back = linkEnd(join(dir, "lib"));
      assert.ok(typeof back === "object" && back.real === join(dir, "usr", "lib"), JSON.stringify(back));
      assert.equal(linkEnd(join(dir, "usr")), "not a link");
      assert.equal(linkEnd(join(dir, "none")), "absent");
      symlinkSync("gone", join(dir, "dangling"));
      assert.equal(linkEnd(join(dir, "dangling")), "unresolved");
      const real = join(dir, "usr");
      const v = judgeUsrLayout(table, { dir: true, real, dev: back.dev }, { "/bin": "absent", "/sbin": "absent", "/lib": back, "/lib32": "absent", "/lib64": out });
      assert.equal(v.length, 1, v.join("; "));
      assert.match(v.join(), new RegExp(`^/lib64 is a link to ${join(dir, "opt").replace(/[./]/g, "\\$&")} on \\d+:\\d+, not a link into /usr`));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    // A mount point whose own device is not the line's (another mount covers it) is not read; the one that is, is.
    const root = devName(statSync("/", { bigint: true }).dev);
    const t = (dev: string, point = "/"): string => `29 1 ${dev} / ${point} rw - ext4 /dev/x rw\n`;
    const covered = root === "7:99" ? "7:98" : "7:99";
    assert.deepEqual(hostInodes(t(covered)).ext4, [{ dev: covered, unreadable: true }]);
    const read = hostInodes(t(root) + t(root, "/proc")).ext4;
    assert.equal(read.length, 1, JSON.stringify(read));
    assert.ok(read[0] !== undefined && !("unreadable" in read[0]) && read[0].dev === root && read[0].files > 0, JSON.stringify(read));
    assert.deepEqual(hostInodes("29 1 0:5 / /dev rw - devtmpfs udev rw\n").ext4, [], "no ext4 line, none counted (pinTerm refuses that)");
  });

  void it("CAGE-21: a run that shows fewer seccomp filters than systemd's and the launcher's, or no well-formed count, is refused without echoing it", () => {
    const min = SECCOMP_FILTERS_SYSTEMD + 1;
    assert.deepEqual(judgeFilters(String(min)), []);
    assert.deepEqual(judgeFilters(String(min + 3)), [], "more filters (the program's own) still show the launcher's");
    for (const n of [0, 1, SECCOMP_FILTERS_SYSTEMD]) assert.match(judgeFilters(String(n)).join(), new RegExp(`the run had ${String(n)} seccomp filters, not the ${String(min)} or more the launcher's makes`), String(n));
    const hostile = "9".repeat(5000);
    for (const bad of [undefined, null, min, "unreadable", "", "-1", "1.5", " 9", "9\n", "1000", hostile, `${String(min)}x`]) {
      assert.deepEqual(judgeFilters(bad), ["the run's read-back has no well-formed seccomp filter count"], JSON.stringify(bad)?.slice(0, 40));
    }
  });

  void it("CAGE-21: a run whose own lock attempt was not refused with the launcher's EPERM, or whose answer is not well formed, is refused without echoing it", () => {
    assert.deepEqual(judgeLock("EPERM"), []);
    for (const v of ["taken", "failed"]) assert.deepEqual(judgeLock(v), [`the run's lock attempt was ${v}, not refused with the launcher's EPERM`], v);
    const hostile = "EPERM".repeat(1000);
    for (const bad of [undefined, null, 1, "", "eperm", "EPERM ", " EPERM", "EPERM\n", "EACCES", hostile]) {
      assert.deepEqual(judgeLock(bad), ["the run's read-back has no well-formed lock answer"], JSON.stringify(bad)?.slice(0, 40));
    }
  });

  void it("runCaged's judges: a read-back that passes each passes all; a lock taken, too few filters, or a host namespace is each refused there", () => {
    assert.deepEqual(judgeRun(CAGED, 1000), []);
    assert.deepEqual(judgeRun({ ...CAGED, lock: "taken" }, 1000), ["the run's lock attempt was taken, not refused with the launcher's EPERM"]);
    assert.equal(judgeRun({ ...CAGED, seccompFilters: String(SECCOMP_FILTERS_SYSTEMD) }, 1000).length, 1);
    assert.equal(judgeRun({ ...CAGED, namespaces: { ...CAGED.namespaces, net: "host" } }, 1000).length > 0, true);
  });

  void it("CAGE-10: an installed interpreter that is absent or not the running node's bytes is refused", () => {
    assert.deepEqual(judgeInterpreter("ab12", "ab12"), []);
    assert.match(judgeInterpreter("ab12", "cd34").join(), /is absent or not the node running this client/);
    assert.match(judgeInterpreter("", "").join(), /is absent or not the node running this client/);
  });

  void describe("the exchange", () => {
    const dir = mkdtempSync(join(tmpdir(), "clearseal-cage-test-"));
    const path = process.platform === "win32" ? `\\\\.\\pipe\\clearseal-cage-test-${String(process.pid)}` : join(dir, "s.sock");
    let server: Server | undefined;
    const conns = new Set<Socket>();
    const stop = (): void => { server?.close(); for (const c of conns) c.destroy(); conns.clear(); };
    const serve = (onConn: (c: Socket) => void): Promise<void> =>
      new Promise((resolve) => {
        stop();
        server = createServer((c) => { conns.add(c); c.on("error", () => { /* the client destroys it */ }); onConn(c); c.resume(); });
        server.listen(path, resolve);
      });
    after(() => { stop(); rmSync(dir, { recursive: true, force: true }); });

    void it("the exchange answers what the run sent before it closed", async () => {
      await serve((c) => c.once("data", () => c.end("answer\n")));
      assert.equal((await exchange(path, "q")).toString(), "answer\n");
    });

    void it("CAGE-4: a run that sends more than the cap is refused and its connection destroyed", async () => {
      let closed = false;
      await serve((c) => { c.on("close", () => { closed = true; }); c.write(Buffer.alloc(4096, 1)); });
      await assert.rejects(exchange(path, "q", { capBytes: 1024, timeoutMs: 10_000 }), (e: unknown) => e instanceof CageRefusal && /sent more than 1024 bytes/.test(e.message));
      await new Promise((r) => setTimeout(r, 200));
      assert.ok(closed, "the connection was destroyed");
    });

    void it("CAGE-5: a run that does not finish within the timeout is refused and its connection destroyed", async () => {
      let closed = false;
      await serve((c) => { c.on("close", () => { closed = true; }); });
      const hung = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("the exchange was still waiting after 3 s")), 3000).unref());
      await assert.rejects(Promise.race([exchange(path, "q", { capBytes: 1024, timeoutMs: 300 }), hung]), (e: unknown) => e instanceof CageRefusal && /did not finish within 300 ms/.test(e.message));
      await new Promise((r) => setTimeout(r, 200));
      assert.ok(closed, "the connection was destroyed");
    });

    void it("a socket nobody listens on is a refusal naming the error", async () => {
      stop();
      server = undefined;
      await assert.rejects(exchange(process.platform === "win32" ? `${path}-nobody` : join(dir, "nobody.sock"), "q"), (e: unknown) => e instanceof CageRefusal && /refused the connection \((?:ENOENT|ECONNREFUSED)\)/.test(e.message));
    });
  });
});
