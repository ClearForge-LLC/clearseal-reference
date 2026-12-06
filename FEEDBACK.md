# FEEDBACK: CSR-WO-2006 (the development authorization-server harness)

Branch `wo/CSR-WO-2006`, cut from `main` at `42df470` (the WO's docs merge). Measured on Node v24.21.0 on the
build host, 2026-12-06. Every commit's author and committer is the project bot's noreply address.

**Stopped at §7, fourth bullet** ("the dependency's `npm audit` shows a High or Critical"), at §0 Q1, before
any harness code was written. The decision is in §2, and the architect **ruled it on 2026-12-06**: accept,
with conditions. The build continued under that ruling. Nothing under `packages/` changed. `git diff 42df470 -- packages/core`
is empty, and so is `git diff 42df470 -- packages package.json package-lock.json`.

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
  | Two at `/auth` and at `/token` | `200` with an **opaque** 43-character token, `scope` `""` | **Refused**: `invalid_token`, reason `malformed` |
  | One at `/auth`, two at `/token` | `200`, opaque | **Refused**: `malformed` |
  | Another allowed resource | A JWT whose `aud` is that resource | **Refused**: reason `aud` |

  So with more than one `resource`, the library answers with a token the node refuses, not with an
  error. The WO asked which: it is the second.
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

## 3. Gates (at the stop)

- `git diff 42df470 -- packages/core`: **empty**.
- `git diff 42df470 -- package.json package-lock.json packages`: **empty**. The new tree touches neither
  the root lockfile nor any workspace.
- `npm audit --prefix dev/as-harness`: **1 critical**. This is the stop.
- `npm run check` on the build host: **green**. Typecheck, lint, build, the suite and `test:subset`. The
  harness package holds no source file yet, so lint sees nothing new.
- `npm run leak-gate`: the self-test passes; the tree (908 files) and the history (110 commits) are clean.
- `npm run control-deletion`: **not run** at the stop. The change adds no control and touches no row or
  stub: `dev/as-harness/{package.json,.npmrc,package-lock.json}` and this file.

## 4. Deliberately not built

Everything in §1.1 to §1.3: the harness, the walkthrough document and program, the CI job, the README
pointers and the §2.3 row. Each waits on D1.
