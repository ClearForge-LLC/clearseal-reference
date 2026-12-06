# FEEDBACK: CSR-WO-2006 (the development authorization-server harness)

Branch `wo/CSR-WO-2006`, cut from `main` at `42df470` (the WO's docs merge). Measured on Node v24.21.0 on the
build host, 2026-12-06. Every commit's author and committer is the project bot's noreply address.

**Built, and left unmerged for review.** The build stopped once, at §7's fourth bullet ("the dependency's `npm audit`
shows a High or Critical"), at §0 Q1 and before any harness code. The architect ruled on it the same day (§2 D1: accept,
with conditions), and the build continued under that ruling. Each condition is met in §2.

- **The core diff is empty.** `git diff 42df470 -- packages/core`: nothing, tests and helpers included.
- **Outside `dev/`**, the diff is: one pointer in `packages/teaching/README.md` and one in the root README (§1.3
  item 4), the optional CI job (item 3), and the architecture §2.3 row (item 5).
- **Lockfiles.** The root lockfile is unchanged, and so is the harness's own since the D1 stop.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## 0. Promote-or-needs-none on `-2005`'s FEEDBACK: needs none

Its findings and the gate's rulings on them are in architecture §10 (2026-12-06) and the roadmap's `-2013`,
recorded by docs PR #118 (`42df470`).

## 1. §0 answers

### Q1. Library: `oidc-provider` 9.15.1, the prior. **Stop at its supply-chain check.**

- **Version.** `oidc-provider` **9.15.1**, published 2026-11-20 (16 days old). That is the newest release at
  least two weeks old: 9.16.0 was published 2026-12-01. It is the version the core already pins as a
  devDependency for `packages/core/dev/oidc` (CSR-WO-1003 §1.6), where it issues a JWT access token whose
  `aud` is the requested resource. Licence **MIT**.
- **Client.** `@modelcontextprotocol/client` **2.4.0**, the version `-2010` pinned, published 2026-10-23.
  It is the newest release. Licence **Apache-2.0**.
- **The package.** `dev/as-harness/package.json` pins both exactly. `.npmrc` sets `ignore-scripts=true`.
  The lockfile was made by `npm install --prefix dev/as-harness --before=2026-11-22`, so every
  transitive package is also at least two weeks old. **52 packages**, not counting the root entry.
- **Resolution.** `oidc-provider` resolves to the harness's own copy, not the root's hoisted one. From
  inside `dev/as-harness`, `import.meta.resolve('oidc-provider')` gives
  `…/dev/as-harness/node_modules/oidc-provider/lib/index.js`.
- **Audit.** `npm audit --prefix dev/as-harness`:

  ```
  cross-spawn  7.0.0 - 7.1.0
  Severity: critical
  cross-spawn: Command injection on Windows when spawning batch files - https://github.com/advisories/GHSA-ghv9-86vm-4v8m
  cross-spawn: Argument injection on Windows via backslashes before a double quote - https://github.com/advisories/GHSA-m6qr-m48x-3xhh
  cross-spawn: Command injection on Windows when the command is not a plain program name or path - https://github.com/advisories/GHSA-w3gc-668g-rf8f
  fix available via `npm audit fix`
  node_modules/cross-spawn

  1 critical severity vulnerability
  ```

  The three advisories cover `>=7.0.0 <7.1.0` (critical), `>=7.0.4 <7.1.0` (high) and `>=7.0.0 <7.1.1`
  (high).
- **Where it comes from.** `npm ls cross-spawn --prefix dev/as-harness`:
  `@modelcontextprotocol/client@2.4.0 └── cross-spawn@7.0.6`. The client declares `cross-spawn: ^7.0.5`.
  `oidc-provider` does not bring it in.

### Q3. TLS: **yes**

The probe AS serves `node:https` on `127.0.0.1`. Its certificates are made at start with `node:crypto` and
a small DER encoder: a CA (basicConstraints CA:true) and a leaf with an IP SAN for 127.0.0.1, signed by
that CA. Only the CA's PEM is written, to a temporary file. The core's verifier, built from the
environment exactly as the core builds it:

```
verify, CA file given: {"ok":true,"principal":{"id":"dev-user-1"}}
verify, NO CA file (system trust only): {"ok":false,"reason":"jwks-unavailable","unavailable":{"retryAfterS":10}}
verify, a different CA in the file: {"ok":false,"reason":"jwks-unavailable","unavailable":{"retryAfterS":10}}
NODE_TLS_REJECT_UNAUTHORIZED in env: unset
```

### Q2. Every check, unchanged: **yes**. No verifier change and no new setting.

The access token from the code flow with PKCE and `resource` (the token itself redacted):

```
JOSE header: {"alg":"ES256","typ":"at+jwt","kid":"dev-b144327a74c1"}
claims: {"jti":"…","sub":"dev-user-1","iat":1796577463,"exp":1796577763,"scope":"mcp","client_id":"dev-walkthrough-client","iss":"https://127.0.0.1:43703","aud":"http://127.0.0.1:9/mcp"}
verify strict at+jwt: {"ok":true,"principal":{"id":"dev-user-1"}}
AUTH_CLOCK_SKEW_S=0, AUTH_ALGS=ES256, AUTH_MAX_TOKEN_LIFETIME_S=300: {"ok":true,"principal":{"id":"dev-user-1"}}
wrong audience configured: {"ok":false,"error":"invalid_token","reason":"aud"}
```

- **What it issues.** An ES256 JWT with `typ` `at+jwt` (RFC 9068), so `AUTH_REQUIRE_AT_JWT=true` can be
  used. `kid` matches H9's grammar. `aud` is a plain string (C3). `exp` is `iat + 300` (C4, C4a). `sub` is
  the one development user (C7).
- **What the node needs.**
  - Required: `AUTH_ISSUER` (the harness's https origin), `AUTH_JWKS_URL` (`<issuer>/jwks`),
    `AUTH_AUDIENCE` (the node's resource URL, byte for byte) and `AUTH_JWKS_CA_FILE`.
  - Optional and tighter: `AUTH_REQUIRE_AT_JWT=true` and `AUTH_ALGS=ES256`.
- **`resource` (§1.1 item 5).** Each case was measured at the token endpoint and at the node:

  | Request | What happens | Node |
  |---|---|---|
  | No `resource` | Refused by the harness (`access_denied`): there is no default resource | — |
  | An unknown resource | Refused (`invalid_target`) | — |
  | Two at `/auth`, one at `/token` | A JWT bound to the one named | Accepted, because its `aud` is the node's own |
  | Two at `/auth` and at `/token` | Refused at `/token`: `invalid_target`, "only a single resource indicator value must be requested/resolved" | — |
  | One at `/auth`, two at `/token` | Refused at `/token`: `invalid_target` | — |
  | Another allowed resource | A JWT whose `aud` is that resource | **Refused**: reason `aud` |

  **The WO asked which: refused.** More than one `resource` at the token endpoint is refused by the AS.
  The §0 probe first measured an opaque 43-character token there, which the node refused as `malformed`.
  That came from the probe's own `defaultResource` callback. The reduction pass (§8) removed the callback,
  and the table shows the shipped configuration, re-measured by the adversarial pass's probe `p3`. A
  request with two values at `/auth` and one at `/token` is narrowed to that one, which RFC 8707 allows.
- **PKCE.** S256 only. `code_challenge_method=plain` gets `invalid_request` ("not supported value of
  code_challenge_method"), and no challenge at all gets "Authorization Server policy requires PKCE".

### Q4. The official client: **yes, headless, with one scripted redirect**

`@modelcontextprotocol/client` 2.4.0 is imported from its main entry only, with
`versionNegotiation: { mode: { pin: "2026-07-28" } }`. Against a teaching node started by the core's own
`clearseal-node` with the committed `pins/teaching.json` (the `/srv` roots are touched only at call time,
so it starts without them), the recorded exchanges are:

```
POST NODE/mcp -> 401 www-authenticate=Bearer resource_metadata="http://127.0.0.1:45197/.well-known/oauth-protected-resource/mcp"
GET NODE/.well-known/oauth-protected-resource/mcp -> 200
GET AS/.well-known/oauth-authorization-server -> 200
POST AS/token -> 200     (grant_type=authorization_code&code=<r>&code_verifier=<r>&redirect_uri=…&resource=http%3A%2F%2F127.0.0.1%3A45197%2Fmcp&client_id=dev-walkthrough-client)
negotiated: 2026-07-28
tools/list via official client: ["notes.append","notes.publish","notes.read","notes.replace"]
other-resource token to node: 401, Bearer resource_metadata="…", error="invalid_token"   (audit: auth-refused {"reason":"aud"})
```

- **Registration.** The harness pre-registers one public client with one loopback redirect URI, and the
  library's dynamic-registration feature stays off: that is the smaller configuration. Dynamic
  registration was **not run**.
- **Where a browser would be needed.** Only at the client provider's `redirectToAuthorization(url)`. The
  walkthrough fetches that URL with a cookie jar and follows each `303` until the `Location` leaves the
  AS: login, then consent, then the redirect URI with `code` and `iss`. It then calls
  `transport.finishAuth`. The first `connect` throws `UnauthorizedError`, as the client documents.
- **`resource` is byte-identical end to end.** The URL the client connects to, the PRM `resource`, the
  `resource` parameter, `AUTH_AUDIENCE` and `aud` are the same string. The client keeps a path byte for
  byte, and turns a bare origin into `/`, so the node's resource URL ends in `/mcp`.
- **Scope.** The node's PRM has `scopes_supported: []`, and the library refuses an authorization request
  that grants no scope. The client chooses its scope as `requestedScope ||
  resourceMetadata.scopes_supported.join(" ") || clientMetadata.scope` (client `dist/public-*.mjs:664`).
  So the walkthrough's client declares `scope: "mcp"` in its own metadata, and the harness grants `mcp`
  for each resource it serves. The probe rewrote a scope-less request inside the AS instead. The harness
  does not: that would be a shim where the client already has a setting.
- **The client's `fetch` for the AS** goes over `node:https` with the generated CA, and to loopback hosts
  only. The process's trust store is never changed.
- **The client warns** that a provider without `saveDiscoveryState`/`discoveryState` cannot check the
  authorization server on the callback leg. The walkthrough's provider implements both.

### The expiry negative, measured ahead

The library's `ttl.AccessToken` can be a function of the client, so one pre-registered client can get
short tokens while the main flow keeps 300 s. A lifetime of 1 s is the lowest it issues: 0 is a `500`.
With `AUTH_CLOCK_SKEW_S=0`, a short token verified once at issue and returned `invalid_token` reason
`exp` 2.1 s later, while the 300 s token was still accepted at that moment.

## 2. Decision-needed

**D1 · `dev/as-harness/package-lock.json` (`cross-spawn` 7.0.6) · risk · decision-needed: yes.**

Under the WO's own procedure (exact pins at least two weeks old), the transitive `cross-spawn` resolves to
a version with a Critical. It is the `-2010` client's dependency.

What was measured:
- **What the audit flags is Windows-only.** All three advisories are argument and command injection
  through `cmd.exe`. The harness's CI job (§1.3) runs on ubuntu-latest, and the build host is Linux.
- **The flow's code path never loads it.** In the client's `dist`, only `stdio.mjs` and `stdio.cjs`
  mention `cross-spawn`. The streamable-HTTP flow the walkthrough would use never imports the stdio
  entry.
- **Without the age floor, the tree audits clean.** A plain `npm install` of the same `package.json`,
  in a scratch directory, reports `found 0 vulnerabilities`. Against the floored lockfile, exactly two
  entries differ: `cross-spawn` 7.0.6 → 7.1.2, and `jose` 6.2.18 → 6.3.0.
- **The fixes are too young for the age floor.** `cross-spawn` 7.1.1 (2026-11-28) fixes all three
  advisories. 7.1.2 (2026-11-29) adds one unrelated batch-file path fix. Both are 7 to 8 days old, so the
  floor excluded them. They have the same publisher as 7.0.6. `npm diff` from 7.0.6 to 7.1.1 touches only
  `lib/parse.js`, `lib/util/escape.js`, `lib/util/readShebang.js`, `lib/util/resolveCommand.js`, the
  README and `package.json`, and adds no `require`, network call, `eval` or script.
- **`main` already carries the same Critical.** At `42df470`, the root lockfile holds `cross-spawn`
  7.0.6, through `eslint` 10.15.0 and the core's devDependency `@modelcontextprotocol/sdk` 1.32.2, and
  so does `spikes/2010-interop/package-lock.json`. The root's `npm audit` reports that critical, plus a
  low in `minimatch`. The CI `audit` job reports and does not fail, by design. This WO did not touch
  either lockfile.

Options, none taken:
1. **An exact override.** Add `"overrides": { "cross-spawn": "7.1.1" }` to `dev/as-harness/package.json`,
   keep the floor everywhere else, and prove by lockfile diff that only that entry moved. It is visible
   in review. It is also a package younger than the two-week rule the kickoff states for "any library
   you add", which is why it is not done here: whether an override counts as an added library is the
   gate's call. **The architect's recommendation, if the gate agrees it is not one.**
   Revert: drop the entry and re-lock.
2. **Wait.** 7.1.1 reaches two weeks at 2026-12-12 23:09 UTC. From 2026-12-13, re-lock with a `--before`
   two weeks back from that day and no override. The cost is about a week.
3. **Accept the Critical with a stated reason** (Windows-only, never loaded). This contradicts §2's "no
   High or Critical", so it amends the WO.
4. **Drop the official client.** Not recommended. §0 Q4 and §1.3 prefer the client, and the scripted
   flow is the fallback only if Q4 fails. Dropping it to clear an audit would make the walkthrough prove
   less.

**Ruled by the architect, 2026-12-06: option 3 as listed above (the ruling numbers it 4), with
conditions.**
- **No override.** The two-week floor stands. The harness lockfile keeps `cross-spawn` 7.0.6, the version
  `main` already carries through the SDK.
- **The WO's audit condition, amended:** no High or Critical on a path that the harness or the
  walkthrough loads.
- **Condition (a):** evidence that no `cross-spawn` module is loaded during a full walkthrough run (a
  module-load trace or an equivalent), plus the static import path of the client's HTTP transport.
- **Condition (b):** this file and the harness README list the three advisories by GHSA id, say why each
  is unreachable here, and record a re-lock to 7.1.1 on or after 2026-12-13.
- **Condition (c):** if the trace shows `cross-spawn` loaded, stop again.
- **The root lockfile.** The architect records the same advisories on `main`'s root lockfile as a separate
  follow-up. This WO does not touch it.

A separate note for the gate, not this WO's scope: the root and spike lockfiles carry the same Critical.
The open dependabot branch may already cover the root.

### D1's conditions, met

- **(a) No `cross-spawn` module is loaded.** `strace -f -e trace=openat,open -o … npm --prefix dev/as-harness run
  walkthrough` traced a full run on the final code (exit 0). It covers every process: npm, the walkthrough, the server
  and the node.

  ```
  cross-spawn: 0
  oidc-provider: 200
  @modelcontextprotocol/client: 9
  packages/core/dist: 71
  packages/teaching/dist: 9
  ```

  The last four counts show that each process was traced. **The static path:** the walkthrough imports the client
  only by its package name, which resolves to the main entry `dist/index.mjs`. That file imports `./public-*.mjs`,
  `./src-*.mjs`, the `_shims` (Node: `shimsNode.mjs`), `eventsource`, `eventsource-parser/stream`, `pkce-challenge`,
  `zod` and `@modelcontextprotocol/core/internal`. In the client's `dist`, only `stdio.mjs` and `stdio.cjs` (and their
  maps) name `cross-spawn`, and no file here imports `@modelcontextprotocol/client/stdio`. The walkthrough starts its
  two children with `node:child_process`. Condition (c) did not fire.
- **(b) The advisories are written down.** `dev/as-harness/README.md`, *Known advisories*, lists
  GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh and GHSA-w3gc-668g-rf8f, why each is unreachable here, and the re-lock to
  7.1.1 on or after 2026-12-13.

**D2 · `dev/as-harness/package-lock.json` · scope-question · decision-needed: yes.** Re-lock `cross-spawn` to 7.1.1 on
or after 2026-12-13, as D1 rules. A small follow-up, outside this PR: a dated item for the gate or the next WO.

**D3 · `.github/workflows/ci.yml`, `dev-as-walkthrough` · scope-question · decision-needed: yes.** The job is optional
(§1.3 item 3). Whether a third-party dependency's flow should gate merges is the gate's decision. It runs in about
5 s after install and build. Its one known flake (A7) is fixed: the expiry token now lasts 5 s.

**D4 · `CHECKS.md` (no scope row), `server.ts` · note · decision-needed: no.** The node does not check `scope`, as
`CHECKS.md` says: scopes are entitlement, deferred to P6. The adversarial pass got a JWT with an empty `scope` and the
right `aud` (`scope=openid` plus `resource`), and the node answered `200`. The harness's scope `mcp` exists only
because the library refuses a grant with no scope. Nothing in the walkthrough implies that a scope authorizes.

## 3. Gates

- `npm run check` on the build host: **green**. Typecheck, lint, build, then tests: 21 (deletion coverage) +
  **1,355** + 69 + 8 + 5 (`test:subset`).
- `npm run leak-gate`: the self-test passes; the tree (914 files) and the history are clean (run before push).
- `npm run control-deletion`: rows **551 before, 551 after**. `test/deletion/` is unchanged, the self-test passes,
  and the one stub that mentions a README (`teaching-write-serialised`, in a comment) still goes red when run alone.
  The full sharded run is CI's. **N5:** the harness adds no control, so it adds no row. Its three negatives are
  tests that observe the core's existing refusals (`aud`, `exp`, `signature`), not new controls.
- `git diff 42df470 -- packages/core`: **empty**.
- `npm audit --prefix dev/as-harness`: one Critical, `cross-spawn` 7.0.6, accepted under D1 on a path that is never
  loaded. Nothing else.
- The core's SBOM and the `audit` job are unchanged: the root lockfile did not change.
- `npx eslint --max-warnings 0 dev/` and `npx tsc -p dev/as-harness`: clean, with the harness's `node_modules` present
  and with it moved aside, which is the root lint's situation in CI.
- **The new CI job, `dev-as-walkthrough`: green**, on the PR run `47681307007` and the push run `47681294840` for
  `8e7a512`. So are `test (ubuntu-latest)`, the leak gate, the sbom, the audit, the control-deletion self-test and
  the plan, and the `provenance` dry run `47681307185` (the teaching README is under `packages/`). The final commit's
  runs are on the PR.
- Reduction pass (diff): **−18 net** (`server.ts` −5 with the three endpoint switches added, `pki.ts` −4, the
  README −8, the CI job −1) · 1 duplicate removed (the README restating WALKTHROUGH.md) · 13 dead or default
  settings removed · 0 protected kept · 1 finding (§8, the walkthrough's oracle copies).

## 4. The library and the tree

| | |
|---|---|
| Library | `oidc-provider` **9.15.1**, MIT, published 2026-11-20 |
| Client | `@modelcontextprotocol/client` **2.4.0**, Apache-2.0, published 2026-10-23 |
| Dependency count | **52** packages in `dev/as-harness/package-lock.json`, not counting the root entry |
| Age floor | `npm install --before=2026-11-22`: every package is at least two weeks old |
| Install | `npm ci --prefix dev/as-harness`, with `.npmrc` `ignore-scripts=true` |

## 5. The walkthrough's output

From the repository root, on the build host, after `npm ci`, `npm run build` and `npm ci --prefix dev/as-harness`:
`npm --prefix dev/as-harness run walkthrough`. The full run, each step with what was tried, what was expected and what
was observed, is pasted in `dev/as-harness/WALKTHROUGH.md`. The verdict lines:

```
PASS step 1: start the development authorization server (0.17 s)
PASS step 2: start a teaching node with the printed settings (0.12 s)
PASS step 3: an unauthenticated request (0.02 s)
PASS step 4: the official client's discovery (0.04 s)
PASS step 5: the code flow with PKCE and a resource indicator (0.01 s)
PASS step 6: the token's header and claims, with the audience (0.00 s)
PASS step 7: tools/list with the token, through the official client (0.03 s)
PASS step 8: the same flow for another resource: refused (audience) (0.01 s)
PASS step 9: an expired token: refused (exp) (4.62 s)
PASS step 10: a token signed by a key the server never published: refused (signature) (0.01 s)

LEFTOVERS: none
WALKTHROUGH PASSED: 10 of 10 steps held, in 5.0 s
```

Steps 1 to 8 are §1.2's eight. Steps 8 to 10 are §1.3 item 2's three negatives. Each is a `401` with
`error="invalid_token"`, and the node's own audit line for that call names the reason (`aud`, `exp`, `signature`).

## 6. Acceptance (§3)

1. **The flow, from a clean clone.** A fresh clone of the pushed commit, on disk, with the WO's own sequence:
   `npm ci`, then `npm ci --prefix dev/as-harness`, then `npm --prefix dev/as-harness run walkthrough`. This first
   **failed**, at exit 2: the program needs the workspaces built, and that sequence has no build. Its npm script now
   builds first (`npm --prefix ../.. run build && node walkthrough.ts`), as the tour's does since `-2005`, and the CI
   job's separate build step is gone. The same clean clone, re-run: `WALKTHROUGH PASSED: 10 of 10 steps held`,
   exit 0, `LEFTOVERS: none`, 14.8 s with the build. With the build in the path, D1(a)'s trace was re-run: 0 files
   named `cross-spawn` opened, by tsc, npm, the walkthrough, the server or the node.
2. **A negative made to succeed by hand.** In a temporary copy, the other resource was made the node's own:

   ```
   PASS step 1 … PASS step 7
   FAIL step 8: the same flow for another resource: refused (audience)
   LEFTOVERS: none
   WALKTHROUGH FAILED at step 8 (…): expected … the node answers 401 with error="invalid_token"; its audit line names the reason aud; saw status 200, WWW-Authenticate (none)
   exit=1
   ```

   The adversarial pass ran nine more mutations (A6), each of which exits non-zero and names the step:
   - the forged token made identical to the original;
   - a forgery with an unknown `kid`, which is the right status for the wrong reason, and is caught;
   - the clock skew left at its default;
   - a stale audit mark in step 9 and in step 10;
   - the node killed before step 8, and the AS killed before step 9;
   - the client without its token in step 7.
3. **Loopback only.** `node server.ts --host 0.0.0.0` and `--host ::`: exit 2, and nothing is bound. The adversarial
   pass refused twelve more spellings (A3), among them `localhost`, `127.0.0.2`, `127.1`, `::1` and padded forms.
   While the harness runs, `ss -ltnpu` shows one `127.0.0.1` listener for the AS and two for the node, and nothing else.
4. **Nothing left behind.** Each of these left no `clearseal-as-harness-*` directory and no process or listener from
   the run (`ss -ltn` gives the same set before and after):
   - a normal run;
   - a SIGINT during step 9 (exit 130);
   - a SIGINT then a SIGTERM (the second is "ignored: the cleanup is running");
   - a SIGHUP during step 9 (exit 129);
   - `walkthrough | head -2` (EPIPE, exit 1).

   A SIGKILL cannot be caught. It leaves the two children running and the CA certificate (a public certificate, mode
   600) in its directory, and no private key, because none is written.
5. **Absent everywhere else.**
   - **The root lockfile.** It is unchanged since base, and has 0 matches for `dev/as-harness`, `dev-as-harness` and
     `@modelcontextprotocol/client`.
   - **The SBOM.** `npm sbom --sbom-format cyclonedx` passes `check-sbom.mjs` (215 components, 14 direct), with 0
     matches for the harness and 0 for the client.
   - **The tarballs.** `npm pack --dry-run` of `@clearseal/core` (128 files) and `@clearseal/teaching` (18 files)
     holds no file from `dev/` and nothing named `oidc`, and bundles nothing.
   - **The caveat.** `oidc-provider` 9.15.1 itself **is** in the root lockfile and the SBOM already, at base: it is
     a devDependency of `@clearseal/core`, for `packages/core/dev/oidc` (`-1003` §1.6). This WO adds nothing to
     either.
   - **No other path.** Nothing in `packages/` names `as-harness`. `provenance.yml` packs `--workspace packages` only.
     The root `tsconfig.json` includes scripts only. The CI job is a `needs` of nothing.
6. **Gates.** §3.

## 7. Adversarial pass (a fresh subagent that wrote none of it; loopback only)

| Id | Finding | Severity | Done |
|---|---|---|---|
| A1 | A SIGHUP, or a crash such as an EPIPE from a closed pipe, left both children running, and the CA directory behind | medium | **Fixed:** SIGHUP and SIGQUIT handled in both programs. A crash in the walkthrough stops both children. Re-tested (§6 item 4) |
| A2 | A SIGKILL leaves the CA certificate and the children | note | Stated in WALKTHROUGH.md and here |
| A3 | Loopback only holds, for every host spelling and form tried | note | — |
| A4 | No token that is not bound to the node was accepted. Tried: no resource, two, a trailing slash, scheme or path case, a query, another port, dot segments, userinfo, percent-encoding, and an ID token as a bearer (`typ`, or `aud` without `AUTH_REQUIRE_AT_JWT`) | note | Re-run after the reduction (§1 Q2 table) |
| A5 | The node does not check `scope` | low | D4: by design, P6 |
| A6 | Every step observes the reply to its own call and that call's audit line. Nine mutations failed by name | note | — |
| A7 | Step 9's 2 s token could expire before the first call on a slow runner (it fails closed) | low | **Fixed:** 5 s |
| A8 | Steps 1 and 2 said more than they observe | low | **Fixed:** reworded |
| A9 | Pushed authorization requests, userinfo and logout were on, and unused | low | **Fixed:** off (WO §4) |
| A10 | The native client accepted a loopback redirect on any port. Off-host, another path and `localhost` were refused. Codes are single-use, and PKCE is checked at both ends | note | **Now refused:** with `application_type` back at the library default (web), another port gets a `400` |
| A11 | Any local user or process can get a token while the harness runs | note | **Fixed:** the README says so |
| A12 | The interaction route's pattern holds. An unknown uid is a `500` with an empty body. Grants never exceed what was asked | low | — |
| A13 | The library warns about its in-memory adapter after the banner. Its error page imports a web font that a browser would fetch | low | Stated here. The banner is still line 1, and the walkthrough asserts that |
| A14 | Nothing in `dev/` is reachable from `packages/`, a release, or the root lockfile | note | — |
| A15 | The harness's own typecheck was in no gate | low | **Fixed:** `npx tsc -p dev/as-harness` in the optional job |
| A16 | No token, key or secret in any output or in the tree, after every exit path | note | — |

### The final configuration, re-probed

The adversarial probes `p3`, `p3b` and `p5` ran again on the final, combined configuration:
- **PKCE:** `plain` is refused, and so is a missing challenge.
- **Grants:** a refresh grant gets `unauthorized_client`; client credentials and the implicit flow are refused.
- **Endpoints:** PAR, userinfo, end-session, introspection, revocation and registration answer `404`.
- **Codes:** a second redemption, or a wrong verifier, gets `invalid_grant`. `request_uri` and `request=` are not
  supported, and nothing is fetched outbound.
- **Redirects:** off-host, another port, another path, a query or `localhost` gets a `400`.
- **ID tokens:** an ID token sent as a bearer is refused by the node.
- **Signals:** a SIGHUP to the server alone exits 129 and removes its CA directory.

## 8. Reduction pass (a fresh subagent; diff-sized; each removal tested alone, then together)

- **Library options removed: −12.** Each restated a library default, or was a probe leftover:
  - `application_type`, `grant_types` and `response_types`;
  - `cookies.keys` (its comment said the library refuses to start without it, which is false);
  - `pkce.required` (a public client already requires PKCE);
  - `interactions.url`;
  - `resourceIndicators.enabled` and `useGrantedResource`;
  - the resource server's `audience`;
  - the signing key's `kid`, `alg` and `use` (the `kid` is now the key's thumbprint, which is in H9's grammar);
  - `mergeWithLastSubmission`.
- **`defaultResource` removed.** It refused nothing, and it made one case weaker: an opaque token where the library
  now answers `invalid_target` (§1 Q2).
- **Certificates.** The leaf keeps only its IP SAN. Its basicConstraints, keyUsage and extKeyUsage went, and so did
  the CA's keyUsage. The CA keeps CA:true, so it is a CA.
- **Prose.** The README points to WALKTHROUGH.md instead of restating it.
- **Kept, each needed or refusing something:**
  - `token_endpoint_auth_method: none`: needed, or `/auth` fails 400;
  - `id_token_signed_response_alg`: needed, or `/auth` fails 400;
  - `ttl.AccessToken`: needed, or the lifetime is 3,600 s;
  - `accessTokenFormat: jwt` and `jwt.sign.alg`: needed;
  - resource scope `mcp`: needed, or `/auth` fails 500;
  - `devInteractions` off: refuses the library's own login pages;
  - the three endpoints off (A9): refuse;
  - the resource allow-list: refuses an unlisted resource, which otherwise gets a JWT;
  - the leaf's SAN: needed.
- **Kept by judgement.**
  - The automatic login's `missingOIDCScope` line and its `Grant.find` branch keep it answering every prompt the
    library can raise. The walkthrough does not exercise them.
  - Step 7's direct `200` beside the client's is the same-call observation.
- **Totals (`server.ts`, `walkthrough.ts`, `pki.ts`, the README):** −12 options, 1 refusal made stronger, 4
  certificate extensions removed, 1 duplicated passage replaced by a pointer.
- **A second pass, over the final diff** (the four questions):
  - **Kept:** the three endpoint switches refuse; the crash handler is needed (the EPIPE run); A15's typecheck is new
    coverage.
  - **Removed:** the CI job's build step, now in the npm script.
  - **Found and kept:** `tsc --noUnusedLocals --noUnusedParameters` is clean.
  - **Finding, reported and not removed:** the walkthrough repeats the banner, the two client ids, the redirect URI
    and the two lifetimes that `server.ts` defines. These copies are its test oracle: it checks the server against
    them. `server.ts` cannot be imported, because it starts at load. The copies are not labelled
    `belt-and-suspenders:`, so the owner rules: label them, or keep them as they are.

## 9. What did not work, and why

- **The WO's clean-clone sequence (§3.1) has no build step**, so the first version stopped with a clear exit 2.
  The npm script now builds first (§6 item 1).

- **The age floor and the audit disagreed** (§2 D1). Ruled.
- **The probe rewrote a scope-less authorization request inside the AS.** The library refuses a grant with no scope,
  and the node's metadata lists none. The client's own `clientMetadata.scope` does the job, so the harness rewrites
  nothing.
- **The official client cannot run step 8's "same flow for another resource".** It takes its `resource` from the
  server it connects to, and no node serves the other resource. Step 8, and step 9's short-lived token, use a scripted
  flow written in `walkthrough.ts`: the same PKCE S256 and `resource`, the same automatic login and the same token
  endpoint. Steps 4, 5 and 7 use the official client.

## 10. Deliberately not built

- An authorization server's features: users, consent, storage, refresh tokens, revocation, persistent keys and dynamic
  registration (WO §4).
- DPoP and token exchange.
- A required check.
- Any harness code in an edition, `bin/`, a tarball or an image.
- A change to the tour, beyond the one pointer in the teaching README.
- `-2013`'s items.
- The root lockfile's own `cross-spawn` advisories. The architect records them as a separate follow-up (D1).
