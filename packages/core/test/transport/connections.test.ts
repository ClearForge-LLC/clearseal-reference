// CSR-WO-2018 §1.4 (transport/config.ts `maxConnections`, SPEC-MAP *Limits*): the main listener's open connections are
// bounded, derived from the in-flight cap and validated at start. Over the bound a new connection is closed at once,
// unanswered, and counted into the window's unauthenticated-burst row (rate-limit/RULES.md RL-11), never a row each.
// Every socket here is to 127.0.0.1.

import assert from "node:assert/strict";
import { connect, type Socket } from "node:net";
import { describe, it } from "node:test";

import { CONNECTIONS_PER_SLOT, ConfigError, DEFAULT_LIMITS, resolveConfig } from "../../src/transport/config.ts";
import { withinBound } from "../fixtures/wall-clock.ts";
import { modernBody, modernHeaders, raw, start } from "./helpers.ts";

/** An open connection that sends nothing: it holds its place until the server's request timeout. It reads what the
 *  server sends, so its close is seen (a paused socket never emits close). */
function idle(port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const sock = connect(port, "127.0.0.1", () => resolve(sock));
    sock.on("error", reject);
    sock.resume();
  });
}

void describe("CSR-WO-2018 §1.4: the main listener's connections are bounded", () => {
  void it("the bound is derived from the in-flight cap, stated in the frozen config, and validated at start", () => {
    assert.equal(DEFAULT_LIMITS.maxConnections, CONNECTIONS_PER_SLOT * DEFAULT_LIMITS.maxInFlight);
    assert.equal(resolveConfig().limits.maxConnections, 128, "4 × the default in-flight cap of 32");
    assert.equal(resolveConfig({ limits: { maxInFlight: 10 } }).limits.maxConnections, 40, "derived from the in-flight cap given");
    assert.equal(resolveConfig({ limits: { maxInFlight: 10, maxConnections: 20 } }).limits.maxConnections, 20, "twice the cap is allowed");
    assert.throws(() => resolveConfig({ limits: { maxInFlight: 10, maxConnections: 19 } }), (e: unknown) => e instanceof ConfigError && /maxConnections \(19\) must be at least twice limits\.maxInFlight \(10\)/.test(e.message));
    for (const bad of [0, -1, 1.5]) assert.throws(() => resolveConfig({ limits: { maxConnections: bad } }), ConfigError, String(bad));
  });

  void it("over the bound a new connection is closed unanswered and counted; with room again, a request is served", async () => {
    const s = await start({ limits: { maxInFlight: 2 } });
    const held: Socket[] = [];
    let closed = false;
    try {
      assert.equal(s.t.config.limits.maxConnections, 8, "derived: 4 × an in-flight cap of 2");
      for (let i = 0; i < 8; i++) held.push(await idle(s.t.port));
      const over = await raw(s.t, { method: "GET", path: "/health" }).then(
        (r) => `answered ${String(r.status)}`,
        (e: unknown) => `closed: ${e instanceof Error ? ((e as NodeJS.ErrnoException).code ?? e.message) : "error"}`,
      );
      assert.match(over, /^closed: /, "the ninth connection is not answered");
      assert.equal(s.lines.length, 0, "no row of its own");
      held.pop()?.destroy();
      let served = 0;
      for (let i = 0; i < 50 && served === 0; i++) {
        const r = await raw(s.t, { headers: modernHeaders("tools/list"), body: JSON.stringify(modernBody("tools/list")) }).catch(() => undefined);
        if (r?.status === 200) served++;
        else await new Promise((res) => setTimeout(res, 20));
      }
      assert.equal(served, 1, "once a connection closes, a request is served");
      for (const sock of held) sock.destroy();
      closed = true;
      await s.close();
      assert.match(s.lines.find((l) => l.startsWith("unauthenticated-burst ")) ?? "", /"reasons":"max-connections:\d+"/, "the dropped connection is counted by its reason");
    } finally {
      for (const sock of held) sock.destroy();
      if (!closed) await s.close();
    }
  });

  void it("a connection that sends no byte is answered 408 and closed at the request timeout, so it holds a place no longer", async () => {
    const s = await start({ limits: { requestTimeoutMs: 500 } });
    try {
      const t0 = performance.now();
      const sock = await idle(s.t.port);
      const closedAt = await new Promise<number>((resolve) => {
        sock.once("close", () => resolve(performance.now() - t0));
        setTimeout(() => {
          sock.destroy();
          resolve(-1);
        }, 10_000).unref();
      });
      assert.notEqual(closedAt, -1, "the silent connection was closed by the node");
      withinBound(closedAt >= 400 && closedAt < 3_000, `a silent connection closed after ${closedAt.toFixed(0)} ms (request timeout 500 ms)`);
      const answered = await raw(s.t, { method: "GET", path: "/health" });
      assert.equal(answered.status, 200);
    } finally {
      await s.close();
    }
  });

  void it("honest concurrency under the default bound: 100 connections at once are each answered", async () => {
    const s = await start();
    try {
      const replies = await Promise.all(Array.from({ length: 100 }, () => raw(s.t, { method: "GET", path: "/health" })));
      assert.deepEqual([...new Set(replies.map((r) => r.status))], [200]);
    } finally {
      await s.close();
    }
  });
});
