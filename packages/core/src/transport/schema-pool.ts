// Runtime argument validation under a deadline (WO §1.6 "validation time bounded"; CSR-WO-1005
// adversarial finding F2). A schema is checked on the main thread at registration (compileSchema
// throws on an invalid one), then compiled again in each worker. Every validation runs in a worker
// with a timer; a validation that overruns is abandoned by terminating its worker, which is
// replaced and re-primed with every registered schema. The event loop is never blocked by a
// validation, and no validation outlives `validationTimeoutMs`.
//
// A job is timed only against a ready worker (CSR-WO-1005c). A slot is ready once its worker is
// online and has acknowledged every schema it was sent; until then `#pump` passes it by, so a
// replacement's start-up never counts against the next call's deadline. Readiness has its own bound,
// READY_TIMEOUT_MS: a worker that does not become ready within it is replaced again, and a job that
// finds no ready worker for twice that (one replacement's whole window) is refused as a timeout is.
// So no call waits for a worker past twice the bound, then past its deadline, and none is ever
// answered without validation.

import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";

import { monotonicNowOwn } from "../containment/own.ts";
import type { SchemaCompiler, ValidationVerdict } from "./registry.ts";
import { compileSchema, type SchemaFailure } from "./schema.ts";

export class ValidationTimeout extends Error {
  override name = "ValidationTimeout";
}

/** How long a worker may take to come online and acknowledge its schemas (CSR-WO-1005c). Measured on
 *  the build host with the fixture's 13 schemas: 71–85 ms idle, at most 453 ms on 2 cores under load. */
const READY_TIMEOUT_MS = 5_000;

interface Job {
  id: number;
  key: string;
  value: unknown;
  resolve: (verdict: ValidationVerdict) => void;
  reject: (err: Error) => void;
  /** Bounds the wait for a ready worker; cleared once the job is assigned. */
  wait?: unknown;
  /** CSR-WO-3004 item 11: the monotonic time past which the job, still queued, is refused as a timeout. */
  deadlineAt: number;
}

interface Slot {
  worker: Worker;
  job?: Job;
  timer?: NodeJS.Timeout;
  online: boolean;
  /** Ids of the compile messages this worker has not yet acknowledged. */
  priming: Set<number>;
  readyTimer?: NodeJS.Timeout;
}

type Reply = { id: number; ok: true; valid: boolean; failures?: readonly SchemaFailure[] } | { id: number; ok: false; error: string };

export interface ValidationPoolOptions {
  workers: number;
  timeoutMs: number;
  /** The node's in-flight cap (Limits.maxInFlight), from which the queue's bound is drawn (CSR-WO-3004 item 11);
   *  default `workers`. */
  maxInFlight?: number;
  /** Hears the pool's own events: `validation-worker-not-ready` when a worker is replaced for not
   *  becoming ready within READY_TIMEOUT_MS. */
  onEvent?: (event: string, fields: Record<string, string | number>) => void;
  /** Test seams: the readiness bound (default READY_TIMEOUT_MS) and the worker module for each
   *  spawn (default the schema worker beside this file). */
  readyTimeoutMs?: number;
  workerUrl?: () => URL;
  /** Asked before a replacement worker is spawned, since a new worker re-reads its modules from disk: false, and
   *  none is spawned (release/RULES.md RI-27). The node passes its release re-check, which stops it on a drifted tree. */
  beforeReplace?: () => boolean;
  /** Makes each worker. The node passes its release's, whose worker holds its own loads to the listing before it
   *  imports the module (release/RULES.md RI-32); default `new Worker(url)`. */
  workerFactory?: (url: URL) => Worker;
  /** Test seam: the clock and timer that bound a job's wait in the queue (default `performance.now` and the timers),
   *  so a test decides when the queue's bound is reached, whatever the load (CSR-WO-3004 R1). */
  queueClock?: QueueClock;
}

/** What times a job's wait in the queue. */
export interface QueueClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
}

const realQueueClock: QueueClock = {
  now: monotonicNowOwn,
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (timer) => {
    clearTimeout(timer as NodeJS.Timeout);
  },
};

const ready = (slot: Slot): boolean => slot.online && slot.priming.size === 0;
const noWorkerLeft = (): ValidationTimeout => new ValidationTimeout("no validation worker is left");

export class ValidationPool {
  readonly #options: ValidationPoolOptions;
  readonly #slots: Slot[] = [];
  readonly #queue: Job[] = [];
  readonly #schemas = new Map<string, Record<string, unknown>>();
  #nextId = 1;
  #nextKey = 1;
  /** Priming compiles carry negative ids, so a reply is told apart from a validation's. */
  #nextPrimeId = -1;
  #closed = false;
  readonly #readyMs: number;
  /**
   * CSR-WO-3004 item 11: the longest a job may wait in the queue. Drawn from the pool's own limits: one replacement's
   * whole window (twice the readiness bound, as a job with no ready worker already waits), then one round for each
   * worker's share of the in-flight cap, each round a job run to its timeout and its worker's replacement made ready.
   * So a full in-flight cap of jobs that each run to the timeout is served to the last (measured in its test); a queue
   * longer than the cap is refused as a timeout at the bound. Under the defaults: 10 s + 16 x 7 s = 122 s.
   */
  readonly #queueMs: number;
  readonly #clock: QueueClock;

  constructor(options: ValidationPoolOptions) {
    this.#options = options;
    this.#readyMs = options.readyTimeoutMs ?? READY_TIMEOUT_MS;
    this.#clock = options.queueClock ?? realQueueClock;
    this.#queueMs = 2 * this.#readyMs + Math.ceil((options.maxInFlight ?? options.workers) / Math.max(1, options.workers)) * (options.timeoutMs + this.#readyMs);
    for (let i = 0; i < options.workers; i++) this.#slots.push(this.#spawn());
  }

  /** A SchemaCompiler whose validators run in the pool. */
  readonly compile: SchemaCompiler = (schema) => {
    compileSchema(schema); // throws here, at registration, on an invalid schema
    const key = String(this.#nextKey++);
    this.#schemas.set(key, schema);
    for (const slot of this.#slots) this.#prime(slot, key, schema);
    return (value: unknown) => this.#run(key, value);
  };

  async close(): Promise<void> {
    this.#closed = true;
    for (const job of this.#queue.splice(0)) {
      this.#clock.clearTimeout(job.wait);
      job.reject(new Error("validation pool closed"));
    }
    await Promise.all(
      this.#slots.map((slot) => {
        clearTimeout(slot.timer);
        clearTimeout(slot.readyTimer);
        slot.job?.reject(new Error("validation pool closed"));
        return slot.worker.terminate();
      }),
    );
  }

  #spawn(): Slot {
    // The worker module sits beside this one, with the same extension (.ts in tests, .js built).
    const url = this.#options.workerUrl?.() ?? new URL(`./schema-worker${extname(fileURLToPath(import.meta.url))}`, import.meta.url);
    const worker = this.#options.workerFactory?.(url) ?? new Worker(url);
    worker.unref();
    const slot: Slot = { worker, online: false, priming: new Set() };
    worker.on("online", () => {
      slot.online = true;
      this.#readied(slot);
    });
    worker.on("message", (reply: Reply) => {
      if (reply.id < 0) this.#primed(slot, reply);
      else this.#settle(slot, reply);
    });
    worker.on("error", () => {
      this.#replace(slot, new Error("validation worker failed"));
    });
    // A worker that exits without an error event: replaced now, not at the next job's deadline.
    worker.on("exit", () => {
      if (!this.#closed && this.#slots.includes(slot)) this.#replace(slot, new Error("validation worker exited"));
    });
    this.#armReady(slot);
    for (const [key, schema] of this.#schemas) this.#prime(slot, key, schema);
    return slot;
  }

  /** The readiness bound, armed whenever a slot is not ready: at spawn, and when a schema registered
   *  later makes a ready slot prime again (CSR-WO-1005c adversarial pass). */
  #armReady(slot: Slot): void {
    if (slot.readyTimer !== undefined) return;
    slot.readyTimer = setTimeout(() => {
      slot.readyTimer = undefined;
      if (ready(slot) || this.#closed || !this.#slots.includes(slot)) return;
      this.#options.onEvent?.("validation-worker-not-ready", { limitMs: this.#readyMs });
      this.#replace(slot, new Error("validation worker did not become ready"));
    }, this.#readyMs);
    slot.readyTimer.unref();
  }

  #prime(slot: Slot, key: string, schema: Record<string, unknown>): void {
    const id = this.#nextPrimeId--;
    slot.priming.add(id);
    this.#armReady(slot);
    slot.worker.postMessage({ id, op: "compile", key, schema });
  }

  #primed(slot: Slot, reply: Reply): void {
    // A schema the main thread compiled but this worker could not: the slot stays unready, and the
    // readiness bound replaces it (and audits it), rather than respawning in a loop.
    if (!reply.ok || !slot.priming.delete(reply.id)) return;
    this.#readied(slot);
  }

  #readied(slot: Slot): void {
    if (!ready(slot)) return;
    clearTimeout(slot.readyTimer);
    slot.readyTimer = undefined;
    this.#pump();
  }

  #run(key: string, value: unknown): Promise<ValidationVerdict> {
    if (this.#closed) return Promise.reject(new Error("validation pool closed"));
    // CSR-WO-3004 item 11: no worker is left (every replacement was refused), so none will take the job.
    if (this.#slots.length === 0) return Promise.reject(noWorkerLeft());
    return new Promise((resolve, reject) => {
      const clock = this.#clock;
      const job: Job = { id: this.#nextId++, key, value, resolve, reject, deadlineAt: clock.now() + this.#queueMs };
      // Refused when no worker has been ready for twice the bound, so a replacement for a worker that never became
      // ready gets its whole window; and (item 11) once the job has been queued past the pool's bound, however busy
      // its ready workers are.
      const arm = (): void => {
        job.wait = clock.setTimeout(() => {
          const i = this.#queue.indexOf(job);
          if (i === -1) return;
          if (clock.now() >= job.deadlineAt) {
            this.#queue.splice(i, 1);
            reject(new ValidationTimeout(`queued past the pool's bound of ${String(this.#queueMs)} ms`));
            return;
          }
          if (this.#slots.some(ready)) {
            arm();
            return;
          }
          this.#queue.splice(i, 1);
          reject(new ValidationTimeout(`no validation worker became ready within ${String(2 * this.#readyMs)} ms`));
        }, Math.max(0, Math.min(2 * this.#readyMs, job.deadlineAt - clock.now())));
      };
      arm();
      this.#queue.push(job);
      this.#pump();
    });
  }

  #pump(): void {
    for (const slot of this.#slots) {
      if (slot.job !== undefined || !ready(slot)) continue;
      const job = this.#queue.shift();
      if (job === undefined) return;
      this.#clock.clearTimeout(job.wait);
      slot.job = job;
      slot.timer = setTimeout(() => {
        this.#replace(slot, new ValidationTimeout(`validation exceeded ${String(this.#options.timeoutMs)} ms`));
      }, this.#options.timeoutMs);
      slot.worker.postMessage({ id: job.id, op: "validate", key: job.key, value: job.value });
    }
  }

  #settle(slot: Slot, reply: Reply): void {
    if (slot.job?.id !== reply.id) return;
    clearTimeout(slot.timer);
    const job = slot.job;
    slot.job = undefined;
    if (reply.ok) job.resolve(reply.valid || { failures: reply.failures ?? [] });
    else job.reject(new Error(`validation failed in the worker: ${reply.error}`));
    this.#pump();
  }

  /** Abandons the slot's job (terminating its worker) and puts a fresh worker in its place. */
  #replace(slot: Slot, err: Error): void {
    clearTimeout(slot.timer);
    clearTimeout(slot.readyTimer);
    const job = slot.job;
    slot.job = undefined;
    void slot.worker.terminate();
    const i = this.#slots.indexOf(slot);
    if (!this.#closed && i !== -1) {
      if (this.#options.beforeReplace?.() === false) this.#slots.splice(i, 1);
      else this.#slots[i] = this.#spawn();
    }
    job?.reject(err);
    // CSR-WO-3004 item 11: with no worker left, every queued job is refused now, not at its readiness bound.
    if (this.#slots.length === 0) {
      for (const queued of this.#queue.splice(0)) {
        this.#clock.clearTimeout(queued.wait);
        queued.reject(noWorkerLeft());
      }
    }
    this.#pump();
  }
}
