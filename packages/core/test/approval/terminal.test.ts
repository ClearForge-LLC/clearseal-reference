// CSR-WO-3000 R1-1 (approval/RULES.md APR-40): the stderr notifier writes each approval link and code to standard error,
// so a node starts with it only when standard error is an interactive terminal. A journal stream, a regular file and a
// pipe can each be read back (by a tool the node serves, among others), and each refuses start, naming the webhook
// notifier. A real node through the entry, for each kind; under a pseudo-terminal the same node starts.
//
// The kinds are Linux's: on Linux the stream the service manager gives a unit is a Unix socket (what spawn's "pipe" is,
// checked below), a FIFO is mkfifo's, and the pseudo-terminal is util-linux's `script`. Skipped elsewhere, as declared
// (scripts/declared-skips.mjs); the regular file is every platform's.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { closeSync, constants, fstatSync, mkdtempSync, openSync, readFileSync, readSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { after, describe, it } from "node:test";

import { LOCKDOWN_FLAGS } from "../../src/node/lockdown.ts";
import { ONLY_LINUX } from "../fixtures/platform.ts";
import { cleanEnv, ENTRY_SOURCE, REPO, TEACHING_CONFIG } from "../node/process.ts";

const dir = mkdtempSync(join(tmpdir(), "clearseal-terminal-"));
after(() => rmSync(dir, { recursive: true, force: true }));

/** The teaching edition's node with the listener backend and the stderr notifier (the default). */
const env = (): Record<string, string> => {
  const config: Record<string, string> = { ...TEACHING_CONFIG };
  delete config["APPROVAL_NOTIFIER"];
  delete config["APPROVAL_WEBHOOK_URL"];
  delete config["APPROVAL_WEBHOOK_ALLOW_PRIVATE"];
  return cleanEnv(config);
};
const ARGS = [...LOCKDOWN_FLAGS, ENTRY_SOURCE];
const REFUSED = /APPROVAL_NOTIFIER=stderr writes each approval link and code to standard error, which is not an interactive terminal here.*APR-40.*Set APPROVAL_NOTIFIER=webhook/s;

/** Runs the node with fd 2 as given, to its exit or its listening line (then stops it): stdout, and whether it listened. */
function run(stderr: number | "pipe"): Promise<{ stdout: string; stderr: string; listened: boolean; code: number | null }> {
  const child = spawn(process.execPath, ARGS, { env: env(), cwd: REPO, stdio: ["ignore", "pipe", stderr] });
  let stdout = "";
  let err = "";
  child.stderr?.on("data", (c: Buffer) => (err += c.toString("utf8")));
  return new Promise((resolve) => {
    let listened = false;
    const timer = setTimeout(() => child.kill(), 20_000);
    child.stdout?.on("data", (c: Buffer) => {
      stdout += c.toString("utf8");
      if (!listened && stdout.includes("listening on")) {
        listened = true;
        child.kill();
      }
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr: err, listened, code });
    });
  });
}

void describe("APR-40 (CSR-WO-3000 R1-1): the stderr notifier only to an interactive terminal", () => {
  void it("standard error a regular file: start is refused, naming the webhook notifier, and the file holds no link", async () => {
    const path = join(dir, "stderr.log");
    const fd = openSync(path, "w");
    const r = await run(fd);
    closeSync(fd);
    const text = readFileSync(path, "utf8");
    assert.equal(r.listened, false, r.stdout);
    assert.notEqual(r.code, 0);
    assert.match(text, REFUSED);
    assert.doesNotMatch(text, /\/approval\/link\//);
  });

  void it("standard error a Unix stream socket, as the service manager's journal stream is: start is refused", { skip: ONLY_LINUX }, async () => {
    const probe = spawnSync(process.execPath, ["-e", "process.stdout.write(String(require('node:fs').fstatSync(2).isSocket()))"], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
    assert.equal(probe.stdout, "true", "spawn's pipe is a Unix socket here");
    const r = await run("pipe");
    assert.equal(r.listened, false, r.stdout);
    assert.notEqual(r.code, 0);
    assert.match(r.stderr, REFUSED);
  });

  void it("standard error a FIFO: start is refused", { skip: ONLY_LINUX }, async () => {
    const fifo = join(dir, "stderr.fifo");
    assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
    const reader = openSync(fifo, constants.O_RDONLY | constants.O_NONBLOCK);
    const writer = openSync(fifo, constants.O_WRONLY);
    assert.ok(fstatSync(writer).isFIFO());
    const r = await run(writer);
    closeSync(writer);
    const buffer = Buffer.alloc(65_536);
    let text = "";
    for (;;) {
      let n: number;
      try {
        n = readSync(reader, buffer, 0, buffer.length, null);
      } catch {
        break;
      }
      if (n === 0) break;
      text += buffer.toString("utf8", 0, n);
    }
    closeSync(reader);
    assert.equal(r.listened, false, r.stdout);
    assert.notEqual(r.code, 0);
    assert.match(text, REFUSED);
  });

  void it("standard error an interactive terminal (a pseudo-terminal): the same node starts", { skip: ONLY_LINUX }, async () => {
    const quote = (a: string): string => `'${a.replace(/'/g, "'\\''")}'`;
    const command = [process.execPath, ...ARGS].map(quote).join(" ");
    const child = spawn("script", ["-qfec", command, "/dev/null"], { env: env(), cwd: REPO, stdio: ["pipe", "pipe", "pipe"], detached: true });
    const closed = new Promise<void>((resolve) => child.on("close", () => resolve()));
    let out = "";
    const listened = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 20_000);
      const on = (c: Buffer): void => {
        out += c.toString("utf8");
        if (out.includes("listening on")) {
          clearTimeout(timer);
          resolve(true);
        }
      };
      child.stdout.on("data", on);
      child.stderr.on("data", on);
      child.on("close", () => {
        clearTimeout(timer);
        resolve(false);
      });
    });
    if (child.pid !== undefined && child.exitCode === null) process.kill(-child.pid, "SIGTERM");
    await closed;
    assert.ok(listened, out);
    assert.doesNotMatch(out, /APR-40/);
  });
});
