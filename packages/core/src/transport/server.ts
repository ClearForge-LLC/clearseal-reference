// The core's own Streamable HTTP layer (CSR-WO-1005): one POST endpoint that serves `2026-07-28`
// natively and the legacy `2025-11-25` handshake as a pure function, with every limit enforced
// here. No SDK is imported. SPEC-MAP.md beside this file maps each normative statement to its code.
//
// The order of checks, first refusal wins:
//   1. route      raw origin-form target only (else 400); unknown path → 404; one Host header
//                 (else 400); /health and the RFC 9728 document are served bearer-free
//   2. method     not POST → 405 with Allow: POST
//   3. Host, Origin not allowed → 403 (DNS rebinding, SH-2…SH-4)
//   4. auth       the verifier, under a deadline, returns a principal, or 401 with a
//                 resource-metadata challenge (503 if it does not answer in time)
//   4a. rate      the principal's budget: over it → 429 with Retry-After (CSR-WO-2007,
//                 rate-limit/RULES.md), before a capacity slot is taken or the body is read
//   5. capacity   more than maxInFlight requests or handlers in progress → 503 with Retry-After
//   6. Accept, Content-Type, codings → 406 / 415 / 400
//   7. body       over maxBodyBytes → 413; not strict UTF-8, malformed, duplicate keys → 400 -32700;
//                 deeper than maxJsonDepth → 400 -32600
//   8. framing    batch, response, or malformed JSON-RPC → 400 -32600
//   9. era and headers: version header, _meta, Mcp-Method, Mcp-Name → 400 -32020 / -32022 / -32602
//  10. dispatch   unknown method → 404 -32601; tools/call → Mcp-Param-*, schema validation, the
//                 handler under a timeout, the result cap. A call naming an admitted read_only
//                 tool is counted by the tripwire, which refuses nothing (tripwire/RULES.md)
// Authentication comes before the body is read, so an unauthenticated client never reaches the
// parser. Nothing is dispatched without a principal.

import { Console } from "node:console";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import process from "node:process";

import { type Limits, resolveConfig, SUPPORTED_VERSIONS, type TransportConfig } from "./config.ts";
import { dispatch, type DispatchContext } from "./dispatch.ts";
import { isJsonContentType } from "./headers.ts";
import { JsonParseError, parseJsonStrict } from "./json.ts";
import { AUDITED_REFUSALS, audited, classify, INTERNAL_ERROR, INVALID_REQUEST, PARSE_ERROR, Refusal, type RequestId } from "./jsonrpc.ts";
import { PinnedRegistry, PinRefusedError } from "../pinning/registry.ts";
import { type Principal, readVerdict, TIMED_OUT, type Verifier, verifyWithin } from "./verifier.ts";
import { JwtVerifier, jwtVerifierFromEnv } from "../auth/verifier.ts";
import { ephemeralDigester } from "../audit/digest.ts";
import { checkRateLimit, DEFAULT_RATE_LIMIT, RateLimiter, type RateLimitSettings } from "../rate-limit/limiter.ts";
import { checkTripwire, DEFAULT_TRIPWIRE, Tripwire, type TripwireSettings } from "../tripwire/tripwire.ts";
import { type RunningApprovalListener, startApprovalListener } from "../approval/listener.ts";
import { ApprovalService } from "../approval/service.ts";
import { RefusalBursts } from "./bursts.ts";
import { applyOwn, clearTimeoutOwn, methodOf, monotonicNowOwn, setTimeoutOwn } from "../containment/own.ts";
import { type ReleaseHealth, releaseHealthBody } from "../release/start-check.ts";

export interface TransportOptions {
  config?: Parameters<typeof resolveConfig>[0];
  /** The pinned registry: the only registry the transport serves, built only from the pin gate's
   *  admission (CSR-WO-1001, N2). Anything else is refused at start. */
  registry: PinnedRegistry;
  /** Defaults to the JwtVerifier configured from AUTH_* (CSR-WO-1003); without that configuration,
   *  and a configured resource URL, the transport refuses to start. */
  verifier?: Verifier;
  /** MRTR requestState key (CLEARSEAL_REQUEST_STATE_KEY). Without it, state is refused. */
  requestStateKey?: Uint8Array;
  /** The validation pool the registry's validators run in. Once handed over, the transport owns
   *  it: close() closes it, and resolves only after its workers have exited. An open pool's worker
   *  message ports keep a process alive despite unref() (CSR-WO-1005a, from -0101's finding). */
  validationPool?: { close(): Promise<void> };
  /** The audit seam: the node's audit store behind it (CSR-WO-2002), or a stderr line by default. */
  audit?: (event: string, fields: Record<string, string | number | readonly string[]>) => void;
  /** The keyed digest of a call's arguments for the tool-call row: the audit store's digester
   *  (CSR-WO-2002 §1.2). Default: a key made for this process and never stored. */
  argumentDigest?: (args: unknown) => string;
  /** Server identity for serverInfo and /health: the package's name and version, nothing else. */
  serverInfo: { name: string; version: string };
  /** The clock, for tests. */
  now?: () => number;
  /** The per-principal rate limit (CSR-WO-2007 §1.1). A node passes the snapshot's; default
   *  DEFAULT_RATE_LIMIT. Checked at start: an invalid value refuses start. */
  rateLimit?: RateLimitSettings;
  /** The read-burst tripwire (CSR-WO-2007 §1.3). A node passes the snapshot's; default
   *  DEFAULT_TRIPWIRE. Checked at start. */
  tripwire?: TripwireSettings;
  /** The monotonic clock, in milliseconds, the rate limit and the tripwire run on (never the wall
   *  clock). Default `performance.now`. Injected by tests. */
  monotonic?: () => number;
  /** The approval backend (CSR-WO-2001). Required when a registered tool needs approval: without it
   *  the transport refuses to start (approval/RULES.md APR-14). A listener backend gets its own
   *  listener, started here on its own address and port (APR-7). */
  approval?: ApprovalService;
  /** What the node's release check verified, for /health (CSR-WO-2019 §2.4; release/RULES.md RI-22), with the node's
   *  `mode`, `release` or `development` (RI-47). A node always passes it; a transport started without a node reports
   *  neither, so a monitor that alerts on any mode but `release` alerts on that too. */
  release?: ReleaseHealth;
}

export interface RunningTransport {
  readonly port: number;
  readonly url: string;
  readonly config: TransportConfig;
  /** Requests in progress now (for tests and health). */
  inFlight(): number;
  /** The approval listener's URL, when this transport started one (CSR-WO-2001). */
  readonly approvalUrl?: string;
  /**
   * SYS-19 (CSR-WO-3004 R2-5): the node's last resort. Takes no new request, stops every handler in flight through its
   * own call's path (its row, its answer), and answers every request still open after `graceMs` with a 503 and its row.
   */
  stop(graceMs?: number): Promise<void>;
  close(): Promise<void>;
}

/** SYS-19: how long the last resort waits for the calls it stopped to be answered through their own paths. */
export const STOP_GRACE_MS = 1_000;

const JSON_TYPE = "application/json";
const PRM_PATH = "/.well-known/oauth-protected-resource";

/** An access token offered other than in the Authorization header: an `access_token` query
 *  parameter, or a form-encoded body, which is the only body RFC 6750 carries one in. */
function tokenElsewhere(target: string, contentTypes: readonly string[] | undefined): boolean {
  const q = target.indexOf("?");
  if (q !== -1 && new URLSearchParams(target.slice(q + 1)).has("access_token")) return true;
  return (contentTypes ?? []).some((c) => /^\s*application\/x-www-form-urlencoded\b/i.test(c));
}

/** Responses a verified principal stands behind: the verifier named one for the request (RL-13). */
const VERIFIED = new WeakSet<ServerResponse>();

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  sendText(res, status, body === undefined ? undefined : JSON.stringify(body), headers);
}

/** Sends `text`, already serialized JSON (or no body when undefined). */
function sendText(res: ServerResponse, status: number, text: string | undefined, headers: Record<string, string> = {}): void {
  if (res.headersSent || res.destroyed) return;
  // RL-13 (CSR-WO-2018 §1.4, the architect's ruling): a response no verified principal stands behind closes its
  // connection, so a client without a valid token cannot keep one open. A verified principal's keeps Node's default.
  if (!VERIFIED.has(res)) headers = { ...headers, Connection: "close" };
  res.writeHead(status, {
    ...(text === undefined ? {} : { "Content-Type": JSON_TYPE }),
    "Content-Length": String(text === undefined ? 0 : Buffer.byteLength(text)),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  res.end(text ?? "");
}

function refuse(res: ServerResponse, refusal: Refusal, id?: RequestId): void {
  send(res, refusal.status, refusal.body(id), { ...refusal.headers });
}

// Every HTTP-level refusal the transport sends is audited once (CHECKS.md G4, red-team F1): its one-word reason,
// and the principal once known. An event that already wrote its own line (auth-refused, verifier-timeout,
// verifier-contract, transport-error) is marked and not written again. A refusal no verified principal stands
// behind is counted into the window's unauthenticated-burst row by that reason, never a row of its own
// (CSR-WO-2018 §1.1, `bursts.ts`).
// JSON-RPC errors that dispatch returns for a well-formed request are not HTTP-level refusals here:
// their status is the era's, and their audit events are dispatch's own.
const REASONS = new WeakMap<Refusal, string>();

/** Characters JSON leaves raw that break a line, drive a terminal or reorder what a reader sees:
 *  DEL and the C1 controls (NEL, CSI, OSC among them), the line and paragraph separators, and every
 *  format character (\p{Cf}: the bidirectional embeddings, overrides, isolates and marks, the
 *  zero-width characters, the BOM). The WO's set is U+0085, U+2028, U+2029, U+202A–U+202E and
 *  U+2066–U+2069; the rest came from the adversarial pass (A2). */
const UNSAFE_IN_LOG = /[\u007f-\u009f\u2028\u2029\p{Cf}]/gu;

/** The default audit sink's line (CSR-WO-1003a §1.4): JSON, with the characters above also escaped
 *  as \uXXXX, so a principal or sink cannot split the line or disguise what it says. A custom sink
 *  receives the fields unchanged; this is rendering, not a change to the values. */
export function renderAuditLine(event: string, fields: Record<string, string | number | readonly string[]>): string {
  // Each UTF-16 unit of a match, so an astral format character is escaped as its surrogate pair.
  const escape = (text: string): string => text.replace(UNSAFE_IN_LOG, (c) => c.split("").map((u) => `\\u${u.charCodeAt(0).toString(16).padStart(4, "0")}`).join(""));
  return `[audit-seam] ${escape(JSON.stringify(event).slice(1, -1))} ${escape(JSON.stringify(fields))}`;
}

/**
 * NODE-6 (CSR-WO-3004 R1-5): the audit seam's own writer. The global console's state is shared with edition code. The
 * seam writes through a console of its own on the same stream, made when the core loads, which no edition holds: its
 * state is the seam's, and a write that fails is ignored as the global console's is.
 */
const seamConsole = new Console({ stdout: process.stderr, stderr: process.stderr });
const seamErrorOwn = methodOf<(this: Console, line: string) => void>(seamConsole, "error");

/** Writes one audit seam line to stderr through the seam's own console. */
export function writeSeamLine(line: string): void {
  applyOwn(seamErrorOwn, seamConsole, [line]);
}

/** A request's method as the audit line may carry it: a method-shaped name of at most 128
 *  characters, or a placeholder, so a client cannot write a megabyte into the log (A3). */
function loggableMethod(method: string): string {
  return /^[A-Za-z0-9_./-]{1,128}$/.test(method) ? method : "(not a method name)";
}

/** A refusal with its one-word audit reason. */
function refusal(status: number, code: number, message: string, reason: string, data?: unknown, headers: Record<string, string> = {}): Refusal {
  const r = new Refusal(status, code, message, data, headers);
  REASONS.set(r, reason);
  return r;
}


/** Does the Accept header admit application/json (SH-7; narrower than the client MUST)? */
function acceptsJson(accept: string | undefined): boolean {
  if (accept === undefined) return false;
  return accept.split(",").some((part) => {
    const [range = "", ...params] = part.trim().toLowerCase().split(";");
    const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    if (q !== undefined && Number(q.slice(2)) === 0) return false;
    return range === JSON_TYPE || range === "application/*" || range === "*/*";
  });
}

/** Reads the body under the byte cap. A declared Content-Length over the cap is refused before
 *  reading; a chunked body is cut off one byte past it. */
function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = req.headers["content-length"];
    if (declared !== undefined && Number(declared) > max) {
      reject(refusal(413, INVALID_REQUEST, `The request body exceeds ${String(max)} bytes`, "body-too-large", undefined, { Connection: "close" }));
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (chunk: Buffer): void => {
      size += chunk.length;
      if (size > max) {
        req.off("data", onData);
        req.pause();
        reject(refusal(413, INVALID_REQUEST, `The request body exceeds ${String(max)} bytes`, "body-too-large", undefined, { Connection: "close" }));
        return;
      }
      chunks.push(chunk);
    };
    req.on("data", onData);
    req.once("end", () => resolve(Buffer.concat(chunks, size)));
    req.once("error", reject);
  });
}

const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function parseBody(bytes: Buffer, limits: Limits): unknown {
  let text: string;
  try {
    text = STRICT_UTF8.decode(bytes);
  } catch {
    throw refusal(400, PARSE_ERROR, "Parse error: the body is not UTF-8", "body-not-utf8");
  }
  try {
    // CSR-WO-2016 §1.2 item 1 (APR-2): `-0` is `0` from here on, once, before validation, the approval digest and
    // every handler, so the call a handler receives is the call the grant binds. And every object's keys are in
    // canonical order (the adversarial pass, F1), so two calls one digest covers reach a handler alike.
    return parseJsonStrict(text, limits.maxJsonDepth, { unsignedZero: true, sortedKeys: true });
  } catch (err) {
    if (err instanceof JsonParseError) {
      if (err.kind === "depth") throw refusal(400, INVALID_REQUEST, `The body is nested deeper than ${String(limits.maxJsonDepth)}`, "body-depth");
      if (err.kind === "duplicate-key") throw refusal(400, PARSE_ERROR, "Parse error: duplicate object key", "duplicate-key");
      if (err.kind === "lone-surrogate") throw refusal(400, PARSE_ERROR, "Parse error: lone surrogate escape", "lone-surrogate");
      throw refusal(400, PARSE_ERROR, "Parse error", "parse-error");
    }
    throw err;
  }
}

function hostAllowed(host: string | undefined, allowed: readonly string[]): boolean {
  return host !== undefined && allowed.includes(host.toLowerCase());
}

export async function startTransport(options: TransportOptions): Promise<RunningTransport> {
  let config: TransportConfig;
  try {
    config = resolveConfig(options.config);
  } catch (err) {
    // A server refused at configuration still owns the pool it was handed (1005a adversarial F2).
    await options.validationPool?.close();
    throw err;
  }
  const { limits } = config;
  const now = options.now ?? Date.now;
  const audit = options.audit ?? ((event, fields) => writeSeamLine(renderAuditLine(event, fields)));
  // Captured once, at start, like the audit seam: arguments reach the audit only as this digest.
  const digestArgs = options.argumentDigest ?? ephemeralDigester().args;

  // CSR-WO-1001 §1.4: the pin gate's decision is read before anything binds. Only a pinned
  // registry is served; every refusal is logged once at the audit seam; under the strict default
  // any refusal stops the node here.
  const registry: unknown = options.registry;
  if (!PinnedRegistry.isGenuine(registry)) {
    await options.validationPool?.close();
    throw new TypeError("the transport serves only a PinnedRegistry, built from the pin gate's admission");
  }
  // Captured once, here, and the request path reads only these (CSR-WO-1006, adversarial A1): the
  // registry value just checked, a private copy of the state key's bytes, and a frozen copy of the
  // server identity. Replacing or mutating the caller's options object after start changes nothing
  // served or trusted.
  const servedRegistry: PinnedRegistry = registry;
  const requestStateKey: Uint8Array | undefined = options.requestStateKey === undefined ? undefined : Uint8Array.from(options.requestStateKey);
  const serverInfo: TransportOptions["serverInfo"] = Object.freeze({ ...options.serverInfo });
  const releaseHealth = options.release === undefined ? undefined : Object.freeze({ ...options.release });
  // CSR-WO-2007: both controls' settings are checked before anything binds (RL-9, TW-10).
  let rateSettings: Readonly<Required<RateLimitSettings>>;
  let tripSettings: Readonly<TripwireSettings>;
  let readOnly: ReadonlySet<string>;
  try {
    rateSettings = checkRateLimit(options.rateLimit ?? DEFAULT_RATE_LIMIT);
    tripSettings = checkTripwire(options.tripwire ?? DEFAULT_TRIPWIRE);
    // The tools the tripwire counts: the admitted tools whose pinned capability class is read_only,
    // read once from the registry's own frozen snapshot (the class the gate hashed). reachTargets is
    // the registry's one public accessor for the class; the placeholder corpus is never run.
    readOnly = new Set(
      registry
        .reachTargets(Object.fromEntries(registry.list().map((t) => [t.definition.name, [{}]])))
        .filter((t) => t.capabilityClass === "read_only")
        .map((t) => t.name),
    );
    // APR-14: a tool that needs approval is never served without a gate behind it.
    const needing = registry.list().filter((t) => t.approval !== undefined).map((t) => t.definition.name);
    if (needing.length > 0 && options.approval === undefined) throw new Error(`the tools ${needing.join(", ")} need approval and no approval backend was given: the node does not start without one (approval/RULES.md APR-14)`);
    // Review L1: only the core's own service, never an object that merely has a gate.
    if (options.approval !== undefined && !ApprovalService.isGenuine(options.approval)) throw new TypeError("the transport takes only an ApprovalService the core constructed (approval/RULES.md APR-14)");
    // APR-20: calls waiting for a decision hold in-flight slots, so they may hold at most half of them.
    const waits = options.approval?.settings;
    if (waits !== undefined && waits.waitSeconds > 0 && waits.maxWaiting * 2 > limits.maxInFlight) throw new Error(`APPROVAL_MAX_WAITING (${String(waits.maxWaiting)}) must be at most half the in-flight cap (${String(limits.maxInFlight)}) when APPROVAL_WAIT_SECONDS is set: waiting calls must never hold the slots other calls need (approval/RULES.md APR-20)`);
    // RL-10 (CSR-WO-2017 §1.2).
    const perPrincipal = rateSettings.maxInFlightPerPrincipal;
    if (options.rateLimit?.maxInFlightPerPrincipal !== undefined && perPrincipal * 2 > limits.maxInFlight) throw new Error(`RATE_LIMIT_MAX_IN_FLIGHT_PER_PRINCIPAL (${String(perPrincipal)}) must be at most half the in-flight cap (${String(limits.maxInFlight)}): one principal never holds every slot (rate-limit/RULES.md RL-10)`);
    if (waits !== undefined && waits.waitSeconds > 0 && waits.maxWaitingPerPrincipal >= perPrincipal) throw new Error(`APPROVAL_MAX_WAITING_PER_PRINCIPAL (${String(waits.maxWaitingPerPrincipal)}) must be less than RATE_LIMIT_MAX_IN_FLIGHT_PER_PRINCIPAL (${String(perPrincipal)}) when APPROVAL_WAIT_SECONDS is set: a principal's waiting calls never take its last slot (rate-limit/RULES.md RL-10)`);
  } catch (err) {
    await options.validationPool?.close();
    throw err;
  }
  // Monotonic, never the wall clock (RL-6, TW-7).
  const monotonic = options.monotonic ?? monotonicNowOwn;
  const limiter = new RateLimiter(rateSettings, monotonic);
  // CSR-WO-2018 §1.1 (RL-1, RL-11, RL-12, G4): the request path's rows go through `bursts.audit`. A row with no
  // principal is counted into the window's unauthenticated-burst row by its reason; a row for a principal first
  // writes the principal's counted rate-limited refusals, so the log keeps their order.
  const bursts = new RefusalBursts({ onEvent: audit, clock: monotonic, cap: rateSettings.maxPrincipals });
  // At a table's cap, one principal-state-full row per episode: a newcomer is served untracked by the
  // limiter, or not counted by the tripwire, and the operator should know (RL-8, TW-9).
  const full = { rate: false, trip: false };
  const tripwire = new Tripwire(tripSettings, monotonic, (principal, count, windowSeconds) => {
    bursts.audit("tripwire-read-burst", { principal, count, windowS: windowSeconds });
  });
  const { pinning } = registry;
  // A tool's row is unchanged. A resource, template or prompt is named by a kind token and its pinned
  // identity in `entry`, a config-kind field, so the store names it bare (R4).
  for (const r of pinning.refused) audit("pin-refused", { ...(r.kind === undefined ? { tool: r.name } : { kind: r.kind.replace(/ /g, "-"), entry: r.name }), reason: r.reason, ...(r.rule === undefined ? {} : { rule: r.rule }) });
  if (pinning.refused.length > 0) {
    if (pinning.strict) {
      await options.validationPool?.close();
      throw new PinRefusedError(pinning.refused);
    }
    audit("pin-non-strict", { admitted: pinning.admitted, refused: pinning.refused.length });
  }
  let verifier: Verifier;
  try {
    // A fallback for a direct caller that configures no verifier (the core's own transport tests). A node
  // never reaches it: startNode passes the verifier from the settings snapshot, built before any edition
  // code ran (CSR-WO-1007b §1.2), and test/node/cli.test.ts names this read in its inventory.
  verifier = options.verifier ?? jwtVerifierFromEnv();
    // G1: with the core's verifier, the resource URL comes from configuration, never inferred.
    if (verifier instanceof JwtVerifier && config.resourceUrl === "") throw new Error("the resource URL is not configured: the node does not start without it");
  } catch (err) {
    await options.validationPool?.close();
    throw err;
  }
  const issuers: readonly string[] = verifier instanceof JwtVerifier ? [verifier.issuer] : config.authorizationServers;
  // A legitimate configuration (an audience identifier rather than a URL), but said at start.
  if (verifier instanceof JwtVerifier && verifier.audience !== config.resourceUrl) audit("auth-audience-differs", { audience: verifier.audience, resource: config.resourceUrl });
  let inFlight = 0;
  // SYS-19 (CSR-WO-3004 R2-5): the node's last resort has run; each handler in flight's stop; each request still open.
  let stopping = false;
  // SYS-19 (CSR-WO-3004 R3, F24): no call runs before the transport is started; the node's last resort is bound to the
  // running node only then, so a failure in between has no call in flight to answer.
  let started = false;
  const stops = new Set<() => void>();
  const open = new Map<ServerResponse, { principal: () => string | undefined; closed: Promise<void> }>();
  // RL-10: each principal's own requests in flight; an entry lives only while its count is above zero.
  const heldBy = new Map<string, number>();
  // Filled once the port is known (port 0 binds an ephemeral one).
  let allowedHosts: string[] = [];
  let allowedOrigins: string[] = [];
  let resourceUrl = "";

  // RFC 9728 §3.1: the metadata for a resource at a path lives at the well-known path plus that path.
  const challenge = (): Record<string, string> => ({ "WWW-Authenticate": `Bearer resource_metadata="${new URL(resourceUrl).origin}${PRM_PATH}${config.endpointPath}"` });

  /** Runs the verifier under its deadline. Dispatch needs ok === true and a non-empty principal
   *  id; anything else never dispatches (F4). */
  const authenticate = async (req: IncomingMessage): Promise<Principal> => {
    // R2, R3, CSR-WO-3004 item 7: adopted, under the verifier's deadline captured at load, through the helper the
    // delegated approver's verifier shares (verifyWithin). A throw, a rejection or a throwing then is the verifier
    // breaking its contract: refused, as its own row.
    let answered: unknown;
    try {
      answered = await verifyWithin(verifier, req.headers, limits.verifierTimeoutMs);
    } catch {
      bursts.audit("verifier-contract", { reason: "verifier-threw" });
      throw audited(new Refusal(500, INTERNAL_ERROR, "Internal error"));
    }
    if (answered === TIMED_OUT) {
      bursts.audit("verifier-timeout", { limitMs: limits.verifierTimeoutMs });
      throw audited(new Refusal(503, INTERNAL_ERROR, "Authentication is unavailable; retry later", undefined, { "Retry-After": "1" }));
    }
    // R4: the answer read once (readVerdict). One that is no verdict, cannot be read, or says ok without a principal
    // breaks the contract: its own reason, 500, never a transport-error.
    const verdict = readVerdict(answered);
    if (verdict.kind === "contract") {
      bursts.audit("verifier-contract", { reason: verdict.reason });
      throw audited(new Refusal(500, INTERNAL_ERROR, "Internal error"));
    }
    if (verdict.kind === "principal") return verdict.principal;
    // The key set is unreachable: no judgement on the token. 503 with Retry-After, no challenge, so
    // a correct client keeps its token and retries (CSR-WO-1003a §1.1).
    if (verdict.unavailable) {
      const after = Number(verdict.retryAfterS);
      const retryAfter = String(Number.isFinite(after) ? Math.min(3600, Math.max(1, Math.ceil(after))) : 1);
      bursts.audit("auth-unavailable", { reason: verdict.reason ?? "unavailable", retryAfterS: Number(retryAfter) });
      throw audited(new Refusal(503, INTERNAL_ERROR, "Authentication is unavailable; retry later", undefined, { "Retry-After": retryAfter }));
    }
    bursts.audit("auth-refused", { reason: verdict.reason ?? "refused" });
    const header = challenge();
    if (verdict.error !== undefined) header["WWW-Authenticate"] = `${header["WWW-Authenticate"] ?? ""}, error="${verdict.error}"`;
    // RFC 6750: a malformed request is 400, a missing or failed token 401; both carry the challenge.
    if (verdict.error === "invalid_request") throw audited(new Refusal(400, INVALID_REQUEST, "Bad Request", undefined, header));
    throw audited(new Refusal(401, INVALID_REQUEST, "Unauthorized", undefined, header));
  };

  /** A refusal sent before the pipeline's try block: audited here, then sent with no body. */
  const refuseEarly = (res: ServerResponse, status: number, reason: string, headers: Record<string, string> = {}): void => {
    bursts.audit("http-refused", { status, reason });
    send(res, status, undefined, headers);
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    // 1. route, on the raw request target: no dot-segment or percent normalization (F14), and
    //    only origin-form ("/..."), so the Host check always sees the authority used (F9).
    const target = req.url ?? "";
    if (!target.startsWith("/")) {
      refuseEarly(res, 400, "request-target");
      return;
    }
    const path = target.split("?", 1)[0] ?? "";
    const isEndpoint = path === config.endpointPath;
    const isHealth = path === "/health";
    const isPrm = path === PRM_PATH || path === `${PRM_PATH}${config.endpointPath}`;
    if (!isEndpoint && !isHealth && !isPrm) {
      refuseEarly(res, 404, "not-found");
      return;
    }

    // Host exactly once (RFC 9112 §3.2) and allowed; Origin, when present, allowed (SH-2…SH-4).
    // On every route, /health and the metadata document included (F16).
    const hosts = req.headersDistinct.host ?? [];
    if (hosts.length !== 1) {
      refuseEarly(res, 400, "host-count");
      return;
    }
    const origins = req.headersDistinct.origin;
    const hostOk = hostAllowed(hosts[0], allowedHosts);
    const originOk = origins === undefined || (origins.length === 1 && allowedOrigins.includes((origins[0] ?? "").toLowerCase()));

    if (isHealth || isPrm) {
      if (req.method !== "GET") {
        refuseEarly(res, 405, "method", { Allow: "GET" });
        return;
      }
      if (!hostOk || !originOk) {
        refuseEarly(res, 403, hostOk ? "origin-not-allowed" : "host-not-allowed");
        return;
      }
      // The pinned counts only: the refused tools' names are in the start-up log, never here.
      if (isHealth) send(res, 200, { status: "ok", version: serverInfo.version, protocolVersions: [...SUPPORTED_VERSIONS], pinned: { admitted: pinning.admitted, refused: pinning.refused.length }, ...(releaseHealth === undefined ? {} : { mode: releaseHealth.integrity === "verified" ? "release" : "development", release: releaseHealthBody(releaseHealth, now()) }) });
      else send(res, 200, { resource: resourceUrl, authorization_servers: [...issuers], bearer_methods_supported: ["header"], scopes_supported: [] });
      return;
    }

    // 2. method
    if (req.method !== "POST") {
      refuseEarly(res, 405, "method", { Allow: "POST" });
      return;
    }

    // SYS-19: after the node's last resort, nothing new is taken. belt-and-suspenders: the stop closes the listener first,
    // so only a request on a connection already open reaches here; the grace below would answer it too.
    if (stopping) {
      refuseEarly(res, 503, "node-stopping", { "Retry-After": "1" });
      return;
    }
    if (!started) {
      refuseEarly(res, 503, "node-starting", { "Retry-After": "1" });
      return;
    }
    const aborter = new AbortController();
    // The in-flight slot is taken after authentication (F1) and held until the response has closed
    // AND any handler it started has settled, so a timed-out or abandoned handler still counts (F3).
    let slotHeld = false;
    let responseClosed = false;
    let handlerSettled = true;
    // Known once authenticated, so a transport-level error after that names the caller too.
    let principalId: string | undefined;
    const release = (): void => {
      if (slotHeld && responseClosed && handlerSettled) {
        slotHeld = false;
        inFlight--;
        const id = principalId ?? "";
        const mine = (heldBy.get(id) ?? 1) - 1;
        if (mine > 0) heldBy.set(id, mine);
        else heldBy.delete(id);
      }
    };
    open.set(res, { principal: () => principalId, closed: new Promise<void>((resolve) => res.once("close", () => resolve())) });
    res.once("close", () => {
      open.delete(res);
      responseClosed = true;
      if (!res.writableFinished) aborter.abort(new Error("client disconnected"));
      release();
    });

    try {
      // 3. Host, Origin
      if (!hostOk) throw refusal(403, INVALID_REQUEST, "Forbidden: Host is not allowed", "host-not-allowed");
      if (!originOk) throw refusal(403, INVALID_REQUEST, "Forbidden: Origin is not allowed", "origin-not-allowed");

      // 4. auth: one Authorization header at most, then the verifier (F10).
      if ((req.headersDistinct.authorization?.length ?? 0) > 1) throw refusal(400, INVALID_REQUEST, "Authorization is sent more than once", "duplicate-authorization");
      // RFC 6750: the token travels in the header only here. One offered in the query or a form
      // body as well is a second method, a malformed request, and it is never read.
      if (tokenElsewhere(target, req.headersDistinct["content-type"])) {
        bursts.audit("auth-refused", { reason: "token-elsewhere" });
        throw audited(new Refusal(400, INVALID_REQUEST, "The access token is accepted in the Authorization header only", undefined, { "WWW-Authenticate": `${challenge()["WWW-Authenticate"] ?? ""}, error="invalid_request"` }));
      }
      const principal = await authenticate(req);
      principalId = principal.id;
      VERIFIED.add(res);

      // 4a. rate: every authenticated request takes a token, whatever it is, before a capacity slot
      //     is taken or the body is read (RL-5). Over budget: 429 with Retry-After, and the window's first
      //     refusal is a rate-limited row; the rest are counted into its rate-limited-burst row (RL-1, RL-11).
      const taken = limiter.take(principal.id);
      if (!taken.ok) {
        if (bursts.limited(principal.id, "budget")) bursts.audit("rate-limited", { principal: principal.id, retryAfterS: taken.retryAfterS });
        throw audited(new Refusal(429, INVALID_REQUEST, `Too Many Requests: this principal is over its request budget; retry after ${String(taken.retryAfterS)} s`, { retryAfterS: taken.retryAfterS }, { "Retry-After": String(taken.retryAfterS) }));
      }
      if (taken.untracked) {
        if (!full.rate) {
          full.rate = true;
          bursts.audit("principal-state-full", { principal: principal.id, control: "rate-limit", cap: rateSettings.maxPrincipals });
        }
      } else if (limiter.size < rateSettings.maxPrincipals) full.rate = false;

      // 5. capacity
      if (inFlight >= limits.maxInFlight) throw refusal(503, INTERNAL_ERROR, "The server is at capacity; retry later", "capacity", undefined, { "Retry-After": "1" });
      // 5a. the principal's own share (RL-10): over it, answered as the rate limit answers, and nobody else is.
      const mine = heldBy.get(principal.id) ?? 0;
      if (mine >= rateSettings.maxInFlightPerPrincipal) {
        if (bursts.limited(principal.id, "in-flight")) bursts.audit("rate-limited", { principal: principal.id, retryAfterS: 1, control: "in-flight" });
        throw audited(new Refusal(429, INVALID_REQUEST, `Too Many Requests: this principal has ${String(mine)} requests in flight; retry after 1 s`, { retryAfterS: 1 }, { "Retry-After": "1" }));
      }
      inFlight++;
      heldBy.set(principal.id, mine + 1);
      slotHeld = true;
      if (responseClosed) release();
      // RL-11: admitted. The principal's counted refusals are written now, before any row this request causes, the
      // approval and window rows it causes outside this seam included.
      bursts.before(principal.id);

      // 6. Accept, Content-Type, codings (F10, F11)
      if (!acceptsJson(req.headers.accept)) throw refusal(406, INVALID_REQUEST, "Not Acceptable: this server responds with application/json", "not-acceptable");
      const contentTypes = req.headersDistinct["content-type"] ?? [];
      if (contentTypes.length !== 1 || !isJsonContentType(contentTypes[0])) throw refusal(415, INVALID_REQUEST, "Unsupported Media Type: send application/json", "content-type");
      const coding = req.headers["content-encoding"];
      if (coding !== undefined && coding.trim().toLowerCase() !== "identity") throw refusal(415, INVALID_REQUEST, "Unsupported Media Type: content codings are not accepted", "content-coding");
      const te = req.headers["transfer-encoding"];
      if (te !== undefined && te.trim().toLowerCase() !== "chunked") throw refusal(400, INVALID_REQUEST, "Only the chunked transfer coding is accepted", "transfer-coding", undefined, { Connection: "close" });

      // 7. body; 8. framing
      const parsed = parseBody(await readBody(req, limits.maxBodyBytes), limits);
      let classified: ReturnType<typeof classify>;
      try {
        classified = classify(parsed);
      } catch (err) {
        if (err instanceof Refusal) REASONS.set(err, "framing");
        throw err;
      }

      // 9, 10: era, headers, dispatch
      const ctx: DispatchContext = {
        headers: req.headersDistinct,
        principal,
        registry: servedRegistry,
        limits,
        config,
        serverInfo,
        requestStateKey,
        signal: aborter.signal,
        now,
        // Every call-scoped event carries the caller (CSR-WO-1003 §1.7). A use of a call's cage after the call
        // settled is not call-scoped: it is the node's (auditNode, SYS-14).
        audit: (event, fields) => {
          bursts.audit(event, { ...fields, principal: principal.id });
        },
        // The node's row (SYS-14): straight to the writer, since bursts would count a row without a principal as an
        // unverified refusal.
        auditNode: (event, fields) => {
          audit(event, fields);
        },
        digestArgs,
        // The tripwire (TW-1, TW-6): counted synchronously, and nothing it does, its audit write
        // included, can refuse, delay or alter the call.
        toolNamed: (tool) => {
          if (tool !== undefined && !readOnly.has(tool)) return;
          try {
            if (tripwire.observe(principal.id)) {
              if (!full.trip) {
                full.trip = true;
                bursts.audit("principal-state-full", { principal: principal.id, control: "tripwire", cap: tripSettings.maxPrincipals });
              }
            } else if (tripwire.size < tripSettings.maxPrincipals) full.trip = false;
          } catch {
            // The call goes on exactly as it would without the tripwire.
          }
        },
        ...(options.approval === undefined ? {} : { approval: options.approval }),
        onStop: (stop) => {
          stops.add(stop);
          return () => {
            stops.delete(stop);
          };
        },
        stopping: () => stopping,
        trackHandler: (running) => {
          handlerSettled = false;
          const settled = (): void => {
            handlerSettled = true;
            release();
          };
          running.then(settled, settled);
        },
      };
      const outcome = await dispatch(classified, ctx);
      // SYS-19: a request the last resort already answered has its row; nothing more is written or sent for it.
      // belt-and-suspenders: with these two checks gone a second answer throws inside the stopped node, which has
      // already answered and recorded the request.
      if (res.headersSent) return;
      if (outcome.kind === "accepted") send(res, 202, undefined);
      else if (outcome.kind === "refused") {
        // One line per JSON-RPC error, unless dispatch already wrote a specific one (§1.7).
        if (!AUDITED_REFUSALS.has(outcome.refusal)) bursts.audit("rpc-refused", { code: outcome.refusal.code, method: loggableMethod(classified.message.method), principal: principal.id });
        refuse(res, outcome.refusal, outcome.id);
      }
      // belt-and-suspenders: SYS-17, the bytes dispatch measured against the cap. The result was read once into data no
      // handler holds (dispatch.ts readOnce), so serializing the body again would give the same bytes; this keeps the cap
      // and the reply on one serialization whatever the body comes to hold.
      else sendText(res, 200, outcome.json);
    } catch (err) {
      if (res.headersSent) return;
      if (err instanceof Refusal) {
        if (!AUDITED_REFUSALS.has(err)) bursts.audit("http-refused", { status: err.status, reason: REASONS.get(err) ?? "refused", ...(principalId === undefined ? {} : { principal: principalId }) });
        refuse(res, err);
      } else {
        bursts.audit("transport-error", { reason: err instanceof Error ? err.name : "unknown", ...(principalId === undefined ? {} : { principal: principalId }) });
        refuse(res, new Refusal(500, INTERNAL_ERROR, "Internal error"));
      }
    }
  };

  // CSR-WO-1005c: Node checks requestTimeout only on its connection sweep (30 s by default), so a stalled
  // request ended 30-60 s in. Swept every min(setting, 1 s), at least every 100 ms: 0.02 % of a core at 200 connections.
  const server: Server = createServer({ requestTimeout: limits.requestTimeoutMs, connectionsCheckingInterval: Math.max(100, Math.min(limits.requestTimeoutMs, 1_000)) }, (req, res) => {
    handle(req, res).catch(() => {
      bursts.audit("transport-error", { reason: "unhandled" });
      if (!res.headersSent) send(res, 500, undefined);
    });
  });

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.port, config.host, () => {
        server.off("error", reject);
        resolve();
      });
    });
  } catch (err) {
    // A server that never started still owns its pool.
    await options.validationPool?.close();
    throw err;
  }
  const { port } = server.address() as AddressInfo;
  // APR-7: the approval routes live on their own listener, never this one.
  let approvalListener: RunningApprovalListener | undefined;
  if (options.approval?.listens === true) {
    try {
      approvalListener = await startApprovalListener(options.approval, { host: config.host, port });
    } catch (err) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      await options.validationPool?.close();
      throw err;
    }
  }
  const authority = `${config.host.includes(":") ? `[${config.host}]` : config.host}:${String(port)}`;
  allowedHosts = (config.allowedHosts.length > 0 ? config.allowedHosts : [authority, `localhost:${String(port)}`]).map((h) => h.toLowerCase());
  allowedOrigins = (config.allowedOrigins.length > 0 ? config.allowedOrigins : [`http://${authority}`, `http://localhost:${String(port)}`]).map((o) => o.toLowerCase());
  resourceUrl = config.resourceUrl !== "" ? config.resourceUrl : `http://${authority}${config.endpointPath}`;

  started = true;
  // Frozen, so `config` here stays the frozen config the node runs on (CSR-WO-1006a).
  return Object.freeze({
    port,
    url: `http://${authority}${config.endpointPath}`,
    config,
    inFlight: () => inFlight,
    ...(approvalListener === undefined ? {} : { approvalUrl: approvalListener.url }),
    stop: async (graceMs = STOP_GRACE_MS) => {
      stopping = true;
      server.close();
      for (const stop of [...stops]) stop();
      const pending = [...open.values()].map((o) => o.closed);
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([Promise.all(pending), new Promise<void>((resolve) => (timer = setTimeoutOwn(resolve, graceMs)))]);
      clearTimeoutOwn(timer);
      // A request still open after the grace (its handler not yet started, or one that did not stop) is answered here,
      // with its row.
      for (const [res, o] of [...open]) {
        if (res.headersSent) continue;
        const principal = o.principal();
        bursts.audit("http-refused", { status: 503, reason: "node-stopping", ...(principal === undefined ? {} : { principal }) });
        send(res, 503, undefined, { "Retry-After": "1" });
      }
      bursts.flush();
    },
    close: async () => {
      await approvalListener?.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      // The open windows' rows, before the node closes its store (RL-11).
      bursts.flush();
      await options.validationPool?.close();
    },
  });
}
