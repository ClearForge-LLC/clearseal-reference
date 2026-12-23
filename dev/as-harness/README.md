# dev/as-harness: a development authorization server

**DEVELOPMENT AUTHORIZATION SERVER — NOT A PRODUCT.** No identity, consent, storage, revocation or key custody. Never point a
deployed node at it.

A local OAuth server (`oidc-provider`, pinned exactly) on `127.0.0.1` over HTTPS, with its keys and a CA made at start and
removed at exit, and one development user signed in automatically (DEVELOPMENT-ONLY AUTOMATIC LOGIN). What it proves, and the
one command that proves it, are in [WALKTHROUGH.md](WALKTHROUGH.md). `npm --prefix dev/as-harness start -- --resource <url>`
starts the server alone.

**It authenticates no one.** While it runs, any local user or process that can reach its loopback port can get a token for the
resources it was started with. Run it only on a machine you alone use, and only for as long as you need it.

**What it is not.** It is not a workspace, and nothing depends on it: no package, edition, release tarball or image. It is
installed only by `npm ci --ignore-scripts --prefix dev/as-harness` (its `.npmrc` sets `ignore-scripts=true` too), and this package is never in the
root lockfile or the SBOM. Its library is there already for another reason: `oidc-provider` 9.15.1 is also a devDependency of
`@clearseal/core`, for `packages/core/dev/oidc`. This package adds nothing to either. It binds `127.0.0.1` only and refuses any other `--host`. It writes nothing into the repository.

## Advisories in its dependency tree: none today (re-locked by `CSR-WO-2014` part B)

`npm audit --prefix dev/as-harness` reports nothing. Before the re-lock below, it reported one Critical (architect's ruling D1,
2026-12-06): `cross-spawn` 7.0.6, brought in by `@modelcontextprotocol/client`, carrying three advisories, each a Windows
`cmd.exe` injection:

| Advisory | What it is |
|---|---|
| GHSA-ghv9-86vm-4v8m | Command injection on Windows when spawning batch files |
| GHSA-m6qr-m48x-3xhh | Argument injection on Windows via backslashes before a double quote |
| GHSA-w3gc-668g-rf8f | Command injection on Windows when the command is not a plain program name or path |

Why none was reachable here:
- **Windows only.** Each needs `cmd.exe`. The harness runs on Linux (the build host and CI's ubuntu runner).
- **Never loaded.** The only files of the client that import `cross-spawn` are its `stdio` entry (`dist/stdio.mjs` and
  `dist/stdio.cjs`). Nothing here imports that entry: the client is imported from its main entry only, and the main entry does
  not import the `stdio` files. A module-load trace of a full walkthrough run (`strace -f -e trace=openat`) opened no file
  with `cross-spawn` in its path.
- **Nothing is spawned through it.** The walkthrough starts its two children with `node:child_process` directly.

The two-week age floor excluded the fixed release (`cross-spawn` 7.1.1, published 2026-11-28 23:09 UTC) until **2026-12-12**,
so the lockfile kept 7.0.6. The lock was re-made on 2026-12-13 by the floor, with no override:
`npm update cross-spawn --before=2026-11-29 --package-lock-only`. Only the `cross-spawn` entry moved (7.0.6 to 7.1.1; 7.1.2,
published 2026-11-29, is still under the floor). The root lockfile was re-locked the same way.

**CI's `audit` job fails on what this tree adds** (`CSR-WO-2014`). This tree is a development harness, so its findings are
dev findings: a Critical fails the build, and a High does not. A dev finding that cannot be fixed yet is written into
[`.github/audit-exceptions.json`](../../.github/audit-exceptions.json) with a date to look at it again. That file holds
no entry today. Only the gate extends an entry's date.
