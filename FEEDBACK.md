# FEEDBACK: CSR-WO-2006 (the development authorization-server harness)

Branch `wo/CSR-WO-2006`, cut from `main` at `42df470` (the WO's docs merge). Measured on Node v24.21.0 on the
build host, 2026-12-06. Every commit's author and committer is the project bot's noreply address.

**Stopped at §7, fourth bullet** ("the dependency's `npm audit` shows a High or Critical"), at §0 Q1, before
any harness code was written. The decision is in §2, and the architect **ruled it on 2026-12-06**: accept,
with conditions. The build continued under that ruling. Q2 to Q4 were **not run**, because the WO answers §0
in order and this stop comes first. Nothing under `packages/` changed. `git diff 42df470 -- packages/core`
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

### Q2, Q3, Q4: not run

Q2 (every check unchanged), Q3 (TLS through `AUTH_JWKS_CA_FILE`) and Q4 (the official client headless)
come after Q1's stop. None was run, and no claim is made about them.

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
