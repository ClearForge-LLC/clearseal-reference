// CSR-WO-2008a §1.2: the control-deletion runner's shards partition its manifest. For every n from 1 to
// 8, over the real manifest and over synthetic ones of 1, 7 and 200 rows, every row lands in exactly one
// shard, the union of the n shards is the manifest, and each shard keeps manifest order. The refused
// arguments are each a test, through the command line as CI calls it. Run by CI's control-deletion
// self-test job: `node scripts/test.mjs "scripts/control-deletion.test.mjs"`.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { baselineProblems, loadManifest, parseShard, shardOf } from "./control-deletion.mjs";

const RUNNER = path.join(import.meta.dirname, "control-deletion.mjs");
const MANIFEST = path.join(import.meta.dirname, "..", "test", "deletion", "controls.json");

/** @param {string[]} args */
function runner(args) {
  const r = spawnSync(process.execPath, [RUNNER, ...args], { encoding: "utf8" });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

/** @param {number} count */
const synthetic = (count) => Array.from({ length: count }, (_, k) => ({ id: `row-${String(k)}` }));

/**
 * Asserts shards 1..n of `rows` are a partition of it, in manifest order.
 * @param {string} label
 * @param {readonly { id: string }[]} rows
 * @param {number} n
 */
function assertPartition(label, rows, n) {
  /** @type {Map<string, number>} */
  const seen = new Map();
  let total = 0;
  for (let i = 1; i <= n; i++) {
    const shard = shardOf(rows, i, n);
    // Deterministic: the same manifest gives the same shard.
    assert.deepEqual(shardOf(rows, i, n), shard, `${label}: shard ${String(i)}/${String(n)} changed between calls`);
    // In manifest order.
    const order = shard.map((r) => rows.indexOf(r));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), `${label}: shard ${String(i)}/${String(n)} is out of manifest order`);
    for (const row of shard) seen.set(row.id, (seen.get(row.id) ?? 0) + 1);
    total += shard.length;
  }
  const twice = [...seen].filter(([, c]) => c !== 1).map(([id]) => id);
  assert.deepEqual(twice, [], `${label}, n=${String(n)}: rows in more than one shard`);
  assert.equal(total, rows.length, `${label}, n=${String(n)}: the shards hold ${String(total)} rows, the manifest ${String(rows.length)}`);
  assert.deepEqual([...seen.keys()].sort(), rows.map((r) => r.id).sort(), `${label}, n=${String(n)}: the union is not the manifest`);
}

void describe("CSR-WO-2008a §1.2: the shards partition the manifest", () => {
  const { rows: real, problems } = loadManifest(MANIFEST);
  const manifests = /** @type {const} */ ([
    ["the real manifest", real],
    ["a synthetic manifest of 1 row", synthetic(1)],
    ["a synthetic manifest of 7 rows", synthetic(7)],
    ["a synthetic manifest of 200 rows", synthetic(200)],
  ]);

  void it("the real manifest loads", () => {
    assert.deepEqual(problems, []);
    assert.ok(real.length > 0);
  });

  for (const [label, rows] of manifests) {
    void it(`${label}: for every n from 1 to 8, every row is in exactly one shard and the union is the manifest`, () => {
      for (let n = 1; n <= 8; n++) assertPartition(label, rows, n);
      console.log(`PARTITION ${label} (${String(rows.length)} rows): n=1..8 total and disjoint; shard sizes at n=4: ${[1, 2, 3, 4].map((i) => shardOf(rows, i, 4).length).join(", ")}`);
    });
  }

  void it("one shard of one is the whole manifest, in order", () => {
    assert.deepEqual(shardOf(real, 1, 1), real);
  });

  void it("--list --shard prints exactly the shard's rows, in order, and together the shards list the manifest", () => {
    /** @type {string[]} */
    const listed = [];
    for (let i = 1; i <= 4; i++) {
      const r = runner(["--shard", `${String(i)}/4`, "--list"]);
      assert.equal(r.status, 0, r.out);
      const ids = r.out.split("\n").filter((l) => /^[a-z0-9-]+ \| /.test(l)).map((l) => l.split(" | ")[0] ?? "");
      assert.deepEqual(ids, shardOf(real, i, 4).map((row) => row.id));
      assert.match(r.out, new RegExp(`shard ${String(i)}/4: ${String(ids.length)} of the manifest's ${String(real.length)} row\\(s\\)`));
      listed.push(...ids);
    }
    assert.deepEqual(listed.sort(), real.map((row) => row.id).sort());
  });

  void it("a shard with no rows exits 0 and says so, with --list and without", () => {
    const n = real.length + 1;
    for (const extra of [["--list"], []]) {
      const r = runner(["--shard", `${String(n)}/${String(n)}`, ...extra]);
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, new RegExp(`shard ${String(n)}/${String(n)}: no rows \\(the manifest has ${String(real.length)}\\); nothing to run`));
    }
  });
});

void describe("CSR-WO-2008a §1.2: refused shard arguments", () => {
  /** @type {[string, RegExp][]} */
  const refused = [
    ["0/4", /--shard 0\/4: shards are numbered from 1/],
    ["5/4", /--shard 5\/4: there is no shard 5 of 4/],
    ["2/0", /--shard 2\/0: n must be at least 1/],
    ["a/b", /--shard a\/b: expected <i>\/<n>, shard i of n, as 2\/4/],
    ["2", /--shard 2: expected <i>\/<n>, shard i of n, as 2\/4/],
    // The review pass's I1 and I2: a leading zero, and no value at all.
    ["01/4", /--shard 01\/4: write the numbers without a leading zero/],
    ["", /--shard needs a value, <i>\/<n>/],
  ];
  for (const [arg, message] of refused) {
    void it(`--shard ${arg} is refused with exit 2, and no row is listed`, () => {
      if (arg !== "") assert.equal(typeof parseShard(arg), "string");
      const r = runner(arg === "" ? ["--shard"] : ["--shard", arg, "--list"]);
      assert.equal(r.status, 2, r.out);
      assert.match(r.out, message);
      assert.doesNotMatch(r.out, /^[a-z0-9-]+ \| /m, "a row was listed");
      console.log(`REFUSED --shard ${arg}: exit ${String(r.status)}: ${r.out.split("\n")[0] ?? ""}`);
    });
  }

  void it("--shard with --row, --shard twice, and --self-test with anything else are refused with exit 2", () => {
    /** @type {[string[], RegExp][]} */
    const cases = [
      [["--shard", "1/2", "--row", "pin-gate-drift", "--list"], /--shard and --row choose rows two ways; give one/],
      [["--row", "pin-gate-drift", "--shard", "1/2", "--list"], /--shard and --row choose rows two ways; give one/],
      [["--shard", "1/2", "--shard", "2/2", "--list"], /--shard given twice/],
      // The review pass's L1: --self-test used to run and ignore the rest of the line.
      [["--shard", "1/4", "--self-test", "--list"], /--self-test runs alone/],
      [["--self-test", "--shard", "0/4"], /--self-test runs alone/],
    ];
    for (const [args, message] of cases) {
      const r = runner(args);
      assert.equal(r.status, 2, `${args.join(" ")}: ${r.out}`);
      assert.match(r.out, message);
    }
  });

  void it("well-formed shards parse", () => {
    assert.deepEqual(parseShard("1/1"), { i: 1, n: 1 });
    assert.deepEqual(parseShard("4/4"), { i: 4, n: 4 });
    assert.deepEqual(parseShard("3/8"), { i: 3, n: 8 });
  });
});

void describe("CSR-WO-2012: the runner's output reaches a slow pipe whole", () => {
  void it("--list through a pipe the reader leaves unread for a while still carries the last row (over 64 KB)", async () => {
    // A synthetic manifest of 3,000 rows lists about 1.4 MB: far more than the pipe and the reader's stream
    // buffer hold together (about 128 KB), so the runner is held by a full pipe until the reader reads, and
    // a runner that exits without waiting for its own output loses the rest.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "control-deletion-pipe-"));
    try {
      const template = loadManifest(MANIFEST).rows[0];
      assert.ok(template !== undefined, "the manifest has a row to copy");
      const count = 3000;
      const rows = Array.from({ length: count }, (_, k) => ({ ...template, id: `synthetic-row-${String(k).padStart(5, "0")}`, control: `a synthetic row for the pipe test ${"x".repeat(300)}` }));
      const manifest = path.join(dir, "controls.json");
      fs.writeFileSync(manifest, JSON.stringify({ rows }));
      const last = rows[count - 1]?.id ?? "-";

      const child = spawn(process.execPath, [RUNNER, "--manifest", manifest, "--list"], { stdio: ["ignore", "pipe", "pipe"] });
      // A 'readable' listener keeps stdout paused, and attached from the start it also keeps Node from
      // resuming the stream when the child exits (which, with no 'data' listener yet, drops what the reader
      // had buffered: the cause of this test's earlier intermittent failure).
      child.stdout.on("readable", () => undefined);
      /** @type {Buffer[]} */
      const errChunks = [];
      child.stderr.on("data", (/** @type {Buffer} */ c) => errChunks.push(c));
      /** @type {{ code: number | null, signal: NodeJS.Signals | null } | undefined} */
      let exit;
      const closed = new Promise((resolve) => {
        child.on("close", (code, signal) => {
          exit = { code, signal };
          resolve(undefined);
        });
      });
      child.on("exit", (code, signal) => {
        exit = { code, signal };
      });
      /** @type {NodeJS.Timeout | undefined} */
      let timer;
      await Promise.race([closed, new Promise((resolve) => (timer = setTimeout(resolve, 1000)))]);
      clearTimeout(timer);
      const heldByThePipe = exit === undefined;
      /** @type {Buffer[]} */
      const chunks = [];
      for await (const c of /** @type {AsyncIterable<Buffer>} */ (child.stdout)) chunks.push(c);
      await closed;
      const out = Buffer.concat(chunks).toString("utf8");
      const why = `exit ${JSON.stringify(exit)}, stderr: ${JSON.stringify(Buffer.concat(errChunks).toString("utf8").slice(0, 2000))}`;
      assert.ok(heldByThePipe, `the runner was still running after a second unread: held by the full pipe (${why})`);
      assert.equal(exit?.code, 0, `the runner exits 0 (${why})`);
      assert.ok(Buffer.byteLength(out) > 65_536, `the list is over 64 KB (${String(Buffer.byteLength(out))} bytes arrived; ${why})`);
      assert.ok(out.includes(last), `the last row arrived (${String(Buffer.byteLength(out))} bytes; ${why})`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

void describe("CSR-WO-3003 R6: the baseline admits a skip only where the suite declares it, while its condition holds", () => {
  /** A skipped test's line, as the reporter records it. */
  const skipped = (/** @type {string} */ file, /** @type {string} */ name) => ({ outcome: /** @type {"pass"} */ ("pass"), name, file, skip: true, todo: false, failureType: undefined, assertion: false, origin: undefined, cause: undefined });
  /** @type {[string, string]} */
  const windows = ["packages/core/test/containment/adversary-windows.test.ts", "CSR-WO-1006 §5.3: links, junctions, short names, case, devices, streams and trailing dots on Windows"];
  /** @type {[string, string]} */
  const posix = ["packages/core/test/containment/regular-files.test.ts", "a socket and a device are refused naming their type"];
  // The one of the two that skips on this platform, and the one that must run here.
  const [elsewhere, here] = process.platform === "win32" ? [posix, windows] : [windows, posix];
  void it("a declared skip whose condition holds is no problem; the same skip where its condition does not hold, or in an undeclared file, or under another name, is", () => {
    const problems = (/** @type {string} */ file, /** @type {string} */ name) => baselineProblems([skipped(file, name)], [], []);
    /** @type {Record<string, string[]>} */
    const results = {
      declared: problems(elsewhere[0], elsewhere[1]),
      "condition not holding": problems(here[0], here[1]),
      "another file": problems("packages/core/test/containment/reach.test.ts", elsewhere[1]),
      "another name": problems(elsewhere[0], `${elsewhere[1]} (renamed)`),
    };
    console.log(`DELETION baseline over one skip: ${Object.entries(results).map(([k, p]) => `${k} → ${String(p.length)} problem(s)`).join("; ")}`);
    assert.deepEqual(results["declared"], []);
    for (const k of ["condition not holding", "another file", "another name"]) assert.match(results[k]?.[0] ?? "", /is skipped on the unpatched tree/, k);
  });
});
