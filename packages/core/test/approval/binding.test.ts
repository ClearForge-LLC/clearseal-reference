// CSR-WO-2016 §1.2 (approval/RULES.md APR-2, APR-37): the approved call is the executed call. Each case sends
// the request's text itself, so what the client wrote is what the node parses: `-0` survives `JSON.stringify`
// as `0`, so no helper that serialises a value could send it.

import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { APPROVAL_META } from "../../src/transport/dispatch.ts";
import type { CallContext, Tool } from "../../src/transport/registry.ts";
import { tag } from "../fixtures/tools.ts";
import { modernHeaders, raw, type Reply } from "../transport/helpers.ts";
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

/** A modern tools/call whose body is `text`, as written. */
function sendText(r: Awaited<ReturnType<typeof rig>>, tool: string, text: string, principal = "alice"): Promise<Reply> {
  return raw(r.t, { headers: { ...modernHeaders("tools/call", tool), authorization: `Bearer as:${principal}` }, body: text });
}

let nextId = 1;
/** A modern tools/call's text, with `x` spelled `x` as given, and optional input responses and approval request id. */
function modernText(tool: string, x: string, opts: { requestId?: string; inputResponses?: string } = {}): string {
  const meta = `"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}${opts.requestId === undefined ? "" : `,"${APPROVAL_META}":{"requestId":"${opts.requestId}"}`}`;
  return `{"jsonrpc":"2.0","id":${String(nextId++)},"method":"tools/call","params":{"name":"${tool}","arguments":{"x":${x}}${opts.inputResponses === undefined ? "" : `,"inputResponses":${opts.inputResponses}`},"_meta":{${meta}}}}`;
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
