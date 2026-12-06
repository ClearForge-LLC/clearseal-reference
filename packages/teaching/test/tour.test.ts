// CSR-WO-2005 §1.5 item 4: the tour is a test. It runs end to end here, as `npm run tour` runs it, in a
// child process of its own, so it cannot rot. One test per step: each passes only if the tour printed
// that step's PASS line, so when a control stops refusing, the test named for its step goes red (the
// control-deletion rows name these). The step titles are checked against what the tour prints.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const TOUR = fileURLToPath(new URL("./tour/tour.ts", import.meta.url));

/** The tour's steps, by title, in order. */
const STEPS = [
  "An edited description",
  "An undeclared sink",
  "Unsigned messages",
  "A state-changing call without approval",
  "A token minted for a different server",
  "Rule-of-Two is a person's",
  "Rule-of-Two cannot be bypassed by dropping elevated",
  "owned_state without a basis",
  "The exec fixture",
  "A window is one principal's",
  "Rate limit and tripwire",
  "The audit chain",
];

let run: { code: number | null; out: string; ms: number };

before(async () => {
  // Never throws: a failed tour is each step's finding, not the hook's.
  const t0 = performance.now();
  run = await new Promise((resolve) => {
    const child = spawn(process.execPath, [TOUR], { stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (c: Buffer) => chunks.push(c));
    child.stderr.on("data", (c: Buffer) => chunks.push(c));
    const timer = setTimeout(() => child.kill("SIGTERM"), 120_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out: Buffer.concat(chunks).toString("utf8"), ms: performance.now() - t0 });
    });
  });
  console.log(run.out);
});

const failure = (): string => /^TOUR FAILED.*$/m.exec(run.out)?.[0] ?? `exit ${String(run.code)}; the last lines: ${run.out.split("\n").slice(-6).join(" | ")}`;

void describe("npm run tour (CSR-WO-2005 §1.5)", () => {
  for (const [i, title] of STEPS.entries()) {
    void it(`tour step ${String(i + 1)}: ${title}`, () => {
      assert.ok(run.out.includes(`PASS step ${String(i + 1)}: ${title} (`), failure());
    });
  }

  void it("the tour prints exactly these steps, exits 0, leaves nothing behind, and takes under 60 s", () => {
    const printed = [...run.out.matchAll(/^== Step \d+ of \d+: (.*)$/gm)].map((m) => m[1]);
    assert.deepEqual(printed, STEPS, failure());
    assert.equal(run.code, 0, failure());
    assert.match(run.out, /^LEFTOVERS: none$/m);
    assert.ok(run.ms < 60_000, `the tour took ${String(Math.round(run.ms))} ms`);
  });
});
