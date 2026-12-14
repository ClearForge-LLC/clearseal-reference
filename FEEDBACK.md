# FEEDBACK: CSR-WO-2014 part B (the `cross-spawn` re-lock, and the audit gate's thresholds by what ships)

Branch `wo/CSR-WO-2014b`, cut from live `main` at `2f64be8` (#144, the expiry moved to 2026-12-16). Measured on Node
v24.21.0 and npm 11.19.0 on the build host, 2026-12-13 (UTC), and on CI where named. Every commit's author and
committer is the project bot's noreply address. Part B and B.1 items 1 to 4 only. Item 5, making `audit` a required
check, is the architect's or the gate's, after merge.

**When it started.** The kickoff arrived on 2026-12-13 at about 04:00 UTC. That is before the 23:00 UTC resume in the
gate's schedule of 2026-12-09 (architecture §10). The build followed the kickoff. The WO's own condition was already
met: `cross-spawn` 7.1.1 cleared the two-week floor at 2026-12-12 23:09 UTC. The exception's expiry (2026-12-16) was
not touched.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## 0. Promote-or-needs-none on `-2019` part B's FEEDBACK (merged as `06ec248`, #142): needs none

`main` moved to `06ec248` during this build, then to `bcf1a9b` (docs only, #148). Each was merged in with a merge
commit (§4). `main`'s FEEDBACK is `-2019` part B's. This file replaces it, and it stays in `06ec248`. It parked with
no open question ("no flag-and-stop", round eight). Its merge and findings are in architecture §10's 2026-12-13 row
for #142, added by #148. `-2019` part A's findings are in §10's 2026-12-08 rows (docs PR #140).

## 1. The re-lock

**The procedure.** It is the one `-2006` used and recorded (its FEEDBACK D1, option 2): a lock made with `--before`
set two weeks back from the day of the lock, and no override. The lock was made on 2026-12-13, so the floor is
`--before=2026-11-29`. The command, in the root and in `dev/as-harness`:

```
npm update cross-spawn --before=2026-11-29 --package-lock-only
```

`npm update <name>` moves only the named package. `--before` keeps it to a version published before the floor.

| `cross-spawn` | Published (UTC) | Under the floor of 2026-11-29? |
|---|---|---|
| 7.0.6 (was locked) | 2024-11-18 | no |
| 7.1.0 | 2026-11-28 18:48 | no |
| **7.1.1** (now locked) | 2026-11-28 23:09 | no: 14 days and 5 hours old at the lock |
| 7.1.2 | 2026-11-29 03:57 | **yes**: excluded, and not taken |

**Proof that only the intended entries moved.** Every `packages` entry of each lockfile was compared with `main`'s,
and so was every top-level key:

| Lockfile | Entries | Entries that differ | Top-level keys that differ |
|---|---|---|---|
| `package-lock.json` | 225 | `node_modules/cross-spawn` 7.0.6 → 7.1.1 | none |
| `dev/as-harness/package-lock.json` | 53 | `node_modules/cross-spawn` 7.0.6 → 7.1.1 | none |

In each, the moved entry changes its `version`, `resolved` and `integrity` and nothing else. 7.1.1 declares the same
three dependency ranges as 7.0.6 (`path-key`, `shebang-command` and `which`), so nothing new is installed. `-2006`'s
FEEDBACK D1 read `npm diff` from 7.0.6 to 7.1.1. The diff adds no `require`, network call, `eval` or script. Each
`git diff` is 3 lines out and 3 in.

**The audits after the re-lock.** These are the three lines the `audit` job now runs, run on the build host:

| Report | High / Critical | Other | npm's exit status |
|---|---|---|---|
| the root, in full | 0 / 0 | one Low: `minimatch` GHSA-3924-r96c-gp9w (dev, through `eslint`) | 1 |
| the root, `--omit=dev` | 0 / 0 | none | 0 |
| `dev/as-harness` | 0 / 0 | none | 0 |

The gate passes on them with the committed exception file, which now holds no entry. Before the re-lock, all three
reports carried `cross-spawn`'s Critical and two Highs, and each exited 1. Those reports are now fixtures.

**F1 · `spikes/2010-interop/package-lock.json` · scope note · recommendation: a one-line re-lock by the same command
when the architect chooses · decision-needed: no.** It still locks `cross-spawn` 7.0.6. It is not a workspace of the
root and has its own lockfile. CI does not audit it, and the WO names only the root and `dev/as-harness`. Not touched.

## 2. Decision-needed: one, F2 in §5 (scope, not a stop). Two readings the architect should check

**R1 · how the two root reports are reconciled (B.1 item 1 asks this to be said here).**
- **What is runtime.** An advisory is runtime when npm lists it in the root's `--omit=dev` report. This is keyed by
  advisory id, not by advisory and package, so a runtime advisory is runtime wherever else it appears, the harness
  included. This is the stricter of the two keys.
- **What is dev.** Every other advisory: the root's dev-only tools, and all of `dev/as-harness`.
- **Where findings come from.** From the full root report and from the harness report. The `--omit=dev` report only
  decides the scope.
- **The two root reports must agree.** If the `--omit=dev` report lists an advisory the full root report does not,
  the gate fails (`reports-disagree`).
- **Without a runtime report.** If the `--omit=dev` report is missing or incomplete, the gate fails
  (`report-incomplete`). It also treats every advisory as runtime. It never falls back to dev.
- **The flags.** The runtime line carries `--omit=dev` and never `--include=dev`. npm lets `--include` win over
  `--omit`; the first probe here showed it, still listing the dev-only `minimatch`. The D4 test holds the line to this.

**R2 · "a High npm reports in both trees counts as runtime" (B.1 item 4).** The phrase is read with item 1's rule,
since a tree's presence alone cannot make anything runtime. The case puts one High in the root, in its `--omit=dev`
report and in the harness. It asserts that the gate fails, and that both findings, the root's and the harness's, are
scoped runtime. A High in the root and the harness but not in the `--omit=dev` report is dev, and passes. The case
"a dev High passes" covers that.

## 3. What was built

**The re-lock and the exception file.** These are in one commit, so the three entries never sit beside a tree that
no longer has their advisories, where they would fail as unused. `.github/audit-exceptions.json` is
`{ "exceptions": [] }`. The file and the gate stay.

**B.1 item 1, two thresholds** (`.github/scripts/audit-summary.mjs`):
- The job writes three reports: the root, the root with `--omit=dev`, and `dev/as-harness`.
- In runtime, a High or a Critical fails. In dev, only a Critical fails.
- Every earlier rule stands: fail closed, per advisory and per package, expired, unused or malformed entries.

**B.1 item 2, no silent pass** (`.github/workflows/ci.yml`):
- Each line is now `s=0; npm audit … > <report> || s=$?; echo "$s" > <report>.status`. The `|| s=$?` keeps the
  runner's `bash -e` from stopping the step, and records npm's own status.
- Every line passes `--audit-level=info`. That fixes the status's meaning: npm exits 1 exactly when its report counts
  an advisory, and 0 when it counts none. This was read from npm's source (`npm-audit-report`'s `exit-code.js`) and
  measured. Without the flag, `npm_config_audit_level=none` in the environment made npm exit 0 over a Low.
- The gate fails on a missing status, or one its report does not explain (`status-unexplained`). That covers 0 beside
  a counted advisory, 1 beside none, and anything else, such as 130. The status is judged only beside a complete
  report. An audit that failed exits 1 with an incomplete report, which already fails.

**B.1 item 3, `scope` on each entry.**
- `scope` is `runtime` or `dev`. It is required, and nothing beyond the six fields is allowed.
- An entry whose scope differs from the one npm's reports give its advisory fails (`entry-scope`). That holds both
  ways, so a runtime finding cannot be written down as dev. It is judged only with a complete runtime report.
- A dev entry for a High is malformed. A dev High does not fail, so such an entry would excuse nothing.

**B.1 item 4, tests.** The six named cases are present, with "today" as an input:
- a runtime High fails;
- a dev High passes (in the root's dev tools, and in the harness);
- a dev Critical fails;
- an excepted dev Critical passes until its date, and fails the day after;
- a High npm reports in both trees counts as runtime, in each tree;
- a missing `--omit=dev` report fails.

Further cases:
- the scope rules: a missing scope, an unknown scope, a dev entry for a High, an entry scoped wrongly either way, and
  scope not judged without a runtime report;
- reconciliation;
- the exit status: missing, 0 beside a finding, 1 beside none, and 130.

§A.3's "a High fails" is now "a runtime High fails". A root High that is not in the `--omit=dev` report is dev, and
passes.

**"It does not change an outcome. Show that in a test."** This is the block "the exit status changes no outcome on
what npm writes". It takes every report npm actually wrote, with the status npm actually gave it: before the
re-lock, with and without the entries; after it; and with the registry unreachable. On each, it asserts the same
verdict from the gate as written and from the gate with the status rule deleted.

**D4, the `ci.yml` flags** (block "ci.yml's npm audit lines (D4)"). The check holds `ci.yml` to exactly three
`npm audit` command lines, in the gate's report order, each equal to its text in the test's oracle. Lines are found
by `npm\s+audit`; comment lines are not commands. The first version checked only that each flag was present. The
adversarial pass broke that (§5 A2), so the check now compares exact text.

The oracle is checked against the rule:
- on each line, `--json`, `--audit-level=info`, `--offline=false`, `--registry=https://registry.npmjs.org/`,
  `--include=optional`, `--include=peer` and `--workspaces=false`;
- `--include=dev` on the two full lines, and `--omit=dev` with no `--include=dev` on the runtime line;
- `--prefix dev/as-harness` on the harness line only;
- each report and its status written to the files the gate reads.

Its own red proof:
- every `--` flag on every line is dropped in turn, and the check must go red;
- named mutations must also turn it red: `|| true`, the status discarded, `--include=dev` added to the runtime line,
  the runtime report written over the root's, the harness audited at the root, a repeated `--offline` at the end of
  a line, and a fourth audit line (also spelled `npm  audit`, with two spaces).

Each mutation is applied only to the audit line it names, and the test asserts that it changed the text. Two
mutations as first written hit other lines: a comment that mentions `--omit=dev`, and the walkthrough job's
`npm ci --prefix dev/as-harness`. Both were caught when the test failed, and corrected.

**N5.** Every new guard has a deletion stub that must turn its cases red by assertion:
- the three new `fail()` calls;
- the scope check, and the rule that a dev entry is for a Critical;
- both thresholds, both directions;
- runtime by the `--omit=dev` report, and runtime when that report is missing;
- reconciliation only against a complete root report;
- scope judged only with a runtime report;
- both directions of the status rule.

The suite's existing check still holds: every `fail()` call has a stub, and every case is named by one.

**D2, the harness README.** Its advisory section is in the past tense. It records:
- the floor clearing on **2026-12-12** (it said 12-13);
- the command and the one entry that moved;
- that the harness's findings are dev findings;
- that the exception file holds no entry.

## 4. Gates (on the build host)

The full suites ran at `3e60811`. The three commits after it (the adversarial fixes and the reduction) change only
`.github/`, so at `6537e67` the rows marked HEAD were run again.

| Gate | Result |
|---|---|
| `node scripts/test.mjs ".github/scripts/audit-summary.test.mjs"` (the `audit` job's first step), HEAD | **125 of 125** pass (part A: 83) |
| `npm run typecheck`, `npm run lint`, HEAD | each exits 0 |
| `npm run check` (node version, typecheck, lint, build, `npm test`, the subset test) | exit 0. `npm test`: 21, 1594, 69 and 8 tests pass; the subset 5 |
| `npm run tour` | **13 of 13** steps refused as expected |
| `npm --prefix dev/as-harness run walkthrough` (after `npm ci --prefix dev/as-harness`, now with 7.1.1) | **11 of 11** steps held |
| The three audit lines of `ci.yml`, run as written under `bash -eo pipefail`, then `node .github/scripts/audit-summary.mjs`, HEAD | statuses 1, 0, 0; the gate **passed**, exit 0 |
| `npm run leak-gate` (self-test, tree, history), HEAD | each exits 0 |
| **On the merged tree** (`8d2f794`, `main` at `06ec248` merged in with a merge commit), after `npm ci` of both trees: `npm run check` | exit 0. `npm test`: 21, **1665**, 69 and 8 tests pass; the subset 5 |
| Merged tree: tour, walkthrough, the gate's tests, the three live audit lines and the gate, the leak gate, `control-deletion --self-test` | 13 of 13; 11 of 11; 125 of 125; statuses 1, 0, 0 and **passed**; each exits 0; passed |
| **After the second merge** (`0916934`, `main` at `bcf1a9b`, docs only, #148) | the code is identical to `58f4479`. The leak gate (self-test, tree, history) and the gate's 125 tests were re-run and pass |
| Scope fence | nothing under `packages/`, `pins/`, `test/` or `scripts/` changed. No new dependency. Branch protection not touched |

## 5. Adversarial pass (a fresh subagent that wrote none of it, at `3e60811`)

It attacked the gate's functions with crafted inputs, and the gate end to end. For the end-to-end runs, a scratch
tree with a runtime dependency carrying two real High advisories went through the `ci.yml` lines, run under
`bash -eo pipefail` with real npm 11.19.0, then the gate's command line. On their own inputs, the gate's functions did
not break. End to end, four inputs turned a runtime High green. The builder reproduced A2 on the real repository
(a trailing `--offline` turned a Critical-bearing tree into exit 0). The builder also checked A1's fix there: with
`npm_config_registry` pointing elsewhere, `--registry` on the line still fetched the real report.

| # | Attack | Severity | Disposition |
|---|---|---|---|
| A1 | A repository `.npmrc` or `npm_config_registry` naming another registry, which answers with no advisory: a complete, clean report, exit 0 | High | **Fixed** (`cc18e1c`): `--registry=https://registry.npmjs.org/` on every line. A command-line flag wins over both |
| A2 | A repeated flag at the end of a line (`… --offline`): npm takes the last value. A clean report, exit 0, and the presence-only D4 check stayed green. On the runtime line alone this is the scope downgrade: the High is judged dev | High | **Fixed** (`cc18e1c`): the D4 check compares exact text |
| A3 | `"dev": true` hand-written onto a runtime package in `package-lock.json`: the `--omit=dev` audit drops it, so its High is judged dev and passes, while `npm ci --omit=dev` still installs it. Regenerating the lock removes the flag | High | **Not fixed: decision-needed (F2 below)** |
| A4 | A workflow edit: a later line copies another report over the runtime pair, or `continue-on-error`, `if: false` or `env:` is put on a step | High as stated | **Not fixed: backlog (F3 below).** These need an edit to `ci.yml`, the file that runs the check itself, so the D4 test guards against drift, not against a hostile edit, which review catches. Of its sub-cases, `npm  audit` (two spaces) and a repeated `--prefix` are closed by A2's fix |
| A5 | Status text with whitespace (`"1\r\n"`, `" 1"`) is accepted | cosmetic | Kept: `echo` writes the file, and the value must still be the one the report explains |
| A6 | A second `"exceptions"` key in the file: the last one wins | low | Backlog: a reviewer sees two keys in the diff |
| A7 | `expires: "9999-12-31"` is accepted | low | Already ruled (part A, D3): no ceiling in code; the entry and its date are in the diff, and only the gate extends one |
| A8 | An empty `GITHUB_STEP_SUMMARY` makes the gate throw | cosmetic | Fails closed (exit 1). Kept |

Found nothing:
- **An entry excusing more than it names.** Coverage is per advisory and package. A different package, severity or
  scope each fails.
- **Time zones.** The command line takes UTC from `toISOString()`. `TZ` has no effect. The last day passes and the
  next fails.
- **Report shapes:**
  - `__proto__`, `constructor` or `toString` as a package or `via` name;
  - cycles in `via`, and `via` given as an object;
  - counts written as strings;
  - an advisory more severe than its package.

  Each fails closed.
- **An odd exception file.** `{}`, `[]`, `null`, `{"exceptions": null}`, an empty file and a BOM each fail.
- **npm configuration.** Twenty-five `npm_config_*` and `NODE_ENV` settings were tried against the lines: `include`,
  `omit`, `production`, `only`, `also`, `audit-level`, `offline`, `json` and others. None changed a report except the
  registry (A1). The `global` and `workspace` settings make npm error, which reads as incomplete.
- **Status capture.** Under `bash -eo pipefail`, statuses 0, 1, 7 and 130 are recorded exactly. `+1`, `1.0`, `01`, an
  empty file, a directory and a 20-digit number each fail.

**F2 · `package-lock.json`, a falsified `dev` flag (A3) · risk · recommendation: a lockfile-is-canonical check before
the audit (fail if `npm install --package-lock-only --ignore-scripts` changes either lockfile), as its own small WO ·
decision-needed: yes (scope).**
- **The risk.** The runtime/dev split trusts the lockfile's `dev` flags, as npm does. Today a hand edit of one flag
  can downgrade a runtime High.
- **What stands against it today.** Only review of the lockfile diff.
- **Why it was not built here.** It adds a network step and a new rule to the job. The WO did not ask for either, and
  the scope test sends a further round on a working safeguard to the architect.

**F3 · `ci.yml`, the `audit` job (A4) · backlog · recommendation: if wanted, hold the whole `audit` job's text in the
test, with action pins normalized · decision-needed: no.**

## 6. Reduction pass (a fresh subagent proposed; the builder applied, then re-ran the suite)

Reduction pass (diff): −9 net · 1 duplicate case merged · 2 restated rules cut to a pointer · 0 dead paths ·
3 protected kept · 2 prose cuts listed for the owner.
- **Made** (`6537e67`):
  - "a Critical fails" (harness) and "a dev Critical fails" (root) asserted the same outcome. They are now one case,
    "a dev Critical fails (dev/as-harness)".
  - The `audit` job's header comment restated the gate's rules. It now points at the gate's header.
  - The D4 block's comment restated the job's flag comment. It now points at that comment.

  After the cuts: 125 tests pass, and every stub still turns its cases red.
- **Kept, protected:**
  - the "exit status changes no outcome" block, which B.1 item 2 asks for ("Show that in a test");
  - the `AUDIT_LINES` oracle;
  - `npmStatus`, npm's exit rule written independently of the gate.
- **Listed for the owner, not cut (prose):**
  - The harness README keeps the history of the three advisories (the table, why none was reachable, and the
    re-lock command). The proposal was to cut it to one line. Part of it is D2's date, which the WO asks for.
  - The README's last paragraph restates the dev threshold.

## 7. Deliberately not built

- B.1 item 5, making `audit` a required check. It is the architect's admin call, or the gate's in Settings, once this
  is green on `main`. Record here which was done.
- Dependabot's PRs #145 and #146.
- `spikes/2010-interop`'s lockfile (F1).
- architecture §10 and the roadmap still describe the exception as live. Older text still calls the audit one that
  "reports": `docs/architecture.md` line 209 and `docs/roadmap.md` line 102, found by the reduction pass. Those are the
  architect's to write at merge.

## 8. CI on the branch (PR #147)

- **The red run.** Commit `a898370` put the root lockfile back to `cross-spawn` 7.0.6 and left the exception file
  empty. That is a real runtime Critical and two Highs, injected through the lockfile rather than through a fixture.
- **What failed.** Run 49067398667: the `audit` job is red. Its gate step printed exactly three errors:
  `root: GHSA-ghv9-86vm-4v8m (cross-spawn, critical, runtime) is not covered by an unexpired exception entry`, and the
  same for GHSA-m6qr-m48x-3xhh and GHSA-w3gc-668g-rf8f (high, runtime). The gate's 125 tests in the same job passed.
  The push-event run on the same commit (49067394658) was red the same way.
- **The revert.** `bca305a` reverted it. The tree is identical to `188845c`.
- **The green runs.**
  - **After the first merge,** on `58f4479`: run 49068838127 (pull_request) and 49068834660 (push), all green.
  - **After the second merge,** on `0916934`: run 49069685566 (pull_request) and 49069681140 (push), every job
    green. That includes `audit`, whose summary reads "Dependency audit: passed. Exception entries applied: none."
    Also green: `test` on ubuntu and windows, `leak-gate`, `dev-as-walkthrough`, `sbom`, `release-recipe` and all 22
    control-deletion shards.
  - The commit that adds this paragraph differs from `0916934` in `FEEDBACK.md` only. Its own run is the branch's
    final check.
- **Not done here.** The PR description predates both merges and cites 1594 core tests (1665 after the first merge).
  The push path cannot edit a PR description, so it needs the architect's hand edit.
