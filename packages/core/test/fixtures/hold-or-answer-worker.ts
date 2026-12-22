// A validation worker that acknowledges every schema, answers a validation of `{ t: "hold" }` never, and answers every
// other at once, valid (CSR-WO-3004 R1): a test holds the one worker busy with the first and queues the rest, and no
// job ever runs to its timeout, so the worker is never replaced and no readiness window can be missed under load.

import { parentPort } from "node:worker_threads";

parentPort?.on("message", (msg: { id: number; op: string; value?: { t?: unknown } }) => {
  if (msg.op === "compile") parentPort?.postMessage({ id: msg.id, ok: true, valid: true });
  else if (msg.value?.t !== "hold") parentPort?.postMessage({ id: msg.id, ok: true, valid: true });
});
