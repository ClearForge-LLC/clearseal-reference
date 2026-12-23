// CSR-WO-3000 §2 and FEEDBACK §0.1, §0.5: the four kernel reads on the live /proc of the host the suite runs on, each
// through a cage built from the tool's own pinned domain. Each test prints what it measured, so CI's Linux runner
// records its own figures on every run. Linux's: skipped elsewhere, as declared (scripts/declared-skips.mjs).

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ContainmentRefusal } from "../../core/src/containment/cage.ts";
import { ONLY_LINUX } from "../../core/test/fixtures/platform.ts";
import { definitions } from "../src/index.ts";
import { call, cageFor, dataOf, toolNamed } from "./helpers.ts";

const TOOLS = definitions({});
/** The file paths a tool's domain pins, for a tool whose every root is one file. */
const pinnedFiles = (name: string): string[] => (toolNamed(TOOLS, name).capability.containment_domain ?? []).map((e) => e.slice("fs:".length));

void describe("CSR-WO-3000: the kernel reads, live", () => {
  void it("host.status, network.summary and disk.mounts read live /proc, each only the files its domain pins", { skip: ONLY_LINUX }, async () => {
    const host = await call(toolNamed(TOOLS, "host.status"), {});
    const h = dataOf<{ uptime_seconds: number; load_1m: number; memory: Record<string, number | null> }>(host);
    assert.ok(h.uptime_seconds > 0 && (h.memory["MemTotal_kib"] ?? 0) > 0, host.text);
    const net = await call(toolNamed(TOOLS, "network.summary"), {});
    const n = dataOf<{ interfaces: { list: { name: string }[] }; sockets: { total: number }; unavailable: string[] }>(net);
    assert.ok(n.interfaces.list.some((i) => i.name === "lo"), net.text);
    const disk = await call(toolNamed(TOOLS, "disk.mounts"), {});
    const d = dataOf<{ total: number; mounts: { mount_point: string }[] }>(disk);
    assert.ok(d.mounts.some((m) => m.mount_point === "/"), disk.text);
    console.log(`HOSTLINUX live: uptime ${String(h.uptime_seconds)} s, ${String(n.interfaces.list.length)} interface(s), ${String(n.sockets.total)} bound socket(s), unavailable [${n.unavailable.join(",")}], ${String(d.total)} mount(s)`);
    for (const [name, r] of [["host.status", host], ["network.summary", net], ["disk.mounts", disk]] as const) {
      const files = pinnedFiles(name);
      for (const reach of r.reaches) assert.ok(reach.kind === "fs" && files.includes(reach.sink), `${name} reached ${reach.kind}:${reach.sink}`);
    }
  });

  void it("under each single-file domain the cage refuses every other /proc file, the node's own environment first", { skip: ONLY_LINUX }, async () => {
    for (const name of ["host.status", "network.summary", "disk.mounts"]) {
      for (const path of ["/proc/self/environ", "/proc/self/cmdline", "/proc/1/status"]) {
        await assert.rejects(cageFor(toolNamed(TOOLS, name)).open(path, "r"), (e: unknown) => e instanceof ContainmentRefusal, `${name} ${path}`);
      }
    }
  });

  void it("process.list reads /proc's names and /proc/<pid>/status alone, lists at most its limit, in pid order", { skip: ONLY_LINUX }, async () => {
    const started = performance.now();
    const r = await call(toolNamed(TOOLS, "process.list"), {});
    const ms = performance.now() - started;
    const all = dataOf<{ visible: number; shown: number; processes: { pid: number }[] }>(r);
    assert.ok(all.shown >= 1 && all.shown <= 200, r.text);
    const pids = all.processes.map((p) => p.pid);
    assert.deepEqual(pids, [...pids].sort((a, b) => a - b));
    const [first, ...rest] = r.reaches;
    assert.deepEqual([first?.kind, first?.sink], ["fs", "/proc"]);
    for (const reach of rest) assert.match(`${reach.kind}:${reach.sink}`, /^fs:\/proc\/[1-9][0-9]*\/status$/);
    console.log(`HOSTLINUX process.list: ${String(all.visible)} pid(s) visible, ${String(all.shown)} listed in ${ms.toFixed(0)} ms`);
    const one = dataOf<{ shown: number; processes: unknown[] }>(await call(toolNamed(TOOLS, "process.list"), { limit: 1 }));
    assert.equal(one.shown, 1);
    assert.equal(one.processes.length, 1);
  });

  void it("process.list answers no command line: each process has its seven fields only, and this test's own arguments appear nowhere", { skip: ONLY_LINUX }, async () => {
    const r = await call(toolNamed(TOOLS, "process.list"), { limit: 1000 });
    for (const p of dataOf<{ processes: Record<string, unknown>[] }>(r).processes) assert.deepEqual(Object.keys(p), ["pid", "ppid", "name", "state", "uid", "threads", "rss_kib"]);
    // This process's command line names this file; its status never does.
    assert.doesNotMatch(r.text, /reads\.test/);
  });
});
