// CSR-WO-3000 §2: the reach test. The core's reach harness runs every tool over its own corpus, under a cage built from
// its pinned domain, while a shim watches the process's own routes out (fs, net, http, fetch, child_process): every
// sink a tool reaches lies inside what it declares, and each tool with one entry of its domain taken away goes red,
// naming the sink. Linux's: the reads are of /proc and the fence's post-open checks are Linux's (CNT-3); skipped
// elsewhere, as declared (scripts/declared-skips.mjs).

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { after, describe, it } from "node:test";

import { formatVerdicts, type HarnessTool, runReachHarness } from "../../core/src/containment/harness.ts";
import type { PinnableTool } from "../../core/src/pinning/manifest.ts";
import { ONLY_LINUX } from "../../core/test/fixtures/platform.ts";
import { definitions } from "../src/index.ts";
import { freshRoot, refusedHere, removeMade, SERVES, stubSystemd, toolNamed } from "./helpers.ts";

after(removeMade);

/** Each tool's own corpus: the arguments the harness runs its handler with. */
const CORPUS: Record<string, readonly Record<string, unknown>[]> = {
  "host.status": [{}],
  "network.summary": [{}],
  "disk.mounts": [{}],
  "process.list": [{}, { limit: 1 }],
  "file.read": [{ path: "notes.txt" }, { path: "sub/f.txt" }],
  "file.create": [{ path: "made.txt", text: "x" }, { path: "sub/made.txt", text: "y" }],
  "dir.list": [{}, { path: "sub" }],
  "service.status": [{ unit: "web.service" }],
  "service.journal": [{ unit: "web.service" }, { unit: "web.service", lines: 5, since_seconds: 60 }],
  "service.restart": [{ unit: "web.service" }],
};

/** A tool as the harness takes it, with its pinned domain, or another one in its place. */
const harnessed = (t: PinnableTool, domain: readonly string[] | null = t.capability.containment_domain): HarnessTool => ({ name: t.name, domain, capabilityClass: t.capability.capability_class, handler: t.handler, corpus: CORPUS[t.name] ?? [] });

/** A root holding what the file tools' corpus names. */
function filesRoot(): string {
  const { root } = freshRoot();
  mkdirSync(`${root}/sub`);
  writeFileSync(`${root}/notes.txt`, "hello");
  writeFileSync(`${root}/sub/f.txt`, "inside");
  return root;
}

void describe("CSR-WO-3000 §2: every sink a tool reaches is one it declares", () => {
  void it("the kernel reads and the file tools reach only their declared sinks, and every sink they reach is named", { skip: ONLY_LINUX }, async () => {
    const root = filesRoot();
    const tools = definitions({ HOSTLINUX_ROOT: root }).map((t) => harnessed(t));
    const verdicts = await runReachHarness(tools);
    assert.deepEqual(verdicts.filter((v) => !v.pass).map((v) => v.tool), [], formatVerdicts(verdicts));
    const sinks = (name: string): string[] => [...new Set(verdicts.find((v) => v.tool === name)?.reaches.map((r) => `${r.kind}:${r.sink}`) ?? [])].sort();
    assert.deepEqual(sinks("host.status"), ["fs:/proc/loadavg", "fs:/proc/meminfo", "fs:/proc/uptime"]);
    assert.deepEqual(sinks("disk.mounts"), ["fs:/proc/self/mountinfo"]);
    for (const sink of sinks("network.summary")) assert.match(sink, /^fs:\/proc\/net\/(?:dev|tcp6?|udp6?)$/);
    for (const sink of sinks("process.list")) assert.match(sink, /^fs:\/proc(?:\/[1-9][0-9]*\/status)?$/);
    assert.deepEqual(sinks("file.read"), [`fs:${root}/notes.txt`, `fs:${root}/sub/f.txt`]);
    assert.deepEqual(sinks("file.create"), [`fs:${root}/made.txt`, `fs:${root}/sub/made.txt`]);
    assert.deepEqual(sinks("dir.list"), [`fs:${root}`, `fs:${root}/sub`]);
  });

  void it("each tool with an entry of its domain taken away goes red, naming the undeclared sink", { skip: ONLY_LINUX }, async () => {
    const root = filesRoot();
    const { root: elsewhere } = freshRoot();
    const tools = definitions({ HOSTLINUX_ROOT: root });
    const narrowed = [
      harnessed(toolNamed(tools, "host.status"), ["fs:/proc/loadavg", "fs:/proc/uptime"]),
      harnessed(toolNamed(tools, "network.summary"), ["fs:/proc/net/tcp", "fs:/proc/net/tcp6", "fs:/proc/net/udp", "fs:/proc/net/udp6"]),
      harnessed(toolNamed(tools, "disk.mounts"), ["fs:/proc/self/stat"]),
      harnessed(toolNamed(tools, "process.list"), ["fs:/proc/self"]),
      { ...harnessed(toolNamed(tools, "file.read"), [`fs:${elsewhere}`]), corpus: [{ path: "notes.txt" }] },
      { ...harnessed(toolNamed(tools, "dir.list"), [`fs:${elsewhere}`]), corpus: [{}] },
    ];
    const verdicts = await runReachHarness(narrowed);
    // The cage's refusal ends each run, so the harness also marks the tool "no run completed"; the sink is the fs reach.
    const undeclared = Object.fromEntries(verdicts.map((v) => [v.tool, [v.pass, [...new Set(v.undeclared.filter((o) => o.kind === "fs").map((o) => `${o.kind}:${o.sink}`))].sort()]]));
    assert.deepEqual(undeclared, {
      "host.status": [false, ["fs:/proc/meminfo"]],
      "network.summary": [false, ["fs:/proc/net/dev"]],
      "disk.mounts": [false, ["fs:/proc/self/mountinfo"]],
      "process.list": [false, ["fs:/proc"]],
      "file.read": [false, [`fs:${root}/notes.txt`]],
      "dir.list": [false, [`fs:${root}`]],
    }, formatVerdicts(verdicts));
  });

  void it("the service tools reach only their declared units through the binding, and a unit taken from a domain goes red", { skip: ONLY_LINUX }, async () => {
    if (!SERVES) return refusedHere();
    const s = stubSystemd();
    const tools = definitions({ HOSTLINUX_UNITS: "web.service", HOSTLINUX_RESTART_UNITS: "web.service" }).filter((t) => t.name.startsWith("service."));
    const verdicts = await runReachHarness(tools.map((t) => harnessed(t)), { binding: s.binding });
    assert.deepEqual(verdicts.filter((v) => !v.pass).map((v) => v.tool), [], formatVerdicts(verdicts));
    const restart = verdicts.find((v) => v.tool === "service.restart");
    assert.ok(restart?.reaches.some((r) => r.kind === "spawn" && r.unit === "web.service" && r.write === true), formatVerdicts(verdicts));
    const narrowed = await runReachHarness(tools.map((t) => harnessed(t, ["svc:db.service"])), { binding: s.binding });
    for (const v of narrowed) assert.ok(!v.pass && v.undeclared.some((o) => o.kind === "svc" && o.sink === "web.service"), formatVerdicts(narrowed));
  });
});
