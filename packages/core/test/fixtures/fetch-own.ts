// CSR-WO-3004 R8-2 and R12-2 (node/RULES.md NODE-3, NODE-11): the lockdown deletes the global `fetch`, gives the global
// object's symbol-keyed bindings (the dispatcher `fetch` used among them) an inert value, and deletes the globals Node's
// bundled HTTP client reads when it opens a connection to a new origin (`FinalizationRegistry`, measured on Node 24.21).
// So no fetch serves a test that has locked its own process down, as one that starts a node in its own process has.
// This is the fetch such a test uses: plain HTTP over node:http, which reads none of them, answering a standard
// Response. Loopback HTTP only, as the tests' nodes serve.

import { request } from "node:http";

/** The request options the tests pass. */
interface Init {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

/** A fetch over node:http for a locked-down test process: the method, headers and string body given, the answer whole. */
export function fetch(input: string | URL, init: Init = {}): Promise<Response> {
  const url = new URL(input);
  if (url.protocol !== "http:") return Promise.reject(new TypeError(`fetch-own: ${url.protocol} is not served here, only http:`));
  return new Promise((resolve, reject) => {
    const req = request(url, { method: init.method ?? "GET", headers: init.headers ?? {} }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("error", reject);
      res.on("end", () => {
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) for (const one of Array.isArray(v) ? v : [v]) headers.append(k, one);
        const status = res.statusCode ?? 0;
        const empty = status === 204 || status === 304 || init.method === "HEAD";
        resolve(new Response(empty ? null : Buffer.concat(chunks), { status, statusText: res.statusMessage ?? "", headers }));
      });
    });
    req.on("error", (err) => {
      reject(new TypeError("fetch failed", { cause: err }));
    });
    req.end(init.body);
  });
}
