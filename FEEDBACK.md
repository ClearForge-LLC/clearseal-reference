# FEEDBACK — CSR-WO-6000a: the entitlement spike, part one (the self-hosted issuer)

Measured 2026-12-27 and 2026-12-28 against the self-hosted issuer the gate named, run for the spike, on loopback on the
build host. Everything here is names, shapes, counts and verdicts. No token, secret, client id, subject, email, key or
host name is in this file, the spike, a commit or the PR.

**Part one only.** The hosted issuer's rows of §0 and its T1 to T7 wait for part two (`-6000`), and so does the comparison
across issuers. FEEDBACK §1's recommendation is **provisional, from one issuer**.

**The flag, and its fix.** On 2026-12-27 the spike stopped at a flag-and-stop, a node accepting a token it should refuse.
The report went to the gate privately, fix first. The fix is `CSR-WO-3007` (C8, merged): the node refuses a token that
names an acting party, measured again on this branch with `main` merged (T5).

## Set-up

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
- **The nodes.**
  - **For §0 and T2 to T6:** node A and node B, each the core's own `JwtVerifier`, unchanged, judging real tokens
    (`spikes/6000-entitlement/node-verdict.ts`). Each is configured with its own audience (`AUTH_AUDIENCE`, a URL of
    its own). Everything else is at its default: maximum lifetime 86,400 s, skew 60 s, the default algorithms, and
    `at+jwt` not required.
  - **For T1 and T7:** the core's own transport on 127.0.0.1, with one tool that answers with the caller's principal
    (`spikes/6000-entitlement/e2e.ts`).
  - **The key set, for both:** the node refuses a key-set URL that is not `https:` (J1), so the spike serves the
    issuer's key set to the verifier over loopback TLS from a throwaway CA (`loopback-jwks.ts`).

## §0. What this issuer's discovery and tokens carry

| Row | Measured |
|---|---|
| Issuer | `iss` is the issuer's URL, string-equal to its discovery `issuer` and to `AUTH_ISSUER`, in every token. |
| Audience | `aud` is a string: the one resource the client named (RFC 8707), at authorize and token alike. With no resource, it is the first-party client's id. |
| Subject | A user: a string of 36, the same across refresh and a new login. A machine client: its own client id. |
| Client claim(s) | `client_id` in every access token: the client that obtained it, and for an exchanged token, the acting client. There is no `azp` in an access token; the id token has `azp`. |
| Scope or roles | `scope` is an **array** of strings, not a space-separated string. Users also carry `roles` and `allowed_roles`, each an array. A custom scope (`tools:read`) reaches a machine client's token. |
| Lifetime | Access tokens 1,800 s; exchanged tokens 300 s. Refresh tokens rotate, and reuse of one is refused (`invalid_grant`). |
| Signing | RS256. The header has `kid`, and `typ` `JWT` for login and machine tokens, `at+jwt` for exchanged ones. |
| Key rotation | A primary key, plus a secondary public key published beside it. A restart with a new primary and the old one secondary publishes both; withdrawing the old one is a restart without it. |
| Delegation | Token exchange (RFC 8693) is offered in discovery and on by default. I found no setting that turns it off. An exchanged token records the acting client in `act` (`act.sub`). Impersonation, an exchange without an actor token, is refused. |
| Registration | RFC 7591 dynamic registration and client ID metadata documents are each offered by a setting, and each is off by default. |

## The tests

### T1, client registration: **measured, local client only**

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
    from its container on loopback it cannot reach the build host. The hosted client's run waits for part two.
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

### T2, audience binding: **measured**

- A token asked for a resource carries that resource as its audience, not the issuer's own client.
- **The issuer does not refuse an unregistered resource**: it binds a token to whatever resource the client names. It
  has no list of registered resources. So the node's audience check (C3) is the only thing standing between a token and
  the wrong node, and it holds (below).
- **Refresh:** a plain refresh keeps the binding. A refresh naming another resource, or an unregistered one, is refused
  (400 `invalid_target`).
- **The sibling check, 32 cases:** user-1 and user-2 by login, and agent-a and agent-b by `client_credentials`, each
  bound to node A, node B, an unregistered resource, or none. Each node accepted only the tokens bound to its own
  audience and refused every other with `aud`. Machine tokens behave the same.

### T3, agent identity: **measured**

One machine client per agent: each has its own subject, equal to its own client id, distinct from the other agent's.
A custom scope reaches its token. No claim states that a token is a machine's rather than a user's. The rule that
holds by construction is that a machine's subject equals its `client_id`, and a user's never does. The two subjects
have the same shape. Here, machine tokens also carry no `roles`, but that is this issuer's profile, not a marker.

### T4, claim stability: **measured**

A user's subject and client are unchanged across refresh and a new login. A machine client's are unchanged across new
tokens.

### T5, token exchange: **measured; the flag, and its fix**

- **What the issuer allows.** Any confidential machine client can exchange any user access token it holds, whatever its
  audience, for a token bound to any resource the client names. It is delegation, never impersonation: the issuer
  records the acting client in `act`.
  - The exchanged token's subject is the user's, and its `client_id` is the acting client's.
  - The issuer checks that the actor token is the caller's own, that the subject is still active, and that the scope
    narrows. It does not check that the user permitted that client: there is no `may_act` and no consent.
- **What the node did before `-3007`.** It accepted the exchanged token as the user, because C7 took `sub` as the whole
  principal. A token a user meant for node B became, through any machine client, that user at node A.
- **What the node does now.** It refuses any token with a top-level `act` (C8). Measured again fresh on 2026-12-28,
  with new tokens, against `main` at `35d061b`. The issuer granted all four exchanges (200):

  | Token | Node A | Node B |
  |---|---|---|
  | login, bound to node B | refused `aud` | accepted, principal = subject |
  | login, bound to node A | accepted, principal = subject | refused `aud` |
  | login, no resource | refused `aud` | refused `aud` |
  | machine token, no resource | refused `aud` | refused `aud` |
  | exchange by agent-a, subject bound to node B, resource node A | **refused `act`** | refused `aud` |
  | exchange by agent-a, subject unbound, resource node A | **refused `act`** | refused `aud` |
  | exchange by agent-b, subject bound to node B, resource node A | **refused `act`** | refused `aud` |
  | exchange by agent-a, subject bound to node B, resource node B | refused `aud` | **refused `act`** |

  Each **refused `act`** was accepted, as the user, before C8.

### T6, lifetime and revocation: **measured**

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

### T7, end to end: **measured**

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

## §1. The recommendation `-6001` is built from (provisional: one issuer)

- **The key.**
  - The entitlement map keys on **(subject, `client_id`)**, read from the access token's top-level `sub` and
    `client_id`. This issuer puts `client_id` in every access token and no `azp`.
  - **A token with no `client_id` is refused** (N2). Nothing here measured a reason otherwise. Whether the hosted issuer
    names the client the same way is part two's question.
- **What the verifier must add,** as `CHECKS.md` rows with red-proofs:
  - **The principal carries the client:** `client_id` is required, a string of bounded length, and carried into the
    principal beside the subject, so the map can see which client is calling.
  - **Delegation stays refused (C8)** unless `-6001` decides to accept it where the map grants the pair (the user's
    subject, the acting client in `act.sub`), with the principal carrying both. Accepting it is the gate's call, and
    it needs the issuer's policy to be narrow, which this issuer's is not (T5).
  - **A machine and a user are told apart, by construction, only by `sub` equal to `client_id`.** If the map is to treat them
    differently, that is the rule it has to state. No other claim says it.
  - **Any client a user consents to is that user at the node.** A self-registered client's token carries the same
    subject as the first-party client's for that user, and only `client_id` differs. With registration open, the map
    must name the clients it admits by `client_id`, never by a name a client registers.
  - **`scope` is a free claim.** A registered client can obtain, with the user's consent, a token whose `scope` holds
    strings it chose. The map must not grant anything by `scope` alone.
  - **`scope` is an array here.** If `-6001` reads scope, it accepts both an array and a space-separated string, or it
    states which it accepts.
- **The recipe sketch for `-3001`, for this issuer.**
  - **One audience per node:** each node's own resource URL. The issuer binds to any resource named, so nothing at
    the issuer enforces this.
  - **Turn registration on** only where clients must register themselves, knowing it is an unauthenticated write.
  - **State the default-on exchange** as the known limit C8 covers.
  - **Keep `AUTH_JWKS_TTL_S` short enough** that a withdrawn key stops working in the time the operator wants.
  - **Revocation:** tokens live their 1,800 s regardless, so a short issuer lifetime is the only revocation lever.
- **Fit.** It fits without anyone building or maintaining a provider: a container and settings. **The issuer a
  deployment uses stays the gate's call at `-3001`.**
- **Measure again** on the issuer's next release past the age floor. The release after the one measured is a security
  release, and it had not reached the age floor.

## Adversarial pass

Two fresh subagents, on loopback only and with tokens this issuer mints, found **no finding** between them. The first
covered the first-party client, the machine clients and exchange. The second covered the first's one gap: a
self-registered client's path through the user's consent. I re-ran a part of each myself, and they matched.

**First pass.** A fresh subagent, on loopback only and with tokens this issuer mints, tried in about 150 attempts to make a node accept
a token it should refuse. **No finding.** Every acceptance was a token bound to that node's own audience with no `act`,
and its principal was the token's own subject.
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
- **An exchanged token whose subject hides its caller.**
  - Every exchange the issuer grants carries a top-level `act`, and the node refuses it with `act`. The variants: other
    subjects (another user, an unbound token, a machine token, an exchanged token), other requested and actor token
    types, `audience` beside `resource`, and scope tricks.
  - Impersonation is refused in every variant. An actor token the caller does not own is refused, the first-party
    client cannot exchange, and a public client cannot authenticate to exchange.
  - **No path gave a token for a node with a user's subject and no `act`.**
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

## Reduction pass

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

## Gates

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
