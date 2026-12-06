# FEEDBACK: CSR-WO-2014 part A (the dependency audit fails the build, with one written, expiring exception)

Branch `wo/CSR-WO-2014`, cut from `main` at `14b8ffe` (the WO's docs merge). Measured on Node v24.21.0 and npm
11.19.0 on the build host, 2026-12-06. Every commit's author and committer is the project bot's noreply address.
Part A only; part B (the re-lock) waits for 2026-12-12.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## 0. Promote-or-needs-none on `-2006`'s FEEDBACK: needs none

Its findings and the gate's rulings on them are in architecture §10 (the 2026-12-06 rows for `-2006` and for the
gate's ruling), recorded by docs PR #121 (`14b8ffe`).

## 1. §A.0 answers

### Q1. What `npm audit --json` reports today

Run at `14b8ffe`, in a full checkout and again in a `git archive` copy with no `node_modules` (the audit job runs
no `npm ci`). Both runs gave the same result. Advisories are read per advisory, from each finding's `via` objects,
not from the package-level `severity` (that is the maximum over a package's advisories).

| Tree | Package | Advisory | Severity | Affected range |
|---|---|---|---|---|
| root | `cross-spawn` | GHSA-ghv9-86vm-4v8m | **critical** | `>=7.0.0 <7.1.0` |
| root | `cross-spawn` | GHSA-m6qr-m48x-3xhh | **high** | `>=7.0.4 <7.1.0` |
| root | `cross-spawn` | GHSA-w3gc-668g-rf8f | **high** | `>=7.0.0 <7.1.1` |
| root | `minimatch` | GHSA-3924-r96c-gp9w | low | `>=11.0.6 <=11.0.9` |
| `dev/as-harness` | `cross-spawn` | GHSA-ghv9-86vm-4v8m | **critical** | `>=7.0.0 <7.1.0` |
| `dev/as-harness` | `cross-spawn` | GHSA-m6qr-m48x-3xhh | **high** | `>=7.0.4 <7.1.0` |
| `dev/as-harness` | `cross-spawn` | GHSA-w3gc-668g-rf8f | **high** | `>=7.0.0 <7.1.1` |

Package-level counts: root `critical 1, low 1` (2 packages); harness `critical 1` (1 package).

- **No flag-and-stop.** Neither tree reports a High or Critical other than the three named.
- **The severities are not three Criticals.** Architecture §10's `-2006` row calls the three advisories "Critical".
  npm reports one Critical and two High. Each exception entry carries the severity npm reports for its advisory,
  because the gate fails an entry whose severity differs from its finding (§A.2). · architecture §10 · record ·
  none needed for the gate; the §10 wording could be corrected at the next docs pass · no decision needed.
- **`minimatch` (low)** is below the gate's level and is neither gated nor excepted.
- **When the registry cannot be reached**, `npm audit --json` (measured against a closed loopback port) exits 1, the
  same code it uses for "findings present". It writes `{"message": "...", "error": {...}}` with no `metadata`. The
  exit code therefore cannot tell findings from failure, so the gate judges the report itself.

### Q2. Does the control-deletion harness reach a script under `.github/scripts`? **No.**

- A stub may change only a package's source (`packages/*/src/**`) or one of three named test-code controls
  (`TEST_CODE_CONTROLS`, `scripts/control-deletion.mjs:133`: the two supply-boundary files and
  `scripts/leak-gate.mjs`, the last added by an owner's ruling in `-2012` §1.16).
- A named test counts as red only when its assertion is thrown from a file under `packages/*/test/`
  (`scripts/control-deletion.mjs:418`).
- A deletion row for the gate would therefore need a test file under `packages/`, which the scope fence forbids.
  It would also need an edit to the runner's control list, and new rows in `controls.json` and `rows.lock`.
  Those rows would collide with PR 122 (`-2013`), which adds rows.

**The equivalent, held to N5 the same way:** a stub runner of the gate's own.

- `.github/scripts/audit-summary.deletions.test.mjs` holds one reviewed stub per guard, as an exact text
  replacement in `audit-summary.mjs`.
- For each stub, it applies the stub to the committed source and imports the stubbed module (from a `data:` URL;
  nothing is written to disk). It then runs the named test case against the stubbed module and requires the case
  to fail **by assertion** (`ERR_ASSERTION`).
- **A stub fails the run** when its old text does not occur exactly once (stale), when the named case stays
  green, or when the case fails by some other error.
- **A guard without a stub fails the run.** The gate exports its list of rule ids, and every rule must have a stub.
- **Every case must pass on the real module** in the same run.
- It runs in the `audit` job, ahead of the audit itself, on Linux, with no network.

## 2. Decision-needed

- **D1. The §10 wording "three Critical".** npm reports one Critical (GHSA-ghv9-86vm-4v8m) and two High. The exception
  entries carry npm's per-advisory severities, because the gate fails an entry whose severity differs from its advisory.
  · architecture §10, the `-2006` row · record · correct the wording at the next docs pass · no decision needed for part A.
- **D2. The part B date.** The WO says the re-lock is fireable on or after **2026-12-12**: 7.1.1 was published 2026-11-28,
  and two weeks later is 2026-12-12. `dev/as-harness/README.md` says "on or after **2026-12-13**". Part A left that line
  alone. · harness README · inconsistency · part B corrects whichever date the gate confirms · decision-needed (small).
- **D3. No ceiling on an exception's lifetime.** `expires` may be any calendar day, `9999-12-31` included, and the gate
  accepts it. The WO does not ask for a ceiling, and only the gate extends an expiry, which is a review rule, not a code
  rule. · `.github/scripts/audit-summary.mjs` · policy gap (adversarial pass) · backlog: a maximum lifetime, if the gate
  wants one · decision-needed.
- **D4. The job's flags have no test.** `--offline=false --include=dev --include=optional --include=peer
  --workspaces=false` (§5, finding 1) are the only thing that stops npm configuration from blinding a tree, and nothing
  goes red if a later edit drops them. The same holds for the rest of the workflow plumbing: the two report files, `|| true`,
  and the gate step. They were proven by the local runs in §4 and the CI red and green runs in §8, not by a test. A test
  that reads `ci.yml` and requires the flags is possible, but it was not built unasked · `.github/workflows/ci.yml` ·
  proof gap · decision-needed: whether to pin the flags with a test.

## 3. What was built (part A)

- **The gate:** `.github/scripts/audit-summary.mjs`, same name, header rewritten. `evaluate` takes the two parsed reports,
  the exception document and `today`, and returns every failure with its rule id. Only the command-line wrapper reads the
  clock, as a UTC day.
- **It fails when:**
  - a High or Critical advisory, in either tree, is not covered by an unexpired entry for that advisory *on that package*;
  - a report is missing or incomplete, or contradicts itself: counts that disagree with its packages, an advisory it
    cannot read, or a High or Critical package that no advisory explains;
  - the exception file is missing, unreadable, or not exactly `{"exceptions": [...]}`;
  - an entry is malformed, expired, unused, or names a package or severity other than its advisory's.
- **Each failure** prints as a `::error` annotation and lands in the job summary. The summary also names which entries
  applied, and says plainly when a tree's audit did not complete.
- **The exception file:** `.github/audit-exceptions.json`, the WO's name, holding the three entries and nothing else. The
  fields are `advisory`, `package`, `severity`, `reason` and `expires`. The severities are npm's: critical, high, high
  (D1). Each reason is the WO's text, and each entry expires 2026-12-13. An empty list is valid, so part B keeps the file.
- **The job** (`.github/workflows/ci.yml`, `audit`): it runs the gate's tests first, then `npm audit --json` for each tree
  into its own file, then the gate. `|| true` hides only npm's exit code, which is 1 both for "findings" and for "failed",
  so the gate judges the report instead. Both audit lines force `--offline=false --include=dev --include=optional
  --include=peer --workspaces=false` (§5, finding 1).
- **Tests:** `.github/scripts/audit-summary.test.mjs`, 83 tests.
  - 42 rule cases, §A.3's eight among them, each its own test. Each asserts the *exact set* of rules that failed, so
    one rule cannot stand in for another's deletion.
  - 37 deletion stubs (§1 Q2), one per guard whose deletion leaves the gate running, and one completeness check: every `fail("…",` call must be deleted by some stub, and every
    failing case must be named by one.
  - Three command-line tests that run the script as CI does: exit 0; exit 1 with an annotation on an injected unexcepted
    finding; exit 1 when nothing was written.
  - The fixtures are real npm output: both trees at `14b8ffe`, and npm's report when the registry cannot be reached.
- **Records:** in architecture §10, the gate's 2026-12-06 row now names the gate and the file, one sentence changed. The
  harness README's advisory section points at the exception file.
- **Scope fence:**
  - `git diff 14b8ffe -- packages`: empty.
  - No dependency was added.
  - No change to branch protection or required checks.
  - Dependabot's PR was not touched.
  - Part B was not started.

**Guards not proven by a stub, and why.** Each of these is type narrowing. Its deletion makes the gate throw, and a throw
exits non-zero, which fails closed. The deletion runner rejects a non-assertion failure, so a stub for it would be
counted as a miss: `!Array.isArray(list)` in the exception reader, the cycle guard `seen.has` in `reach`, `isDay`'s NaN
check, and the `typeof` checks before each validator. The workflow's own lines are not unit-tested either (D4). The PR body
says "one per guard"; it means one per guard of this kind, and the PR body could not be edited after opening.

## 4. Gates (on the build host, at the last code commit)

| Check | Result |
|---|---|
| `node scripts/test.mjs ".github/scripts/audit-summary.test.mjs"` | 83 of 83 pass |
| `npm run check` (typecheck, lint, build, every suite) | exit 0, run at `be4ed38`; the later commits change only `.github/` and the gate's tests, which were re-run with `tsc` and `eslint` |
| `node scripts/leak-gate.mjs --tree` and `--history` | exit 0 |
| Planted bad stubs: one that deletes nothing, one stale, one that crashes | each fails its deletion test, for its own reason |

**The job's commands, run locally in a copy with no `node_modules`:**

| Run | Result |
|---|---|
| As committed | exit 0, `passed` |
| One entry removed, so GHSA-ghv9 is unexcepted | exit 1, an `::error` annotation for each tree |
| Registry unreachable | exit 1, "the audit did not complete" for both trees |
| The harness's `.npmrc` set to `offline=true`, with the job's flags | npm still asks the registry; exit 0 on the real report |
| A root `.npmrc` with `workspace=packages/core` (or the same in the environment), with the job's flags | npm errors ("Cannot use --no-workspaces and --workspace"); the gate reports the audit incomplete |

## 5. Adversarial pass (a fresh subagent that wrote none of it; no network)

1. **Fail-open, closed for the settings probed.** npm configuration can blind a tree, and the gate cannot tell a blinded
   report from a clean one, so the fix is in the job's flags.
   - **`offline=true`** in a tree's `.npmrc`: `npm audit --json` exits 0 and writes a complete, all-zero report without
     asking the registry. Reproduced for the harness tree. Closed by `--offline=false`, re-run with the hostile `.npmrc`.
   - **`workspace=packages/core`**, found while re-checking this finding: npm audits only that workspace, so the root's
     `minimatch` advisory vanished from a report that looked complete. Closed by `--workspaces=false`, which makes npm
     refuse the combination, and the gate then reports the audit incomplete. Without a filter, the flag gives the same
     report as before: 224 dependencies at the root, 52 in the harness.
   - **`omit=dev`/`optional`/`peer`, `production=true`, `NODE_ENV=production`, `audit=false`, `workspaces=false`,
     `dry-run=true` and `audit-level`**: probed against an unreachable registry with the job's flags. Each still asked the
     registry. The `--include` flags are kept for the `omit` the subagent reported, which was not reproduced here.
   - **Not closable by flags:** a `registry=` line pointing at a mirror that answers "no advisories". That is a reviewed
     `.npmrc` change, the same as any other edit to CI.
2. **Fail-closed-wrongly, fixed.** An advisory reported on two packages could never be excepted: `entry-package` fired
   on both entries. Coverage is now per advisory *and* package, and a severity is judged on the entry's own package.
   New cases: "the same advisory on another package fails"; "an advisory on two packages, with an entry for each,
   passes".
3. **Unproven guards, fixed.** Four weakening mutants survived all 70 tests of the time. Each now has a case and a
   stub:
   - packages given as a list;
   - a High (not only Critical) package that no advisory explains;
   - an advisory reported at two severities;
   - the same advisory on another package.
4. **Workflow-command injection, fixed.** An entry's `package` could carry `\n::stop-commands::…` into the log. It must now
   be an npm package name, and `reason` may hold no control character. Each rule has a case and a stub.
5. **Cosmetic, left as backlog:**
   - A `via` chain about 3,000 deep overflows the stack. The run exits 1, with no summary.
   - A byte-order mark in the exception file fails it.
   - An exact duplicate entry passes silently.
   - With duplicate JSON keys in an entry, the last one wins.
   - No ceiling on `expires` (D3).

**What held:**
- Time zones: the command line under UTC+14 and UTC−11 gives the right verdict on the expiry day and on the day after.
- Prototype-named packages (`__proto__`, `constructor`, `hasOwnProperty`) are gated.
- Cycles, string `via` naming a missing package, a version-1 report, ENOLOCK, truncated or zero-byte reports, a report
  that is an array, a string or `null`, and counts given as strings all fail.
- An uppercase GHSA id, an `http:` url and a `High` severity are each refused.
- The exception file as `{}`, `[]`, with extra or `__proto__` keys, all fail, and `{"exceptions": []}` excuses nothing.
- The deletion machinery is not vacuous.

**Re-run against the parked gate.** The pass attacked `be4ed38`. Its scripts were re-run against the final gate and
against `be4ed38`, and the outputs compared. They differ only where this pass's fixes intended: an advisory on two
packages with an entry for each now passes; `cross-spawn\n::stop-commands::zz` is now a malformed entry; the same
advisory on another package is now uncovered. Everything in "what held" still holds, and the 3,000-deep chain still
overflows the stack, as before.

## 6. Reduction pass (a fresh subagent; diff-sized; each removal tested alone, then together)

Accepted, 30 lines net:
- the fixture `exceptions.json`, a byte copy of the real file, which part B would have stranded;
- two single-use test helpers;
- a dead branch in `reach`: `get` already returns undefined for a name the report does not own;
- a header paragraph that repeated the test file's.

Rejected, each with its reason:
- trimming the fixtures (they would stop being real npm output);
- the advisory de-duplication (it is observable in the summary);
- the "two packages" passing case (it is the only positive check of per-package coverage);
- shortening the summary's first line (it is what a reader of a failed build sees).

After the survivors: 83 of 83 pass, and `tsc` and `eslint` are clean.

## 7. Deliberately not built

- No change to the control-deletion runner, its manifest or `rows.lock` (§1 Q2). Those would need a test under
  `packages/` and would collide with PR 122.
- No duplicate-entry rule, no byte-order-mark tolerance, and no lifetime ceiling (§5 item 5, D3).
- The gate's tests run in the `audit` job only, not in `npm run check`. The job runs on Linux, and the tests use no
  platform path.

## 8. CI on the branch (PR #124)

| Run | Commit | Result |
|---|---|---|
| **Red-proof** 47715486184 | `d83149f`, a temporary commit removing the GHSA-ghv9 entry | `audit` **failed**: the gate's 83 tests passed, then "root: GHSA-ghv9-86vm-4v8m (cross-spawn, critical) is not covered by an unexpired exception entry", the same for `dev/as-harness`, exit 1 |
| **Green** 47715555954 | `44d6c9d`, the entry restored (tree identical to `b7e7171`) | 31 of 31 jobs succeeded: `test` on ubuntu and windows, every control-deletion shard, `dev-as-walkthrough`, `leak-gate`, `sbom`, and `audit` ("Dependency audit: passed", with the three entries applied) |

After these runs, a later commit added `--workspaces=false` to both audit lines (§5, finding 1) and corrected this file. The run of the final head is on the PR.
