// CSR-WO-2005 §1.5 item 4: the tour is a test. It runs end to end here, as `npm run tour` runs it, in a
// child process of its own, so it cannot rot. One test per step: each passes only if the tour printed
// that step's PASS line, so when a control stops refusing, the test named for its step goes red (the
// control-deletion rows name these). The step titles are checked against what the tour prints.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { withinBound } from "../../core/test/fixtures/wall-clock.ts";
import { LOCKDOWN_FLAGS } from "../../core/src/node/lockdown.ts";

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
  "A key forged inside a string",
];

/** Step 9's two halves (fix round 2, F2): each leaves one exec rule alone to refuse the fixture, so the
 *  deletion rows exec-domain-refused and exec-tools-forbidden each name their own half. */
const HALVES = ["the flag off and a domain: the domain rule alone refuses it", "the flag on and no domain: the flag alone refuses it"];

let run: { code: number | null; out: string; ms: number };

before(async () => {
  // Never throws: a failed tour is each step's finding, not the hook's.
  const t0 = performance.now();
  run = await new Promise((resolve) => {
    const child = spawn(process.execPath, [...LOCKDOWN_FLAGS, TOUR], { stdio: ["ignore", "pipe", "pipe"] });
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

  for (const [i, title] of HALVES.entries()) {
    void it(`tour step 9, half ${String(i + 1)}: ${title}`, () => {
      assert.ok(run.out.includes(`   PASS step 9 half ${String(i + 1)}: ${title}\n`), failure());
    });
  }

  void it("the tour prints exactly these steps, exits 0, leaves nothing behind, and takes under 60 s", () => {
    const printed = [...run.out.matchAll(/^== Step \d+ of \d+: (.*)$/gm)].map((m) => m[1]);
    assert.deepEqual(printed, STEPS, failure());
    assert.equal(run.code, 0, failure());
    assert.match(run.out, /^LEFTOVERS: none$/m);
    withinBound(run.ms < 60_000, `the tour took ${String(Math.round(run.ms))} ms`);
  });
});

void describe("the tour interrupted (fix round 2, F3)", () => {
  void it("a second SIGINT while the cleanup runs is ignored: the tour exits 130 and leaves no keys, CA or roots behind", { timeout: 60_000 }, async () => {
    // Its own temporary directory, so that the keys and the CA the tour makes can be counted; and a
    // cleanup that waits a second before removing anything, so that the second signal lands inside it.
    const temp = mkdtempSync(join(tmpdir(), "clearseal-tour-sigint-"));
    let base: string | undefined;
    let child: ReturnType<typeof spawn> | undefined;
    // CSR-WO-2013a R9: every wait ends before the test's own timeout, when the tour exits without the line or
    // at a deadline, so the `finally` below always runs and removes this test's directory.
    let deadline: NodeJS.Timeout | undefined;
    const expired = new Promise<never>((_resolve, reject) => {
      deadline = setTimeout(() => {
        reject(new Error("the tour did not print the awaited line within 45 s"));
      }, 45_000);
    });
    expired.catch(() => undefined);
    try {
      child = spawn(process.execPath, [...LOCKDOWN_FLAGS, TOUR], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp, TOUR_CLEANUP_PAUSE_MS: "1000" } });
      let out = "";
      const waiters: { text: string; resolve: () => void }[] = [];
      const take = (c: Buffer): void => {
        out += c.toString("utf8");
        for (const w of waiters.splice(0)) (out.includes(w.text) ? w.resolve : () => waiters.push(w))();
      };
      const running = child;
      running.stdout?.on("data", take);
      running.stderr?.on("data", take);
      const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => running.on("close", (code, signal) => resolve({ code, signal })));
      const printed = (text: string): Promise<void> =>
        Promise.race([
          new Promise<void>((resolve) => (out.includes(text) ? resolve() : waiters.push({ text, resolve }))),
          closed.then((end) => {
            if (!out.includes(text)) throw new Error(`the tour ended (${String(end.code)}, ${String(end.signal)}) before printing "${text}": ${out.split("\n").slice(-5).join(" | ")}`);
          }),
          expired,
        ]);
      // By step 4's end the shared node is up: its audit keys and the issuer's CA are on disk.
      await printed("PASS step 4: ");
      base = /^It works in (\S+) and/m.exec(out)?.[1];
      const made = readdirSync(temp);
      assert.ok(made.some((d) => d.startsWith("clearseal-audit-")) && made.some((d) => d.startsWith("clearseal-teaching-ca-")), `keys and the CA exist before the signal: ${made.join(", ")}`);
      running.kill("SIGINT");
      if (process.platform === "win32") {
        // Measured, not assumed: on Windows, kill() ends the process at once whatever the signal (Node's
        // documentation), so no handler runs. The README says the cleanup is for a console's Ctrl-C.
        const end = await closed;
        console.log(`WINDOWS-MEASURE platform=${process.platform} SIGINT sent by kill(): code ${String(end.code)}, signal ${String(end.signal)}, interrupted line ${String(out.includes("TOUR INTERRUPTED"))}, left ${String(readdirSync(temp).length)}`);
        assert.equal(out.includes("TOUR INTERRUPTED"), false);
        return;
      }
      await printed("TOUR INTERRUPTED (SIGINT): cleaning up");
      running.kill("SIGINT");
      const end = await Promise.race([closed, expired]);
      assert.deepEqual([end.code, end.signal], [130, null], `the tour's end: ${out.split("\n").slice(-5).join(" | ")}`);
      assert.match(out, /^TOUR SIGINT ignored: the cleanup is running$/m);
      assert.match(out, /^LEFTOVERS: none$/m);
      assert.deepEqual(readdirSync(temp), [], "no keys or CA left");
      assert.ok(base !== undefined && !existsSync(base), `the roots are gone: ${String(base)}`);
    } finally {
      clearTimeout(deadline);
      if (child !== undefined && child.exitCode === null && child.signalCode === null) {
        const gone = new Promise((resolve) => child?.once("close", resolve));
        child.kill("SIGKILL");
        await gone;
      }
      rmSync(temp, { recursive: true, force: true });
      if (base !== undefined) rmSync(base, { recursive: true, force: true });
    }
  });
});
