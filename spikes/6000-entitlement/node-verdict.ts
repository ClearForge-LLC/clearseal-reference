// CSR-WO-6000a: the core's own verifier (auth/verifier.ts, unchanged) judging real tokens from the issuer under test.
// A spike: no package imports this, and it imports the verifier only to run it.
//
// The key set is served to the verifier on loopback over TLS (loopback-jwks.ts).
//
// Input, one JSON object a line on stdin: {"case": "<label>", "audience": "<audience the node is configured with>",
// "tokenFile": "<path>", "verifier": "<label, optional: cases with the same label share one verifier and its cache>",
// "maxLifetimeS": <optional, AUTH_MAX_TOKEN_LIFETIME_S's value>, "jwksTtlS": <optional, AUTH_JWKS_TTL_S's value>},
// or {"case": "<label>", "sleepS": <n>} to wait. Output, one line a case: its label, the verdict, the refusal's
// reason, and whether the principal is the token's own subject. Never a token, a claim's value or a key.
//
// Environment: as loopback-jwks.ts.

import { readFileSync } from "node:fs";
import process from "node:process";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { JwtVerifier } from "../../packages/core/src/auth/verifier.ts";
import { startLoopbackJwks, subjectOf } from "./loopback-jwks.ts";

const keys = await startLoopbackJwks();
const { issuer, jwksUrl, jwksCa } = keys;

const verifiers = new Map<string, JwtVerifier>();
const lines = createInterface({ input: process.stdin });
for await (const line of lines) {
  if (line.trim() === "") continue;
  const c = JSON.parse(line) as { case: string; audience?: string; tokenFile?: string; verifier?: string; maxLifetimeS?: number; jwksTtlS?: number; sleepS?: number };
  if (c.sleepS !== undefined) {
    await sleep(c.sleepS * 1000);
    process.stdout.write(`${JSON.stringify({ case: c.case, slept: c.sleepS })}\n`);
    continue;
  }
  const audience = c.audience ?? "";
  const key = c.verifier ?? `${c.case}\u0000${audience}\u0000${String(c.maxLifetimeS)}`;
  let v = verifiers.get(key);
  if (v === undefined) {
    v = new JwtVerifier({ issuer, jwksUrl, audience, jwksCa, ...(c.maxLifetimeS === undefined ? {} : { maxTokenLifetimeS: c.maxLifetimeS }), ...(c.jwksTtlS === undefined ? {} : { jwksTtlS: c.jwksTtlS }) });
    verifiers.set(key, v);
  }
  const token = readFileSync(c.tokenFile ?? "", "utf8").trim();
  const before = keys.served();
  const verdict = await v.verify({ authorization: `Bearer ${token}` });
  const out: Record<string, unknown> = { case: c.case, ok: verdict.ok, fetches: keys.served() - before };
  if (verdict.ok) out["principalIsSub"] = verdict.principal.id === subjectOf(token);
  else out["reason"] = verdict.reason ?? "refused";
  process.stdout.write(`${JSON.stringify(out)}\n`);
}
keys.close();
