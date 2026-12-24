// CSR-WO-3000 R1-2: process.list on a real /proc mounted hidepid=1, through the core's own cage. Another user's
// /proc/<pid> is listed there but cannot be searched; its status is counted as unreadable, and the call answers (the
// cage answers the kernel's permission error, CNT-16, not a containment refusal).
//
// It needs a /proc mounted so, which a user cannot make here: the CI job mounts one in a private mount and PID namespace
// (sudo, `.github/workflows/ci.yml`) and sets CLEARSEAL_HIDEPID=1; the namespace's first process is root's. Skipped
// elsewhere, as declared (scripts/declared-skips.mjs).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { describe, it } from "node:test";

import { processList } from "../src/processes.ts";
import { call } from "./helpers.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");

const PREPARED = process.env["CLEARSEAL_HIDEPID"] === "1" ? false : "not run: needs a /proc mounted hidepid=1 (CLEARSEAL_HIDEPID=1, set by the CI job that mounts one)";

void describe("CSR-WO-3000 R1-2: process.list on a real /proc mounted hidepid=1", () => {
  void it("the CI job mounts a /proc hidepid=1 in a private namespace and requires this test to run there, as another user than root", () => {
    const ci = readFileSync(join(REPO, ".github", "workflows", "ci.yml"), "utf8");
    const step = ci.split("\n").find((l) => l.includes("mount -t proc -o hidepid=1 proc /proc")) ?? "";
    assert.match(step, /^\s+sudo -n unshare --mount --pid --fork --propagation private -- sh -euc 'mount -t proc -o hidepid=1 proc \/proc; exec sudo -n -u "\$1" -- /);
    assert.match(step, / CLEARSEAL_HIDEPID=1 CLEARSEAL_MUST_RUN=packages\/host-linux\/test\/hidepid-real\.test\.ts node scripts\/test\.mjs packages\/host-linux\/test\/hidepid-real\.test\.ts' unshare "\$\(id -un\)"/);
  });

  void it("another user's pid is counted as unreadable and the call answers; no reach is refused", { skip: PREPARED }, async () => {
    // The last /proc line is the mount on top: the namespace keeps a copy of the host's below it.
    const proc = readFileSync("/proc/self/mounts", "utf8").split("\n").filter((l) => l.split(" ")[1] === "/proc").pop() ?? "";
    assert.match(proc, /hidepid=(?:1|noaccess)(?:,|\s)/, `this /proc is not mounted hidepid=1: ${proc}`);
    assert.notEqual(process.getuid?.(), 0, "run as a user hidepid binds");
    const r = await call(processList(), {});
    assert.equal(r.isError, false, r.text);
    const data = JSON.parse(r.text) as { visible: number; unreadable: number; shown: number; processes: { pid: number; uid: number }[] };
    assert.ok(data.unreadable >= 1, `root's first process of the namespace is unreadable: ${r.text}`);
    assert.ok(data.processes.some((p) => p.pid === process.pid), "this process is listed");
    assert.equal(data.shown, data.processes.length);
    assert.ok(r.reaches.every((reach) => reach.allowed), JSON.stringify(r.reaches.filter((reach) => !reach.allowed)));
  });
});
