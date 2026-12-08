// CSR-WO-2018 §1.1 (rate-limit/RULES.md RL-11, RL-12; auth/CHECKS.md G4): refusals counted into rows per window, on
// an injected clock. Each row is shaped by the audit's own table, and every field is written bare.

import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";

import { ephemeralDigester } from "../../src/audit/digest.ts";
import { shapeRow } from "../../src/audit/policy.ts";
import { BURST_WINDOW_SECONDS, MAX_TALLY_NAMES, RefusalBursts } from "../../src/transport/bursts.ts";

const WINDOW_MS = BURST_WINDOW_SECONDS * 1000;
const digester = ephemeralDigester();

function rig(cap = 10): { bursts: RefusalBursts; rows: string[]; advance: (ms: number) => void } {
  let now = 1_000;
  const rows: string[] = [];
  const bursts = new RefusalBursts({
    onEvent: (event, fields) => {
      const shaped = shapeRow(event, fields, digester);
      assert.equal(shaped.event, event, `${event} is in the table`);
      for (const [name, value] of Object.entries(shaped.fields)) assert.ok(!String(value).startsWith("hmac-sha256:"), `${event}.${name} is bare`);
      rows.push(`${shaped.event} by ${shaped.principal} ${JSON.stringify(shaped.fields)}`);
    },
    clock: () => now,
    cap,
  });
  return { bursts, rows, advance: (ms) => (now += ms) };
}

void describe("RL-11, G4: a refusal no verified principal stands behind is counted, never a row of its own", () => {
  void it("one unauthenticated-burst row per window, with the count and a tally by reason", () => {
    const { bursts, rows, advance } = rig();
    bursts.audit("auth-refused", { reason: "missing" });
    bursts.audit("http-refused", { status: 404, reason: "not-found" });
    bursts.audit("auth-refused", { reason: "missing" });
    bursts.audit("verifier-timeout", { limitMs: 5000 });
    bursts.audit("transport-error", { reason: "TypeError" });
    assert.deepEqual(rows, [], "nothing is written while the window is open");
    advance(WINDOW_MS);
    bursts.audit("auth-refused", { reason: "signature" });
    assert.deepEqual(rows, [`unauthenticated-burst by unauthenticated {"count":5,"windowS":60,"reasons":"missing:2,not-found:1,transport-error:1,verifier-timeout:1"}`]);
    bursts.flush();
    assert.equal(rows[1], `unauthenticated-burst by unauthenticated {"count":1,"windowS":60,"reasons":"signature:1"}`);
    bursts.flush();
    assert.equal(rows.length, 2, "an empty window writes nothing");
  });

  void it("a reason outside the tally's names, and names past the cap, are counted as other", () => {
    const { bursts, rows } = rig();
    bursts.audit("auth-refused", { reason: "Not A Name" });
    for (let i = 0; i < MAX_TALLY_NAMES + 10; i++) bursts.audit("auth-refused", { reason: `r${String(i)}` });
    bursts.flush();
    const reasons = (JSON.parse(rows[0]?.slice(rows[0].indexOf("{")) ?? "{}") as { reasons: string }).reasons.split(",");
    assert.equal(reasons.length, MAX_TALLY_NAMES);
    assert.ok(reasons.includes("other:12"), reasons.join(","));
  });
});

void describe("RL-11: a window ends on its own timer, with no further request", () => {
  void it("a window's row is written by its timer when the window ends, and nothing else has to happen", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const { bursts, rows, advance } = rig();
      bursts.audit("auth-refused", { reason: "missing" });
      assert.equal(bursts.limited("alice", "budget"), true);
      bursts.limited("alice", "budget");
      advance(WINDOW_MS - 1);
      mock.timers.tick(WINDOW_MS - 1);
      assert.equal(rows.length, 0, "nothing before the window ends");
      advance(1);
      mock.timers.tick(1);
      assert.deepEqual(rows.map((r) => r.slice(0, r.indexOf(" {"))), ["unauthenticated-burst by unauthenticated", "rate-limited-burst by alice"]);
    } finally {
      mock.timers.reset();
    }
  });
});

void describe("RL-11: a verified principal's rate-limited refusals are counted per principal per window", () => {
  void it("the first is its own row; the rest are one rate-limited-burst row for that principal", () => {
    const { bursts, rows, advance } = rig();
    assert.equal(bursts.limited("alice", "budget"), true, "the first refusal in a window is written by the caller");
    for (let i = 0; i < 5; i++) assert.equal(bursts.limited("alice", "budget"), false);
    assert.equal(bursts.limited("alice", "in-flight"), false);
    assert.equal(bursts.limited("bob", "budget"), true, "bob's window is his own");
    assert.deepEqual(rows, []);
    advance(WINDOW_MS);
    assert.equal(bursts.limited("alice", "budget"), true, "a new window: its first refusal is a row again");
    assert.deepEqual(rows, [`rate-limited-burst by alice {"count":6,"windowS":60,"reasons":"budget:5,in-flight:1"}`]);
  });

  void it("before the next row for the principal, its counted refusals are written first; the window stays open", () => {
    const { bursts, rows } = rig();
    bursts.limited("alice", "budget");
    bursts.limited("alice", "budget");
    bursts.limited("alice", "budget");
    bursts.audit("tool-call", { principal: "alice", tool: "echo", outcome: "ok" });
    bursts.audit("tool-call", { principal: "bob", tool: "echo", outcome: "ok" });
    assert.equal(bursts.limited("alice", "budget"), false, "still in the same window");
    bursts.flush();
    assert.deepEqual(rows, [
      `rate-limited-burst by alice {"count":2,"windowS":60,"reasons":"budget:2"}`,
      `tool-call by alice {"tool":"echo","outcome":"ok"}`,
      `tool-call by bob {"tool":"echo","outcome":"ok"}`,
      `rate-limited-burst by alice {"count":1,"windowS":60,"reasons":"budget:1"}`,
    ]);
  });
});

void describe("the transport's close writes the open windows' rows, and nothing is counted after it", () => {
  void it("flush writes every open window, then counts nothing: a late refusal arms no timer and writes no row", () => {
    const { bursts, rows } = rig();
    bursts.audit("auth-refused", { reason: "missing" });
    assert.equal(bursts.limited("alice", "budget"), true);
    bursts.limited("alice", "budget");
    bursts.flush();
    assert.deepEqual(rows.map((r) => r.slice(0, r.indexOf(" {"))), ["unauthenticated-burst by unauthenticated", "rate-limited-burst by alice"]);
    bursts.audit("auth-refused", { reason: "missing" });
    assert.equal(bursts.limited("bob", "budget"), false, "after close a rate-limited refusal writes no row: the store is closing");
    assert.equal(bursts.size, 0, "nothing is tracked after close");
    bursts.flush();
    assert.equal(rows.length, 2, "nothing was counted after close");
  });
});

void describe("RL-12: the principals tracked at once are capped; past the cap, refusals are one overflow row", () => {
  void it("at the cap a newcomer is counted into rate-limited-overflow by the node; the tracked keep their attribution", () => {
    const { bursts, rows, advance } = rig(2);
    assert.equal(bursts.limited("alice", "budget"), true);
    assert.equal(bursts.limited("bob", "budget"), true);
    assert.equal(bursts.limited("carol", "budget"), false, "past the cap: counted");
    assert.equal(bursts.limited("dave", "in-flight"), false);
    assert.equal(bursts.limited("alice", "budget"), false);
    assert.equal(bursts.size, 2, "never more than the cap");
    advance(WINDOW_MS);
    assert.equal(bursts.limited("carol", "budget"), true, "the windows ended: with room again, carol's refusal is her own row");
    assert.deepEqual(rows, [`rate-limited-burst by alice {"count":1,"windowS":60,"reasons":"budget:1"}`, `rate-limited-overflow by node {"cap":2,"count":2,"windowS":60,"reasons":"budget:1,in-flight:1"}`]);
    assert.equal(bursts.size, 1, "ended windows are dropped: only carol's is open");
  });
});
