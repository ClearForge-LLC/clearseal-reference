// CSR-WO-2018 §1.4, the architect's ruling (rate-limit/RULES.md RL-13): a response no verified principal stands behind
// carries `Connection: close` and its connection is closed after it, so a client without a valid token cannot keep a
// connection open; a verified principal's connection keeps Node's keep-alive, unchanged. Every socket is to 127.0.0.1.

import assert from "node:assert/strict";
import { connect } from "node:net";
import { describe, it } from "node:test";

import { BEARER, modernBody, start } from "./helpers.ts";

interface Exchange {
  /** The status line and headers of each response read on the one connection. */
  heads: string[];
  /** Whether the server closed the connection within `waitMs` of the last response. */
  closed: boolean;
}

/** Sends `request` on one connection, and again on the same connection after the first response, then waits. */
function twice(port: number, request: string, waitMs: number): Promise<Exchange> {
  return new Promise((resolve) => {
    const sock = connect(port, "127.0.0.1");
    let buf = "";
    let answered = 0;
    let timer: NodeJS.Timeout | undefined;
    const heads = (): string[] => buf.split(/(?=HTTP\/1\.1 \d{3})/).filter((r) => r.startsWith("HTTP/1.1")).map((r) => r.slice(0, r.indexOf("\r\n\r\n")));
    const done = (closed: boolean): void => {
      clearTimeout(timer);
      sock.destroy();
      resolve({ heads: heads(), closed });
    };
    sock.on("data", (d: Buffer) => {
      buf += d.toString("latin1");
      const n = heads().length;
      if (n === answered) return;
      answered = n;
      if (answered === 1 && !sock.writableEnded) sock.write(request);
      clearTimeout(timer);
      timer = setTimeout(() => done(false), waitMs);
    });
    sock.on("close", () => done(true));
    sock.on("error", () => undefined);
    sock.write(request);
  });
}

const header = (head: string, name: string): string | undefined => new RegExp(`^${name}: (.*)$`, "im").exec(head)?.[1];

void describe("RL-13: a response no verified principal stands behind closes its connection", () => {
  void it("token-free requests, refused or served, are each answered once with Connection: close, and the connection is closed", async () => {
    const s = await start();
    try {
      const host = `Host: 127.0.0.1:${String(s.t.port)}`;
      const body = JSON.stringify(modernBody("tools/list"));
      const cases: [string, string, string][] = [
        ["GET /health", `GET /health HTTP/1.1\r\n${host}\r\n\r\n`, "200"],
        ["the metadata document", `GET /.well-known/oauth-protected-resource/mcp HTTP/1.1\r\n${host}\r\n\r\n`, "200"],
        ["POST /mcp without a token", `POST /mcp HTTP/1.1\r\n${host}\r\nContent-Type: application/json\r\nContent-Length: ${String(body.length)}\r\n\r\n${body}`, "401"],
        ["POST /mcp with a token the verifier refuses", `POST /mcp HTTP/1.1\r\n${host}\r\nAuthorization: Bearer not-the-token\r\nContent-Type: application/json\r\nContent-Length: ${String(body.length)}\r\n\r\n${body}`, "401"],
        ["an unknown path", `GET /nope HTTP/1.1\r\n${host}\r\n\r\n`, "404"],
        ["GET /mcp", `GET /mcp HTTP/1.1\r\n${host}\r\n\r\n`, "405"],
      ];
      for (const [label, request, status] of cases) {
        const x = await twice(s.t.port, request, 2_000);
        assert.equal(x.heads.length, 1, `${label}: answered once; the second request on the connection is not read`);
        assert.match(x.heads[0] ?? "", new RegExp(`^HTTP/1\\.1 ${status} `), label);
        assert.equal(header(x.heads[0] ?? "", "Connection"), "close", `${label}: Connection: close`);
        assert.equal(x.closed, true, `${label}: the server closed the connection`);
      }
    } finally {
      await s.close();
    }
  });

  void it("a verified principal's connection keeps Node's keep-alive, unchanged: two requests on it, still open after", async () => {
    const s = await start();
    try {
      const body = JSON.stringify(modernBody("tools/list"));
      const request = `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${String(s.t.port)}\r\nAuthorization: Bearer ${BEARER}\r\nAccept: application/json\r\nContent-Type: application/json\r\nMcp-Protocol-Version: 2026-07-28\r\nMcp-Method: tools/list\r\nContent-Length: ${String(body.length)}\r\n\r\n${body}`;
      const x = await twice(s.t.port, request, 1_000);
      assert.equal(x.heads.length, 2, "both requests answered on one connection");
      for (const head of x.heads) {
        assert.match(head, /^HTTP\/1\.1 200 /);
        assert.equal(header(head, "Connection"), "keep-alive");
        assert.equal(header(head, "Keep-Alive"), "timeout=5", "Node's keep-alive hint, as before");
      }
      assert.equal(x.closed, false, "still open a second after its last response");
    } finally {
      await s.close();
    }
  });
});
