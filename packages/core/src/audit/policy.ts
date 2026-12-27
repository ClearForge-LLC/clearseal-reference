// The event table (audit/RULES.md AU-4, AU-6, AU-7). Every row the store writes is shaped here: the
// principal is attached by the event's kind, and each field is written bare only if the table lists
// it and its value is of the listed kind. A listed field of the wrong kind becomes a keyed digest
// under its own name; fields the table does not list (and every field of an unknown event) become one
// keyed digest named `unlisted`, since a field's name could carry a value too. Nothing is dropped and
// nothing unlisted is bare.

import { DIGEST_FORM, type Digester } from "./digest.ts";

type Kind = "code" | "errname" | "int" | "tool" | "tools" | "method" | "hex64" | "config" | "argdigest" | "digest" | "principal" | "varname" | "peer" | "tally";
type PrincipalRule = "node" | "caller" | "caller-or-unauthenticated" | "unauthenticated";

interface EventRule {
  readonly principal: PrincipalRule;
  readonly fields: Readonly<Record<string, Kind>>;
}

const TOOL_FIELDS = { tool: "tool" } as const;

/** What every window row carries (ceiling/RULES.md WIN-6, WIN-20; CSR-WO-2017 §1.1): the window, its tools, the
 *  purpose's keyed digest under the store's digest key (never its text, never a bare hash: CSR-WO-2018 §1.3) and the
 *  policy's SHA-256. */
const WINDOW_FIELDS = { window: "code", tools: "tools", purpose: "argdigest", policy: "hex64" } as const;

/** What names the subject of a resource read, a template read or a prompt get (CSR-WO-2009 §1.11): the
 *  method, and the pinned identity. A resource's URI is the operator's, pinned; a template read's concrete
 *  URI is a caller value, so it arrives only as a keyed digest. */
const PRIMITIVE_FIELDS = { method: "method", resource: "config", template: "tool", prompt: "tool", uri: "argdigest" } as const;

/** The table in RULES.md, as data. */
export const EVENTS: Readonly<Record<string, EventRule>> = Object.freeze({
  "manifest-loaded": { principal: "node", fields: { path: "config", sha256: "hex64" } },
  "audit-unanchored": { principal: "node", fields: { mode: "code" } },
  "manifest-refused": { principal: "node", fields: { path: "config", sha256: "hex64", reason: "errname" } },
  // CSR-WO-2019 part B (release/RULES.md RI-21, RI-26, RI-27): the release check at start, and the re-check.
  "release-verified": { principal: "node", fields: { digest: "hex64", commit: "code", kid: "code", keyValidTo: "config" } },
  "development-mode": { principal: "node", fields: { tree: "code", start: "code" } },
  "release-refused": { principal: "node", fields: { reason: "code" } },
  "release-key-expiring": { principal: "node", fields: { kid: "code", keyValidTo: "config", days: "int" } },
  "release-drift": { principal: "node", fields: { digest: "hex64" } },
  "pin-refused": { principal: "node", fields: { tool: "tool", kind: "code", entry: "config", reason: "code", rule: "code" } },
  "pin-non-strict": { principal: "node", fields: { admitted: "int", refused: "int" } },
  "auth-audience-differs": { principal: "node", fields: { audience: "config", resource: "config" } },
  "verifier-timeout": { principal: "unauthenticated", fields: { limitMs: "int" } },
  "verifier-contract": { principal: "unauthenticated", fields: { reason: "code" } },
  "auth-unavailable": { principal: "unauthenticated", fields: { reason: "code", retryAfterS: "int" } },
  "auth-refused": { principal: "unauthenticated", fields: { reason: "code" } },
  "http-refused": { principal: "caller-or-unauthenticated", fields: { status: "int", reason: "code" } },
  "rpc-refused": { principal: "caller", fields: { code: "int", method: "method" } },
  "transport-error": { principal: "caller-or-unauthenticated", fields: { reason: "errname" } },
  "result-over-cap": { principal: "caller", fields: { method: "method", limit: "int" } },
  "validation-timeout": { principal: "caller", fields: { tool: "tool", template: "tool", limitMs: "int" } },
  "validation-worker-not-ready": { principal: "node", fields: { limitMs: "int" } },
  "validation-error": { principal: "caller", fields: TOOL_FIELDS },
  // A4 (2026-12-04): on a template read or a prompt get the sink arrives as sinkDigest, sinkLength and
  // variables (names). variables is written as a keyed digest until a list-of-names kind is ruled on.
  "containment-refused": { principal: "caller", fields: { tool: "tool", ...PRIMITIVE_FIELDS, kind: "code", sink: "digest", sinkDigest: "argdigest", sinkLength: "int", variables: "digest", fileType: "code" } },
  "handler-timeout": { principal: "caller", fields: { tool: "tool", ...PRIMITIVE_FIELDS, limitMs: "int" } },
  "client-disconnect": { principal: "caller", fields: { tool: "tool", ...PRIMITIVE_FIELDS, limitMs: "int" } },
  "handler-error": { principal: "caller", fields: { ...TOOL_FIELDS, ...PRIMITIVE_FIELDS } },
  // SYS-17 (CSR-WO-3004 R1-3): a result the core could not read once: it carries a `then`, or it does not serialize.
  "handler-result": { principal: "caller", fields: { ...TOOL_FIELDS, ...PRIMITIVE_FIELDS, reason: "code" } },
  // SYS-19 (CSR-WO-3004 R2-5): a call the node's last resort stopped while its handler ran; and the node's own row, the
  // class of failure that reached the process and how many requests were in flight.
  "handler-crashed": { principal: "caller", fields: { ...TOOL_FIELDS, ...PRIMITIVE_FIELDS } },
  "node-last-resort": { principal: "node", fields: { class: "code", inFlight: "int" } },
  "legacy-input-required": { principal: "caller", fields: { ...TOOL_FIELDS, ...PRIMITIVE_FIELDS } },
  "request-state-unsealable": { principal: "caller", fields: { ...TOOL_FIELDS, ...PRIMITIVE_FIELDS } },
  "tool-call": { principal: "caller", fields: { tool: "tool", outcome: "code", args: "argdigest" } },
  "resource-read": { principal: "caller", fields: { ...PRIMITIVE_FIELDS, outcome: "code", args: "argdigest" } },
  "prompt-get": { principal: "caller", fields: { ...PRIMITIVE_FIELDS, outcome: "code", args: "argdigest" } },
  "template-variable-refused": { principal: "caller", fields: { template: "tool", variable: "varname", check: "code" } },
  "template-uri-refused": { principal: "caller", fields: { check: "code" } },
  "template-ambiguous": { principal: "caller", fields: { templates: "int" } },
  "rate-limited": { principal: "caller", fields: { retryAfterS: "int", control: "code" } },
  // CSR-WO-2018 §1.1 (RL-11, RL-12, G4): refusals counted per window, never a row each.
  "unauthenticated-burst": { principal: "unauthenticated", fields: { count: "int", windowS: "int", reasons: "tally" } },
  "rate-limited-burst": { principal: "caller", fields: { count: "int", windowS: "int", reasons: "tally" } },
  "rate-limited-overflow": { principal: "node", fields: { count: "int", windowS: "int", reasons: "tally", cap: "int" } },
  "tripwire-read-burst": { principal: "caller", fields: { count: "int", windowS: "int" } },
  "principal-state-full": { principal: "caller", fields: { control: "code", cap: "int" } },
  "approval-requested": { principal: "caller", fields: { request: "code", tool: "tool", args: "argdigest", human: "code" } },
  "approval-notified": { principal: "caller", fields: { request: "code", tool: "tool" } },
  "approval-notify-failed": { principal: "caller", fields: { request: "code", tool: "tool", reason: "code" } },
  "approval-approved": { principal: "caller", fields: { request: "code", tool: "tool", approver: "principal", via: "code", shown: "int" } },
  "approval-declined": { principal: "caller", fields: { request: "code", tool: "tool", approver: "principal", via: "code", shown: "int" } },
  "approval-redeemed": { principal: "caller", fields: { request: "code", tool: "tool", approver: "principal", args: "argdigest" } },
  "approval-expired": { principal: "caller", fields: { request: "code", tool: "tool", phase: "code" } },
  "approval-refused": { principal: "caller", fields: { request: "code", tool: "tool", kind: "code" } },
  "approval-decision-refused": { principal: "caller-or-unauthenticated", fields: { request: "code", tool: "tool", kind: "code", approver: "principal", via: "code" } },
  "approval-unauthenticated-burst": { principal: "unauthenticated", fields: { count: "int", windowS: "int", reasons: "tally" } },
  // CSR-WO-3003 §1 (containment/RULES.md SYS-9): one row per operation a service handle runs, by the caller. The
  // unit is the operator's pinned svc: entry (A14 admits `\`, `@` and `:`, so it is written as config).
  // SYS-14 (R1): a cage, or a handle it gave, used after its call settled. The node's row: the late user is no caller.
  "cage-revoked": { principal: "node", fields: { kind: "code", op: "code", unit: "config" } },
  // SYS-15 (R2): a cage, or a handle it gave, used from another call while its own ran. The node's row, as above.
  "cage-foreign": { principal: "node", fields: { kind: "code", op: "code", unit: "config" } },
  // SYS-22 (CSR-WO-3004a round 2): what an operation answered was not a value the core built, and the gate withheld it
  // from the handler. The node's row: the value is the core's or Node's, whichever call met it.
  "cage-withheld": { principal: "node", fields: { kind: "code", op: "code", unit: "config" } },
  "cage-short-write": { principal: "caller", fields: { tool: "tool", ...PRIMITIVE_FIELDS, kind: "code", op: "code", wrote: "int", asked: "int" } },
  "cage-retried": { principal: "caller", fields: { tool: "tool", ...PRIMITIVE_FIELDS, kind: "code", count: "int" } },
  "service-call": { principal: "caller", fields: { tool: "tool", ...PRIMITIVE_FIELDS, op: "code", unit: "config", phase: "code", outcome: "code", reason: "code", exit: "int" } },
  // CSR-WO-3003 §2 (audit/RULES.md AU-29): the rows whose journal mirror failed since the last checkpoint.
  "audit-mirror-failed": { principal: "node", fields: { count: "int" } },
  "audit-resumed": { principal: "node", fields: { fromSeq: "int", unanchored: "int" } },
  // AU-9 (R7): `audit recover` cut the log to its last signed count after a failed fsync, and says what it cut.
  "audit-recovered": { principal: "node", fields: { count: "int", written: "int", found: "int", error: "code" } },
  // CSR-WO-2017 §1.1: every event the core emits is here (AU-26).
  "approval-approver-default": { principal: "node", fields: { approver: "principal" } },
  "approval-capacity-burst": { principal: "node", fields: { refused: "int" } },
  "approval-delegation-contained": { principal: "node", fields: { tool: "tool", hash: "hex64", domain: "config" } },
  "approval-window-ran": { principal: "caller", fields: { tool: "tool", args: "argdigest", window: "code", opener: "principal", purpose: "argdigest", policy: "hex64" } },
  "window-requested": { principal: "unauthenticated", fields: { ...WINDOW_FIELDS, for: "principal", seconds: "int", proposer: "peer" } },
  "window-opened": { principal: "caller", fields: { ...WINDOW_FIELDS, opener: "principal", proposer: "peer", seconds: "int", idleSeconds: "int" } },
  "window-closed": { principal: "caller", fields: { ...WINDOW_FIELDS, reason: "code", opener: "principal" } },
  "window-declined": { principal: "caller", fields: { ...WINDOW_FIELDS, approver: "principal" } },
  "window-expired": { principal: "unauthenticated", fields: { ...WINDOW_FIELDS, for: "principal", phase: "code" } },
  "window-decision-refused": { principal: "unauthenticated", fields: { ...WINDOW_FIELDS, for: "principal", kind: "code", approver: "principal" } },
  // WIN-20 (CSR-WO-2017a): rows nobody authenticated caused are by unauthenticated, for the window's principal.
  "window-notified": { principal: "unauthenticated", fields: { for: "principal", window: "code", policy: "hex64" } },
  "window-notify-failed": { principal: "unauthenticated", fields: { for: "principal", window: "code", policy: "hex64", reason: "code" } },
  // WIN-20 (CSR-WO-2018 §1.2): by the verified approver who tried, for the window's principal.
  "window-refused": { principal: "caller", fields: { kind: "code", window: "code", policy: "hex64", for: "principal" } },
  "window-policy-loaded": { principal: "node", fields: { path: "config", sha256: "hex64" } },
  "window-policy-refused": { principal: "node", fields: { path: "config", sha256: "hex64", expected: "hex64", reason: "code" } },
  // The verdict is the node's own: a refused message's sender is unverified, so it is a field, never the principal.
  "provenance-accepted": { principal: "node", fields: { sender: "code", kid: "code", effect: "code" } },
  "provenance-refused": { principal: "node", fields: { gate: "code", check: "code", sender: "code", kid: "code" } },
});

/** transport-error's reason is an error's name, and a tool's code can name an error after its
 *  arguments: only the platform's own error names, and the transport's own word, are written bare. */
const ERROR_NAMES: ReadonlySet<string> = new Set(["unhandled", "unknown", "Error", "TypeError", "RangeError", "SyntaxError", "ReferenceError", "EvalError", "URIError", "AggregateError", "AbortError", "TimeoutError", "Refusal"]);

/** The MCP methods the transport knows: a method name written bare is one of these. */
const METHODS: ReadonlySet<string> = new Set(["initialize", "notifications/initialized", "ping", "tools/list", "tools/call", "server/discover", "resources/list", "resources/templates/list", "resources/read", "prompts/list", "prompts/get", "completion/complete", "logging/setLevel"]);

const CODE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const TOOL = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** A list of tool names, comma-joined: a window's tools, at most the policy's list cap (MAX_ENTRIES, WIN-7). */
const TOOLS = /^[a-z0-9][a-z0-9._-]{0,63}(?:,[a-z0-9][a-z0-9._-]{0,63}){0,999}$/;
/** A socket's peer as the approval listener saw it (WIN-17): IPv4 or a bracketed IPv6, and a port. */
const PEER = /^(?:[0-9]{1,3}(?:\.[0-9]{1,3}){3}|\[[0-9a-f:.]{2,45}(?:%[A-Za-z0-9_.-]{1,32})?\]):[0-9]{1,5}$/i;
/** Counted names: `name:count`, comma-joined (the burst rows, APR-22 and RL-11: the refusals' own names). */
const TALLY = /^[a-z0-9-]{1,64}:[0-9]{1,15}(?:,[a-z0-9-]{1,64}:[0-9]{1,15}){0,63}$/;
const HEX64 = /^[0-9a-f]{64}$/;
/** A template variable's name, by A12's grammar (R8). */
const VARNAME = /^[A-Za-z0-9_]{1,64}$/;
// No control character, and nothing a canonical string refuses (a lone surrogate).
const CONFIG = /^[^\p{Cc}\p{Cs}]{1,2048}$/u;
const PRINCIPAL = /^[^\p{Cc}\p{Cs}]{1,512}$/u;

function ofKind(kind: Kind, v: unknown): boolean {
  switch (kind) {
    case "code":
      return typeof v === "string" && CODE.test(v);
    case "errname":
      return typeof v === "string" && ERROR_NAMES.has(v);
    case "int":
      return typeof v === "number" && Number.isSafeInteger(v);
    case "tool":
      return typeof v === "string" && TOOL.test(v);
    case "tools":
      return typeof v === "string" && TOOLS.test(v);
    case "peer":
      return typeof v === "string" && PEER.test(v);
    case "tally":
      return typeof v === "string" && TALLY.test(v);
    case "method":
      return typeof v === "string" && METHODS.has(v);
    case "hex64":
      return typeof v === "string" && HEX64.test(v);
    case "varname":
      return typeof v === "string" && VARNAME.test(v);
    case "config":
      return typeof v === "string" && CONFIG.test(v);
    case "argdigest":
      return typeof v === "string" && DIGEST_FORM.test(v);
    case "digest":
      return false;
    case "principal":
      return typeof v === "string" && PRINCIPAL.test(v);
  }
}

export interface Shaped {
  /** The event as written: its own name if the table lists it, else "unlisted" (the name goes into
   *  the unlisted digest, since an event name could carry a value too). */
  event: string;
  principal: string;
  fields: Record<string, string | number>;
}

/** Shapes one event's fields into a row's principal and fields. */
export function shapeRow(event: string, input: Readonly<Record<string, unknown>>, digester: Digester): Shaped {
  const rule: EventRule | undefined = Object.hasOwn(EVENTS, event) ? EVENTS[event] : undefined;
  const fields: Record<string, string | number> = {};
  // No prototype, so a member named __proto__ is kept as data, never dropped.
  const unlisted: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  if (rule === undefined) unlisted["event"] = event;
  let caller: string | undefined;
  for (const [name, value] of Object.entries(input)) {
    if (name === "principal" && rule !== undefined && rule.principal !== "node") {
      caller = typeof value === "string" && PRINCIPAL.test(value) ? value : digester.value("principal", value);
      continue;
    }
    const kind = rule !== undefined && Object.hasOwn(rule.fields, name) ? rule.fields[name] : undefined;
    if (kind === undefined) {
      unlisted[name] = value;
      continue;
    }
    fields[name] = ofKind(kind, value) ? (value as string | number) : digester.value(`${event}.${name}`, value);
  }
  if (Object.keys(unlisted).length > 0) fields["unlisted"] = digester.value(`${event}.unlisted`, unlisted);
  let principal: string;
  if (rule === undefined) principal = "unattributed";
  else if (rule.principal === "node") principal = "node";
  else if (rule.principal === "unauthenticated") principal = caller ?? "unauthenticated";
  else principal = caller ?? (rule.principal === "caller" ? "unattributed" : "unauthenticated");
  return { event: rule === undefined ? "unlisted" : event, principal, fields };
}
