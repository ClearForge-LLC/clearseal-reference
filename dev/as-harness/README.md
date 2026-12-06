# dev/as-harness: a development authorization server

**DEVELOPMENT AUTHORIZATION SERVER — NOT A PRODUCT.** No identity, consent, storage, revocation or key custody. Never point a
deployed node at it.

**What it is.** A local OAuth server (the `oidc-provider` library, pinned exactly) on loopback, over HTTPS, with its keys and a CA
made at start and removed at exit. A client completes the authorization-code flow with PKCE (S256) and a resource indicator
(RFC 8707) and gets a short-lived JWT access token whose `aud` is the resource. A teaching node, configured only with the printed
`AUTH_*` lines and the CA file, accepts that token and refuses the others. One development user is signed in automatically
(labelled DEVELOPMENT-ONLY AUTOMATIC LOGIN); there is no login page.

**The one command.** From the repository root, after `npm ci` and `npm run build`:

```
npm ci --prefix dev/as-harness && npm --prefix dev/as-harness run walkthrough
```

It starts the server and a teaching node, runs the flow and three refusals (another audience, an expired token, a forged
signature), and exits non-zero at the first step that does not hold. `npm --prefix dev/as-harness start -- --resource <url>`
starts the server alone. Each step, with real output, is in [WALKTHROUGH.md](WALKTHROUGH.md).

**What it is not.** It is not a workspace, and nothing depends on it: no package, edition, release tarball or image. It is
installed only by `npm ci --prefix dev/as-harness` (its `.npmrc` sets `ignore-scripts=true`), and this package is never in the
root lockfile or the SBOM. Its library is there already for another reason: `oidc-provider` 9.15.1 is also a devDependency of
`@clearseal/core`, for `packages/core/dev/oidc`. This package adds nothing to either. It binds `127.0.0.1` only and refuses any other `--host`. It writes nothing into the repository.

## Known advisories in its dependency tree (architect's ruling D1, 2026-12-06)

`npm audit --prefix dev/as-harness` reports one Critical: `cross-spawn` 7.0.6, brought in by `@modelcontextprotocol/client`. It
covers three advisories, each a Windows `cmd.exe` injection:

| Advisory | What it is |
|---|---|
| GHSA-ghv9-86vm-4v8m | Command injection on Windows when spawning batch files |
| GHSA-m6qr-m48x-3xhh | Argument injection on Windows via backslashes before a double quote |
| GHSA-w3gc-668g-rf8f | Command injection on Windows when the command is not a plain program name or path |

Why none is reachable here:
- **Windows only.** Each needs `cmd.exe`. The harness runs on Linux (the build host and CI's ubuntu runner).
- **Never loaded.** The only files of the client that import `cross-spawn` are its `stdio` entry (`dist/stdio.mjs` and
  `dist/stdio.cjs`). Nothing here imports that entry: the client is imported from its main entry only, and the main entry does
  not import the `stdio` files. A module-load trace of a full walkthrough run (`strace -f -e trace=openat`) opened no file
  with `cross-spawn` in its path.
- **Nothing is spawned through it.** The walkthrough starts its two children with `node:child_process` directly.

The two-week age floor excludes the fixed release (`cross-spawn` 7.1.1, 2026-11-28), so the lockfile keeps 7.0.6, the version the
root lockfile already holds. **Re-lock to `cross-spawn` 7.1.1 on or after 2026-12-13**, with a lock made from an age floor two
weeks before that day and no override.
