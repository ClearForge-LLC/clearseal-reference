// Transport configuration. Every limit the architecture requires (§5, *Transport hardening* and
// *Runtime validation and output caps*) is here by name, with its default. Nothing is inherited
// from a library default. Configuration is validated at startup: an invalid value refuses to
// start rather than running with a guess (N4).

/** The protocol revisions the transport serves, newest first. Asserted by a test from what
 *  `server/discover` actually answers (WO §1.13), never only from this constant. */
export const MODERN_VERSION = "2026-07-28";
export const LEGACY_VERSION = "2025-11-25";
export const SUPPORTED_VERSIONS: readonly string[] = Object.freeze([MODERN_VERSION, LEGACY_VERSION]);

/** The legacy (`initialize`) path is marked for removal at the end of the protocol's deprecation
 *  window. The specification's deprecated-features registry gives no date for `2025-11-25`; this
 *  one was set by CSR-WO-1005 for the architect to confirm (SPEC-MAP D-5). A test fails from this
 *  date, so the path cannot be forgotten. */
export const LEGACY_PATH_REVIEW_BY = "2027-07-28";

export interface Limits {
  /** Request body cap in bytes. Default 1 MiB. Over → 413. */
  maxBodyBytes: number;
  /** Nesting depth of the parsed body. Default 64. Over → 400. */
  maxJsonDepth: number;
  /** Requests being handled at once. Default 32. Over → 503 with Retry-After. */
  maxInFlight: number;
  /** Open connections at once (CSR-WO-2018 §1.4): Node's `server.maxConnections`. Derived from the in-flight cap
   *  when not given: CONNECTIONS_PER_SLOT × maxInFlight (128 by default); at least twice maxInFlight. Over → the
   *  new connection is closed at once, unanswered, and counted (rate-limit/RULES.md RL-11, `max-connections`). */
  maxConnections: number;
  /** Per-call handler time. Default 30 s. Over → the call ends with a JSON-RPC error. */
  handlerTimeoutMs: number;
  /** Serialized result cap in bytes. Default 256 KiB. Over → the result is not sent. */
  maxResultBytes: number;
  /** A tool's inputSchema: nesting depth and total subschema count, checked at registration. */
  maxSchemaDepth: number;
  maxSchemaNodes: number;
  /** Lifetime of a sealed MRTR requestState. Default 10 min. */
  requestStateTtlMs: number;
  /** Argument validation runs in worker threads under this deadline (F2). Default 2 s, 2 workers. */
  validationTimeoutMs: number;
  validationWorkers: number;
  /** The verifier must answer within this time, or the request is refused 503 (F5). Default 5 s. */
  verifierTimeoutMs: number;
  /** Node's per-request receive deadline (headers and body), replacing its 300 s default. Default 30 s. */
  requestTimeoutMs: number;
  /** One prompts/get argument value, in UTF-8 bytes (CSR-WO-2009 §1.8). Default 4,096. Over → -32602. */
  maxPromptArgumentBytes: number;
}

/** Connections per in-flight slot, for the derived connection bound (CSR-WO-2018 §1.4): each slot's request, plus
 *  room for as many refused or idle keep-alive connections again, twice over. Measured: the most connections an
 *  honest client in the suite and the tour holds at once is 20. */
export const CONNECTIONS_PER_SLOT = 4;

export const DEFAULT_LIMITS: Readonly<Limits> = Object.freeze({
  maxBodyBytes: 1024 * 1024,
  maxJsonDepth: 64,
  maxInFlight: 32,
  maxConnections: CONNECTIONS_PER_SLOT * 32,
  handlerTimeoutMs: 30_000,
  maxResultBytes: 256 * 1024,
  maxSchemaDepth: 32,
  maxSchemaNodes: 2_000,
  requestStateTtlMs: 10 * 60_000,
  validationTimeoutMs: 2_000,
  validationWorkers: 2,
  verifierTimeoutMs: 5_000,
  requestTimeoutMs: 30_000,
  maxPromptArgumentBytes: 4_096,
});

export interface TransportConfig {
  /** The MCP endpoint path. Default "/mcp". */
  endpointPath: string;
  /** Bind address. Default loopback. */
  host: string;
  /** Port; 0 picks a free one. */
  port: number;
  /** `Host` header values accepted (host[:port], compared case-insensitively). Loopback by default,
   *  derived from the bound port when left empty. */
  allowedHosts: readonly string[];
  /** `Origin` values accepted when the header is present. Loopback by default, derived from the
   *  bound port when left empty. */
  allowedOrigins: readonly string[];
  /** The protected-resource identifier advertised in the 401 challenge and the RFC 9728 document.
   *  Derived from the bound address when left empty. */
  resourceUrl: string;
  /** Authorization servers listed in the RFC 9728 document (-1003 fills this). */
  authorizationServers: readonly string[];
  /** `server/discover` `instructions`. */
  instructions: string;
  /** Caching hints (CA-1): server/discover and tools/list. */
  discoverTtlMs: number;
  toolsListTtlMs: number;
  /** Caching hints on resources/list, resources/templates/list and prompts/list (CSR-WO-2009 §1.6), and
   *  on resources/read, which the caching page also lists (CA-1). */
  resourcesListTtlMs: number;
  resourceTemplatesListTtlMs: number;
  promptsListTtlMs: number;
  resourcesReadTtlMs: number;
  limits: Limits;
}

export const DEFAULT_CONFIG: Readonly<TransportConfig> = Object.freeze({
  endpointPath: "/mcp",
  host: "127.0.0.1",
  port: 0,
  allowedHosts: Object.freeze([]),
  allowedOrigins: Object.freeze([]),
  resourceUrl: "",
  authorizationServers: Object.freeze([]),
  instructions: "A ClearSeal reference node. Tools are pinned before they are listed.",
  discoverTtlMs: 60_000,
  toolsListTtlMs: 60_000,
  resourcesListTtlMs: 60_000,
  resourceTemplatesListTtlMs: 60_000,
  promptsListTtlMs: 60_000,
  resourcesReadTtlMs: 60_000,
  limits: DEFAULT_LIMITS,
});

export class ConfigError extends Error {
  override name = "ConfigError";
}

/** Merges and validates. Throws ConfigError on any value that is not what its name says. */
export function resolveConfig(partial: Partial<Omit<TransportConfig, "limits">> & { limits?: Partial<Limits> } = {}): TransportConfig {
  // A snapshot of plain data, not the caller's objects: a value that cannot be cloned (a function, a
  // toJSON method) refuses the start, and nothing the caller still holds is shared with the node.
  let config: TransportConfig;
  try {
    const inFlight = partial.limits?.maxInFlight ?? DEFAULT_LIMITS.maxInFlight;
    config = structuredClone({ ...DEFAULT_CONFIG, ...partial, limits: { ...DEFAULT_LIMITS, maxConnections: CONNECTIONS_PER_SLOT * inFlight, ...partial.limits } });
  } catch {
    throw new ConfigError("the configuration must be plain data");
  }
  const positive = (name: string, v: number): void => {
    if (!Number.isSafeInteger(v) || v <= 0) throw new ConfigError(`${name} must be a positive integer`);
  };
  for (const [name, v] of Object.entries(config.limits)) positive(`limits.${name}`, v as number);
  // CSR-WO-2018 §1.4: a full node's in-flight slots, and as many connections again to answer its 503s and 429s.
  if (config.limits.maxConnections < 2 * config.limits.maxInFlight) throw new ConfigError(`limits.maxConnections (${String(config.limits.maxConnections)}) must be at least twice limits.maxInFlight (${String(config.limits.maxInFlight)})`);
  for (const name of ["discoverTtlMs", "toolsListTtlMs", "resourcesListTtlMs", "resourceTemplatesListTtlMs", "promptsListTtlMs", "resourcesReadTtlMs"] as const) {
    if (!Number.isSafeInteger(config[name]) || config[name] < 0) throw new ConfigError(`${name} must be an integer >= 0`);
  }
  if (!config.endpointPath.startsWith("/") || config.endpointPath.includes("?")) throw new ConfigError("endpointPath must be an absolute path");
  if (!Number.isSafeInteger(config.port) || config.port < 0 || config.port > 65535) throw new ConfigError("port must be 0–65535");
  // Deeply frozen: the running node's config, limits and every nested value included, cannot change
  // after start (CSR-WO-1006a, -1006 A7; adversarial C5).
  return deepFreeze(config);
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value;
  for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<PropertyKey, unknown>)[key]);
  return Object.freeze(value);
}
