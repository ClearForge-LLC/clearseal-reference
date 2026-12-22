// CSR-WO-2013 §0 Q1: what a temporary file renamed over a path guarantees on this platform, measured with
// Node's own fs and nothing else (no openat, renameat or openat2). Each guarantee §1.1 relies on is asserted;
// each platform difference is printed as a REPLACE-MEASURE line for FEEDBACK.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { linkSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { open, rename, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import process from "node:process";

const BASE = mkdtempSync(join(tmpdir(), "clearseal-replace-probe-"));
after(() => {
  rmSync(BASE, { recursive: true, force: true });
});

const measure = (what: string): void => {
  console.log(`REPLACE-MEASURE platform=${process.platform} ${what}`);
};

/** Rename errors seen by this process's own replaces, by code: counted, never thrown, so every platform prints numbers. */
const renameErrors: Record<string, number> = {};

/** The shape §1.1 builds: a temporary file in the same directory, every byte written and synced, renamed over
 *  `path` with its handle still open, then the path's dev/ino compared with the handle's (bigint, so a 64-bit
 *  inode is compared exactly). Returns what the comparison found; a failed rename removes the temporary file. */
async function replaceRaw(path: string, bytes: Uint8Array): Promise<"same" | "different" | "rename-failed"> {
  const tmp = `${path}.clearseal-replace-${randomBytes(12).toString("hex")}`;
  const h = await open(tmp, "wx");
  try {
    await h.writeFile(bytes);
    await h.sync();
    try {
      await rename(tmp, path);
    } catch (err) {
      const code = String((err as { code?: unknown }).code);
      renameErrors[code] = (renameErrors[code] ?? 0) + 1;
      await unlink(tmp).catch(() => undefined);
      return "rename-failed";
    }
    const [fd, named] = [await h.stat({ bigint: true }), lstatSync(path, { bigint: true })];
    return fd.dev === named.dev && fd.ino === named.ino ? "same" : "different";
  } finally {
    await h.close();
  }
}

/** A child process running `code` with `args`; resolves with its exit code and output. */
function child(code: string, args: string[]): Promise<{ status: number | null; out: string }> {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, ["-e", code, ...args], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    c.stdout.on("data", (d: Buffer) => (out += d.toString()));
    c.on("close", (status) => {
      resolve({ status, out });
    });
  });
}

// A writer for the child processes: replaces the file `n` times with its own whole bytes, counting errors by code.
const WRITER = `
const { open, rename, unlink } = require("node:fs/promises");
const { randomBytes } = require("node:crypto");
const [path, fill, len, n] = process.argv.slice(1);
const bytes = Buffer.alloc(Number(len), fill);
const errors = {};
(async () => {
  for (let i = 0; i < Number(n); i++) {
    const tmp = path + ".clearseal-replace-" + randomBytes(12).toString("hex");
    const h = await open(tmp, "wx");
    await h.writeFile(bytes); await h.sync(); await h.close();
    try { await rename(tmp, path); } catch (e) { errors[e.code] = (errors[e.code] ?? 0) + 1; await unlink(tmp).catch(() => {}); }
  }
  process.stdout.write(JSON.stringify(errors));
})();
`;

// A reader for the child processes: reads the file until told to stop, and reports every content it saw that
// is not one of the allowed whole contents, and every error by code.
const READER = `
const { readFileSync, existsSync } = require("node:fs");
const [path, stop, ...allowed] = process.argv.slice(1);
let reads = 0, torn = 0; const errors = {};
while (!existsSync(stop)) {
  try { const s = readFileSync(path, "latin1"); reads++; if (!allowed.some((a) => { const [c, l] = a.split(":"); return s === c.repeat(Number(l)); })) torn++; }
  catch (e) { errors[e.code] = (errors[e.code] ?? 0) + 1; }
}
process.stdout.write(JSON.stringify({ reads, torn, errors }));
`;

void describe("temporary file and rename, on this platform (§0 Q1)", () => {
  void it("a hard link planted at the path: the rename replaces the name, and the other link's file is byte for byte unchanged", async () => {
    const dir = mkdtempSync(join(BASE, "link-"));
    const outside = join(dir, "outside.txt");
    writeFileSync(outside, "outside bytes");
    let linked = true;
    try {
      linkSync(outside, join(dir, "note.txt"));
    } catch (err) {
      linked = false;
      measure(`hard link not creatable (${String((err as { code?: unknown }).code)})`);
    }
    if (!linked) return;
    await replaceRaw(join(dir, "note.txt"), Buffer.from("new note"));
    assert.equal(readFileSync(outside, "utf8"), "outside bytes");
    assert.equal(readFileSync(join(dir, "note.txt"), "utf8"), "new note");
    assert.equal(statSync(outside).nlink, 1);
    measure("hard link at the path: other link unchanged, nlink back to 1");
  });

  void it("a symbolic link at the path: the rename replaces the link itself, never its target", async () => {
    const dir = mkdtempSync(join(BASE, "sym-"));
    writeFileSync(join(dir, "target.txt"), "target bytes");
    try {
      symlinkSync(join(dir, "target.txt"), join(dir, "note.txt"));
    } catch (err) {
      measure(`symlink not creatable (${String((err as { code?: unknown }).code)})`);
      return;
    }
    await replaceRaw(join(dir, "note.txt"), Buffer.from("new note"));
    assert.equal(readFileSync(join(dir, "target.txt"), "utf8"), "target bytes");
    assert.equal(lstatSync(join(dir, "note.txt")).isSymbolicLink(), false);
    measure("symlink at the path: replaced, target unchanged");
  });

  void it("a directory can be synced after the rename, or the platform refuses it (measured)", async () => {
    const dir = mkdtempSync(join(BASE, "dsync-"));
    try {
      const d = await open(dir, "r");
      try {
        await d.sync();
        measure("directory open r + fsync: ok");
      } finally {
        await d.close();
      }
    } catch (err) {
      measure(`directory open r + fsync: ${String((err as { code?: unknown }).code)}`);
    }
  });

  void it("a replace superseded by a later one: what the first handle's fstat shows (measured)", async () => {
    const dir = mkdtempSync(join(BASE, "superseded-"));
    const path = join(dir, "note.txt");
    writeFileSync(path, "old");
    const first = await open(`${path}.clearseal-replace-first`, "wx");
    try {
      await first.writeFile("first");
      await rename(`${path}.clearseal-replace-first`, path);
      const named = lstatSync(path, { bigint: true });
      const mine = await first.stat({ bigint: true });
      measure(`after its rename: path dev/ino ${named.dev === mine.dev && named.ino === mine.ino ? "equals" : "DIFFERS FROM"} the handle's; nlink ${String(mine.nlink)}`);
      assert.equal(named.ino, mine.ino);
      const r = await replaceRaw(path, Buffer.from("second"));
      const after = await first.stat({ bigint: true });
      measure(`superseded by a later replace (${r}): the first handle's nlink is ${String(after.nlink)}`);
    } finally {
      await first.close();
    }
  });

  void it("a reader in another process over 300 replaces sees the old file or the new file, never a part", async () => {
    const dir = mkdtempSync(join(BASE, "reader-"));
    const path = join(dir, "note.txt");
    const stop = join(dir, "stop");
    writeFileSync(path, "a".repeat(100_000));
    const reader = child(READER, [path, stop, "a:100000", "b:10"]);
    const outcomes: Record<string, number> = {};
    for (let i = 0; i < 300; i++) {
      const o = await replaceRaw(path, Buffer.from(i % 2 === 0 ? "b".repeat(10) : "a".repeat(100_000)));
      outcomes[o] = (outcomes[o] ?? 0) + 1;
    }
    writeFileSync(stop, "");
    const r = await reader;
    const seen = JSON.parse(r.out) as { reads: number; torn: number; errors: Record<string, number> };
    measure(`reader over 300 replaces: writer dev/ino after rename ${JSON.stringify(outcomes)}, rename errors ${JSON.stringify(renameErrors)}; reader ${String(seen.reads)} reads, ${String(seen.torn)} torn, errors ${JSON.stringify(seen.errors)}`);
    assert.equal(seen.torn, 0);
    assert.ok(seen.reads > 0);
  });

  void it("two writer processes on one path: the file is always one writer's whole bytes", async () => {
    const dir = mkdtempSync(join(BASE, "writers-"));
    const path = join(dir, "note.txt");
    const stop = join(dir, "stop");
    writeFileSync(path, "x".repeat(10));
    const reader = child(READER, [path, stop, "x:10", "p:65536", "q:7"]);
    const [p, q] = await Promise.all([child(WRITER, [path, "p", "65536", "300"]), child(WRITER, [path, "q", "7", "300"])]);
    writeFileSync(stop, "");
    const r = JSON.parse((await reader).out) as { reads: number; torn: number; errors: Record<string, number> };
    const final = readFileSync(path, "latin1");
    measure(`two writers x300: rename errors p=${p.out} q=${q.out}; reader ${String(r.reads)} reads, ${String(r.torn)} torn, errors ${JSON.stringify(r.errors)}; final ${final.length === 65536 ? "p" : final.length === 7 ? "q" : "TORN"}`);
    assert.ok(final === "p".repeat(65536) || final === "q".repeat(7));
    assert.equal(r.torn, 0);
    const left = readdirSync(dir).filter((f) => f.includes(".clearseal-replace-"));
    assert.deepEqual(left, [], "every failed rename removed its temporary file");
  });

  void it("a writer killed between its write and its rename leaves the old file whole and its temporary file behind", async () => {
    const dir = mkdtempSync(join(BASE, "crash-"));
    const path = join(dir, "note.txt");
    writeFileSync(path, "old bytes");
    const crash = `
      const { openSync, writeSync, fsyncSync } = require("node:fs");
      const fd = openSync(process.argv[1] + ".clearseal-replace-crash", "wx");
      writeSync(fd, "new by"); fsyncSync(fd);
      process.kill(process.pid, "SIGKILL");
    `;
    await child(crash, [path]);
    assert.equal(readFileSync(path, "utf8"), "old bytes");
    const left = readdirSync(dir).filter((f) => f.includes(".clearseal-replace-"));
    measure(`killed before the rename: old file whole; temporary files left: ${String(left.length)}`);
    assert.equal(left.length, 1);
  });
});
