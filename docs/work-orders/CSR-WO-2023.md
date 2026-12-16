# CSR-WO-2023 — The two test flakes, the interop spike's lockfile, and the URL-credential row's deletion proof

> **Status: fireable.** The next item of the backlog, in the order the gate ruled on 2026-12-14 and confirmed on
> 2026-12-16: the test flakes (the Windows validation timing in `one-writer.test.ts`, the approval listener's
> `EADDRINUSE` baseline), with the interop spike's lockfile folded in. The portable-name rule for the release listing
> moves to P4 (the Windows edition), where a Windows extraction is in scope.
>
> Not classed security-critical: it changes tests, test helpers and a spike's lockfile, not the core's behaviour.
> The architect reviews it; no external red team.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main`. **Branch:** `wo/CSR-WO-2023`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session. **Phase:** P2 backlog, before P3.

**Grounds:**
- `docs/northstar.md`: N5 (a control proven by its deletion). A suite that fails at random teaches its readers to
  re-run red jobs, and a re-run red job is how a real red goes unread.
- `docs/architecture.md` §10: the 2026-12-14 rows for `-2014` part B (the interop spike's lockfile, "re-locked in a
  later work order") and for `-2020` (the Windows timing flake in the one-writer test).
- `docs/roadmap.md`, Amendments, 2026-12-14 (the gate's backlog order) and 2026-12-16.

## The four items

1. **The one-writer test on Windows.** `packages/teaching/test/one-writer.test.ts` runs 400 rounds of two
   concurrent `notes.replace` calls. On a loaded Windows runner a round has exceeded the validation deadline, and the
   test failed although no two writes interleaved. A re-run was green. The timing was measured as unchanged on Linux
   across the schema-validator bump in #150, so the version is not the suspect.
2. **The approval listener's `EADDRINUSE` baseline.** A control-deletion baseline run (the run with no stub) has
   failed with `EADDRINUSE` in the approval listener's tests, and a re-run was green. The suspect is the
   `freePort()` helper in `packages/core/test/approval/listener.test.ts`: it binds port 0, reads the port, closes,
   and hands the number on, so another process on the runner can take the port in between. That is a suspicion, not
   a finding: measure it.
   **Seen again on 2026-12-16** in the same baseline, a third flake of the same class: on docs PR #157 (no code
   change), shard 1's baseline failed `packages/core/test/transport/schema-pool.test.ts`, "a worker that never
   becomes ready is replaced and audited, and the queued call is still validated and answered", with
   `ValidationTimeout: no validation worker became ready within 600 ms`. It is in this item's scope: measure it
   with the others, and fix it at its cause in the test. The pool's readiness timeout in the core does not change.
3. **`spikes/2010-interop`'s lockfile.** It is not a workspace and is not audited. It still records the versions the
   spike ran with. Re-lock it by the age-floor procedure so that `npm audit` over it reports no High or Critical, and
   record what moved.
4. **§8's *No URL credential path* row.** Both its proofs are built: the leak gate's `url-token` rule (`-0001`) and
   the transport's refusal of a query-string token (`-1003`, deletion row `auth-h3a-token-elsewhere`, filed under the
   `401` row). The row still reads *planned*, and the deletion-coverage detector (rightly) refuses to let it read
   *built* until a deletion row names it in `section8`. Add that row (the stub disables the transport's
   query-string refusal, or the leak gate's `url-token` rule, whichever the detector and the leak gate's self-test
   make honest; say which in FEEDBACK and why), then set the §8 status to *built* with the row named. Found while
   recording P2's exit (roadmap, P2's exit record).

## Build

### 0. Measure first, in FEEDBACK §0

For items 1 and 2, before changing anything:
- **Reproduce or bound it.** Find the failing runs in the repository's Actions history: the job, the test name, the
  message, and how often it failed against how often it ran. Then try to reproduce locally under load (parallel
  shards, a CPU hog, or the deletion runner's own concurrency).
- **Name the cause from evidence.** A cause in the test (a timing assumption, a port race, a shared fixture) is
  fixed in the test. A cause in the code under test is a stop (below).

For item 3: the versions in the lockfile, `npm audit` over it today, and the versions the re-lock would take, each
past the two-week age floor.

### 1. The fixes

- **Item 1.** Fix the test, not the deadline. The test's claim is that two replaces never interleave, and that
  claim must hold at full strength on every runner. Options to weigh in §0: fewer rounds on Windows with the same
  claim, or the deadline raised for this test's node only, with the reason in a comment. The validation deadline of
  the core does not change.
- **Item 2.** No helper may hand out a port it has released. Either the code under test binds port 0 itself and
  reports the port it bound, or the test retries on `EADDRINUSE` with a named bound. Apply the fix to every test
  helper of the same shape: list them in FEEDBACK.
- **Item 3.** Re-lock `spikes/2010-interop` by the age-floor procedure. If the spike's probe or conformance run no
  longer reaches the same result on the new versions, that is a finding, not a stop: record it.

### 2. Proof

- Item 1: the one-writer test passes in N consecutive Windows runs with the runner under load. Choose N in §0 and
  say why it is enough to tell a fix from luck.
- Item 2: a test that holds a port between the helper and the bind now fails closed or retries, by design. Show the
  old helper failing under the same test.
- Item 3: `npm audit` over the spike's lockfile before and after.
- Item 4: the coverage detector passes with the row marked *built*, and the new deletion row turns its named tests
  red under its stub.
- The control-deletion job stays green, and every stub still turns its rows red.

## Scope fence

- No change to any control's behaviour, and no change to the core's limits or defaults. Item 4 adds a deletion row
  and its stub; it changes no control.
- No version moves in the root or `dev/as-harness` lockfiles.
- No change to the audit job: the spike stays outside it. Whether the spike should be audited is a FEEDBACK
  recommendation, not part of this build.
- No test deleted, skipped or quarantined to get green.

## Flag-and-stop

Stop and say so when:
- either flake's cause is in the code under test, not the test;
- a fix needs a change to a core limit or default;
- the spike's re-lock needs a version under the age floor;
- anything would put a real key, host name or fleet name in the repository.

## Adversarial and reduction passes

A fresh subagent tries to make the fixed tests pass when they should fail: a real interleaving of two replaces, and
a listener that never binds. Then a reduction pass sized to the diff. Report both in FEEDBACK.

## Kickoff prompt

`/goal`:
> The one-writer test, the approval listener tests and the schema-pool readiness test pass reliably on every runner under load, each fixed at its measured cause in the test and without weakening what it proves; spikes/2010-interop is re-locked by the age-floor procedure with no High or Critical in its audit; and the architecture section 8 row No URL credential path has its own deletion row and reads built. Parked as one unmerged PR from wo/CSR-WO-2023 with CI green, or stopped at a flag-and-stop with the question in FEEDBACK.

Kickoff:
- Sync from live `main` and branch `wo/CSR-WO-2023`.
- Read this WO, then the two test files and the spike's `package.json` and lockfile.
- Answer §0 first, with measurements and the failing runs found.
- Build; run the adversarial subagent and a reduction pass; report both in FEEDBACK.
- Report the PR link and the green run. Do not merge.
