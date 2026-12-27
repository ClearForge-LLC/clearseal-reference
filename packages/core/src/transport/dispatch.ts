// Era selection, mirrored-header validation, and dispatch (SPEC-MAP SH-19…SH-39, VR-*, BI-8…BI-10,
// DS-*, TL-*, MR-*, LG-*). Called only after the transport has a principal (server.ts step 5).

import type { Limits, TransportConfig } from "./config.ts";
import { LEGACY_VERSION, MODERN_VERSION, SUPPORTED_VERSIONS } from "./config.ts";
import { checkParamHeaders, decodeHeaderValue, mismatch, singleHeader } from "./headers.ts";
import { type JsonValue, jsonDepth } from "./json.ts";
import {
  AUDITED_REFUSALS,
  audited,
  type Classified,
  HEADER_MISMATCH,
  INTERNAL_ERROR,
  INVALID_PARAMS,
  isPlainObject,
  type JsonRpcRequest,
  METHOD_NOT_FOUND,
  MISSING_REQUIRED_CLIENT_CAPABILITY,
  Refusal,
  type RequestId,
  UNSUPPORTED_PROTOCOL_VERSION,
} from "./jsonrpc.ts";
import { characters, checkPromptArguments, decodeValue, fixedRefusal, handlerArgs, hasDotSegment, MAX_ESCAPED_CHARS_PER_CODE_POINT, matchShape, responseMatcher } from "./primitives.ts";
import type { CallContext, ContentBlock, PromptResult, RegisteredTemplate, ResourceResult, ToolRegistry, ToolResult, ValidationVerdict } from "./registry.ts";
import { argumentsDigest, openState, sealState, type StateBinding } from "./request-state.ts";
import { ValidationTimeout } from "./schema-pool.ts";
import { type Cage, type CageFactory, type Reach, RecordingCage, type RevokedUse, type ShortWrite } from "../containment/cage.ts";
import { cageFacade, type Facade } from "../containment/facade.ts";
import { applyOwn, clearTimeoutOwn, freezeOwn, frozenCopyOwn, handedSignalOwn, isPromiseOwn, jsonParseOwn, jsonStringifyOwn, methodOf, monotonicNowOwn, nullObject, PromiseOwn, queueMicrotaskOwn, raceOwn, setTimeoutOwn, thenOwn, timerHolds } from "../containment/own.ts";
import type { ServiceCall } from "../containment/systemd.ts";
import type { Principal } from "./verifier.ts";
import type { ApprovalService, GateOutcome } from "../approval/service.ts";
import { MAX_SHAPE_DEPTH } from "../approval/shape.ts";

/** Where a re-invocation carries its approval request id, and where every approval answer says what
 *  happened: `_meta`, never the arguments, whose schema is pinned (CSR-WO-2001 §1.2). */
export const APPROVAL_META = "clearseal/approval";

/** The most an approver is shown of one call's text, serialized (APR-17): the caller's `arguments`, input responses
 *  and request state. A call over it is refused approval. */
export const MAX_APPROVAL_CALL_BYTES = 16_384;

/** The most an approver is shown of the client's capabilities, serialized (APR-37): over it, the call is refused
 *  approval. Apart from the text's bound, so the members APR-37 binds do not take from what a tool's own arguments may
 *  carry: the teaching edition's pinned text limit is measured against MAX_APPROVAL_CALL_BYTES alone. */
export const MAX_APPROVAL_CAPABILITIES_BYTES = 4_096;

const PV = "io.modelcontextprotocol/protocolVersion";
const CAPS = "io.modelcontextprotocol/clientCapabilities";
const SERVER_INFO = "io.modelcontextprotocol/serverInfo";
/** Methods whose name is mirrored into Mcp-Name, and the params field it comes from (SH-24). */
const NAMED: Readonly<Record<string, "name" | "uri">> = { "tools/call": "name", "resources/read": "uri", "prompts/get": "name" };
/** MRTR input request methods and the client capability each needs (MR-2, MR-8). */
const INPUT_CAPABILITY: Readonly<Record<string, string>> = { "elicitation/create": "elicitation", "sampling/createMessage": "sampling", "roots/list": "roots" };

export interface DispatchContext {
  headers: NodeJS.Dict<string[]>;
  principal: Principal;
  registry: ToolRegistry;
  limits: Limits;
  config: TransportConfig;
  serverInfo: { name: string; version: string };
  requestStateKey: Uint8Array | undefined;
  signal: AbortSignal;
  now: () => number;
  audit: (event: string, fields: Record<string, string | number | readonly string[]>) => void;
  /** An event that is the node's, not this caller's (SYS-14's cage-revoked): written without the caller's principal. */
  auditNode: (event: string, fields: Record<string, string | number>) => void;
  /** The keyed digest of a call's arguments, for the tool-call row (CSR-WO-2002 §1.2): arguments
   *  never reach the audit seam, only this digest. */
  digestArgs: (args: unknown) => string;
  /** Keeps the in-flight slot until a started handler settles, even after the response (F3). */
  trackHandler: (running: Promise<unknown>) => void;
  /** SYS-19 (CSR-WO-3004 R2-5): registers how this call's handler stops when the node's last resort runs; returns the
   *  function that takes it off again. */
  onStop: (stop: () => void) => () => void;
  /** SYS-19: true once the node's last resort has run: no handler starts after it. */
  stopping: () => boolean;
  /** Called once when a `tools/call` names an admitted tool, before its headers and arguments are
   *  checked: the tripwire's count (CSR-WO-2007 §1.3, tripwire/RULES.md TW-1). It returns nothing
   *  and never throws, so it cannot refuse, delay or alter the call (TW-6). Called with undefined when
   *  a resources/read or prompts/get names a pinned entry, before its variables or arguments are
   *  checked: every such entry is read_only by construction (CSR-WO-2009 §1.11), so it always counts. */
  toolNamed: (tool: string | undefined) => void;
  /** The approval backend (CSR-WO-2001), when the node has one. A tool that needs approval is never run
   *  without it (approval/RULES.md APR-14). */
  approval?: ApprovalService;
}

export type Outcome =
  | { kind: "accepted" }
  | { kind: "refused"; refusal: Refusal; id?: RequestId }
  | { kind: "result"; body: { jsonrpc: "2.0"; id: RequestId; result: Record<string, unknown> }; json: string };

type Era = typeof MODERN_VERSION | typeof LEGACY_VERSION;

export async function dispatch(classified: Classified, ctx: DispatchContext): Promise<Outcome> {
  const versionHeader = singleHeaderOrRefuse(ctx.headers, "mcp-protocol-version", "MCP-Protocol-Version");
  if (classified.kind === "notification") {
    // SH-10, SH-11, SH-13, LG-5: the only notification accepted is the legacy handshake's, and
    // only when every mirrored value it carries agrees with its body (F8).
    const n = classified.message;
    if (versionHeader.ok && versionHeader.value === LEGACY_VERSION && n.method === "notifications/initialized") {
      try {
        checkLegacyMeta(n.params ?? {}, LEGACY_VERSION);
        checkMirroredHeaders({ jsonrpc: "2.0", id: 0, method: n.method, ...(n.params === undefined ? {} : { params: n.params }) }, ctx.headers, LEGACY_VERSION);
      } catch (err) {
        if (err instanceof Refusal) return { kind: "refused", refusal: err };
        throw err;
      }
      return { kind: "accepted" };
    }
    return { kind: "refused", refusal: new Refusal(400, METHOD_NOT_FOUND, "This notification is not accepted") };
  }
  const request = classified.message;
  let era: Era | undefined;
  try {
    if (!versionHeader.ok) throw versionHeader.refusal;
    era = selectEra(versionHeader.value, request);
    const params = request.params ?? {};
    const clientCapabilities = era === MODERN_VERSION ? checkModernMeta(params, era) : checkLegacyMeta(params, era);
    checkMirroredHeaders(request, ctx.headers, era);
    const result = await route(era, request, params, clientCapabilities, ctx);
    const body = { jsonrpc: "2.0" as const, id: request.id, result };
    // SYS-17 (CSR-WO-3004 R1-4): serialized once; the cap is measured on, and the reply sends, these bytes.
    const json = JSON.stringify(body);
    if (Buffer.byteLength(json) > ctx.limits.maxResultBytes) {
      ctx.audit("result-over-cap", { method: request.method, limit: ctx.limits.maxResultBytes });
      writeHeldRow(ctx, true);
      throw audited(new Refusal(500, INTERNAL_ERROR, `The result exceeds ${String(ctx.limits.maxResultBytes)} bytes and was not sent`));
    }
    return { kind: "result", body, json };
  } catch (err) {
    if (err instanceof Refusal) return { kind: "refused", refusal: statusForEra(era, err), id: request.id };
    throw err;
  } finally {
    // A reply sent, or a request refused after its handler answered (its result's shape, say): the row its handler's
    // outcome gave.
    writeHeldRow(ctx, false);
  }
}

/** Refusals that stay HTTP-level on the legacy era too. An invalid or unsupported
 *  `MCP-Protocol-Version` (`-32022`, LG-4) is refused before the era is known, so it never reaches
 *  this mapping. A header that disagrees with the body (`-32020`) stays a `400` by this server's
 *  rule (CSR-WO-1005b §1.2), not the legacy page's: that page defines no mirrored headers. */
const HTTP_LEVEL_CODES: ReadonlySet<number> = new Set([HEADER_MISMATCH]);

/** The HTTP status of a JSON-RPC error that answers a well-formed request is era-dependent
 *  (architecture §5 *Protocol revision*, SPEC-MAP ST-*, CSR-WO-1005b). The `2026-07-28` page maps
 *  specific refusals to `4xx`, so the modern era keeps each refusal's own status. The `2025-11-25`
 *  page answers a request with one JSON object and prescribes an HTTP error status only for a
 *  rejected notification or response and for the version header, and its client (the official
 *  SDK) drops the error body at any non-`2xx`. So on the legacy era the error goes back at `200`,
 *  with the error object unchanged. Only the status changes: nothing refused becomes accepted. */
function statusForEra(era: Era | undefined, refusal: Refusal): Refusal {
  if (era !== LEGACY_VERSION || HTTP_LEVEL_CODES.has(refusal.code)) return refusal;
  const mapped = new Refusal(200, refusal.code, refusal.message, refusal.data, { ...refusal.headers });
  // The mapping changes the status only: an event already audited stays audited.
  return AUDITED_REFUSALS.has(refusal) ? audited(mapped) : mapped;
}

function singleHeaderOrRefuse(headers: NodeJS.Dict<string[]>, name: string, display: string): { ok: true; value: string | undefined } | { ok: false; refusal: Refusal } {
  try {
    return { ok: true, value: singleHeader(headers, name, display) };
  } catch (err) {
    if (err instanceof Refusal) return { ok: false, refusal: err };
    throw err;
  }
}

/** SH-20…SH-23, VR-6, D-1. */
function selectEra(header: string | undefined, request: JsonRpcRequest): Era {
  if (header === undefined) {
    // D-1: under 2025-11-25 the header follows initialize; initialize itself carries none.
    if (request.method === "initialize") return LEGACY_VERSION;
    throw mismatch("MCP-Protocol-Version", "is missing");
  }
  if (!SUPPORTED_VERSIONS.includes(header)) {
    // `requested` is required by the schema; a value that is not version-shaped is not echoed
    // back, since a header is attacker-chosen text of up to 16 KiB (F13, N6).
    const requested = /^[0-9A-Za-z._-]{1,32}$/.test(header) ? header : "(not a protocol version)";
    throw new Refusal(400, UNSUPPORTED_PROTOCOL_VERSION, "Unsupported protocol version", { supported: [...SUPPORTED_VERSIONS], requested });
  }
  return header as Era;
}

/** BI-8, SH-21: the modern era's required per-request `_meta`. */
function checkModernMeta(params: Record<string, unknown>, era: Era): Record<string, unknown> {
  const meta = params["_meta"];
  if (!isPlainObject(meta)) throw new Refusal(400, INVALID_PARAMS, "params._meta is required");
  const version = meta[PV];
  if (typeof version !== "string") throw new Refusal(400, INVALID_PARAMS, `params._meta["${PV}"] is required`);
  const caps = meta[CAPS];
  if (!isPlainObject(caps)) throw new Refusal(400, INVALID_PARAMS, `params._meta["${CAPS}"] is required`);
  if (version !== era) throw mismatch("MCP-Protocol-Version", "does not match the request body");
  return caps;
}

/** The legacy era carries no per-request `_meta` version; one that is present must agree. */
function checkLegacyMeta(params: Record<string, unknown>, era: Era): Record<string, unknown> {
  const meta = params["_meta"];
  if (meta !== undefined && !isPlainObject(meta)) throw new Refusal(400, INVALID_PARAMS, "params._meta must be an object");
  if (isPlainObject(meta) && meta[PV] !== undefined && meta[PV] !== era) throw mismatch("MCP-Protocol-Version", "does not match the request body");
  return {};
}

/** SH-24, SH-25, SH-31, D-3. */
function checkMirroredHeaders(request: JsonRpcRequest, headers: NodeJS.Dict<string[]>, era: Era): void {
  const modern = era === MODERN_VERSION;
  const method = singleHeader(headers, "mcp-method", "Mcp-Method");
  if (method === undefined) {
    if (modern) throw mismatch("Mcp-Method", "is missing");
  } else if (method !== request.method) {
    throw mismatch("Mcp-Method");
  }
  // Own members only (CSR-WO-2017 I1): `constructor` or `__proto__` would otherwise find Object.prototype's.
  const field = Object.hasOwn(NAMED, request.method) ? NAMED[request.method] : undefined;
  if (field === undefined) return;
  const name = singleHeader(headers, "mcp-name", "Mcp-Name");
  if (name === undefined) {
    if (modern) throw mismatch("Mcp-Name", "is missing");
    return;
  }
  const bodyValue = request.params?.[field];
  if (typeof bodyValue !== "string" || decodeHeaderValue(name, "Mcp-Name") !== bodyValue) throw mismatch("Mcp-Name");
}

function serverMeta(ctx: DispatchContext): Record<string, unknown> {
  return { [SERVER_INFO]: { name: ctx.serverInfo.name, version: ctx.serverInfo.version } };
}

async function route(era: Era, request: JsonRpcRequest, params: Record<string, unknown>, caps: Record<string, unknown>, ctx: DispatchContext): Promise<Record<string, unknown>> {
  const notFound = (): never => {
    throw new Refusal(404, METHOD_NOT_FOUND, "Method not found");
  };
  // CSR-WO-2009: the resources and prompts methods, on both eras, only when the node serves that kind.
  const primitive = routePrimitive(era, request.method, params, caps, ctx);
  if (primitive !== undefined) return primitive;
  if (era === MODERN_VERSION) {
    switch (request.method) {
      case "server/discover":
        return {
          resultType: "complete",
          supportedVersions: [...SUPPORTED_VERSIONS],
          capabilities: capabilitiesOf(ctx),
          instructions: ctx.config.instructions,
          ttlMs: ctx.config.discoverTtlMs,
          cacheScope: "public",
          _meta: serverMeta(ctx),
        };
      case "tools/list":
        checkNoCursor(params);
        return { resultType: "complete", tools: ctx.registry.list().map((t) => t.definition), ttlMs: ctx.config.toolsListTtlMs, cacheScope: "private", _meta: serverMeta(ctx) };
      case "tools/call":
        return callTool(era, params, caps, ctx);
      default:
        return notFound();
    }
  }
  switch (request.method) {
    case "initialize":
      // LG-1: a pure function of the request. No session is minted (D-2, SH-43).
      return {
        protocolVersion: LEGACY_VERSION,
        capabilities: capabilitiesOf(ctx),
        serverInfo: { name: ctx.serverInfo.name, version: ctx.serverInfo.version },
        instructions: ctx.config.instructions,
      };
    case "ping":
      return {};
    case "tools/list":
      checkNoCursor(params);
      return { tools: ctx.registry.list().map((t) => t.definition) };
    case "tools/call":
      return callTool(era, params, caps, ctx);
    default:
      return notFound();
  }
}

/** CSR-WO-2009 §1.5: `resources` is declared when the node serves a resource or a template, `prompts`
 *  when it serves a prompt; never `subscribe` or `listChanged`. */
function capabilitiesOf(ctx: DispatchContext): Record<string, unknown> {
  const p = ctx.registry.primitives;
  return { tools: {}, ...(p !== undefined && p.resources.length + p.templates.length > 0 ? { resources: {} } : {}), ...(p !== undefined && p.prompts.length > 0 ? { prompts: {} } : {}) };
}

/** A list result: the modern era adds the caching hints (CA-1, CSR-WO-2009 §1.6); the legacy era has none. */
function listed(era: Era, body: Record<string, unknown>, ttlMs: number, ctx: DispatchContext): Record<string, unknown> {
  return era === MODERN_VERSION ? { resultType: "complete", ...body, ttlMs, cacheScope: "private", _meta: serverMeta(ctx) } : body;
}

/** The six methods of CSR-WO-2009, or undefined when the method is not one of them or the node serves
 *  no entry of its kind: then it is answered as any unknown method (-32601), as before (§1.5). */
function routePrimitive(era: Era, method: string, params: Record<string, unknown>, caps: Record<string, unknown>, ctx: DispatchContext): Promise<Record<string, unknown>> | undefined {
  const p = ctx.registry.primitives;
  if (p === undefined) return undefined;
  const resources = p.resources.length + p.templates.length > 0;
  const prompts = p.prompts.length > 0;
  const list = (body: Record<string, unknown>, ttlMs: number): Promise<Record<string, unknown>> => {
    checkNoCursor(params);
    return Promise.resolve(listed(era, body, ttlMs, ctx));
  };
  if (resources && method === "resources/list") return list({ resources: p.resources.map((r) => r.definition) }, ctx.config.resourcesListTtlMs);
  if (resources && method === "resources/templates/list") return list({ resourceTemplates: p.templates.map((t) => t.definition) }, ctx.config.resourceTemplatesListTtlMs);
  if (resources && method === "resources/read") return readResource(era, params, caps, ctx);
  if (prompts && method === "prompts/list") return list({ prompts: p.prompts.map((x) => x.definition) }, ctx.config.promptsListTtlMs);
  if (prompts && method === "prompts/get") return getPrompt(era, params, caps, ctx);
  return undefined;
}

/** The one answer for a URI that names no resource: no match, an ambiguous match, or a template
 *  variable that fails a check. It echoes nothing the caller sent (no `data.uri`, ruled 2026-12-03). */
const resourceNotFound = (): Refusal => new Refusal(400, INVALID_PARAMS, "Resource not found");

/**
 * CSR-WO-2009 §1.7, §1.9: resources/read. The URI is matched as an exact string against the pinned
 * resources first; failing that, by shape against each pinned template. Exactly one template must have
 * the URI's shape, and each of its variables is decoded once and checked (canonical spelling, the fixed
 * refusal list, the pinned length, the pinned pattern) before any handler sees it. Anything else is
 * `Resource not found`, before any handler.
 */
async function readResource(era: Era, params: Record<string, unknown>, caps: Record<string, unknown>, ctx: DispatchContext): Promise<Record<string, unknown>> {
  const uri = params["uri"];
  if (typeof uri !== "string") throw new Refusal(400, INVALID_PARAMS, "params.uri is required");
  const p = ctx.registry.primitives;
  if (p === undefined) throw resourceNotFound();
  const resource = p.resources.find((r) => r.definition.uri === uri);
  let mimeType: string;
  let variables: Record<string, string>;
  let target: Target;
  if (resource !== undefined) {
    ctx.toolNamed(undefined);
    mimeType = resource.definition.mimeType;
    variables = handlerArgs([]);
    target = { subject: { method: "resources/read", resource: resource.definition.uri }, row: "resource-read", handler: resource.handler as Target["handler"], newCage: resource.newCage, values: [], complete: (r) => resourceComplete(era, uri, mimeType, r, ctx) };
  } else {
    // R2: a dot segment refused before any template is matched, so variables cannot compose one.
    if (hasDotSegment(uri)) {
      ctx.audit("template-uri-refused", { check: "dot-segment" });
      throw audited(resourceNotFound());
    }
    // A URI longer than a template could ever accept is never scanned against it (adversarial pass F1):
    // matching and decoding cost at most what the pinned bounds allow.
    const shaped = p.templates.flatMap((t) => {
      const raw = uri.length > t.maxUriLength ? undefined : matchShape(t.parsed, uri);
      return raw === undefined ? [] : [{ t, raw }];
    });
    const only = shaped[0];
    if (shaped.length > 1) ctx.audit("template-ambiguous", { templates: shaped.length });
    if (only === undefined || shaped.length > 1) throw resourceNotFound();
    const { t, raw } = only;
    ctx.toolNamed(undefined);
    variables = await checkVariables(t, raw, ctx);
    mimeType = t.definition.mimeType;
    // The concrete URI is a caller value: the row carries its keyed digest, never the URI (§1.11).
    target = { subject: { method: "resources/read", template: t.definition.name, uri: ctx.digestArgs(uri) }, row: "resource-read", handler: t.handler as Target["handler"], newCage: t.newCage, values: Object.entries(variables), complete: (r) => resourceComplete(era, uri, mimeType, r, ctx) };
  }
  // The request state binds the exact URI read, so one issued for a resource never opens for a template
  // read or another URI, and the variables by digest.
  const binding = { principal: ctx.principal.id, method: "resources/read", tool: uri, args: argumentsDigest(variables) };
  return runCall(era, binding, target, variables, params, caps, ctx);
}

/** TR-3…TR-6: each variable, decoded and checked, or a refusal (`Resource not found`) naming nothing
 *  the caller sent. The audit row names the template, the pinned variable and which check refused. */
async function checkVariables(t: RegisteredTemplate, raw: readonly string[], ctx: DispatchContext): Promise<Record<string, string>> {
  const values: [string, string][] = [];
  const refused = (variable: string, check: string): Refusal => {
    ctx.audit("template-variable-refused", { template: t.definition.name, variable, check });
    return audited(resourceNotFound());
  };
  for (let k = 0; k < t.parsed.names.length; k++) {
    const name = t.parsed.names[k] as string;
    const check = Object.hasOwn(t.variables, name) ? t.variables[name] : undefined;
    if (check === undefined) throw refused(name, "undeclared");
    const span = raw[k] ?? "";
    // No span longer than its longest possible spelling is decoded.
    if (span.length > check.maxLength * MAX_ESCAPED_CHARS_PER_CODE_POINT) throw refused(name, "max-length");
    const value = decodeValue(span);
    if (value === undefined) throw refused(name, "encoding");
    const listed = fixedRefusal(value);
    if (listed !== undefined) throw refused(name, listed.check);
    if (characters(value) > check.maxLength) throw refused(name, "max-length");
    let verdict: ValidationVerdict;
    try {
      verdict = await check.validate(value);
    } catch (err) {
      if (err instanceof ValidationTimeout) ctx.audit("validation-timeout", { template: t.definition.name, limitMs: ctx.limits.validationTimeoutMs });
      throw refused(name, err instanceof ValidationTimeout ? "pattern-timeout" : "pattern-error");
    }
    if (verdict !== true) throw refused(name, "pattern");
    values.push([name, value]);
  }
  // Own members and no prototype: a variable named `__proto__` is a member, and nothing is inherited.
  return handlerArgs(values);
}

/** CSR-WO-2009 §1.8: prompts/get. The name is matched exactly against the pinned prompts; the
 *  arguments are checked against the pinned declarations before the handler. */
async function getPrompt(era: Era, params: Record<string, unknown>, caps: Record<string, unknown>, ctx: DispatchContext): Promise<Record<string, unknown>> {
  const name = params["name"];
  if (typeof name !== "string") throw new Refusal(400, INVALID_PARAMS, "params.name is required");
  const prompt = ctx.registry.primitives?.prompts.find((x) => x.definition.name === name);
  // An unknown name is not echoed.
  if (prompt === undefined) throw new Refusal(400, INVALID_PARAMS, "Unknown prompt");
  ctx.toolNamed(undefined);
  const checked = checkPromptArguments(params["arguments"], prompt.definition.arguments, ctx.limits.maxPromptArgumentBytes);
  if (!checked.ok) throw new Refusal(400, INVALID_PARAMS, `Invalid arguments for prompt ${prompt.definition.name}: ${checked.why}`);
  const binding = { principal: ctx.principal.id, method: "prompts/get", tool: prompt.definition.name, args: argumentsDigest(checked.args) };
  const target: Target = { subject: { method: "prompts/get", prompt: prompt.definition.name }, row: "prompt-get", handler: prompt.handler as Target["handler"], newCage: prompt.newCage, values: Object.entries(checked.args), complete: (r) => promptComplete(era, prompt.definition.description, r, ctx) };
  return runCall(era, binding, target, checked.args, params, caps, ctx);
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** A ReadResourceResult: each content carries the requested URI and the pinned media type (§1.7),
 *  whatever the handler set; the modern era adds the caching hints the caching page requires. */
function resourceComplete(era: Era, uri: string, mimeType: string, result: Record<string, unknown>, ctx: DispatchContext): Record<string, unknown> {
  const contents = result["contents"];
  if (!Array.isArray(contents) || contents.length === 0) throw new Refusal(500, INTERNAL_ERROR, "The resource returned no contents");
  const out = contents.map((c: unknown) => {
    if (isPlainObject(c) && typeof c["text"] === "string" && c["blob"] === undefined) return { uri, mimeType, text: c["text"] };
    // RS-13: binary data must be properly encoded, so a blob is canonical base64 or it is not sent.
    if (isPlainObject(c) && typeof c["blob"] === "string" && c["text"] === undefined && BASE64.test(c["blob"]) && c["blob"].length % 4 === 0) return { uri, mimeType, blob: c["blob"] };
    throw new Refusal(500, INTERNAL_ERROR, "The resource returned a content that is neither text nor blob");
  });
  return era === MODERN_VERSION ? { resultType: "complete", contents: out, ttlMs: ctx.config.resourcesReadTtlMs, cacheScope: "private", _meta: serverMeta(ctx) } : { contents: out };
}

/** A GetPromptResult: the pinned description and the handler's messages, each a role and one content. */
function promptComplete(era: Era, description: string, result: Record<string, unknown>, ctx: DispatchContext): Record<string, unknown> {
  const messages = result["messages"];
  if (!Array.isArray(messages) || messages.length === 0) throw new Refusal(500, INTERNAL_ERROR, "The prompt returned no messages");
  for (const m of messages as unknown[]) {
    if (!isPlainObject(m) || (m["role"] !== "user" && m["role"] !== "assistant") || !isPlainObject(m["content"]) || typeof m["content"]["type"] !== "string") throw new Refusal(500, INTERNAL_ERROR, "The prompt returned a malformed message");
  }
  const out = { description, messages: messages as { role: string; content: ContentBlock }[] };
  return era === MODERN_VERSION ? { resultType: "complete", ...out, _meta: serverMeta(ctx) } : out;
}

/** The list is never paginated, so any cursor is one this server did not issue. */
function checkNoCursor(params: Record<string, unknown>): void {
  if (params["cursor"] !== undefined) throw new Refusal(400, INVALID_PARAMS, "Invalid cursor");
}

const REACH_KIND: Readonly<Record<Reach["kind"], string>> = { fs: "file system", net: "network", svc: "service" };

class HandlerTimeout extends Error {}
/** SYS-19: the node's last resort stopped the call while its handler ran. */
class HandlerStopped extends Error {}

/** What a handler is handed besides its arguments, before its signal is added. */
type HandlerContext = Omit<CallContext, "signal">;

async function callTool(era: Era, params: Record<string, unknown>, caps: Record<string, unknown>, ctx: DispatchContext): Promise<Record<string, unknown>> {
  const name = params["name"];
  if (typeof name !== "string") throw new Refusal(400, INVALID_PARAMS, "params.name is required");
  const tool = ctx.registry.get(name);
  // A tool the pin gate refused is named, so the operator can find it in the start-up log; any
  // other unknown name is not echoed (CSR-WO-1001 §1.4).
  if (tool === undefined) throw new Refusal(400, INVALID_PARAMS, ctx.registry.pinning?.isRefused(name) === true ? `The tool "${name}" is refused by the pin gate` : "Unknown tool");
  ctx.toolNamed(name);
  const args = params["arguments"] ?? {};
  if (!isPlainObject(args)) throw new Refusal(400, INVALID_PARAMS, "params.arguments must be an object");
  const modern = era === MODERN_VERSION;
  // Modern: every annotated header is checked. Legacy (which predates x-mcp-header): checked in
  // full as soon as the client sends any of them, since an intermediary may route on it (F8, D-3).
  if (modern || tool.paramHeaders.some((p) => ctx.headers[p.header] !== undefined)) checkParamHeaders(tool.paramHeaders, args, ctx.headers);
  let valid: ValidationVerdict;
  try {
    valid = await tool.validate(args);
  } catch (err) {
    if (err instanceof ValidationTimeout) {
      ctx.audit("validation-timeout", { tool: name, limitMs: ctx.limits.validationTimeoutMs });
      throw audited(new Refusal(400, INVALID_PARAMS, "The arguments could not be validated within the time limit"));
    }
    ctx.audit("validation-error", { tool: name });
    throw audited(new Refusal(500, INTERNAL_ERROR, "Internal error"));
  }
  if (valid !== true) return refusedArguments(era, name, valid, ctx);
  const binding = { principal: ctx.principal.id, method: "tools/call", tool: name, args: argumentsDigest(args) };
  const approval = tool.approval;
  const target: Target = {
    subject: { tool: name },
    row: "tool-call",
    handler: tool.handler,
    ...(tool.newCage === undefined ? {} : { newCage: tool.newCage }),
    ...(approval === undefined ? {} : { approve: (callCtx) => gateApproval(name, args, callCtx, params, approval.humanOnly, ctx) }),
    complete: (result) => toolComplete(era, result, ctx),
  };
  return runCall(era, binding, target, args, params, caps, ctx);
}

/**
 * What one handler run is for (CSR-WO-2009 §1.11): a tool, a resource, a resource template or a prompt.
 * `subject` is the audit fields that name it, pinned identities only (a template read's concrete URI
 * only as a keyed digest); `row` is the row each run writes. `approve` is the approval gate, present only
 * for a tool that needs approval; `complete` shapes a complete result in the method's form.
 */
interface Target {
  subject: Record<string, string>;
  row: "tool-call" | "resource-read" | "prompt-get";
  /** Called as a plain function with the checked arguments: a tool's object, a template's variables or
   *  a prompt's arguments (each an object of strings for the last two, {} for a static resource). */
  handler: (args: Record<string, unknown>, ctx: CallContext) => Promise<unknown>;
  newCage?: CageFactory;
  /** Given the context the handler will be handed, so the call the grant binds is built from it (APR-37). */
  approve?: (callCtx: HandlerContext) => Promise<Record<string, unknown> | undefined>;
  /** The caller's checked values, as [name, value] (a template read's variables, a prompt get's
   *  arguments; none for a static resource). When present, a containment-refused row carries the sink
   *  only as a keyed digest, its length and the names whose values occur in it (A4, the owner's ruling
   *  of 2026-12-04). Every resources/read and prompts/get has it: on the modern era input responses
   *  carry caller values even into a static read, and are added in runCall (R1). Absent for a tool,
   *  whose row is unchanged. */
  values?: readonly (readonly [string, string])[];
  complete: (result: Record<string, unknown>) => Record<string, unknown>;
}

/**
 * A4 (the owner's ruling of 2026-12-04, RESOURCES.md TR-9): a refused sink reached on a template read or a
 * prompt get may be built from a caller's value, so the row carries it only as the keyed digest the row
 * already uses for a URI, its length in characters, and the sorted names of the variables or arguments
 * whose (non-empty) values occur in it. Never a value.
 */
function sinkRedacted(sink: string, values: readonly (readonly [string, string])[], inResponses: (sink: string) => boolean, ctx: DispatchContext): { sinkDigest: string; sinkLength: number; variables: string[] } {
  const named = values.filter(([, value]) => value !== "" && sink.includes(value)).map(([name]) => name);
  // The input responses are named only by their source: their keys are the caller's (R1).
  if (inResponses(sink)) named.push("inputResponses");
  const variables = [...new Set(named)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return { sinkDigest: ctx.digestArgs(sink), sinkLength: characters(sink), variables };
}

/**
 * The steps every handler run shares, one copy for all four kinds (CSR-WO-2009 §1.11): a fresh cage
 * from the pinned domain, the request state opened against its binding, the approval gate when there
 * is one, the handler under its timeout and in-flight slot with its one audit row, and the result
 * shaped with any input request sealed. The rate limit has already counted the request (server.ts), and
 * the caller has counted it for the tripwire and checked its arguments before calling this.
 */
async function runCall(era: Era, binding: StateBinding, target: Target, args: Record<string, unknown>, params: Record<string, unknown>, caps: Record<string, unknown>, ctx: DispatchContext): Promise<Record<string, unknown>> {
  const modern = era === MODERN_VERSION;
  // R1: whether a refused sink holds a string of the request's input responses, from which a handler may build one.
  // N1 (CSR-WO-3004 R2-4): built once, before the handler, from the core's frozen copy, for a primitive only.
  let inResponses: (sink: string) => boolean = () => false;
  // CSR-WO-1002 §1.6: a fresh cage per call, from the tool's pinned domain (empty if none).
  // Every refusal is audited as it happens; the response never carries the sink. A use of the cage after the call
  // settled is no refusal of this call's: it is the node's cage-revoked row (SYS-14, R1).
  const onRefused = (r: Reach): void => {
    // A refusal because the file is not a regular one names what it is (CSR-WO-1006 D-1).
    ctx.audit("containment-refused", { ...target.subject, kind: r.kind, ...(target.values === undefined ? { sink: r.sink } : sinkRedacted(r.sink, target.values, inResponses, ctx)), ...(r.fileType === undefined ? {} : { fileType: r.fileType }) });
  };
  // SYS-9 (CSR-WO-3003 §1): each operation a service handle runs for this call is a service-call row, by the
  // caller, naming the subject, the operation, the unit and its outcome.
  const onService = (call: ServiceCall): void => {
    ctx.audit("service-call", { ...target.subject, op: call.op, unit: call.unit, phase: call.phase, ...(call.phase === "started" ? {} : { outcome: call.outcome, ...(call.reason === undefined ? {} : { reason: call.reason }), ...(call.exit === undefined ? {} : { exit: call.exit }) }) });
  };
  // SYS-14 (R1): a use of this call's cage, or of a handle it gave, after the call settled. The row is the node's,
  // naming the operation, never this call's tool or principal: whoever made the late use is not this caller.
  // SYS-15 (R2): the same for a use from another call while this one runs (cage-foreign), naming neither call's tool.
  const onRevoked = (use: RevokedUse): void => {
    // SYS-22 (round 2): a value the gate withheld from this call's handler is the node's row too (cage-withheld).
    ctx.auditNode(use.withheld === true ? "cage-withheld" : use.foreign === true ? "cage-foreign" : "cage-revoked", { kind: use.kind, op: use.op, ...(use.unit === undefined ? {} : { unit: use.unit }) });
  };
  const factory = target.newCage;
  target = factory === undefined ? target : { ...target, newCage: (r) => factory(r, onService, onRevoked) };
  const cage = target.newCage?.(onRefused) ?? new RecordingCage(undefined, undefined, undefined, onRefused, undefined, undefined, onRevoked);
  // SYS-15 (R2): this call's token. The handler runs inside it, and the cage and its handles serve it alone.
  const call = {};
  RecordingCage.bind(cage, call);
  // APR-37 (CSR-WO-2016 §1.2 item 2): the principal by its id alone, the one field of it a grant binds. Whatever else a
  // verifier put on the object it returned (a token's claims) is withheld, so two tokens with one id reach a handler alike.
  // SYS-17 (CSR-WO-3004 R1-4): the handler is handed a frozen copy of the client's capabilities, so MR-8's check after
  // it reads what the client sent.
  const callCtx: HandlerContext = { principal: Object.freeze({ id: ctx.principal.id }), protocolVersion: era, clientCapabilities: frozenCopyOwn(caps), cage };
  if (modern) {
    const given = params["inputResponses"];
    if (given !== undefined) {
      if (!isPlainObject(given) || !Object.values(given).every(isPlainObject)) throw new Refusal(400, INVALID_PARAMS, "inputResponses must be an object of objects");
      // SYS-17 (CSR-WO-3004 R2-4): read once, here, before the approval gate and the handler, into a frozen deep copy that
      // is the core's own: the gate binds it, the handler is handed it, and a primitive's matcher is built from it now, so
      // nothing a handler does to what it holds changes what the core reads of them.
      const inputResponses = frozenCopyOwn(given);
      callCtx.inputResponses = inputResponses;
      if (target.values !== undefined) inResponses = responseMatcher(inputResponses);
    }
    if (params["requestState"] !== undefined) {
      callCtx.state = openState(ctx.requestStateKey, params["requestState"], binding, ctx.now());
    }
  }

  // CSR-WO-2001: a tool that needs approval runs only on a grant for this principal, this tool and this
  // exact call, redeemed once (approval/RULES.md APR-1…APR-3). Anything else answers here. It is the last
  // step before the handler, so a refusal of the call's own form (its request state, its input
  // responses) comes first and never spends a grant (review L3).
  if (target.approve !== undefined) {
    const answered = await target.approve(callCtx);
    if (answered !== undefined) return answered;
  }
  // SYS-19 (CSR-WO-3004 R2-5): once the node's last resort has run, no handler starts; the call is answered at once.
  // belt-and-suspenders: the stop's grace answers such a request with its row in any case; this starts no handler.
  if (ctx.stopping()) throw new Refusal(503, INTERNAL_ERROR, "The node is stopping; retry later");
  const result = await runHandler(target, args, callCtx, ctx, cageFacade(cage, onRevoked, call));
  return shapeResult(era, binding, result, caps, ctx, target);
}

/** The longest text a refused call's result carries (CSR-WO-2011 §1.2): the tool's name and at most
 *  three pointer-and-keyword pairs, each pointer segment at most 64 characters (schema.ts). */
const MAX_REFUSED_ARGUMENTS_TEXT = 512;

/**
 * CSR-WO-2011: arguments the pinned input schema rejects are answered here, before any cage, request
 * state, approval or handler, as a tool execution error. The tools page, in both served revisions,
 * puts "Input validation errors" among the errors "reported in tool results with `isError: true`".
 * The audit line is the one the protocol-error form had server.ts write (a result does not trigger
 * it), and the text names the tool and schema-declared locations and keywords, never a value from the
 * arguments (schema.ts SchemaFailure).
 */
function refusedArguments(era: Era, name: string, verdict: ValidationVerdict, ctx: DispatchContext): Record<string, unknown> {
  ctx.audit("rpc-refused", { code: INVALID_PARAMS, method: "tools/call" });
  const failures = typeof verdict === "object" ? verdict.failures : [];
  const why = failures.length === 0 ? "they do not match its input schema" : failures.map((f) => `${f.pointer === "" ? "(root)" : f.pointer} fails ${f.keyword}`).join("; ");
  const out = { content: [{ type: "text", text: `Invalid arguments for tool ${name}: ${why}`.slice(0, MAX_REFUSED_ARGUMENTS_TEXT) }], isError: true };
  return era === MODERN_VERSION ? { ...out, resultType: "complete", _meta: serverMeta(ctx) } : out;
}

/**
 * Runs a handler and writes its one tool-call row (CSR-WO-2002 §1.2; audit/RULES.md AU-5): every call
 * that reaches a handler is recorded, with its outcome, the tool and a keyed digest of its arguments,
 * after whatever else the call audited. The call's refusals are unchanged: the row only records them.
 */
async function runHandler(target: Target, args: Record<string, unknown>, callCtx: Omit<CallContext, "signal">, ctx: DispatchContext, facade: Facade): Promise<unknown> {
  const outcome = { value: "error" };
  // SYS-17 (CSR-WO-3004 R1-4): digested before the handler runs, so the row's digest is of what the client sent, whatever
  // the handler does to the object it is handed.
  const argsDigest = ctx.digestArgs(args);
  try {
    let result: unknown;
    // SYS-14 (R1): the call has settled (a result, a refusal, a throw or its timeout), and its containment was read:
    // the facade the handler held ends, whatever cage is behind it, and so does the core's own cage, with every
    // service handle it gave. A later use is refused and audited as the node's (cage-revoked), never as this call's.
    const end = (): void => {
      facade.revoke();
      RecordingCage.revoke(callCtx.cage);
    };
    try {
      result = await runHandlerOnce(target, args, callCtx, ctx, outcome, facade, end);
    } finally {
      end();
    }
    if (isPlainObject(result)) outcome.value = result["isError"] === true ? "tool-error" : "ok";
    else {
      // F20 (CSR-WO-3004 R2-6): a result that is no object is answered 500 (shapeResult); its row says so, never ok.
      outcome.value = "handler-result";
      ctx.audit("handler-result", { ...target.subject, reason: "no-object" });
    }
    return result;
  } finally {
    const row = (overCap: boolean): void => {
      ctx.audit(target.row, { ...target.subject, outcome: overCap ? "result-over-cap" : outcome.value, args: argsDigest });
    };
    // Round 3 (F120): a call answered with a result is recorded once its whole reply is measured (dispatch), so a reply
    // refused for its size has a row that says so. Every other outcome is final here.
    if (outcome.value === "ok" || outcome.value === "tool-error") HELD_ROWS.set(ctx, row);
    else row(false);
  }
}

/** Round 3 (F120): the tool-call row of a request whose result is answered, written once dispatch has measured its
 *  reply. Keyed by the request's context, which is made for one request alone. */
const HELD_ROWS = new WeakMap<DispatchContext, (overCap: boolean) => void>();

/** Writes the request's held row, if it holds one; `overCap`: its reply was refused for its size. */
function writeHeldRow(ctx: DispatchContext, overCap: boolean): void {
  const row = HELD_ROWS.get(ctx);
  if (row === undefined) return;
  HELD_ROWS.delete(ctx);
  row(overCap);
}

async function runHandlerOnce(target: Target, args: Record<string, unknown>, callCtx: Omit<CallContext, "signal">, ctx: DispatchContext, outcome: { value: string }, facade: Facade, end: () => void): Promise<unknown> {
  // R2: the clock and the race are captured at load (containment/own.ts), so a handler that replaced setTimeout or
  // Promise.race in an earlier call cannot hold this one past its limit.
  // SYS-18 (CSR-WO-3004 R2-3): the handler's signal is its own. The core aborts it, one way, at the limit, at a
  // disconnect and at the node's last resort; the core never listens to it or reads it, and it leads to no signal of the
  // core's, so a handler can observe its call's end but neither cause it nor change how it is recorded.
  const handed = handedSignalOwn();
  // SYS-18: set only by the core's own disconnect listener, on the server's signal, which no handler holds.
  // belt-and-suspenders: since the handed signal leads to no signal of the core's, reading the server's signal here
  // would give the same answer; the flag keeps the kind of the end off every signal.
  let disconnected = false;
  // SYS-19 (R2-5): when the limit began, on the core's clock: a result that settles after it is the limit's case.
  const started = monotonicNowOwn();
  let timer: NodeJS.Timeout | undefined;
  let steered = false;
  let unstop: (() => void) | undefined;
  const deadline = new PromiseOwn<never>((_, reject) => {
    const atLimit = (): void => {
      // belt-and-suspenders: runHandler's finally ends the cage once this rejection reaches it; this ends it at the
      // limit itself, so the end does not ride on the await chain, which reads Promise.prototype.then at call time
      // (RULES.md, SYS-13's stated limits).
      end();
      reject(new HandlerTimeout());
    };
    timer = setTimeoutOwn(atLimit, ctx.limits.handlerTimeoutMs);
    // R3: a timer an inherited setter steered (timerHolds) holds no limit: the call ends now, before its handler runs.
    if (!timerHolds(timer, atLimit, ctx.limits.handlerTimeoutMs)) {
      steered = true;
      clearTimeoutOwn(timer);
      return;
    }
    // A client disconnect ends the call: stop the clock, so no timeout is reported for it (F15).
    ctx.signal.addEventListener("abort", () => {
      disconnected = true;
      clearTimeoutOwn(timer);
      // belt-and-suspenders: as at the limit, the end does not wait on the await chain.
      end();
      handed.abort(new Error("client disconnected"));
      reject(new HandlerTimeout("client disconnected"));
    }, { once: true });
    // SYS-19 (R2-5): the node's last resort ends the call as the limit would, and it is recorded as stopped.
    unstop = ctx.onStop(() => {
      clearTimeoutOwn(timer);
      end();
      handed.abort(new Error("node stopping"));
      reject(new HandlerStopped());
    });
  });
  // Called as a plain function, never as a method: a handler's `this` is undefined, so it cannot
  // reach its RegisteredTool and build a cage dispatch does not own (CSR-WO-1006a, -1006 A5).
  // Its cage is a frozen facade over dispatch's own: the four methods, bound, and nothing else, so no
  // `ctx.cage.constructor` builds a cage with another domain and no audit hook (CSR-WO-1006a
  // adversarial H6).
  const handler = target.handler;
  if (steered) {
    unstop?.();
    handed.abort(new Error("handler timeout"));
    outcome.value = "handler-timeout";
    ctx.audit("handler-timeout", { ...target.subject, limitMs: ctx.limits.handlerTimeoutMs });
    throw audited(new Refusal(500, INTERNAL_ERROR, "The tool call timed out"));
  }
  // SYS-15 (R2): inside the call's token, so its cage and handles serve this handler and what it starts. SYS-17
  // (CSR-WO-3004 R1-3, R1-4): no core promise resolves with what the handler settled with. The handler's promise is
  // followed by the captured `then`, and its value is read once, as it settles (readOnce), into a box the core made.
  const running = new PromiseOwn<Settled>((resolve, reject) => {
    // What the handler threw or rejected with, passed on as it is: it may be no Error.
    const fail: (reason: unknown) => void = reject;
    queueMicrotaskOwn(() => {
      let returned: unknown;
      try {
        returned = facade.run(() => applyOwn(handler, undefined, [args, { ...callCtx, signal: handed.signal, cage: facade.cage }]));
      } catch (err) {
        fail(err);
        return;
      }
      // F19 (CSR-WO-3004 R2-6): read inside the call's token, so when the result's own code (its toJSON, a getter) uses
      // the cage, that is this call's reach, judged and recorded as any other. A throw there fails the call.
      const settle = (value: unknown): void => {
        let read: Settled;
        try {
          read = facade.run(() => readOnce(value, ctx.limits.maxResultBytes));
        } catch (err) {
          fail(err);
          return;
        }
        resolve(read);
      };
      if (!isPromiseOwn(returned)) {
        settle(returned);
        return;
      }
      try {
        // Attaches to the promise itself; it reads the promise's `constructor`, which may throw.
        thenOwn(returned, settle, fail);
      } catch (err) {
        fail(err);
      }
    });
  });
  ctx.trackHandler(running);
  // An undeclared reach fails the call even if the handler caught the refusal (N4: refused, never
  // logged-and-allowed). The audit seam gets the full reach; the response names only its kind.
  // Captured before the handler runs, so a handler cannot replace what dispatch reads.
  // R3: by the captured apply, never Function.prototype.bind, which a handler of an earlier call may have replaced.
  const cageOfCall = callCtx.cage;
  const reachedOfCall = methodOf<(this: Cage) => readonly Reach[]>(cageOfCall, "reached");
  const reached = (): readonly Reach[] => applyOwn(reachedOfCall, cageOfCall, []);
  const containment = (): Refusal | undefined => {
    // By index (SYS-13): a replaced Array.prototype.filter must not hide a refused reach from this check (A8).
    const all = reached();
    let first: Reach | undefined;
    for (let i = 0; i < all.length && first === undefined; i++) if (!(all[i] as Reach).allowed) first = all[i];
    if (first === undefined) return undefined;
    const kind = first.kind;
    // Each refused reach already wrote its containment-refused line.
    return audited(new Refusal(500, INTERNAL_ERROR, `The tool reached outside its containment domain (${REACH_KIND[kind]})`));
  };
  let result: Settled | undefined;
  let failed: { err: unknown } | undefined;
  try {
    result = await raceOwn(running, deadline);
  } catch (err) {
    failed = { err };
  }
  // SYS-14 (CSR-WO-3004 item 5): the handler has settled. No new operation starts on its cage, and those still in
  // flight (one it did not await, a file step, a directory's read, a service operation) are waited for within the
  // call's limit, so their outcomes are this call's. One still in flight at the limit is the limit's case: the call
  // fails as timed out, the cage has ended (atLimit), and the late outcome is the node's cage-revoked.
  if (failed === undefined || !(failed.err instanceof HandlerTimeout)) {
    RecordingCage.close(cageOfCall);
    try {
      await raceOwn(RecordingCage.settled(cageOfCall), deadline);
    } catch (err) {
      failed = { err };
    }
  }
  clearTimeoutOwn(timer);
  unstop?.();
  // SYS-19 (CSR-WO-3004 R2-5): busy work in one call holds the shared event loop, so a result can settle after the limit
  // before the limit's timer runs. On the core's clock, that result is the limit's case, recorded and answered as one.
  if (failed === undefined && monotonicNowOwn() - started > ctx.limits.handlerTimeoutMs) failed = { err: new HandlerTimeout() };
  // R3: the cage ends in the same synchronous step as its reaches are read, so a reach lands either before the read
  // (and fails the call) or after the end (refused as the node's cage-revoked), never between.
  end();
  // Round 3 (F117): an append a native write took short left part of a record in the file and the rest unwritten. Each
  // has its row, the call's own, whatever decides the call's outcome below (F124).
  const short = RecordingCage.shortWrites(cageOfCall);
  for (let i = 0; i < short.length; i++) {
    const { kind, op, wrote, asked } = short[i] as ShortWrite;
    ctx.audit("cage-short-write", { ...target.subject, kind, op, wrote, asked });
  }
  // CNT-19 (CSR-WO-3006 L1): the opens and listings on procfs the cage retried once and allowed on the retry, counted
  // in the call's own row. By index (SYS-13).
  const reachedNow = reached();
  let retried = 0;
  for (let i = 0; i < reachedNow.length; i++) if ((reachedNow[i] as Reach).retried === true) retried += 1;
  if (retried > 0) ctx.audit("cage-retried", { ...target.subject, kind: "fs", count: retried });
  const refusal = containment();
  if (refusal !== undefined) {
    outcome.value = "containment-refused";
    throw refusal;
  }
  // The call fails whatever the handler did with the rejection; its limit and the node's stop keep their own outcome,
  // and the limit's abort of the handler's signal (F125).
  const ended = failed !== undefined && (failed.err instanceof HandlerTimeout || failed.err instanceof HandlerStopped);
  if (short.length > 0 && !ended) {
    outcome.value = "short-write";
    throw audited(new Refusal(500, INTERNAL_ERROR, "A write to a file opened for append was short: part of it is in the file, the rest is not, and the call failed"));
  }
  if (failed === undefined && result !== undefined) {
    if (result.refused === undefined) return result.value;
    // SYS-17: answered as the cap answers a result (dispatch), before the result is parsed.
    if (result.refused === "over-cap") {
      // WO §5.2: on the legacy era a result that asks for input is refused by its era first, whatever its size.
      if (result.inputRequired === true && callCtx.protocolVersion !== MODERN_VERSION) return { resultType: "input_required" };
      outcome.value = "result-over-cap";
      ctx.audit("result-over-cap", { method: target.subject["method"] ?? "tools/call", limit: ctx.limits.maxResultBytes });
      throw audited(new Refusal(500, INTERNAL_ERROR, `The result exceeds ${String(ctx.limits.maxResultBytes)} bytes and was not sent`));
    }
    // SYS-17: a result that cannot be read once: one that carries a `then`, or that does not serialize.
    outcome.value = "handler-result";
    ctx.audit("handler-result", { ...target.subject, reason: result.refused });
    // ST-5: a result that does not serialize is answered as before, by the server's last resort (500, no id, both eras).
    if (result.refused === "unserializable") throw new Error("The tool's result could not be serialized");
    throw audited(new Refusal(500, INTERNAL_ERROR, "The tool returned a result that could not be read"));
  }
  if (failed === undefined) return undefined;
  if (failed.err instanceof HandlerStopped) {
    outcome.value = "handler-crashed";
    ctx.audit("handler-crashed", { ...target.subject });
    throw audited(new Refusal(503, INTERNAL_ERROR, "The node stopped before the tool call finished; retry later"));
  }
  if (failed.err instanceof HandlerTimeout) {
    handed.abort(new Error("handler timeout"));
    outcome.value = disconnected ? "client-disconnect" : "handler-timeout";
    ctx.audit(disconnected ? "client-disconnect" : "handler-timeout", { ...target.subject, limitMs: ctx.limits.handlerTimeoutMs });
    throw audited(new Refusal(500, INTERNAL_ERROR, disconnected ? "The client disconnected" : "The tool call timed out"));
  }
  // Whatever a handler throws, even a Refusal, becomes the same opaque error: its text and code
  // never reach the client (F12).
  ctx.audit("handler-error", { ...target.subject });
  throw audited(new Refusal(500, INTERNAL_ERROR, "The tool call failed"));
}

/** What a handler settled with, as the core read it: a box the core made, with no `then`, so no promise adopts it. */
interface Settled {
  /** The value, serialized once and parsed back: plain data no one else holds. */
  readonly value?: unknown;
  /** Why the value could not be read: it carries a `then` (its own or inherited), it does not serialize, or its
   *  serialization is longer than the result cap, so it is not parsed. */
  readonly refused?: "thenable" | "unserializable" | "over-cap";
  /** For a result over the cap: its serialized top level asked for input (`resultType` "input_required"). */
  readonly inputRequired?: boolean;
}

/** Whether `value` is an object or function with a `then` member, own or inherited: `in` runs no getter. */
const thenable = (value: unknown): boolean => ((typeof value === "object" && value !== null) || typeof value === "function") && "then" in value;

/**
 * SYS-17 (CSR-WO-3004 R1-3, R1-4): reads what a handler settled with, once, synchronously as it settles. A value that
 * carries a `then` is refused before any promise sees it. Otherwise it is serialized once (its `toJSON` and getters run
 * once, here) and parsed back, so everything the core reads of the result afterwards (its shape, its input requests,
 * the capabilities they need, its size, the reply's bytes) comes from one serialization no handler holds.
 */
function readOnce(value: unknown, maxResultBytes: number): Settled {
  const box = nullObject<{ value?: unknown; refused?: Settled["refused"]; inputRequired?: boolean }>();
  if (thenable(value)) {
    box.refused = "thenable";
    return freezeOwn(box);
  }
  let text: string | undefined;
  try {
    // In the same pass, the top-level `resultType` as it is written, for the era's answer to a result over the cap.
    let started = false;
    let root: unknown;
    text = jsonStringifyOwn(value, function (this: unknown, key: string, written: unknown): unknown {
      if (!started) {
        started = true;
        root = written;
      } else if (this === root && key === "resultType" && written === "input_required") box.inputRequired = true;
      return written;
    });
  } catch {
    box.refused = "unserializable";
    return freezeOwn(box);
  }
  // A serialization longer than the cap is not parsed: its byte length is at least its length, so it could not be sent.
  if (text !== undefined && text.length > maxResultBytes) {
    box.refused = "over-cap";
    return freezeOwn(box);
  }
  // Parsed data holds no function, so no `then` in it can be called: the copy is no thenable, whatever toJSON answered.
  box.value = text === undefined ? undefined : jsonParseOwn(text);
  return freezeOwn(box);
}

/** The approval gate's answer when the call may not run; undefined when a grant was redeemed. */
async function gateApproval(name: string, args: Record<string, unknown>, callCtx: HandlerContext, params: Record<string, unknown>, humanOnly: boolean, ctx: DispatchContext): Promise<Record<string, unknown> | undefined> {
  const era = callCtx.protocolVersion as Era;
  const meta = params["_meta"];
  const carried = isPlainObject(meta) ? meta[APPROVAL_META] : undefined;
  // A request id that is present but not a string, or not in an object, redeems nothing: "unknown".
  const requestId = carried === undefined ? undefined : isPlainObject(carried) && typeof carried["requestId"] === "string" ? carried["requestId"] : "";
  let outcome: GateOutcome;
  if (ctx.approval === undefined) {
    // Unreachable through startTransport, which refuses to start this way (APR-14); refused regardless.
    ctx.audit("approval-refused", { tool: name, kind: "no-backend" });
    outcome = { kind: "refused", reason: "unknown" };
  } else {
    // The exact call: everything the handler receives that the caller chose (APR-37), read from the context the
    // handler will be handed: the arguments, the client's capabilities, the protocol era, and on the modern era any
    // input responses and request state (review M1; the state as the token the caller sent, which seals it). A grant
    // for one is not a grant for another, and the approver's shape has a member line for each.
    const call: Record<string, unknown> = { arguments: args, clientCapabilities: callCtx.clientCapabilities };
    if (callCtx.inputResponses !== undefined) call["inputResponses"] = callCtx.inputResponses;
    call["protocolVersion"] = callCtx.protocolVersion;
    if (callCtx.state !== undefined) call["requestState"] = params["requestState"];
    const callJson = JSON.stringify(call);
    // APR-17 (review M2): an approver sees the whole call or decides nothing; one too large to show
    // whole is refused approval, never shown cut. The caller's text is measured as before APR-37; the capabilities
    // against their own bound; the era, one of two ten-character versions the node checked, against none.
    // CSR-WO-2015 (adversarial pass, 2): nor one nested past what its shape describes (APR-36), whatever this
    // transport's own depth limit, so no call is approved that no approver could be shown.
    const text = Object.fromEntries(Object.entries(call).filter(([k]) => k !== "clientCapabilities" && k !== "protocolVersion"));
    if (Buffer.byteLength(JSON.stringify(text)) > MAX_APPROVAL_CALL_BYTES || Buffer.byteLength(JSON.stringify(callCtx.clientCapabilities)) > MAX_APPROVAL_CAPABILITIES_BYTES || jsonDepth(call) > MAX_SHAPE_DEPTH) {
      ctx.audit("approval-refused", { tool: name, kind: "too-large" });
      outcome = { kind: "refused", reason: "too-large" };
    } else {
      outcome = await ctx.approval.gate({ principal: ctx.principal.id, tool: name, digest: argumentsDigest(call), auditDigest: ctx.digestArgs(call), humanOnly, argumentsJson: callJson }, requestId, ctx.signal);
    }
  }
  if (outcome.kind === "granted") return undefined;
  return approvalAnswer(era, name, outcome, ctx);
}

/** What each refusal tells the caller to do next. */
const NEXT: Readonly<Record<string, string>> = Object.freeze({
  declined: "It was declined, and a decline is final.",
  expired: "It expired. Call the tool again, without the request id, to ask again.",
  used: "Its grant was already used: one approval runs one call. Call again, without the request id, to ask again.",
  "wrong-principal": "It was requested by another principal.",
  "wrong-tool": "It was requested for another tool.",
  "wrong-arguments": "It was requested for other arguments: a grant covers exactly the arguments it was asked for.",
  unknown: "No such request is known.",
  pending: "It has not been decided yet.",
  "too-many": "This principal has too many approvals pending; wait for a decision.",
  capacity: "The node is at its approval capacity; try again later.",
  "too-large": "The call is too large to show an approver whole, so it cannot be approved.",
});

/**
 * The answer when a call needing approval does not run (CSR-WO-2001 §1.2): a tool result with isError,
 * in the era's shape, naming what happened in text for the model and in `_meta["clearseal/approval"]`
 * for a client. It never carries the approval link or code (APR-10).
 */
function approvalAnswer(era: Era, tool: string, outcome: Exclude<GateOutcome, { kind: "granted" }>, ctx: DispatchContext): Record<string, unknown> {
  const status = outcome.kind === "pending" ? "pending" : outcome.reason;
  const id = outcome.requestId;
  const text =
    outcome.kind === "pending"
      ? `Approval pending for ${tool} (request ${id}). Nothing has run. Once it is approved, call ${tool} again with the same arguments and _meta {"${APPROVAL_META}": {"requestId": "${id}"}}; check again in ${String(outcome.retryAfterSeconds)} s.`
      : `Approval refused for ${tool}: ${status}${id === undefined || id === "" ? "" : ` (request ${id})`}. Nothing has run. ${NEXT[status] ?? ""}`.trimEnd();
  const approval: Record<string, unknown> = { status, ...(id === undefined || id === "" ? {} : { requestId: id }), ...(outcome.kind === "pending" ? { retryAfterSeconds: outcome.retryAfterSeconds } : {}) };
  const out: Record<string, unknown> = { content: [{ type: "text", text }], isError: true };
  if (era === MODERN_VERSION) {
    out["resultType"] = "complete";
    out["_meta"] = { ...serverMeta(ctx), [APPROVAL_META]: approval };
  } else {
    out["_meta"] = { [APPROVAL_META]: approval };
  }
  return out;
}

function shapeResult(era: Era, binding: StateBinding, given: unknown, caps: Record<string, unknown>, ctx: DispatchContext, target: Target): Record<string, unknown> {
  if (!isPlainObject(given)) throw new Refusal(500, INTERNAL_ERROR, "The tool returned no result");
  const result = given as ToolResult | ResourceResult | PromptResult;
  if (result.resultType === "input_required") {
    if (era !== MODERN_VERSION) {
      // The legacy revision has no MRTR, so this result cannot be carried to it. That is a clean
      // refusal, never a 500 (CSR-WO-1005a). The 2025-11-25 schema defines only the standard
      // codes and -32042 (URL elicitation, banned in 2026-07-28), so the code is -32601, whose
      // JSON-RPC meaning is "the method does not exist / is not available": this tool is not
      // available on this revision. It goes back at 200, as every legacy-era JSON-RPC error for
      // a request does (statusForEra); the refusal's own 400 is its status on the modern mapping
      // (SPEC-MAP LG-8).
      ctx.audit("legacy-input-required", { ...target.subject });
      throw audited(new Refusal(400, METHOD_NOT_FOUND, `This tool needs a multi round-trip request, which protocol revision ${LEGACY_VERSION} cannot carry; use ${MODERN_VERSION}`, { requires: MODERN_VERSION }));
    }
    const out: Record<string, unknown> = { resultType: "input_required" };
    if (result.inputRequests !== undefined) {
      const required: Record<string, Record<string, never>> = {};
      for (const request of Object.values(result.inputRequests)) {
        // Own members only (CSR-WO-2017a): `constructor` would otherwise find Object.prototype's.
        const capability = isPlainObject(request) && Object.hasOwn(INPUT_CAPABILITY, String(request.method)) ? INPUT_CAPABILITY[String(request.method)] : undefined;
        if (capability === undefined) throw new Refusal(500, INTERNAL_ERROR, "The tool returned an input request of an unknown kind");
        if (!Object.hasOwn(caps, capability)) required[capability] = {};
      }
      // BI-9, MR-8: never ask for what the client did not declare.
      if (Object.keys(required).length > 0) throw new Refusal(400, MISSING_REQUIRED_CLIENT_CAPABILITY, "The request needs a client capability that was not declared", { requiredCapabilities: required });
      out["inputRequests"] = result.inputRequests;
    }
    if (result.state !== undefined) {
      try {
        out["requestState"] = sealState(ctx.requestStateKey, binding, result.state, ctx.now(), ctx.limits.requestStateTtlMs);
      } catch {
        ctx.audit("request-state-unsealable", { ...target.subject });
        throw audited(new Refusal(500, INTERNAL_ERROR, "The tool call failed"));
      }
    }
    if (out["inputRequests"] === undefined && out["requestState"] === undefined) throw new Refusal(500, INTERNAL_ERROR, "The tool returned an empty input request");
    out["_meta"] = serverMeta(ctx);
    return out;
  }
  if (result.resultType !== undefined && result.resultType !== "complete") throw new Refusal(500, INTERNAL_ERROR, "The tool returned an unknown result type");
  return target.complete(given);
}

/** A CallToolResult in the era's shape. */
function toolComplete(era: Era, given: Record<string, unknown>, ctx: DispatchContext): Record<string, unknown> {
  const result = given as Extract<ToolResult, { content: ContentBlock[] }>;
  if (!Array.isArray(result.content)) throw new Refusal(500, INTERNAL_ERROR, "The tool returned no content");
  const out: Record<string, unknown> = { content: result.content };
  if (result.structuredContent !== undefined) out["structuredContent"] = result.structuredContent;
  if (result.isError !== undefined) out["isError"] = result.isError;
  if (era === MODERN_VERSION) {
    out["resultType"] = "complete";
    out["_meta"] = serverMeta(ctx);
  }
  return out;
}

export type { JsonValue };
