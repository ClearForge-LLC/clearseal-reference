// DEVELOPMENT AUTHORIZATION SERVER — NOT A PRODUCT (CSR-WO-2006).
// No identity, consent, storage, revocation or key custody. A dependency of nothing; never deployed.
//
//   npm --prefix dev/as-harness start -- --resource http://127.0.0.1:PORT/mcp [--resource …] [--host 127.0.0.1] [--port N]
//
// A real third-party library (oidc-provider) issues audience-bound JWT access tokens through the
// authorization-code flow with PKCE (S256) and a resource indicator (RFC 8707), over HTTPS on loopback.
// The signing key and the TLS CA are made at start; everything but the CA certificate stays in memory. The
// CA certificate goes to one temporary file, so a node can trust it through AUTH_JWKS_CA_FILE and nothing
// else. The directory is removed on exit, on SIGINT, on SIGTERM and on a failed start. Nothing is written
// into the repository.

import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { makePki } from "./pki.ts";

// The slice of oidc-provider this file uses, declared here: the package is not a workspace, so the
// repository's lint runs without its node_modules and cannot resolve the library's own types.
interface GrantLike {
  addOIDCScope(scope: string): void;
  addResourceScope(indicator: string, scope: string): void;
  save(): Promise<string>;
}
interface ProviderLike {
  callback(): (req: IncomingMessage, res: ServerResponse) => void;
  interactionDetails(req: IncomingMessage, res: ServerResponse): Promise<{ prompt: { details: { missingOIDCScope?: string[]; missingResourceScopes?: Record<string, string[]> } }; params: { client_id: string }; grantId?: string }>;
  interactionFinished(req: IncomingMessage, res: ServerResponse, result: unknown, options: { mergeWithLastSubmission: boolean }): Promise<void>;
  Grant: { new (init: { accountId: string; clientId: string }): GrantLike; find(id: string): Promise<GrantLike | undefined> };
}
interface OidcModule { default: new (issuer: string, config: Record<string, unknown>) => ProviderLike; errors: { InvalidTarget: new () => Error } }
const OIDC_MODULE = "oidc-provider";

const BANNER = "DEVELOPMENT AUTHORIZATION SERVER — NOT A PRODUCT. No identity, consent, storage, revocation or key custody. Never point a deployed node at it.";
const DEV_USER = "dev-user-1";
// Nothing listens here: the client is sent to it, and the walkthrough reads the Location header.
const REDIRECT_URI = "http://127.0.0.1:8765/callback";
const MAIN_CLIENT = "dev-walkthrough-client";
// Exists only for the walkthrough's expiry negative: a 2 s access token, so a real token can be seen to expire.
const SHORT_CLIENT = "dev-short-lived-client";
const TTL_S: Record<string, number> = { [MAIN_CLIENT]: 300, [SHORT_CLIENT]: 2 };
const ALG = "ES256";

const fail = (message: string): never => { console.error(`as-harness: ${message}`); process.exit(2); };

const { values } = parseArgs({ options: { resource: { type: "string", multiple: true }, host: { type: "string", default: "127.0.0.1" }, port: { type: "string", default: "0" } }, strict: true });
// Loopback only: refused before anything is made or bound.
if (values.host !== "127.0.0.1") fail(`refusing --host ${values.host}: this server binds 127.0.0.1 only, never another address (not a product, no access control)`);
const resources = values.resource ?? [];
if (resources.length === 0) fail("at least one --resource <url> is required: the resources this server will issue tokens for");
for (const r of resources) { try { if (new URL(r).hash !== "") throw new Error("fragment"); } catch { fail(`--resource ${r} is not an absolute URL without a fragment`); } }
const port = Number(values.port);
if (!/^\d{1,5}$/.test(values.port) || port > 65535) fail(`--port ${values.port} is not a port number`);

console.log(BANNER); // first output, before the library says anything
console.log(`Login is automatic for one development user, ${DEV_USER} (DEVELOPMENT-ONLY AUTOMATIC LOGIN): there is no login page and no consent screen.`);

const { default: Provider, errors } = (await import(OIDC_MODULE)) as OidcModule;

const dir = mkdtempSync(join(tmpdir(), "clearseal-as-harness-"));
// Last resort for every exit path that does not go through shutdown().
process.on("exit", () => { rmSync(dir, { recursive: true, force: true }); });
let server: Server | undefined;
let closing: Promise<void> | undefined;
function shutdown(code: number): Promise<void> {
  closing ??= new Promise<void>((resolve) => {
    const done = (): void => { rmSync(dir, { recursive: true, force: true }); resolve(); process.exit(code); };
    if (server === undefined) { done(); return; }
    server.closeAllConnections();
    server.close(done);
  });
  return closing;
}
// The handlers stay for the whole run: a second signal during shutdown finds a handler and is ignored.
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) process.on(signal, () => { void shutdown(code); });

try {
  const pki = makePki();
  const caFile = join(dir, "ca.pem");
  writeFileSync(caFile, pki.caPem, { mode: 0o600 });
  let handler: (req: IncomingMessage, res: ServerResponse) => void = (_q, r) => { r.writeHead(503).end(); };
  server = createServer({ key: pki.keyPem, cert: pki.certPem }, (q, r) => { handler(q, r); });
  const srv = server;
  await new Promise<void>((resolve, reject) => { srv.once("error", reject); srv.listen(port, "127.0.0.1", resolve); });
  const issuer = `https://127.0.0.1:${String((srv.address() as AddressInfo).port)}`;

  const kid = `dev-${randomBytes(6).toString("hex")}`;
  const signing = { ...generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" }), kid, alg: ALG, use: "sig" };

  const provider = new Provider(issuer, {
    // Two pre-registered public native clients with one loopback redirect each: no registration feature, no secrets.
    // grant_types is authorization_code only, so there is no refresh token. The id token alg matches the one key.
    clients: [MAIN_CLIENT, SHORT_CLIENT].map((client_id) => ({ client_id, token_endpoint_auth_method: "none", application_type: "native", redirect_uris: [REDIRECT_URI], grant_types: ["authorization_code"], response_types: ["code"], id_token_signed_response_alg: ALG })),
    // The one signing key, made above and held in memory; the library publishes only its public half at /jwks.
    jwks: { keys: [signing] },
    // The library refuses to start without cookie keys of its own; random per run, never stored.
    cookies: { keys: [randomBytes(32).toString("base64url")] },
    // Refuses a request with no code_challenge. The method is S256 by the library's default (plain is refused).
    pkce: { required: () => true },
    // Access tokens live at most 5 minutes (WO §1.1 item 5); the short-lived client's 2 s serves the expiry negative only.
    ttl: { AccessToken: (_ctx: unknown, _token: unknown, client: { clientId: string }) => TTL_S[client.clientId] ?? 300 },
    // Sends the user agent to the development-only automatic login below, which has no page.
    interactions: { url: (_ctx: unknown, i: { uid: string }) => `/interaction/${i.uid}` },
    features: {
      // Refuses to serve the library's built-in login and consent pages (they are not ours to ship).
      devInteractions: { enabled: false },
      resourceIndicators: {
        // RFC 8707: the access token is a JWT whose aud is the requested resource.
        enabled: true,
        // No default resource: a request without `resource` is refused. With several at once the library issues an opaque
        // (not JWT) token, which a node refuses as malformed (FEEDBACK §1 Q2).
        defaultResource: (_ctx: unknown, _client: unknown, oneOf?: string | string[]) => (Array.isArray(oneOf) ? undefined : oneOf),
        // The token request takes the resource the user granted, so a client need not repeat it exactly.
        useGrantedResource: () => true,
        // The allow-list: any resource not named on the command line is invalid_target. scope is what the grant carries.
        getResourceServerInfo: (_ctx: unknown, indicator: string) => {
          if (!resources.includes(indicator)) throw new errors.InvalidTarget();
          return { scope: "mcp", audience: indicator, accessTokenFormat: "jwt", jwt: { sign: { alg: ALG } } };
        },
      },
    },
  });
  const live = provider.callback();
  handler = (req, res) => {
    const m = /^\/interaction\/([A-Za-z0-9_-]+)$/.exec(new URL(req.url ?? "/", issuer).pathname);
    if (m === null) { live(req, res); return; }
    developmentOnlyAutomaticLogin(provider, req, res).catch((e: unknown) => { console.error("as-harness: automatic login failed", e); if (!res.headersSent) res.writeHead(500).end(); });
  };

  console.log(`Listening on ${issuer} (loopback only, HTTPS, a CA made just now). Access tokens: ${ALG} JWT, at+jwt, 300 s, no refresh token.`);
  console.log(`Clients (public, PKCE S256 required, redirect ${REDIRECT_URI}): ${MAIN_CLIENT}; ${SHORT_CLIENT} (2 s tokens, for the walkthrough's expiry check only).`);
  console.log("Resources this server issues for (anything else is invalid_target):");
  for (const r of resources) console.log(`  ${r}`);
  console.log("Settings for a teaching node (copy these lines; a node serves one resource, so take the AUTH_AUDIENCE line that is its own):");
  console.log(`AUTH_ISSUER=${issuer}`);
  console.log(`AUTH_JWKS_URL=${issuer}/jwks`);
  for (const r of resources) console.log(`AUTH_AUDIENCE=${r}`);
  console.log(`AUTH_JWKS_CA_FILE=${caFile}`);
  console.log("AUTH_REQUIRE_AT_JWT=true");
  console.log(`AUTH_ALGS=${ALG}`);
  console.log("ready");
} catch (e) {
  console.error(`as-harness: start failed: ${e instanceof Error ? e.message : String(e)}`);
  await shutdown(1);
}

// DEVELOPMENT-ONLY AUTOMATIC LOGIN AND CONSENT. It signs in one fixed user and grants whatever the request
// asked for, with no page and no check. This is what makes the server a development tool and not an
// authorization server: never copy it.
async function developmentOnlyAutomaticLogin(provider: ProviderLike, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const details = await provider.interactionDetails(req, res);
  const { prompt, params, grantId } = details;
  const grant = grantId === undefined ? new provider.Grant({ accountId: DEV_USER, clientId: params.client_id }) : await provider.Grant.find(grantId);
  if (grant === undefined) throw new Error("grant vanished");
  if (prompt.details.missingOIDCScope !== undefined) grant.addOIDCScope(prompt.details.missingOIDCScope.join(" "));
  for (const [indicator, scopes] of Object.entries(prompt.details.missingResourceScopes ?? {})) grant.addResourceScope(indicator, scopes.join(" "));
  const id = await grant.save();
  await provider.interactionFinished(req, res, { login: { accountId: DEV_USER }, consent: { grantId: id } }, { mergeWithLastSubmission: false });
}
