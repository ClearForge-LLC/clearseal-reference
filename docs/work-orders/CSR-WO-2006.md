# CSR-WO-2006 — The development authorization-server harness: a real token flow, completed locally, labelled not-a-product

> **Status:** fireable. The gate's go of 2026-12-06 covers P2's remaining order, `-2006` → `-2013`.
> One builder runs at a time.
>
> **Classification:** not security-critical. The harness is development code and not a boundary
> (architecture §4). It is never reachable from a deployed edition, and the core's diff is to be empty
> (§2). If the build needs a core change, the class changes (§7).

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** `main` (currently `37eaa75`, plus docs
PR #118 and this WO's docs merge; verify live HEAD).
**Branch:** `wo/CSR-WO-2006`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session, in its own worktree.
**Phase:** P2.
**Phase exit gate:** "the local walkthrough completes against the harness with an audience-bound
token" (roadmap P2). After this WO, that clause is a command and a CI job.

**Grounds:**
- `docs/northstar.md`:
  - §5, *Not building an authorization server*: a development-only harness that runs a real flow
    locally ships labelled not-a-product;
  - N4 (every request authenticated, audience-bound);
  - N6 (no secret or deployment identifier).
- `docs/architecture.md`:
  - §2.3, the blocked measurement "whether an audience-bound token flow completes against a
    self-hosted development authorization server". This WO produces it.
  - §3.1, `dev/as-harness/`;
  - §4, *Teaching edition ↔ dev authorization-server harness*: not a boundary;
  - §5, *Authorization server*, which says the verifier is AS-agnostic: an issuer, a JWKS location and
    an audience, all configuration;
  - §7, "the development authorization server is not an authorization server".
- `packages/core/src/auth/CHECKS.md`, every check a token must pass. Also the `AUTH_*` settings in
  `.env.example`, including `AUTH_JWKS_CA_FILE`, `AUTH_ALGS` and `AUTH_REQUIRE_AT_JWT`.
- Precedent for a package that is not a workspace: `spikes/2010-interop/` (its own `package.json` and
  lockfile, a dependency of nothing). Its official client, `@modelcontextprotocol/client`, is the
  client this WO prefers (§1.3).

> **What this is:** a local authorization server, started by one command, on loopback, with keys
> generated at start and nothing stored.
>
> A teaching node is configured with only the `AUTH_*` settings to trust it. A client completes a real
> OAuth 2.1 authorization-code flow with PKCE and a resource indicator (RFC 8707), and the node accepts
> the audience-bound token it gets. A token for any other audience gets `401`. A walkthrough document
> lets a reader watch each step.
>
> **What it is not:** an authorization server. It has no identity, no consent, no storage, no
> revocation and no key custody (architecture §7). It is not a dependency of the core or of any
> edition, and it changes no control.

**Cadence:** build, with the §0 questions answered first in FEEDBACK. If an answer forces a core change,
stop (§7). One PR, left unmerged for review.

## 0. Questions to answer first, with running proof, in FEEDBACK §1

1. **Library.** Which maintained, self-hostable, open-source authorization-server library? It must
   support all of:
   - authorization code with PKCE (S256 only);
   - resource indicators (RFC 8707), issuing a JWT access token whose `aud` is the requested
     resource;
   - JWKS publication;
   - authorization-server metadata (RFC 8414).

   **Prior:** `oidc-provider`. Choose another only with a reason.

   **Pinning:** pin it exactly, at a release at least two weeks old. Record its version and licence,
   and the size of its dependency tree.
2. **Every check, unchanged.** Does its access token pass every row of `auth/CHECKS.md` with the core's
   verifier exactly as it is?
   - Report which algorithm and token type it issues, and whether `AUTH_REQUIRE_AT_JWT=true` can be
     used.
   - Report every `AUTH_*` value the node needs.
   - A check the token cannot pass without changing the verifier is a stop.
3. **TLS.** Can the harness serve HTTPS on loopback with a CA generated at start, which the node trusts
   through `AUTH_JWKS_CA_FILE` and nothing else? If only plain HTTP is possible, that is a stop: the
   verifier is not to be loosened.
4. **The client.** Can the official client (`@modelcontextprotocol/client`, the version `-2010`
   pinned or a newer exact pin) complete the whole flow headlessly? The flow is:
   - discovery from the node's `401` and protected-resource metadata;
   - authorization-server metadata;
   - registration (dynamic, or a client pre-registered in the harness);
   - PKCE;
   - the token, carrying `resource`.

   If it needs a browser, say exactly where. The walkthrough then drives the authorization endpoint
   with a scripted redirect, through the harness's development-only automatic login (§1.1, item 4).

## 1. Scope

### 1.1 The harness: `dev/as-harness/`

1. **A package that is not a workspace.** It has its own `package.json`, `package-lock.json` and
   `.npmrc` with `ignore-scripts=true`. It is never added to the root `workspaces`, and no package
   depends on it. It is installed only by `npm ci --prefix dev/as-harness`.
   - **Prove it is absent everywhere else:** not in the root lockfile, not in the SBOM, and not in the
     provenance workflow's packed tarballs.
2. **One command, loopback only.** `npm --prefix dev/as-harness start`:
   - binds `127.0.0.1` only, and refuses any other host;
   - generates its signing keys and a TLS CA at start, in a temporary directory it removes on exit;
   - keeps everything in memory;
   - prints a banner first: `DEVELOPMENT AUTHORIZATION SERVER — NOT A PRODUCT. No identity,
     consent, storage, revocation or key custody. Never point a deployed node at it.`
3. **What it prints:** the exact `AUTH_*` lines a teaching node needs, and the CA file's path. It writes
   nothing into the repository.
4. **One development user and automatic login.** There is no login page. The automatic login is
   labelled as such in code and in the banner.
5. **Short-lived tokens.** Access tokens are JWTs, audience-bound to the requested resource, with a
   lifetime of at most 5 minutes. There are no refresh tokens. A request with no `resource`, or with
   more than one, is refused, or gets a token the node refuses. Report which.

### 1.2 The walkthrough: `dev/as-harness/WALKTHROUGH.md`

The walkthrough document covers, step by step, with commands and the output a reader should see:
1. start the harness;
2. start a teaching node with the printed settings;
3. an unauthenticated request: `401` with `WWW-Authenticate` naming the resource metadata;
4. the client's discovery;
5. the code flow with PKCE and `resource`;
6. the token's claims, decoded, with `aud` pointed out;
7. `tools/list` answered `200` with the four tools;
8. the same flow for another resource: the node answers `401`.

It opens with the not-a-product statement, and with one paragraph on what this proves and what it
does not.

### 1.3 The walkthrough as a program, and its test

1. **The program.** `dev/as-harness/walkthrough.ts` runs §1.2 end to end: it starts the harness and a
   teaching node, then runs each step and prints it in the tour's format (what was tried, what was
   expected, what was observed). It exits non-zero on the first step that does not behave as written.
   - It uses the official client for discovery and the flow, if §0 Q4 allows. Otherwise it uses the
     narrowest scripted flow, and says so.
   - It cleans up as the tour does, including when interrupted.
2. **Three negatives, each observed from the call it made:**
   - a token for another resource: `401`;
   - a token that has expired: `401`;
   - a token whose signature was made by a key the harness never published: `401`.
3. **The CI job.** A new job, `dev-as-walkthrough` on ubuntu-latest, runs
   `npm ci --prefix dev/as-harness` and then the walkthrough. It starts as an optional job, not a
   required check: the gate decides whether a third-party dependency's flow gates merges. It runs
   after the build, and never in the release or provenance workflow.
4. **README.** Point to the harness from the root README and the teaching README in one sentence each,
   labelled not-a-product.
5. **The blocked measurement.** Update the §2.3 row in `docs/architecture.md` from *blocked* to
   *measured*. That table is where the build reports, so this edit is the builder's. Write it in the
   table's own style: what was measured, the library and version, and the command.

## 2. Invariants

- **The core is a protected surface.** `git diff <base> -- packages/core` is empty, tests and helpers
  included. The verifier is used exactly as it is. If the token needs a verifier change, or a setting
  the core does not have, that is a stop.
- **N4.** The node's only trust in the harness is the four `AUTH_*` values and the CA file. No code path
  in the core or an edition knows the harness exists.
- **N6.**
  - No key, token, certificate or secret is ever committed. All of them are generated at run time
    into temporary directories that are removed.
  - No fleet name, host, address or account appears anywhere.
  - The prior's "twelve-line configuration" (architecture §2.3) was the reference node's. Do not copy
    any identifier from it; write the configuration from the library's own documentation.
  - The leak gate stays green over the tree and the history.
- **Supply chain.** The new dependency tree is reachable only from `dev/as-harness/`.
  - `npm audit` over that package reports no High or Critical. If it does, stop and report.
  - The core's SBOM and the audit job are unchanged.
- **N5.** The walkthrough's negatives are tests that observe refusals. No existing deletion row
  changes, and the control-deletion job stays green. The harness adds no control, so it adds no row.
  Say so in FEEDBACK.

## 3. Tests / acceptance

1. **The flow.** On the build host, from a clean clone, `npm ci`, then `npm ci --prefix dev/as-harness`,
   then the walkthrough: every step prints as `WALKTHROUGH.md` says, and the program exits 0. Paste the
   output.
2. **The negatives.** Each of the three negatives, made to *succeed* by hand (for example, the node
   configured with the other resource as its audience), makes the walkthrough exit non-zero and name
   the step. Show this for at least the other-resource case.
3. **Loopback only.** Starting the harness bound to a non-loopback address is refused.
4. **Nothing left behind.** After a normal run and after an interrupted one, no temporary directory,
   key or listener remains.
5. **Absent everywhere else.** Show the dependency is in none of: the root lockfile, the SBOM artefact,
   and `npm pack` of `@clearseal/core` and `@clearseal/teaching`.
6. **Gates, as checkable facts:**
   - `npm run check`;
   - `npm run leak-gate`;
   - `npm run control-deletion`, its row count unchanged;
   - `git diff <base> -- packages/core`, empty;
   - `npm audit --prefix dev/as-harness`;
   - the new CI job, green on the PR.

## 4. Scope fence: not in this WO

- **Any change to the core.** That includes the verifier, the transport and a new setting.
- **No authorization server features.** There is no user store, consent screen, refresh tokens,
  revocation, persistent keys, or client management beyond what one local flow needs.
- **Not a required check.** The walkthrough job is optional.
- **No product path.** No harness code goes into an edition, `bin/`, a release tarball or a Docker
  image.
- **No DPoP and no token exchange.** They are not needed for the flow, and neither is in the core's
  verifier.
- **The tour stays as it is.** It keeps its in-process test issuer. Linking the walkthrough from the
  tour's README is enough.
- **`-2013`'s items** belong to `-2013`: the cage replace, the approval view, and the provenance rows.

## 5. Adversarial pass

Hand this to a fresh subagent that did not write the code. Probe:
1. Can the harness be reached from anything but loopback?
2. Does any key, CA or token outlive the run, or land in the tree?
3. Can the node be made to accept a harness token that is not audience-bound to it? Try:
   - no `resource`;
   - two `resource` values;
   - a resource that differs by a trailing slash, a case change or a port;
   - an ID token presented as an access token.
4. Can the walkthrough print a step as passed when it was not? This is the tour's lesson: observe from
   the same call.
5. Can anything in `dev/` be imported by `packages/`?

Fix what is reversible and strictly better. Record every finding with its severity.

## 5a. Reduction pass

Diff-sized. Is the harness the smallest configuration of the library that completes the flow? Every
option it sets must be one the flow needs, or one that refuses something.

## 6. Upward feedback

Write `FEEDBACK.md` at the branch root, in the usual entry shape:
`finding · where (file:line) · type (note | risk | scope-question | bug) · recommendation ·
decision-needed (yes/no)`.

Include:
- §1, the §0 answers with proof;
- the gates line;
- the library's version, licence and dependency count;
- the walkthrough's output;
- the adversarial findings;
- what did not work and why;
- what was deliberately not built.

Before replacing `FEEDBACK.md` (it holds `-2005`'s), record **needs-none**: its findings are promoted to
architecture §10 (2026-12-06) and the roadmap's `-2013`, by docs PR #118.

## 7. Flag-and-stop

Stop and say so, leaving the branch parked, when:
- any change under `packages/core` would be needed, tests and helpers included;
- the token cannot pass `CHECKS.md` with the verifier as it is, or would need plain HTTP;
- the library cannot bind a token's audience to the requested resource;
- the dependency's `npm audit` shows a High or Critical;
- the harness or its dependency would become reachable from a workspace, a release tarball or an
  edition;
- anything would commit a key, certificate, token, or fleet identifier.

## 8. Kickoff prompt

`/goal`:
> The dev authorization-server harness under dev/as-harness runs on loopback only, says it is not a product, and is a dependency of nothing. The walkthrough program completes a real PKCE and resource-indicator flow against a teaching node, gets 200 with the audience-bound token and 401 for each negative, and fails if a step does not hold. The core diff is empty. Parked as one unmerged PR from wo/CSR-WO-2006.

Kickoff:
- **Sync:** fetch; branch `wo/CSR-WO-2006` from live `main`; confirm this WO is on `main`. Cadence:
  build, with §0 answered first.
- **Read first:**
  - this WO;
  - northstar §5;
  - architecture §2.3, §5 *Authorization server* and §7;
  - `auth/CHECKS.md`;
  - the `AUTH_*` block of `.env.example`;
  - `spikes/2010-interop/` for the not-a-workspace pattern and the official client.
- **Gates:** flag-and-stop is §7. Commit each numbered item, or each tight group of items, on its own.
- **Report:**
  - the PR link;
  - the §0 answers;
  - the walkthrough's output;
  - the library's version and dependency count.
