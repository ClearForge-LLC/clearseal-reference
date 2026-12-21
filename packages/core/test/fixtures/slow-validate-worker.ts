// A validation worker that acknowledges every schema and answers each validation valid after 300 ms (CSR-WO-3004
// item 11): no job times out, so the worker is never replaced, and a queue of such jobs is bounded only by its wait.

import { parentPort } from "node:worker_threads";

parentPort?.on("message", (msg: { id: number; op: string }) => {
  if (msg.op === "compile") parentPort?.postMessage({ id: msg.id, ok: true, valid: true });
  else setTimeout(() => parentPort?.postMessage({ id: msg.id, ok: true, valid: true }), 300);
});
