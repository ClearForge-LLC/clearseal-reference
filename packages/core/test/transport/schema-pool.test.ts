// CSR-WO-1005c: a validation is timed only against a ready worker. A worker replaced after a timeout
// starts and is re-primed with every schema before it is offered a job, so a call made straight
// after the timeout is validated and answered, at any deadline; and a pool that cannot produce a
// ready worker refuses as a timeout does, never answering without validation.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Worker } from "node:worker_threads";

import { type QueueClock, ValidationPool, ValidationTimeout } from "../../src/transport/schema-pool.ts";
import { costlyArguments } from "../fixtures/tools.ts";
import { modern, start } from "./helpers.ts";
import { withinBound } from "../fixtures/wall-clock.ts";

const SILENT = new URL("../fixtures/silent-worker.ts", import.meta.url);
const SCHEMA = { type: "object", properties: { t: { type: "string" } }, unevaluatedProperties: false };
/** The readiness bound for a pool whose replacement worker must become ready (CSR-WO-2023 item 2). A job
 *  waits twice the bound for a ready worker, and the replacement is spawned when the first bound runs out,
 *  so the replacement has about one bound to come online and prime. A real worker took 52 ms idle and up
 *  to 647 ms with 16 test processes and 16 busy loops on 4 CPUs (FEEDBACK §0); the old 300 ms left it less
 *  than that. The core's own bound (READY_TIMEOUT_MS, 5 s) is unchanged. */
const READY_MS = 2_000;

void describe("CSR-WO-1005c the validation deadline starts when a worker is ready", () => {
  void it("at a 40 ms deadline, a call straight after a timeout is validated and answered, 3 of 3", async () => {
    const s = await start({ limits: { validationTimeoutMs: 40 } });
    try {
      // One answered call first, so the first timeout below is a validation's, not the fresh server's priming.
      assert.equal((await modern(s.t, "tools/call", { name: "echo", arguments: { text: "first" } })).status, 200);
      for (let round = 1; round <= 3; round++) {
        assert.equal((await modern(s.t, "tools/call", { name: "costly_schema", arguments: costlyArguments() })).status, 400, `round ${String(round)}: the costly call times out`);
        const t0 = Date.now();
        const after = await modern(s.t, "tools/call", { name: "echo", arguments: { text: "after" } });
        console.log(`READY-AFTER-TIMEOUT deadline=40ms round=${String(round)} status=${String(after.status)} in ${String(Date.now() - t0)} ms`);
        assert.equal(after.status, 200, `round ${String(round)}: the call after the timeout answered ${String(after.status)} (last audits ${s.audits.slice(-3).join(",")})`);
      }
    } finally {
      await s.close();
    }
  });

  void it("a worker that never becomes ready is replaced and audited, and the queued call is still validated and answered", async () => {
    const events: string[] = [];
    let spawns = 0;
    const real = new URL("../../src/transport/schema-worker.ts", import.meta.url);
    const pool = new ValidationPool({ workers: 1, timeoutMs: 2_000, readyTimeoutMs: READY_MS, workerUrl: () => (spawns++ === 0 ? SILENT : real), onEvent: (e) => events.push(e) });
    try {
      const validate = pool.compile(SCHEMA);
      const t0 = Date.now();
      const valid = await validate({ t: "x" });
      const ms = Date.now() - t0;
      console.log(`NOT-READY replaced after ${String(ms)} ms; valid=${JSON.stringify(valid)}; events=${events.join(",")}`);
      assert.equal(valid, true);
      assert.deepEqual(events, ["validation-worker-not-ready"]);
      withinBound(ms < 2 * READY_MS + 2_000, `answered at ${String(ms)} ms, past twice the readiness bound plus the deadline`);
    } finally {
      await pool.close();
    }
  });

  void it("a pool whose workers never become ready refuses the call as a timeout, never as valid", async () => {
    const pool = new ValidationPool({ workers: 1, timeoutMs: 2_000, readyTimeoutMs: 200, workerUrl: () => SILENT });
    try {
      const validate = pool.compile(SCHEMA);
      await assert.rejects(Promise.resolve(validate({ t: "x" })), ValidationTimeout);
    } finally {
      await pool.close();
    }
  });

  void it("a schema registered later on a ready worker that then hangs: the slot is replaced, audited, and the call answered", async () => {
    const events: string[] = [];
    let spawns = 0;
    const real = new URL("../../src/transport/schema-worker.ts", import.meta.url);
    const once = new URL("../fixtures/ack-once-worker.ts", import.meta.url);
    // The first worker is ready once it has acknowledged SCHEMA: waited for, not assumed after a fixed
    // pause, which a loaded runner can outlast (the late schema would then reach a worker never ready).
    let acknowledged = (): void => undefined;
    const ready = new Promise<void>((resolve) => (acknowledged = resolve));
    const workerFactory = (url: URL): Worker => {
      const worker = new Worker(url);
      if (url === once) worker.once("message", () => acknowledged());
      return worker;
    };
    const pool = new ValidationPool({ workers: 1, timeoutMs: 2_000, readyTimeoutMs: READY_MS, workerUrl: () => (spawns++ === 0 ? once : real), onEvent: (e) => events.push(e), workerFactory });
    try {
      pool.compile(SCHEMA);
      await ready; // the first worker acknowledged SCHEMA and is ready
      const late = pool.compile({ type: "object", properties: { n: { type: "integer" } }, unevaluatedProperties: false });
      const outcome = await Promise.resolve(late({ n: 1 })).catch((err: unknown) => String(err));
      assert.equal(outcome, true, `the late schema's call answered ${JSON.stringify(outcome)}`);
      assert.deepEqual(events, ["validation-worker-not-ready"]);
    } finally {
      await pool.close();
    }
  });

  void it("a ready worker that exits without an error is replaced, and the call is answered, not timed out", async () => {
    let spawns = 0;
    const real = new URL("../../src/transport/schema-worker.ts", import.meta.url);
    const exits = new URL("../fixtures/exit-worker.ts", import.meta.url);
    const pool = new ValidationPool({ workers: 1, timeoutMs: 5_000, workerUrl: () => (spawns++ === 0 ? exits : real) });
    try {
      const validate = pool.compile(SCHEMA);
      const t0 = Date.now();
      await assert.rejects(Promise.resolve(validate({ t: "x" })), /validation worker exited/);
      withinBound(Date.now() - t0 < 5_000, "the job was answered when the worker exited, not at its deadline");
      assert.equal(await validate({ t: "y" }), true, "the replacement validates");
    } finally {
      await pool.close();
    }
  });
});


void describe("CSR-WO-3004 item 11: a job waits in the validation queue within a fixed bound, and a pool with no worker left refuses at once", () => {
  const HANG = new URL("../fixtures/hang-on-validate-worker.ts", import.meta.url);
  const HOLD = new URL("../fixtures/hold-or-answer-worker.ts", import.meta.url);
  /** How each job came out: served (a verdict), timed out while it ran, refused while queued, or something else. */
  const outcome = (p: Promise<unknown>): Promise<string> =>
    p.then(
      () => "served",
      (err: unknown) => (err instanceof ValidationTimeout ? (/queued/.test(err.message) ? "queued-past-bound" : /exceeded/.test(err.message) ? "ran-to-timeout" : `timeout: ${err.message}`) : String(err)),
    );
  /** A queue clock the test moves by hand (CSR-WO-3004 R1): the queue's bound is reached when the test says, whatever
   *  the load on the machine. The callbacks due by then that were set before the move run in time order; one set during
   *  the move waits for the next, so a callback that sets itself again at once cannot spin. */
  const handClock = (): QueueClock & { advance(ms: number): void } => {
    let now = 0;
    let next = 1;
    const due = new Map<number, { at: number; fn: () => void }>();
    return {
      now: () => now,
      setTimeout: (fn, ms) => {
        due.set(next, { at: now + ms, fn });
        return next++;
      },
      clearTimeout: (timer) => {
        due.delete(timer as number);
      },
      advance(ms) {
        const to = now + ms;
        const before = next;
        for (;;) {
          let first: [number, { at: number; fn: () => void }] | undefined;
          for (const entry of due) if (entry[0] < before && entry[1].at <= to && (first === undefined || entry[1].at < first[1].at)) first = entry;
          if (first === undefined) break;
          due.delete(first[0]);
          now = first[1].at;
          first[1].fn();
        }
        now = to;
      },
    };
  };
  /** Lets every settled job's handlers run. */
  const settle = (): Promise<void> => new Promise((r) => setImmediate(r));

  void it("item 11: a full in-flight cap of jobs that each run to the validation timeout is served to the last, none refused as queued too long", async () => {
    // A ready worker that answers no validation: every job runs its whole timeout, and its worker is replaced. The
    // readiness bound is 5 s, so a replacement that comes online slowly on a loaded runner is still in time; the queue's
    // bound it draws (10,000 + 4 x 5,100 = 30,400 ms) is what this measures against.
    const pool = new ValidationPool({ workers: 2, timeoutMs: 100, readyTimeoutMs: 5_000, maxInFlight: 8, workerUrl: () => HANG });
    try {
      const validate = pool.compile(SCHEMA);
      const results = await Promise.all(Array.from({ length: 8 }, () => outcome(Promise.resolve(validate({ t: "x" })))));
      console.log(`ITEM11 a full cap of slow jobs: ${results.join(", ")}`);
      assert.deepEqual(results, Array<string>(8).fill("ran-to-timeout"), "each ran, to its own timeout");
    } finally {
      await pool.close();
    }
  });

  void it("item 11: a job queued past the pool's bound is refused as a timeout at the bound, not after every job ahead of it", async () => {
    // Bound: 2 x readiness + ceil(maxInFlight / workers) x (timeout + readiness) = 120,000 + 1 x 120,000 = 240,000 ms of
    // the queue's clock, which the test moves. The one worker is held by the first job (it never answers it) and never
    // times out or is replaced, so nothing but the bound can refuse the three queued behind it.
    const clock = handClock();
    const pool = new ValidationPool({ workers: 1, timeoutMs: 60_000, readyTimeoutMs: 60_000, maxInFlight: 1, workerUrl: () => HOLD, queueClock: clock });
    try {
      const validate = pool.compile(SCHEMA);
      assert.equal(await outcome(Promise.resolve(validate({ t: "x" }))), "served", "the worker is ready and answers");
      let heldSettled = false;
      const held = outcome(Promise.resolve(validate({ t: "hold" }))).finally(() => {
        heldSettled = true;
      });
      const settled: string[] = [];
      const queued = Array.from({ length: 3 }, (_, i) => outcome(Promise.resolve(validate({ t: "x" }))).then((r) => settled.push(`${String(i)}:${r}`)));
      clock.advance(239_999);
      await settle();
      assert.deepEqual(settled, [], "nothing queued is refused before the bound");
      clock.advance(1);
      await settle();
      console.log(`ITEM11 three jobs queued behind a held one, at the bound of 240,000 ms: ${settled.join(", ")}`);
      assert.deepEqual(settled, ["0:queued-past-bound", "1:queued-past-bound", "2:queued-past-bound"], "each queued job is refused at the bound");
      assert.equal(heldSettled, false, "the job ahead of them still runs: they were not waiting for it");
      await Promise.all(queued);
      await pool.close();
      assert.equal(await held, "Error: validation pool closed");
    } finally {
      await pool.close();
    }
  });

  void it("item 11: when no worker is left (each replacement refused), every queued job and every later one is refused at once", async () => {
    // The readiness bound is long (twice it is 10 s), so a refusal that waited for it would name it: each refusal below
    // names the pool's having no worker left, and the queued ones settle with the first job's own end, in order.
    const pool = new ValidationPool({ workers: 1, timeoutMs: 100, readyTimeoutMs: 5_000, workerUrl: () => HANG, beforeReplace: () => false });
    try {
      const validate = pool.compile(SCHEMA);
      const order: string[] = [];
      const queued = Array.from({ length: 3 }, (_, i) => outcome(Promise.resolve(validate({ t: "x" }))).then((r) => (order.push(String(i)), r)));
      const results = await Promise.all(queued);
      const later = await outcome(Promise.resolve(validate({ t: "x" })));
      console.log(`ITEM11 no worker left: ${results.join(", ")}; a later job ${later}`);
      assert.equal(results[0], "ran-to-timeout");
      assert.deepEqual(results.slice(1), ["timeout: no validation worker is left", "timeout: no validation worker is left"]);
      assert.deepEqual(order, ["0", "1", "2"], "the queued jobs were refused as the first one ended");
      assert.equal(later, "timeout: no validation worker is left");
    } finally {
      await pool.close();
    }
  });
});
