// Red-team F1 on CSR-WO-1003: every HTTP-level refusal the transport sends is audited once, with a one-word
// reason and the principal once it is known (CHECKS.md H1: the duplicate Authorization header is
// `duplicate-authorization`). An event that writes its own line (auth-refused, verifier-timeout,
// verifier-contract) is not written twice. CSR-WO-2018 §1.1 (G4): a refusal no verified principal stands behind
// writes no row of its own; it is counted into the window's unauthenticated-burst row by that reason.

import assert from "node:assert/strict";
import { connect } from "node:net";
import { after, before, describe, it } from "node:test";

import { readVerdict, type Verifier } from "../../src/transport/verifier.ts";
import { BEARER, held, modern, modernBody, modernHeaders, raw, type Reply, start, type Started } from "./helpers.ts";

/** Raw bytes on a socket, for what an HTTP client will not send (two Host headers). */
function rawSocket(port: number, text: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const sock = connect(port, "127.0.0.1", () => sock.end(text));
    let out = "";
    sock.on("data", (d: Buffer) => (out += d.toString("latin1")));
    sock.on("end", () => {
      resolve({ status: Number(/^HTTP\/1\.1 (\d+)/.exec(out)?.[1] ?? 0), headers: {}, text: out, json: undefined });
    });
    sock.on("error", reject);
  });
}

const withoutAuth = (): Record<string, string> => {
  const h = modernHeaders("tools/list");
  delete h["authorization"];
  return h;
};

const body = (): string => JSON.stringify(modernBody("tools/list"));
const PRINCIPAL = "test-principal";

interface Case {
  name: string;
  send: (s: Started) => Promise<Reply>;
  status: number;
  /** The row written now, or for a refusal nothing verified stands behind, the reason it is counted by. */
  line: string | { counted: string };
}

const CASES: Case[] = [
  { name: "a target that is not origin-form", send: (s) => raw(s.t, { path: "*", headers: modernHeaders("tools/list"), body: body() }), status: 400, line: { counted: "request-target" } },
  { name: "an unknown route", send: (s) => raw(s.t, { path: "/nope", headers: modernHeaders("tools/list"), body: body() }), status: 404, line: { counted: "not-found" } },
  { name: "Host sent twice", send: (s) => rawSocket(s.t.port, `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${String(s.t.port)}\r\nHost: 127.0.0.1:${String(s.t.port)}\r\nConnection: close\r\nContent-Length: 2\r\n\r\n{}`), status: 400, line: { counted: "host-count" } },
  { name: "GET /mcp", send: (s) => raw(s.t, { method: "GET", headers: modernHeaders("tools/list") }), status: 405, line: { counted: "method" } },
  { name: "POST /health", send: (s) => raw(s.t, { method: "POST", path: "/health", body: "{}" }), status: 405, line: { counted: "method" } },
  { name: "POST the metadata document", send: (s) => raw(s.t, { method: "POST", path: "/.well-known/oauth-protected-resource/mcp", body: "{}" }), status: 405, line: { counted: "method" } },
  { name: "/health with a Host not allowed", send: (s) => raw(s.t, { method: "GET", path: "/health", headers: { host: "evil.example.invalid" } }), status: 403, line: { counted: "host-not-allowed" } },
  { name: "/mcp with a Host not allowed", send: (s) => raw(s.t, { headers: { ...modernHeaders("tools/list"), host: "evil.example.invalid" }, body: body() }), status: 403, line: { counted: "host-not-allowed" } },
  { name: "/mcp with an Origin not allowed", send: (s) => raw(s.t, { headers: { ...modernHeaders("tools/list"), origin: "https://evil.example.invalid" }, body: body() }), status: 403, line: { counted: "origin-not-allowed" } },
  { name: "H1 Authorization sent twice", send: (s) => raw(s.t, { headers: { ...modernHeaders("tools/list"), authorization: [`Bearer ${BEARER}`, `Bearer ${BEARER}`] }, body: body() }), status: 400, line: { counted: "duplicate-authorization" } },
  { name: "no Authorization", send: (s) => raw(s.t, { headers: withoutAuth(), body: body() }), status: 401, line: { counted: "refused" } },
  { name: "a token in the query too", send: (s) => raw(s.t, { path: "/mcp?access_token=x", headers: modernHeaders("tools/list"), body: body() }), status: 400, line: { counted: "token-elsewhere" } },
  { name: "Accept without JSON", send: (s) => raw(s.t, { headers: { ...modernHeaders("tools/list"), accept: "text/html" }, body: body() }), status: 406, line: `http-refused {"status":406,"reason":"not-acceptable","principal":"${PRINCIPAL}"}` },
  { name: "Content-Type not JSON", send: (s) => raw(s.t, { headers: { ...modernHeaders("tools/list"), "content-type": "text/plain" }, body: body() }), status: 415, line: `http-refused {"status":415,"reason":"content-type","principal":"${PRINCIPAL}"}` },
  { name: "a content coding", send: (s) => raw(s.t, { headers: { ...modernHeaders("tools/list"), "content-encoding": "gzip" }, body: body() }), status: 415, line: `http-refused {"status":415,"reason":"content-coding","principal":"${PRINCIPAL}"}` },
  { name: "a transfer coding other than chunked", send: (s) => raw(s.t, { headers: { ...modernHeaders("tools/list"), "transfer-encoding": "gzip, chunked" }, body: body(), chunked: true }), status: 400, line: `http-refused {"status":400,"reason":"transfer-coding","principal":"${PRINCIPAL}"}` },
  { name: "a body over the cap", send: (s) => raw(s.t, { headers: modernHeaders("tools/list"), body: "x".repeat(2048) }), status: 413, line: `http-refused {"status":413,"reason":"body-too-large","principal":"${PRINCIPAL}"}` },
  { name: "a body that is not UTF-8", send: (s) => raw(s.t, { headers: modernHeaders("tools/list"), body: Buffer.from([0x7b, 0xff, 0x7d]) }), status: 400, line: `http-refused {"status":400,"reason":"body-not-utf8","principal":"${PRINCIPAL}"}` },
  { name: "a body that is not JSON", send: (s) => raw(s.t, { headers: modernHeaders("tools/list"), body: "{" }), status: 400, line: `http-refused {"status":400,"reason":"parse-error","principal":"${PRINCIPAL}"}` },
  { name: "a duplicate key", send: (s) => raw(s.t, { headers: modernHeaders("tools/list"), body: '{"jsonrpc":"2.0","jsonrpc":"2.0"}' }), status: 400, line: `http-refused {"status":400,"reason":"duplicate-key","principal":"${PRINCIPAL}"}` },
  { name: "a lone surrogate", send: (s) => raw(s.t, { headers: modernHeaders("tools/list"), body: '{"a":"\\ud800"}' }), status: 400, line: `http-refused {"status":400,"reason":"lone-surrogate","principal":"${PRINCIPAL}"}` },
  { name: "nesting over the depth cap", send: (s) => raw(s.t, { headers: modernHeaders("tools/list"), body: `${"[".repeat(100)}${"]".repeat(100)}` }), status: 400, line: `http-refused {"status":400,"reason":"body-depth","principal":"${PRINCIPAL}"}` },
  { name: "a batch (framing)", send: (s) => raw(s.t, { headers: modernHeaders("tools/list"), body: "[]" }), status: 400, line: `http-refused {"status":400,"reason":"framing","principal":"${PRINCIPAL}"}` },
];

void describe("F1, G4: every HTTP-level refusal is audited once: a row, or counted by its reason", () => {
  let s: Started;
  let closed = false;
  before(async () => {
    s = await start({ limits: { maxBodyBytes: 1024, maxInFlight: 1 } });
  });
  after(async () => {
    if (!closed) await s.close();
  });

  const rows: string[] = [];
  const counted = new Map<string, number>();
  for (const c of CASES) {
    void it(`${String(c.status)} ${c.name}`, async () => {
      const before = s.lines.length;
      const r = await c.send(s);
      const written = s.lines.slice(before);
      rows.push(`| ${String(r.status)} | ${c.name} | ${typeof c.line === "string" ? written.join(" ; ") : `counted: ${c.line.counted}`} |`);
      assert.equal(r.status, c.status);
      if (typeof c.line === "string") assert.deepEqual(written, [c.line]);
      else {
        assert.deepEqual(written, [], "no row of its own");
        counted.set(c.line.counted, (counted.get(c.line.counted) ?? 0) + 1);
      }
    });
  }

  void it("503 at capacity: the second call is refused with one line naming the caller", async () => {
    const first = raw(s.t, { headers: modernHeaders("tools/call", "hold"), body: JSON.stringify(modernBody("tools/call", { name: "hold", arguments: {} })) });
    while (held.gates.length === 0) await new Promise((r) => setTimeout(r, 5));
    const before = s.lines.length;
    const r = await raw(s.t, { headers: modernHeaders("tools/list"), body: body() });
    const written = s.lines.slice(before);
    held.gates.splice(0).forEach((g) => {
      g.open();
    });
    await first;
    rows.push(`| ${String(r.status)} | at capacity | ${written.join(" ; ")} |`);
    assert.equal(r.status, 503);
    assert.deepEqual(written, [`http-refused {"status":503,"reason":"capacity","principal":"${PRINCIPAL}"}`]);
  });

  void it("G4: the counted refusals are one unauthenticated-burst row, tallied by reason", async () => {
    const before = s.lines.length;
    closed = true;
    await s.close();
    const reasons = [...counted].sort(([a], [b]) => (a < b ? -1 : 1)).map(([r, n]) => `${r}:${String(n)}`).join(",");
    const burst = `unauthenticated-burst {"principal":"unauthenticated","count":${String(CASES.filter((c) => typeof c.line !== "string").length)},"windowS":60,"reasons":"${reasons}"}`;
    rows.push(`| (window) | the counted refusals | ${s.lines.slice(before).join(" ; ")} |`);
    assert.deepEqual(s.lines.slice(before), [burst]);
    console.log(`REFUSAL-AUDIT\n| status | case | audit line(s) |\n|---|---|---|\n${rows.join("\n")}`);
  });
});

void describe("F1, G4: events that write their own line are not written twice; with no principal, counted once", () => {
  for (const [name, verifier, status, reason] of [
    ["verifier timeout", { verify: () => new Promise(() => undefined) }, 503, "verifier-timeout"],
    ["verifier ok without a principal", { verify: () => Promise.resolve({ ok: true, principal: { id: "" } }) }, 500, "ok-without-principal"],
  ] as [string, Verifier, number, string][]) {
    void it(`${String(status)} ${name}`, async () => {
      const s = await start({ verifier, limits: { verifierTimeoutMs: 50 } });
      let closed = false;
      try {
        const r = await raw(s.t, { headers: modernHeaders("tools/list"), body: body() });
        assert.equal(r.status, status);
        assert.deepEqual(s.lines, [], "no row of its own");
        closed = true;
        await s.close();
        assert.deepEqual(s.lines, [`unauthenticated-burst {"principal":"unauthenticated","count":1,"windowS":60,"reasons":"${reason}:1"}`]);
      } finally {
        if (!closed) await s.close();
      }
    });
  }
});

void describe("R4: an answer that is no verdict, or cannot be read, breaks the verifier's contract (verifier-contract), never a transport-error; the principal is read once", () => {
  for (const [name, verify, counted] of [
    ["undefined", () => undefined, "not-a-verdict"],
    ["null", () => null, "not-a-verdict"],
    ["the string timeout", () => "timeout", "not-a-verdict"],
    ["a verdict whose ok getter throws", () => ({
      get ok(): never {
        throw new Error("getter broke");
      },
    }), "verdict-unreadable"],
    // Its then is read when the answer is adopted (R3), so it is refused there.
    ["a Proxy that throws on every read", () => new Proxy({}, { get: () => { throw new Error("proxy broke"); } }), "verifier-threw"],
    ["ok with a principal whose read throws", () => ({
      ok: true,
      get principal(): never {
        throw new Error("getter broke");
      },
    }), "verdict-unreadable"],
  ] as [string, () => unknown, string][]) {
    void it(`500: ${name}, counted as verifier-contract (${counted})`, async () => {
      const s = await start({ verifier: { verify } as unknown as Verifier, limits: { verifierTimeoutMs: 200 } });
      let closed = false;
      try {
        const r = await raw(s.t, { headers: modernHeaders("tools/list"), body: body() });
        closed = true;
        await s.close();
        console.log(`VERIFIER answers ${name} → ${String(r.status)}; ${s.lines.join(" | ")}`);
        assert.equal(r.status, 500);
        assert.deepEqual(s.lines, [`unauthenticated-burst {"principal":"unauthenticated","count":1,"windowS":60,"reasons":"${counted}:1"}`], "refused, and counted by its own reason");
      } finally {
        if (!closed) await s.close();
      }
    });
  }

  void it("200: a verdict's principal is read once, so the principal checked is the one served", async () => {
    let reads = 0;
    const verdict = {
      ok: true,
      get principal(): { id: string } {
        reads += 1;
        return { id: PRINCIPAL };
      },
    };
    const s = await start({ verifier: { verify: () => verdict } as unknown as Verifier, limits: { verifierTimeoutMs: 200 } });
    try {
      const r = await raw(s.t, { headers: modernHeaders("tools/list"), body: body() });
      console.log(`VERIFIER a principal getter → ${String(r.status)}, read ${String(reads)} time(s)`);
      assert.equal(r.status, 200);
      assert.equal(reads, 1, "the transport read the verdict's principal more than once");
    } finally {
      await s.close();
    }
  });
});

void describe("R3: the verifier's answer is adopted, as a native promise adopts it", () => {
  const good = { ok: true, principal: { id: PRINCIPAL } };
  const thenable = (settle: (resolve: (v: unknown) => void) => void): PromiseLike<never> => ({ then: ((resolve: (v: unknown) => void) => settle(resolve)) as PromiseLike<never>["then"] });
  for (const [name, verify, status, counted] of [
    ["a thenable that answers a verdict", () => thenable((resolve) => resolve(good)), 200, undefined],
    ["a plain verdict", () => good, 200, undefined],
    ["a thenable that never settles", () => thenable(() => undefined), 503, "verifier-timeout"],
    ["a thenable whose then throws", () => ({ then: () => { throw new Error("then broke"); } }), 500, "verifier-threw"],
    ["a verifier that throws", () => { throw new Error("verify broke"); }, 500, "verifier-threw"],
  ] as [string, () => unknown, number, string | undefined][]) {
    void it(`${String(status)}: ${name}`, async () => {
      const s = await start({ verifier: { verify } as unknown as Verifier, limits: { verifierTimeoutMs: 200 } });
      let closed = false;
      try {
        const r = await raw(s.t, { headers: modernHeaders("tools/list"), body: body() });
        console.log(`VERIFIER ${name} → ${String(r.status)}`);
        assert.equal(r.status, status);
        closed = true;
        await s.close();
        if (counted !== undefined) assert.deepEqual(s.lines, [`unauthenticated-burst {"principal":"unauthenticated","count":1,"windowS":60,"reasons":"${counted}:1"}`], "refused, and counted by its own reason");
      } finally {
        if (!closed) await s.close();
      }
    });
  }
});

void describe("R5: the principal served and audited is the copy checked, never the verifier's object", () => {
  void it("200: a principal whose id answers differently on a later read is served and audited under the id checked, read once", async () => {
    let reads = 0;
    const verdict = {
      ok: true,
      principal: {
        get id(): string {
          reads += 1;
          return reads === 1 ? PRINCIPAL : "";
        },
      },
    };
    const s = await start({ verifier: { verify: () => verdict } as unknown as Verifier, limits: { verifierTimeoutMs: 200 } });
    try {
      const r = await modern(s.t, "tools/call", { name: "echo", arguments: { text: "hi" } });
      const rows = s.lines.filter((l) => l.startsWith("tool-call "));
      console.log(`VERIFIER an id that changes after its check → ${String(r.status)}, read ${String(reads)} time(s); ${rows.join(" | ")}`);
      assert.equal(r.status, 200);
      assert.equal(reads, 1, "the verifier's principal was read again after its check");
      assert.equal(rows.length, 1, "the call has its tool-call row");
      assert.match(rows[0] ?? "", /"principal":"test-principal"/, "the row names the principal checked");
    } finally {
      await s.close();
    }
  });

  void it("the read verdict's principal is a frozen copy with no prototype, holding the id as checked", () => {
    const given = { id: PRINCIPAL, scopes: ["all"] };
    const v = readVerdict({ ok: true, principal: given });
    assert.equal(v.kind, "principal");
    const p = v.kind === "principal" ? v.principal : undefined;
    assert.notEqual(p, given, "the verifier's own object is not what is served");
    assert.equal(Object.getPrototypeOf(p), null);
    assert.equal(Object.isFrozen(p), true);
    assert.deepEqual(Object.getOwnPropertyDescriptor(p, "id"), { value: PRINCIPAL, writable: false, enumerable: true, configurable: false });
    assert.deepEqual(Reflect.ownKeys(p ?? {}), ["id"], "nothing else of the verifier's object is carried");
  });
});

void describe("R5: a refused verdict's fields are type-checked when read; nothing of the verifier's runs after", () => {
  const throwing = (): object => ({
    toString: (): never => {
      throw new Error("toString broke");
    },
    valueOf: (): never => {
      throw new Error("valueOf broke");
    },
  });
  const challenged = /^Bearer resource_metadata="[^"]*", error="invalid_token"$/;
  for (const [name, verdict, status, counted, challenge] of [
    ["an error that is an object whose conversion throws", () => ({ ok: false, error: throwing() }), 500, "error-not-a-code", undefined],
    ["an error that is a string but no RFC 6750 code", () => ({ ok: false, error: 'invalid_token", scope="admin' }), 500, "error-not-a-code", undefined],
    ["a reason that is an object whose conversion throws", () => ({ ok: false, error: "invalid_token", reason: throwing() }), 401, "refused", challenged],
    ["a reason no verifier of the core's gives", () => ({ ok: false, error: "invalid_token", reason: "a reason of its own" }), 401, "refused", challenged],
    ["a retry-after whose conversion throws (a contract breach since R6)", () => ({ ok: false, reason: "jwks-unavailable", unavailable: { retryAfterS: throwing() } }), 500, "unavailable-malformed", undefined],
  ] as [string, () => unknown, number, string, RegExp | undefined][]) {
    void it(`${String(status)}: ${name}, one row for one request`, async () => {
      const s = await start({ verifier: { verify: verdict } as unknown as Verifier, limits: { verifierTimeoutMs: 200 } });
      let closed = false;
      try {
        const r = await raw(s.t, { headers: modernHeaders("tools/list"), body: body() });
        closed = true;
        await s.close();
        console.log(`VERIFIER refuses with ${name} → ${String(r.status)} ${String(r.headers["www-authenticate"] ?? "")}; ${s.lines.join(" | ")}`);
        assert.equal(r.status, status);
        assert.equal(s.audits.includes("transport-error"), false, "never a transport-error");
        assert.deepEqual(s.lines, [`unauthenticated-burst {"principal":"unauthenticated","count":1,"windowS":60,"reasons":"${counted}:1"}`], "one request, counted once, by its own reason");
        if (status === 503) assert.equal(r.headers["retry-after"], "1", "the retry-after the core chose");
        if (challenge === undefined) assert.equal(r.headers["www-authenticate"], undefined);
        else assert.match(r.headers["www-authenticate"] ?? "", challenge, "the challenge carries no parameter the verifier wrote");
      } finally {
        if (!closed) await s.close();
      }
    });
  }
});

void describe("R6: an unavailable verdict is a plain object with a retry-after in range, or the verifier broke its contract", () => {
  class Soon {
    retryAfterS = 5;
  }
  for (const [name, unavailable, status, counted, retryAfter] of [
    ["false", false, 500, "unavailable-malformed", undefined],
    ["0", 0, 500, "unavailable-malformed", undefined],
    ["a string", "soon", 500, "unavailable-malformed", undefined],
    ["an array holding a retry-after", Object.assign([], { retryAfterS: 5 }), 500, "unavailable-malformed", undefined],
    ["an instance of a class holding a retry-after", new Soon(), 500, "unavailable-malformed", undefined],
    ["an object with no retry-after", {}, 500, "unavailable-malformed", undefined],
    ["a retry-after that is a numeric string", { retryAfterS: "5" }, 500, "unavailable-malformed", undefined],
    ["a retry-after of NaN", { retryAfterS: Number.NaN }, 500, "unavailable-malformed", undefined],
    ["a retry-after of 0", { retryAfterS: 0 }, 500, "unavailable-malformed", undefined],
    ["a retry-after above an hour", { retryAfterS: 3601 }, 500, "unavailable-malformed", undefined],
    ["a retry-after of Infinity", { retryAfterS: Number.POSITIVE_INFINITY }, 500, "unavailable-malformed", undefined],
    ["a plain object with a retry-after of 5 s", { retryAfterS: 5 }, 503, "jwks-unavailable", "5"],
  ] as [string, unknown, number, string, string | undefined][]) {
    void it(`${String(status)}: unavailable as ${name}, one row for one request`, async () => {
      const s = await start({ verifier: { verify: () => ({ ok: false, reason: "jwks-unavailable", unavailable }) } as unknown as Verifier, limits: { verifierTimeoutMs: 200 } });
      let closed = false;
      try {
        const r = await raw(s.t, { headers: modernHeaders("tools/list"), body: body() });
        closed = true;
        await s.close();
        console.log(`VERIFIER unavailable as ${name} → ${String(r.status)} retry-after ${String(r.headers["retry-after"] ?? "-")}; ${s.lines.join(" | ")}`);
        assert.equal(r.status, status);
        assert.equal(r.headers["retry-after"], retryAfter);
        assert.deepEqual(s.lines, [`unauthenticated-burst {"principal":"unauthenticated","count":1,"windowS":60,"reasons":"${counted}:1"}`], "one request, counted once, by its own reason");
      } finally {
        if (!closed) await s.close();
      }
    });
  }
});
