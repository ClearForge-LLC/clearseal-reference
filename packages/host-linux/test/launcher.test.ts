// CSR-WO-3005a: the cage's launcher (cage/launcher.c), without a service manager. The test builds the launcher and the
// probe helper with the host's C compiler, then runs the probe's `routes` as this unprivileged user three ways: plainly,
// with NoNewPrivs set by the probe itself and the launcher in front, and through the launcher without NoNewPrivs.
// Under the launcher each call and argument its filter denies gets the filter's errno, and every neighbour that must
// stay allowed is answered as it is without it; without the launcher each denied one succeeds or reaches the kernel's
// own code, so each denial is red-proofed against the same program. The cage itself, the launcher in the unit's
// ExecStart, is cage-real.test.ts (the CI `cage` job only). Linux on x86-64 only, as the launcher is.
//
// No call here may reach the kernel's module loader on a developer's or a build host. Every socket and pair of a
// family other than AF_UNIX, and the bridging and VLAN ioctls, caged and uncaged halves alike, run only where
// CLEARSEAL_MODULE_CALLS=1 and GITHUB_ACTIONS=true (both, so one exported variable on a developer's host is not
// enough): ci.yml's Linux test job, on a disposable runner, where this file's tests must all run.
// Elsewhere the probe's `routes-local` leaves them out, and their test is a declared skip.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { after, before, describe, it } from "node:test";

import { judgeReadBack } from "./cage/client.ts";
import { ROUTES } from "./cage/program.ts";

const SKIP = process.platform === "linux" && process.arch === "x64" ? false : "not run: the cage's launcher is for Linux on x86-64 only";
/** The tests whose calls can ask the kernel for a module: CI's runners only. */
const ON_CI = SKIP !== false ? SKIP : process.env["CLEARSEAL_MODULE_CALLS"] === "1" && process.env["GITHUB_ACTIONS"] === "true" ? false : "not run: these calls can make the kernel load a module, so they run on CI's runners only";
const CAGE = join(import.meta.dirname, "..", "cage");
const TEST_CAGE = join(import.meta.dirname, "cage");
/** The probe's `routes` keys that must be answered the same with the launcher in front as without it. */
const NEIGHBOURS = ["getfl", "setfd", "getlk", "ofd_getlk", "socket_unix", "sndbuf", "attach_other_level", "pair_unix", "prctl_other", "getlease", "getdeleg", "getxattr", "listxattr", "madvise", "get_mempolicy", "fionread", "getown", "getsig", "fiogetown"];
/** Neighbours whose own answer is the kernel's refusal, the same both ways: an option at another level; a name unset. */
const REFUSED_NEIGHBOURS = ["attach_other_level", "getxattr"];
/** Keys that are no route and no neighbour: what the probe reports about itself. */
const OTHER = ["reuseport_on", "x32", "i386", "x32_boundary", "seccomp_filters", "env"];
/** The keys of `routes` that `routes-local` leaves out: its calls of families other than AF_UNIX. */
const FAMILY_ROUTES = ["pair_inet", "pair_inet_high"];
/** The probe's socket(2) keys: denied by the launcher, as the unit's address-family filter denies them too. */
const SOCKET = { socket_inet: ["EAFNOSUPPORT", ["ok"]], socket_inet_high: ["EAFNOSUPPORT", ["ok"]], socket_netlink: ["EAFNOSUPPORT", ["ok"]] } as const;
/** The probe's `caged` keys, run under the launcher only (and on CI's runners only): without it each would ask the
 *  kernel to load a module (the bridging and VLAN ioctls, a vsock socket; and since fix round R2 the encryption-key
 *  ioctl, whose file-system code may ask for a crypto module). Each answer must be the filter's;
 *  cage-real.test.ts measures the loads. */
const CAGED_ONLY: Readonly<Record<string, string>> = { ioctl_gifbr: "EPERM", ioctl_sifbr: "EPERM", ioctl_braddbr: "EPERM", ioctl_brdelbr: "EPERM", ioctl_braddif: "EPERM", ioctl_brdelif: "EPERM", ioctl_gifvlan: "EPERM", ioctl_sifvlan: "EPERM", ioctl_gifvlan_high: "EPERM", ioctl_add_key: "EPERM", socket_vsock: "EAFNOSUPPORT", pair_vsock: "EAFNOSUPPORT" };

void describe("CSR-WO-3005a: the cage's launcher, an argument-checking filter in front of the program", () => {
  let dir = "";
  let launcher = "";
  let probe = "";
  before(() => {
    if (SKIP === false) {
      dir = mkdtempSync(join(tmpdir(), "clearseal-launcher-"));
      launcher = join(dir, "launcher");
      probe = join(dir, "probe");
      for (const [out, src] of [[launcher, join(CAGE, "launcher.c")], [probe, join(TEST_CAGE, "probe.c")]] as const) execFileSync("cc", ["-O2", "-Wall", "-Wextra", "-Werror", "-o", out, src], { encoding: "utf8", timeout: 60_000 });
    }
  });
  after(() => { if (dir !== "") rmSync(dir, { recursive: true, force: true }); });

  /** The probe's `routes` answer, run as `argv` with a planted environment. */
  const routes = (argv: string[]): Record<string, unknown> => {
    const x = spawnSync(argv[0] ?? "", argv.slice(1), { encoding: "utf8", timeout: 10_000, env: { PATH: "/usr/bin:/bin", CLEARSEAL_LAUNCHER_CANARY: "planted" } });
    assert.equal(x.status, 0, `${argv.join(" ")} exited ${String(x.status)} (${String(x.signal)}): ${x.stderr}`);
    return JSON.parse(x.stdout.trim()) as Record<string, unknown>;
  };

  /** The routes run both ways (`op` is `routes` or `routes-local`), every key judged: each denied one against its
   *  past values, each neighbour the same both ways. */
  const judgeRoutes = (t: { diagnostic: (m: string) => void }, op: string, denied: Record<string, readonly [string, readonly string[]]>): [Record<string, unknown>, Record<string, unknown>] => {
    const open = routes([probe, op]);
    const caged = routes([probe, "nnp", launcher, probe, op]);
    t.diagnostic(`without the launcher: ${JSON.stringify(open)}`);
    t.diagnostic(`with it: ${JSON.stringify(caged)}`);
    assert.deepEqual(Object.keys(caged).sort(), [...Object.keys(denied), ...NEIGHBOURS, ...OTHER].sort(), "every key the probe answers is judged here");
    for (const [k, [errno, past]] of Object.entries(denied)) {
      assert.equal(caged[k], errno, `${k} under the launcher`);
      assert.ok(past.includes(String(open[k])), `${k} without the launcher reached the kernel's code (${past.join(" or ")}), so its ${errno} is the filter's: ${String(open[k])}`);
    }
    for (const k of NEIGHBOURS) assert.equal(caged[k], open[k], `${k} is answered the same with the launcher in front`);
    for (const k of NEIGHBOURS.filter((n) => !REFUSED_NEIGHBOURS.includes(n))) assert.equal(caged[k], "ok", `${k} works under the launcher`);
    return [open, caged];
  };

  void it("under the launcher each call and argument its filter denies gets its errno, high bits in a 32-bit argument included; without it each succeeds or reaches the kernel's code; every neighbour is answered the same", { skip: SKIP }, (t) => {
    const local = Object.fromEntries(Object.entries(ROUTES).filter(([k]) => !FAMILY_ROUTES.includes(k)));
    const [open, caged] = judgeRoutes(t, "routes-local", local);
    // With no inet socket the reuseport filter goes on the AF_UNIX one, where the kernel compiles it and refuses it.
    assert.deepEqual([open["reuseport_on"], open["reuseport_cbpf"], caged["reuseport_on"]], ["unix", "EINVAL", "unix"]);
  });

  void it("on CI's runners only: the socket families other than AF_UNIX, both ways, and under the launcher the bridging and VLAN ioctls and a vsock socket (each would ask the kernel for a module)", { skip: ON_CI }, (t) => {
    const [open, caged] = judgeRoutes(t, "routes", { ...ROUTES, ...SOCKET });
    // Without the launcher the reuseport filter attaches on an inet socket; under it the inet socket is refused first.
    assert.deepEqual([open["reuseport_on"], open["reuseport_cbpf"], caged["reuseport_on"]], ["inet", "ok", "unix"]);
    const only = routes([probe, "nnp", launcher, probe, "caged"]);
    t.diagnostic(`the caged-only calls, with it: ${JSON.stringify(only)}`);
    assert.deepEqual(only, CAGED_ONLY);
  });

  void it("the x32 and i386 entry points, the lowest x32 number included, kill the process under the launcher, and not without it", { skip: SKIP }, (t) => {
    const open = routes([probe, "routes-local"]);
    const caged = routes([probe, "nnp", launcher, probe, "routes-local"]);
    t.diagnostic(`without the launcher: x32 ${String(open["x32"])}, i386 ${String(open["i386"])}`);
    // x32_boundary is the lowest x32 number itself, read(2)'s, which a filter comparing past it would let through.
    assert.deepEqual([caged["x32"], caged["i386"], caged["x32_boundary"]], ["signal SYS", "signal SYS", "signal SYS"]);
    assert.ok(open["x32"] !== "signal SYS" && open["i386"] !== "signal SYS" && open["x32_boundary"] !== "signal SYS", "without the launcher no entry point is killed by a filter");
    // The kill is the whole process's: called by a second thread, the call ends the process, not that thread alone.
    const threads = [routes([probe, "threads"]), routes([probe, "nnp", launcher, probe, "threads"])];
    t.diagnostic(`two threads, without and with the launcher: ${JSON.stringify(threads)}`);
    assert.deepEqual(threads[1], { x32_thread: "signal SYS", i386_thread: "signal SYS" });
    assert.ok(threads[0]?.["x32_thread"] !== "signal SYS" && threads[0]?.["i386_thread"] === "ran", "without it the process outlives the call");
  });

  void it("the program runs with an empty environment, under exactly one filter more than it had", { skip: SKIP }, () => {
    const open = routes([probe, "nnp", probe, "routes-local"]);
    const caged = routes([probe, "nnp", launcher, probe, "routes-local"]);
    assert.ok(Number(open["env"]) >= 2, `the planted environment reaches the program without the launcher: ${String(open["env"])}`);
    assert.equal(caged["env"], 0, "the launcher runs the program with no environment at all");
    assert.equal(caged["seccomp_filters"], Number(open["seccomp_filters"]) + 1, "the launcher installs one filter");
  });

  void it("the launcher refuses, and runs nothing, without NoNewPrivs, without a program, when its filter cannot be installed, or when the program cannot be run", { skip: SKIP }, () => {
    const marker = join(dir, "ran");
    const run = (argv: string[]): { status: number | null; stdout: string; stderr: string } => spawnSync(argv[0] ?? "", argv.slice(1), { encoding: "utf8", timeout: 10_000 });
    const noNnp = run([launcher, "/usr/bin/touch", marker]);
    assert.deepEqual([noNnp.status, noNnp.stdout, noNnp.stderr], [65, "", "clearseal-cage launcher: NoNewPrivs is not set\n"]);
    assert.throws(() => readFileSync(marker), /ENOENT/, "the program did not run");
    const none = run([probe, "nnp", launcher]);
    assert.deepEqual([none.status, none.stdout, none.stderr], [64, "", "clearseal-cage launcher: no program to run\n"]);
    const gone = run([probe, "nnp", launcher, join(dir, "absent")]);
    assert.deepEqual([gone.status, gone.stdout, gone.stderr], [67, "", "clearseal-cage launcher: the program could not be run\n"]);
    // A launcher run under the launcher: the outer filter denies the inner one's install, which refuses (66).
    const nested = run([probe, "nnp", launcher, launcher, "/usr/bin/touch", marker]);
    assert.deepEqual([nested.status, nested.stdout, nested.stderr], [66, "", "clearseal-cage launcher: the filter could not be installed\n"]);
    assert.throws(() => readFileSync(marker), /ENOENT/, "the program did not run");
    // And the same program with NoNewPrivs does run: the refusal above is the launcher's.
    assert.equal(run([probe, "nnp", launcher, "/usr/bin/touch", marker]).status, 0);
    assert.equal(readFileSync(marker, "utf8"), "");
  });

  void it("the launcher builds with a C library whose kernel headers do not name setxattrat, and its filter is the same", { skip: SKIP }, () => {
    // The kernel headers included first, the number taken away, then the launcher: its own fallback must name it.
    const dump = (pre: string): string => {
      const src = join(dir, "old-headers.c");
      writeFileSync(src, `${pre}#define main launcher_main\n#include ${JSON.stringify(join(CAGE, "launcher.c"))}\n#undef main\nint main(void) { for (size_t i = 0; i < sizeof FILTER / sizeof FILTER[0]; i++) printf("%u %u %u %u\\n", FILTER[i].code, FILTER[i].jt, FILTER[i].jf, FILTER[i].k); return 0; }\n`);
      execFileSync("cc", ["-O2", "-Wall", "-Wextra", "-Werror", "-Wno-unused-function", "-o", join(dir, "old-headers"), src], { encoding: "utf8", timeout: 60_000 });
      return execFileSync(join(dir, "old-headers"), { encoding: "utf8" });
    };
    const old = dump("#include <sys/syscall.h>\n#undef __NR_setxattrat\n#undef SYS_setxattrat\n#ifdef __NR_setxattrat\n#error still named\n#endif\n");
    assert.equal(old, dump(""), "the filter built without the header's number is the filter built with it");
  });

  void it("Node starts under the launcher, runs the cage's program and reads back the launcher's filter and its refusal of a lock", { skip: SKIP }, () => {
    const program = join(TEST_CAGE, "program.ts");
    const hostNs = Object.fromEntries(["net", "mnt", "pid", "user", "ipc", "uts", "cgroup"].map((k) => [k, "host"]));
    const ask = (argv: string[]): { readBack: Record<string, unknown>; report: Record<string, unknown> } => {
      const x = spawnSync(argv[0] ?? "", argv.slice(1), { encoding: "utf8", timeout: 20_000, env: {}, input: `${JSON.stringify({ op: "spin", hostNs, ms: 10 })}\n` });
      assert.equal(x.status, 0, `${argv.join(" ")}: ${String(x.status)} ${x.stderr.slice(0, 400)}`);
      const frame = JSON.parse(x.stdout) as { done: boolean; readBack: Record<string, unknown>; report: Record<string, unknown> };
      assert.equal(frame.done, true);
      return frame;
    };
    const plain = ask([probe, "nnp", process.execPath, program]);
    const caged = ask([probe, "nnp", launcher, process.execPath, program]);
    assert.ok(Number(caged.report["spun"]) > 0, "the program ran");
    assert.deepEqual([caged.readBack["noNewPrivs"], caged.readBack["seccomp"]], ["1", "2"]);
    assert.equal(Number(caged.readBack["seccompFilters"]), Number(plain.readBack["seccompFilters"]) + 1, "the program's read-back counts the launcher's filter");
    assert.ok(!judgeReadBack(caged.readBack as never, -1).includes("the run's read-back is not well formed"), "the read-back with its new field is still well formed");
    // The program's own lock attempt: refused with the launcher's EPERM, and taken without it (CAGE-21's second part).
    assert.deepEqual([caged.readBack["lock"], plain.readBack["lock"]], ["EPERM", "taken"]);
  });
});
