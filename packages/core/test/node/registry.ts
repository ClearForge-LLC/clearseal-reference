// A loopback npm registry for the install-route tests (CSR-WO-3004 R5): it serves each package's document and tarballs
// from what the test hands it, records every request, and binds 127.0.0.1 only. A package's document is the registry's
// copy of its fields, which may differ from the package.json inside its tarball, as a registry's may (FEEDBACK F34).

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { integrityOf } from "../../src/release/bundle-tool.ts";

/** One version as the registry serves it: its fields (the registry's copy) and its tarball. */
export interface Served {
  readonly fields: Readonly<Record<string, unknown>>;
  readonly tarball: Buffer;
}

export interface Registry {
  readonly url: string;
  /** Every request, as `METHOD path`. */
  readonly requests: string[];
  close(): Promise<void>;
}

/** Serves `packages` (name, then version) until closed. The last version of each is its `latest`. */
export async function registry(packages: Readonly<Record<string, Readonly<Record<string, Served>>>>): Promise<Registry> {
  const requests: string[] = [];
  let base = "";
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
    requests.push(`${req.method ?? "?"} ${path}`);
    const tarball = /^\/-\/t\/(.+)\/([^/]+)\.tgz$/.exec(path);
    if (tarball !== null) {
      const served = packages[tarball[1] as string]?.[tarball[2] as string];
      if (served !== undefined) {
        res.writeHead(200, { "content-type": "application/octet-stream" });
        res.end(served.tarball);
        return;
      }
    }
    const versions = packages[path.slice(1)];
    if (versions === undefined) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end('{"error":"not found"}');
      return;
    }
    const name = path.slice(1);
    const doc = {
      name,
      "dist-tags": { latest: Object.keys(versions).at(-1) },
      versions: Object.fromEntries(Object.entries(versions).map(([v, s]) => [v, { ...s.fields, name, version: v, dist: { tarball: `${base}/-/t/${name}/${v}.tgz`, integrity: integrityOf(s.tarball) } }])),
    };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(doc));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  return {
    url: `${base}/`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
