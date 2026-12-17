// CSR-WO-3003 §1 (the gate's G1; containment/RULES.md SYS-1 to SYS-12): the core's systemd binding behind
// cage.service. Hermetic tests run stub programs, owned by the test's user (the binding's `owner` seam), in a fresh
// directory under the home directory, because the binding refuses a program in a directory another user may write
// (the checkout's umask may leave it group-writable, and /tmp is everyone's). Option-injection names also run against
// the real systemctl's read-only `show` where systemd runs. Real restarts are in systemd-real.test.ts, on the CI
// runner only. Linux only: on any other platform each test asserts that and returns (the binding refuses there,
// which the start test below proves for every platform).

import assert from "node:assert/strict";
import { spawn as spawnLive } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { type CageEffects, ContainmentRefusal, RecordingCage, recordingCageFactory, withService } from "../../src/containment/cage.ts";
import { parseDomain } from "../../src/containment/domain.ts";
import { runReachHarness } from "../../src/containment/harness.ts";
import { cagePolicy } from "../../src/containment/cage.ts";
import { JOURNAL_MAX_LINES, JOURNAL_MAX_SINCE_SECONDS, type ServiceCall, ServiceRefusal, SystemdBinding, systemdService, SystemdUnavailable, type UnitHandle, vectorFor } from "../../src/containment/systemd.ts";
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

const LINUX = process.platform === "linux";
// A reference to spawn taken now, before any harness run patches the module, as a module loaded earlier would hold.
const capturedSpawn = spawnLive;
const UID = typeof process.getuid === "function" ? process.getuid() : -1;

// The stub systemctl: logs its argument vector and environment beside itself, then answers by the unit (its last
// argument). No PATH reaches it (the binding's child environment is LANG=C alone), so it uses builtins and absolute paths.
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
    loud.service) i=0; while [ $i -lt 2000 ]; do printf 'Id=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\\n'; i=$((i+1)); done; exit 0 ;;
    fail.service) printf 'Failed to show\\n' >&2; exit 1 ;;
    dup.service) printf 'Id=dup.service\\nId=dup.service\\nLoadState=loaded\\nActiveState=active\\nSubState=running\\nMainPID=7\\n'; exit 0 ;;
    signal.service) kill -9 $$ ;;
  esac
  printf 'Id=%s\\nLoadState=loaded\\nActiveState=active\\nSubState=running\\nMainPID=4242\\n' "$last"
  ;;
restart)
  case "$last" in restartfail.service) printf 'Job failed\\n' >&2; exit 1 ;; esac
  ;;
esac
`;
const JOURNALCTL = `#!/bin/sh
d=\${0%/*}
{ for a in "$@"; do printf '%s\\n' "$a"; done; printf '%s\\n' '--end--'; } >> "$d/argv.log"
case "$2" in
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
const cageOver = (binding: SystemdBinding, domain: string[], calls: ServiceCall[] = [], p = policy): RecordingCage => new RecordingCage(parseDomain(domain), withService(systemdService(binding, p)), undefined, undefined, p, (c) => calls.push(c));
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
    if (!LINUX) {
      assert.throws(() => SystemdBinding.open(), SystemdUnavailable);
      return;
    }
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
    // And a node's own default: off Linux, the real open refuses (no silent no-op).
    if (!LINUX) assert.throws(() => pinForTest(tools, compileSchema, DEFAULT_LIMITS), ContainmentConstructionError);
  });
});

void describe("CSR-WO-3003 §1: the binding's calls (SYS-4 to SYS-10)", () => {
  void it("SYS-5: show runs the fixed program with the fixed vector, the unit after --, environment LANG=C alone, and reads the status", async () => {
    if (!LINUX) return;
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
      assert.deepEqual(calls, [{ op: "show", unit: "web.service", outcome: "ok" }]);
    } finally {
      delete process.env["CLEARSEAL_LEAK_SENTINEL"];
    }
  });

  void it("SYS-1: an unpinned unit, an option-spelled one and an out-of-grammar one are refused with nothing spawned", async () => {
    if (!LINUX) return;
    const s = stubs();
    const binding = open(s.programs);
    const cage = cageOver(binding, ["svc:web.service"]);
    await assert.rejects(cage.service("db.service"), ContainmentRefusal);
    await assert.rejects(cage.service("web"), ContainmentRefusal);
    await assert.rejects(cage.service("--help.service"), ContainmentRefusal);
    assert.throws(() => parseDomain(["svc:--help.service"]), /never beginning with -/);
    // The binding's own grammar check, for any cage that would hand it a name: refused before a spawn.
    for (const name of ["-x.service", "--help", "web", "web.service --help", "a/b.service"]) await refusedWith(systemdService(binding, policy)(name), "not-a-unit");
    assert.deepEqual(s.argv(), [], "nothing was spawned");
  });

  void it("SYS-5, §3: every name the wider grammar admits stays one argument after -- or in --unit=, never an option", async () => {
    if (!LINUX) return;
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
      assert.deepEqual(calls[2 * i + 1], ["--system", `--unit=${name}`, "--lines=5", `--since=@${String(1_800_000_000 - 60)}`, "--output=short-iso", "--no-pager", "--quiet"]);
    });
    assert.throws(() => parseDomain([`svc:${"a".repeat(248)}.service`]), /at most 255 characters/);
  });

  void it("SYS-5, §3: against the real systemctl, each such name is shown as its own not-found unit, never read as an option", async () => {
    if (!LINUX || !existsSync("/run/systemd/system")) {
      console.log(`SYSTEMD real show: skipped (${LINUX ? "systemd is not running here" : process.platform})`);
      return;
    }
    const binding = SystemdBinding.open();
    for (const name of [`csr-wo3003-absent-${randomBytes(4).toString("hex")}.service`, "\\x2dhelp.service", "x\\x2d--help.service", "unit@inst_1.service", "a:b.service", "UPPER.service", `${"a".repeat(247)}.service`]) {
      const st = await binding.unit(name, readOnly).show();
      console.log(`SYSTEMD real show ${name.slice(0, 40)}: Id=${st.id.slice(0, 40)} LoadState=${st.loadState}`);
      assert.deepEqual([st.id, st.loadState, st.mainPid], [name, "not-found", null]);
    }
  });

  void it("SYS-8: a unit systemd names otherwise (an alias) is refused, and restart never runs for it", async () => {
    if (!LINUX) return;
    const s = stubs();
    const calls: ServiceCall[] = [];
    const h = (await cageOver(open(s.programs), ["svc:alias.service"], calls).service("alias.service")) as UnitHandle;
    await refusedWith(h.show(), "unit-differs");
    await refusedWith(h.restart(), "unit-differs");
    assert.deepEqual(s.argv().map((a) => a[0]), ["show", "show"], "the restart vector was never spawned");
    assert.deepEqual(calls, [{ op: "show", unit: "alias.service", outcome: "refused", reason: "unit-differs" }, { op: "restart", unit: "alias.service", outcome: "refused", reason: "unit-differs" }]);
  });

  void it("SYS-10: restart runs show then restart for a state-changing tool, and is refused a read_only one with nothing spawned", async () => {
    if (!LINUX) return;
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
    if (!LINUX) return;
    const s = stubs();
    const h = open(s.programs).unit("web.service", policy);
    assert.deepEqual(await h.journal({ lines: 2, sinceSeconds: 3600 }), ["2026-12-17T10:00:00+00:00 host web[1]: one", "2026-12-17T10:00:01+00:00 host web[1]: two"]);
    for (const bad of [{ lines: 0, sinceSeconds: 1 }, { lines: JOURNAL_MAX_LINES + 1, sinceSeconds: 1 }, { lines: 1.5, sinceSeconds: 1 }, { lines: "5", sinceSeconds: 1 }, { lines: 1, sinceSeconds: JOURNAL_MAX_SINCE_SECONDS + 1 }, { lines: 1, sinceSeconds: -1 }, { lines: 1 }, null]) await refusedWith(h.journal(bad as never), "argument");
    assert.equal(s.argv().length, 1, "only the good request spawned");
  });

  void it("SYS-7: a non-zero exit, a signal, a slow child and a loud one are each refused by name", async () => {
    if (!LINUX) return;
    const s = stubs();
    const binding = open(s.programs, { show: 300 });
    // Through journal first: its output is the caller's lines, so nothing but these checks refuses them.
    const read = { lines: 10, sinceSeconds: 60 };
    await refusedWith(binding.unit("fail.service", policy).journal(read), "exit");
    await refusedWith(binding.unit("signal.service", policy).journal(read), "signal");
    await refusedWith(binding.unit("loud.service", policy).journal(read), "output-cap");
    await refusedWith(binding.unit("fail.service", policy).show(), "exit");
    await refusedWith(binding.unit("signal.service", policy).show(), "signal");
    const t0 = performance.now();
    await refusedWith(binding.unit("slow.service", policy).show(), "timeout");
    withinBound(performance.now() - t0 < 3000, "the slow child, and the grandchild holding its pipes, were stopped at the limit");
    await refusedWith(binding.unit("loud.service", policy).show(), "output-cap");
    await refusedWith(binding.unit("dup.service", policy).show(), "malformed-output");
  });

  void it("SYS-4: a program changed after start is refused before it runs", async () => {
    if (!LINUX) return;
    const s = stubs();
    const binding = open(s.programs);
    await binding.unit("web.service", policy).show();
    writeFileSync(s.programs.systemctl, `${SYSTEMCTL}\n# swapped\n`);
    await refusedWith(binding.unit("web.service", policy).show(), "program-changed");
    assert.equal(s.argv().length, 1, "the swapped program never ran");
  });

  void it("SYS-9: each call through a served tool's cage is a service-call row, by the caller, naming the operation, unit and outcome", async () => {
    if (!LINUX) return;
    const s = stubs();
    const binding = open(s.programs);
    const restarter: PinnableTool = { name: "restarter", description: "Restarts web.", inputSchema: { type: "object" }, capability: tag("restarter", { capability_class: "state_change", containment_domain: ["svc:web.service"] }), handler: async (_a, ctx) => {
      const h = (await ctx.cage.service("web.service")) as UnitHandle;
      await h.show();
      await h.journal({ lines: 0, sinceSeconds: 1 }).catch(() => undefined);
      return { content: [] };
    } };
    const audits: string[] = [];
    const registry = pinForTest([restarter], compileSchema, DEFAULT_LIMITS, true, { cageFor: (d, p) => recordingCageFactory(d, p, withService(systemdService(binding, p))) });
    const t = await startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new TestBearerVerifier(), requestStateKey: randomBytes(32), audit: (e, f) => audits.push(`${e} ${JSON.stringify(f)}`) });
    try {
      const r = await modern(t, "tools/call", { name: "restarter", arguments: {} });
      assert.equal(r.status, 200, r.text);
    } finally {
      await t.close();
    }
    const rows = audits.filter((a) => a.startsWith("service-call "));
    console.log(`SYSTEMD audit ${rows.join(" | ")}`);
    assert.deepEqual(rows.map((a) => JSON.parse(a.slice("service-call ".length)) as Record<string, unknown>).map((f) => [f["tool"], f["op"], f["unit"], f["outcome"], f["reason"]]), [["restarter", "show", "web.service", "ok", undefined], ["restarter", "journal", "web.service", "refused", "argument"]]);
  });
});

void describe("CSR-WO-3003 §1: the reach harness and the binding's spawn (SYS-11)", () => {
  const harnessTool = (name: string, domain: string[], handler: PinnableTool["handler"]) => ({ name, domain, capabilityClass: "state_change", handler, corpus: [{}] });

  void it("the binding's spawn for a declared unit is admitted; the same spawn for an undeclared unit, and any other child process, is red", async () => {
    if (!LINUX) return;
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
    if (!LINUX) return;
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
    assert.deepEqual(vectorFor("journal", "-x", { lines: 3, since: 9 }), ["--system", "--unit=-x", "--lines=3", "--since=@9", "--output=short-iso", "--no-pager", "--quiet"]);
  });

  void it("a cage with no binding still refuses every service by default: no binding, no service", async () => {
    const effectsFree: CageEffects | undefined = undefined;
    const c = new RecordingCage(parseDomain(["svc:web.service"]), effectsFree);
    await assert.rejects(c.service("web.service"));
  });
});
