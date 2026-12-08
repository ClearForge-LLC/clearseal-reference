// CSR-WO-2017 §1.2 (rate-limit/RULES.md RL-10): one principal cannot hold every in-flight slot. The capacity slot
// is taken after authentication and before the body is read, so a principal that opens requests and never sends
// their bodies holds slots for the request timeout while spending one token each. Each principal's share is
// capped; over it, that principal is answered as the rate limit answers, and every other principal is served.

import assert from "node:assert/strict";
import { connect, type Socket } from "node:net";
import { after, describe, it } from "node:test";

import { testApprovalBackend } from "../../src/approval/service.ts";
import { DEFAULT_APPROVAL } from "../../src/approval/settings.ts";
import { rateLimitFromEnv } from "../../src/rate-limit/limiter.ts";
import { DEFAULT_LIMITS } from "../../src/transport/config.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { type RunningTransport, startTransport } from "../../src/transport/server.ts";
import { pinForTest } from "../fixtures/pin.ts";
import { modernHeaders } from "./helpers.ts";
import { call, PrincipalVerifier, readTool, rig } from "./principals.ts";
import { withinBound } from "../fixtures/wall-clock.ts";

const pastes: string[] = [];
after(() => {
  console.log(pastes.join("\n"));
});

/** A request as `principal` whose headers promise a body that never comes: it holds its slot until the request
 *  timeout. The socket's first response status line, once one arrives. */
function stalled(port: number, principal: string): { socket: Socket; status: Promise<number | undefined> } {
  const socket = connect(port, "127.0.0.1");
  const headers = { ...modernHeaders("tools/list"), authorization: `Bearer as:${principal}`, host: `127.0.0.1:${String(port)}`, "content-length": "100" };
  socket.write(`POST /mcp HTTP/1.1\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join("")}\r\n`);
  const status = new Promise<number | undefined>((resolve) => {
    let text = "";
    socket.on("data", (c: Buffer) => {
      text += c.toString("latin1");
      const m = /^HTTP\/1\.1 (\d{3})/.exec(text);
      if (m !== null) resolve(Number(m[1]));
    });
    socket.on("close", () => resolve(undefined));
    socket.on("error", () => resolve(undefined));
  });
  return { socket, status };
}

/** The transport refuses to start with this message; one that starts is closed, and the test fails by assertion. */
async function refusesStart(starting: Promise<RunningTransport>, message: RegExp): Promise<void> {
  let t: RunningTransport;
  try {
    t = await starting;
  } catch (err) {
    assert.match(String(err), message);
    return;
  }
  await t.close();
  assert.fail(`the transport started; expected ${String(message)}`);
}

const until = async (cond: () => boolean, ms = 5_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 5));
  }
};

void describe("CSR-WO-2017 §1.2: one principal cannot hold every in-flight slot (RL-10)", () => {
  void it("RL-10, RL-11: a principal's stalled bodies hold only its own share; over it 429, counted into its own rows, and another principal is served", async () => {
    const r = await rig();
    let closed = false;
    const flood = Array.from({ length: DEFAULT_LIMITS.maxInFlight }, () => stalled(r.t.port, "alice"));
    const statuses: number[] = [];
    for (const f of flood)
      void f.status.then((s) => {
        if (s !== undefined) statuses.push(s);
      });
    try {
      // Every request accounted for: answered, or holding a slot.
      await until(() => statuses.length + r.t.inFlight() >= DEFAULT_LIMITS.maxInFlight);
      assert.equal(r.t.inFlight(), 4, "alice holds only her share");
      assert.deepEqual(statuses, Array.from({ length: DEFAULT_LIMITS.maxInFlight - 4 }, () => 429), "every request past alice's share is refused 429");
      const bob = await call(r.t, "bob", "read", "b0");
      assert.equal(bob.status, 200, "bob, while alice's stalled bodies hold her share, is served");
      const rows = r.of("rate-limited");
      assert.deepEqual(rows, [{ principal: "alice", retryAfterS: 1, control: "in-flight" }], "the window's first refusal is its own row (RL-11)");
      assert.deepEqual(r.of("http-refused"), [], "no refusal wrote a second row");
      for (const f of flood) f.socket.destroy();
      closed = true;
      await r.close();
      const refused = DEFAULT_LIMITS.maxInFlight - 4;
      assert.deepEqual(r.of("rate-limited-burst"), [{ principal: "alice", count: refused - 1, windowS: 60, reasons: `in-flight:${String(refused - 1)}` }], "the rest are one row for alice");
      pastes.push(`IN-FLIGHT alice opens ${String(DEFAULT_LIMITS.maxInFlight)} requests and never sends a body: 4 held, ${String(statuses.length)} answered 429: one rate-limited row and one rate-limited-burst row (count ${String(refused - 1)}); bob → ${String(bob.status)}`);
    } finally {
      for (const f of flood) f.socket.destroy();
      if (!closed) await r.close();
    }
  });

  void it("RL-10: a slot is the principal's again once its request ends", async () => {
    const r = await rig();
    const flood = Array.from({ length: 4 }, () => stalled(r.t.port, "alice"));
    try {
      await until(() => r.t.inFlight() === 4);
      assert.equal((await call(r.t, "alice", "read", "a4")).status, 429, "a fifth is over her share");
      for (const f of flood) f.socket.destroy();
      await until(() => r.t.inFlight() === 0);
      assert.equal((await call(r.t, "alice", "read", "a5")).status, 200, "her slots are free again");
    } finally {
      for (const f of flood) f.socket.destroy();
      await r.close();
    }
  });

  void it("RL-10: measured, a stalled body holds its slot for the request timeout, then the slot is free [wall-clock]", async () => {
    const registry = pinForTest([readTool], compileSchema, DEFAULT_LIMITS);
    const timeoutMs = 1_000;
    const t = await startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new PrincipalVerifier(), config: { limits: { requestTimeoutMs: timeoutMs } }, audit: () => undefined });
    const f = stalled(t.port, "alice");
    try {
      await until(() => t.inFlight() === 1);
      const t0 = performance.now();
      await until(() => t.inFlight() === 0, 10_000);
      const held = performance.now() - t0;
      withinBound(held >= timeoutMs * 0.5 && held < timeoutMs + 2_500, `held ${held.toFixed(0)} ms`);
      pastes.push(`IN-FLIGHT a stalled body under requestTimeoutMs ${String(timeoutMs)}: its slot freed after ${held.toFixed(0)} ms (the default is ${String(DEFAULT_LIMITS.requestTimeoutMs)} ms)`);
    } finally {
      f.socket.destroy();
      await t.close();
    }
  });

  void it("RL-10: the setting is validated in the snapshot, 1 to 16, and checked against the transport's in-flight cap", async () => {
    assert.equal(rateLimitFromEnv({}).maxInFlightPerPrincipal, 4, "default 4");
    assert.equal(rateLimitFromEnv({ RATE_LIMIT_MAX_IN_FLIGHT_PER_PRINCIPAL: "16" }).maxInFlightPerPrincipal, 16);
    for (const bad of ["0", "17", "-1", "1.5", "x"]) assert.throws(() => rateLimitFromEnv({ RATE_LIMIT_MAX_IN_FLIGHT_PER_PRINCIPAL: bad }), /^RateLimitConfigError: RATE_LIMIT_MAX_IN_FLIGHT_PER_PRINCIPAL must be/, bad);
    const registry = pinForTest([readTool], compileSchema, DEFAULT_LIMITS);
    await refusesStart(startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new PrincipalVerifier(), config: { limits: { maxInFlight: 6 } }, rateLimit: { burst: 10, refillPerMinute: 10, maxPrincipals: 10, maxInFlightPerPrincipal: 4 } }), /RATE_LIMIT_MAX_IN_FLIGHT_PER_PRINCIPAL \(4\) must be at most half the in-flight cap \(6\)/);
  });

  void it("RL-10: with approval waits, a principal's waiting calls never take its last slot", async () => {
    const registry = pinForTest([readTool], compileSchema, DEFAULT_LIMITS);
    const waiting = (perPrincipal: number) => testApprovalBackend({ ...DEFAULT_APPROVAL, backend: "listener", waitSeconds: 5, maxWaiting: 8, maxWaitingPerPrincipal: perPrincipal }, () => 0, () => undefined).service;
    await refusesStart(startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new PrincipalVerifier(), approval: waiting(4) }), /APPROVAL_MAX_WAITING_PER_PRINCIPAL \(4\) must be less than RATE_LIMIT_MAX_IN_FLIGHT_PER_PRINCIPAL \(4\)/);
    const t = await startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new PrincipalVerifier(), approval: waiting(3) });
    await t.close();
  });
});
