// The walkthrough as a program (CSR-WO-2006 §1.3): `npm --prefix dev/as-harness run walkthrough`.
//
// DEVELOPMENT CODE, NOT A PRODUCT, and never reachable from a deployed edition. The authorization server it
// starts is a development tool with no identity, consent, storage, revocation or key custody.
//
// Needs, once, from the repository root: `npm ci --ignore-scripts && npm ci --ignore-scripts --prefix dev/as-harness`. Its npm script builds the
// workspaces before it runs; `node walkthrough.ts` alone needs `npm run build` first.
//
// It starts the development authorization server (server.ts) and a teaching node (the core's own bin, the
// committed pins/teaching.json) as child processes, configured with ONLY the AUTH_* lines the server prints,
// then runs WALKTHROUGH.md's eleven steps (the WO's eight, the last of them the first refusal, then two more refusals,
// then the refusals' reasons in the node's audit): each is printed as what was tried, what was expected and what was
// observed, and each observation is read from the reply to the call the step made (the refusals' reasons from the
// unauthenticated-burst row the node writes when its 60-second window ends, CSR-WO-2018). The first step that does not hold stops the
// run with a non-zero exit, naming it. Everything made at run time (the CA, the keys, the temporary directory)
// belongs to the server child, which removes it on exit; both children are stopped and the directory is checked
// when the run ends, fails, crashes, or is interrupted with SIGINT, SIGTERM, SIGHUP or SIGQUIT. A SIGKILL cannot
// be caught: it leaves both children running.
//
// The official client (@modelcontextprotocol/client) is imported from its main entry only, never its stdio entry.

import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { request as httpsRequest } from "node:https";
import { dirname, resolve } from "node:path";

// The slice of the client this file uses, declared here: the package is not a workspace, so the repository's
// lint runs without its node_modules and cannot resolve the client's own types.
interface ClientLike {
  connect(transport: unknown): Promise<void>;
  close(): Promise<void>;
  getNegotiatedProtocolVersion(): string | undefined;
  listTools(): Promise<{ tools: { name: string }[] }>;
}
interface TransportLike { finishAuth(params: URLSearchParams): Promise<void> }
interface ClientModule {
  Client: new (info: { name: string; version: string }, options: Record<string, unknown>) => ClientLike;
  StreamableHTTPClientTransport: new (url: URL, options: Record<string, unknown>) => TransportLike;
  UnauthorizedError: abstract new (...args: never[]) => Error;
}
const CLIENT_MODULE = "@modelcontextprotocol/client";
const { Client, StreamableHTTPClientTransport, UnauthorizedError } = (await import(CLIENT_MODULE)) as ClientModule;

const ROOT = resolve(import.meta.dirname, "../..");
const CLI = `${ROOT}/packages/core/dist/node/cli.js`;
const BANNER = "DEVELOPMENT AUTHORIZATION SERVER — NOT A PRODUCT. No identity, consent, storage, revocation or key custody. Never point a deployed node at it.";
// These three are the server's own (server.ts), repeated: the walkthrough reads the server's output, not its code.
const REDIRECT_URI = "http://127.0.0.1:8765/callback";
const MAIN_CLIENT = "dev-walkthrough-client";
const SHORT_CLIENT = "dev-short-lived-client";
const PROTOCOL = "2026-07-28";

if (!existsSync(CLI)) {
  console.error(`walkthrough: ${CLI} is missing. Run it as \`npm --prefix dev/as-harness run walkthrough\`, which builds first, or run \`npm run build\` from the repository root.`);
  process.exit(2);
}

/** A step whose observation did not match what was expected: what it saw instead. */
class StepFailed extends Error {}
const expect = (ok: boolean, saw: string): void => { if (!ok) throw new StepFailed(saw); };
const errorText = (e: unknown): string => (e instanceof Error ? `${e.constructor.name}: ${e.message}` : String(e));
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const freePort = (): Promise<number> => new Promise((res, rej) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => { res(port); }); }); s.on("error", rej); });

// ---------------------------------------------------------------- children

interface Child { name: string; proc: ChildProcess; log: string[] }
const children: Child[] = [];
function launch(name: string, args: string[], env: Record<string, string>): Child {
  const proc = spawn(process.execPath, args, { env: { PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "", ...env }, cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
  const child: Child = { name, proc, log: [] };
  let partial = "";
  const onData = (d: Buffer): void => { const parts = (partial + d.toString()).split("\n"); partial = parts.pop() ?? ""; for (const l of parts) if (l !== "") child.log.push(l); };
  proc.stdout.on("data", onData); proc.stderr.on("data", onData);
  children.push(child);
  return child;
}
async function waitFor(child: Child, ready: (log: string[]) => boolean, what: string, ms = 20000): Promise<void> {
  const end = Date.now() + ms;
  while (!ready(child.log)) {
    if (child.proc.exitCode !== null) throw new StepFailed(`${child.name} exited ${String(child.proc.exitCode)} before ${what}: ${child.log.join(" | ")}`);
    if (Date.now() > end) throw new StepFailed(`${child.name} did not reach ${what} in ${String(ms / 1000)} s: ${child.log.join(" | ")}`);
    await sleep(40);
  }
}
function stop(child: Child): Promise<void> {
  const p = child.proc;
  if (p.exitCode !== null || p.signalCode !== null) return Promise.resolve();
  return new Promise((res) => { p.once("exit", () => { res(); }); p.kill("SIGTERM"); setTimeout(() => p.kill("SIGKILL"), 5000).unref(); });
}

// ---------------------------------------------------------------- HTTP

interface Res { status: number; headers: IncomingHttpHeaders; text: string }
let caPem = "";
/** HTTPS to the development server over node:https, trusting only the CA it printed (the process's trust store is never changed). */
function httpsCall(url: string, o: { method?: string; body?: string; headers?: Record<string, string> } = {}, cookies?: Map<string, string>): Promise<Res> {
  if (new URL(url).hostname !== "127.0.0.1") return Promise.reject(new Error(`refusing a non-loopback host: ${url}`));
  return new Promise((res, rej) => {
    const cookie = cookies === undefined ? "" : [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const rq = httpsRequest(url, { method: o.method ?? "GET", ca: caPem, rejectUnauthorized: true, headers: { ...(cookie === "" ? {} : { cookie }), ...o.headers } }, (rs) => {
      const chunks: Buffer[] = [];
      rs.on("data", (c: Buffer) => chunks.push(c));
      rs.on("end", () => {
        for (const sc of rs.headers["set-cookie"] ?? []) {
          const kv = sc.split(";")[0] ?? ""; const i = kv.indexOf("="); const name = kv.slice(0, i); const value = kv.slice(i + 1);
          if (cookies !== undefined) { if (value === "") cookies.delete(name); else cookies.set(name, value); }
        }
        res({ status: rs.statusCode ?? 0, headers: rs.headers, text: Buffer.concat(chunks).toString("utf8") });
      });
    });
    rq.setTimeout(10000, () => { rq.destroy(new Error(`timeout: ${url}`)); });
    rq.on("error", rej);
    rq.end(o.body);
  });
}
/** Follows the authorization server's redirects (login, consent, back) until the Location leaves it: the redirect URI, with the code. */
async function driveAuthorization(authUrl: string, issuer: string): Promise<{ location: URL; hops: string[] }> {
  const cookies = new Map<string, string>();
  let url = authUrl; const hops: string[] = [];
  for (let i = 0; i < 12; i++) {
    const r = await httpsCall(url, {}, cookies);
    const loc = r.headers.location;
    hops.push(`${String(r.status)} ${new URL(url).pathname}${loc === undefined ? "" : ` -> ${loc.split("?")[0] ?? ""}`}`);
    if (loc === undefined) throw new StepFailed(`no redirect at ${url}: ${String(r.status)} ${r.text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 400)}`);
    const next = new URL(loc, url);
    if (next.origin !== new URL(issuer).origin) return { location: next, hops };
    url = next.href;
  }
  throw new StepFailed("too many redirects from the authorization server");
}
const b64json = (s: string): Record<string, unknown> => JSON.parse(Buffer.from(s, "base64url").toString("utf8")) as Record<string, unknown>;
const decode = (token: string): { header: Record<string, unknown>; claims: Record<string, unknown> } => { const [h, p] = token.split("."); return { header: b64json(h ?? ""), claims: b64json(p ?? "") }; };

/** The authorization-code flow with PKCE (S256) and a resource indicator, made by this file's own scripted client
 *  (the official client takes its resource from the node it connects to, so another resource needs this one). */
async function scriptedFlow(clientId: string, resource: string, issuer: string): Promise<{ accessToken: string; expiresIn: number }> {
  const verifier = randomBytes(32).toString("base64url");
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT_URI, scope: "mcp", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", resource, state: randomBytes(8).toString("hex") });
  const { location } = await driveAuthorization(`${issuer}/auth?${q.toString()}`, issuer);
  const code = location.searchParams.get("code");
  expect(code !== null, `the authorization server redirected without a code: ${location.href}`);
  const r = await httpsCall(`${issuer}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code: code ?? "", redirect_uri: REDIRECT_URI, client_id: clientId, code_verifier: verifier, resource }).toString() });
  const j = JSON.parse(r.text) as { access_token?: string; expires_in?: number; error?: string };
  expect(r.status === 200 && typeof j.access_token === "string", `the token endpoint answered ${String(r.status)}: ${r.text.slice(0, 200)}`);
  return { accessToken: j.access_token ?? "", expiresIn: j.expires_in ?? 0 };
}

// ---------------------------------------------------------------- state shared by the steps

const nodePort = await freePort();
const otherPort = await freePort();
const RESOURCE = `http://127.0.0.1:${String(nodePort)}/mcp`;
const OTHER = `http://127.0.0.1:${String(otherPort)}/mcp`; // a resource the server will issue for, that no node is serving
const NODE = `http://127.0.0.1:${String(nodePort)}`;
let asChild: Child | undefined;
let nodeChild: Child | undefined;
let issuer = "";
let caDir = "";
let printed: string[] = [];
const exchanges: string[] = [];
let asMetadata: Record<string, unknown> = {};
let prm: Record<string, unknown> = {};
let authUrl: URL | undefined;
let driven: { location: URL; hops: string[] } | undefined;
let tokenRequestBody = "";
let tokens: { access_token: string; token_type: string; expires_in?: number; scope?: string } | undefined;
let discovery: unknown;
let verifier = "";
let transport: TransportLike | undefined;
let claims: Record<string, unknown> = {};
// The provider the first client used, kept for the second connection.
let clientProvider: unknown;

const rpc = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": PROTOCOL, "io.modelcontextprotocol/clientCapabilities": {} } } });
/** tools/list straight at the node, with the given bearer token or none. */
async function callNode(token?: string): Promise<{ status: number; www: string; text: string }> {
  const r = await fetch(RESOURCE, { method: "POST", headers: { accept: "application/json, text/event-stream", "content-type": "application/json", "mcp-protocol-version": PROTOCOL, "mcp-method": "tools/list", ...(token === undefined ? {} : { authorization: `Bearer ${token}` }) }, body: rpc, signal: AbortSignal.timeout(10000) });
  return { status: r.status, www: r.headers.get("www-authenticate") ?? "", text: await r.text() };
}
/** CSR-WO-2018 §1.1 (auth/CHECKS.md G4): a refusal no verified principal stands behind writes no row of its own; it
 *  is counted by its reason into the node's unauthenticated-burst row. Checks that no auth-refused line follows `mark`. */
async function countedAfter(mark: number): Promise<string> {
  const node = nodeChild;
  if (node === undefined) throw new StepFailed("no node");
  await sleep(300);
  const own = node.log.slice(mark).filter((l) => l.startsWith("[audit-seam] auth-refused"));
  expect(own.length === 0, `the node wrote a row of its own for the refusal: ${own.join(" | ")}`);
  return "no row of its own: counted by its reason into the node's unauthenticated-burst row (step 11)";
}
/** The reasons the node's unauthenticated-burst rows have tallied so far, summed over its windows. */
function burstReasons(node: Child): { rows: string[]; reasons: Map<string, number> } {
  const rows = node.log.filter((l) => l.startsWith("[audit-seam] unauthenticated-burst "));
  const reasons = new Map<string, number>();
  for (const row of rows) {
    const tallied = (JSON.parse(row.slice(row.indexOf("{"))) as { reasons?: unknown }).reasons;
    const tally = typeof tallied === "string" ? tallied : "";
    for (const pair of tally.split(",")) {
      const [name = "", n = "0"] = pair.split(":");
      reasons.set(name, (reasons.get(name) ?? 0) + Number(n));
    }
  }
  return { rows, reasons };
}
const quoteWww = (www: string): string => (www === "" ? "(none)" : www);

// ---------------------------------------------------------------- the steps

interface Step { title: string; tried: string; expected: string; run: () => Promise<string> | string }
const steps: Step[] = [
  {
    title: "start the development authorization server",
    tried: `node server.ts --resource ${RESOURCE} --resource ${OTHER}, as a child process (the same command a reader types, with a node's resource and one other)`,
    expected: "its first line is the not-a-product banner, it says login is automatic for one development user, it prints AUTH_ISSUER, AUTH_JWKS_URL, one AUTH_AUDIENCE per resource, AUTH_JWKS_CA_FILE, AUTH_REQUIRE_AT_JWT and AUTH_ALGS, then `ready`; its issuer is an https URL on 127.0.0.1",
    run: async () => {
      asChild = launch("server", [`${import.meta.dirname}/server.ts`, "--resource", RESOURCE, "--resource", OTHER], {});
      await waitFor(asChild, (l) => l.includes("ready"), "`ready`");
      printed = asChild.log;
      expect(printed[0] === BANNER, `the first line was ${JSON.stringify(printed[0])}, not the banner`);
      expect(printed.some((l) => l.includes("DEVELOPMENT-ONLY AUTOMATIC LOGIN")), "no line said that login is automatic and development-only");
      const value = (key: string): string => { const l = printed.find((x) => x.startsWith(`${key}=`)); if (l === undefined) throw new StepFailed(`the server printed no ${key}= line`); return l.slice(key.length + 1); };
      issuer = value("AUTH_ISSUER");
      expect(/^https:\/\/127\.0\.0\.1:\d+$/.test(issuer), `the issuer ${issuer} is not an https loopback origin`);
      expect(value("AUTH_JWKS_URL") === `${issuer}/jwks`, "AUTH_JWKS_URL is not <issuer>/jwks");
      const audiences = printed.filter((l) => l.startsWith("AUTH_AUDIENCE=")).map((l) => l.slice("AUTH_AUDIENCE=".length));
      expect(audiences.length === 2 && audiences.includes(RESOURCE) && audiences.includes(OTHER), `AUTH_AUDIENCE lines were ${JSON.stringify(audiences)}`);
      const caFile = value("AUTH_JWKS_CA_FILE");
      caDir = dirname(caFile);
      expect(existsSync(caFile), `the CA file ${caFile} does not exist`);
      expect(value("AUTH_REQUIRE_AT_JWT") === "true" && value("AUTH_ALGS") === "ES256", "AUTH_REQUIRE_AT_JWT / AUTH_ALGS lines are not true / ES256");
      caPem = readFileSync(caFile, "utf8");
      return printed.join("\n");
    },
  },
  {
    title: "start a teaching node with the printed settings",
    tried: "packages/core/dist/node/cli.js (the core's own bin) with the committed pins/teaching.json, given only the printed AUTH_* lines (AUTH_AUDIENCE the one that is its own resource) and the non-auth settings it needs, plus AUTH_CLOCK_SKEW_S=0 so that the expiry refusal below does not wait out the default 60 s of skew",
    expected: "the node starts and says it is listening on its resource's loopback port; it was told nothing about the server except the AUTH_* lines the server printed (the CA file among them)",
    run: async () => {
      const authLines = printed.filter((l) => /^AUTH_[A-Z_]+=/.test(l) && !l.startsWith("AUTH_AUDIENCE="));
      const authEnv = Object.fromEntries(authLines.map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
      const env: Record<string, string> = {
        RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree", CLEARSEAL_EDITION: "@clearseal/teaching", CLEARSEAL_MANIFEST: `${ROOT}/pins/teaching.json`, AUDIT_STORE: "seam-only",
        APPROVAL_BACKEND: "listener", APPROVAL_LISTENER_HOST: "127.0.0.1", APPROVAL_LISTENER_PORT: "0",
        // APR-40: the node's standard error is this script's pipe, not a terminal, so the stderr notifier refuses start.
        // The walkthrough approves nothing: a webhook to a closed loopback port is enough to start.
        APPROVAL_NOTIFIER: "webhook", APPROVAL_WEBHOOK_URL: "https://localhost:9/hook", APPROVAL_WEBHOOK_ALLOW_PRIVATE: "true",
        ...authEnv, AUTH_AUDIENCE: RESOURCE, AUTH_CLOCK_SKEW_S: "0",
        TEACHING_RESOURCE_URL: RESOURCE, TEACHING_HOST: "127.0.0.1", TEACHING_PORT: String(nodePort),
      };
      // NODE-2 (core node/lockdown.ts, LOCKDOWN_FLAGS): every start of the node refuses code from strings.
      nodeChild = launch("node", ["--disallow-code-generation-from-strings", CLI], env);
      await waitFor(nodeChild, (l) => l.some((x) => x.includes("listening")), "listening");
      const authShown = Object.entries(env).filter(([k]) => k.startsWith("AUTH_")).map(([k, v]) => `${k}=${v}`).join("\n");
      return `${nodeChild.log.filter((l) => !l.startsWith("[audit-seam] audit-unanchored")).join("\n")}\nthe AUTH_* settings it was given:\n${authShown}`;
    },
  },
  {
    title: "an unauthenticated request",
    tried: `POST ${RESOURCE} (tools/list) with no Authorization header`,
    expected: "401, with WWW-Authenticate: Bearer resource_metadata=\"…\" naming the node's protected-resource metadata, and no `error`",
    run: async () => {
      const r = await callNode();
      expect(r.status === 401, `status ${String(r.status)}, body ${r.text.slice(0, 120)}`);
      const m = /^Bearer resource_metadata="([^"]+)"$/.exec(r.www);
      expect(m !== null, `WWW-Authenticate was ${quoteWww(r.www)}`);
      expect(m?.[1] === `${NODE}/.well-known/oauth-protected-resource/mcp`, `resource_metadata was ${m?.[1] ?? ""}`);
      return `status ${String(r.status)}\nWWW-Authenticate: ${r.www}`;
    },
  },
  {
    title: "the official client's discovery",
    tried: `@modelcontextprotocol/client 2.4.0 (main entry, protocol ${PROTOCOL} pinned) connects to ${RESOURCE} with no token; every request it makes is recorded through its fetch`,
    expected: "it reads the 401 challenge, fetches the protected-resource metadata (200), then the authorization-server metadata (200, S256 the only PKCE method), and asks to be sent to the authorization endpoint (its first connect throws UnauthorizedError, as the client documents)",
    run: async () => {
      const clientFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const u = new URL(url);
        if (u.hostname !== "127.0.0.1") throw new Error(`refusing a non-loopback host: ${url}`);
        let res: Response;
        if (u.protocol === "https:") {
          const raw = init?.body; // the client sends its token request as a URLSearchParams or a string
          const body = typeof raw === "string" ? raw : raw instanceof URLSearchParams ? raw.toString() : undefined;
          const headers: Record<string, string> = {}; new Headers(init?.headers).forEach((v, k) => { headers[k] = v; });
          if (u.pathname === "/token") tokenRequestBody = body ?? "";
          const r = await httpsCall(url, { method: init?.method ?? "GET", headers, ...(body === undefined ? {} : { body }) });
          const h: Record<string, string> = {}; for (const [k, v] of Object.entries(r.headers)) if (typeof v === "string") h[k] = v;
          res = new Response(r.text, { status: r.status, headers: h });
        } else res = await fetch(input, init);
        const where = u.origin === new URL(issuer).origin ? "AS" : "NODE";
        exchanges.push(`${init?.method ?? "GET"} ${where}${u.pathname} -> ${String(res.status)}`);
        if (u.pathname === "/.well-known/oauth-authorization-server") asMetadata = JSON.parse(await res.clone().text()) as Record<string, unknown>;
        if (u.pathname.startsWith("/.well-known/oauth-protected-resource")) prm = JSON.parse(await res.clone().text()) as Record<string, unknown>;
        return res;
      };
      const provider = {
        get redirectUrl() { return REDIRECT_URI; },
        // `scope` is declared here because the node's metadata lists none, and the client then falls back to its own.
        get clientMetadata() { return { client_name: "development walkthrough client", redirect_uris: [REDIRECT_URI], token_endpoint_auth_method: "none", grant_types: ["authorization_code"], response_types: ["code"], scope: "mcp" }; },
        clientInformation: () => ({ client_id: MAIN_CLIENT }), // pre-registered in the server: dynamic registration is not exercised
        tokens: () => tokens,
        saveTokens: (t: typeof tokens) => { tokens = t; },
        saveCodeVerifier: (v: string) => { verifier = v; },
        codeVerifier: () => verifier,
        saveDiscoveryState: (s: unknown) => { discovery = s; },
        discoveryState: () => discovery,
        // The one place a browser would be needed: here a scripted redirect follows the server's 303s instead.
        redirectToAuthorization: async (url: URL) => { authUrl = url; driven = await driveAuthorization(url.href, issuer); },
      };
      clientProvider = provider;
      const t = new StreamableHTTPClientTransport(new URL(RESOURCE), { fetch: clientFetch, authProvider: provider });
      transport = t;
      const client = new Client({ name: "development-walkthrough", version: "0.0.0" }, { capabilities: {}, versionNegotiation: { mode: { pin: PROTOCOL } } });
      let thrown: unknown;
      try { await client.connect(t); } catch (e) { thrown = e; }
      expect(thrown instanceof UnauthorizedError, `the first connect ${thrown === undefined ? "succeeded without a token" : `threw ${errorText(thrown)}`}, not UnauthorizedError`);
      expect(exchanges[0] === `POST NODE/mcp -> 401`, `the first exchange was ${exchanges[0] ?? "none"}`);
      const iPrm = exchanges.indexOf("GET NODE/.well-known/oauth-protected-resource/mcp -> 200");
      const iAs = exchanges.indexOf("GET AS/.well-known/oauth-authorization-server -> 200");
      expect(iPrm > 0 && iAs > iPrm, `the exchanges were ${exchanges.join(" | ")}: no PRM (200) before the AS metadata (200)`);
      expect(prm["resource"] === RESOURCE, `the PRM resource was ${JSON.stringify(prm["resource"])}`);
      expect(JSON.stringify(prm["authorization_servers"]) === JSON.stringify([issuer]), `the PRM authorization_servers were ${JSON.stringify(prm["authorization_servers"])}`);
      expect(JSON.stringify(asMetadata["code_challenge_methods_supported"]) === JSON.stringify(["S256"]), `the AS metadata code_challenge_methods_supported was ${JSON.stringify(asMetadata["code_challenge_methods_supported"])}`);
      expect(authUrl !== undefined, "the client never asked to be redirected to the authorization endpoint");
      return `${exchanges.join("\n")}\nPRM: resource=${String(prm["resource"])} authorization_servers=${JSON.stringify(prm["authorization_servers"])}\nAS metadata: authorization_endpoint=${String(asMetadata["authorization_endpoint"])} token_endpoint=${String(asMetadata["token_endpoint"])} code_challenge_methods_supported=${JSON.stringify(asMetadata["code_challenge_methods_supported"])}\nfirst connect: UnauthorizedError, as documented`;
    },
  },
  {
    title: "the code flow with PKCE and a resource indicator",
    tried: "the client's authorization URL fetched by the scripted redirect (login and consent are automatic), then the code redeemed through the client's finishAuth",
    expected: "the authorization URL's query carries code_challenge_method=S256, a code_challenge, and resource equal to the node's resource; the redirect back carries a code; the token request carries the code_verifier and the same resource; the token endpoint answers a bearer access token",
    run: async () => {
      const q = authUrl?.searchParams;
      expect(q !== undefined, "no authorization URL");
      const get = (k: string): string | null => q?.get(k) ?? null;
      expect(get("code_challenge_method") === "S256" && (get("code_challenge") ?? "") !== "", `code_challenge_method=${String(get("code_challenge_method"))}`);
      expect(get("resource") === RESOURCE, `resource=${String(get("resource"))}`);
      expect(get("response_type") === "code" && get("client_id") === MAIN_CLIENT, `response_type=${String(get("response_type"))} client_id=${String(get("client_id"))}`);
      const code = driven?.location.searchParams.get("code") ?? null;
      expect(code !== null && driven?.location.origin === new URL(REDIRECT_URI).origin, `the redirect back was ${driven?.location.href.replace(/code=[^&]+/, "code=<redacted>") ?? "none"}`);
      await transport?.finishAuth(driven?.location.searchParams ?? new URLSearchParams());
      const body = new URLSearchParams(tokenRequestBody);
      expect(body.get("grant_type") === "authorization_code" && (body.get("code_verifier") ?? "") !== "", `the token request was ${tokenRequestBody.replace(/(code|code_verifier)=[^&]+/g, "$1=<redacted>")}`);
      expect(body.get("resource") === RESOURCE, `the token request's resource was ${String(body.get("resource"))}`);
      expect(tokens !== undefined && tokens.token_type.toLowerCase() === "bearer" && tokens.access_token.split(".").length === 3, `the saved tokens were ${JSON.stringify({ ...tokens, access_token: "<redacted>" })}`);
      const shown = Object.fromEntries([...q ?? []].filter(([k]) => k !== "state"));
      return `authorization URL query: ${JSON.stringify(shown)}\nlogin and consent, driven: ${driven?.hops.join(" ; ") ?? ""}\nredirect back: ${REDIRECT_URI}?code=<redacted>&…\ntoken request body: ${tokenRequestBody.replace(/(code|code_verifier)=[^&]+/g, "$1=<redacted>")}\ntoken response: token_type=${tokens?.token_type ?? ""} expires_in=${String(tokens?.expires_in)} scope=${tokens?.scope ?? ""} access_token=<redacted, ${String(tokens?.access_token.length)} characters>`;
    },
  },
  {
    title: "the token's header and claims, with the audience",
    tried: "the access token decoded (not verified here: the node verifies it in the next step)",
    expected: "an ES256 at+jwt whose aud is the node's resource, byte for byte, as a plain string; iss is the server; a lifetime of 300 s; the one development user as sub",
    run: () => {
      const { header, claims: c } = decode(tokens?.access_token ?? "");
      claims = c;
      expect(header["alg"] === "ES256" && header["typ"] === "at+jwt" && typeof header["kid"] === "string", `the header was ${JSON.stringify(header)}`);
      expect(c["aud"] === RESOURCE, `aud was ${JSON.stringify(c["aud"])}, the resource is ${RESOURCE}`);
      expect(c["iss"] === issuer, `iss was ${JSON.stringify(c["iss"])}`);
      expect(typeof c["exp"] === "number" && typeof c["iat"] === "number" && c["exp"] - c["iat"] === 300, `exp - iat was ${String(typeof c["exp"] === "number" && typeof c["iat"] === "number" ? c["exp"] - c["iat"] : "n/a")}`);
      return `header: ${JSON.stringify(header)}\nclaims: ${JSON.stringify(c)}\naud is ${JSON.stringify(c["aud"])}, equal to the resource ${RESOURCE}`;
    },
  },
  {
    title: "tools/list with the token, through the official client",
    tried: "a new client connection to the node, authorized with the saved token, then tools/list",
    expected: "200, and exactly the four tools notes.append, notes.publish, notes.read and notes.replace",
    run: async () => {
      const t = new StreamableHTTPClientTransport(new URL(RESOURCE), { fetch: (u: string | URL | Request, i?: RequestInit) => fetch(u, i), authProvider: clientProvider });
      const client = new Client({ name: "development-walkthrough", version: "0.0.0" }, { capabilities: {}, versionNegotiation: { mode: { pin: PROTOCOL } } });
      try {
        await client.connect(t);
        const names = (await client.listTools()).tools.map((x) => x.name).sort();
        const want = ["notes.append", "notes.publish", "notes.read", "notes.replace"];
        expect(JSON.stringify(names) === JSON.stringify(want), `the tools were ${JSON.stringify(names)}`);
        // The same token, seen on the wire: one request made by hand, so the 200 is the node's reply to this call.
        const r = await callNode(tokens?.access_token);
        expect(r.status === 200, `the direct tools/list with the token answered ${String(r.status)}: ${r.text.slice(0, 160)}`);
        return `negotiated protocol version: ${String(client.getNegotiatedProtocolVersion())}\ntools: ${names.join(", ")}\nthe same token, tools/list sent directly: status ${String(r.status)}`;
      } finally { await client.close().catch(() => undefined); }
    },
  },
  {
    title: "the same flow for another resource: refused (audience)",
    tried: `the same code flow with PKCE and a resource indicator, for ${OTHER}, which the server also issues for and no node serves; the token then sent to the node at ${RESOURCE}`,
    expected: "the server issues a token whose aud is the other resource; the node answers 401 with error=\"invalid_token\"; the refusal is counted by its reason, aud (step 11)",
    run: async () => {
      const { accessToken } = await scriptedFlow(MAIN_CLIENT, OTHER, issuer);
      const aud = decode(accessToken).claims["aud"];
      expect(aud === OTHER, `the token's aud was ${JSON.stringify(aud)}`);
      const mark = nodeChild?.log.length ?? 0;
      const r = await callNode(accessToken);
      expect(r.status === 401 && /error="invalid_token"/.test(r.www), `status ${String(r.status)}, WWW-Authenticate ${quoteWww(r.www)}`);
      const a = await countedAfter(mark);
      return `the token's aud: ${JSON.stringify(aud)}\nthe node: status ${String(r.status)}, WWW-Authenticate: ${r.www}\nthe node's audit: ${a}`;
    },
  },
  {
    title: "an expired token: refused (exp)",
    tried: `a real token from ${SHORT_CLIENT} (its tokens last 5 s) for ${RESOURCE}: sent once at once, then again after it expired (the node's clock skew is 0 here, so expiry is exact)`,
    expected: "200 at once; after exp, 401 with error=\"invalid_token\", counted by its reason, exp (step 11)",
    run: async () => {
      const { accessToken, expiresIn } = await scriptedFlow(SHORT_CLIENT, RESOURCE, issuer);
      const c = decode(accessToken).claims;
      expect(c["aud"] === RESOURCE && typeof c["exp"] === "number" && expiresIn === 5, `aud ${JSON.stringify(c["aud"])}, expires_in ${String(expiresIn)}`);
      const first = await callNode(accessToken);
      expect(first.status === 200, `at issue the node answered ${String(first.status)} (${first.www}): the token must be valid until it expires`);
      const exp = c["exp"] as number;
      while (Date.now() / 1000 < exp + 0.3) await sleep(100);
      const mark = nodeChild?.log.length ?? 0;
      const r = await callNode(accessToken);
      expect(r.status === 401 && /error="invalid_token"/.test(r.www), `after exp: status ${String(r.status)}, WWW-Authenticate ${quoteWww(r.www)}`);
      const a = await countedAfter(mark);
      return `at issue: status ${String(first.status)}\nafter exp (${String(exp)}): status ${String(r.status)}, WWW-Authenticate: ${r.www}\nthe node's audit: ${a}`;
    },
  },
  {
    title: "a token signed by a key the server never published: refused (signature)",
    tried: "the step-5 token's header and payload unchanged (same kid, same claims), re-signed with a fresh ES256 key made here and never published; sent to the node beside the original",
    expected: "the original: 200; the re-signed copy: 401 with error=\"invalid_token\", counted by its reason, signature (step 11)",
    run: async () => {
      const token = tokens?.access_token ?? "";
      const [h, p] = token.split(".");
      const key = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
      const forged = `${h ?? ""}.${p ?? ""}.${sign("sha256", Buffer.from(`${h ?? ""}.${p ?? ""}`), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
      expect(forged.split(".")[2] !== token.split(".")[2], "the forgery has the original signature");
      const original = await callNode(token);
      expect(original.status === 200, `the original token answered ${String(original.status)} (${original.www}): it must still be valid, so that the forgery fails for the signature only`);
      const mark = nodeChild?.log.length ?? 0;
      const r = await callNode(forged);
      expect(r.status === 401 && /error="invalid_token"/.test(r.www), `status ${String(r.status)}, WWW-Authenticate ${quoteWww(r.www)}`);
      const a = await countedAfter(mark);
      return `original: status ${String(original.status)}\nre-signed: status ${String(r.status)}, WWW-Authenticate: ${r.www}\nthe node's audit: ${a}\n(header and claims identical; aud ${JSON.stringify(claims["aud"])} is still the node's)`;
    },
  },
  {
    title: "the refusals' reasons, in the node's audit",
    tried: "waited for the unauthenticated-burst rows the node writes when each 60-second window of refusals ends (CSR-WO-2018)",
    expected: "the rows' tally names every refusal above by its reason: missing (step 3), aud (step 8), exp (step 9) and signature (step 10); no row carries a token or a claim value",
    run: async () => {
      const node = nodeChild;
      if (node === undefined) throw new StepFailed("no node");
      const wanted = ["missing", "aud", "exp", "signature"];
      const end = Date.now() + 150_000;
      let seen = burstReasons(node);
      while (!wanted.every((r) => seen.reasons.has(r)) && Date.now() < end) {
        await sleep(500);
        seen = burstReasons(node);
      }
      expect(wanted.every((r) => seen.reasons.has(r)), `after 150 s the rows tallied ${JSON.stringify([...seen.reasons])}: ${seen.rows.join(" | ")}`);
      expect(seen.rows.every((row) => !row.includes("eyJ") && !row.includes(OTHER)), `a row carries a token or a claim value: ${seen.rows.join(" | ")}`);
      return seen.rows.join("\n");
    },
  },
];

// ---------------------------------------------------------------- run, and clean up

let cleaned: Promise<string[]> | undefined;
/** Stops both children (the server removes its own directory) and returns what is still there. */
function cleanup(): Promise<string[]> {
  cleaned ??= (async () => {
    for (const c of [...children].reverse()) await stop(c);
    return caDir !== "" && existsSync(caDir) ? [caDir] : [];
  })();
  return cleaned;
}
let interrupted = false;
// The handlers stay for the whole run, as the tour's do: a second Ctrl-C during the cleanup is said and ignored.
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129], ["SIGQUIT", 131]] as const) {
  process.on(signal, () => {
    if (cleaned !== undefined) { console.log(`WALKTHROUGH ${signal} ignored: the cleanup is running`); return; }
    interrupted = true;
    console.log(`\nWALKTHROUGH INTERRUPTED (${signal}): cleaning up`);
    void cleanup().then((left) => { console.log(left.length === 0 ? "LEFTOVERS: none" : `LEFTOVERS: ${left.join(", ")}`); process.exit(code); });
  });
}

// A crash still stops both children: an EPIPE when the output goes to a reader that has closed (`| head`), among others.
process.on("uncaughtException", (err) => {
  void cleanup().finally(() => {
    try { console.error(`WALKTHROUGH CRASHED: ${errorText(err)}`); } catch { /* the output may be gone */ }
    process.exit(1);
  });
});

const indent = (label: string, text: string): string => text.split("\n").map((line, i) => `   ${i === 0 ? label.padEnd(10) : " ".repeat(10)}${line}`).join("\n");

console.log("ClearSeal teaching edition: the development authorization-server walkthrough (CSR-WO-2006).");
console.log("NOT A PRODUCT. The authorization server below is a development tool: no identity, consent, storage, revocation or key custody.");
console.log("Each step makes a call and prints the reply it got. It stops at the first step that does not hold. Loopback only; everything it makes is removed when it ends.\n");
const t0 = performance.now();
let failed: string | undefined;
for (const [i, step] of steps.entries()) {
  const label = `step ${String(i + 1)}`;
  console.log(`== Step ${String(i + 1)} of ${String(steps.length)}: ${step.title}`);
  console.log(indent("tried:", step.tried));
  console.log(indent("expected:", step.expected));
  const s0 = performance.now();
  try {
    console.log(indent("observed:", await step.run()));
    console.log(`PASS ${label}: ${step.title} (${((performance.now() - s0) / 1000).toFixed(2)} s)\n`);
  } catch (err) {
    if (interrupted) break;
    const saw = err instanceof StepFailed ? err.message : `an error, not the expected reply: ${errorText(err)}`;
    console.log(indent("saw:", saw));
    console.log(`FAIL ${label}: ${step.title}\n`);
    failed = `WALKTHROUGH FAILED at ${label} (${step.title}): expected ${step.expected}; saw ${saw}`;
    break;
  }
}
const left = await cleanup();
console.log(left.length === 0 ? "LEFTOVERS: none" : `LEFTOVERS: ${left.join(", ")}`);
const seconds = ((performance.now() - t0) / 1000).toFixed(1);
if (interrupted) await new Promise<void>(() => undefined); // the signal handler exits once its own cleanup line is printed
if (failed !== undefined) { console.log(failed); process.exit(1); }
if (left.length > 0) { console.log("WALKTHROUGH FAILED: it left files behind"); process.exit(1); }
console.log(`WALKTHROUGH PASSED: ${String(steps.length)} of ${String(steps.length)} steps held, in ${seconds} s`);
process.exit(0);
