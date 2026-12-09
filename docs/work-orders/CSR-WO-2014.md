# CSR-WO-2014 — The dependency audit fails the build, with one written, expiring exception; then the `cross-spawn` re-lock

> **Status: part A fireable** once `-2013` parks for its red team, so the one builder is free while
> `-2013` waits (the pattern of 2026-11-29: `-2003` built while `-2004` waited on its red team).
> **Part B fireable on or after 2026-12-12,** when `cross-spawn` 7.1.1 (published 2026-11-28) clears the
> two-week floor. **Rescheduled by the gate on 2026-12-09:** part B starts after work resumes at 2026-12-13 23:00 UTC
> and lands by Tuesday 2026-12-16; the exception's expiry moved to 2026-12-16 to match.
>
> Ruled by the gate, 2026-12-06 (architecture §10): the audit fails the build on High and Critical,
> because this is a public reference other builders copy. So `main` does not go red before the
> re-lock, a written exception covers the three `cross-spawn` advisories only. Each advisory is named
> with its reason, and the exception expires 2026-12-13, after which it fails the build itself.
>
> Not classed security-critical: it changes CI and one script, not the core. The architect reviews it;
> no external red team is required.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main`.
**Branch:** `wo/CSR-WO-2014` (part A); `wo/CSR-WO-2014b` (part B).
**Author:** Claude (architect) · **Builder:** the builder coding-agent session.
**Phase:** P2, off the critical path.

**Grounds:**
- `docs/northstar.md`: N2 (fail closed), N5 (a control proven by its deletion).
- `docs/architecture.md` §10, the 2026-12-06 rows for `-2006` (the finding) and for the gate's ruling.
- `.github/workflows/ci.yml`, job `audit`; `.github/scripts/audit-summary.mjs`, which today reports and
  never fails (`CSR-WO-0002` §1.8).
- `dev/as-harness/package-lock.json` and its README, which list the same three advisories.

## Part A — the gate and the exception

### A.0 Answer first, in FEEDBACK

1. Run `npm audit --json` for the root and for `dev/as-harness`, and show the advisory ids, packages and
   severities each reports today.
2. Does the control-deletion manifest's harness reach a script under `.github/scripts`? If not, say how
   §A.3's tests will be held to N5 instead.

### A.1 The gate

The `audit` job fails when either tree, the root or `dev/as-harness`, has a High or Critical finding
that the exception file does not cover.
- **It fails closed.** An audit that does not complete (no readable report, the registry unreachable)
  fails the job. It no longer warns and passes. A re-run is the answer to a registry outage.
- **The summary stays.** It says what failed and which exception entries applied, and it still says
  plainly when the audit could not run.
- **The script's header is rewritten.** It no longer says the gate "never fails".

### A.2 The exception file

One file, `.github/audit-exceptions.json` (the name may change if FEEDBACK says why). Each entry has:
- the advisory id (`GHSA-…`), the package, and the severity it excuses;
- `reason`, one line;
- `expires`, a date (`YYYY-MM-DD`, UTC). An entry is valid through the end of that day.

It holds exactly three entries: GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh and GHSA-w3gc-668g-rf8f, each
on `cross-spawn` and each expiring 2026-12-13. Each reason reads, in substance: "Windows-only; never
loaded on any path this repository runs (the MCP SDK's stdio client); the fixed 7.1.1 is under the
two-week dependency floor until 2026-12-12."

The gate fails when:
- an entry has expired, whether or not its advisory still appears;
- an entry matches no finding in either tree (a stale exception is removed, not kept);
- an entry is missing a field, has a date that does not parse, or its severity or package differs from
  the finding it names;
- a finding matches an entry by package but not by advisory id. The exception is per advisory, not
  per package.

### A.3 Tests

The gate's rules are unit-tested from fixture audit reports, with no network. Each of these is its own
test:
- a High fails;
- a Critical fails;
- an excepted Critical passes;
- the same, one day after expiry, fails;
- an unused entry fails;
- a malformed entry fails;
- a same-package, different-advisory finding fails;
- an incomplete report fails.

The tests take "today" as an input, not the clock. Each gate rule must have a test that goes red when
the rule is removed. Use a deletion row if §A.0 Q2 allows; otherwise use the equivalent you name there.

### A.4 Records

- In `architecture.md` §10, the gate's 2026-12-06 row records this WO as the one that built it.
- Update the `dev/as-harness/README.md` advisory section to point at the exception file.

## Part B — the re-lock (on or after 2026-12-12)

- Re-lock `cross-spawn` to 7.1.1 or later, in the root lockfile and in `dev/as-harness`. Do it with the
  repository's age-floor procedure, so nothing else moves past the floor, and prove that only the
  intended entries moved.
- Remove the three exception entries. Keep the file and the gate.
- `npm audit` shows no High or Critical in either tree. `npm test`, `npm run tour` and the walkthrough
  still pass.
- Land it before the exception expires at the end of 2026-12-16 UTC (the gate extended it from 2026-12-13 on
  2026-12-09). If it cannot land in time, stop and report: do not extend the expiry. Only the gate extends it.
- From `-2014` part A's FEEDBACK (ruled 2026-12-07):
  - correct the harness README's date to 2026-12-12 (D2);
  - add a test that reads `ci.yml` and fails if an `npm audit` line loses `--offline=false` or an
    `--include` flag (D4).

### B.1 The gate's ruling of 2026-12-08: thresholds by what ships, and `audit` a required check

The gate ruled:
> Make `audit` a required status check. It fails on high or critical findings in what the server
> actually ships (runtime/production dependencies), and fails only on critical findings in the test and
> build tools (dev dependencies). … A test-tool finding that can't be fixed yet is written down with a
> date to look at it again, so it's a visible choice, not a bypass.

Build:
1. **Two thresholds.**
   - **Runtime:** what the server ships. These are the root tree's production dependencies (`npm audit`
     with `--omit=dev`). A High or Critical here fails, as now.
   - **Dev:** everything else. This means the root tree's dev-only dependencies, and the whole of
     `dev/as-harness`, which is a development harness and a dependency of nothing. Only a Critical here
     fails.
   - Decide runtime or dev per advisory, from npm's own report: an advisory in the `--omit=dev` report is
     runtime. Say in FEEDBACK how the two reports are reconciled. An advisory npm reports in both is
     runtime.
   - It still fails closed. An audit that does not complete, in either report, fails the job.
2. **No silent pass.** Replace the `|| true` on the `npm audit` lines with an explicit capture of npm's exit
   status, which is handed to the gate. A report that is missing or incomplete, or an exit status the report
   does not explain, fails. Today the gate script already fails closed after `|| true`, so this makes the
   rule visible in the workflow; it does not change an outcome. Show that in a test.
3. **The exceptions record keeps its shape,** and gains one field:
   - `scope` is `runtime` or `dev`;
   - an entry's `expires` is its review date, as today;
   - an expired, unused or malformed entry fails.

   A dev finding that cannot be fixed yet gets a dated entry, not a lowered threshold.
4. **Tests.** Add these cases from fixtures, with "today" as an input:
   - a runtime High fails;
   - a dev High passes;
   - a dev Critical fails;
   - an excepted dev Critical passes until its date and fails the day after;
   - a High npm reports in both trees counts as runtime;
   - a missing `--omit=dev` report fails.

   Each rule gets a stub that turns its test red (the N5 equivalent from part A).
5. **`audit` becomes a required status check** on `main`'s branch protection, beside `test
   (ubuntu-latest)`, `test (windows-latest)` and `leak-gate`. Branch protection is a repository setting, so
   the builder does not change it. The architect adds it with an admin-scoped call once this part is merged
   and `audit` is green on `main`. If no token with that scope is available, the gate adds it in Settings.
   FEEDBACK records which was done.

## Scope fence

- No change under `packages/`.
- No new runtime dependency.
- No change to branch protection by the builder. Making `audit` required (B.1 item 5) is done by the
  architect or the gate, after merge.
- Dependabot's open PR is not part of this WO.

## Flag-and-stop

Stop and say so when:
- the gate cannot fail closed without failing on every run;
- a tree reports a High or Critical other than the three named;
- part B's re-lock would move anything else past the age floor;
- anything would put a real key, host name or fleet name in the repository.

## Adversarial and reduction passes

A fresh subagent attacks the gate before parking. It tries:
- an entry that excuses more than it names;
- a date that compares wrongly across time zones;
- a report shape the script misreads as clean;
- an exception file that is missing or empty.

Then a reduction pass sized to the diff. Report both in FEEDBACK.

## Kickoff prompt

`/goal`:
> The audit job fails on any High or Critical in the root or dev/as-harness tree not covered by an unexpired exception entry, fails closed when the audit cannot complete, and fails on an expired, unused or malformed entry. The exception file names only the three cross-spawn advisories, each with a reason and an expiry of 2026-12-13. Each rule has a test that goes red without it. Parked as one unmerged PR from wo/CSR-WO-2014, or stopped at a flag-and-stop with the question in FEEDBACK.

Kickoff:
- Sync from live `main`.
- Read this WO, then the `audit` job and `audit-summary.mjs`.
- Answer §A.0 first.
- Build part A only.
- Report the PR link, a red run (an unexcepted finding injected in a test) and the green run on the branch.
