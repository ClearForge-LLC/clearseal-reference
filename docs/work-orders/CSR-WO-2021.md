# CSR-WO-2021 — Each audited lockfile is the one npm would write

> **Status: fireable.** The first of the backlog items, in the order the gate ruled on 2026-12-14: this, then the
> test flakes (the Windows validation timing in `one-writer.test.ts`, and the approval listener's `EADDRINUSE`
> baseline), then a portable-name rule for the release listing, then the interop spike's lockfile.
>
> Grounds: `CSR-WO-2014` part B's FEEDBACK F2 (its adversarial pass, A3), ruled to the backlog by the architect
> (architecture §10, 2026-12-14). Not classed security-critical: it changes CI and one script, not the core. The
> architect reviews it; no external red team.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main`. **Branch:** `wo/CSR-WO-2021`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session. **Phase:** P2, off the critical path.

**Grounds:**
- `docs/northstar.md`: N2 (fail closed), N5 (a control proven by its deletion).
- `docs/architecture.md` §10, the 2026-12-14 row for `-2014` part B (the rulings on its FEEDBACK).
- `.github/workflows/ci.yml`, job `audit`; `.github/scripts/audit-summary.mjs`.

## The gap

The audit gate decides runtime or dev from npm's `--omit=dev` report, and npm decides that from the lockfile's `dev`
flags. A hand edit of one flag (`"dev": true` on a runtime package) makes npm leave the package out of the
`--omit=dev` report, so a runtime High reads as dev and passes. `npm ci --omit=dev` would still install it. Other hand
edits have the same shape: an `optional` or `peer` flag, or a `resolved` or `integrity` that is not the one npm would
write. Today only review of the lockfile diff stands against them.

## Build

### 0. Answer first, in FEEDBACK §0

Choose, with measurements, between:
- **(a) Regenerate and compare.** In a scratch copy of each tree, `npm install --package-lock-only --ignore-scripts`
  with the repository's pinned npm, then compare the result with the committed lockfile. Any difference fails.
- **(b) Recompute offline.** Derive each package's `dev`, `optional` and `peer` flags from the dependency graph the
  lockfile itself records (`dependencies`, `devDependencies`, `optionalDependencies`, `peerDependencies` from the
  root down), and compare them with the flags it states. No network.

Report for each:
- whether it is deterministic across both CI legs and across a re-run;
- whether it needs the network, and how it fails when the registry is unreachable (it must fail closed);
- what it does not catch.

The architect's lean is (a), because it is npm's own answer. If (a) moves a lockfile that nobody hand-edited (npm
rewriting a field, or re-resolving a range), that is a stop: report it before choosing (b).

### 1. The check

- It runs in the `audit` job, before the `npm audit` lines, over the two trees the audit covers: the root and
  `dev/as-harness`. A difference in either fails the job, and names the tree and the first differing package path.
- It never writes the committed lockfile. It works on a copy, or compares in memory.
- It respects the two-week age floor by construction. It must not resolve a version the lockfile does not already
  hold. Show this in FEEDBACK.
- The audit lines' exact-text test (`-2014` part B, D4) is updated for any line this adds or moves, and still holds
  every line to its text.

### 2. Tests (each with a deletion stub that turns it red)

- A lockfile with `"dev": true` hand-set on a runtime package fails, naming the package.
- The same for an `optional` flag, and for a `resolved` or `integrity` changed by hand.
- The committed lockfiles pass.
- Under (a), an unreachable registry fails closed (no lockfile is judged canonical without the check completing).

### 3. CI

- A red run: one commit hand-sets `"dev": true` on a runtime package in the root lockfile, and the `audit` job fails
  on it; the next commit reverts it.
- Then the green run on the final head.

## Scope fence

- No change under `packages/`. No new runtime dependency.
- No version moves in either lockfile. If the check cannot pass without one, that is a stop.
- `spikes/2010-interop`'s lockfile is a later item, not this one.
- No change to branch protection; `audit` is already a required check.

## Flag-and-stop

Stop and say so when:
- (a) changes a lockfile that nobody edited by hand;
- the check needs a version that is under the age floor;
- the check cannot fail closed without failing on every run;
- anything would put a real key, host name or fleet name in the repository.

## Adversarial and reduction passes

A fresh subagent tries to pass a falsified lockfile:
- a flag on a nested `node_modules/a/node_modules/b` entry;
- a package moved between `dependencies` and `devDependencies` in `package.json` together with the lockfile;
- whitespace, key order or a duplicate key in the lockfile;
- an `.npmrc` or environment setting that changes what npm writes.

Then a reduction pass sized to the diff. Report both in FEEDBACK.

## Kickoff prompt

`/goal`:
> Each audited lockfile (the root and dev/as-harness) is checked in the audit job to be the one npm would write, so a hand-set dev, optional or peer flag, or a hand-changed resolved or integrity, fails the job naming the tree and the package; the check fails closed and moves no version; each rule has a test that goes red without it. Parked as one unmerged PR from wo/CSR-WO-2021 with CI green, or stopped at a flag-and-stop with the question in FEEDBACK.

Kickoff:
- Sync from live `main` and branch `wo/CSR-WO-2021`.
- Read this WO, then the `audit` job and `audit-summary.mjs`, and `-2014` part B's FEEDBACK §5 (A3) in git history.
- Answer §0 first, with measurements.
- Build; run the adversarial subagent and a reduction pass; report both in FEEDBACK.
- Report the PR link, the red run and the green run. Do not merge.
