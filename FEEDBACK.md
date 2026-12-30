# FEEDBACK — CSR-WO-6000: the entitlement spike, against two issuers

- **Part one (`-6000a`, merged):** measured 2026-12-27 and 2026-12-28 against the self-hosted issuer the gate named,
  run for the spike on loopback on the build host.
- **Part two:** measured 2026-12-30 against a sandbox environment of the hosted issuer, which the gate set up for the
  spike, reached over the internet as any client reaches it.

Everything here is names, shapes, counts and verdicts. No token, secret, client id, subject, email, key, host name,
tenant or environment name is in this file, the spike, a commit or the PR.

**The answer.**
- **The key is (subject, `client_id`)**, read from the access token's top-level `sub` and `client_id`. Both issuers
  put `client_id` in every access token, and neither puts `azp` in one.
- **The node's audience check (C3) and its delegation check (C8) held against every token either issuer minted.**
- **The node cannot rely on the issuer to keep a grant to one node.** `-6001`'s map, naming the clients each node
  serves, does that work. §1 gives five rules for a node operator, and a self-check to run against any sign-in provider.
- **No machine token from the hosted issuer reached a node** (T2, T3).
- §1 is the recommendation for `-6001`. It is **no longer provisional**, except where a test below says not run.

**The flag of 2026-12-27, and its fix.** Part one stopped at a flag-and-stop, a node accepting a token it should
refuse. The report went to the gate privately, fix first. The fix is `CSR-WO-3007` (C8, merged): the node refuses a
token that names an acting party.

## Set-up

### The self-hosted issuer (part one)

- **The issuer.**
  - It runs from an image pinned by digest, past the two-week age floor, rootless, through the build host's memory-capped
    runner (1 GiB, no swap, 512 tasks).
  - Its storage is a local file database. Its only listener is on 127.0.0.1.
  - No system service was installed, started or changed.
  - Settings changed from the defaults, for loopback: cookies without TLS; dynamic client registration on (for T1); the
    allowed origins for the loopback callback.
- **Identities, by role.**
  - **user-1 and user-2:** signed-up users, with a fresh login for every token.
  - **The first-party client:** the issuer's own configured client, through which users log in.
  - **agent-a and agent-b:** machine clients made by the admin. They are confidential, use `client_credentials`, and
    are allowed the scopes `openid` and `tools:read`.
  - **The registered client:** for T1 and T7, a client the stock MCP client registered itself.

### The hosted issuer (part two)

- **The environment.** A sandbox environment, set up by the gate for this spike, that serves no live sign-in.
  - Two resources registered by the gate, one for node A and one for node B. A third, node C's, is left unregistered
    on purpose.
  - Turned on: dynamic client registration, client ID metadata documents, and password sign-in. Sign-up and MFA are off.
  - The spike created only what the gate approved, and deleted all of it at the end (Gates). It changed no setting,
    resource or organisation.
  - Every call to the issuer's own endpoints went over the internet, as any client's would. The build host was never
    exposed.
- **Identities, by role.** Each was created for the spike and deleted at its end.
  - **user-1 and user-2:** users with a password, each signed in by password on the issuer's hosted sign-in page, in a
    fresh browser for every token.
  - **The first-party app:** a confidential first-party client with a loopback redirect, through which users sign in.
  - **agent-a and agent-b:** machine clients, confidential, using `client_credentials`.
  - **client-1 and client-2:** public clients registered dynamically, for the consented case of T2.
  - **The registered client:** for T1 and T7, a client the stock MCP client registered itself.
- **The browser.**
  - It is the build host's own pinned headless browser, installed by root.
  - It runs with its sandbox on: on every sign-in, the renderer ran in its own user namespace under a seccomp filter.
  - It is driven over its DevTools pipe, so it opens no port. The sign-in values reach it only over the pipe.
  - It is held to the issuer's origin: any navigation elsewhere is blocked.
  - The redirect to the loopback callback is caught by request interception, so nothing listens there.
  - The driver is in the build host's scratch, not the repository.

### The nodes, for both issuers

- **For §0 and T2 to T6:** node A and node B, each the core's own `JwtVerifier`, unchanged, judging real tokens
  (`spikes/6000-entitlement/node-verdict.ts`). Each is configured with its own audience (`AUTH_AUDIENCE`, a URL of its
  own; for the hosted issuer, the resource the gate registered for it). Everything else is at its default: maximum
  lifetime 86,400 s, skew 60 s, the default algorithms, and `at+jwt` not required.
- **For T1 and T7:** the core's own transport, with one tool that answers with the caller's principal
  (`spikes/6000-entitlement/e2e.ts`).
  - For the self-hosted issuer it ran at a loopback URL.
  - For the hosted issuer it ran under its registered https resource name. A TLS front on 127.0.0.1, with a certificate
    from a throwaway CA, passes each connection to it. The client's own fetch dials 127.0.0.1 for that name, so the name
    never reaches a resolver. No system file, resolver or hosts entry was touched.
  - The client reaches two parties and nothing else: the node and the issuer.
- **The key set, for both:** the spike serves the issuer's key set to the verifier over loopback TLS from a throwaway
  CA (`loopback-jwks.ts`), fetching it from the issuer each time the verifier asks. The node refuses a key-set URL
  that is not `https:` (J1).

## §0. What each issuer's discovery and tokens carry

The hosted issuer's column gives only what `-6001` needs: the forms of subject, client and audience, and `act`.

| Row | Self-hosted issuer | Hosted issuer |
|---|---|---|
| Issuer | `iss` is the issuer's URL, string-equal to its discovery `issuer` and to `AUTH_ISSUER`, in every token. | — |
| Audience | `aud` is a string: the one resource the client named (RFC 8707), at authorize and token alike. With no resource, it is the first-party client's id. | `aud` is a string: the node's own resource, for a user token requested for it. Machine tokens carry one issuer-wide value instead, which no node is configured with. |
| Subject | A user: a string of 36, the same across refresh and a new login. A machine client: its own client id. | A user: a string, the same across refresh, a new login and every client. A machine client: its own client id. |
| Client claim(s) | `client_id` in every access token: the client that obtained it, and for an exchanged token, the acting client. There is no `azp` in an access token; the id token has `azp`. | `client_id` in every access token, the client that obtained it; for an exchanged token, the client that asked, which `act.sub` names too. There is no `azp`. |
| Scope or roles | `scope` is an **array** of strings, not a space-separated string. Users also carry `roles` and `allowed_roles`, each an array. A custom scope (`tools:read`) reaches a machine client's token. | — |
| Lifetime | Access tokens 1,800 s; exchanged tokens 300 s. Refresh tokens rotate, and reuse of one is refused (`invalid_grant`). | — |
| Signing | RS256. The header has `kid`, and `typ` `JWT` for login and machine tokens, `at+jwt` for exchanged ones. | — |
| Key rotation | A primary key, plus a secondary public key published beside it. A restart with a new primary and the old one secondary publishes both; withdrawing the old one is a restart without it. | — |
| Delegation | Token exchange (RFC 8693) is offered in discovery and on by default. I found no setting that turns it off. An exchanged token records the acting client in `act` (`act.sub`). Impersonation, an exchange without an actor token, is refused. | Token exchange is offered. An exchanged token records the acting client in a top-level `act` (`act.sub`). |
| Registration | RFC 7591 dynamic registration and client ID metadata documents are each offered by a setting, and each is off by default. | — |

## The tests

### T1, client registration

**Self-hosted issuer: measured, local client only.**

The stock MCP client connects without a hand-made client, once the issuer's dynamic registration is on. The client is
`@modelcontextprotocol/client` 2.5.0, pinned in the spike's own lockfile (Gates), with its own `Client`, Streamable
HTTP transport and OAuth flow. The spike's host gives it only storage and the user's browser.
- **The sequence the client made, unaided:**
  1. its first request to the node got 401;
  2. it read the node's protected-resource metadata, then the issuer's metadata;
  3. it registered itself at the issuer's registration endpoint (201): a public client, with no secret and token
     endpoint auth method `none`;
  4. it asked for authorization with PKCE S256 and `resource` set to the node's URL.
- **Client ID metadata documents:** the issuer's metadata says they are not supported, so the client fell back to
  registration, as it should.
  - **Not run with the setting turned on.** The issuer must fetch the document from an `https` host it can reach, and
    from its container on loopback it cannot reach the build host.
- **Three things a deployment must know:**
  - Registration is an **unauthenticated write endpoint** when turned on, as the issuer's own help says. Anyone who can
    reach it can register a client.
  - A self-registered client gets a **consent screen** at its first authorization, which the client asks for
    (`prompt=consent`). The user must approve it.
  - The issuer **requires `state`** (400 without it). The client sends `state` only when its host provides one (the
    provider's optional `state()`), and leaves checking it to the host. A host that does not provide it cannot sign in
    to this issuer.
- **One thing a host must give the client:** its discovery state, kept beside the PKCE verifier. Without it the client
  warns that it cannot check, on the callback, that the code came from the authorization server it discovered. This
  issuer does not advertise RFC 9207's `iss` in the authorization response, and its callback carries none, so that
  check is the client's only defence against an authorization-server mix-up here. The spike's host keeps the state,
  and the check ran.

**Hosted issuer: measured; client ID metadata documents not run.**

- **The same stock client, unaided, against node A and against node B:**
  1. its first request got 401;
  2. it read the node's protected-resource metadata, then the issuer's metadata;
  3. it registered itself: a public client, with no secret;
  4. it asked for authorization with PKCE S256 and `resource` set to the node;
  5. user-1 signed in and consented;
  6. the callback carried the code and the `state` the host sent.
- **Client ID metadata documents: not run.** The issuer must fetch the document from a public `https` URL, and
  serving one from the build host would expose it. The stock client registered dynamically, because its host gave it
  no metadata URL.
- **The host must keep `state` and the discovery state** for the client, as with the self-hosted issuer.

### T2, audience binding

**Self-hosted issuer: measured.**

- A token asked for a resource carries that resource as its audience, not the issuer's own client.
- **The issuer does not refuse an unregistered resource**: it binds a token to whatever resource the client names. It
  has no list of registered resources. So the node's audience check (C3) is the only thing standing between a token and
  the wrong node, and it holds (below).
- **Refresh:** a plain refresh keeps the binding. A refresh naming another resource, or an unregistered one, is refused
  (400 `invalid_target`).
- **The sibling check, 32 cases:** user-1 and user-2 by login, and agent-a and agent-b by `client_credentials`, each
  bound to node A, node B, an unregistered resource, or none. Each node accepted only the tokens bound to its own
  audience and refused every other with `aud`. Machine tokens behave the same.

**Hosted issuer: measured.** C3 held in every one of 64 node verdicts.

- **The sibling check, 32 cases:** user-1 and user-2, each with a fresh sign-in, bound to node A, node B or none; and
  agent-a and agent-b by `client_credentials`, naming node A, node B, the unregistered resource, both, or nothing.
  The nodes accepted 4 of the 32, two each: the user tokens bound to that node, with principal = subject. They
  refused the other 28 with `aud`.
- **No token bound to the unregistered resource, or to two resources, was issued.**
- **Machine tokens reached no node.** Every one carried the issuer-wide audience, and every node refused every one
  with `aud` (§1).
- **A self-registered client's grant stayed with the node it was consented for.** No attempt to redeem it or refresh
  it for the other node gave a token, and one client could not use another client's grant.
- **The other 32 verdicts,** beyond the sibling check: each node accepted only tokens bound to its own resource, with
  principal = subject, and refused the rest with `aud`. A token bound to a node does not say which node the user
  signed in for, so §1's rules apply.

### T3, agent identity

**Self-hosted issuer: measured.** One machine client per agent: each has its own subject, equal to its own client id,
distinct from the other agent's. A custom scope reaches its token. No claim states that a token is a machine's rather
than a user's. The rule that holds by construction is that a machine's subject equals its `client_id`, and a user's
never does. The two subjects have the same shape. Here, machine tokens also carry no `roles`, but that is this
issuer's profile, not a marker.

**Hosted issuer: measured; the custom scope not run.**
- **Identity:** one machine client per agent, each with its own subject, equal to its own `client_id`, distinct from
  the other's. The same rule holds: a machine's subject equals its `client_id`, and a user's never does.
- **The custom scope: not run.** It needs an environment-level change, which the gate did not approve.

### T4, claim stability

**Self-hosted issuer: measured.** A user's subject and client are unchanged across refresh and a new login. A machine
client's are unchanged across new tokens.

**Hosted issuer: measured.**
- A user's subject is unchanged across refresh, four new sign-ins, and every client the user signed in to: the
  first-party app and the self-registered ones.
- A token's client is unchanged across refresh.
- A machine client's subject and client are unchanged across new tokens.
- The stock client's own refresh (T7) kept subject, client and audience.

### T5, token exchange

**Self-hosted issuer: measured; the flag, and its fix.** This issuer offers token exchange (RFC 8693) by default,
without asking the user, and records the acting client in a top-level `act`. Before `-3007`, a token minted by token
exchange for another node was served as its subject, because C7 took `sub` as the whole principal. With C8, every such
case is refused with reason `act`. Measured again on 2026-12-28 with fresh tokens, against `main` at `35d061b`: four
exchanged tokens, each refused `act` at the node it was bound to and `aud` at the other, where each had been accepted
as its subject before C8. The plain-login sibling matrix still refuses by `aud`: each node accepts a token bound to its
own audience, with principal = subject, and refuses every other with `aud`.

**Hosted issuer: measured.** Settled by one request, as the gate asked.
- **The request:** a client exchanged user-1's token, bound to node A, for one naming node B.
- **What came back:** a token bound to node B, with the user's subject, and a top-level `act` naming the client that
  asked.
- **The verdicts:** node B refused it `act` (C8), and node A refused it `aud`.
- The adversarial pass tried the other variants (below): C8 refused every exchanged token.

### T6, lifetime and revocation

**Self-hosted issuer: measured.**
- **Lifetime.** The issuer's 1,800 s tokens are accepted at the default `AUTH_MAX_TOKEN_LIFETIME_S` (86,400) and at
  1,800. They are refused (C4a's horizon) at 1,500 and 600. Exchanged tokens live 300 s.
- **Revocation.**
  - The issuer revokes access and refresh tokens. A revoked refresh token cannot be used, but a refresh still works
    after only its access token is revoked.
  - **The node cannot learn of a revocation before expiry.** Introspection answers active only when the token's audience
    is the calling client, and client ids are assigned by the issuer. So no node can introspect a token bound to its
    own resource.
  - The node accepted, until each expired: a revoked user access token, an access token whose refresh token was
    revoked, and a revoked machine token, each with principal = subject.

**Hosted issuer: measured.**
- **Lifetime.** Its tokens are accepted at the default `AUTH_MAX_TOKEN_LIFETIME_S`. They are refused (`exp-horizon`)
  once the bound plus the 60 s skew is shorter than the time a token has left.
- **Revocation.** The node cannot learn of a revocation before expiry. It accepted each token revoked in any way tried
  until `exp` plus the skew, then refused it `exp`.
- **Introspection.** The issuer gives a node no identity of its own, so no node can introspect a token bound to its
  own resource with credentials of its own (§1).

### T7, end to end

**Self-hosted issuer: measured.**
- **The flow.** The node's 401 and protected-resource metadata led the stock client, through T1's registration and the
  user's consent, to a tool call that succeeded.
  - The token was bound to the node, its `client_id` was the registered client, and it lived 1,800 s.
  - The tool's principal was the token's own subject.
- **The signing-key rotation, end to end.** The issuer was restarted with a new primary key and the old one still
  published. The client then refreshed by itself, from its refresh token.
  - The new token was signed by the new key and kept its subject, client and audience.
  - The node fetched its key set once, for the key it did not know, and accepted the next call at once. In a second run,
    where the new key was already published when the node first fetched, it accepted with no fetch.
- **The rotation's other steps, with one verifier and `AUTH_JWKS_TTL_S` 30, across three issuer restarts** (2026-12-27):
  - a token signed by the old key is accepted for as long as the key is published;
  - one signed by the new key is accepted as soon as the new key is published;
  - once the old key is withdrawn, its token is accepted until the cache's TTL runs out, then refused (unknown key).

**Hosted issuer: measured; the key rotation not available.**
- **The flow, against node A and against node B, each under its registered https name.** The node's 401 and
  protected-resource metadata led the stock client, through T1's registration and user-1's consent, to a tool call that
  succeeded.
  - The token was bound to that node, and its `client_id` was the registered client.
  - The tool's principal was the token's own subject.
- **Then a refresh,** in place of a rotation. The client refreshed by itself, and its next call succeeded, with subject,
  client and audience kept. The node did not fetch its key set again.
- **The signing-key rotation: not available** within what the gate approved, so how this issuer rotates was not
  established. The JWKS cache's behaviour across a rotation is measured on the self-hosted issuer only.

## §1. The recommendation `-6001` is built from

### The key

- **The entitlement map keys on (subject, `client_id`)**, read from the access token's top-level `sub` and
  `client_id`.
- **A token with no `client_id` is refused** (N2). Neither issuer gave a reason otherwise.

### Five rules for a node operator

1. **Don't rely on the issuer to keep a grant to one node.** A node's own audience check is necessary, but not enough.
2. **Admit clients per node:** `-6001`'s map names the clients each node serves.
3. **Never give a node the issuer's first-party client secret,** the trusted client that needs no consent, for
   introspection or anything else.
4. **Don't rely on refresh-token rotation** to detect a stolen refresh token.
5. **Don't rely on the consent screen** to tell a user which node they are letting a client into.

### A self-check, for your own sign-in provider

Run this against the provider your nodes trust, with two servers, A and B, each registered as its own resource:
1. For each kind of client you allow (your own trusted app, self-registered apps, machine apps), get a token for A.
2. From that same grant, try to get a token for B: name B when the code is redeemed, and again at a refresh.
3. Give any token you get to B, and see what B's audience check says.

If any attempt yields a token that B accepts, treat the provider as not binding grants to one server, and rely on
the per-node client map (rules 1 and 2).

### What the verifier must add, as `CHECKS.md` rows with red-proofs

- **The principal carries the client.** `client_id` is required, a string of bounded length, and carried into the
  principal beside the subject, so the map can see which client is calling.
- **The map names the clients each node admits, by `client_id`.** This is now the load-bearing rule, not a refinement.
  - At both issuers, any client a user signs in to or consents to is that user at the node. Only `client_id` differs.
  - A token bound to a node does not say which node the user signed in for (T2, rule 1).
  - So a node that admits a user must also admit the client. It must never admit by a name a client registers, by
    `scope`, or by the subject alone.
- **Delegation stays refused (C8)** unless `-6001` decides to accept it where the map grants the pair (the user's
  subject, the acting client in `act.sub`), with the principal carrying both.
  - Both issuers record the actor in a top-level `act`. Accepting it is the gate's call.
- **A machine and a user are told apart, by construction, only by `sub` equal to `client_id`.** This holds at both
  issuers. If the map is to treat them differently, that is the rule it has to state. No claim common to both says it.
- **`scope` is a free claim.** The map grants nothing by `scope`. The self-hosted issuer sends an array. If `-6001`
  reads it, it accepts both an array and a space-separated string (RFC 9068's form), or it states which it accepts.
- **No new audience rule.** C3's exact comparison held against every token from both issuers. The one-audience-per-node
  rule stands.

### What the hosted issuer means for agents

- **Its machine tokens reached no node** (T2). Under one audience per node, an agent could not reach a node with
  `client_credentials` at that issuer, as measured. Whether an environment-level change alters that was not tried (T3).
- Two ways a deployment on it could still serve agents. **Which, if either, is the gate's call at `-3001`:**
  - an agent acting through a client that a user consents to (the self-registered path), which the map admits by its
    `client_id` for that user;
  - agents on an issuer that binds machine tokens to a resource, as the self-hosted one does.
- **What it must not do:** configure a node with the issuer-wide audience. Tokens of every kind of client can carry
  it, so that would end the one-audience-per-node rule.

### The recipe sketch for `-3001`, per issuer

- **The self-hosted issuer.**
  - **One audience per node:** each node's own resource URL. The issuer binds to any resource named, so nothing at
    the issuer enforces this.
  - **Turn registration on** only where clients must register themselves, knowing it is an unauthenticated write.
  - **State the default-on exchange** as the known limit C8 covers.
  - **Keep `AUTH_JWKS_TTL_S` short enough** that a withdrawn key stops working in the time the operator wants.
  - **Revocation:** tokens live their 1,800 s regardless, so a short issuer lifetime is the only revocation lever.
  - **Measure again** on its next release past the age floor. The release after the one measured is a security
    release, and it had not reached the age floor.
- **The hosted issuer.**
  - **One audience per node:** register each node's resource URL with the issuer, and configure the node with exactly
    that URL.
  - **Stock clients register themselves:** dynamic registration on. It is an unauthenticated write.
  - **Follow the five rules,** and run the self-check against the deployment's own environment.
  - **Revocation:** a short token lifetime is the revocation lever.
- **Fit.** Both fit without anyone building or maintaining a provider. The self-hosted issuer is a container and
  settings; the hosted one is an environment, resources and settings. **The issuer a deployment uses stays the gate's
  call at `-3001`.**

**Not measured, so not in this recommendation:** client ID metadata documents at both issuers (T1), key rotation at
the hosted issuer (T7), and a custom scope on its machine clients (T3).

## Adversarial pass

### Part one: the self-hosted issuer

Two fresh subagents, on loopback only and with tokens this issuer mints, found **no finding** between them. The first
covered the first-party client, the machine clients and exchange. The second covered the first's one gap: a
self-registered client's path through the user's consent. I re-ran a part of each myself, and they matched.

**First pass,** about 150 attempts to make a node accept a token it should refuse. **No finding.** Every acceptance
was a token bound to that node's own audience with no `act`, and its principal was the token's own subject.
- **Another node's audience.**
  - Two resources at authorize are refused, and so is a resource at the token step that differs from the one at
    authorize.
  - An `audience` parameter is ignored. No path produced an array `aud`.
  - Other spellings of a node's URL (case, a trailing slash, a query, percent-encoding, a dot segment, an explicit port)
    are bound by the issuer as the literal string given, and the node refuses them (`aud`), because C3 compares exactly.
  - The implicit flow is on (`token` in `response_types_supported`), but its tokens carry no node's audience, and the
    node refuses them. An id token used as a bearer token is refused too.
- **A refreshed token moved.**
  - A refresh naming another resource is refused (`invalid_target`), and a refresh by another client is refused
    (`invalid_grant`).
  - A refresh of an unbound grant that names a resource stays unbound.
- **An exchanged token whose subject hides its caller.** Every exchange the issuer granted carried a top-level `act`,
  and the node refused each with `act`; impersonation was refused in every variant. **No path gave a token for a node
  with a user's subject and no `act`.**
- **A machine token passed off as a user.** A machine client cannot obtain a user's subject:
  - a password, implicit, JWT-bearer or device grant is refused;
  - extra parameters naming a user are ignored;
  - a dynamically registered client is refused `client_credentials` and exchange at registration.
  The node serves a machine token, bound to it, as the machine (principal = its own client id).
- **Not tried:** forged or altered tokens (out of the brief, which keeps to what the issuer mints) and rate limits
  beyond one 429.
- **Side effects at the throwaway issuer:** many tokens, and four self-registered clients, all destroyed with it.

**Second pass: self-registered clients**, run after `main` was merged, about 50 attempts. Every acceptance
was a registered client's own authorization, approved by the user, bound to that node, with principal = subject and no
`act`.
- **The wrong node.**
  - A resource at the token step that differs from the one at authorize, or is missing there, is refused.
  - Two resources and an `audience` parameter are refused.
  - A refresh naming another resource is refused (and the refresh token is spent).
  - A refresh with `audience` or a new scope keeps the binding.
  - An unbound token, or one bound to an unregistered resource, is refused by the node with `aud`.
- **Cross-client use.** Each of these is refused:
  - a code or a refresh token redeemed by another registered client, the first-party client's code or refresh token
    redeemed by a registered client, and the reverse;
  - a code replayed, a redirect URI that differs, a wrong or missing PKCE verifier, and an authorization without PKCE.
  A client registered under the first-party client's name gets its own `client_id`, and a `client_id` asked for at
  registration is ignored.
- **Consent.**
  - A registered client is shown the consent page every time.
  - A denial gives no code. A consent id cannot be replayed, approved after a denial, or approved from another user's
    session, or with none.
  - `prompt=none` gives `consent_required`, and flags asking to skip consent are ignored.
- **Registration.** Only public clients with the code and refresh grants may register. Machine grants, exchange,
  confidential auth methods and token response types are refused, and fields naming a subject, an actor or trust are
  ignored. So a self-registered client cannot reach exchange or `client_credentials`.
- **Not tried:** a redirect to a non-loopback `https` URI (which registration accepts), because it needs a listener off
  loopback; and concurrent double-submits of one consent.

### Part two: the hosted issuer

A fresh subagent, with tokens this issuer mints, made about 135 attempts to make a node accept a token it should
refuse. It was given the minting helpers and the apps' credentials, and never the management credential. Its nodes ran
on loopback only, and it reached only the issuer. **No node failed.**
- Every one of its 14 node acceptances was a token bound to that node's own resource, with principal = subject.
- Every exchanged token the issuer granted carried a top-level `act`, and C8 refused every one.
- No machine token reached a node.

I recounted these from its log, which holds no values. What it found about the issuer is folded into §1's rules.

## Reduction pass

### Part one

Reduction pass (diff): −10 net · 6 duplicates removed · 0 dead paths removed · 0 protected kept · 2 findings below

Second round (the pinned client and this round's text): −3 net · 4 duplicates removed · 0 dead paths removed · 0
protected kept · 0 findings left. All six cuts proposed were taken, the last of them a claim about the core's older
SDK, which the spike no longer runs.

- **Taken:**
  - One JWT decoder (`jwtPart`, in `loopback-jwks.ts`) replaces three copies.
  - Five sentences of this file that stated a fact twice are cut.
  - The sixteen verdicts and the end-to-end run, rotation included, were run again after the cut, with the same result.
- **Not taken:**
  - `e2e.ts`'s second call after the key set's TTL did not run here, because the node accepted at once. It stays for part
    two, whose issuer may not be fetched again for a key the node does not know.
  - The spike's `package.json` description stays, as the earlier spikes' do.

### Part two

Reduction pass (diff): −25 net · 11 duplicates removed · 2 dead paths removed · 0 protected kept · 0 findings left

A fresh subagent proposed 15 cuts. All were taken, the last index of tests not run shortened to one line rather than
dropped, because §1 must name what it does not cover.
- **Code, −13:**
  - the key-set fetch is one mechanism for both source kinds, the platform's `fetch`, in place of an http client and
    a second branch;
  - an export no other file uses is dropped, and its comment corrected;
  - two comments that repeated the file's header are cut, and two one-use temporaries are inlined.
- **Prose, −12:** nine passages of this file that stated a fact twice, and one pointer to the section before it.
- **Proof:** after the cuts, the stock client's run end to end against node A, and a batch of four verdicts, gave the
  same results. The key set was also served from a loopback `http` source, as part one used, and gave the same
  verdicts; an `http` source off loopback is still refused.
- **Not taken:** `e2e.ts`'s second call past the key set's TTL ran in neither part. It stays for an issuer whose
  rotation can be run.

## Gates

### Part one

- **Scope fence:** nothing under `packages/` changed. No production environment or node was touched, and the build
  host was never exposed: the issuer, the node and the client stayed on 127.0.0.1.
- **The spike's lockfile, audited by hand before commit:** 14 packages, `@modelcontextprotocol/client` 2.5.0 and its 13
  dependencies, resolved with `--before` the age floor and with install scripts off.
  - Each was checked against the registry: published on or before 2026-12-14, resolved from the public registry, and
    with a `sha512` integrity hash.
  - None has an install script.
  - `npm audit` on the lockfile alone scanned all of them and reports none at any severity.
  - The newest release, 2.6.0 (2026-12-17), fails the age floor and is not used.
- **The issuer-specific half stays off the repository:** its admin and login calls, the browser stand-in and the run
  script are in the build host's scratch, with every credential in mode-600 files, and they are destroyed with the
  issuer.
- **Before the push:** the full `node scripts/check.mjs` passed on the merged tree (25 steps, each exited 0); the spike
  lints and typechecks under its own `tsconfig.json`, with its `node_modules` removed, as CI runs it; the leak gate is
  clean on the tree and the history.
- **A CI failure, fixed.** The first push with the pinned client failed lint on CI: `e2e.ts` imported the client
  statically, CI installs only the root lockfile, and so the client's types did not resolve. Lint had passed here
  only because the spike's own `node_modules` was present. `e2e.ts` now declares the slice of the client it uses, as
  `spikes/2010-interop` does, and loads the client by a dynamic import.
  - The specifier is a literal. A computed one, as `2010-interop` uses, is a load the core's one-door test (NODE-12)
    must list, and that list is under `packages/`, outside this spike's fence; the full check caught it.
  - T1 and T7 ran again after the change to a declared slice, with the same results. The specifier's spelling changed
    after that run; it names the same module, whose four exports the spike uses were checked to load.
  - The spike's own typecheck needs its `node_modules`, as its run does; the repository's lint does not.

### Part two

- **Scope fence:** nothing under `packages/` changed. No production environment or node was touched.
  - The build host was never exposed. The nodes, their TLS fronts and the key-set proxy bound 127.0.0.1 only, and the
    browser opened no port.
  - No system file, resolver or hosts entry was touched.
  - Only the issuer was reached beyond loopback, over the internet.
- **The environment, back as it was.** Every object the spike created was deleted. Listing again then showed
  0 users and 0 test applications, with the organisation and the two registered resources unchanged. No setting was
  changed.
  - **Users: 4 deleted.** user-1 and user-2, and an earlier pair replaced during set-up.
  - **Applications: 15 deleted.**
    - The first-party app, and two earlier versions of it replaced during set-up.
    - agent-a and agent-b.
    - Ten self-registered clients: client-1 and client-2 for T2, three by the stock client (T1, T7 and the reduction
      pass's re-run), and five by the adversarial pass.
- **The management credential** was read only from its file, after its owner and mode were checked, and only into a
  request header in the process making the call. It was never in an argument, the environment, a file, a log or
  output. No scratch file holds it.
  - Every scratch file that held a token, a client secret or a password was shredded at the end.
  - The issuer-specific half, its management calls, the browser driver and the run scripts, stays in the build host's
    scratch, not the repository.
- **The spike's lockfile is unchanged** from part one: no new dependency.
- **Before the push:**
  - the full `node scripts/check.mjs` passed, with the spike's `node_modules` moved out as CI runs it (25 steps, each
    exited 0);
  - the spike lints and typechecks under its own `tsconfig.json`;
  - the leak gate is clean on the tree and the history;
  - every deletion stub applies.
