// CSR-WO-6000 T1 and T7: the stock MCP client (this spike's pinned @modelcontextprotocol/client: its own Client,
// transport and OAuth flow) led by the node's 401 and protected-resource metadata through the issuer to a tool call
// that succeeds, then across a signing-key rotation where the issuer allows one, or a refresh where it does not.
// A spike: no package imports this. The client reaches two parties only, the node and the issuer, and the node binds
// 127.0.0.1.
//
// The node is the core's own transport (transport/server.ts) and verifier (auth/verifier.ts), unchanged, serving one
// tool that answers with the caller's principal. Its resource and audience is SPIKE_RESOURCE when set: an https name
// the spike resolves itself, to a TLS front on 127.0.0.1 with a certificate from the throwaway CA (SPIKE_TLS_*), never
// through the system resolver. Otherwise it is http://127.0.0.1:<SPIKE_NODE_PORT>/mcp. The client registers itself by
// whatever the issuer's metadata offers (RFC 7591 registration, or a client ID metadata document), never a client
// made by hand.
//
// The user's browser is the one step a stock client hands to its host: SPIKE_BROWSER names a program, outside the
// repository, that reads the authorization URL on stdin, signs the test user in, and prints the URL the issuer
// redirected to. Between the first call and the rotation the spike prints {"need":"rotate"} and waits for a line on
// stdin, while its driver rotates the issuer's signing key; with SPIKE_ROTATE=0 it refreshes instead, without waiting.
//
// Output: one JSON line a step, with names, shapes, counts and booleans only. Never a token, a code, a claim's value,
// a client id or a key.
//
// Environment: as loopback-jwks.ts, and SPIKE_NODE_PORT, SPIKE_BROWSER, and optionally SPIKE_RESOURCE, SPIKE_REDIRECT
// (the client's loopback redirect URI) and SPIKE_ROTATE.

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { request } from "node:https";
import { connect, type AddressInfo } from "node:net";
import process from "node:process";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { createServer as createTlsServer } from "node:tls";
import { JwtVerifier } from "../../packages/core/src/auth/verifier.ts";
import { recordingCageFactory } from "../../packages/core/src/containment/cage.ts";
import type { PinnableTool } from "../../packages/core/src/pinning/manifest.ts";
import { DEFAULT_LIMITS } from "../../packages/core/src/transport/config.ts";
import { compileSchema } from "../../packages/core/src/transport/schema.ts";
import { startTransport } from "../../packages/core/src/transport/server.ts";
import { pinForTest } from "../../packages/core/test/fixtures/pin.ts";
import { tag } from "../../packages/core/test/fixtures/tools.ts";
import { env, jwtPart, startLoopbackJwks, subjectOf } from "./loopback-jwks.ts";

/** The slice of the client this spike uses, declared here, as spikes/2010-interop does: the spike is not a workspace,
 *  so the repository's lint runs without its node_modules and cannot resolve the client's own types. The specifier is
 *  a literal: a computed one is a load the core's one-door test must list. */
type OAuthTokens = { access_token: string; refresh_token?: string };
type FetchFn = (input: string | URL, init?: RequestInit) => Promise<Response>;
interface ClientLike {
  connect(transport: unknown): Promise<void>;
  close(): Promise<void>;
  listTools(): Promise<{ tools: { name: string }[] }>;
  callTool(params: { name: string; arguments: Record<string, unknown> }): Promise<{ content: unknown; isError?: boolean }>;
}
interface TransportLike { finishAuth(callbackParams: URLSearchParams): Promise<void> }
type Sdk = {
  Client: new (info: { name: string; version: string }) => ClientLike;
  StreamableHTTPClientTransport: new (url: URL, options: { authProvider: unknown; fetch: FetchFn }) => TransportLike;
  UnauthorizedError: abstract new (...args: never[]) => Error;
  auth: (provider: unknown, options: { serverUrl: string; fetchFn: FetchFn }) => Promise<string>;
};
const { auth, Client, StreamableHTTPClientTransport, UnauthorizedError } = (await import("@modelcontextprotocol/client")) as Sdk;

const say = (step: string, facts: Record<string, unknown>): void => { process.stdout.write(`${JSON.stringify({ step, ...facts })}\n`); };

const keys = await startLoopbackJwks();
const port = Number(env("SPIKE_NODE_PORT"));
const named = process.env["SPIKE_RESOURCE"] ?? "";
const resource = named !== "" ? named : `http://127.0.0.1:${String(port)}/mcp`;
const nodeHost = new URL(resource).host;
const issuerOrigin = new URL(keys.issuer).origin;

// The node.
const whoami: PinnableTool = {
  name: "whoami",
  description: "Answers with the caller's principal id.",
  inputSchema: { type: "object" },
  capability: tag("whoami"),
  handler: (_args, ctx) => Promise.resolve({ content: [{ type: "text", text: ctx.principal.id }] }),
};
const audits: string[] = [];
const node = await startTransport({
  registry: pinForTest([whoami], compileSchema, DEFAULT_LIMITS, true, { cageFor: (d, p) => recordingCageFactory(d, p) }),
  serverInfo: { name: "spike-node", version: "0" },
  config: { host: "127.0.0.1", port, resourceUrl: resource, ...(named !== "" ? { allowedHosts: [nodeHost] } : {}) },
  verifier: new JwtVerifier({ issuer: keys.issuer, jwksUrl: keys.jwksUrl, audience: resource, jwksCa: keys.jwksCa, jwksTtlS: 30 }),
  requestStateKey: randomBytes(32),
  // Event names and refusal reasons only: a row's other fields can carry a principal.
  audit: (event, fields) => { audits.push(typeof fields["reason"] === "string" ? `${event}:${fields["reason"]}` : event); },
});

// A named node: a TLS front on 127.0.0.1, passing each connection to the transport, and the client's own way to it,
// which dials 127.0.0.1 with the node's name for SNI and the throwaway CA.
let front: ReturnType<typeof createTlsServer> | undefined;
let frontPort = 0;
if (named !== "") {
  front = createTlsServer({ cert: readFileSync(env("SPIKE_TLS_CERT")), key: readFileSync(env("SPIKE_TLS_KEY")) }, (sock) => {
    const up = connect(Number(new URL(node.url).port), "127.0.0.1");
    sock.pipe(up).pipe(sock);
    up.on("error", () => sock.destroy());
    sock.on("error", () => up.destroy());
  });
  await new Promise<void>((resolve) => front?.listen(0, "127.0.0.1", resolve));
  frontPort = (front.address() as AddressInfo).port;
}
const ca = named !== "" ? readFileSync(env("SPIKE_TLS_CA")) : undefined;
const toNamedNode = (url: URL, init?: RequestInit): Promise<Response> =>
  new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host: nodeHost };
    new Headers(init?.headers).forEach((v, k) => { headers[k] = v; });
    const req = request({ host: "127.0.0.1", port: frontPort, servername: new URL(resource).hostname, ca, method: init?.method ?? "GET", path: url.pathname + url.search, headers }, (res) => {
      const h = new Headers();
      for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) h.set(k, Array.isArray(v) ? v.join(", ") : v);
      const status = res.statusCode ?? 0;
      resolve(new Response(status === 204 || status === 304 ? null : (Readable.toWeb(res) as ReadableStream), { status, headers: h }));
    });
    req.on("error", reject);
    init?.signal?.addEventListener("abort", () => req.destroy(new Error("aborted")));
    req.end(typeof init?.body === "string" ? init.body : undefined);
  });

// What the client asked of whom: the method, the party (node or issuer) and the path, with the status.
const asked: string[] = [];
const partyFetch: FetchFn = async (input, init) => {
  const url = new URL(input instanceof URL ? input.href : input);
  const party = url.origin === issuerOrigin ? "issuer" : url.origin === new URL(resource).origin ? "node" : undefined;
  if (party === undefined) throw new Error("the client reached beyond the node and the issuer");
  const res = party === "node" && named !== "" ? await toNamedNode(url, init) : await fetch(url, init);
  asked.push(`${init?.method ?? "GET"} ${party} ${url.pathname} ${String(res.status)}`);
  return res;
};

// The host's storage for the client's OAuth flow, and nothing more: the client decides every request.
const REDIRECT = process.env["SPIKE_REDIRECT"] ?? "http://127.0.0.1:18999/callback";
class HostStorage {
  info: Record<string, unknown> | undefined;
  saved: OAuthTokens | undefined;
  verifier = "";
  authorizationUrl: URL | undefined;
  // The client sends `state` only when its host gives one; this issuer refuses an authorization request without it.
  readonly sent = randomBytes(16).toString("base64url");
  state(): string { return this.sent; }
  get redirectUrl(): string { return REDIRECT; }
  get clientMetadata(): Record<string, unknown> {
    return { client_name: "spike stock client", redirect_uris: [REDIRECT], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", scope: "openid offline_access" };
  }
  clientInformation(): Record<string, unknown> | undefined { return this.info; }
  saveClientInformation(info: Record<string, unknown>): void { this.info = info; }
  tokens(): OAuthTokens | undefined { return this.saved; }
  saveTokens(tokens: OAuthTokens): void { this.saved = tokens; }
  redirectToAuthorization(url: URL): void { this.authorizationUrl = url; }
  // The authorization server the flow discovered, kept beside the verifier, so the client checks on the callback that
  // the code came from that server.
  discovered: unknown;
  saveDiscoveryState(d: unknown): void { this.discovered = d; }
  discoveryState(): unknown { return this.discovered; }
  saveCodeVerifier(v: string): void { this.verifier = v; }
  codeVerifier(): string { return this.verifier; }
}
const host = new HostStorage();
const transportFor = (): TransportLike => new StreamableHTTPClientTransport(new URL(resource), { authProvider: host, fetch: partyFetch });

/** One tool call: whether it answered, and whether its principal is the access token's own subject. */
const callOnce = async (client: ClientLike): Promise<Record<string, unknown>> => {
  try {
    const r = await client.callTool({ name: "whoami", arguments: {} });
    const text = (r.content as { type: string; text?: string }[])[0]?.text;
    return { answered: r.isError !== true, principalIsSub: text !== undefined && text === subjectOf(host.saved?.access_token ?? "") };
  } catch (e) {
    return { answered: false, error: e instanceof Error ? e.constructor.name : "unknown" };
  }
};

// T7 (and T1's registration): the first connection, which the node refuses with its challenge.
const first = new Client({ name: "spike-stock-client", version: "0" });
let refused = "";
try {
  await first.connect(transportFor());
} catch (e) {
  refused = e instanceof UnauthorizedError ? "UnauthorizedError" : e instanceof Error ? e.constructor.name : "unknown";
}
const info = host.info;
say("first connection", { refusedWith: refused, asked: asked.splice(0) });
say("registration (T1)", { registered: info !== undefined, responseFields: Object.keys(info ?? {}).sort(), clientSecretIssued: typeof info?.["client_secret"] === "string", authMethod: info?.["token_endpoint_auth_method"] });
const az = host.authorizationUrl;
const q = az?.searchParams;
say("authorization request", {
  toIssuer: az !== undefined && az.origin === issuerOrigin,
  params: [...(q?.keys() ?? [])].sort(),
  resourceIsNode: q?.get("resource") === resource,
  clientIsRegistered: q?.get("client_id") === info?.["client_id"],
  challengeMethod: q?.get("code_challenge_method"),
  prompt: q?.get("prompt"),
});
if (az === undefined) throw new Error("the client asked for no authorization");

// The user's browser, outside the repository.
const browser = spawnSync(env("SPIKE_BROWSER"), [], { input: az.href, encoding: "utf8", timeout: 120_000 });
// Parsed without echoing it on failure: the redirect carries the code.
const back = URL.canParse(browser.stdout.trim()) ? new URL(browser.stdout.trim()) : new URL("http://invalid.invalid/");
const code = back.searchParams.get("code");
const stateKept = back.searchParams.get("state") === host.sent;
say("browser", { redirectedToClient: back.href.startsWith(REDIRECT), code: code !== null, stateKept, issInCallback: back.searchParams.has("iss"), discoveryStateKept: host.discovered !== undefined });
// The client leaves `state` to its host: a callback whose state is not the one sent is not redeemed.
if (code === null || !stateKept) throw new Error("the issuer gave no code, or not for this request");

// The client exchanges the code, then connects and calls the tool.
const t1 = transportFor();
await t1.finishAuth(back.searchParams);
const access = host.saved?.access_token ?? "";
const c0 = jwtPart(access, 1);
say("token", {
  claims: Object.keys(c0).sort(),
  audIsNode: c0["aud"] === resource || (Array.isArray(c0["aud"]) && c0["aud"].length === 1 && c0["aud"][0] === resource),
  clientClaimIsRegistered: c0["client_id"] === info?.["client_id"],
  refreshToken: typeof host.saved?.refresh_token === "string",
  lifetimeS: typeof c0["exp"] === "number" && typeof c0["iat"] === "number" ? c0["exp"] - c0["iat"] : null,
});
const client = new Client({ name: "spike-stock-client", version: "0" });
await client.connect(t1);
const tools = (await client.listTools()).tools.map((t) => t.name);
const before = keys.served();
say("call", { tools, ...(await callOnce(client)), keySetFetches: keys.served() - before, asked: asked.splice(0) });

// T7: the signing-key rotation. The driver restarts the issuer with a new primary key and the old one still published.
const kid0 = jwtPart(access, 0)["kid"];
const rotate = process.env["SPIKE_ROTATE"] !== "0";
const lines = createInterface({ input: process.stdin });
if (rotate) {
  say("rotate", { need: "rotate" });
  for await (const l of lines) if (l.trim() === "rotated") break;
}
const how = await auth(host, { serverUrl: resource, fetchFn: partyFetch });
const access2 = host.saved?.access_token ?? "";
const c1 = jwtPart(access2, 1);
const fetches = keys.served();
const after = await callOnce(client);
say(rotate ? "after the rotation" : "after a refresh, no rotation", {
  refreshedBy: how, newToken: access2 !== access, newKey: jwtPart(access2, 0)["kid"] !== kid0, subjectKept: c1["sub"] === c0["sub"], clientKept: c1["client_id"] === c0["client_id"], audKept: JSON.stringify(c1["aud"]) === JSON.stringify(c0["aud"]),
  ...after, keySetFetches: keys.served() - fetches, asked: asked.splice(0),
});
if (after["answered"] !== true) {
  // Within AUTH_JWKS_TTL_S of its last fetch the node may not know the new key yet: one call after the TTL.
  await sleep(31_000);
  const f2 = keys.served();
  say("after the rotation, past the key set's TTL", { ...(await callOnce(client)), keySetFetches: keys.served() - f2, asked: asked.splice(0) });
}
say("node audit events", { events: [...new Set(audits)].sort() });
await client.close();
await node.close();
front?.close();
keys.close();
lines.close();
