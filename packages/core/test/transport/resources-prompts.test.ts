// CSR-WO-2009 §1.5–§1.13, §3: resources, resource templates and prompts on the wire. Each case is a
// real request to a running transport; every fixture handler records its runs, so "refused before the
// handler" is asserted, not assumed. Test data is generic (test:// URIs, N6).

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";

import type { CapabilityTag, PinnablePrompt, PinnableResource, PinnableResourceTemplate, PinnableTool } from "../../src/pinning/manifest.ts";
import { DEFAULT_LIMITS, type Limits } from "../../src/transport/config.ts";
import { keyedDigester } from "../../src/audit/digest.ts";
import { shapeRow } from "../../src/audit/policy.ts";
import { responseMatcher, staticPrompt } from "../../src/transport/primitives.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { startTransport, type RunningTransport, type TransportOptions } from "../../src/transport/server.ts";
import { pinForTest } from "../fixtures/pin.ts";
import { primitives, type Ran } from "../fixtures/primitives.ts";
import { gate, tag } from "../fixtures/tools.ts";
import { legacyHeaders, modernBody, modernHeaders, raw, type Reply } from "./helpers.ts";
import { PrincipalVerifier } from "./principals.ts";
import { scratchBase } from "../fixtures/tmp.ts";

// The outside file is this file's own: created here, in a directory only this process names, and removed here.
const BASE = mkdtempSync(`${scratchBase()}/clearseal-resources-`);
const OUT = `${BASE}/outside`;
const OUTSIDE = `${OUT}/secret.txt`;
before(() => {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(OUTSIDE, "not yours");
});
after(() => {
  rmSync(BASE, { recursive: true, force: true });
});

/** A tool and a prompt that each ask for input with request state: the cross-method replay pair. */
const askTool: PinnableTool = {
  name: "ask_tool",
  description: "Asks for input, with state.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  capability: tag("ask"),
  handler: (_args, ctx) => Promise.resolve(ctx.state === undefined ? { resultType: "input_required", inputRequests: { q: { method: "elicitation/create", params: { message: "q", requestedSchema: { type: "object", properties: {} } } } }, state: { step: 1 } } : { content: [{ type: "text", text: "tool done" }] }),
};

const READ: CapabilityTag = tag("extra");

function extraPrompts(held: { open?: () => void; wait?: Promise<void> }): PinnablePrompt[] {
  return [
    {
      name: "ask-prompt",
      description: "Asks for input, with state.",
      arguments: [],
      capability: READ,
      handler: (_args, ctx) => Promise.resolve(ctx.state === undefined ? { resultType: "input_required", inputRequests: { q: { method: "elicitation/create", params: { message: "q", requestedSchema: { type: "object", properties: {} } } } }, state: { step: 1 } } : { messages: [{ role: "user", content: { type: "text", text: "prompt done" } }] }),
    },
    {
      name: "echo-prompt",
      description: "Fills {{who}} with the static helper.",
      arguments: [{ name: "who", description: "Anyone", required: true }],
      capability: READ,
      handler: staticPrompt([{ role: "user", content: { type: "text", text: "Hello, {{who}}! {{missing}}" } }]),
    },
    {
      name: "pair-prompt",
      description: "Two placeholders, to prove one pass.",
      arguments: [
        { name: "a", description: "First", required: true },
        { name: "b", description: "Second", required: true },
      ],
      capability: READ,
      handler: staticPrompt([{ role: "user", content: { type: "text", text: "{{a}}/{{b}}" } }]),
    },
    {
      name: "slow-prompt",
      description: "Waits on a gate the test opens.",
      arguments: [],
      capability: READ,
      handler: async () => {
        await held.wait;
        return { messages: [{ role: "user", content: { type: "text", text: "slow" } }] };
      },
    },
  ];
}

/** Two variables with very different bounds: the template's whole-URI bound admits a span far longer
 *  than `a`'s own, so only the per-span bound refuses one before it is decoded. */
const twoTemplate: PinnableResourceTemplate = {
  uriTemplate: "test://two/{a}/{b}",
  name: "two",
  description: "Two variables, two bounds.",
  mimeType: "text/plain",
  variables: { a: { pattern: "[a-z]{1,2}", maxLength: 2 }, b: { pattern: ".*", maxLength: 256 } },
  capability: READ,
  handler: () => Promise.resolve({ contents: [{ text: "two" }] }),
};

const badBlob = {
  uri: "test://bad-blob",
  name: "bad-blob",
  description: "Returns a blob that is not base64.",
  mimeType: "application/octet-stream",
  capability: READ,
  handler: () => Promise.resolve({ contents: [{ blob: "this is not base64 !!!" }] }),
};

const reachingTemplate: PinnableResourceTemplate = {
  uriTemplate: "test://reach/{n}",
  name: "reach",
  description: "Reaches outside its (empty) domain.",
  mimeType: "text/plain",
  variables: { n: { pattern: "[0-9]{1,3}", maxLength: 3 } },
  capability: READ,
  handler: async (_vars, ctx) => {
    await ctx.cage.open(OUTSIDE, "r");
    return { contents: [{ text: "reached" }] };
  },
};

interface Rig {
  t: RunningTransport;
  ran: Ran[];
  rows: { event: string; fields: Record<string, string | number | readonly string[]> }[];
  of: (event: string) => Record<string, string | number | readonly string[]>[];
  open: () => void;
  close: () => Promise<void>;
}

async function rig(opts: Pick<TransportOptions, "rateLimit" | "tripwire"> & { limits?: Partial<Limits>; none?: boolean } = {}): Promise<Rig> {
  const ran: Ran[] = [];
  const rows: Rig["rows"] = [];
  const g = gate();
  const held = { wait: g.promise };
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  const p = primitives(ran);
  const registry = pinForTest([askTool], compileSchema, limits, true, {}, opts.none === true ? {} : { resources: [...p.resources, badBlob], resourceTemplates: [...p.resourceTemplates, reachingTemplate, twoTemplate], prompts: [...p.prompts, ...extraPrompts(held)] });
  let now = 1_000;
  const t = await startTransport({
    registry,
    serverInfo: { name: "@clearseal/core", version: "0.0.0" },
    config: { limits },
    verifier: new PrincipalVerifier(),
    requestStateKey: randomBytes(32),
    monotonic: () => now++,
    ...(opts.rateLimit === undefined ? {} : { rateLimit: opts.rateLimit }),
    ...(opts.tripwire === undefined ? {} : { tripwire: opts.tripwire }),
    audit: (event, fields) => {
      rows.push({ event, fields });
    },
  });
  return { t, ran, rows, of: (e) => rows.filter((r) => r.event === e).map((r) => r.fields), open: g.open, close: () => t.close() };
}

/** A header value as a client mirrors it: plain when it can be, else the Base64 sentinel (SH-31). */
const mirror = (v: string): string => (/^[\x21-\x7e]([\x20-\x7e\t]*[\x21-\x7e])?$/.test(v) ? v : `=?base64?${Buffer.from(v, "utf8").toString("base64")}?=`);

/** A conforming modern request as `principal`, Mcp-Name mirrored from params.uri or params.name. */
function req(t: RunningTransport, method: string, params: Record<string, unknown> = {}, o: { principal?: string; name?: string | null } = {}): Promise<Reply> {
  const named = typeof params["uri"] === "string" ? params["uri"] : typeof params["name"] === "string" ? params["name"] : undefined;
  const name = o.name === null ? undefined : (o.name ?? (named === undefined ? undefined : mirror(named)));
  const headers = { ...modernHeaders(method, name), authorization: `Bearer as:${o.principal ?? "alice"}` };
  // The client declares elicitation, so an input request may be returned (MR-8).
  return raw(t, { headers, body: JSON.stringify(modernBody(method, params, { "io.modelcontextprotocol/clientCapabilities": { elicitation: {} } })) });
}

let legacyId = 1;
function legacy(t: RunningTransport, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}): Promise<Reply> {
  return raw(t, { headers: { ...legacyHeaders(), authorization: "Bearer as:alice", "mcp-protocol-version": "2025-11-25", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: legacyId++, method, params }) });
}

const result = (r: Reply): Record<string, unknown> => (r.json as { result: Record<string, unknown> }).result;
/** The JSON-RPC error of a reply, asserted present: a success where a refusal was expected fails by
 *  assertion, never by reading a property of undefined. */
function error(r: Reply): { code: number; message: string; data?: unknown } {
  const e = (r.json as { error?: { code: number; message: string; data?: unknown } } | undefined)?.error;
  assert.ok(e !== undefined, `expected a JSON-RPC error, got ${String(r.status)} ${r.text.slice(0, 200)}`);
  return e;
}
const read = (t: RunningTransport, uri: string, o: { principal?: string } = {}): Promise<Reply> => req(t, "resources/read", { uri }, o);

void describe("CSR-WO-2009 §1.5, §1.6: capabilities and the list methods", () => {
  void it("server/discover and initialize declare resources and prompts, without subscribe or listChanged, when entries are registered", async () => {
    const r = await rig();
    try {
      const caps = result(await req(r.t, "server/discover"))["capabilities"];
      assert.deepEqual(caps, { tools: {}, resources: {}, prompts: {} });
      const init = await raw(r.t, { headers: { ...legacyHeaders(), authorization: "Bearer as:alice" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "x", version: "0" } } }) });
      assert.deepEqual(result(init)["capabilities"], { tools: {}, resources: {}, prompts: {} });
    } finally {
      await r.close();
    }
  });

  void it("a node with no resources or prompts declares neither and answers all six methods -32601, as before", async () => {
    const r = await rig({ none: true });
    try {
      assert.deepEqual(result(await req(r.t, "server/discover"))["capabilities"], { tools: {} });
      for (const [method, params] of [["resources/list", {}], ["resources/templates/list", {}], ["resources/read", { uri: "test://static-text" }], ["prompts/list", {}], ["prompts/get", { name: "plain" }]] as const) {
        const res = await req(r.t, method, params);
        assert.equal(res.status, 404, method);
        assert.equal(error(res).code, -32601, method);
      }
      assert.deepEqual(r.ran, []);
    } finally {
      await r.close();
    }
  });

  void it("the three lists serve the pinned entries in manifest order, with resultType, ttlMs and cacheScope private; a cursor is refused", async () => {
    const r = await rig();
    try {
      const resources = result(await req(r.t, "resources/list"));
      assert.deepEqual(resources["resources"], [
        { uri: "test://bad-blob", name: "bad-blob", description: "Returns a blob that is not base64.", mimeType: "application/octet-stream" },
        { uri: "test://static-binary", name: "static-binary", description: "A fixed image.", mimeType: "image/png" },
        { uri: "test://static-text", name: "static-text", description: "A fixed text.", mimeType: "text/plain" },
      ]);
      const templates = result(await req(r.t, "resources/templates/list"));
      assert.deepEqual((templates["resourceTemplates"] as { name: string }[]).map((t) => t.name), ["item-data", "open-view", "reach", "two"]);
      assert.deepEqual((templates["resourceTemplates"] as Record<string, unknown>[])[0], { uriTemplate: "test://items/{id}/data", name: "item-data", description: "Data by item id.", mimeType: "application/json" });
      const prompts = result(await req(r.t, "prompts/list"));
      const greeting = (prompts["prompts"] as { name: string; arguments: unknown }[]).find((p) => p.name === "greeting");
      assert.deepEqual(greeting?.arguments, [
        { name: "tone", description: "How", required: false },
        { name: "who", description: "Whom to greet", required: true },
      ]);
      for (const list of [resources, templates, prompts]) {
        assert.equal(list["resultType"], "complete");
        assert.equal(list["ttlMs"], 60_000);
        assert.equal(list["cacheScope"], "private");
      }
      for (const method of ["resources/list", "resources/templates/list", "prompts/list"]) {
        const refused = await req(r.t, method, { cursor: "x" });
        assert.equal(refused.status, 400, method);
        assert.equal(error(refused).message, "Invalid cursor");
      }
    } finally {
      await r.close();
    }
  });
});

void describe("CSR-WO-2009 §1.7: resources/read", () => {
  void it("a pinned resource: its contents carry the requested uri and the pinned mimeType, with caching hints", async () => {
    const r = await rig();
    try {
      const res = result(await read(r.t, "test://static-text"));
      assert.deepEqual(res["contents"], [{ uri: "test://static-text", mimeType: "text/plain", text: "This is a fixed text." }]);
      assert.equal(res["resultType"], "complete");
      assert.equal(res["ttlMs"], 60_000);
      assert.equal(res["cacheScope"], "private");
      const bin = result(await read(r.t, "test://static-binary"));
      assert.equal((bin["contents"] as { blob?: string; mimeType: string }[])[0]?.mimeType, "image/png");
    } finally {
      await r.close();
    }
  });

  void it("a blob that is not canonical base64 is never sent (RS-13): the read is a 500, as any malformed content is", async () => {
    const r = await rig();
    try {
      const res = await read(r.t, "test://bad-blob");
      assert.equal(res.status, 500);
      assert.equal(error(res).code, -32603);
      assert.ok(!res.text.includes("not base64"));
    } finally {
      await r.close();
    }
  });

  void it("a URI that matches nothing is 400 -32602 Resource not found, with no data and no handler run; never an empty contents", async () => {
    const r = await rig();
    try {
      for (const uri of ["test://nonexistent", "test://static-text/", "TEST://static-text", "test://items/1/datax", "test://items//data"]) {
        const res = await read(r.t, uri);
        assert.equal(res.status, 400, uri);
        assert.deepEqual(error(res), { code: -32602, message: "Resource not found" }, uri);
      }
      assert.deepEqual(r.ran, []);
    } finally {
      await r.close();
    }
  });

  void it("a template read: the handler receives the decoded variables", async () => {
    const r = await rig();
    try {
      const res = result(await read(r.t, "test://items/123/data"));
      assert.deepEqual(res["contents"], [{ uri: "test://items/123/data", mimeType: "application/json", text: '{"id":"123"}' }]);
      assert.deepEqual(r.ran, [{ entry: "item-data", args: { id: "123" } }]);
      const space = result(await read(r.t, "test://open/a%20b/view"));
      assert.equal((space["contents"] as { text: string }[])[0]?.text, "viewed a b");
    } finally {
      await r.close();
    }
  });
});

void describe("CSR-WO-2009 §1.9: the fixed refusal list and the template checks, before the handler", () => {
  // Against `open-view`, whose pinned pattern is `.*`: the pattern would accept every one of these.
  const forms: [string, string[]][] = [
    ["/", ["a/b", "a%2Fb", "a%2fb", "a%252Fb"]],
    ["\\", ["a\\b", "a%5Cb", "a%5cb", "a%255Cb"]],
    ["..", ["..", "%2E%2E", "%2e%2e", "a..b", "%252E%252E"]],
    ["NUL", ["a\u0000b", "a%00b", "a%2500b"]],
    ["control", ["a\u0001b", "a%01b", "a%7Fb", "a%C2%85b", "a%E2%80%AEb", "a%E2%80%A8b", "a%2501b"]],
    ["overlong UTF-8", ["a%C0%AFb", "a%E0%80%AFb", "%C0%AE%C0%AE"]],
    ["non-canonical spelling", ["%61", "a%7e", "a:b", "a%zz", "a%2", "é"]],
  ];
  for (const [what, values] of forms) {
    void it(`${what}: raw, percent-encoded and double-encoded forms are each refused as Resource not found, and the handler never runs`, async () => {
      const r = await rig();
      try {
        const unknown = await read(r.t, "test://nonexistent");
        for (const v of values) {
          const res = await read(r.t, `test://open/${v}/view`);
          assert.equal(res.status, 400, JSON.stringify(v));
          assert.deepEqual(error(res), error(unknown), `${JSON.stringify(v)}: the same answer as a URI that matches nothing`);
        }
        assert.deepEqual(r.ran, [], "the handler never ran");
        assert.ok(r.of("template-variable-refused").length >= 1);
        assert.ok(r.of("template-variable-refused").every((f) => f["template"] === "open-view" && f["variable"] === "path"));
      } finally {
        await r.close();
      }
    });
  }

  void it("a value over its pinned max_length, or off its pinned pattern, is refused before the handler", async () => {
    const r = await rig();
    try {
      for (const id of ["1234567890", "abc", "12a", "-1", ""]) {
        const res = await read(r.t, `test://items/${id}/data`);
        assert.equal(res.status, 400, id);
        assert.equal(error(res).message, "Resource not found");
      }
      const checks = r.of("template-variable-refused").map((f) => f["check"]);
      // The empty id is refused by the fixed list before its pattern (R2-prime).
      assert.deepEqual(checks, ["max-length", "pattern", "pattern", "pattern", "empty"]);
      const long = await read(r.t, `test://open/${"x".repeat(257)}/view`);
      assert.equal(long.status, 400, "over open-view's 256");
      assert.deepEqual(r.ran, []);
      assert.equal((await read(r.t, "test://items/123456789/data")).status, 200, "exactly max_length is accepted");
    } finally {
      await r.close();
    }
  });

  void it("a URI longer than any template could accept is refused without being scanned, and a span over its own bound without being decoded (adversarial F1)", async () => {
    const r = await rig();
    try {
      // About 1 MB on the legacy era, where Mcp-Name (and so the header limit) does not apply.
      const huge = await legacy(r.t, "resources/read", { uri: `test://open/${"a".repeat(1_000_000)}/view` });
      assert.deepEqual(error(huge), { code: -32602, message: "Resource not found" });
      assert.deepEqual(r.of("template-variable-refused"), [], "longer than open-view's bound: never matched, so no variable was checked");
      // Within two's whole-URI bound, but a's span (30 characters) is over a's own (2 × 12): refused by
      // length before decoding, so its broken escapes are never read.
      const span = await read(r.t, `test://two/${"%zz".repeat(10)}/b`);
      assert.equal(span.status, 400);
      assert.deepEqual(r.of("template-variable-refused").map((f) => [f["template"], f["variable"], f["check"]]), [["two", "a", "max-length"]]);
      assert.deepEqual(r.ran, []);
    } finally {
      await r.close();
    }
  });

  void it("two templates that both have a URI's shape: the read is refused, never first-wins, and neither handler runs", async () => {
    const ran: Ran[] = [];
    const twin = (name: string, uriTemplate: string): PinnableResourceTemplate => ({ uriTemplate, name, description: "", mimeType: "text/plain", variables: { v: { pattern: ".*", maxLength: 16 } }, capability: READ, handler: (vars) => {
      ran.push({ entry: name, args: { ...vars } });
      return Promise.resolve({ contents: [{ text: name }] });
    } });
    const rows: string[] = [];
    // Both splits pass every check, so only the one-match rule refuses: first-wins would read "a".
    const t = await startTransport({ registry: pinForTest([], compileSchema, DEFAULT_LIMITS, true, {}, { resourceTemplates: [twin("first", "test://dup/{v}.json"), twin("second", "test://dup/{v}")] }), serverInfo: { name: "x", version: "0" }, verifier: new PrincipalVerifier(), audit: (event) => rows.push(event) });
    try {
      const both = await read(t, "test://dup/a.json");
      assert.equal(both.status, 400);
      assert.deepEqual(error(both), { code: -32602, message: "Resource not found" });
      assert.ok(rows.includes("template-ambiguous"));
      assert.deepEqual(ran, []);
      assert.equal((await read(t, "test://dup/a")).status, 200, "a URI only one template has the shape of is read");
      assert.deepEqual(ran, [{ entry: "second", args: { v: "a" } }]);
    } finally {
      await t.close();
    }
  });

  void it("a variable or a prompt argument named __proto__ is an ordinary name: pinned, checked and passed as an own member (the oracle's finding)", async () => {
    const got: Record<string, string>[] = [];
    // Object.fromEntries, because a literal { __proto__: ... } would set the prototype, not a member.
    const variables = Object.fromEntries([["__proto__", { pattern: "[0-9]{1,4}", maxLength: 4 }]]) as PinnableResourceTemplate["variables"];
    const proto: PinnableResourceTemplate = { uriTemplate: "test://proto/{__proto__}", name: "proto", description: "", mimeType: "text/plain", variables, capability: READ, handler: (vars) => {
      got.push(vars);
      return Promise.resolve({ contents: [{ text: "ok" }] });
    } };
    const prompt: PinnablePrompt = { name: "proto-prompt", description: "", arguments: [{ name: "__proto__", description: "", required: true }], capability: READ, handler: (args) => {
      got.push(args);
      return Promise.resolve({ messages: [{ role: "user", content: { type: "text", text: "ok" } }] });
    } };
    const t = await startTransport({ registry: pinForTest([], compileSchema, DEFAULT_LIMITS, true, {}, { resourceTemplates: [proto], prompts: [prompt] }), serverInfo: { name: "x", version: "0" }, verifier: new PrincipalVerifier() });
    try {
      assert.equal((await read(t, "test://proto/12")).status, 200);
      assert.equal((await read(t, "test://proto/12345")).status, 400, "its pinned max_length applies");
      assert.equal((await req(t, "prompts/get", { name: "proto-prompt", arguments: JSON.parse('{"__proto__":"x"}') as Record<string, unknown> })).status, 200);
      assert.equal((await req(t, "prompts/get", { name: "proto-prompt", arguments: {} })).status, 400, "it is required, and missing");
      assert.equal(got.length, 2);
      assert.ok(got.every((g) => Object.hasOwn(g, "__proto__")), "an own member, never the prototype");
      // No prototype at all: an absent name is undefined, never an inherited function (adversarial F7).
      assert.ok(got.every((g) => Object.getPrototypeOf(g) === null && (g as { constructor?: unknown }).constructor === undefined && (g as { toString?: unknown }).toString === undefined));
      assert.deepEqual(got.map((g) => g["__proto__"]), ["12", "x"]);
    } finally {
      await t.close();
    }
  });

  void it("an alternation in a pinned pattern is anchored as a whole: (?:a|b) matches a or b, never a prefix or a suffix", async () => {
    const ran: Ran[] = [];
    const alt: PinnableResourceTemplate = { uriTemplate: "test://alt/{v}", name: "alt", description: "Alternation.", mimeType: "text/plain", variables: { v: { pattern: "ab|cd", maxLength: 16 } }, capability: READ, handler: (vars) => {
      ran.push({ entry: "alt", args: vars });
      return Promise.resolve({ contents: [{ text: "ok" }] });
    } };
    const t = await startTransport({ registry: pinForTest([], compileSchema, DEFAULT_LIMITS, true, {}, { resourceTemplates: [alt] }), serverInfo: { name: "x", version: "0" }, verifier: new PrincipalVerifier() });
    try {
      assert.equal((await read(t, "test://alt/ab")).status, 200);
      assert.equal((await read(t, "test://alt/cd")).status, 200);
      for (const v of ["abx", "xcd", "abcd"]) assert.equal((await read(t, `test://alt/${v}`)).status, 400, v);
      assert.deepEqual(ran.map((x) => x.args["v"]), ["ab", "cd"]);
    } finally {
      await t.close();
    }
  });
});

void describe("CSR-WO-2009 §1.8: prompts/get", () => {
  void it("a declared prompt returns its messages and pinned description; required and optional arguments are passed", async () => {
    const r = await rig();
    try {
      const res = result(await req(r.t, "prompts/get", { name: "greeting", arguments: { who: "ann" } }));
      assert.equal(res["description"], "A prompt with one required and one optional argument.");
      assert.deepEqual(res["messages"], [{ role: "user", content: { type: "text", text: "Hello, ann (plain)." } }]);
      assert.equal(res["resultType"], "complete");
      assert.equal(res["ttlMs"], undefined, "prompts/get is not on the caching page's list");
    } finally {
      await r.close();
    }
  });

  void it("an unknown name is -32602 with no echo; an undeclared argument, a missing required one, a non-string and an over-long value are each refused before the handler, naming no value", async () => {
    const r = await rig();
    try {
      const canary = "CANARY-7f3a";
      const unknown = await req(r.t, "prompts/get", { name: `no-such-${canary}` });
      assert.deepEqual(error(unknown), { code: -32602, message: "Unknown prompt" });
      const cases: [Record<string, unknown>, RegExp][] = [
        [{ who: "ann", [canary]: "x" }, /an argument the prompt does not declare/],
        [{ tone: canary }, /the required argument who is missing/],
        [{ who: 7 }, /the argument who must be a string/],
        [{ who: canary.repeat(1000) }, /the argument who is longer than 4096 bytes/],
      ];
      for (const [args, why] of cases) {
        const res = await req(r.t, "prompts/get", { name: "greeting", arguments: args });
        assert.equal(res.status, 400);
        assert.equal(error(res).code, -32602);
        assert.match(error(res).message, why);
        assert.ok(!res.text.includes(canary), "no value or undeclared key is echoed");
      }
      assert.equal((await req(r.t, "prompts/get", { name: "greeting", arguments: "who" })).status, 400, "arguments must be an object");
      assert.deepEqual(r.ran, [], "no handler ran");
      assert.equal((await req(r.t, "prompts/get", { name: "greeting", arguments: { who: "é".repeat(2048) } })).status, 200, "exactly 4,096 bytes is accepted");
    } finally {
      await r.close();
    }
  });

  void it("the static helper fills {{name}} literally in one pass: a value holding {{other}} or $& is not expanded", async () => {
    const r = await rig();
    try {
      const pair = result(await req(r.t, "prompts/get", { name: "pair-prompt", arguments: { a: "{{b}}", b: "x" } }));
      assert.deepEqual(pair["messages"], [{ role: "user", content: { type: "text", text: "{{b}}/x" } }], "a's value names b and stays as written");
      for (const who of ["{{who}}", "{{missing}}", "$&", "$'", "{{tone}}"]) {
        const res = result(await req(r.t, "prompts/get", { name: "echo-prompt", arguments: { who } }));
        assert.deepEqual(res["messages"], [{ role: "user", content: { type: "text", text: `Hello, ${who}! {{missing}}` } }], who);
      }
    } finally {
      await r.close();
    }
  });
});

void describe("CSR-WO-2009 §1.10: Mcp-Name mirrors params.uri and params.name (SH-24)", () => {
  void it("modern: absent or mismatched is 400 -32020 on resources/read and prompts/get, before any handler", async () => {
    const r = await rig();
    try {
      for (const [method, params] of [["resources/read", { uri: "test://static-text" }], ["prompts/get", { name: "plain" }]] as const) {
        const absent = await req(r.t, method, params, { name: null });
        assert.equal(absent.status, 400, `${method} absent`);
        assert.equal(error(absent).code, -32020);
        const wrong = await req(r.t, method, params, { name: method === "resources/read" ? "test://static-binary" : "greeting" });
        assert.equal(wrong.status, 400, `${method} mismatched`);
        assert.equal(error(wrong).code, -32020);
      }
      assert.deepEqual(r.ran, []);
      assert.equal((await read(r.t, "test://open/a%20b/view")).status, 200, "a mirrored value that needs Base64 is accepted when it matches");
    } finally {
      await r.close();
    }
  });

  void it("legacy: absent is accepted, present and mismatched is refused", async () => {
    const r = await rig();
    try {
      assert.equal((await legacy(r.t, "resources/read", { uri: "test://static-text" })).status, 200);
      const wrong = await legacy(r.t, "resources/read", { uri: "test://static-text" }, { "mcp-name": "test://static-binary" });
      assert.equal(error(wrong).code, -32020);
      assert.equal((await legacy(r.t, "prompts/get", { name: "plain" })).status, 200);
      const wrongPrompt = await legacy(r.t, "prompts/get", { name: "plain" }, { "mcp-name": "greeting" });
      assert.equal(error(wrongPrompt).code, -32020);
    } finally {
      await r.close();
    }
  });
});

void describe("CSR-WO-2009 §1.12, §1.13: MRTR and the legacy era", () => {
  const stateOf = (res: Reply): string => {
    const s = result(res)["requestState"];
    assert.equal(typeof s, "string");
    return s as string;
  };

  void it("a prompt's request state completes it, and a tools/call state replayed on prompts/get is refused, and the reverse", async () => {
    const r = await rig();
    try {
      const promptState = stateOf(await req(r.t, "prompts/get", { name: "ask-prompt" }));
      const toolState = stateOf(await req(r.t, "tools/call", { name: "ask_tool", arguments: {} }));
      const done = result(await req(r.t, "prompts/get", { name: "ask-prompt", requestState: promptState, inputResponses: { q: { action: "accept", content: {} } } }));
      assert.deepEqual(done["messages"], [{ role: "user", content: { type: "text", text: "prompt done" } }]);
      const replayOnPrompt = await req(r.t, "prompts/get", { name: "ask-prompt", requestState: toolState });
      assert.equal(replayOnPrompt.status, 400);
      assert.match(error(replayOnPrompt).message, /requestState refused: issued for a different request/);
      const replayOnTool = await req(r.t, "tools/call", { name: "ask_tool", arguments: {}, requestState: promptState });
      assert.equal(replayOnTool.status, 400);
      assert.match(error(replayOnTool).message, /requestState refused: issued for a different request/);
    } finally {
      await r.close();
    }
  });

  void it("a state minted for one URI or one prompt's arguments is refused on another", async () => {
    const r = await rig();
    try {
      const promptState = stateOf(await req(r.t, "prompts/get", { name: "ask-prompt" }));
      const onOther = await req(r.t, "prompts/get", { name: "plain", requestState: promptState });
      assert.match(error(onOther).message, /issued for a different request/);
      const onRead = await read(r.t, "test://static-text").then(() => req(r.t, "resources/read", { uri: "test://static-text", requestState: promptState }));
      assert.match(error(onRead).message, /issued for a different request/);
    } finally {
      await r.close();
    }
  });

  void it("legacy: each of the six methods is served in its legacy shape, without resultType, ttlMs or cacheScope", async () => {
    const r = await rig();
    try {
      const shapes: Record<string, string[]> = {
        "resources/list": ["resources"],
        "resources/templates/list": ["resourceTemplates"],
        "prompts/list": ["prompts"],
      };
      for (const [method, keys] of Object.entries(shapes)) assert.deepEqual(Object.keys(result(await legacy(r.t, method))), keys, method);
      assert.deepEqual(Object.keys(result(await legacy(r.t, "resources/read", { uri: "test://static-text" }))), ["contents"]);
      assert.deepEqual(Object.keys(result(await legacy(r.t, "resources/read", { uri: "test://items/7/data" }))), ["contents"]);
      assert.deepEqual(Object.keys(result(await legacy(r.t, "prompts/get", { name: "plain" }))), ["description", "messages"]);
      const notFound = await legacy(r.t, "resources/read", { uri: "test://nonexistent" });
      assert.equal(notFound.status, 200, "a legacy-era JSON-RPC error goes back at 200");
      assert.deepEqual(error(notFound), { code: -32602, message: "Resource not found" });
    } finally {
      await r.close();
    }
  });

  void it("legacy: an input request from a prompt is refused (LG-8), never carried", async () => {
    const r = await rig();
    try {
      const res = await legacy(r.t, "prompts/get", { name: "ask-prompt" });
      assert.equal(error(res).code, -32601);
      assert.deepEqual(r.of("legacy-input-required"), [{ method: "prompts/get", prompt: "ask-prompt", principal: "alice" }]);
    } finally {
      await r.close();
    }
  });
});

void describe("CSR-WO-2009 §1.11: every control of tools/call applies to the new methods", () => {
  void it("rate limit: resources/read, prompts/get and each list are counted; 429 at the limit", async () => {
    for (const [method, params] of [["resources/read", { uri: "test://static-text" }], ["resources/read", { uri: "test://items/1/data" }], ["prompts/get", { name: "plain" }], ["resources/list", {}], ["prompts/list", {}]] as const) {
      const r = await rig({ rateLimit: { burst: 2, refillPerMinute: 1, maxPrincipals: 100 } });
      try {
        assert.equal((await req(r.t, method, params)).status, 200);
        assert.equal((await req(r.t, method, params)).status, 200);
        const over = await req(r.t, method, params);
        assert.equal(over.status, 429, method);
        assert.equal(r.of("rate-limited").length, 1);
      } finally {
        await r.close();
      }
    }
  });

  void it("tripwire: a resource read, a template read and a prompt get each count as a read_only call", async () => {
    for (const [method, params] of [["resources/read", { uri: "test://static-text" }], ["resources/read", { uri: "test://items/1/data" }], ["prompts/get", { name: "plain" }]] as const) {
      const r = await rig({ tripwire: { threshold: 3, windowSeconds: 60, quietSeconds: 300, maxPrincipals: 100 } });
      try {
        for (let i = 0; i < 3; i++) assert.equal((await req(r.t, method, params)).status, 200);
        assert.equal(r.of("tripwire-read-burst").length, 1, `${method} ${JSON.stringify(params)}: the third read trips the wire`);
      } finally {
        await r.close();
      }
    }
  });

  void it("cage: a template handler reaching outside its pinned domain is refused, with a containment-refused row", async () => {
    const r = await rig();
    try {
      const res = await read(r.t, "test://reach/1");
      assert.equal(res.status, 500);
      assert.match(error(res).message, /reached outside its containment domain/);
      const refused = r.of("containment-refused");
      assert.equal(refused.length, 1);
      assert.equal(refused[0]?.["template"], "reach");
      assert.equal(refused[0]?.["method"], "resources/read");
      assert.equal(refused[0]?.["kind"], "fs", "the refusal is the reach's: its kind");
      assert.equal(refused[0]?.["sinkLength"], [...OUTSIDE].length, "and its sink (a length, never the path), not another failure");
      assert.deepEqual(r.of("resource-read").map((f) => f["outcome"]), ["containment-refused"]);
    } finally {
      await r.close();
    }
  });

  void it("timeout and in-flight slot: a slow prompt holds its slot until it settles and times out as a tool call does", async () => {
    const r = await rig({ limits: { handlerTimeoutMs: 200, maxInFlight: 1 } });
    try {
      const slow = req(r.t, "prompts/get", { name: "slow-prompt" });
      await new Promise((resolve) => setTimeout(resolve, 50));
      const busy = await read(r.t, "test://static-text");
      assert.equal(busy.status, 503, "the slow prompt holds the only in-flight slot");
      const timedOut = await slow;
      assert.equal(timedOut.status, 500);
      assert.equal(error(timedOut).message, "The tool call timed out");
      assert.deepEqual(r.of("handler-timeout"), [{ method: "prompts/get", prompt: "slow-prompt", limitMs: 200, principal: "alice" }]);
      r.open();
    } finally {
      r.open();
      await r.close();
    }
  });

  void it("audit: one row per handler run, naming the method and the pinned identity, and no row carries an argument or variable value (the -2002 canary)", async () => {
    const r = await rig();
    try {
      const canary = "canary4d2e";
      await read(r.t, "test://static-text");
      await read(r.t, `test://open/${canary}/view`);
      await req(r.t, "prompts/get", { name: "greeting", arguments: { who: canary, tone: canary } });
      await read(r.t, `test://open/${canary}%2F/view`);
      await req(r.t, "prompts/get", { name: "greeting", arguments: { who: `${canary}x`.repeat(1000) } });
      const reads = r.of("resource-read");
      assert.equal(reads.length, 2, "one row per handler run: the refused read ran none");
      assert.equal(reads[0]?.["resource"], "test://static-text");
      assert.equal(reads[1]?.["template"], "open-view");
      assert.match(String(reads[1]?.["uri"]), /^hmac-sha256:[A-Za-z0-9._-]+:[A-Za-z0-9_-]{43}$/, "the concrete URI only as a keyed digest");
      const gets = r.of("prompt-get");
      assert.equal(gets.length, 1);
      assert.deepEqual(Object.keys(gets[0] ?? {}).sort(), ["args", "method", "outcome", "principal", "prompt"]);
      const all = JSON.stringify(r.rows);
      assert.ok(!all.includes(canary), "no audit row carries a value from a URI or the arguments");
    } finally {
      await r.close();
    }
  });
});

void describe("CSR-WO-2009 fix round 1 (A4, the owner's ruling of 2026-12-04): a containment-refused row on a template read or a prompt get never carries the sink in the clear", () => {
  const sinkTemplate: PinnableResourceTemplate = {
    uriTemplate: "test://sinky/{v}/{w}",
    name: "sink-template",
    description: "Reaches a path built from v (and not from w).",
    mimeType: "text/plain",
    variables: { v: { pattern: "[A-Za-z0-9]{1,16}", maxLength: 16 }, w: { pattern: "[A-Za-z0-9]{1,16}", maxLength: 16 } },
    capability: READ,
    handler: async (vars, ctx) => {
      await ctx.cage.open(`${OUT}/${vars["v"] ?? ""}.txt`, "r");
      return { contents: [{ text: "reached" }] };
    },
  };
  const sinkPrompt: PinnablePrompt = {
    name: "sink-prompt",
    description: "Reaches a path built from its arguments.",
    arguments: [
      { name: "name", description: "Part of the path", required: true },
      { name: "extra", description: "Optional, empty here", required: false },
      { name: "other", description: "Not in the path", required: false },
    ],
    capability: READ,
    handler: async (args, ctx) => {
      await ctx.cage.open(`${OUT}/${args["name"] ?? ""}${args["extra"] ?? ""}`, "r");
      return { messages: [{ role: "user", content: { type: "text", text: "reached" } }] };
    },
  };
  const sinkStatic = {
    uri: "test://sinky-static",
    name: "sinky-static",
    description: "Reaches a fixed path: no caller value.",
    mimeType: "text/plain",
    capability: READ,
    handler: async (_vars: Record<string, string>, ctx: { cage: { open: (p: string, m?: string) => Promise<unknown> } }) => {
      await ctx.cage.open(`${OUT}/fixed.txt`, "r");
      return { contents: [{ text: "reached" }] };
    },
  };

  // R1 (red team, fix round 2): a static resource that takes a caller value through MRTR input responses.
  const sinkAsk: PinnableResource = {
    uri: "test://sinky-ask",
    name: "sinky-ask",
    description: "Asks for a name, then reaches a path built from it.",
    mimeType: "text/plain",
    capability: READ,
    handler: async (_vars, ctx) => {
      const answer = ctx.inputResponses?.["q"] as { content?: { name?: unknown } } | undefined;
      if (typeof answer?.content?.name !== "string") return { resultType: "input_required", inputRequests: { q: { method: "elicitation/create", params: { message: "name?", requestedSchema: { type: "object", properties: { name: { type: "string" } } } } } } };
      await ctx.cage.open(`${OUT}/${answer.content.name}`, "r");
      return { contents: [{ text: "reached" }] };
    },
  };

  async function sinkRig(): Promise<{ t: RunningTransport; rows: { event: string; fields: Record<string, unknown> }[] }> {
    const rows: { event: string; fields: Record<string, unknown> }[] = [];
    const t = await startTransport({
      registry: pinForTest([], compileSchema, DEFAULT_LIMITS, true, {}, { resources: [sinkStatic, sinkAsk], resourceTemplates: [sinkTemplate], prompts: [sinkPrompt] }),
      serverInfo: { name: "x", version: "0" },
      verifier: new PrincipalVerifier(),
      audit: (event, fields) => rows.push({ event, fields }),
    });
    return { t, rows };
  }
  const refusedRows = (rows: { event: string; fields: Record<string, unknown> }[]): Record<string, unknown>[] => rows.filter((r) => r.event === "containment-refused").map((r) => r.fields);

  void it("a template read: the row holds sinkDigest, sinkLength and the variables in the sink by name, and no part of the value", async () => {
    const { t, rows } = await sinkRig();
    try {
      const v = "CanaryVq7Lm2";
      const res = await read(t, `test://sinky/${v}/OtherW9`);
      assert.equal(res.status, 500);
      const row = refusedRows(rows)[0];
      assert.ok(row !== undefined, "one containment-refused row");
      const sink = `${OUT}/${v}.txt`;
      assert.equal(row["sink"], undefined, "no sink in the clear");
      assert.match(String(row["sinkDigest"]), /^hmac-sha256:[A-Za-z0-9._-]+:[A-Za-z0-9_-]{43}$/);
      assert.equal(row["sinkLength"], [...sink].length);
      assert.deepEqual(row["variables"], ["v"], "v is inside the sink; w is not");
      assert.equal(row["kind"], "fs");
      assert.equal(row["template"], "sink-template");
      const text = JSON.stringify(rows);
      for (let i = 0; i + 4 <= v.length; i++) assert.ok(!text.includes(v.slice(i, i + 4)), `no row holds ${v.slice(i, i + 4)}, a part of the value`);
    } finally {
      await t.close();
    }
  });

  void it("a prompt get: the row holds sinkDigest, sinkLength and the arguments in the sink by name (an empty value skipped), and no part of a value", async () => {
    const { t, rows } = await sinkRig();
    try {
      const name = "CanaryPx4Tz8";
      const res = await req(t, "prompts/get", { name: "sink-prompt", arguments: { name, extra: "", other: "NotInSink5" } });
      assert.equal(res.status, 500);
      const row = refusedRows(rows)[0];
      assert.ok(row !== undefined, "one containment-refused row");
      const sink = `${OUT}/${name}`;
      assert.equal(row["sink"], undefined, "no sink in the clear");
      assert.match(String(row["sinkDigest"]), /^hmac-sha256:[A-Za-z0-9._-]+:[A-Za-z0-9_-]{43}$/);
      assert.equal(row["sinkLength"], [...sink].length);
      assert.deepEqual(row["variables"], ["name"], "extra is empty (skipped), other is not in the sink");
      assert.equal(row["prompt"], "sink-prompt");
      const text = JSON.stringify(rows);
      for (let i = 0; i + 4 <= name.length; i++) assert.ok(!text.includes(name.slice(i, i + 4)), `no row holds ${name.slice(i, i + 4)}, a part of the value`);
    } finally {
      await t.close();
    }
  });

  void it("in the audit store, every primitive row keeps its own event and writes its identities, digests and length bare; no value reaches the store", async () => {
    const { t, rows } = await sinkRig();
    try {
      const v = "CanaryStore9Q";
      await read(t, `test://sinky/${v}/Other2`);
      await req(t, "prompts/get", { name: "sink-prompt", arguments: { name: v } });
      const digester = keyedDigester("test", new Uint8Array(32).fill(7));
      const shaped = rows.map((r) => shapeRow(r.event, r.fields, digester));
      const of = (event: string): Record<string, string | number>[] => shaped.filter((r) => r.event === event).map((r) => r.fields);
      assert.deepEqual(shaped.filter((r) => r.event === "unlisted"), [], "no primitive row is written as unlisted");
      const reads = of("resource-read");
      assert.equal(reads[0]?.["template"], "sink-template");
      assert.equal(reads[0]?.["method"], "resources/read");
      assert.equal(reads[0]?.["unlisted"], undefined, "every field of the row is listed");
      assert.equal(of("prompt-get")[0]?.["prompt"], "sink-prompt");
      const refused = of("containment-refused");
      assert.equal(refused.length, 2);
      for (const row of refused) {
        assert.equal(row["sink"], undefined);
        assert.match(String(row["sinkDigest"]), /^hmac-sha256:/);
        assert.equal(typeof row["sinkLength"], "number");
        assert.match(String(row["variables"]), /^hmac-sha256:/, "variables is a keyed digest in the store until a list-of-names kind is ruled on");
        assert.equal(row["unlisted"], undefined);
      }
      assert.ok(!JSON.stringify(shaped).includes(v.slice(0, 6)), "no value reaches the store");
    } finally {
      await t.close();
    }
  });

  void it("R1: a static resource read takes caller values through MRTR input responses, so its row has the A4 form: no sink, the digest, the length, and the input responses named", async () => {
    const { t, rows } = await sinkRig();
    try {
      const name = "CanaryIr5Kw3";
      assert.equal(result(await read(t, "test://sinky-ask"))["resultType"], "input_required");
      const res = await req(t, "resources/read", { uri: "test://sinky-ask", inputResponses: { q: { action: "accept", content: { name } } } });
      assert.equal(res.status, 500);
      const row = refusedRows(rows)[0];
      assert.ok(row !== undefined, "one containment-refused row");
      assert.equal(row["sink"], undefined, "no sink in the clear");
      assert.match(String(row["sinkDigest"]), /^hmac-sha256:/);
      assert.equal(row["sinkLength"], [...`${OUT}/${name}`].length);
      assert.deepEqual(row["variables"], ["inputResponses"], "a value from the input responses is in the sink; its keys are the caller's, so only the source is named");
      const text = JSON.stringify(rows);
      for (let i = 0; i + 4 <= name.length; i++) assert.ok(!text.includes(name.slice(i, i + 4)), `no row holds ${name.slice(i, i + 4)}`);
    } finally {
      await t.close();
    }
  });

  void it("R1: a static resource read with no input responses has the A4 form too, with variables []", async () => {
    const { t, rows } = await sinkRig();
    try {
      assert.equal((await read(t, "test://sinky-static")).status, 500);
      const row = refusedRows(rows)[0];
      assert.equal(row?.["sink"], undefined);
      assert.match(String(row?.["sinkDigest"]), /^hmac-sha256:/);
      assert.equal(row?.["sinkLength"], [...`${OUT}/fixed.txt`].length);
      assert.deepEqual(row?.["variables"], []);
    } finally {
      await t.close();
    }
  });

  void it("R5 and R8: the store writes resources/templates/list as a method, and a variable name that starts with an underscore as a variable name, bare", () => {
    const digester = keyedDigester("test", new Uint8Array(32).fill(7));
    assert.equal(shapeRow("rpc-refused", { code: -32602, method: "resources/templates/list", principal: "p" }, digester).fields["method"], "resources/templates/list");
    const v = shapeRow("template-variable-refused", { template: "t", variable: "__proto__", check: "pattern", principal: "p" }, digester).fields;
    assert.equal(v["variable"], "__proto__");
    assert.equal(v["unlisted"], undefined);
    assert.match(String(shapeRow("template-variable-refused", { template: "t", variable: "a-b", check: "pattern", principal: "p" }, digester).fields["variable"]), /^hmac-sha256:/, "a name outside the grammar is still digested");
  });

  void it("R2-prime: an empty value is refused by the fixed list, so empty variables cannot compose a double dot through any separator, a query or a fragment", async () => {
    const ran: Ran[] = [];
    const vars = { major: { pattern: "[0-9]*", maxLength: 8 }, minor: { pattern: "[0-9]*", maxLength: 8 }, patch: { pattern: "[0-9]*", maxLength: 8 }, file: { pattern: "[a-z]{1,16}", maxLength: 16 } };
    const composing = (name: string, uriTemplate: string): PinnableResourceTemplate => ({ uriTemplate, name, description: "", mimeType: "text/plain", variables: vars, capability: READ, handler: (v) => {
      // What a handler builds from its variables: here, a version directory and a file.
      ran.push({ entry: name, args: { path: `${v["major"] ?? ""}.${v["minor"] ?? ""}.${v["patch"] ?? ""}/${v["file"] ?? ""}` } });
      return Promise.resolve({ contents: [{ text: "ok" }] });
    } });
    const audited: { event: string; fields: Record<string, unknown> }[] = [];
    const templates = [composing("colon", "test://colon/{major}.{minor}.{patch}:{file}"), composing("dash", "test://dash/{major}.{minor}.{patch}-{file}"), composing("query", "test://query/{file}?v={major}.{minor}.{patch}"), composing("fragment", "test://fragment/{file}#{major}.{minor}.{patch}")];
    const t = await startTransport({ registry: pinForTest([], compileSchema, DEFAULT_LIMITS, true, {}, { resourceTemplates: templates }), serverInfo: { name: "x", version: "0" }, verifier: new PrincipalVerifier(), audit: (event, fields) => audited.push({ event, fields }) });
    try {
      for (const uri of ["test://colon/..:readme", "test://dash/..-readme", "test://query/readme?v=..", "test://fragment/readme#.."]) {
        const res = await read(t, uri);
        assert.equal(res.status, 400, uri);
        assert.deepEqual(error(res), { code: -32602, message: "Resource not found" }, uri);
      }
      assert.deepEqual(ran, [], "no handler composed a path");
      assert.deepEqual([...new Set(audited.filter((r) => r.event === "template-variable-refused").map((r) => r.fields["check"]))], ["empty"]);
      assert.equal((await read(t, "test://colon/1.2.3:readme")).status, 200, "a full version is read");
    } finally {
      await t.close();
    }
  });

  void it("N1, N2 (CSR-WO-3004 R2-4): input responses are read once, before the handler, into a frozen copy; a handler that reshapes them changes neither its refusal row nor what it names", async () => {
    const tries: Record<string, string> = {};
    const attempt = (name: string, act: () => void): void => {
      try {
        act();
        tries[name] = "took";
      } catch (err) {
        tries[name] = err instanceof TypeError ? "TypeError" : "other";
      }
    };
    // The three reshapings the adversarial pass used: a cycle, a value removed before the reach, a getter.
    const reshape = (ir: Record<string, unknown> | undefined, which: string): void => {
      const q = ir?.["q"] as Record<string, unknown>;
      const content = q["content"] as Record<string, unknown>;
      attempt(`${which}:cycle`, () => (q["loop"] = ir));
      attempt(`${which}:delete`, () => delete content["name"]);
      attempt(`${which}:getter`, () => Object.defineProperty(q, "probe", { enumerable: true, get: () => "probe" }));
    };
    const reshaped: PinnablePrompt = { name: "reshaped", description: "", arguments: [], capability: READ, handler: async (_a, ctx) => {
      const name = ((ctx.inputResponses?.["q"] as { content: { name: string } }).content).name;
      reshape(ctx.inputResponses, "prompt");
      await ctx.cage.open(`${OUT}/${name}`, "r").catch(() => undefined);
      return { messages: [{ role: "user", content: { type: "text", text: "x" } }] };
    } };
    const reshapedTool: PinnableTool = { name: "reshaped_tool", description: "", inputSchema: { type: "object", properties: {}, additionalProperties: false }, capability: tag("t"), handler: (_a, ctx) => {
      reshape(ctx.inputResponses, "tool");
      return Promise.resolve({ content: [{ type: "text", text: "x" }] });
    } };
    const rows: { event: string; fields: Record<string, unknown> }[] = [];
    const t = await startTransport({ registry: pinForTest([reshapedTool], compileSchema, DEFAULT_LIMITS, true, {}, { prompts: [reshaped] }), serverInfo: { name: "x", version: "0" }, verifier: new PrincipalVerifier(), requestStateKey: randomBytes(32), audit: (event, fields) => rows.push({ event, fields }) });
    try {
      const ir = { q: { action: "accept", content: { name: "CanaryRo9Xs4" } } };
      assert.equal((await req(t, "prompts/get", { name: "reshaped", inputResponses: ir })).status, 500);
      assert.equal((await req(t, "tools/call", { name: "reshaped_tool", arguments: {}, inputResponses: ir })).status, 200);
      console.log(`N1 a handler reshapes its copy of the input responses: ${JSON.stringify(tries)}`);
      assert.deepEqual(tries, { "prompt:cycle": "TypeError", "prompt:delete": "TypeError", "prompt:getter": "TypeError", "tool:cycle": "TypeError", "tool:delete": "TypeError", "tool:getter": "TypeError" }, "every member is frozen, for a primitive and a tool alike");
      const refused = rows.filter((r) => r.event === "containment-refused");
      assert.equal(refused.length, 1, "the refusal row is written");
      assert.deepEqual(refused[0]?.fields["variables"], ["inputResponses"], "and names the input responses, as the caller sent them");
      assert.deepEqual(ir, { q: { action: "accept", content: { name: "CanaryRo9Xs4" } } });
    } finally {
      await t.close();
    }
  });

  void it("N2: a matcher reads the input responses once, when it is built, and each later sink is checked against what it read", () => {
    let reads = 0;
    const counted = { q: { content: {} } };
    Object.defineProperty(counted.q.content, "name", { enumerable: true, get: () => ((reads += 1), "CanaryMt2Qp8") });
    const matches = responseMatcher(counted);
    assert.equal(reads, 1, "read once, as the matcher is built");
    assert.equal(matches("/out/CanaryMt2Qp8"), true);
    assert.equal(matches("/out/other"), false);
    assert.equal(matches("/out/xCanaryMt2Qp8y"), true);
    assert.equal(reads, 1, "never again for a later sink");
  });

  void it("R2: empty variables and literal dots cannot compose a dot segment: a URI whose path has a . or .. segment is refused before matching, and the handler never runs", async () => {
    const ran: Ran[] = [];
    const raw: PinnableResourceTemplate = { uriTemplate: "test://raw/{major}.{minor}.{patch}/{file}", name: "raw", description: "", mimeType: "text/plain", variables: { major: { pattern: "[0-9]*", maxLength: 8 }, minor: { pattern: "[0-9]*", maxLength: 8 }, patch: { pattern: "[0-9]*", maxLength: 8 }, file: { pattern: "[a-z]{1,16}", maxLength: 16 } }, capability: READ, handler: (vars) => {
      ran.push({ entry: "raw", args: { ...vars } });
      return Promise.resolve({ contents: [{ text: "ok" }] });
    } };
    const audited: { event: string; fields: Record<string, unknown> }[] = [];
    const t = await startTransport({ registry: pinForTest([], compileSchema, DEFAULT_LIMITS, true, {}, { resourceTemplates: [raw] }), serverInfo: { name: "x", version: "0" }, verifier: new PrincipalVerifier(), audit: (event, fields) => audited.push({ event, fields }) });
    try {
      for (const uri of ["test://raw/../readme", "test://raw/./readme", "test://raw/1.2.3/../readme"]) {
        const res = await read(t, uri);
        assert.equal(res.status, 400, uri);
        assert.deepEqual(error(res), { code: -32602, message: "Resource not found" }, uri);
      }
      assert.deepEqual(ran, [], "the handler never ran");
      assert.deepEqual(audited.filter((r) => r.event === "template-uri-refused").map((r) => r.fields["check"]), ["dot-segment", "dot-segment", "dot-segment"]);
      assert.equal((await read(t, "test://raw/1.2.3/readme")).status, 200, "an ordinary version path is read");
    } finally {
      await t.close();
    }
  });
});
