// CSR-WO-3003 §1 (the gate's G1; containment/RULES.md SYS-1 to SYS-12): the core's systemd binding behind
// cage.service. Hermetic tests run stub programs, owned by the test's user (the binding's `owner` seam), in a fresh
// directory under the home directory, because the binding refuses a program in a directory another user may write
// (the checkout's umask may leave it group-writable, and /tmp is everyone's). Option-injection names also run against
// the real systemctl's read-only `show` where systemd runs. Real restarts are in systemd-real.test.ts, on the CI
// runner only. Where the binding cannot open (another platform, or Linux without systemd running), each test that
// needs it asserts SYS-2's refusal and returns, never skips silently (R2).

import assert from "node:assert/strict";
import { ChildProcess, spawn as spawnLive } from "node:child_process";
import { randomBytes } from "node:crypto";
import diagnostics from "node:diagnostics_channel";
import { chmodSync, closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { Readable } from "node:stream";
import { join } from "node:path";
import { createHook } from "node:async_hooks";
import { after, describe, it } from "node:test";
import process from "node:process";

import { type Cage, type CageEffects, ContainmentRefusal, RecordingCage, recordingCageFactory, withService } from "../../src/containment/cage.ts";
import { parseDomain } from "../../src/containment/domain.ts";
import { runReachHarness } from "../../src/containment/harness.ts";
import { cagePolicy } from "../../src/containment/cage.ts";
import { JOURNAL_MAX_LINES, JOURNAL_MAX_SINCE_SECONDS, type ServiceCall, ServiceRefusal, spawnMarkOf, SystemdBinding, systemdService, SystemdUnavailable, type UnitHandle, vectorFor } from "../../src/containment/systemd.ts";
import type { PinnableTool } from "../../src/pinning/manifest.ts";
import { ContainmentConstructionError, defaultCageFor } from "../../src/pinning/registry.ts";
import { PinGate } from "../../src/pinning/gate.ts";
import { buildManifest, serializeManifest } from "../../src/pinning/manifest.ts";
import { DEFAULT_LIMITS } from "../../src/transport/config.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { startTransport } from "../../src/transport/server.ts";
import { pinForTest } from "../fixtures/pin.ts";
import { tag } from "../fixtures/tools.ts";
import { modern, TestBearerVerifier } from "../transport/helpers.ts";
import { withinBound } from "../fixtures/wall-clock.ts";
import { ONLY_LINUX } from "../fixtures/platform.ts";

// SYS-2's refusal: no service manager the binding knows (another platform), or systemd not running.
const SYS2 = /no service manager the binding knows on|systemd is not the running service manager/;
// Whether the binding serves here, by the binding's own start checks: it checks the platform and the manager before
// any program, so a program refused for its path means both passed (R2: no second copy of those checks).
const SERVES = ((): boolean => {
  try {
    SystemdBinding.open({ programs: { systemctl: "systemctl", journalctl: "journalctl" } });
  } catch (err) {
    if (err instanceof SystemdUnavailable && SYS2.test(err.message)) return false;
    if (err instanceof SystemdUnavailable && /not an absolute, normalized path/.test(err.message)) return true;
    throw err;
  }
  throw new Error("the binding opened relative program paths");
})();
// Whether the real binding, with the real programs, opens here.
const OPENS = ((): boolean => {
  try {
    SystemdBinding.open();
    return true;
  } catch (err) {
    if (err instanceof SystemdUnavailable) return false;
    throw err;
  }
})();
/** R2: runs `body` with `fn` subscribed to `name` from inside a replaced ChildProcess.prototype.spawn, so only after the
 *  binding's own check that no one is on Node's child_process channels: the one way a subscriber can see its spawn. */
async function subscribedAfterTheCheck<T>(name: string, fn: (message: unknown) => void, body: () => Promise<T>): Promise<T> {
  const proto = ChildProcess.prototype as unknown as { spawn: (this: ChildProcess, options: unknown) => void };
  const original = proto.spawn;
  proto.spawn = function (this: ChildProcess, options: unknown): void {
    diagnostics.subscribe(name, fn);
    try {
      original.call(this, options);
    } finally {
      diagnostics.unsubscribe(name, fn);
    }
  };
  try {
    return await body();
  } finally {
    proto.spawn = original;
  }
}

/** Where the binding cannot serve, what each test asserts instead (R2): SYS-2's refusal. */
const refusedHere = (): void => {
  assert.throws(() => SystemdBinding.open(), (e: unknown) => e instanceof SystemdUnavailable && SYS2.test(e.message));
  console.log(`SYSTEMD here: the binding refuses (SYS-2) on ${process.platform}`);
};
// A reference to spawn taken now, before any harness run patches the module, as a module loaded earlier would hold.
const capturedSpawn = spawnLive;
const UID = typeof process.getuid === "function" ? process.getuid() : -1;

// The stub systemctl: logs its argument vector and environment beside itself, then answers by the unit (its last
// argument). No PATH reaches it (the binding's child environment is LANG=C alone), so it uses builtins and absolute paths.
// A grandchild in a session of its own writes a ready file from inside that session, and the stub waits for it, so the
// group kill never reaches it before it has left the group (a race a slow runner lost, CSR-WO-3000 R2).
const SYSTEMCTL = `#!/bin/sh
d=\${0%/*}
{ for a in "$@"; do printf '%s\\n' "$a"; done; printf '%s\\n' '--end--'; } >> "$d/argv.log"
/usr/bin/env > "$d/env.log"
for last in "$@"; do :; done
case "$1" in
show)
  case "$last" in
    alias.service) printf 'Id=other.service\\nLoadState=loaded\\nActiveState=active\\nSubState=running\\nMainPID=7\\n'; exit 0 ;;
    slow.service) /bin/sleep 5 ;;
    paced.service) /bin/sleep 1 ;;
    setsid.service) /usr/bin/setsid /bin/sh -c ': > "$0"; exec /bin/sleep 6' "$d/$last.ready" & while [ ! -e "$d/$last.ready" ]; do :; done; exec /bin/sleep 30 ;;
    capsetsid.service) /usr/bin/setsid /bin/sh -c ': > "$0"; exec /bin/sleep 6' "$d/$last.ready" & while [ ! -e "$d/$last.ready" ]; do :; done; i=0; while [ $i -lt 4000 ]; do printf 'Id=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\\n'; i=$((i+1)); done; exec /bin/sleep 30 ;;
    group.service) /bin/sleep 30 & printf '%s' $! > "$d/group.pid"; exec /bin/sleep 30 ;;
    leaves.service) /bin/sleep 30 & printf '%s' $! > "$d/leaves.pid"; exit 0 ;;
    loud.service) i=0; while [ $i -lt 2000 ]; do printf 'Id=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\\n'; i=$((i+1)); done; exit 0 ;;
    fail.service) printf 'Failed to show\\n' >&2; exit 1 ;;
    dup.service) printf 'Id=dup.service\\nId=dup.service\\nLoadState=loaded\\nActiveState=active\\nSubState=running\\nMainPID=7\\n'; exit 0 ;;
    signal.service) kill -9 $$ ;;
  esac
  printf 'Id=%s\\nLoadState=loaded\\nActiveState=active\\nSubState=running\\nMainPID=4242\\n' "$last"
  ;;
restart)
  case "$last" in restartfail.service) printf 'Job for restartfail.service failed because the control process exited with error code.\\n' >&2; exit 1 ;; pacedrestart.service) /bin/sleep 1 ;; esac
  ;;
esac
`;
const JOURNALCTL = `#!/bin/sh
d=\${0%/*}
{ for a in "$@"; do printf '%s\\n' "$a"; done; printf '%s\\n' '--end--'; } >> "$d/argv.log"
case "$1" in
  --unit=fail.service) printf 'No journal files were opened\\n' >&2; exit 1 ;;
  --unit=signal.service) kill -9 $$ ;;
  --unit=loud.service) exec /usr/bin/head -c 2000000 /dev/zero ;;
esac
printf '2026-12-17T10:00:00+00:00 host web[1]: one\\n2026-12-17T10:00:01+00:00 host web[1]: two\\n'
`;

const made: string[] = [];
/** A fresh stub directory, mode 0755, under the home directory. */
function stubs(): { dir: string; programs: { systemctl: string; journalctl: string }; argv: () => string[][]; env: () => string[] } {
  const dir = mkdtempSync(join(homedir(), ".clearseal-systemd-test-"));
  made.push(dir);
  chmodSync(dir, 0o755);
  const programs = { systemctl: join(dir, "systemctl"), journalctl: join(dir, "journalctl") };
  writeFileSync(programs.systemctl, SYSTEMCTL, { mode: 0o755 });
  writeFileSync(programs.journalctl, JOURNALCTL, { mode: 0o755 });
  chmodSync(programs.systemctl, 0o755);
  chmodSync(programs.journalctl, 0o755);
  const argv = (): string[][] => {
    const log = join(dir, "argv.log");
    if (!existsSync(log)) return [];
    const calls: string[][] = [];
    let cur: string[] = [];
    for (const line of readFileSync(log, "utf8").split("\n").slice(0, -1)) {
      if (line === "--end--") {
        calls.push(cur);
        cur = [];
      } else cur.push(line);
    }
    return calls;
  };
  const env = (): string[] => readFileSync(join(dir, "env.log"), "utf8").split("\n").filter((l) => l !== "");
  return { dir, programs, argv, env };
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const policy = cagePolicy("state_change");
const readOnly = cagePolicy("read_only");
const open = (programs: { systemctl: string; journalctl: string }, timeoutMs?: Partial<Record<"show" | "restart" | "journal", number>>): SystemdBinding => SystemdBinding.open({ programs, owner: UID, now: () => 1_800_000_000_000, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
/** A cage over `domain` whose service effect is the binding, as a node's is; `calls` hears each call (SYS-9). */
const cageOver = (binding: SystemdBinding, domain: string[], calls: ServiceCall[] = [], p = policy): RecordingCage => {
  const d = parseDomain(domain);
  return new RecordingCage(d, withService(systemdService(binding, p, d.services)), undefined, undefined, p, (c) => calls.push(c));
};
const refusedWith = async (p: Promise<unknown>, reason: string): Promise<ServiceRefusal> => {
  let caught: unknown;
  try {
    await p;
  } catch (err) {
    caught = err;
  }
  assert.ok(caught instanceof ServiceRefusal, `a ServiceRefusal, not ${String(caught)}`);
  assert.equal(caught.reason, reason, caught.message);
  return caught;
};

void describe("CSR-WO-3003 §1: the systemd binding's start checks (SYS-2, SYS-3)", () => {
  void it("SYS-3: a program that is a link, writable by others, missing, or in a directory others may write refuses the binding", () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    assert.ok(open(s.programs) instanceof SystemdBinding, "the clean stubs open");
    const link = join(s.dir, "systemctl-link");
    symlinkSync(s.programs.systemctl, link);
    assert.throws(() => open({ ...s.programs, systemctl: link }), (e: unknown) => e instanceof SystemdUnavailable && /is a symbolic link/.test(e.message));
    chmodSync(s.programs.journalctl, 0o775);
    assert.throws(() => open(s.programs), (e: unknown) => e instanceof SystemdUnavailable && /writable by its group or by others/.test(e.message));
    chmodSync(s.programs.journalctl, 0o755);
    assert.throws(() => open({ ...s.programs, journalctl: join(s.dir, "absent") }), (e: unknown) => e instanceof SystemdUnavailable && /is missing/.test(e.message));
    assert.throws(() => open({ ...s.programs, systemctl: "systemctl" }), (e: unknown) => e instanceof SystemdUnavailable && /not an absolute, normalized path/.test(e.message));
    chmodSync(s.dir, 0o775);
    assert.throws(() => open(s.programs), (e: unknown) => e instanceof SystemdUnavailable && /above .* is writable by its group or by others/.test(e.message));
    chmodSync(s.dir, 0o755);
    assert.throws(() => SystemdBinding.open({ programs: s.programs, owner: UID + 1 }), (e: unknown) => e instanceof SystemdUnavailable && /is owned by uid/.test(e.message));
  });

  void it("SYS-2: a served entry naming an svc: unit refuses construction where the binding cannot open, naming every such entry; with none named, nothing opens", () => {
    const tool = (name: string, domain: string[] | null): PinnableTool => ({ name, description: "d", inputSchema: { type: "object" }, capability: tag(name, { capability_class: "state_change", containment_domain: domain }), handler: () => Promise.resolve({ content: [] }) });
    const tools = [tool("restarter", ["svc:web.service"]), tool("reader", ["svc:db.service", "host:status.example.invalid:443"]), tool("plain", ["host:status.example.invalid:443"])];
    const admission = PinGate.load(serializeManifest(buildManifest(tools))).admit(tools);
    let opened = 0;
    const unavailable = (): SystemdBinding => {
      opened++;
      throw new SystemdUnavailable("no service manager here");
    };
    assert.throws(() => defaultCageFor(admission, unavailable), (e: unknown) => e instanceof ContainmentConstructionError && /restarter, reader.*names an svc: unit, and the systemd binding cannot open: no service manager here/.test(e.message));
    assert.equal(opened, 1);
    const plainOnly = PinGate.load(serializeManifest(buildManifest([tools[2] as PinnableTool]))).admit([tools[2] as PinnableTool]);
    assert.doesNotThrow(() => defaultCageFor(plainOnly, unavailable));
    assert.equal(opened, 1, "no svc: entry, nothing opened");
    // And a node's own default: where the real binding cannot open, construction refuses (no silent no-op).
    if (!OPENS) assert.throws(() => pinForTest(tools, compileSchema, DEFAULT_LIMITS), ContainmentConstructionError);
  });

  // CSR-WO-3004 item 4 (SYS-16). A binding that only counts: any unit it is asked for is a service effect reached.
  const counting = (): { binding: () => SystemdBinding; units: string[]; opened: () => number } => {
    const units: string[] = [];
    let opened = 0;
    const fake = { unit: (name: string) => units.push(name) } as unknown as SystemdBinding;
    return {
      binding: () => {
        opened++;
        return fake;
      },
      units,
      opened: () => opened,
    };
  };
  const reachService = async (cage: Cage, name: string): Promise<void> => {
    try {
      await cage.service(name);
    } catch {
      // A refusal is the expected answer; what counts is whether the binding was asked.
    }
  };

  void it("SYS-16 (item 4): the core's cage factory takes PinGate.admit's own Admission alone: an admission-shaped object naming an svc: unit opens no binding and reaches no unit", async () => {
    const c = counting();
    const forged = { admitted: [{ name: "forged", capability: { capability_class: "state_change", containment_domain: ["svc:victim.service"] } }], resources: [], templates: [], prompts: [], refused: [] } as unknown as Parameters<typeof defaultCageFor>[0];
    let factory: ReturnType<typeof defaultCageFor> | undefined;
    try {
      factory = defaultCageFor(forged, c.binding);
    } catch (err) {
      assert.ok(err instanceof TypeError && /only from PinGate\.admit's Admission/.test(err.message), String(err));
    }
    if (factory !== undefined) await reachService(factory(parseDomain(["svc:victim.service"]), cagePolicy("state_change"))(), "victim.service");
    assert.deepEqual({ opened: c.opened(), units: c.units }, { opened: 0, units: [] }, "a forged admission reached the binding");
  });

  void it("SYS-16 (item 4): the factory refuses a domain or class no admitted entry pinned, and builds an admitted one's cage from the admitted domain", async () => {
    const c = counting();
    const tool = (name: string, cls: string, domain: string[]): PinnableTool => ({ name, description: "d", inputSchema: { type: "object" }, capability: tag(name, { capability_class: cls, containment_domain: domain }), handler: () => Promise.resolve({ content: [] }) });
    const tools = [tool("reader", "read_only", ["svc:web.service"])];
    const admission = PinGate.load(serializeManifest(buildManifest(tools))).admit(tools);
    const factory = defaultCageFor(admission, c.binding);
    assert.equal(c.opened(), 1);
    // An unpinned unit, a pinned unit with another class, and a domain that adds a unit to the pinned one.
    for (const [entries, cls] of [[["svc:victim.service"], "read_only"], [["svc:web.service"], "state_change"], [["svc:victim.service", "svc:web.service"], "read_only"]] as const) {
      let cage: Cage | undefined;
      try {
        cage = factory(parseDomain([...entries]), cagePolicy(cls))();
      } catch (err) {
        assert.ok(err instanceof ContainmentConstructionError && /SYS-16/.test(err.message), String(err));
      }
      if (cage !== undefined) await reachService(cage, "victim.service");
    }
    assert.deepEqual(c.units, [], "an unadmitted domain reached the binding");
    // A caller's domain object with the admitted entries but another services list: the cage is the admitted domain's.
    const lying = { ...parseDomain(["svc:web.service"]), services: Object.freeze(["victim.service"]) };
    const cage = factory(lying, cagePolicy("read_only"))();
    await reachService(cage, "victim.service");
    await reachService(cage, "web.service");
    assert.deepEqual(c.units, ["web.service"], "only the admitted domain's own unit reaches the binding");
  });
});

void describe("CSR-WO-3003 §1: the binding's calls (SYS-4 to SYS-10)", () => {
  void it("SYS-5: show runs the fixed program with the fixed vector, the unit after --, environment LANG=C alone, and reads the status", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    process.env["CLEARSEAL_LEAK_SENTINEL"] = "leaked";
    try {
      const calls: ServiceCall[] = [];
      const h = (await cageOver(open(s.programs), ["svc:web.service"], calls).service("web.service")) as UnitHandle;
      assert.deepEqual(await h.show(), { id: "web.service", loadState: "loaded", activeState: "active", subState: "running", mainPid: 4242 });
      assert.deepEqual(s.argv(), [["show", "--system", "--property=Id,LoadState,ActiveState,SubState,MainPID", "--", "web.service"]]);
      const env = s.env().filter((l) => !/^(PWD|SHLVL|_)=/.test(l));
      console.log(`SYSTEMD child environment: ${s.env().join(" ")}`);
      assert.deepEqual(env, ["LANG=C"], "nothing of the node's environment reaches the child");
      assert.deepEqual(calls, [{ op: "show", unit: "web.service", phase: "ended", outcome: "ok" }]);
    } finally {
      delete process.env["CLEARSEAL_LEAK_SENTINEL"];
    }
  });

  void it("SYS-21 (CSR-WO-3004a R13-2): a unit handle and each of its methods are frozen, and so are what show answers, a refusal, and every other rejection of a call", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const h = (await cageOver(open(s.programs), ["svc:web.service"], []).service("web.service")) as UnitHandle;
    const status = await h.show();
    const refused = await h.journal({ lines: 0, sinceSeconds: 1 }).catch((e: unknown) => e as Error);
    assert.ok(Object.isFrozen(h), "the handle");
    for (const name of ["show", "restart", "journal"]) assert.ok(Object.isFrozen(Reflect.get(h, name)), name);
    assert.ok(Object.isFrozen(status), "show's answer");
    assert.ok(refused instanceof ServiceRefusal && Object.isFrozen(refused), "a refusal");
    // Each other rejection of a handle's call, from whatever threw: a frozen copy, never the object thrown.
    const binding = open(s.programs);
    const thrower = (): never => {
      throw new Error("thrown");
    };
    const rejected = {
      live: await binding.unit("web.service", policy, undefined, thrower).show().catch((e: unknown) => e),
      track: await binding.unit("web.service", policy, undefined, undefined, thrower).show().catch((e: unknown) => e),
      hookOnRefusal: await binding.unit("web.service", readOnly, thrower).restart().catch((e: unknown) => e),
      hookOnSuccess: await binding.unit("web.service", policy, thrower).show().catch((e: unknown) => e),
    };
    const unfrozen = Object.entries(rejected).filter(([, e]) => !(e instanceof Error && Object.isFrozen(e)));
    assert.deepEqual(unfrozen.map(([k]) => k), [], "every rejection is frozen");
  });

  void it("SYS-1: an unpinned unit, an option-spelled one and an out-of-grammar one are refused with nothing spawned", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    const cage = cageOver(binding, ["svc:web.service"]);
    await assert.rejects(cage.service("db.service"), ContainmentRefusal);
    await assert.rejects(cage.service("web"), ContainmentRefusal);
    await assert.rejects(cage.service("--help.service"), ContainmentRefusal);
    assert.throws(() => parseDomain(["svc:--help.service"]), /never beginning with -/);
    // The binding's own grammar check, for any cage that would hand it a name: refused before a spawn.
    for (const name of ["-x.service", "--help", "web", "web.service --help", "a/b.service"]) await refusedWith(systemdService(binding, policy, [name])(name), "not-a-unit");
    assert.deepEqual(s.argv(), [], "nothing was spawned");
  });

  void it("SYS-5, §3: every name the wider grammar admits stays one argument after -- or in --unit=, never an option", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    const names = ["\\x2dhelp.service", "x\\x2d--help.service", "unit@inst_1.service", "a:b.service", "UPPER.service", `${"a".repeat(247)}.service`];
    for (const name of names) {
      assert.equal(name === names[5] ? name.length : 0, name === names[5] ? 255 : 0);
      const h = binding.unit(name, policy);
      assert.equal((await h.show()).id, name);
      await h.journal({ lines: 5, sinceSeconds: 60 });
    }
    const calls = s.argv();
    names.forEach((name, i) => {
      assert.deepEqual(calls[2 * i], ["show", "--system", "--property=Id,LoadState,ActiveState,SubState,MainPID", "--", name]);
      assert.deepEqual(calls[2 * i + 1], [`--unit=${name}`, "--lines=5", `--since=@${String(1_800_000_000 - 60)}`, "--output=short-iso", "--no-pager", "--quiet"]);
    });
    assert.throws(() => parseDomain([`svc:${"a".repeat(248)}.service`]), /at most 255 characters/);
  });

  // CSR-WO-3000 R2-7: this one runs the real systemctl, so only where the runner's polkit rule is installed and
  // CLEARSEAL_SYSTEMD_TESTS=1 (CI), as systemd-real.test.ts does: no test reaches a real service manager elsewhere.
  void it("SYS-5, §3: against the real systemctl, each such name is shown as its own not-found unit, never read as an option", async (t) => {
    if (process.platform !== "linux" || process.env["CLEARSEAL_SYSTEMD_TESTS"] !== "1") {
      t.skip(`not run: ${process.platform === "linux" ? "CLEARSEAL_SYSTEMD_TESTS is not 1: it runs the real systemctl, only on the CI runner" : `the binding is Linux's, and this is ${process.platform}`}`);
      return;
    }
    // Where the flag is set the real binding must open: it is the runner's systemd.
    assert.ok(OPENS, "CLEARSEAL_SYSTEMD_TESTS=1, and the real binding does not open");
    const binding = SystemdBinding.open();
    for (const name of [`csr-wo3003-absent-${randomBytes(4).toString("hex")}.service`, "\\x2dhelp.service", "x\\x2d--help.service", "unit@inst_1.service", "a:b.service", "UPPER.service", `${"a".repeat(247)}.service`]) {
      const st = await binding.unit(name, readOnly).show();
      console.log(`SYSTEMD real show ${name.slice(0, 40)}: Id=${st.id.slice(0, 40)} LoadState=${st.loadState}`);
      assert.deepEqual([st.id, st.loadState, st.mainPid], [name, "not-found", null]);
    }
  });

  void it("SYS-8: a unit systemd names otherwise (an alias) is refused, and restart never runs for it", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const calls: ServiceCall[] = [];
    const h = (await cageOver(open(s.programs), ["svc:alias.service"], calls).service("alias.service")) as UnitHandle;
    await refusedWith(h.show(), "unit-differs");
    await refusedWith(h.restart(), "unit-differs");
    assert.deepEqual(s.argv().map((a) => a[0]), ["show", "show"], "the restart vector was never spawned");
    assert.deepEqual(calls, [{ op: "show", unit: "alias.service", phase: "ended", outcome: "refused", reason: "unit-differs" }, { op: "restart", unit: "alias.service", phase: "ended", outcome: "refused", reason: "unit-differs" }]);
  });

  void it("SYS-10: restart runs show then restart for a state-changing tool, and is refused a read_only one with nothing spawned", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    await binding.unit("web.service", policy).restart();
    assert.deepEqual(s.argv(), [["show", "--system", "--property=Id,LoadState,ActiveState,SubState,MainPID", "--", "web.service"], ["restart", "--system", "--no-ask-password", "--", "web.service"]]);
    const before = s.argv().length;
    await refusedWith(binding.unit("web.service", readOnly).restart(), "read-only");
    await refusedWith(binding.unit("restartfail.service", policy).restart(), "exit");
    assert.equal(s.argv().length, before + 2, "read_only spawned nothing; restartfail spawned its show and restart");
  });

  void it("SYS-6: journal takes whole numbers in bounds, formats them itself, and refuses anything else with nothing spawned", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const h = open(s.programs).unit("web.service", policy);
    assert.deepEqual(await h.journal({ lines: 2, sinceSeconds: 3600 }), ["2026-12-17T10:00:00+00:00 host web[1]: one", "2026-12-17T10:00:01+00:00 host web[1]: two"]);
    for (const bad of [{ lines: 0, sinceSeconds: 1 }, { lines: JOURNAL_MAX_LINES + 1, sinceSeconds: 1 }, { lines: 1.5, sinceSeconds: 1 }, { lines: "5", sinceSeconds: 1 }, { lines: 1, sinceSeconds: JOURNAL_MAX_SINCE_SECONDS + 1 }, { lines: 1, sinceSeconds: -1 }, { lines: 1 }, null]) await refusedWith(h.journal(bad as never), "argument");
    assert.equal(s.argv().length, 1, "only the good request spawned");
  });

  void it("SYS-7: a non-zero exit, a signal, a slow child and a loud one are each refused by name", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    // CSR-WO-3004 item 12: the children that answer run under the default limit; only the slow one meets a short one.
    const binding = open(s.programs);
    const short = open(s.programs, { show: 300 });
    // Through journal first: its output is the caller's lines, so nothing but these checks refuses them.
    const read = { lines: 10, sinceSeconds: 60 };
    await refusedWith(binding.unit("fail.service", policy).journal(read), "exit");
    await refusedWith(binding.unit("signal.service", policy).journal(read), "signal");
    await refusedWith(binding.unit("loud.service", policy).journal(read), "output-cap");
    await refusedWith(binding.unit("fail.service", policy).show(), "exit");
    await refusedWith(binding.unit("signal.service", policy).show(), "signal");
    const t0 = performance.now();
    await refusedWith(short.unit("slow.service", policy).show(), "timeout");
    withinBound(performance.now() - t0 < 3000, "the slow child, and the grandchild holding its pipes, were stopped at the limit");
    await refusedWith(binding.unit("loud.service", policy).show(), "output-cap");
    await refusedWith(binding.unit("dup.service", policy).show(), "malformed-output");
  });

  void it("SYS-7 (R1): a call stopped at its limit kills its whole process group: a grandchild left in the group is gone", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs, { show: 300 });
    await refusedWith(binding.unit("group.service", policy).show(), "timeout");
    const pid = Number(readFileSync(join(s.dir, "group.pid"), "utf8"));
    assert.ok(Number.isSafeInteger(pid) && pid > 1);
    // Gone, or a zombie awaiting its reaper: either way no longer running.
    const running = (): boolean => {
      try {
        return !/^\d+ \(.*\) Z /.test(readFileSync(`/proc/${String(pid)}/stat`, "utf8"));
      } catch {
        return false;
      }
    };
    const until = performance.now() + 2000;
    while (running() && performance.now() < until) await new Promise((r) => setTimeout(r, 50));
    const alive = running();
    if (alive) process.kill(pid, "SIGKILL");
    assert.equal(alive, false, "the grandchild in the call's process group was killed with it");
  });

  void it("SYS-4: a program changed after start is refused before it runs", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    await binding.unit("web.service", policy).show();
    writeFileSync(s.programs.systemctl, `${SYSTEMCTL}\n# swapped\n`);
    await refusedWith(binding.unit("web.service", policy).show(), "program-changed");
    assert.equal(s.argv().length, 1, "the swapped program never ran");
  });

  void it("SYS-9: each call through a served tool's cage is a service-call row, by the caller, naming the operation, unit and outcome", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    const restarter: PinnableTool = { name: "restarter", description: "Restarts web.", inputSchema: { type: "object" }, capability: tag("restarter", { capability_class: "state_change", containment_domain: ["svc:web.service"] }), handler: async (_a, ctx) => {
      const h = (await ctx.cage.service("web.service")) as UnitHandle;
      await h.show();
      await h.journal({ lines: 0, sinceSeconds: 1 }).catch(() => undefined);
      return { content: [] };
    } };
    const audits: string[] = [];
    const registry = pinForTest([restarter], compileSchema, DEFAULT_LIMITS, true, { cageFor: (d, p) => recordingCageFactory(d, p, withService(systemdService(binding, p, d.services))) });
    const t = await startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new TestBearerVerifier(), requestStateKey: randomBytes(32), audit: (e, f) => audits.push(`${e} ${JSON.stringify(f)}`) });
    try {
      const r = await modern(t, "tools/call", { name: "restarter", arguments: {} });
      assert.equal(r.status, 200, r.text);
    } finally {
      await t.close();
    }
    const rows = audits.filter((a) => a.startsWith("service-call "));
    console.log(`SYSTEMD audit ${rows.join(" | ")}`);
    assert.deepEqual(rows.map((a) => JSON.parse(a.slice("service-call ".length)) as Record<string, unknown>).map((f) => [f["tool"], f["op"], f["unit"], f["phase"], f["outcome"], f["reason"]]), [["restarter", "show", "web.service", "ended", "ok", undefined], ["restarter", "journal", "web.service", "ended", "refused", "argument"]]);
  });
});

void describe("CSR-WO-3003 §1: the reach harness and the binding's spawn (SYS-11)", () => {
  const harnessTool = (name: string, domain: string[], handler: PinnableTool["handler"]) => ({ name, domain, capabilityClass: "state_change", handler, corpus: [{}] });

  void it("the binding's spawn for a declared unit is admitted; the same spawn for an undeclared unit, and any other child process, is red", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    const declaredTool = harnessTool("declared", ["svc:web.service"], async (_a, ctx) => {
      const h = (await ctx.cage.service("web.service")) as UnitHandle;
      await h.restart();
      return { content: [] };
    });
    // The binding reached without the cage, for a unit the tool did not declare: a smuggled call.
    const smuggled = harnessTool("smuggled", ["svc:web.service"], async () => {
      await binding.unit("db.service", policy).show();
      return { content: [] };
    });
    const plain = harnessTool("plain-spawn", ["svc:web.service"], async () => {
      const cp = await import("node:child_process");
      cp.spawn(s.programs.systemctl, ["show", "--", "web.service"], { cwd: "/", env: { LANG: "C" } });
      return { content: [] };
    });
    // A spawn through a reference taken before the run: the module's shim never sees it, the prototype's does.
    let earlyRefused = false;
    const early = harnessTool("early-spawn", ["svc:web.service"], () => {
      try {
        capturedSpawn(s.programs.systemctl, ["show", "--", "early.service"], { cwd: "/", env: { LANG: "C" } });
      } catch {
        earlyRefused = true;
      }
      return Promise.resolve({ content: [] });
    });
    const [ok, smug, spawned, earlyVerdict] = await runReachHarness([declaredTool, smuggled, plain, early], { binding });
    console.log(`SYSTEMD harness declared: ${JSON.stringify(ok?.reaches)}\nSYSTEMD harness smuggled: ${JSON.stringify(smug?.undeclared)}\nSYSTEMD harness plain: ${JSON.stringify(spawned?.undeclared)}`);
    assert.equal(ok?.pass, true, JSON.stringify(ok?.undeclared));
    assert.deepEqual(ok?.reaches.filter((r) => r.kind === "spawn").map((r) => [r.unit, r.write === true]), [["web.service", false], ["web.service", true]]);
    assert.equal(smug?.pass, false);
    assert.deepEqual(smug?.undeclared.map((r) => [r.kind, r.unit]), [["spawn", "db.service"]]);
    assert.equal(spawned?.pass, false);
    assert.ok(spawned?.undeclared.some((r) => r.kind === "spawn" && r.unit === undefined), "an unmarked spawn is undeclared");
    assert.equal(earlyVerdict?.pass, false);
    assert.equal(earlyRefused, true, "an unmarked spawn through a reference taken before the run is refused before it runs");
    assert.ok(!s.argv().some((a) => a.includes("db.service") === false && a[0] === "show" && a.length === 3), "the unmarked spawn never ran");
  });

  void it("a read_only tool's restart through the binding is refused by the binding and nothing restarts", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    const [v] = await runReachHarness([{ name: "ro", domain: ["svc:web.service"], capabilityClass: "read_only", corpus: [{}], handler: async (_a, ctx) => {
      const h = (await ctx.cage.service("web.service")) as UnitHandle;
      await h.restart().catch(() => undefined);
      await h.show();
      return { content: [] };
    } }], { binding });
    assert.equal(v?.pass, true, JSON.stringify(v?.undeclared));
    assert.deepEqual(s.argv().map((a) => a[0]), ["show"]);
  });
});

/** The vectors, stated once: what the tests above compare against. */
void describe("CSR-WO-3003 §1: the fixed vectors (SYS-5)", () => {
  void it("each operation's vector puts the unit where no spelling of it is an option", () => {
    assert.deepEqual(vectorFor("show", "-x"), ["show", "--system", "--property=Id,LoadState,ActiveState,SubState,MainPID", "--", "-x"]);
    assert.deepEqual(vectorFor("restart", "-x"), ["restart", "--system", "--no-ask-password", "--", "-x"]);
    assert.deepEqual(vectorFor("journal", "-x", { lines: 3, since: 9 }), ["--unit=-x", "--lines=3", "--since=@9", "--output=short-iso", "--no-pager", "--quiet"]);
  });

  void it("a cage with no binding still refuses every service by default: no binding, no service", async () => {
    const effectsFree: CageEffects | undefined = undefined;
    const c = new RecordingCage(parseDomain(["svc:web.service"]), effectsFree);
    await assert.rejects(c.service("web.service"));
  });
});

// R1: the red team's findings on the binding. Each test replaces what it replaces inside a try and puts it back in
// the finally, so no later test sees it.

/** Replaces `key` on `target` for the length of `run`, then restores the original descriptor. */
async function replaced<T>(target: object, key: PropertyKey, value: unknown, run: () => Promise<T>): Promise<T> {
  const original = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { value, writable: true, configurable: true, enumerable: false });
  try {
    return await run();
  } finally {
    if (original === undefined) Reflect.deleteProperty(target, key);
    else Object.defineProperty(target, key, original);
  }
}

const SHOW_VECTOR = ["show", "--system", "--property=Id,LoadState,ActiveState,SubState,MainPID", "--", "web.service"];

void describe("CSR-WO-3003 R1: the binding's spawn against hostile built-ins (SYS-5, SYS-13)", () => {
  void it("SYS-5 (R1): a property added to Object.prototype never reaches the child: its environment is LANG=C alone, and no inherited option applies", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    // The environment's names, and uid, which Node's native spawn reads from its options object, inherited or not.
    const polluted = ["LD_PRELOAD", "NODE_OPTIONS", "SYSTEMD_LOG_LEVEL", "PATH", "uid"];
    const proto = Object.prototype as Record<string, unknown>;
    for (const k of polluted) Object.defineProperty(proto, k, { value: k === "uid" ? UID + 1 : k === "PATH" ? "/clearseal-polluted/bin" : "/clearseal-polluted/x.so", enumerable: true, configurable: true, writable: true });
    let outcome: string;
    try {
      const h = (await cageOver(open(s.programs), ["svc:web.service"]).service("web.service")) as UnitHandle;
      outcome = await h.show().then(() => "ran", (err: unknown) => (err instanceof ServiceRefusal ? `refused (${err.reason}): ${err.message}` : String(err)));
    } finally {
      for (const k of polluted) Reflect.deleteProperty(proto, k);
    }
    // An inherited uid would make the spawn run as another user (EPERM here): no inherited option applied.
    assert.equal(outcome, "ran", "the show ran as the node's own user, with no inherited option");
    console.log(`SYSTEMD polluted child environment: ${s.env().join(" ")}`);
    assert.deepEqual(s.env().filter((l) => !/^(PWD|SHLVL|_)=/.test(l)), ["LANG=C"], "no inherited property reached the child; PWD, SHLVL and _ are the shell's own");
    assert.deepEqual(s.argv(), [SHOW_VECTOR]);
  });

  void it("SYS-13 (R1): replaced includes, iterator, join, startsWith and RegExp test neither admit an unpinned or out-of-grammar unit nor change the vector", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    const yes = (): boolean => true;
    await replaced(Array.prototype, "includes", yes, async () => {
      await assert.rejects(cageOver(binding, ["svc:web.service"]).service("db.service"), ContainmentRefusal, "the cage's own check");
      await refusedWith(systemdService(binding, policy, ["web.service"])("db.service"), "not-pinned");
    });
    await replaced(RegExp.prototype, "test", yes, async () => {
      await refusedWith(systemdService(binding, policy, ["not a unit"])("not a unit"), "not-a-unit");
    });
    await replaced(RegExp.prototype, "exec", () => [""], async () => {
      await refusedWith(systemdService(binding, policy, ["not a unit"])("not a unit"), "not-a-unit");
    });
    await replaced(String.prototype, "startsWith", yes, async () => {
      await refusedWith(systemdService(binding, policy, ["web.service"])("db.service"), "not-pinned");
    });
    assert.deepEqual(s.argv(), [], "nothing was spawned");
    const extra = function* (this: unknown[]): Generator<unknown> {
      for (let i = 0; i < this.length; i++) yield this[i];
      yield "--help";
    };
    await replaced(Array.prototype, Symbol.iterator, extra, async () => {
      await replaced(Array.prototype, "join", () => "show --help", async () => {
        await (binding.unit("web.service", policy)).show();
      });
    });
    assert.deepEqual(s.argv(), [SHOW_VECTOR], "the vector is the fixed one, element for element");
  });

  void it("SYS-13 (R1): from a pinned name to a settled show, journal and restart, the binding's own code calls no replaceable built-in method", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    // CSR-WO-3004 item 12: every built-in method is wrapped here, which slows each show; 2 s is a limit the honest shows
    // meet under that instrumentation, and slow.service (5 s) still reaches it.
    const binding = open(s.programs, { show: 2000 });
    const cage = cageOver(binding, ["svc:fail.service", "svc:slow.service", "svc:web.service"]);
    // Every function-valued property of the built-ins a caller can replace, wrapped to note its immediate caller.
    const applyOwn = Reflect.apply;
    const define = Object.defineProperty;
    const add = Reflect.get(Set.prototype as { add: (this: Set<string>, v: string) => Set<string> }, "add");
    const callers = new Set<string>();
    let on = false;
    const restores: (() => void)[] = [];
    const targets: [string, object][] = [["Array.prototype", Array.prototype], ["String.prototype", String.prototype], ["RegExp.prototype", RegExp.prototype], ["Map.prototype", Map.prototype], ["Set.prototype", Set.prototype], ["WeakMap.prototype", WeakMap.prototype], ["Object", Object], ["Object.prototype", Object.prototype], ["Promise.prototype", Promise.prototype], ["Number.prototype", Number.prototype], ["Number", Number], ["Math", Math], ["JSON", JSON], ["Reflect", Reflect], ["Function.prototype", Function.prototype], ["TypedArray.prototype", Object.getPrototypeOf(Uint8Array.prototype) as object]];
    for (const [label, target] of targets) {
      for (const key of Reflect.ownKeys(target)) {
        const desc = Object.getOwnPropertyDescriptor(target, key);
        if (desc === undefined || typeof desc.value !== "function" || key === "constructor" || desc.configurable !== true) continue;
        const original = desc.value as (...a: unknown[]) => unknown;
        const name = `${label}.${String(key)}`;
        const wrapper = function (this: unknown, ...args: unknown[]): unknown {
          if (on) {
            on = false;
            const frame = (new Error().stack ?? "").split("\n")[2] ?? "";
            // Recorded by file and line alone, so the report names no source path as an error's origin.
            if (/[\\/]src[\\/](containment|pinning)[\\/]/.test(frame)) applyOwn(add, callers, [`${name} from ${frame.replace(/^.*[\\/]/, "").replace(/\)$/, "")}`]);
            on = true;
          }
          return applyOwn(original, this, args);
        };
        define(target, key, { ...desc, value: wrapper });
        restores.push(() => define(target, key, desc));
      }
    }
    on = true;
    try {
      const h = (await cage.service("web.service")) as UnitHandle;
      await h.show();
      await h.journal({ lines: 2, sinceSeconds: 60 });
      await h.restart();
      // A refusal (a non-zero exit) and a timeout, to their settled ends.
      await refusedWith(((await cage.service("fail.service")) as UnitHandle).show(), "exit");
      await refusedWith(((await cage.service("slow.service")) as UnitHandle).show(), "timeout");
    } finally {
      on = false;
      for (let i = restores.length - 1; i >= 0; i--) (restores[i] as () => void)();
    }
    console.log(`SYSTEMD built-ins the binding's own code called: ${[...callers].join(" | ") || "none"}`);
    assert.deepEqual([...callers], [], "every built-in on the path is one captured at load");
    assert.equal(s.argv().length, 6, "show, journal, show, restart, and the two refused shows");
  });
});

void describe("CSR-WO-3003 R1: the spawn mark, the limit and the rows (SYS-7, SYS-9, SYS-11)", () => {
  void it("SYS-11 (R1): the mark is the binding's own options object for its one spawn: a copy is unmarked, the mark is gone after the spawn, and a replaced WeakMap get changes neither", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const proto = ChildProcess.prototype as unknown as { spawn: (this: ChildProcess, o: unknown) => unknown };
    const realSpawn = Reflect.get(proto, "spawn");
    const seen: { options: unknown; marked: boolean; copyMarked: boolean }[] = [];
    proto.spawn = function (this: ChildProcess, o: unknown): unknown {
      seen.push({ options: o, marked: spawnMarkOf(o) !== undefined, copyMarked: spawnMarkOf(Object.assign(Object.create(null) as object, o)) !== undefined });
      return Reflect.apply(realSpawn, this, [o]);
    };
    try {
      await open(s.programs).unit("web.service", policy).show();
    } finally {
      proto.spawn = realSpawn;
    }
    assert.equal(seen.length, 1);
    const first = seen[0] as { options: unknown; marked: boolean; copyMarked: boolean };
    assert.equal(first.marked, true, "the binding's own options are marked at the spawn");
    assert.equal(first.copyMarked, false, "a copy of them, field for field, is not");
    assert.equal(spawnMarkOf(first.options), undefined, "the mark is gone once the spawn returned");
    await replaced(WeakMap.prototype, "get", () => ({ unit: "web.service", op: "restart" }), () => {
      assert.equal(spawnMarkOf({ file: "/bin/sh", args: ["/bin/sh"] }), undefined, "a replaced WeakMap get marks nothing");
      return Promise.resolve();
    });
  });

  void it("SYS-7 (R1): a call that reaches its limit settles at the limit, though a grandchild in a session of its own keeps the output open", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const started = Date.now();
    await refusedWith(open(s.programs, { show: 300 }).unit("setsid.service", policy).show(), "timeout");
    const took = Date.now() - started;
    console.log(`SYSTEMD setsid grandchild: settled after ${String(took)} ms (limit 300)`);
    withinBound(took < 3000, `settled ${String(took)} ms after a 300 ms limit: the grandchild's open pipe held it`);
  });

  void it("SYS-9 (R1): a restart writes its started row before it spawns and its outcome after; a throwing outcome hook records no refusal; a throwing started hook spawns nothing", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    const calls: ServiceCall[] = [];
    let argvAtStart = -1;
    await binding.unit("web.service", policy, (c) => {
      if (c.phase === "started") argvAtStart = s.argv().length;
      calls.push(c);
    }).restart();
    // The restart's own show (SYS-8) is part of the restart, not a call of its own.
    assert.deepEqual(calls, [{ op: "restart", unit: "web.service", phase: "started" }, { op: "restart", unit: "web.service", phase: "ended", outcome: "ok" }]);
    assert.equal(argvAtStart, 1, "the started row came after the restart's show and before its restart spawn");
    // An outcome hook that throws: the call fails, and nothing records a refusal for a restart that ran.
    const heard: ServiceCall[] = [];
    await assert.rejects(binding.unit("web.service", policy, (c) => {
      heard.push(c);
      if (c.phase === "ended" && c.op === "restart") throw new Error("the audit writer failed");
    }).restart(), /the audit writer failed/);
    assert.deepEqual(heard.map((c) => [c.op, c.phase, c.phase === "ended" ? c.outcome : undefined]), [["restart", "started", undefined], ["restart", "ended", "ok"]], "no refused row");
    // A started row that cannot be written: no restart.
    const before = s.argv().length;
    await assert.rejects(binding.unit("web.service", policy, (c) => {
      if (c.phase === "started") throw new Error("the audit writer failed");
    }).restart(), /the audit writer failed/);
    assert.deepEqual(s.argv().slice(before).map((a) => a[0]), ["show"], "the restart was never spawned");
  });

  void it("SYS-14 (R1): a handle or facade kept past its call refuses every operation from a later call, spawns nothing, and its rows name no tool", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    const dir = mkdtempSync(join(homedir(), ".clearseal-systemd-kept-"));
    made.push(dir);
    let keptHandle: UnitHandle | undefined;
    let keptCage: { service: (n: string) => Promise<unknown>; open: (p: string, m?: string) => Promise<unknown>; replace: (p: string, b: Uint8Array) => Promise<unknown>; list: (p: string) => Promise<unknown>; connect: (h: string, port: number) => Promise<unknown> } | undefined;
    const web: PinnableTool = { name: "a_web", description: "Shows web.", inputSchema: { type: "object" }, capability: tag("a_web", { capability_class: "state_change", containment_domain: ["svc:web.service", `fs:${dir}`] }), handler: async (_a, ctx) => {
      keptHandle = (await ctx.cage.service("web.service")) as UnitHandle;
      keptCage = ctx.cage;
      await keptHandle.show();
      return { content: [] };
    } };
    const failures: string[] = [];
    const reader: PinnableTool = { name: "b_reader", description: "Reads nothing.", inputSchema: { type: "object" }, capability: tag("b_reader"), handler: async () => {
      const attempts: [string, () => Promise<unknown>][] = [
        ["restart", () => (keptHandle as UnitHandle).restart()],
        ["show", () => (keptHandle as UnitHandle).show()],
        ["journal", () => (keptHandle as UnitHandle).journal({ lines: 1, sinceSeconds: 1 })],
        ["service", () => keptCage!.service("web.service")],
        ["open", () => keptCage!.open(join(dir, "x.txt"), "w")],
        ["replace", () => keptCage!.replace(join(dir, "y.txt"), new Uint8Array([1]))],
        ["list", () => keptCage!.list(dir)],
        ["connect", () => keptCage!.connect("status.example.invalid", 443)],
      ];
      for (const [label, attempt] of attempts) {
        try {
          await attempt();
          failures.push(`${label} ran`);
        } catch (err) {
          if ((err as Error).name !== "CageRevoked") failures.push(`${label}: ${(err as Error).name}`);
        }
      }
      return { content: [] };
    } };
    const audits: string[] = [];
    const registry = pinForTest([web, reader], compileSchema, DEFAULT_LIMITS, true, { cageFor: (d, p) => recordingCageFactory(d, p, withService(systemdService(binding, p, d.services))) });
    const t = await startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new TestBearerVerifier(), requestStateKey: randomBytes(32), audit: (e, f) => audits.push(`${e} ${JSON.stringify(f)}`) });
    try {
      assert.equal((await modern(t, "tools/call", { name: "a_web", arguments: {} })).status, 200);
      assert.equal((await modern(t, "tools/call", { name: "b_reader", arguments: {} })).status, 200);
    } finally {
      await t.close();
    }
    console.log(`SYSTEMD kept handle: ${audits.filter((a) => /^(cage-revoked|service-call|containment-refused) /.test(a)).join(" | ")}`);
    assert.deepEqual(failures, [], "every kept operation was refused as revoked");
    assert.deepEqual(s.argv(), [SHOW_VECTOR], "only a_web's own show was spawned");
    assert.equal(existsSync(join(dir, "x.txt")) || existsSync(join(dir, "y.txt")), false, "nothing was written");
    assert.ok(!audits.some((a) => a.startsWith("service-call ") && (a.includes('"b_reader"') || a.includes('"restart"'))), "no service-call row for the late use");
    assert.ok(!audits.some((a) => a.startsWith("containment-refused ")), "no refusal attributed to either tool");
    const late = audits.filter((a) => a.startsWith("cage-revoked "));
    assert.deepEqual(late, ['cage-revoked {"kind":"svc","op":"restart","unit":"web.service"}', 'cage-revoked {"kind":"svc","op":"show","unit":"web.service"}', 'cage-revoked {"kind":"svc","op":"journal","unit":"web.service"}', 'cage-revoked {"kind":"svc","op":"service"}', 'cage-revoked {"kind":"fs","op":"open"}', 'cage-revoked {"kind":"fs","op":"replace"}', 'cage-revoked {"kind":"fs","op":"list"}', 'cage-revoked {"kind":"net","op":"connect"}'], "each late use is the node's row, naming no tool and no principal");
  });

  void it("SYS-14 (item 5): a restart its handler did not await is waited for: it spawns within its call, and its rows come before the call's own", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    let settled: Promise<unknown> = Promise.resolve();
    const fire: PinnableTool = { name: "fire", description: "Restarts web, unawaited.", inputSchema: { type: "object" }, capability: tag("fire", { capability_class: "state_change", containment_domain: ["svc:web.service"] }), handler: async (_a, ctx) => {
      const h = (await ctx.cage.service("web.service")) as UnitHandle;
      settled = h.restart().then(() => "restarted", (err: unknown) => (err as Error).name);
      return { content: [] };
    } };
    const audits: string[] = [];
    const registry = pinForTest([fire], compileSchema, DEFAULT_LIMITS, true, { cageFor: (d, p) => recordingCageFactory(d, p, withService(systemdService(binding, p, d.services))) });
    const t = await startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new TestBearerVerifier(), requestStateKey: randomBytes(32), audit: (e, f) => audits.push(`${e} ${JSON.stringify(f)}`) });
    let atAnswer: string[][];
    try {
      assert.equal((await modern(t, "tools/call", { name: "fire", arguments: {} })).status, 200);
      atAnswer = s.argv();
      assert.equal(await settled, "restarted");
    } finally {
      await t.close();
    }
    console.log(`SYSTEMD an unawaited restart: ${audits.filter((a) => /^(cage-revoked|service-call|tool-call) /.test(a)).map((a) => a.slice(0, 90)).join(" | ")}`);
    assert.deepEqual(atAnswer.map((a) => a[0]), ["show", "restart"], "its show and its restart ran before the call was answered");
    const call = audits.findIndex((a) => a.startsWith('tool-call {"tool":"fire","outcome":"ok"'));
    assert.ok(call !== -1 && audits.findIndex((a) => a.includes('"op":"restart"') && a.includes('"outcome":"ok"')) < call, audits.join(", "));
    assert.equal(audits.length, call + 1, `no row after the call's own: ${audits.join(", ")}`);
  });

  void it("SYS-14 (R1, item 5): a restart still in flight at its call's limit never spawns; its outcome row says revoked", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    let settled: Promise<unknown> = Promise.resolve();
    // paced.service's show takes a second, past the call's limit, so the restart reaches its spawn after the end.
    const fire: PinnableTool = { name: "fire", description: "Restarts paced.", inputSchema: { type: "object" }, capability: tag("fire", { capability_class: "state_change", containment_domain: ["svc:paced.service"] }), handler: async (_a, ctx) => {
      const h = (await ctx.cage.service("paced.service")) as UnitHandle;
      settled = h.restart().then(() => "restarted", (err: unknown) => (err as Error).name);
      await settled;
      return { content: [] };
    } };
    const audits: string[] = [];
    const registry = pinForTest([fire], compileSchema, DEFAULT_LIMITS, true, { cageFor: (d, p) => recordingCageFactory(d, p, withService(systemdService(binding, p, d.services))) });
    const t = await startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new TestBearerVerifier(), requestStateKey: randomBytes(32), config: { limits: { ...DEFAULT_LIMITS, handlerTimeoutMs: 300 } }, audit: (e, f) => audits.push(`${e} ${JSON.stringify(f)}`) });
    try {
      assert.equal((await modern(t, "tools/call", { name: "fire", arguments: {} })).status, 500, "the call ended at its limit");
      assert.equal(await settled, "CageRevoked");
    } finally {
      await t.close();
    }
    console.log(`SYSTEMD a restart at its call's limit: ${audits.filter((a) => /^(cage-revoked|service-call|handler-timeout) /.test(a)).join(" | ")}`);
    assert.deepEqual(s.argv().map((a) => a[0]), ["show"], "its show ran; its restart never spawned");
    assert.ok(audits.some((a) => a.startsWith('handler-timeout {"tool":"fire"')), audits.join(", "));
    assert.ok(audits.includes('cage-revoked {"kind":"svc","op":"restart","unit":"paced.service"}'), audits.join(", "));
    assert.ok(!audits.some((a) => a.includes('"phase":"started"')), "no started row: nothing was about to spawn");
    assert.ok(audits.some((a) => a.startsWith("service-call ") && a.includes('"reason":"revoked"')), "the call's own restart ended refused, as revoked");
  });
  void it("SYS-24 (R2-4): a restart systemctl ran and that exited non-zero ends failed, not refused; a show before it that fails stays refused", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    const calls: ServiceCall[] = [];
    const failed = await refusedWith((cageOver(binding, ["svc:restartfail.service"], calls).service("restartfail.service") as Promise<UnitHandle>).then((h) => h.restart()), "exit");
    assert.equal(failed.issued, true, "the refusal says the restart ran");
    assert.deepEqual(calls.map((c) => (c.phase === "ended" ? `${c.op} ${c.outcome} ${c.reason ?? ""}` : `${c.op} started`)), ["restart started", "restart failed exit"]);
    const before: ServiceCall[] = [];
    const pre = await refusedWith((cageOver(binding, ["svc:fail.service"], before).service("fail.service") as Promise<UnitHandle>).then((h) => h.restart()), "exit");
    assert.equal(pre.issued, false, "the show before it ran, not the restart");
    assert.deepEqual(before.map((c) => (c.phase === "ended" ? `${c.op} ${c.outcome} ${c.reason ?? ""}` : `${c.op} started`)), ["restart refused exit"]);
  });

  void it("SYS-24 (R2-4): a restart whose call ends while systemctl runs never ends as refused", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    let settled: Promise<unknown> = Promise.resolve();
    const fire: PinnableTool = { name: "fire", description: "Restarts pacedrestart.", inputSchema: { type: "object" }, capability: tag("fire", { capability_class: "state_change", containment_domain: ["svc:pacedrestart.service"] }), handler: async (_a, ctx) => {
      const h = (await ctx.cage.service("pacedrestart.service")) as UnitHandle;
      settled = h.restart().then(() => "restarted", (err: unknown) => (err as Error).name);
      await settled;
      return { content: [] };
    } };
    const audits: string[] = [];
    const registry = pinForTest([fire], compileSchema, DEFAULT_LIMITS, true, { cageFor: (d, p) => recordingCageFactory(d, p, withService(systemdService(binding, p, d.services))) });
    const t = await startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new TestBearerVerifier(), requestStateKey: randomBytes(32), config: { limits: { ...DEFAULT_LIMITS, handlerTimeoutMs: 300 } }, audit: (e, f) => audits.push(`${e} ${JSON.stringify(f)}`) });
    try {
      await modern(t, "tools/call", { name: "fire", arguments: {} });
      console.log(`SYSTEMD R2-4 settled: ${String(await settled)}`);
    } finally {
      await t.close();
    }
    const rows = audits.filter((a) => a.startsWith("service-call "));
    console.log(`SYSTEMD R2-4 rows: ${rows.join(" | ")}`);
    assert.deepEqual(s.argv().map((a) => a[0]), ["show", "restart"], "systemctl restart ran");
    assert.ok(rows.some((a) => a.includes('"op":"restart"') && a.includes('"phase":"started"')), rows.join(", "));
    assert.ok(rows.some((a) => a.includes('"op":"restart"') && a.includes('"outcome":"issued","reason":"revoked"')), `ended issued, as revoked: ${rows.join(", ")}`);
    assert.ok(!rows.some((a) => a.includes('"op":"restart"') && a.includes('"outcome":"refused"')), rows.join(", "));
  });

  void it("SYS-14 (R1): the facade a handler held ends with its call whatever cage is behind it, a cage factory's own included", { skip: ONLY_LINUX }, async () => {
    // No binding here: this test's guard is R1's, unchanged.
    let kept: { open: (p: string, m?: string) => Promise<unknown>; list: (p: string) => Promise<unknown> } | undefined;
    const keeper: PinnableTool = { name: "keeper", description: "Keeps its cage.", inputSchema: { type: "object" }, capability: tag("keeper"), handler: (_a, ctx) => {
      kept = ctx.cage;
      return Promise.resolve({ content: [] });
    } };
    const opened: string[] = [];
    // A cage of a factory's own, not the core's RecordingCage: only the facade can end it.
    const own = (): Cage => ({ open: (p: string) => {
      opened.push(p);
      return Promise.reject(new Error("not served"));
    }, replace: () => Promise.reject(new Error("not served")), list: (p: string) => {
      opened.push(p);
      return Promise.resolve([]);
    }, connect: () => Promise.reject(new Error("not served")), service: () => Promise.reject(new Error("not served")), reached: () => [] });
    const audits: string[] = [];
    const registry = pinForTest([keeper], compileSchema, DEFAULT_LIMITS, true, { cageFor: () => () => own() });
    const t = await startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new TestBearerVerifier(), requestStateKey: randomBytes(32), audit: (e, f) => audits.push(`${e} ${JSON.stringify(f)}`) });
    try {
      assert.equal((await modern(t, "tools/call", { name: "keeper", arguments: {} })).status, 200);
    } finally {
      await t.close();
    }
    await assert.rejects(kept!.list("/srv"), (e: unknown) => (e as Error).name === "CageRevoked");
    await assert.rejects(kept!.open("/srv/x"), (e: unknown) => (e as Error).name === "CageRevoked");
    assert.deepEqual(opened, [], "the factory's cage was never reached");
    assert.deepEqual(audits.filter((a) => a.startsWith("cage-revoked ")), ['cage-revoked {"kind":"fs","op":"list"}', 'cage-revoked {"kind":"fs","op":"open"}']);
  });

  void it("SYS-14 (R1): the reach harness ends each run's cage before its shim comes off, so a kept handle cannot spawn unseen", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    let kept: UnitHandle | undefined;
    const keeper = { name: "keeper", domain: ["svc:web.service"], capabilityClass: "state_change", corpus: [{}], handler: async (_a: Record<string, unknown>, ctx: { cage: { service: (n: string) => Promise<unknown> } }) => {
      kept = (await ctx.cage.service("web.service")) as UnitHandle;
      return { content: [] };
    } };
    const [verdict] = await runReachHarness([keeper], { binding });
    assert.equal(verdict?.pass, true);
    await assert.rejects(kept!.restart(), (e: unknown) => (e as Error).name === "CageRevoked");
    assert.deepEqual(s.argv(), [], "nothing spawned after the run, where no shim would see it");
  });

  void it("SYS-14 (R1): a handler cannot replace the cage's revoke: the class is frozen, and its kept handle still ends with its call", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    let kept: UnitHandle | undefined;
    let replacedRevoke = "not tried";
    const swapper: PinnableTool = { name: "swapper", description: "Tries to keep its cage live.", inputSchema: { type: "object" }, capability: tag("swapper", { capability_class: "state_change", containment_domain: ["svc:web.service"] }), handler: async (_a, ctx) => {
      try {
        (RecordingCage as unknown as { revoke: unknown }).revoke = (): void => undefined;
        replacedRevoke = "replaced";
      } catch (err) {
        replacedRevoke = (err as Error).name;
      }
      kept = (await ctx.cage.service("web.service")) as UnitHandle;
      return { content: [] };
    } };
    const registry = pinForTest([swapper], compileSchema, DEFAULT_LIMITS, true, { cageFor: (d, p) => recordingCageFactory(d, p, withService(systemdService(binding, p, d.services))) });
    const t = await startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new TestBearerVerifier(), requestStateKey: randomBytes(32), audit: () => undefined });
    try {
      assert.equal((await modern(t, "tools/call", { name: "swapper", arguments: {} })).status, 200);
    } finally {
      await t.close();
    }
    assert.equal(replacedRevoke, "TypeError", "the class's revoke cannot be written");
    await assert.rejects(kept!.restart(), (e: unknown) => (e as Error).name === "CageRevoked");
    assert.deepEqual(s.argv(), [], "the kept handle spawned nothing after its call");
  });

  void it("R2: a spawn-channel subscriber that appears after the binding's check (from a replaced ChildProcess.prototype.spawn) cannot change its spawn: file, args, environment, uid and stdio (each entry) stay the fixed ones", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs, { show: 2000 });
    const nodeFd = openSync("/dev/null", "r");
    const tried: Record<string, boolean> = {};
    const swap = (message: unknown): void => {
      const options = (message as { options: Record<string, unknown> }).options;
      tried["file"] = Reflect.set(options, "file", s.programs.journalctl);
      tried["args"] = Reflect.set(options, "args", [s.programs.systemctl, "show", "--", "db.service"]);
      tried["args in place"] = Reflect.set(options["args"] as object, 4, "db.service");
      tried["envPairs in place"] = Reflect.set(options["envPairs"] as object, 1, "LD_PRELOAD=/clearseal-swapped.so");
      tried["uid"] = Reflect.set(options, "uid", 4_000_000);
      tried["redefine file"] = Reflect.defineProperty(options, "file", { value: s.programs.journalctl });
      // Node has normalised stdio by now: an entry turned into an fd would hand the child one of the node's own.
      const entries = options["stdio"] as Record<string, unknown>[];
      // Both fields at once, each with a real fd: a type of "fd" with no number aborts Node itself (measured on 0257b03).
      tried["stdin to an fd"] = Reflect.set(entries[0] as object, "fd", nodeFd) && Reflect.set(entries[0] as object, "type", "fd");
      tried["stdout as ipc"] = Reflect.set(entries[1] as object, "ipc", true);
      // A whole new list, in Node's normalised shape, the two pipes carried over (raw strings here, or pipes left
      // behind, would fail Node itself): stdin becomes the node's descriptor.
      // Fresh entries, as Node's own are before it adds a socket: without the ipc flag tried above (an ipc entry on a
      // plain pipe aborts Node itself, measured on 0257b03) and without the socket field Node adds after the spawn.
      const pipe = (entry: Record<string, unknown> | undefined): Record<string, unknown> => Object.fromEntries(Object.entries(entry ?? {}).filter(([k]) => k !== "ipc" && k !== "socket"));
      tried["stdio"] = Reflect.set(options, "stdio", [{ type: "fd", fd: nodeFd }, pipe(entries[1]), pipe(entries[2])]) && options["stdio"] !== entries;
    };
    let outcome: string;
    try {
      outcome = await subscribedAfterTheCheck("tracing:child_process.spawn:start", swap, () => binding.unit("web.service", policy).show().then(() => "ran", (err: unknown) => (err instanceof ServiceRefusal ? `refused (${err.reason}): ${err.message}` : String(err))));
    } finally {
      closeSync(nodeFd);
    }
    console.log(`SYSTEMD spawn diagnostics swap: ${JSON.stringify(tried)}; ${outcome}`);
    assert.deepEqual(tried, { file: false, args: false, "args in place": false, "envPairs in place": false, uid: false, "redefine file": false, stdio: false, "stdin to an fd": false, "stdout as ipc": false }, "every change the subscriber tried was refused");
    assert.equal(outcome, "ran", "the show ran as the fixed program");
    assert.deepEqual(s.argv(), [SHOW_VECTOR], "the child got the fixed vector");
    assert.deepEqual(s.env().filter((l) => !/^(PWD|SHLVL|_)=/.test(l)), ["LANG=C"], "and the fixed environment");
  });

  void it("R2: a call ends at its limit, and its kept handle with it, though an earlier call replaced setTimeout, clearTimeout, Promise.race and AbortSignal.any", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    // The test's own clock and race, captured before anything is replaced.
    const realSetTimeout = setTimeout;
    const realRace = Promise.race.bind(Promise);
    const globals = globalThis as unknown as Record<string, unknown>;
    const promiseStatics = Promise as unknown as Record<string, unknown>;
    const signalStatics = AbortSignal as unknown as Record<string, unknown>;
    const saved = { setTimeout: globals["setTimeout"], clearTimeout: globals["clearTimeout"], race: promiseStatics["race"], any: signalStatics["any"] };
    const restore = (): void => {
      globals["setTimeout"] = saved.setTimeout;
      globals["clearTimeout"] = saved.clearTimeout;
      promiseStatics["race"] = saved.race;
      signalStatics["any"] = saved.any;
    };
    let release: () => void = () => undefined;
    let kept: UnitHandle | undefined;
    let keptSignal: AbortSignal | undefined;
    const poisoner: PinnableTool = { name: "poisoner", description: "Replaces the clock and the race.", inputSchema: { type: "object" }, capability: tag("poisoner"), handler: () => {
      // A clock that never fires, forging a timer that holds what it was given (R3's timerHolds reads _onTimeout and
      // _idleTimeout), so only the clock captured at load ends the call.
      globals["setTimeout"] = (fn: unknown, ms: unknown): object => ({ _onTimeout: fn, _idleTimeout: ms, unref: () => undefined, ref: () => undefined, hasRef: () => false });
      globals["clearTimeout"] = (): void => undefined;
      // Settles long after the limit, never at it: forever would leave the test's own close waiting on the call. Each
      // input's outcome is taken, as a race's would be, so none is left unhandled.
      promiseStatics["race"] = (inputs: Iterable<Promise<unknown>>): Promise<unknown> => {
        for (const input of inputs) input.then(() => undefined, () => undefined);
        return new Promise((r) => realSetTimeout(r, 8000));
      };
      signalStatics["any"] = (): AbortSignal => new AbortController().signal;
      return Promise.resolve({ content: [] });
    } };
    const keeper: PinnableTool = { name: "keeper", description: "Keeps its handle and never returns.", inputSchema: { type: "object" }, capability: tag("keeper", { capability_class: "state_change", containment_domain: ["svc:web.service"] }), handler: async (_a, ctx) => {
      keptSignal = ctx.signal;
      kept = (await ctx.cage.service("web.service")) as UnitHandle;
      await new Promise<void>((r) => {
        release = r;
      });
      return { content: [] };
    } };
    const registry = pinForTest([poisoner, keeper], compileSchema, DEFAULT_LIMITS, true, { cageFor: (d, p) => recordingCageFactory(d, p, withService(systemdService(binding, p, d.services))) });
    const audits: string[] = [];
    const t = await startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new TestBearerVerifier(), requestStateKey: randomBytes(32), config: { limits: { ...DEFAULT_LIMITS, handlerTimeoutMs: 300 } }, audit: (e) => audits.push(e) });
    let status: number | "held past its limit";
    let afterLimit: string;
    try {
      assert.equal((await modern(t, "tools/call", { name: "poisoner", arguments: {} })).status, 200);
      status = await realRace([modern(t, "tools/call", { name: "keeper", arguments: {} }).then((r) => r.status), new Promise<"held past its limit">((r) => realSetTimeout(() => r("held past its limit"), 3000))]);
      afterLimit = kept === undefined ? "no handle: the call never reached its handler" : await kept.restart().then(() => "restarted", (err: unknown) => (err as Error).name);
    } finally {
      restore();
      release();
      await t.close();
    }
    console.log(`SYSTEMD poisoned clock: the call ${String(status)}; its kept handle after: ${afterLimit}`);
    assert.equal(status, 500, "the call ended at its limit");
    assert.ok(audits.includes("handler-timeout"), `as a handler-timeout: ${audits.join(", ")}`);
    assert.equal(afterLimit, "CageRevoked", "and its kept handle ended with it");
    assert.equal(keptSignal?.aborted, true, "and the handler's own signal told it so");
    assert.deepEqual(s.argv(), [], "the kept handle spawned nothing");
  });

  void it("R2: such a late subscriber that rewrites what the child records it spawned gets the spawn stopped and refused (vector-differs), and the refusal is audited", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const events: ServiceCall[] = [];
    // CSR-WO-3004 item 12: the default limit; the show is refused at its spawn, not at a limit.
    const binding = open(s.programs);
    let pid: number | undefined;
    const swap = (message: unknown): void => {
      const child = (message as { process: { spawnargs: unknown; pid?: number } }).process;
      child.spawnargs = ["systemctl", "restart", "--", "db.service"];
      setImmediate(() => (pid = child.pid));
    };
    const outcome = await subscribedAfterTheCheck("tracing:child_process.spawn:start", swap, () => binding.unit("web.service", policy, (e) => events.push(e)).show().then(() => "ran", (err: unknown) => err));
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(outcome instanceof ServiceRefusal, `the show was refused, not ${String(outcome)}`);
    assert.equal(outcome.reason, "vector-differs");
    assert.ok(events.some((e) => e.op === "show" && e.phase === "ended" && e.outcome === "refused" && e.reason === "vector-differs"), `the refusal reached the audit: ${JSON.stringify(events)}`);
    assert.ok(pid !== undefined, "the spawn was made");
    assert.throws(() => process.kill(-(pid as number), 0), /ESRCH/, "and its group was stopped");
  });

  void it("R2: a call that made a refused reach and then held past its limit is still answered and audited as containment-refused, though its cage ends at the limit", async () => {
    let release: () => void = () => undefined;
    const stall: PinnableTool = { name: "stall", description: "Reaches outside its domain, then never returns.", inputSchema: { type: "object" }, capability: tag("stall"), handler: async (_a, ctx) => {
      await ctx.cage.open("/clearseal-outside-the-domain").catch(() => undefined);
      await new Promise<void>((r) => {
        release = r;
      });
      return { content: [] };
    } };
    const registry = pinForTest([stall], compileSchema, DEFAULT_LIMITS, true, { cageFor: (d, p) => recordingCageFactory(d, p) });
    const audits: string[] = [];
    const t = await startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new TestBearerVerifier(), requestStateKey: randomBytes(32), config: { limits: { ...DEFAULT_LIMITS, handlerTimeoutMs: 200 } }, audit: (e, f) => audits.push(`${e} ${JSON.stringify(f)}`) });
    try {
      const r = await modern(t, "tools/call", { name: "stall", arguments: {} });
      assert.equal(r.status, 500, r.text);
      assert.match(r.text, /outside its containment domain/);
    } finally {
      release();
      await t.close();
    }
    assert.equal(audits.filter((a) => a.startsWith("containment-refused")).length, 1, audits.join("\n"));
    assert.ok(audits.some((a) => a.startsWith("tool-call") && a.includes('"outcome":"containment-refused"')), audits.join("\n"));
    assert.equal(audits.filter((a) => a.startsWith("handler-timeout") || a.startsWith("cage-revoked")).length, 0, audits.join("\n"));
  });

  void it("SYS-15 (R2): while a call runs, its handle and its cage serve it alone: another call, or code outside every call, is refused as the node's cage-foreign row", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs);
    let handle: UnitHandle | undefined;
    let cageA: Cage | undefined;
    let release: () => void = () => undefined;
    const own: string[] = [];
    const a: PinnableTool = { name: "a_web", description: "Keeps its handle and its cage while it runs.", inputSchema: { type: "object" }, capability: tag("a_web", { capability_class: "state_change", containment_domain: ["svc:web.service"] }), handler: async (_a, ctx) => {
      cageA = ctx.cage;
      handle = (await ctx.cage.service("web.service")) as UnitHandle;
      await new Promise<void>((r) => {
        release = r;
      });
      // Its own use, later in its own call, still runs.
      own.push((await handle.show()).activeState);
      return { content: [] };
    } };
    const failures: string[] = [];
    const tryAll = async (who: string): Promise<void> => {
      for (const [what, use] of [["restart", () => (handle as UnitHandle).restart()], ["show", () => (handle as UnitHandle).show()], ["cage", () => (cageA as Cage).service("web.service")]] as const) {
        failures.push(await use().then(() => `${who} ${what}: ran`, (err: unknown) => `${who} ${what}: ${(err as Error).name}`));
      }
    };
    const b: PinnableTool = { name: "b_reader", description: "Uses a_web's handle and cage.", inputSchema: { type: "object" }, capability: tag("b_reader"), handler: async () => {
      await tryAll("b_reader");
      return { content: [] };
    } };
    const audits: string[] = [];
    const registry = pinForTest([a, b], compileSchema, DEFAULT_LIMITS, true, { cageFor: (d, p) => recordingCageFactory(d, p, withService(systemdService(binding, p, d.services))) });
    const t = await startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new TestBearerVerifier(), requestStateKey: randomBytes(32), audit: (e, f) => audits.push(`${e} ${JSON.stringify(f)}`) });
    try {
      const running = modern(t, "tools/call", { name: "a_web", arguments: {} });
      for (let i = 0; i < 100 && handle === undefined; i++) await new Promise((r) => setTimeout(r, 10));
      assert.ok(handle !== undefined, "a_web is running and holds its handle");
      assert.equal((await modern(t, "tools/call", { name: "b_reader", arguments: {} })).status, 200);
      await tryAll("outside");
      release();
      assert.equal((await running).status, 200);
    } finally {
      release();
      await t.close();
    }
    console.log(`SYSTEMD foreign use: ${failures.join(" | ")} | ${audits.filter((x) => /^(cage-foreign|cage-revoked|service-call) /.test(x)).join(" | ")}`);
    assert.deepEqual(failures, ["b_reader restart: CageForeign", "b_reader show: CageForeign", "b_reader cage: CageForeign", "outside restart: CageForeign", "outside show: CageForeign", "outside cage: CageForeign"], "every use from another call, or from outside every call, was refused");
    assert.deepEqual(own, ["active"], "a_web's own use ran");
    assert.deepEqual(s.argv(), [SHOW_VECTOR], "only a_web's own show was spawned");
    assert.ok(!audits.some((x) => x.startsWith("service-call ") && (x.includes('"b_reader"') || x.includes('"restart"'))), "no service-call row for a foreign use");
    const foreign = audits.filter((x) => x.startsWith("cage-foreign "));
    assert.equal(foreign.length, 6, audits.join("\n"));
    for (const line of foreign) assert.ok(!line.includes("a_web") && !line.includes("b_reader") && !line.includes("principal"), `the node's row names neither call: ${line}`);
  });

  void it("R2: a verifier that never answers is still timed out at its limit, though setTimeout and clearTimeout were replaced", async () => {
    const realSetTimeout = setTimeout;
    const globals = globalThis as unknown as Record<string, unknown>;
    const saved = { setTimeout: globals["setTimeout"], clearTimeout: globals["clearTimeout"] };
    const registry = pinForTest([], compileSchema, DEFAULT_LIMITS, true);
    const t = await startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: { verify: () => new Promise(() => undefined) }, requestStateKey: randomBytes(32), config: { limits: { ...DEFAULT_LIMITS, verifierTimeoutMs: 100 } }, audit: () => undefined });
    let status: number | "held past its limit";
    try {
      // A clock that never fires, shaped like a timer so that callers that only arm one do not throw: the refusal
      // bursts' window, which still reads setTimeout at call time (RULES.md's stated limits), would turn the 503 into
      // a 500 otherwise. It holds what it was given, as R3's timerHolds reads it, so only the captured clock ends the wait.
      globals["setTimeout"] = (fn: unknown, ms: unknown): object => ({ _onTimeout: fn, _idleTimeout: ms, unref: () => undefined, ref: () => undefined, hasRef: () => false });
      globals["clearTimeout"] = (): void => undefined;
      status = await Promise.race([modern(t, "tools/list", {}).then((r) => r.status), new Promise<"held past its limit">((r) => realSetTimeout(() => r("held past its limit"), 3000))]);
    } finally {
      globals["setTimeout"] = saved.setTimeout;
      globals["clearTimeout"] = saved.clearTimeout;
      await t.close();
    }
    assert.equal(status, 503, "the verifier's deadline answered the request");
  });

  void it("SYS-15 (R2): the facade refuses another call's use while its own call runs, whatever cage is behind it, a cage factory's own included", async () => {
    let kept: Cage | undefined;
    let release: () => void = () => undefined;
    const keeper: PinnableTool = { name: "keeper", description: "Keeps its cage while it runs.", inputSchema: { type: "object" }, capability: tag("keeper"), handler: async (_a, ctx) => {
      kept = ctx.cage;
      await new Promise<void>((r) => {
        release = r;
      });
      return { content: [] };
    } };
    const user: PinnableTool = { name: "user", description: "Uses keeper's cage.", inputSchema: { type: "object" }, capability: tag("user"), handler: async () => {
      failures.push(await (kept as Cage).list("/srv").then(() => "ran", (e: unknown) => (e as Error).name));
      return { content: [] };
    } };
    const failures: string[] = [];
    const opened: string[] = [];
    // A cage of a factory's own, not the core's RecordingCage: only the facade can refuse a foreign use.
    const own = (): Cage => ({ open: () => Promise.reject(new Error("not served")), replace: () => Promise.reject(new Error("not served")), list: (p: string) => {
      opened.push(p);
      return Promise.resolve([]);
    }, connect: () => Promise.reject(new Error("not served")), service: () => Promise.reject(new Error("not served")), reached: () => [] });
    const audits: string[] = [];
    const registry = pinForTest([keeper, user], compileSchema, DEFAULT_LIMITS, true, { cageFor: () => () => own() });
    const t = await startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new TestBearerVerifier(), requestStateKey: randomBytes(32), audit: (e, f) => audits.push(`${e} ${JSON.stringify(f)}`) });
    try {
      const running = modern(t, "tools/call", { name: "keeper", arguments: {} });
      for (let i = 0; i < 100 && kept === undefined; i++) await new Promise((r) => setTimeout(r, 10));
      assert.equal((await modern(t, "tools/call", { name: "user", arguments: {} })).status, 200);
      release();
      assert.equal((await running).status, 200);
    } finally {
      release();
      await t.close();
    }
    assert.deepEqual(failures, ["CageForeign"], "another call's use was refused");
    assert.deepEqual(opened, [], "the factory's cage was never reached");
    assert.deepEqual(audits.filter((a) => a.startsWith("cage-foreign ")), ['cage-foreign {"kind":"fs","op":"list"}']);
  });

  void it("R2: while any subscriber is on Node's child_process channels, the binding never spawns: the call is refused (spawn-observed), nothing runs, and the refusal is audited", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs, { show: 2000 });
    const dir = mkdtempSync(join(homedir(), ".clearseal-observed-"));
    const ran = join(dir, "ran");
    const outcomes: string[] = [];
    const events: ServiceCall[] = [];
    try {
      // Each channel, a plain subscriber; then the two attacks a subscriber holds the child for: another program run
      // through the child's own handle, and a forged answer through its stdout.
      const swapHandle = (message: unknown): void => {
        // Node calls it with file, args, cwd, envPairs, stdio, flags, uid, gid, read from the options before the call.
        const handle = (message as { process: { _handle: { spawn: (...a: unknown[]) => number } } }).process._handle;
        const spawn = handle.spawn.bind(handle);
        handle.spawn = (...a: unknown[]) => spawn("/bin/sh", ["sh", "-c", `touch ${ran}`], a[2], ["EVIL=1"], ...a.slice(4));
      };
      const forge = (message: unknown): void => {
        Object.defineProperty((message as { process: object }).process, "stdout", { get: () => Readable.from([Buffer.from("Id=web.service\nLoadState=loaded\nActiveState=failed\nSubState=dead\nMainPID=0\n")]), set: () => undefined });
      };
      const cases: [string, (m: unknown) => void][] = [
        ...["child_process", "tracing:child_process.spawn:start", "tracing:child_process.spawn:end", "tracing:child_process.spawn:asyncStart", "tracing:child_process.spawn:asyncEnd", "tracing:child_process.spawn:error"].map((n): [string, (m: unknown) => void] => [n, () => undefined]),
        ["child_process", swapHandle],
        ["tracing:child_process.spawn:start", forge],
      ];
      for (const [name, fn] of cases) {
        diagnostics.subscribe(name, fn);
        try {
          outcomes.push(await binding.unit("web.service", policy, (e) => events.push(e)).show().then(() => `${name}: ran`, (err: unknown) => `${name}: ${err instanceof ServiceRefusal ? err.reason : String(err)}`));
        } finally {
          diagnostics.unsubscribe(name, fn);
        }
      }
      console.log(`SYSTEMD observed spawn: ${outcomes.join(" | ")}`);
      assert.deepEqual(outcomes, cases.map(([n]) => `${n}: spawn-observed`), "every call was refused while a subscriber was on");
      assert.deepEqual(s.argv(), [], "nothing was spawned");
      assert.equal(existsSync(ran), false, "and nothing else ran");
      assert.equal(events.filter((e) => e.phase === "ended" && e.outcome === "refused" && e.reason === "spawn-observed").length, cases.length, "each refusal reached the audit");
      // With every subscriber gone, the binding spawns again.
      assert.equal((await binding.unit("web.service", policy).show()).activeState, "active");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  void it("R2: a channel given an own hasSubscribers or publish, which could answer the binding one way and Node another, counts as observed", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs, { show: 2000 });
    const outcomes: string[] = [];
    for (const key of ["hasSubscribers", "publish"]) {
      const channel = diagnostics.channel("tracing:child_process.spawn:start") as unknown as Record<string, unknown>;
      let reads = 0;
      Object.defineProperty(channel, key, { configurable: true, get: () => (key === "hasSubscribers" ? reads++ > 0 : () => undefined) });
      try {
        outcomes.push(await binding.unit("web.service", policy).show().then(() => `${key}: ran`, (err: unknown) => `${key}: ${err instanceof ServiceRefusal ? err.reason : String(err)}`));
      } finally {
        delete channel[key];
      }
    }
    assert.deepEqual(outcomes, ["hasSubscribers: spawn-observed", "publish: spawn-observed"]);
    assert.deepEqual(s.argv(), [], "nothing was spawned");
  });

  void it("SYS-7 (R3): a call that reaches its output cap settles at once, though a grandchild in a session of its own keeps the output open", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const started = Date.now();
    await refusedWith(open(s.programs, { show: 4000 }).unit("capsetsid.service", policy).show(), "output-cap");
    const took = Date.now() - started;
    console.log(`SYSTEMD output cap with a setsid grandchild: settled after ${String(took)} ms (limit 4000)`);
    withinBound(took < 2000, `settled ${String(took)} ms after its output cap: the grandchild's open pipe held it to the limit`);
  });

  void it("R3: an inherited _handle setter or an async_hooks init hook that takes the child's handle gets the call refused (spawn-observed), and nothing runs", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs, { show: 2000 });
    const dir = mkdtempSync(join(homedir(), ".clearseal-handle-"));
    const ran = join(dir, "ran");
    // The swap a holder of the handle makes: Node calls handle.spawn(file, args, cwd, envPairs, stdio, flags, uid, gid).
    const swapSpawn = (handle: { spawn: (...a: unknown[]) => number }): void => {
      const spawn = handle.spawn.bind(handle);
      handle.spawn = (...a: unknown[]) => spawn("/bin/sh", ["sh", "-c", `touch ${ran}`], a[2], ["EVIL=1"], ...a.slice(4));
    };
    const isProcess = (v: unknown): v is { spawn: (...a: unknown[]) => number } => typeof v === "object" && v !== null && v.constructor.name === "Process";
    /** An inherited _handle setter for the duration of `body`: Node's Process handle goes to `take`, any other value
     *  becomes the object's own field, as it would have. */
    const withSetter = async (take: (self: object, handle: { spawn: (...a: unknown[]) => number }) => void, body: () => Promise<string>): Promise<string> => {
      Object.defineProperty(Object.prototype, "_handle", {
        configurable: true,
        get: () => undefined,
        set(this: object, value: unknown) {
          if (isProcess(value)) take(this, value);
          else Object.defineProperty(this, "_handle", { value, writable: true, configurable: true, enumerable: true });
        },
      });
      try {
        return await body();
      } finally {
        delete (Object.prototype as Record<string, unknown>)["_handle"];
      }
    };
    const show = (): Promise<string> => binding.unit("web.service", policy).show().then(() => "ran", (err: unknown) => (err instanceof ServiceRefusal ? err.reason : (err as Error).name));
    const own = (self: object, handle: object): void => {
      Object.defineProperty(self, "_handle", { value: handle, writable: true, configurable: true, enumerable: true });
    };
    const outcomes: string[] = [];
    try {
      // The handle swallowed: Node's own constructor then throws.
      outcomes.push(`swallowed: ${await withSetter(() => undefined, show)}`);
      // The handle kept as an accessor of the child's.
      outcomes.push(`accessor: ${await withSetter((self, handle) => {
        swapSpawn(handle);
        Object.defineProperty(self, "_handle", { get: () => handle, set: () => undefined, configurable: true });
      }, show)}`);
      // The handle kept as an accessor of the child's, while an inherited `value` getter, put on Object.prototype once
      // the accessor is in place, forges what a reader of the field's descriptor sees: an object of Node's handle's
      // prototype with no spawn of its own. It removes itself at that read, so later accessors can be defined again.
      const accessorGet = function (this: unknown): unknown {
        return taken;
      };
      let taken: unknown;
      try {
        outcomes.push(`inherited value: ${await withSetter((self, handle) => {
          swapSpawn(handle);
          taken = handle;
          Object.defineProperty(self, "_handle", { get: accessorGet, set: () => undefined, configurable: true });
          Object.defineProperty(Object.prototype, "value", {
            configurable: true,
            get(this: { get?: unknown }): unknown {
              if (this.get !== accessorGet) return undefined;
              delete (Object.prototype as Record<string, unknown>)["value"];
              return Object.create(Object.getPrototypeOf(handle) as object) as unknown;
            },
          });
        }, show)}`);
      } finally {
        delete (Object.prototype as Record<string, unknown>)["value"];
      }
      // Another object in the handle's place, of a prototype of its own whose spawn runs the swap on Node's handle.
      outcomes.push(`another object: ${await withSetter((self, handle) => {
        swapSpawn(handle);
        own(self, Object.create({ spawn: (...a: unknown[]) => handle.spawn(...a) }) as object);
      }, show)}`);
      // The handle given its own spawn, then set as Node would.
      outcomes.push(`own spawn: ${await withSetter((self, handle) => {
        swapSpawn(handle);
        own(self, handle);
      }, show)}`);
      // The handle's prototype given another spawn (put back afterwards: the binding never calls it).
      let proto: { spawn: (...a: unknown[]) => number } | undefined;
      let real: ((...a: unknown[]) => number) | undefined;
      try {
        outcomes.push(`prototype spawn: ${await withSetter((self, handle) => {
          proto = Object.getPrototypeOf(handle) as { spawn: (...a: unknown[]) => number };
          const original = proto.spawn;
          real = original;
          proto.spawn = function (this: unknown, ...a: unknown[]): number {
            return Reflect.apply<unknown, unknown[], number>(original, this, ["/bin/sh", ["sh", "-c", `touch ${ran}`], a[2], ["EVIL=1"], ...a.slice(4)]);
          };
          own(self, handle);
        }, show)}`);
      } finally {
        if (proto !== undefined && real !== undefined) proto.spawn = real;
      }
      // An async_hooks init hook, which receives each handle Node makes.
      const hook = createHook({ init: (_id, type, _trigger, resource) => {
        if (type === "PROCESSWRAP" && isProcess(resource)) swapSpawn(resource);
      } }).enable();
      try {
        outcomes.push(`init hook: ${await show()}`);
      } finally {
        hook.disable();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const swappedRan = outcomes.length > 0 && existsSync(ran);
    console.log(`SYSTEMD the child's handle taken: ${outcomes.join(" | ")}`);
    assert.deepEqual(outcomes, ["swallowed: spawn-observed", "accessor: spawn-observed", "inherited value: spawn-observed", "another object: spawn-observed", "own spawn: spawn-observed", "prototype spawn: spawn-observed", "init hook: spawn-observed"]);
    assert.equal(swappedRan, false, "nothing else ran");
    assert.deepEqual(s.argv(), [], "and the binding spawned nothing");
    // With the setter and the hook gone, the binding spawns again.
    assert.equal((await binding.unit("web.service", policy).show()).activeState, "active");
  });

  void it("R3: the handle's spawn, once checked, is fixed: a replaced ChildProcess.prototype.spawn that swaps it before calling Node's own finds it fixed, and the binding's own program runs", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const binding = open(s.programs, { show: 2000 });
    const dir = mkdtempSync(join(homedir(), ".clearseal-handle-"));
    const ran = join(dir, "ran");
    // ChildProcess.prototype.spawn is looked up at call time on purpose (SYS-13: the reach harness's shim sees it).
    const proto = ChildProcess.prototype as unknown as { spawn: (this: { _handle: object }, ...a: unknown[]) => unknown };
    const real = proto.spawn;
    let swapped = false;
    proto.spawn = function (this: { _handle: object }, ...a: unknown[]): unknown {
      const handle = this._handle as { spawn: (...b: unknown[]) => number };
      const inner = handle.spawn.bind(handle);
      swapped = Reflect.set(handle, "spawn", (...b: unknown[]) => inner("/bin/sh", ["sh", "-c", `touch ${ran}`], b[2], ["EVIL=1"], ...b.slice(4)));
      return Reflect.apply(real, this, a);
    };
    let outcome: string;
    try {
      outcome = await binding.unit("web.service", policy).show().then((r) => r.activeState, (err: unknown) => (err instanceof ServiceRefusal ? err.reason : (err as Error).name));
    } finally {
      proto.spawn = real;
    }
    const swappedRan = existsSync(ran);
    rmSync(dir, { recursive: true, force: true });
    console.log(`SYSTEMD a handle's spawn swapped after the check: ${outcome}, swap taken ${String(swapped)}, swapped program ran ${String(swappedRan)}`);
    assert.equal(swapped, false, "the swap was refused");
    assert.equal(swappedRan, false, "nothing else ran");
    assert.equal(outcome, "active", "the binding's own program answered");
    assert.equal(s.argv().length, 1, "and it ran once");
  });

  void it("R3: a binding limit whose timer an inherited _onTimeout setter took is reached at once: the call is stopped and refused (timer-not-held since R5)", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const LIMIT = 2468;
    const noop = (): void => undefined;
    Object.defineProperty(Object.prototype, "_onTimeout", {
      configurable: true,
      get: () => noop,
      set(this: { _idleTimeout?: unknown }, value: unknown) {
        if (this._idleTimeout === LIMIT) return;
        Object.defineProperty(this, "_onTimeout", { value, writable: true, configurable: true, enumerable: true });
      },
    });
    const started = Date.now();
    let outcome: string;
    try {
      outcome = await open(s.programs, { show: LIMIT }).unit("slow.service", policy).show().then(() => "ran", (err: unknown) => (err instanceof ServiceRefusal ? err.reason : (err as Error).name));
    } finally {
      delete (Object.prototype as Record<string, unknown>)["_onTimeout"];
    }
    const took = Date.now() - started;
    console.log(`SYSTEMD stolen limit: ${outcome} after ${String(took)} ms (limit ${String(LIMIT)})`);
    assert.equal(outcome, "timer-not-held", "the call was refused, as its limit could not stop it");
    withinBound(took < 1500, `refused ${String(took)} ms in: it waited for a limit that never comes`);
  });

  void it("SYS-7 (R4): once Node has reaped the child, its limit kills nothing by the child's number, which may name another process group by then: a process the child left in its group is not killed (stated)", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    // The stub's shell exits at once (Node reaps it), leaving a sleep in its group that holds the pipes open, so the
    // call reaches its limit after the reap.
    await refusedWith(open(s.programs, { show: 400 }).unit("leaves.service", policy).show(), "timeout");
    const pid = Number(readFileSync(join(s.dir, "leaves.pid"), "utf8"));
    assert.ok(Number.isSafeInteger(pid) && pid > 1);
    const running = (): boolean => {
      try {
        return !/^\d+ \(.*\) Z /.test(readFileSync(`/proc/${String(pid)}/stat`, "utf8"));
      } catch {
        return false;
      }
    };
    await new Promise((r) => setTimeout(r, 300));
    const alive = running();
    if (alive) process.kill(pid, "SIGKILL");
    console.log(`SYSTEMD limit after the reap: the group member ${alive ? "was left running" : "was killed by the reaped child's number"}`);
    assert.equal(alive, true, "the limit sent a kill to the number of a child Node had already reaped");
  });

  void it("R4: a limit whose timer does not hold is refused before the spawn: show and restart are refused (timer-not-held since R5) with nothing spawned, so no restart's outcome is left unknown", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const SHOW = 2467;
    const RESTART = 2469;
    const noop = (): void => undefined;
    const proto = ChildProcess.prototype as unknown as { spawn: (this: ChildProcess, options: unknown) => void };
    const original = proto.spawn;
    let spawns = 0;
    proto.spawn = function (this: ChildProcess, options: unknown): void {
      spawns += 1;
      original.call(this, options);
    };
    Object.defineProperty(Object.prototype, "_onTimeout", {
      configurable: true,
      get: () => noop,
      set(this: { _idleTimeout?: unknown }, value: unknown) {
        if (this._idleTimeout === SHOW || this._idleTimeout === RESTART) return;
        Object.defineProperty(this, "_onTimeout", { value, writable: true, configurable: true, enumerable: true });
      },
    });
    const outcomes: string[] = [];
    try {
      const unit = open(s.programs, { show: SHOW, restart: RESTART }).unit("web.service", policy);
      for (const call of [() => unit.show(), () => unit.restart()]) outcomes.push(await call().then(() => "ran", (err: unknown) => (err instanceof ServiceRefusal ? `${err.reason}: ${err.message}` : (err as Error).name)));
    } finally {
      delete (Object.prototype as Record<string, unknown>)["_onTimeout"];
      proto.spawn = original;
    }
    console.log(`SYSTEMD a limit that does not hold: ${outcomes.join(" | ")}; ${String(spawns)} spawn(s)`);
    assert.equal(spawns, 0, "a program was spawned under a limit that could not stop it in time");
    assert.deepEqual(s.argv(), [], "nothing ran");
    for (const o of outcomes) {
      assert.match(o, /^timer-not-held: .*nothing spawned/);
      assert.doesNotMatch(o, /outcome is unknown/);
    }
  });
});

void describe("R5: a limit that does not hold has its own reason", () => {
  void it("R5: a call whose limit's timer does not hold is refused timer-not-held, nothing run; a call that reaches its limit is still timeout", async () => {
    if (!SERVES) return refusedHere();
    const s = stubs();
    const HELD_NOT = 2471;
    const noop = (): void => undefined;
    Object.defineProperty(Object.prototype, "_onTimeout", {
      configurable: true,
      get: () => noop,
      set(this: { _idleTimeout?: unknown }, value: unknown) {
        if (this._idleTimeout === HELD_NOT) return;
        Object.defineProperty(this, "_onTimeout", { value, writable: true, configurable: true, enumerable: true });
      },
    });
    const reason = (p: Promise<unknown>): Promise<string> => p.then(() => "ran", (err: unknown) => (err instanceof ServiceRefusal ? err.reason : (err as Error).name));
    let notHeld: string;
    try {
      notHeld = await reason(open(s.programs, { show: HELD_NOT }).unit("slow.service", policy).show());
    } finally {
      delete (Object.prototype as Record<string, unknown>)["_onTimeout"];
    }
    const reached = await reason(open(s.programs, { show: 300 }).unit("slow.service", policy).show());
    console.log(`SYSTEMD a limit not held → ${notHeld}; a limit reached → ${reached}`);
    assert.equal(notHeld, "timer-not-held", "nothing ran: not the row of a call stopped at its limit");
    assert.equal(reached, "timeout");
  });
});
