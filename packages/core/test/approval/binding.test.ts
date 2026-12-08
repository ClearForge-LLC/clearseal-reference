// CSR-WO-2016 §1.2 (approval/RULES.md APR-2, APR-37): the approved call is the executed call. Each case sends
// the request's text itself, so what the client wrote is what the node parses: `-0` survives `JSON.stringify`
// as `0`, so no helper that serialises a value could send it.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, describe, it } from "node:test";

import type { Described } from "../../src/approval/book.ts";
import { APPROVAL_META } from "../../src/transport/dispatch.ts";
import type { CallContext, Tool } from "../../src/transport/registry.ts";
import type { Principal, Verifier } from "../../src/transport/verifier.ts";
import { tag } from "../fixtures/tools.ts";
import { legacyHeaders, modernHeaders, raw, type Reply } from "../transport/helpers.ts";
import { approvalOf, rig } from "./harness.ts";

const pastes: string[] = [];
after(() => {
  console.log(pastes.join("\n"));
});

/** What one handler run received: its arguments and its context, as given. */
interface Received {
  args: Record<string, unknown>;
  ctx: CallContext;
}

/** `measure`: elevated, CAP-7 only, so a delegated approver may decide it; and `gauge`: read_only, no approval.
 *  Both record what the handler received. */
function recording(received: Received[]): Tool[] {
  const make = (name: string, capability: ReturnType<typeof tag>): Tool & { capability: ReturnType<typeof tag> } => ({
    name,
    description: `The ${name} fixture: it records what its handler receives.`,
    inputSchema: { type: "object", properties: { x: { type: "number" } }, additionalProperties: false },
    capability,
    handler: (args, ctx) => {
      received.push({ args, ctx });
      return Promise.resolve({ content: [{ type: "text", text: `${name} ran` }] });
    },
  });
  return [make("measure", tag("measure", { capability_class: "state_change", elevated: true })), make("gauge", tag("gauge"))];
}

/** `ask`: elevated, CAP-7 only, recording what its handler receives. With `x` 3 and no request state it asks for
 *  input, so the node seals `{ step: 1 }` into the result and the retry carries it. */
function asking(received: Received[]): Tool {
  return {
    name: "ask",
    description: "The ask fixture: it records what its handler receives, and asks for input once when x is 3.",
    inputSchema: { type: "object", properties: { x: { type: "number" } }, additionalProperties: false },
    capability: tag("ask", { capability_class: "state_change", elevated: true }),
    handler: (args, ctx) => {
      if (args["x"] === 3 && ctx.state === undefined) return Promise.resolve({ resultType: "input_required", state: { step: 1 } });
      received.push({ args, ctx });
      return Promise.resolve({ content: [{ type: "text", text: "ask ran" }] });
    },
  } as Tool;
}

/** A modern tools/call whose body is `text`, as written. */
function sendText(r: Awaited<ReturnType<typeof rig>>, tool: string, text: string, principal = "alice"): Promise<Reply> {
  return raw(r.t, { headers: { ...modernHeaders("tools/call", tool), authorization: `Bearer as:${principal}` }, body: text });
}

let nextId = 1;
/** A modern tools/call's text, with `x` spelled `x` as given, and optional input responses and approval request id. */
function modernText(tool: string, x: string, opts: { requestId?: string; inputResponses?: string; requestState?: string } = {}): string {
  const meta = `"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}${opts.requestId === undefined ? "" : `,"${APPROVAL_META}":{"requestId":"${opts.requestId}"}`}`;
  return `{"jsonrpc":"2.0","id":${String(nextId++)},"method":"tools/call","params":{"name":"${tool}","arguments":{"x":${x}}${opts.inputResponses === undefined ? "" : `,"inputResponses":${opts.inputResponses}`}${opts.requestState === undefined ? "" : `,"requestState":${JSON.stringify(opts.requestState)}`},"_meta":{${meta}}}}`;
}

async function approveByDelegate(r: Awaited<ReturnType<typeof rig>>, id: string): Promise<void> {
  const res = await r.listener("POST", `/approval/requests/${id}`, { bearer: "approver:bob", body: { decision: "approve" } });
  assert.equal(res.status, 200, res.text);
}

void describe("CSR-WO-2016 §1.2 item 1: -0 is normalised before the digest and the handler", () => {
  void it("APR-2 (CSR-WO-2016 §1.2 item 1): a grant for {x:0} redeems {x:-0}, and the handler receives 0, as Object.is tells them apart", async () => {
    const received: Received[] = [];
    const r = await rig({ more: recording(received) });
    try {
      const asked = await sendText(r, "measure", modernText("measure", "0", { inputResponses: `{"q":{"v":0}}` }));
      const id = approvalOf(asked).requestId ?? "";
      assert.equal(approvalOf(asked).status, "pending");
      await approveByDelegate(r, id);
      const redeemed = await sendText(r, "measure", modernText("measure", "-0", { requestId: id, inputResponses: `{"q":{"v":-0}}` }));
      assert.equal(redeemed.status, 200);
      assert.equal(received.length, 1, "the grant redeemed: -0 and 0 are one call");
      const got = received[0];
      assert.ok(got !== undefined);
      assert.ok(Object.is(got.args["x"], 0), `the handler received ${Object.is(got.args["x"], -0) ? "-0" : String(got.args["x"])}, not 0`);
      const v = (got.ctx.inputResponses?.["q"] as { v?: unknown } | undefined)?.v;
      assert.ok(Object.is(v, 0), "the input responses too");
      pastes.push("BINDING -0: approved {x:0}, redeemed {x:-0} → ran; the handler's x is +0 (Object.is), and its input response +0");
    } finally {
      await r.close();
    }
  });

  void it("every spelling of a negative zero reaches a handler as 0: -0, -0.0, -0e5, -0E-0 and -1e-400", async () => {
    const received: Received[] = [];
    const r = await rig({ more: recording(received) });
    try {
      for (const x of ["-0", "-0.0", "-0e5", "-0E-0", "-1e-400"]) {
        const reply = await sendText(r, "gauge", modernText("gauge", x));
        assert.equal(reply.status, 200, x);
        assert.ok(Object.is(received.at(-1)?.args["x"], 0), `${x} reached the handler as +0`);
      }
      // Nothing else moves: a small negative number is still negative.
      await sendText(r, "gauge", modernText("gauge", "-1e-300"));
      assert.equal(received.at(-1)?.args["x"], -1e-300);
    } finally {
      await r.close();
    }
  });
});

/** A legacy-era (`2025-11-25`) tools/call's text: the version header, no required `_meta`. */
function legacyText(tool: string, x: string, requestId?: string): string {
  const meta = requestId === undefined ? "" : `,"_meta":{"${APPROVAL_META}":{"requestId":"${requestId}"}}`;
  return `{"jsonrpc":"2.0","id":${String(nextId++)},"method":"tools/call","params":{"name":"${tool}","arguments":{"x":${x}}${meta}}}`;
}

function sendLegacy(r: Awaited<ReturnType<typeof rig>>, text: string, principal = "alice"): Promise<Reply> {
  return raw(r.t, { headers: { ...legacyHeaders({ "mcp-protocol-version": "2025-11-25" }), authorization: `Bearer as:${principal}` }, body: text });
}

/** A modern tools/call's text with the client capabilities given. */
function withCapabilities(tool: string, x: string, capabilities: string, requestId?: string): string {
  return modernText(tool, x, requestId === undefined ? {} : { requestId }).replace('"io.modelcontextprotocol/clientCapabilities":{}', `"io.modelcontextprotocol/clientCapabilities":${capabilities}`);
}

/** An elevated tool that takes any arguments (CAP-7 only). */
const settle: Tool & { capability: ReturnType<typeof tag> } = {
  name: "settle",
  description: "The settle fixture.",
  inputSchema: { type: "object", additionalProperties: true },
  capability: tag("settle", { capability_class: "state_change", elevated: true }),
  handler: () => Promise.resolve({ content: [{ type: "text", text: "settled" }] }),
};

/** Every capability the 2026-07-28 client schema names, each with every member it defines, and one extension. */
const EVERY_CAPABILITY = `{"elicitation":{"form":{},"url":{}},"extensions":{"io.modelcontextprotocol/ui":{"mimeTypes":["text/html;profile=mcp-app"]}},"roots":{"listChanged":true},"sampling":{"context":{},"tools":{}},"tasks":{"cancel":{},"list":{},"requests":{"elicitation":{"create":{}},"sampling":{"createMessage":{}}}}}`;

void describe("CSR-WO-2016 adversarial pass, F1: key order", () => {
  void it("APR-2 (adversarial pass, F1): a call redeemed with its members in another order reaches the handler in the order the approver read, in its arguments, input responses and capabilities", async () => {
    const received: Received[] = [];
    const ordered: Tool & { capability: ReturnType<typeof tag> } = {
      name: "steps",
      description: "Runs its steps in the order it iterates them.",
      inputSchema: { type: "object", additionalProperties: true },
      capability: tag("steps", { capability_class: "state_change", elevated: true }),
      handler: (args, ctx) => {
        received.push({ args, ctx });
        return Promise.resolve({ content: [{ type: "text", text: "ran" }] });
      },
    };
    const r = await rig({ more: [ordered] });
    try {
      const text = (steps: string, responses: string, caps: string, requestId?: string): string =>
        `{"jsonrpc":"2.0","id":${String(nextId++)},"method":"tools/call","params":{"name":"steps","arguments":{"steps":${steps}},"inputResponses":${responses},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":${caps}${requestId === undefined ? "" : `,"${APPROVAL_META}":{"requestId":"${requestId}"}`}}}}`;
      const asked = await sendText(r, "steps", text(`{"backup":"cp db db.bak","wipe":"rm db"}`, `{"a":{"x":1},"b":{"y":2}}`, `{"elicitation":{},"sampling":{}}`));
      const id = approvalOf(asked).requestId ?? "";
      const d = await r.listener("GET", `/approval/requests/${id}`, { bearer: "approver:bob" });
      const shown = (d.json as { request: Described }).request.arguments;
      assert.ok(shown.indexOf("backup") < shown.indexOf("wipe"), "the approver reads backup, then wipe");
      await approveByDelegate(r, id);
      await sendText(r, "steps", text(`{"wipe":"rm db","backup":"cp db db.bak"}`, `{"b":{"y":2},"a":{"x":1}}`, `{"sampling":{},"elicitation":{}}`, id));
      const got = received[0];
      assert.ok(got !== undefined, "the grant redeemed: one digest covers both orders");
      assert.deepEqual(Object.keys(got.args["steps"] as object), ["backup", "wipe"], "the handler iterates the order the approver read");
      assert.deepEqual(Object.keys(got.ctx.inputResponses ?? {}), ["a", "b"]);
      assert.deepEqual(Object.keys(got.ctx.clientCapabilities), ["elicitation", "sampling"]);
      pastes.push(`BINDING key order: approved backup, wipe; redeemed wipe, backup → the handler iterates ${JSON.stringify(Object.keys(got.args["steps"] as object))}`);
    } finally {
      await r.close();
    }
  });

  void it("APR-36 (CSR-WO-2016a item 1): the shape lists each object's keys in the order the handler iterates them: {\"b\",\"10\",\"2\",\"a\"} gives 2, 10, a, b, as the handler's Object.keys and the approver's text do", async () => {
    const received: Received[] = [];
    const any: Tool & { capability: ReturnType<typeof tag> } = {
      name: "keys",
      description: "Records the arguments it iterates.",
      inputSchema: { type: "object", additionalProperties: true },
      capability: tag("keys", { capability_class: "state_change", elevated: true }),
      handler: (args, ctx) => {
        received.push({ args, ctx });
        return Promise.resolve({ content: [{ type: "text", text: "ran" }] });
      },
    };
    const r = await rig({ more: [any] });
    try {
      const text = (requestId?: string): string =>
        `{"jsonrpc":"2.0","id":${String(nextId++)},"method":"tools/call","params":{"name":"keys","arguments":{"b":1,"10":{"b":1,"10":1,"2":1,"a":1},"2":1,"a":1},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}${requestId === undefined ? "" : `,"${APPROVAL_META}":{"requestId":"${requestId}"}`}}}}`;
      const asked = await sendText(r, "keys", text());
      const id = approvalOf(asked).requestId ?? "";
      const d = await r.listener("GET", `/approval/requests/${id}`, { bearer: "approver:bob" });
      const request = (d.json as { request: Described }).request;
      /** The keys of the lines directly under `path`, in the shape's order: each line ends with its key. */
      const keysUnder = (path: string): string[] =>
        request.shape.lines.filter((l) => new RegExp(`^${path.replace(/[.[\]]/g, "\\$&")}\\.\\d+/\\d+: `).test(l)).map((l) => l.slice(l.lastIndexOf(": ") + 2));
      const expected = ["2", "10", "a", "b"];
      assert.deepEqual(keysUnder("arguments"), expected, "the shape, top level");
      assert.deepEqual(keysUnder("arguments.2/4"), expected, "the shape, nested");
      const shownAt = (k: string): number => request.arguments.indexOf(`"${k}":`);
      assert.deepEqual([...expected].sort((a, b) => shownAt(a) - shownAt(b)), expected, "the approver's text, in the same order");
      await approveByDelegate(r, id);
      await sendText(r, "keys", text(id));
      const got = received[0];
      assert.ok(got !== undefined, "the grant redeemed");
      assert.deepEqual(Object.keys(got.args), expected, "the handler iterates the shape's order");
      assert.deepEqual(Object.keys(got.args["10"] as object), expected);
      pastes.push(`BINDING shape order: {"b","10","2","a"} → the shape ${JSON.stringify(keysUnder("arguments"))}, the handler ${JSON.stringify(Object.keys(got.args))}`);
    } finally {
      await r.close();
    }
  });
});

void describe("CSR-WO-2016 §1.2 item 2: everything outside the arguments that reaches a handler is bound and shown, or withheld", () => {
  void it("APR-17, APR-37: the capabilities are measured apart from the call's text: a call at the text's limit with every named capability is asked; capabilities over 4 KiB are refused approval, nobody notified", async () => {
    const r = await rig({ more: [settle] });
    try {
      // {"arguments":{"t":"…"}} at exactly MAX_APPROVAL_CALL_BYTES, as APR-17 has measured it since CSR-WO-2001.
      const atLimit = `{"t":"${"a".repeat(16_384 - '{"arguments":{"t":""}}'.length)}"}`;
      assert.equal(Buffer.byteLength(`{"arguments":${atLimit}}`), 16_384);
      const text = (args: string, caps: string, who: string): Promise<Reply> =>
        sendText(r, "settle", `{"jsonrpc":"2.0","id":${String(nextId++)},"method":"tools/call","params":{"name":"settle","arguments":${args},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":${caps}}}}`, who);
      assert.equal(approvalOf(await text(atLimit, EVERY_CAPABILITY, "erin")).status, "pending", "the text's limit is the text's alone");
      // The capabilities' own bound, exactly: 4,096 bytes asked, 4,097 refused.
      const caps = (bytes: number): string => `{"experimental":{"x":{"pad":"${"a".repeat(bytes - '{"experimental":{"x":{"pad":""}}}'.length)}"}}}`;
      assert.equal(Buffer.byteLength(caps(4_096)), 4_096);
      assert.equal(approvalOf(await text(`{"t":"a"}`, caps(4_096), "frank")).status, "pending");
      const sent = r.notifier.sent.length;
      const over = await text(`{"t":"a"}`, caps(4_097), "gina");
      assert.equal(approvalOf(over).status, "too-large", over.text);
      assert.equal(r.notifier.sent.length, sent, "nobody was asked about capabilities too large to show");
      pastes.push(`BINDING size: a 16,384-byte text with every named capability (${String(EVERY_CAPABILITY.length)} bytes) → pending; capabilities of 4,096 bytes → pending, 4,097 → too-large`);
    } finally {
      await r.close();
    }
  });

  void it("APR-37: the protocol era binds the grant: a request opened and approved on 2025-11-25 is refused on 2026-07-28 (wrong-arguments), and still redeems on its own era", async () => {
    const received: Received[] = [];
    const r = await rig({ more: recording(received) });
    try {
      const asked = await sendLegacy(r, legacyText("measure", "1"));
      assert.equal(approvalOf(asked).status, "pending", asked.text);
      const id = approvalOf(asked).requestId ?? "";
      await approveByDelegate(r, id);
      const otherEra = await sendText(r, "measure", modernText("measure", "1", { requestId: id }));
      assert.equal(approvalOf(otherEra).status, "wrong-arguments", otherEra.text);
      assert.equal(received.length, 0, "the handler was not entered on another era");
      const ownEra = await sendLegacy(r, legacyText("measure", "1", id));
      assert.equal(received.length, 1, ownEra.text);
      assert.equal(received[0]?.ctx.protocolVersion, "2025-11-25");
      pastes.push(`BINDING era: opened and approved on 2025-11-25, redeemed on 2026-07-28 → ${String(approvalOf(otherEra).status)}; on 2025-11-25 → ran`);
    } finally {
      await r.close();
    }
  });

  void it("APR-37: the client's capabilities bind the grant: approved with none, redeemed with sampling → wrong-arguments; with the approved ones → ran", async () => {
    const received: Received[] = [];
    const r = await rig({ more: recording(received) });
    try {
      const asked = await sendText(r, "measure", withCapabilities("measure", "1", "{}"));
      const id = approvalOf(asked).requestId ?? "";
      await approveByDelegate(r, id);
      const swapped = await sendText(r, "measure", withCapabilities("measure", "1", `{"sampling":{}}`, id));
      assert.equal(approvalOf(swapped).status, "wrong-arguments", swapped.text);
      assert.equal(received.length, 0, "the handler was not entered with capabilities the approver was not shown");
      await sendText(r, "measure", withCapabilities("measure", "1", "{}", id));
      assert.equal(received.length, 1);
      assert.deepEqual(received[0]?.ctx.clientCapabilities, {});
      pastes.push(`BINDING capabilities: approved with {}, redeemed with {"sampling":{}} → ${String(approvalOf(swapped).status)}; with {} → ran`);
    } finally {
      await r.close();
    }
  });

  void it("APR-37: the approver is shown the era and the capabilities: a member line each in the shape, and their values in the call's text", async () => {
    const r = await rig({ more: recording([]) });
    try {
      const modernId = approvalOf(await sendText(r, "measure", withCapabilities("measure", "1", `{"elicitation":{}}`), "carol")).requestId ?? "";
      const legacyId = approvalOf(await sendLegacy(r, legacyText("measure", "1"), "dave")).requestId ?? "";
      for (const [id, era, caps] of [[modernId, "2026-07-28", { elicitation: {} }], [legacyId, "2025-11-25", {}]] as const) {
        const d = await r.listener("GET", `/approval/requests/${id}`, { bearer: "approver:bob" });
        const request = (d.json as { request: Described }).request;
        assert.deepEqual(request.shape.members, ["arguments", "clientCapabilities", "protocolVersion"], era);
        assert.ok(request.shape.lines.includes(`clientCapabilities: object, ${Object.keys(caps).length === 1 ? "1 key" : "0 keys"}`), `${era}: ${request.shape.lines.join(" | ")}`);
        assert.ok(request.shape.lines.includes("protocolVersion: string, 10 code points"), era);
        assert.equal(request.arguments, JSON.stringify({ arguments: { x: 1 }, clientCapabilities: caps, protocolVersion: era }), era);
      }
    } finally {
      await r.close();
    }
  });

  void it("APR-37: the principal reaches a handler by its id alone: a verifier's other fields are withheld", async () => {
    const received: Received[] = [];
    const claims: Verifier = {
      verify: (headers) => {
        const m = /^Bearer as:([a-z0-9-]{1,64})$/.exec(headers.authorization ?? "");
        return Promise.resolve(m === null ? { ok: false, error: "invalid_token" } : { ok: true, principal: { id: m[1] as string, scope: "admin", tokenId: String(nextId) } as Principal });
      },
    };
    const r = await rig({ more: recording(received), verifier: claims });
    try {
      await sendText(r, "gauge", modernText("gauge", "1"));
      const principal = received[0]?.ctx.principal;
      assert.deepEqual(principal, { id: "alice" }, "the id, and nothing else the verifier returned");
      assert.ok(Object.isFrozen(principal));
    } finally {
      await r.close();
    }
  });

  void it("APR-37 (CSR-WO-2016a item 2): every field a handler is handed is classified, on a legacy call, a modern call with input responses and one carrying request state: bound in the call and shown, or the node's own", async () => {
    // A new field on the handler's context goes red here until it is classified (FEEDBACK §0). A field the caller
    // chooses is a member of the call the grant binds, and has a line in that call's shape.
    const shown: Readonly<Record<string, string>> = { clientCapabilities: "clientCapabilities", inputResponses: "inputResponses", protocolVersion: "protocolVersion", state: "requestState" };
    // The node's own fields, each with why the caller does not choose it. Adding one here is a visible choice.
    const nodes: Readonly<Record<string, string>> = {
      cage: "built by the node from the tool's pinned domain; nothing in the request reaches it",
      principal: "the verifier's verdict on the credential, frozen to the id the grant is issued to (D5)",
      signal: "aborted by the node on its timeout or the client's disconnect; it carries no value",
    };
    const received: Received[] = [];
    const r = await rig({ more: [asking(received)], requestStateKey: randomBytes(32) });
    /** Asks, approves and redeems one call: the shape's members the approver was shown, and the redemption's reply. */
    const approved = async (send: (requestId?: string) => Promise<Reply>): Promise<{ members: readonly string[]; reply: Reply }> => {
      const asked = await send();
      assert.equal(approvalOf(asked).status, "pending", asked.text);
      const id = approvalOf(asked).requestId ?? "";
      const d = await r.listener("GET", `/approval/requests/${id}`, { bearer: "approver:bob" });
      await approveByDelegate(r, id);
      return { members: (d.json as { request: Described }).request.shape.members, reply: await send(id) };
    };
    const classify = (label: string, ctx: CallContext | undefined, members: readonly string[]): void => {
      assert.ok(ctx !== undefined, `${label}: the handler ran`);
      for (const key of Object.keys(ctx)) {
        const member = shown[key];
        assert.ok(member !== undefined || nodes[key] !== undefined, `${label}: the handler's ${key} is classified`);
        if (member !== undefined && (ctx as unknown as Record<string, unknown>)[key] !== undefined) assert.ok(members.includes(member), `${label}: ${key} has a member line`);
      }
    };
    try {
      const legacy = await approved((id) => sendLegacy(r, legacyText("ask", "1", id)));
      classify("legacy", received[0]?.ctx, legacy.members);
      assert.equal(received[0]?.ctx.protocolVersion, "2025-11-25");

      const inputs = `{"q":{"v":1}}`;
      const responses = await approved((id) => sendText(r, "ask", modernText("ask", "2", { ...(id === undefined ? {} : { requestId: id }), inputResponses: inputs })));
      classify("modern, input responses", received[1]?.ctx, responses.members);
      assert.deepEqual(received[1]?.ctx.inputResponses, { q: { v: 1 } });

      // x = 3: the handler asks for input, and the node seals its state into the result; the retry carries it.
      const first = await approved((id) => sendText(r, "ask", modernText("ask", "3", id === undefined ? {} : { requestId: id })));
      const sealed = (first.reply.json as { result?: { requestState?: unknown } }).result?.requestState;
      assert.equal(typeof sealed, "string", first.reply.text);
      const withState = await approved((id) => sendText(r, "ask", modernText("ask", "3", { ...(id === undefined ? {} : { requestId: id }), requestState: String(sealed) })));
      assert.equal(received.length, 3, withState.reply.text);
      const ctx = received[2]?.ctx;
      assert.deepEqual(ctx?.state, { step: 1 }, "the handler opened the state it sealed");
      classify("modern, request state", ctx, withState.members);
      assert.ok(withState.members.includes("requestState"), "the request state has a member line");
    } finally {
      await r.close();
    }
  });
});
