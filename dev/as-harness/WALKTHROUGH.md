# Walkthrough: a real authorization server, an audience-bound token, and a teaching node that checks it

**DEVELOPMENT AUTHORIZATION SERVER — NOT A PRODUCT.** The server this walkthrough starts has no identity, consent, storage,
revocation or key custody. It signs in one fixed development user without asking (its automatic login is labelled
DEVELOPMENT-ONLY AUTOMATIC LOGIN), keeps everything in memory, and makes its keys at start. Never point a deployed node at it.

## What this proves, and what it does not

It proves that a real third-party authorization server (oidc-provider, one pinned version) issues an audience-bound JWT access
token through the authorization-code flow with PKCE (S256) and a resource indicator (RFC 8707), and that the core's verifier,
configured by nothing but the `AUTH_*` values the server prints and one CA file, accepts that token and refuses three that
differ in one respect each: another audience, an expired lifetime, a signature made by a key the server never published. Each
refusal is read from the node's reply to the call, and from the audit line the node wrote for it.

It does not prove that this server is an authorization server (it is not one: no identity, consent, storage, revocation or key
custody), that any other server works (one library, one version), or anything about dynamic client registration (a client is
pre-registered, and the library's registration feature is off). It runs on loopback only, over HTTPS with a CA made at start.

## The program, in one command

```
npm ci --ignore-scripts && npm ci --ignore-scripts --prefix dev/as-harness && npm --prefix dev/as-harness run walkthrough
```

It starts the server and a teaching node, runs the eleven steps below, prints each as what was tried, what was expected and what
was observed, exits non-zero at the first step that does not hold, and removes everything it made, also when it fails, crashes, or is stopped by SIGINT, SIGTERM, SIGHUP or SIGQUIT (a SIGKILL
cannot be caught, and leaves the two child processes running).
The output under each step is from a real run, with the repository path replaced by `<repo>`. Ports, `kid`, `jti` and times
differ on every run. Tokens and authorization codes are never printed.

## By hand: steps 1 to 3

Run from the repository root, after `npm ci --ignore-scripts` and `npm run build` (the program's npm script builds by itself). Two terminals.

### Step 1. Start the harness

Choose two resource URLs: the one your node will serve, and one other. The server issues only for these (anything else is
`invalid_target`).

```
npm --prefix dev/as-harness start -- --resource http://127.0.0.1:3100/mcp --resource http://127.0.0.1:3101/mcp
```

```
DEVELOPMENT AUTHORIZATION SERVER — NOT A PRODUCT. No identity, consent, storage, revocation or key custody. Never point a deployed node at it.
Login is automatic for one development user, dev-user-1 (DEVELOPMENT-ONLY AUTOMATIC LOGIN): there is no login page and no consent screen.
oidc-provider WARNING: a quick start development-only in-memory adapter is used, you MUST change it in order to not lose all stateful provider data upon restart and to be able to share these between processes
Listening on https://127.0.0.1:39041 (loopback only, HTTPS, a CA made just now). Access tokens: ES256 JWT, at+jwt, 300 s, no refresh token.
Clients (public, PKCE S256 required, redirect http://127.0.0.1:8765/callback): dev-walkthrough-client; dev-short-lived-client (5 s tokens, for the walkthrough's expiry check only).
Resources this server issues for (anything else is invalid_target):
  http://127.0.0.1:3100/mcp
  http://127.0.0.1:3101/mcp
Settings for a teaching node (copy these lines; a node serves one resource, so take the AUTH_AUDIENCE line that is its own):
AUTH_ISSUER=https://127.0.0.1:39041
AUTH_JWKS_URL=https://127.0.0.1:39041/jwks
AUTH_AUDIENCE=http://127.0.0.1:3100/mcp
AUTH_AUDIENCE=http://127.0.0.1:3101/mcp
AUTH_JWKS_CA_FILE=/tmp/clearseal-as-harness-WQz9xN/ca.pem
AUTH_REQUIRE_AT_JWT=true
AUTH_ALGS=ES256
ready
```

`--host` takes `127.0.0.1` and nothing else: any other value exits non-zero before anything is bound.

### Step 2. Start a teaching node with the printed settings

The `AUTH_*` values are the printed lines (`AUTH_AUDIENCE` the one that is this node's own resource); `AUTH_REQUIRE_AT_JWT`
and `AUTH_ALGS` tighten the check and are printed too. The rest is what a teaching node needs to start at all.
`CLEARSEAL_MANIFEST` takes an absolute path.

```
CLEARSEAL_EDITION=@clearseal/teaching CLEARSEAL_MANIFEST="$PWD/pins/teaching.json" AUDIT_STORE=seam-only \
APPROVAL_BACKEND=listener APPROVAL_LISTENER_HOST=127.0.0.1 APPROVAL_LISTENER_PORT=0 \
TEACHING_RESOURCE_URL=http://127.0.0.1:3100/mcp TEACHING_HOST=127.0.0.1 TEACHING_PORT=3100 \
AUTH_ISSUER=<printed> AUTH_JWKS_URL=<printed> AUTH_AUDIENCE=http://127.0.0.1:3100/mcp \
AUTH_JWKS_CA_FILE=<printed> AUTH_REQUIRE_AT_JWT=true AUTH_ALGS=ES256 \
node packages/core/dist/node/cli.js
```

```
[audit-seam] audit-unanchored {"mode":"seam-only"}
[audit-seam] manifest-loaded {"path":"<repo>/pins/teaching.json","sha256":"<64 hex digits>"}
[audit-seam] approval-approver-default {"approver":"operator"}
clearseal-node listening on http://127.0.0.1:3100/mcp
```

### Step 3. An unauthenticated request

```
curl -si -X POST http://127.0.0.1:3100/mcp -H 'accept: application/json, text/event-stream' \
  -H 'content-type: application/json' -H 'mcp-protocol-version: 2026-07-28' -H 'mcp-method: tools/list' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'
```

```
HTTP/1.1 401 Unauthorized
Content-Type: application/json
Content-Length: 66
Cache-Control: no-store
X-Content-Type-Options: nosniff
WWW-Authenticate: Bearer resource_metadata="http://127.0.0.1:3100/.well-known/oauth-protected-resource/mcp"
Date: Sun, 06 Dec 2026 17:27:54 GMT
Connection: keep-alive
```

`401`, and a `WWW-Authenticate` that names the node's protected-resource metadata and carries no `error`: no token was
presented. The node writes no audit line for this request on its own: a refusal no verified principal stands behind is
counted by its reason, and when the 60-second window ends the node writes one line for the window,
`[audit-seam] unauthenticated-burst {"principal":"unauthenticated","count":1,"windowS":60,"reasons":"missing:1"}`
(rate-limit/RULES.md RL-11). Stop both processes (Ctrl-C each); the harness removes its temporary directory when it ends.

## The program: steps 4 to 11

Steps 4 to 8 need an OAuth client, so they are run by the program with the official client
(`@modelcontextprotocol/client`, its main entry only, protocol version `2026-07-28` pinned). Where a browser would be needed, the
program follows the server's redirects itself (login and consent are automatic). The program's own steps 1 to 3 make the calls
above. It also adds `AUTH_CLOCK_SKEW_S=0` to the node, so that the expiry check in step 9 does not wait out the default 60 s of
clock skew; a reader's node keeps the default.

### Step 4. The client's discovery

```
== Step 4 of 11: the official client's discovery
   tried:    @modelcontextprotocol/client 2.4.0 (main entry, protocol 2026-07-28 pinned) connects to http://127.0.0.1:38337/mcp with no token; every request it makes is recorded through its fetch
   expected: it reads the 401 challenge, fetches the protected-resource metadata (200), then the authorization-server metadata (200, S256 the only PKCE method), and asks to be sent to the authorization endpoint (its first connect throws UnauthorizedError, as the client documents)
   observed: POST NODE/mcp -> 401
             GET NODE/.well-known/oauth-protected-resource/mcp -> 200
             GET AS/.well-known/oauth-authorization-server -> 200
             PRM: resource=http://127.0.0.1:38337/mcp authorization_servers=["https://127.0.0.1:43419"]
             AS metadata: authorization_endpoint=https://127.0.0.1:43419/auth token_endpoint=https://127.0.0.1:43419/token code_challenge_methods_supported=["S256"]
             first connect: UnauthorizedError, as documented
PASS step 4: the official client's discovery
```

### Step 5. The code flow with PKCE and a resource indicator

The authorization URL carries `code_challenge_method=S256` and `resource`; the token request carries the `code_verifier` and the
same `resource`. The client declares `scope: "mcp"` in its own metadata, because the node's metadata lists no scope.

```
== Step 5 of 11: the code flow with PKCE and a resource indicator
   tried:    the client's authorization URL fetched by the scripted redirect (login and consent are automatic), then the code redeemed through the client's finishAuth
   expected: the authorization URL's query carries code_challenge_method=S256, a code_challenge, and resource equal to the node's resource; the redirect back carries a code; the token request carries the code_verifier and the same resource; the token endpoint answers a bearer access token
   observed: authorization URL query: {"response_type":"code","client_id":"dev-walkthrough-client","code_challenge":"Ld-lG_BZaPHqRN1dyOY3LjbfxuGGkqipjaw36v2C5Xs","code_challenge_method":"S256","redirect_uri":"http://127.0.0.1:8765/callback","scope":"mcp","resource":"http://127.0.0.1:38337/mcp"}
             login and consent, driven: 303 /auth -> /interaction/ZLev1Muiu8kr46K36Lzw15NeiZzcZ8Pf6owahMi_WlK ; 303 /interaction/ZLev1Muiu8kr46K36Lzw15NeiZzcZ8Pf6owahMi_WlK -> https://127.0.0.1:43419/auth/ZLev1Muiu8kr46K36Lzw15NeiZzcZ8Pf6owahMi_WlK ; 303 /auth/ZLev1Muiu8kr46K36Lzw15NeiZzcZ8Pf6owahMi_WlK -> /interaction/2nPYUG0SmA1kp798G8hciEei_bISphehn4ZW800lJGp ; 303 /interaction/2nPYUG0SmA1kp798G8hciEei_bISphehn4ZW800lJGp -> https://127.0.0.1:43419/auth/2nPYUG0SmA1kp798G8hciEei_bISphehn4ZW800lJGp ; 303 /auth/2nPYUG0SmA1kp798G8hciEei_bISphehn4ZW800lJGp -> http://127.0.0.1:8765/callback
             redirect back: http://127.0.0.1:8765/callback?code=<redacted>&…
             token request body: grant_type=authorization_code&code=<redacted>&code_verifier=<redacted>&redirect_uri=http%3A%2F%2F127.0.0.1%3A8765%2Fcallback&resource=http%3A%2F%2F127.0.0.1%3A38337%2Fmcp&client_id=dev-walkthrough-client
             token response: token_type=Bearer expires_in=300 scope=mcp access_token=<redacted, 497 characters>
PASS step 5: the code flow with PKCE and a resource indicator
```

### Step 6. The token's claims, with the audience

```
== Step 6 of 11: the token's header and claims, with the audience
   tried:    the access token decoded (not verified here: the node verifies it in the next step)
   expected: an ES256 at+jwt whose aud is the node's resource, byte for byte, as a plain string; iss is the server; a lifetime of 300 s; the one development user as sub
   observed: header: {"alg":"ES256","typ":"at+jwt","kid":"AR8c8lJ_5Ck6jmvaWW2gT8emI86JhQHM81Si4vg7QJc"}
             claims: {"jti":"qrjH3Qc-s1WS3ncDiJUM1Lm5KP9D_2JpQceL5GxVVhn","sub":"dev-user-1","iat":1796578849,"exp":1796579149,"scope":"mcp","client_id":"dev-walkthrough-client","iss":"https://127.0.0.1:43419","aud":"http://127.0.0.1:38337/mcp"}
             aud is "http://127.0.0.1:38337/mcp", equal to the resource http://127.0.0.1:38337/mcp
PASS step 6: the token's header and claims, with the audience
```

### Step 7. `tools/list` through the official client

```
== Step 7 of 11: tools/list with the token, through the official client
   tried:    a new client connection to the node, authorized with the saved token, then tools/list
   expected: 200, and exactly the four tools notes.append, notes.publish, notes.read and notes.replace
   observed: negotiated protocol version: 2026-07-28
             tools: notes.append, notes.publish, notes.read, notes.replace
             the same token, tools/list sent directly: status 200
PASS step 7: tools/list with the token, through the official client
```

### Step 8. The same flow for another resource

The server also issues for the second resource; no node serves it. The node refuses that token by its audience.

```
== Step 8 of 11: the same flow for another resource: refused (audience)
   tried:    the same code flow with PKCE and a resource indicator, for http://127.0.0.1:37279/mcp, which the server also issues for and no node serves; the token then sent to the node at http://127.0.0.1:38337/mcp
   expected: the server issues a token whose aud is the other resource; the node answers 401 with error="invalid_token"; the refusal is counted by its reason, aud (step 11)
   observed: the token's aud: "http://127.0.0.1:37279/mcp"
             the node: status 401, WWW-Authenticate: Bearer resource_metadata="http://127.0.0.1:38337/.well-known/oauth-protected-resource/mcp", error="invalid_token"
             the node's audit: no row of its own: counted by its reason into the node's unauthenticated-burst row (step 11)
PASS step 8: the same flow for another resource: refused (audience)
```

### Step 9. An expired token

A real token from `dev-short-lived-client`, whose tokens last 5 s (it exists for this step only). It is accepted once at issue,
then refused after it expires.

```
== Step 9 of 11: an expired token: refused (exp)
   tried:    a real token from dev-short-lived-client (its tokens last 5 s) for http://127.0.0.1:38337/mcp: sent once at once, then again after it expired (the node's clock skew is 0 here, so expiry is exact)
   expected: 200 at once; after exp, 401 with error="invalid_token", counted by its reason, exp (step 11)
   observed: at issue: status 200
             after exp (1796578854): status 401, WWW-Authenticate: Bearer resource_metadata="http://127.0.0.1:38337/.well-known/oauth-protected-resource/mcp", error="invalid_token"
             the node's audit: no row of its own: counted by its reason into the node's unauthenticated-burst row (step 11)
PASS step 9: an expired token: refused (exp)
```

### Step 10. A signature made by a key the server never published

The step-5 token with its header and payload unchanged (same `kid`), re-signed by a fresh key made by the program. The original
is accepted beside it, so the copy fails for its signature only.

```
== Step 10 of 11: a token signed by a key the server never published: refused (signature)
   tried:    the step-5 token's header and payload unchanged (same kid, same claims), re-signed with a fresh ES256 key made here and never published; sent to the node beside the original
   expected: the original: 200; the re-signed copy: 401 with error="invalid_token", counted by its reason, signature (step 11)
   observed: original: status 200
             re-signed: status 401, WWW-Authenticate: Bearer resource_metadata="http://127.0.0.1:38337/.well-known/oauth-protected-resource/mcp", error="invalid_token"
             the node's audit: no row of its own: counted by its reason into the node's unauthenticated-burst row (step 11)
             (header and claims identical; aud "http://127.0.0.1:38337/mcp" is still the node's)
PASS step 10: a token signed by a key the server never published: refused (signature)
```

### Step 11. The refusals' reasons, in the node's audit

A refusal no verified principal stands behind writes no row of its own; it is counted by its reason, and the node writes one
`unauthenticated-burst` row when the 60-second window that holds it ends (rate-limit/RULES.md RL-11). The program waits for
that row, up to 150 s, and reads the reasons from its tally. Steps 3 to 10 take a few seconds, so the wait is most of the run.

```
== Step 11 of 11: the refusals' reasons, in the node's audit
   tried:    waited for the unauthenticated-burst rows the node writes when each 60-second window of refusals ends (CSR-WO-2018)
   expected: the rows' tally names every refusal above by its reason: missing (step 3), aud (step 8), exp (step 9) and signature (step 10); no row carries a token or a claim value
   observed: [audit-seam] unauthenticated-burst {"principal":"unauthenticated","count":5,"windowS":60,"reasons":"aud:1,exp:1,missing:2,signature:1"}
PASS step 11: the refusals' reasons, in the node's audit
```

The run ends with:

```
LEFTOVERS: none
WALKTHROUGH PASSED: 11 of 11 steps held, in 60.8 s
```

## If a step fails

The program stops at the first step that does not hold and names it: `WALKTHROUGH FAILED at step N (title): expected …; saw …`.
It exits non-zero. A missing build is reported first, before anything starts.
