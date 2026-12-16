// TEMPORARY (CSR-WO-2023 §2 proof; reverted before the PR is parked): runs each fixed test file, and its
// copy as it was at ef24ab2, RUNS times with one busy loop per CPU, and prints each run's outcome and the
// lines that show the cause (rounds run again, the port attempt, the replacement's time).
import { spawn, spawnSync } from "node:child_process";
import { availableParallelism } from "node:os";

const RUNS = Number(process.env["LOAD_RUNS"] ?? "20");
/** @type {[string, string][]} */
const FILES = [
  ["new", "packages/teaching/test/one-writer.test.ts"],
  ["old", "packages/teaching/test/zz-old-one-writer.load.ts"],
  ["new", "packages/core/test/approval/listener.test.ts"],
  ["old", "packages/core/test/approval/zz-old-listener.load.ts"],
  ["new", "packages/core/test/transport/schema-pool.test.ts"],
  ["old", "packages/core/test/transport/zz-old-schema-pool.load.ts"],
];
const SHOW = /CONCURRENT|LISTENER same address|NOT-READY|AssertionError|ValidationTimeout|EADDRINUSE/;
const hogs = Array.from({ length: availableParallelism() }, () => spawn(process.execPath, ["-e", "for(;;){}"], { stdio: "ignore" }));
/** @type {Record<string, { runs: number, red: number }>} */
const tally = {};
try {
  for (const [which, file] of FILES) {
    const key = `${which} ${file}`;
    const t = { runs: 0, red: 0 };
    tally[key] = t;
    for (let i = 1; i <= RUNS; i++) {
      const t0 = Date.now();
      const r = spawnSync(process.execPath, ["--test", file], { encoding: "utf8", timeout: 600_000 });
      const out = `${r.stdout}${r.stderr}`;
      t.runs++;
      if (r.status !== 0) t.red++;
      console.log(`LOAD ${key} run ${String(i)}: ${r.status === 0 ? "green" : `RED (${String(r.status)})`} in ${String(Date.now() - t0)} ms`);
      for (const line of out.split("\n")) if (SHOW.test(line)) console.log(`  ${line.trim().slice(0, 300)}`);
    }
  }
} finally {
  for (const h of hogs) h.kill();
}
console.log(`LOAD TALLY ${JSON.stringify(tally)}`);
const newRed = Object.entries(tally).filter(([k, v]) => k.startsWith("new ") && v.red > 0);
process.exit(newRed.length === 0 ? 0 : 1);
