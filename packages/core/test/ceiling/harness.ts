// A transport with approval and windows (CSR-WO-2003): five tools whose handlers record every entry, any
// principal by bearer, an approval service with a window book over a policy, on a fake monotonic clock
// with a memory notifier, and every audit row, caller response and approval-listener response kept, for
// the canary (WIN-18).

import type { IncomingHttpHeaders } from "node:http";

import { ApprovalService } from "../../src/approval/service.ts";
import { MemoryNotifier, type Notification } from "../../src/approval/notifier.ts";
import { type ApprovalSettings, DEFAULT_APPROVAL } from "../../src/approval/settings.ts";
import { type WindowPolicy, windowableTools } from "../../src/ceiling/policy.ts";
import { WindowBook } from "../../src/ceiling/windows.ts";
import { DEFAULT_WINDOW_PROPOSAL_TTL_SECONDS } from "../../src/node/settings.ts";
import { buildManifest, type PinnableTool, serializeManifest } from "../../src/pinning/manifest.ts";
import { PinGate } from "../../src/pinning/gate.ts";
import { PinnedRegistry } from "../../src/pinning/registry.ts";
import { DEFAULT_LIMITS } from "../../src/transport/config.ts";
import { APPROVAL_META } from "../../src/transport/dispatch.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { type RunningTransport, startTransport } from "../../src/transport/server.ts";
import type { Verdict, Verifier } from "../../src/transport/verifier.ts";
import { tag } from "../fixtures/tools.ts";
import { modernBody, modernHeaders, raw, type Reply } from "../transport/helpers.ts";
import { ApproverVerifier } from "../approval/harness.ts";

/** The global fetch as it was when this module loaded: a process that locks itself down loses it (node/RULES.md NODE-11). */
const fetch = globalThis.fetch;

/** Everything any rig saw, for the canary over the whole window suite (WIN-18). */
export const seen = { secrets: [] as string[], texts: [] as string[] };

/** The policy every rig loads unless a test names another. */
export const POLICY: Readonly<WindowPolicy> = Object.freeze({ v: 1, maxSeconds: 3600, idleSeconds: 900, principals: Object.freeze(["agent-a", "agent-b"]), tools: Object.freeze(["deploy"]) });

export const POLICY_SHA = "0".repeat(63) + "1";

/** The rig's tools, by what the ceiling makes of them. */
export function windowTools(entered: string[]): PinnableTool[] {
  const make = (name: string, capability: ReturnType<typeof tag>): PinnableTool => ({
    name,
    description: `The ${name} fixture.`,
    inputSchema: { type: "object", properties: { target: { type: "string" } }, additionalProperties: false },
    capability,
    handler: (args) => {
      entered.push(`${name} ${String(args["target"])}`);
      return Promise.resolve({ content: [{ type: "text", text: `${name} ran on ${String(args["target"])}` }] });
    },
  });
  return [
    // Below the ceiling: elevated, trusted-facing state_change. The policy lists it.
    make("deploy", tag("deploy", { capability_class: "state_change", elevated: true })),
    // Below the ceiling too, but the policy does not list it (WIN-10).
    make("restart", tag("restart", { capability_class: "state_change", elevated: true })),
    // Above the ceiling: Rule-of-Two discharged by approval, so a human only (WIN-1).
    make("publish", tag("publish", { capability_class: "state_change", untrusted_input_facing: true, elevated: true })),
    // Above the ceiling though containment discharges its Rule-of-Two: CAP-2 is in its obligation (WIN-1).
    make("contained", tag("contained", { capability_class: "state_change", untrusted_input_facing: true, elevated: true, containment_domain: ["fs:/srv/clearseal/test"] })),
    make("read", tag("read")),
  ];
}

/** `Bearer raw:<base64url>` authenticates as exactly the decoded string: any principal, aliases included. */
export class RawPrincipalVerifier implements Verifier {
  verify(headers: IncomingHttpHeaders): Promise<Verdict> {
    const m = /^Bearer raw:([A-Za-z0-9_-]{1,400})$/.exec(headers.authorization ?? "");
    return Promise.resolve(m === null ? { ok: false, error: "invalid_token" } : { ok: true, principal: { id: Buffer.from(m[1] as string, "base64url").toString("utf8") } });
  }
}

export interface WindowRig {
  t: RunningTransport;
  service: ApprovalService;
  windows: WindowBook;
  notifier: MemoryNotifier;
  entered: string[];
  rows: { event: string; fields: Record<string, string | number | readonly string[]> }[];
  of: (event: string) => Record<string, string | number | readonly string[]>[];
  clock: { now: () => number; advance: (ms: number) => void };
  call: (principal: string, tool: string, target: string, requestId?: string, extra?: Record<string, unknown>) => Promise<Reply>;
  listener: (method: string, path: string, opts?: { body?: unknown; bearer?: string; rawBody?: string }) => Promise<{ status: number; json: unknown; text: string }>;
  /** Proposes a window on the approval listener. */
  propose: (body: Record<string, unknown>) => Promise<{ status: number; json: unknown; text: string }>;
  /** The link token and code of the notification at `index`. */
  secretOf: (index: number) => { token: string; code: string; n: Notification };
  /** Decides the window notified at `index` through its link and code. */
  decide: (index: number, decision: "approve" | "decline" | "close", code?: string) => Promise<{ status: number; json: unknown; text: string }>;
  /** Proposes and opens a window, returning its id. */
  openWindow: (principal: string, tools: string[], seconds?: number) => Promise<string>;
  close: () => Promise<void>;
}

export async function windowRig(opts: { settings?: Partial<ApprovalSettings>; policy?: Readonly<WindowPolicy>; proposalTtlSeconds?: number; onRow?: (event: string, fields: Record<string, string | number | readonly string[]>) => void; delegatedVerifier?: Verifier } = {}): Promise<WindowRig> {
  let now = 1_000;
  const clock = { now: () => now, advance: (ms: number) => void (now += ms) };
  const rows: WindowRig["rows"] = [];
  const audit = (event: string, fields: Record<string, string | number | readonly string[]>): void => {
    rows.push({ event, fields });
    seen.texts.push(`${event} ${JSON.stringify(fields)}`);
    opts.onRow?.(event, fields);
  };
  const notifier = new MemoryNotifier();
  const recording = { notify: (n: Notification) => (seen.secrets.push(n.code, n.link.split("/").pop() ?? ""), notifier.notify(n)) };
  const settings: ApprovalSettings = { ...DEFAULT_APPROVAL, backend: "listener", port: 0, ...opts.settings };
  const entered: string[] = [];
  const tools = windowTools(entered);
  const gate = PinGate.load(serializeManifest(buildManifest(tools)));
  const policy = opts.policy ?? POLICY;
  const windows = new WindowBook({ policy, policySha256: POLICY_SHA, windowable: windowableTools(policy, gate.admit(tools).admitted), requestTtlMs: settings.requestTtlSeconds * 1000, proposalTtlMs: (opts.proposalTtlSeconds ?? Math.min(DEFAULT_WINDOW_PROPOSAL_TTL_SECONDS, settings.requestTtlSeconds)) * 1000, humanApprover: settings.humanApprover, clock: clock.now, onEvent: audit });
  const service = new ApprovalService({ settings, notifier: recording, clock: clock.now, audit, listens: true, delegatedVerifier: opts.delegatedVerifier ?? new ApproverVerifier(), windows });
  const t = await startTransport({
    registry: new PinnedRegistry(gate.admit(tools), { compile: compileSchema, limits: DEFAULT_LIMITS, strict: true, approvalBackend: "configured" }),
    serverInfo: { name: "@clearseal/core", version: "0.0.0" },
    verifier: new RawPrincipalVerifier(),
    monotonic: clock.now,
    approval: service,
    audit,
  });
  const call = async (principal: string, tool: string, target: string, requestId?: string, extra: Record<string, unknown> = {}): Promise<Reply> => {
    const meta = requestId === undefined ? {} : { [APPROVAL_META]: { requestId } };
    const r = await raw(t, { headers: { ...modernHeaders("tools/call", tool), authorization: `Bearer raw:${Buffer.from(principal).toString("base64url")}` }, body: JSON.stringify(modernBody("tools/call", { name: tool, arguments: { target }, ...extra }, meta)) });
    seen.texts.push(r.text);
    return r;
  };
  const listener = async (method: string, path: string, o: { body?: unknown; bearer?: string; rawBody?: string } = {}): Promise<{ status: number; json: unknown; text: string }> => {
    if (t.approvalUrl === undefined) throw new Error("this rig has no approval listener");
    const body = o.rawBody ?? (o.body === undefined ? undefined : JSON.stringify(o.body));
    const res = await fetch(`${t.approvalUrl}${path}`, { method, headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(o.bearer === undefined ? {} : { authorization: `Bearer ${o.bearer}` }) }, ...(body === undefined ? {} : { body }) });
    const text = await res.text();
    seen.texts.push(text);
    let json: unknown;
    try {
      json = JSON.parse(text) as unknown;
    } catch {
      json = undefined;
    }
    return { status: res.status, json, text };
  };
  const secretOf = (index: number): { token: string; code: string; n: Notification } => {
    const n = notifier.sent[index];
    if (n === undefined) throw new Error(`notification ${String(index)} was not sent`);
    return { token: n.link.split("/").pop() ?? "", code: n.code, n };
  };
  const decide = (index: number, decision: "approve" | "decline" | "close", code?: string): Promise<{ status: number; json: unknown; text: string }> => {
    const s = secretOf(index);
    return listener("POST", `/approval/link/${s.token}`, { body: { code: code ?? s.code, decision } });
  };
  const propose = (body: Record<string, unknown>): Promise<{ status: number; json: unknown; text: string }> => listener("POST", "/approval/windows", { body });
  const openWindow = async (principal: string, list: string[], seconds = 600): Promise<string> => {
    const before = notifier.sent.length;
    const p = await propose({ principal, tools: list, purpose: "Planned maintenance", seconds });
    if (p.status !== 202) throw new Error(`proposal refused: ${p.text}`);
    // Notification is not awaited by the service; give its promise a turn.
    await new Promise((r) => setImmediate(r));
    const d = await decide(before, "approve");
    if (d.status !== 200) throw new Error(`open refused: ${d.text}`);
    return String((p.json as { proposed: { window: string } }).proposed.window);
  };
  return { t, service, windows, notifier, entered, rows, of: (e) => rows.filter((r) => r.event === e).map((r) => r.fields), clock, call, listener, propose, secretOf, decide, openWindow, close: () => t.close() };
}
