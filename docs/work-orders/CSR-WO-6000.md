# CSR-WO-6000 — Spike, then STOP: the entitlement map's key, against real issuers

> **Status: part two measured 2026-12-30, the hosted issuer; FEEDBACK written; parked unmerged.** Earlier status,
> kept for the record: written, not fireable yet. First of P6, placed by the gate on 2026-12-16 inside P3's order
> (`-6000` → `-3000` → `-6001` → `-3002` → `-3001`). It needs inputs the gate holds (**Inputs**, below). Until they
> are in place, `-3000` may go first if the gate says so.
>
> A spike: it measures and reports, and builds only what a measurement needs. Nothing in it changes how the node
> decides a call. `-6001` builds the map from what this finds. Not security-critical as a spike (no core behaviour
> changes); the architect reviews it.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main`. **Branch:** `wo/CSR-WO-6000`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session. **Phase:** P6 (inside P3's order).

**Grounds:**
- `docs/northstar.md`: N2 (fail closed), N8 (nothing the operator holds is in the repository).
- `docs/roadmap.md`, P6: the goal, the rule that does not move, and T1–T7.
- `docs/architecture.md` §8 (*Caller entitlement*), §9 (which issuer a deployment uses), §10 (2026-12-16, the order
  after P2 and P6 placed).
- `packages/core/src/auth/verifier.ts` and `auth/CHECKS.md`: today the principal is the token's `sub` and nothing
  else (C7).

## The question

P6 enforces a principal → allowed-tools map, pinned in the node, never in the authorization server. Before it is
built, three things must be measured, not assumed:
1. **The key.** The starting point is (subject, client). Today the node reads only `sub`. Which claim names the client
   (`client_id`, `azp`, or another), is it present on every token each issuer mints (user and machine), and is it
   stable?
2. **The issuers.** Do the issuers a deployment would use give the node what the map and the one-audience-per-node
   rule need?
3. **What the node must check** that it does not check today, if anything.

## Inputs (the gate's; none of them enters the repository)

- **A hosted issuer environment for the spike only:** an environment of the hosted issuer that works today, in which the
  builder may register two test resources, create and delete test clients and users, and revoke. Never the
  environment that serves live nodes.
- **The self-hosted issuer, run for the spike:** the self-hosted path the gate named, on the build host in a container
  bound to loopback, or on the disposable P3 host. Never on a production node.
- **How credentials reach the builder:** outside the repository, by the gate's means (N8). The builder records which
  values it used by name, never by value.

If an input is missing, the tests that need it are **not run, and FEEDBACK says so**. They are never estimated.

## Build (measurement only)

### 0. Answer first, in FEEDBACK §0

A table per issuer of what its discovery document and its tokens actually carry: issuer, audience, subject, client
claim(s), scope or roles, lifetime, signing algorithm, key rotation. Every token is decoded from a real flow, with a
fresh login per identity (a reused browser session has given the wrong subject before).

### 1. The tests, in order

- **T1, client registration.** Does a stock MCP client connect without a hand-made client? Measure dynamic client
  registration (RFC 7591) and client ID metadata documents, as each issuer publishes them. Where T1 needs the hosted
  client to reach a service from outside, run it only where that is possible without exposing the build host, and
  record the limit.
- **T2, audience binding (RFC 8707).** For each issuer:
  - a token requested for a registered resource carries that resource as its audience, not the issuer's own client;
  - a request naming an unregistered resource is refused, not silently served;
  - a refresh keeps the binding, and a refresh naming another resource cannot move the token to it;
  - the same holds for machine (client-credentials) tokens;
  - **a node configured with one audience refuses a token bound to a sibling node's audience** (the core's audience
    check, `C3`, run against real tokens).
  Verified live; an issuer's documentation is a lead, not a result. The one-audience-per-node rule stands whatever T2
  finds.
- **T3, agent identity.** One machine client per agent: each with its own subject and client, and whether a custom
  scope reaches its token.
- **T4, claim stability.** Subject and client unchanged across refresh and a new login, per identity.
- **T5, token exchange (RFC 8693),** where an agent acts for a user: what the exchanged token's subject and client
  are, and whether the original caller is visible (`act`).
- **T6, lifetime and revocation.** How long each token lives against the node's `AUTH_MAX_TOKEN_LIFETIME_S`, and
  whether the node can learn of a revocation before expiry.
- **T7, end to end.** The node's `401` and protected-resource metadata lead a client through each issuer to a call
  that succeeds, and a signing-key rotation is survived (the JWKS cache, `AUTH_JWKS_TTL_S`).

### 2. What may be built

- Throwaway probe scripts under `spikes/6000-entitlement/`, which no package imports, with their own lockfile, past
  the two-week age floor. The spike's lockfile is audited by hand before commit (the `-2023` F6 lesson): no High or
  Critical.
- Captured tokens are reduced to their claims' **names and shapes**, never values. No token, client secret,
  environment id, tenant name or host name is committed. Run the leak gate on the tree and the history before every
  push.

## FEEDBACK §1: the recommendation `-6001` is built from

- The key: which claims, read how, and what the node does when the client claim is absent (refuse, by N2, unless a
  measured reason says otherwise).
- What the verifier must add, as `CHECKS.md` entries with their red-proofs, for `-6001` to build.
- Per issuer: a recipe sketch for `-3001` (what to configure; the one-audience-per-node rule), and whether it fits
  without anyone building or maintaining a provider. **The issuer a deployment uses stays the gate's call at
  `-3001`.**

## Scope fence

- No change under `packages/`. No new runtime dependency. The verifier is read, not changed.
- No production environment or node is touched. No public exposure of the build host.
- No credential, token or identifier enters the repository, a commit message or the PR body.

## Flag-and-stop

Stop and say so when:
- an input is missing and the remaining tests cannot say anything useful without it;
- a test would need a production environment or node;
- an issuer hands the node a token the core accepts but should not (for example, a sibling node's audience): report
  it at once, before anything else. Fix first, then publish;
- anything would put a real key, token, host name, tenant or fleet name in the repository.

## Adversarial and reduction passes

A fresh subagent tries to make a node accept a token it should refuse, using only what the issuers will mint: another
node's audience, a refreshed token moved to another resource, an exchanged token whose subject hides its caller, a
machine token passed off as a user. Then a reduction pass sized to the diff. Report both in FEEDBACK.

## Kickoff prompt

`/goal`:
> FEEDBACK for CSR-WO-6000 answers, from live measurements against each issuer the gate provided, which claims key the entitlement map (subject and client), T1 to T7 each measured or marked not run with the reason, and what the verifier must add for CSR-WO-6001, with no token, secret or identifier in the repository. Parked as one unmerged PR from wo/CSR-WO-6000 with CI green, or stopped at a flag-and-stop with the question in FEEDBACK.

Kickoff:
- Sync from live `main` and branch `wo/CSR-WO-6000`.
- Read this WO, then roadmap P6, `auth/CHECKS.md` and `auth/verifier.ts`.
- Confirm which inputs are in place; for each missing one, name the tests it blocks.
- Answer §0 first, then T1 to T7 in order.
- Run the adversarial subagent and a reduction pass; report both in FEEDBACK.
- Report the PR link. Do not merge.
