// CSR-WO-6000a: the issuer's key set, served to the core's verifier on loopback over TLS. A spike: no package imports
// this.
//
// The node refuses a key-set URL that is not https: (CHECKS J1), so this serves the issuer's key set on loopback over
// TLS, from a throwaway certificate the caller made outside the repository, and trusts it through the verifier's own
// CA option (AUTH_JWKS_CA_FILE's reader). Each request for the key set is fetched again from the issuer, so a key the
// issuer rotates in is seen as the node would see it, through its own cache.
//
// Environment (every path outside the repository): SPIKE_ISSUER (the `iss` the node expects), SPIKE_JWKS_SOURCE (the
// issuer's own key-set URL, http on loopback), SPIKE_TLS_CERT, SPIKE_TLS_KEY and SPIKE_TLS_CA (PEM files).

import { readFileSync } from "node:fs";
import { get } from "node:http";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import process from "node:process";
import { readCaFile } from "../../packages/core/src/auth/verifier.ts";

export const env = (name: string): string => {
  const v = process.env[name];
  if (v === undefined || v === "") throw new Error(`${name} is not set`);
  return v;
};

/** Loopback only: the spike never reaches or serves another address. */
export const LOOPBACK = new Set(["127.0.0.1", "[::1]", "localhost"]);

export interface LoopbackJwks {
  /** The `iss` the node expects. */
  readonly issuer: string;
  /** The key set's https URL on loopback, for the verifier. */
  readonly jwksUrl: string;
  /** The CA the verifier trusts the key set's certificate by. */
  readonly jwksCa: ReturnType<typeof readCaFile>;
  /** How many times the verifier has fetched the key set. */
  served(): number;
  close(): void;
}

export async function startLoopbackJwks(): Promise<LoopbackJwks> {
  const source = new URL(env("SPIKE_JWKS_SOURCE"));
  if (source.protocol !== "http:" || !LOOPBACK.has(source.hostname)) throw new Error("SPIKE_JWKS_SOURCE must be http on loopback");
  const fetchSource = (): Promise<{ status: number; body: Buffer }> =>
    new Promise((resolve, reject) => {
      const req = get(source, { timeout: 3000 }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => { resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }); });
      });
      req.on("timeout", () => { req.destroy(new Error("timeout")); });
      req.on("error", reject);
    });
  let served = 0;
  const tls = createServer({ cert: readFileSync(env("SPIKE_TLS_CERT")), key: readFileSync(env("SPIKE_TLS_KEY")) }, (req, res) => {
    if (req.url !== "/jwks.json") {
      res.writeHead(404).end();
      return;
    }
    served++;
    fetchSource().then(
      ({ status, body }) => { res.writeHead(status, { "content-type": "application/json" }).end(body); },
      () => { res.writeHead(502).end(); },
    );
  });
  await new Promise<void>((resolve) => tls.listen(0, "127.0.0.1", resolve));
  const port = (tls.address() as AddressInfo).port;
  return {
    issuer: env("SPIKE_ISSUER"),
    jwksUrl: `https://127.0.0.1:${String(port)}/jwks.json`,
    jwksCa: readCaFile(env("SPIKE_TLS_CA")),
    served: () => served,
    close: () => { tls.close(); },
  };
}

/** A token's header (0) or payload (1), read only to compare; never printed. Empty if it does not decode. */
export const jwtPart = (token: string, i: 0 | 1): Record<string, unknown> => {
  try {
    return JSON.parse(Buffer.from(token.split(".")[i] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
};

/** The token's own subject, to compare with the node's principal. */
export const subjectOf = (token: string): unknown => jwtPart(token, 1)["sub"];
