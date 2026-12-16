// A validation worker that acknowledges every schema and then answers no validation (CSR-WO-2023 item 1):
// ready, it holds each job past the pool's deadline, as a worker starved on a loaded runner would.

import { parentPort } from "node:worker_threads";

parentPort?.on("message", (msg: { id: number; op: string }) => {
  if (msg.op === "compile") parentPort?.postMessage({ id: msg.id, ok: true, valid: true });
});
