// CSR-WO-3003 R3: the delegated approver's verifier (approval/service.ts verifyDelegated) answers as the node's own
// does: its answer is adopted (a verdict, a native promise or a thenable), and its 5 s bound runs on a clock and a race
// captured at load, so a handler that replaced setTimeout or Promise.race cannot hold an approver's request.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { startApprovalListener } from "../../src/approval/listener.ts";
import { MemoryNotifier } from "../../src/approval/notifier.ts";
import { ApprovalService } from "../../src/approval/service.ts";
import { DEFAULT_APPROVAL } from "../../src/approval/settings.ts";
import type { Verifier } from "../../src/transport/verifier.ts";
import { windowRig } from "../ceiling/harness.ts";
import { JwtVerifier } from "../../src/auth/verifier.ts";
import { AUDIENCE, ISSUER, TestIssuer } from "../auth/issuer.ts";

const service = (verify: () => unknown): ApprovalService =>
  new ApprovalService({ settings: { ...DEFAULT_APPROVAL, backend: "listener", host: "127.0.0.1", port: 0 }, notifier: new MemoryNotifier(), clock: () => 1_000, audit: () => undefined, listens: true, delegatedVerifier: { verify } as unknown as Verifier });
const good = { ok: true, principal: { id: "approver-1" } };

void describe("R3: the delegated approver's verifier", () => {
  void it("a thenable, a plain verdict and a native promise are each taken as the verdict", async () => {
    const thenable = { then: (resolve: (v: unknown) => void): void => resolve(good) };
    for (const verify of [() => thenable, () => good, () => Promise.resolve(good)]) {
      // A rejection is an outcome too, so the comparison, not the throw, decides.
      // R5: the principal served is a copy with no prototype, holding the id checked.
      assert.deepEqual(await service(verify).verifyDelegated({}).catch((err: unknown) => `rejected: ${(err as Error).name}`), { kind: "principal", principal: Object.assign(Object.create(null) as object, { id: "approver-1" }), id: "approver-1" });
    }
  });

  void it("one that never answers is timed out at 5 s, though setTimeout and Promise.race were replaced when it was asked", async () => {
    const realSetTimeout = setTimeout;
    const globals = globalThis as unknown as Record<string, unknown>;
    const statics = Promise as unknown as Record<string, unknown>;
    const savedTimeout = globals["setTimeout"];
    const savedRace = statics["race"];
    const s = service(() => new Promise(() => undefined));
    let asked: Promise<unknown>;
    // Replaced only while the service is asked: its 5 s clock never fires, and its race never settles. The clock
    // forges a timer that holds what it was given (R3's timerHolds reads _onTimeout and _idleTimeout), so only the
    // clock captured at load ends the wait.
    globals["setTimeout"] = (fn: () => void, ms: number): unknown => (ms === 5_000 ? { _onTimeout: fn, _idleTimeout: ms, unref: () => undefined, ref: () => undefined, hasRef: () => false } : Reflect.apply(realSetTimeout, globalThis, [fn, ms]));
    statics["race"] = (): Promise<never> => new Promise(() => undefined);
    try {
      asked = s.verifyDelegated({});
    } finally {
      globals["setTimeout"] = savedTimeout;
      statics["race"] = savedRace;
    }
    const outcome = await new Promise<unknown>((resolve) => {
      const bound = realSetTimeout(() => {
        resolve("no answer within 7 s");
      }, 7_000);
      asked.then(
        (v) => {
          clearTimeout(bound);
          resolve(v);
        },
        (err: unknown) => {
          clearTimeout(bound);
          resolve(err);
        },
      );
    });
    assert.equal(outcome, "timeout");
  });

  void it("one whose 5 s timer an inherited _onTimeout setter took is timed out at once, not never", async () => {
    const noop = (): void => undefined;
    const s = service(() => new Promise(() => undefined));
    let asked: Promise<unknown>;
    // Only while the service is asked: a timer of 5 s gets a no-op in place of its callback.
    Object.defineProperty(Object.prototype, "_onTimeout", {
      configurable: true,
      get: () => noop,
      set(this: { _idleTimeout?: unknown }, value: unknown) {
        if (this._idleTimeout === 5_000) return;
        Object.defineProperty(this, "_onTimeout", { value, writable: true, configurable: true, enumerable: true });
      },
    });
    try {
      asked = s.verifyDelegated({});
    } finally {
      delete (Object.prototype as Record<string, unknown>)["_onTimeout"];
    }
    const outcome = await new Promise<unknown>((resolve) => {
      const bound = setTimeout(() => {
        resolve("no answer within 7 s");
      }, 7_000);
      asked.then(
        (v) => {
          clearTimeout(bound);
          resolve(v);
        },
        (err: unknown) => {
          clearTimeout(bound);
          resolve(err);
        },
      );
    });
    assert.equal(outcome, "timeout");
  });
});

/** R4: answers that break the verifier's contract, with the reason each is counted by (G6). */
const BREACHES: [string, () => unknown, string][] = [
  ["throws", () => {
    throw new Error("verify broke");
  }, "verifier-threw"],
  ["rejects", () => Promise.reject(new Error("verify broke")), "verifier-threw"],
  ["answers undefined", () => undefined, "not-a-verdict"],
  ["answers null", () => null, "not-a-verdict"],
  ["answers the string timeout", () => "timeout", "not-a-verdict"],
  ["answers a verdict whose ok getter throws", () => ({
    get ok(): never {
      throw new Error("getter broke");
    },
  }), "verdict-unreadable"],
  ["answers ok without a principal", () => ({ ok: true }), "ok-without-principal"],
];

void describe("R4: a delegated approver's verifier that breaks its contract is counted by its reason and charged to the address, as the transport's (G6)", () => {
  for (const [name, verify, reason] of BREACHES) {
    void it(`one that ${name}: 500, counted as ${reason}, and the address's budget spent`, async () => {
      const rows: { event: string; fields: Record<string, unknown> }[] = [];
      const s = new ApprovalService({ settings: { ...DEFAULT_APPROVAL, backend: "listener", host: "127.0.0.1", port: 0, listenerRateBurst: 2 }, notifier: new MemoryNotifier(), clock: () => 1_000, audit: (event, fields) => rows.push({ event, fields }), listens: true, delegatedVerifier: { verify } as unknown as Verifier });
      const l = await startApprovalListener(s, { host: "127.0.0.1", port: 1 });
      const statuses: number[] = [];
      try {
        for (let i = 0; i < 3; i++) {
          const res = await fetch(`${l.url}/approval/requests/req-unknown`, { headers: { authorization: "Bearer approver:bob" } });
          statuses.push(res.status);
          await res.body?.cancel();
        }
      } finally {
        await l.close();
      }
      console.log(`APPROVER verifier that ${name} → ${statuses.join(", ")}; rows ${JSON.stringify(rows)}`);
      assert.deepEqual(statuses, [500, 500, 429], "each is charged to the address: the third finds its budget spent");
      assert.deepEqual(rows, [{ event: "approval-unauthenticated-burst", fields: { principal: "unauthenticated", count: 3, windowS: 60, reasons: `${reason}:3` } }], "and counted by its reason");
    });
  }

  void it("on the window routes too: a verifier that throws on a delegated decision of a window is 500, counted as verifier-threw", async () => {
    const r = await windowRig({ delegatedVerifier: { verify: () => Promise.reject(new Error("verify broke")) } as unknown as Verifier });
    try {
      const p = await r.propose({ principal: "agent-a", tools: ["deploy"], purpose: "Planned maintenance", seconds: 60 });
      const id = String((p.json as { proposed: { window: string } }).proposed.window);
      const res = await r.listener("POST", `/approval/requests/${id}`, { bearer: "approver:bob", body: { decision: "approve" } });
      r.service.flushUnauthenticated();
      const counted = r.of("approval-unauthenticated-burst");
      console.log(`APPROVER window route, a verifier that throws → ${String(res.status)}; ${JSON.stringify(counted)}`);
      assert.equal(res.status, 500);
      assert.deepEqual(counted.map((f) => f["reasons"]), ["verifier-threw:1"]);
    } finally {
      await r.close();
    }
  });
});

void describe("R5: a delegated approver's refusal is read as the transport reads one (G6)", () => {
  void it("an error that is no RFC 6750 code breaks the contract: 500, counted as error-not-a-code, and the address's budget spent", async () => {
    const error = {
      toString: (): never => {
        throw new Error("toString broke");
      },
    };
    const rows: { event: string; fields: Record<string, unknown> }[] = [];
    const s = new ApprovalService({ settings: { ...DEFAULT_APPROVAL, backend: "listener", host: "127.0.0.1", port: 0, listenerRateBurst: 2 }, notifier: new MemoryNotifier(), clock: () => 1_000, audit: (event, fields) => rows.push({ event, fields }), listens: true, delegatedVerifier: { verify: () => ({ ok: false, error }) } as unknown as Verifier });
    const l = await startApprovalListener(s, { host: "127.0.0.1", port: 1 });
    const statuses: number[] = [];
    try {
      for (let i = 0; i < 3; i++) {
        const res = await fetch(`${l.url}/approval/requests/req-unknown`, { headers: { authorization: "Bearer approver:bob" } });
        statuses.push(res.status);
        await res.body?.cancel();
      }
    } finally {
      await l.close();
    }
    console.log(`APPROVER a refusal whose error is no code → ${statuses.join(", ")}; rows ${JSON.stringify(rows)}`);
    assert.deepEqual(statuses, [500, 500, 429], "each is charged to the address: the third finds its budget spent");
    assert.deepEqual(rows, [{ event: "approval-unauthenticated-burst", fields: { principal: "unauthenticated", count: 3, windowS: 60, reasons: "error-not-a-code:3" } }], "and counted by its reason");
  });
});

void describe("CSR-WO-3007 R1: a delegated approver's refusal is counted by the verifier's reason, as the transport counts it", () => {
  let issuer: TestIssuer;
  before(async () => {
    issuer = await TestIssuer.start();
  });
  after(async () => {
    await issuer.close();
  });
  const core = (): Verifier => new JwtVerifier({ issuer: ISSUER, jwksUrl: issuer.jwksUrl, audience: AUDIENCE, jwksCa: issuer.ca });
  const token = (extra: Record<string, unknown>): string => issuer.mint(TestIssuer.claims(Math.floor(Date.now() / 1000), { sub: "approver-1", ...extra }));

  void it("on the approval routes: a delegated token (act) is 401 and counted as act, and a wrong audience as aud", async () => {
    for (const [extra, reason] of [[{ act: { sub: "agent-7" } }, "act"], [{ aud: "https://them.example.invalid" }, "aud"]] as const) {
      const rows: { event: string; fields: Record<string, unknown> }[] = [];
      const s = new ApprovalService({ settings: { ...DEFAULT_APPROVAL, backend: "listener", host: "127.0.0.1", port: 0 }, notifier: new MemoryNotifier(), clock: () => 1_000, audit: (event, fields) => rows.push({ event, fields }), listens: true, delegatedVerifier: core() });
      const l = await startApprovalListener(s, { host: "127.0.0.1", port: 1 });
      const reply = await fetch(`${l.url}/approval/requests/req-unknown`, { headers: { authorization: `Bearer ${token(extra)}` } })
        .then(async (res) => ({ status: res.status, text: await res.text() }))
        .finally(() => l.close());
      const { status, text } = reply;
      console.log(`APPROVER a delegated approver's ${reason} refusal → ${String(status)}; rows ${JSON.stringify(rows)}`);
      assert.equal(status, 401);
      assert.ok(!/\bact\b|\baud\b|agent-7|them\.example/.test(text), "no reason or claim value reaches the caller");
      assert.deepEqual(rows, [{ event: "approval-unauthenticated-burst", fields: { principal: "unauthenticated", count: 1, windowS: 60, reasons: `${reason}:1` } }], `counted by its reason, ${reason}`);
    }
  });

  void it("on the window routes: a delegated token (act) deciding a window is 401 and counted as act", async () => {
    const r = await windowRig({ delegatedVerifier: core() });
    try {
      const p = await r.propose({ principal: "agent-a", tools: ["deploy"], purpose: "Planned maintenance", seconds: 60 });
      const id = String((p.json as { proposed: { window: string } }).proposed.window);
      const res = await r.listener("POST", `/approval/requests/${id}`, { bearer: token({ act: { sub: "agent-7" } }), body: { decision: "approve" } });
      r.service.flushUnauthenticated();
      const counted = r.of("approval-unauthenticated-burst");
      console.log(`APPROVER window route, a delegated token → ${String(res.status)}; ${JSON.stringify(counted)}`);
      assert.equal(res.status, 401);
      assert.deepEqual(counted.map((f) => f["reasons"]), ["act:1"]);
    } finally {
      await r.close();
    }
  });
});
