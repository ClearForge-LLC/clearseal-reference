# FEEDBACK: CSR-WO-3006 (the Lows backlog, a robust inode bound, and a trigger for code from outside the project)

Branch `wo/CSR-WO-3006` (PR #180), from `main` at `2b89a32`, with `main` at `fde3659` merged in. `main`'s FEEDBACK
at the branch point was `-3005a`'s; it stays in `2b89a32`. Every commit's author and committer is the project bot's
noreply address. No heavy or exhaustion shape ran on the build host: each ran in CI's `cage` job only.

**Decision-needed: yes, five items open (1, 3, 4, 5, 6)** (§3; R1 is §6):
1. Group C's pull-request job is built, on the gate's choice of option (b), the gate, 2026-12-27 (§6.10). Two steps
   are the gate's:
   - require it on `main` by its workflow file, not by its job's name. A pull request's own `pull_request`
     workflows run from its tree, so a fork can add a job named `pull-request author` that passes; a ruleset that
     requires `.github/workflows/author.yml` from `main` to pass cannot be met that way. The job's name is
     `pull-request author`;
   - (the change review's second Medium, the label outliving later pushes, is built by the architect's word: §6.10)
   - its first run is the next pull request after the merge: `pull_request_target` reads the base branch's file, so
     it cannot run on this one.
2. Closed: the adversarial pass's Medium (§4.1) called for the external red team, which ran and found nothing above
   Low. Its six Lows and the text its Infos name are R1 (§6).
3. I4: one definition serves the core's two users. The Linux edition keeps its own copy, which northstar N1 requires,
   and a test holds that copy to the core's definition.
4. L4: the audit row carries the outcome and systemctl's exit code, but not systemd's own words, because the row's
   fields are codes. The WO asked for systemd's reason "in both the answer and the audit row".
5. The pinned descriptions of `service.restart` and `network.summary` do not name the new outcomes (`declined`, R1's
   `unreached` and its unconfirmed `issued`, and `complete: false` at the byte bound). Changing them is pin drift.
6. The cage flakes were one class with four causes, one of them this work order's own (§2.1). Each is fixed at
   cause, and a run that did nothing it reported now fails by its cause. The parked run is the next sample.
7. Closed by the architect's ruling (§3.7, §6.12). The slab verdict fails a run that did not run every phase it asked
   for (§6.2), at one run and at four, and it has no exception for a run at its budget. **Before R1 the ordered form
   was certified on five of its seven phases, even at one run**: in R5's order its two large datagram sizes came
   after the mappings, which ran to the run's deadline, so the verdict passed runs that never sent them (52129069414,
   one run: datagrams 100, 704 and 1728, files and mappings, stopped at its deadline). Now:
   - the two large datagram sizes run before the mappings;
   - **one ordered run** keeps its whole workload, each phase filled to the run's budget, and certifies the worst
     order's fill against UNCHARGED_PER_RUN;
   - **four ordered runs at once** certify that concurrent runs each stay under their bound with every phase kind run
     together. Each of their phases fills a third of the room its charge had left when it began (`c3`), because at
     full fill three of four runs on the slowest runner measured did not reach the mappings in their time.
   No bound changed: MemoryMax, RuntimeMaxSec, UNCHARGED_PER_RUN and CAGE-24 stand, and so does the run's time.

R4's host walk (item 7 before R1) has 180 s, by the architect's ruling (§6.9).

## 0. Where it was measured

| Run | What | Result |
|---|---|---|
| 52068879501 | `main` at `2b89a32`, the `cage` job | red: the R4 inode pin read 2106 B an inode against a fixed 2048 B |
| 52070860915 | PR 177, the `cage` job | red: the slab files form at four runs at once; runs 1, 3 and 4 printed no frame |
| 52079407661 | PR 177, the `cage` job | red: memory policies on a shared memfd; without the launcher nothing was taken |
| 52076759009 | PR 180 at `8885020` (group A's first two fixes) | green: the R4 pin read 1761 B an inode; the files form passed at one run and at four |
| 52089068814 | PR 180 at `7a917c9`, the `cage` job | red: the ordered slab form, one run without a frame at one run and one at four; the journal shows the kernel's OOM killer ended both. The R4 pin mapped 0 inodes after the host's walk did not complete. The files form passed |
| 52094167033 | `main` at `fde3659`, the `cage` job, attempt 1 | red: the slab files form at four runs at once, runs 1 to 3 without their probe's last line, on `main`'s code, which lacks this work order's teardown room |
| 52129069414 | PR 180 at `dc954b7`, the `cage` job | red: the ordered slab form in R5's order; one run ran five of seven phases (no large datagrams), each of four at once four or five; all failed as truncated |
| 52134096068 | PR 180 at `1146d5a`, the `cage` job | red: the large datagrams before the mappings; one run ran all seven; at four at once, runs 2 to 4 did not reach the mappings |
| 52139669321 | PR 180 at `04c0457` | green, 34 jobs: each run's CPU recorded; a faster runner, all seven phases at one and at four |
| 52145945325 | PR 180 at `ca8bf0c` | green, 34 jobs: four ordered runs at once capped at a third of each phase; all seven phases at one and at four |

The hermetic tests ran on the build host as an unprivileged user, with no service manager. The probe refuses its
host-budget operations outside CI, and that guard was left in place.

## 1. What was built

**Group A (the cage, `packages/core/src/containment/`).**
- L1 (CNT-19): one retry of an open or a listing on procfs whose descriptor's device and inode differ from the file
  resolved before the open, as with a pid reused or a `/proc` inode evicted and made anew. Every check runs again
  on the new descriptor. An open's retry also runs `#admit`'s checks again before its open, recording only a refusal.
  A creating open is never retried. The passing retry is a reach marked `retried`, and the call writes one
  `cage-retried` row with the count.
- L3 (CNT-20): an open that may create first holds the directory by an `O_PATH` descriptor and reads its file system
  type. It is refused before the open on a kernel file system unless the root holding the file's would-be real path
  names `/proc`, `/sys` or `/dev`. The real mqueue proof runs in CI's kernel file-system job, on a mount below the root.
- I3 (CNT-18): seven more magics: hugetlbfs, autofs, rpc_pipefs, nfsd, binderfs, xenfs and openpromfs.
- The listing (CNT-15) reads one entry a read. On procfs an entry gone before Node could type it is skipped and counted
  toward the bound (L2, below).
- Group A's CI fixes, all in test code:
  - The R4 inode pin is judged by `judgeInodePin` against `mapped × (INODE_PIN + dentry)`.
  - The slab files form stops filling with room to print before the run's kill.
  - The memory-policy fill does the same.
  - The probe reads its charge from one descriptor opened at its start, and stops a fill whose charge it cannot read.
    A mapping child that stops for its time, or fails, ends the ordered form's later phases.
  - `whyNothing` names why a run reported nothing (§2.1). `judgeFill`, the memory-policy comparison and R4's mapping
    floor each fail with it, and the cage job reads the service manager's results for a measurement's units from the
    journal.

**Group B (the Linux edition, `packages/host-linux/src/`).**
- L2: the WO's premise is right, and measured. Under fork churn, 6 of 200 `process.list` calls failed with ENOENT
  from Node's own lstat inside the listing. procfs names a process that exits during the read with an unknown type,
  Node types it by `lstat`, and the read rejects together with the rest of its batch. The listing now reads one entry
  a read and skips that entry on procfs only. The handler counts processes that went between the listing and their
  read (`vanished`).
- L4: a restart systemd would not queue answers `declined`, with systemd's line. One that ran and failed answers
  `failed`, with systemctl's exit code. The audit row says which, with `exit`.
- I2: at the 16 MiB bound a socket table answers `complete: false` with what was read and the reason, never more.

**Folded items.**
- I1 (APR-41): start refuses the stderr notifier beside an `fs:` root that is a journal directory, above one or below
  one. The check reads the spelling and the cage's own resolve.
- I4: `capability/unseen.ts` defines the characters a reader does not see once. The approver's view and the ladder
  build on it.

**Group C.** A hermetic test holds the editions to exactly `core`, `host-linux` and `teaching`, and `pins/` to exactly
their manifests and the example policy. A new one fails with a pointer to the roadmap's `-3005` entry. The
pull-request job is built in R1, on the gate's option (b) (§6.10).

## 2. Measured

1. **The cage flakes: one class, four causes.**
   - None was a run that did nothing. Each did its work, then lost its report or ran out of time before the phase
     measured:
     - the frameless ordered run, at one run, raised SUnreclaim by 736,200 kB;
     - the memory-policy run raised it by 330,800 kB;
     - `main`'s files runs raised it by 623,056 kB at four runs;
     - the R4 run walked 137,349 files.
   - What they share: something outside what the run measures ended it (the kernel's OOM killer, the program's stop of
     its probe at its deadline, a walk that used the run's time). The verdict read that as a measure of nothing.
     `whyNothing` (`client.ts`) now names the cause, from what the run sent back and from the service manager's
     results for its units, read from the journal. `judgeFill`, the policy comparison and R4's mapping floor fail
     with it. Every existing check still runs. R4's fixed figure of 2048 B an inode was replaced by the slab budget
     CAGE-24 holds the run to, `mapped × (INODE_PIN + dentry)`, as the work order allowed (run 52076759009 read 1761 B
     an inode against it); no other bound changed.
   - **The ordered slab form (52089068814): this work order's own.**
     - The journal shows `oom-kill`, at a 256M peak, for both frameless runs. My first diagnosis, a teardown past
       RuntimeMaxSec, was wrong.
     - The probe opened `memory.current` at each budget check, and a failed read skipped the budget. Its fourth
       datagram phase holds 12 kept sockets from the first three, and its pairs fill the descriptor table to exactly
       64 (`LimitNOFILE`). From then on every check's open failed with EMFILE, and the fill went on blind to
       MemoryMax.
     - It reached that phase because this work order's teardown room let the mapping children stop at their end, and
       a child's stop did not reach the run. The run went on with room under its budget; on `main` the children ran
       to the budget, and the run stopped there.
     - Measured on the build host with a scratch program, not the probe: with the table full, the open fails with
       EMFILE, and a descriptor kept from before still reads, fresh at each read.
     - Fixed: the charge is read from one descriptor opened at the start. A read that fails stops the fill
       (`unreadable`). A child that stops for its time, or fails, ends the run's later phases.
   - **R4 inode pin.** The fixed 2048 B an inode was a guess; the runner read 2106 B. The bound is now the measured
     slab budget CAGE-24 holds the run to. Run 52076759009 read 1761 B.
     - In 52089068814 the run mapped nothing. The host's walk follows the idle run's drop of the caches, so it reads
       `/usr` from disk. Across seven runs it took 13, 14, 17, 27, 31 and 57 s for the same 569,366 files, and once
       did not finish in 60 s (451,991 files).
     - Then the run's own walk is cold and uses its 5 s, and its processes reach their deadline before they map. No
       change on this branch touches that path. R4 now fails naming the cold walk; R1 gives the walk 180 s (§6.9).
   - **Slab files form.** The fill counted its time from the probe's spawn, while the kill counts from the run's
     start. The unlink of 20 of 21 files ran before any print, unbounded. At four runs at once the fills took about
     7 s, so three runs were killed before they printed. The fill now stops when half its time remains before the
     kill, less 300 ms. In run 52076759009 the four runs filled for 3.1 s each and printed at 5.1 s.
     - `main`'s run 52094167033 is the same cause on code without the fix: each unit ended cleanly at about 9.3 s,
       and the probe was stopped before its last line. In 52089068814 the files form passed at one run and at four.
   - **Memory policies.** Run 52079407661 took the policies without the launcher (SUnreclaim rose 330,800 kB), but
     the probe was killed during its 1,000,000 `mbind` calls, before its one line, so the run read as having taken
     nothing. The green run on PR 177 was killed in its hold, after printing. The fill now stops 300 ms before the
     kill and prints what it set (`stopped`, `at_ms`). The assertion that the uncaged run takes some is unchanged.
     In 52089068814 it took 1,000,000 and printed at 3.4 s.
2. **L2 under churn** (four shell loops forking `/bin/true`, `process.list` through a real cage on `fs:/proc`):
   - before the change: 6 of 200 calls failed;
   - after it: 600 of 600 answered, run twice, counting 2,645 and 2,391 vanished processes.
3. **I4.** All 1,114,112 code points, at each of the three users: 0 differences from the patterns before. **Redone in
   R1** over all 1,114,112, old against new, by each user's own function (none removed anywhere):
   - the shared definition: 35 added (4,211 now): the White_Space characters it lacked (the controls that end a line,
     the no-break and typographic spaces), the fillers and the blank glyphs;
   - the approver's view: 9 added, the fillers and blank glyphs it did not escape (the rest it escaped already);
   - a recoverability basis: 29 added;
   - the edition's root: 950,489 added (954,779 now), of them 137,468 private-use, 810,961 unassigned, 2,048 lone
     surrogates and 12 fillers and glyphs.
4. **`author_association`, for group C.**
   - On the last 100 pull requests, the apps' 99 read `CONTRIBUTOR`, and so does the one opened by a person.
   - The organization's member and public-member checks answer 404 to the repository's read token.
   - So the field cannot tell the owner from an outsider here. This was read over REST with that token. A workflow's
     event payload might differ, and only a report-only job could measure it.

## 3. Decision-needed

1. **Group C's pull-request job.** Closed: the gate chose (b), 2026-12-27 (§6.10). The options were:
   - (a) A report-only job that records `author_association` from the event payload on the next pull requests. That
     is a measurement, not a check.
   - (b) A check keyed on the apps alone, with any other author failing until a maintainer's label overrides it.
   - (c) Leave the trigger to the hermetic test and to review.
   None of the three names a personal account. The WO's other question, who controls the job, has no answer until
   one of these is chosen.
2. **The Medium.** It was fixed and red-proofed (§4.1). Closed: the external red team ran, and R1 is its round (§6).
3. **I4.** The edition's copy is kept and tested. Moving the definition to a place both packages may import as a value
   would be a change to N1.
4. **L4.** The row's `reason` field reads `declined`, `exit`, or since R1 `unreached` or `unconfirmed`, and `exit` is
   systemctl's exit code. Systemd's text
   stays in the answer only.
5. **Pinned descriptions.** Unchanged. Updating them is a pin change for the gate.
6. **The flakes.** The fixes for the files form and the memory policies have held in three runs each. The ordered
   form's fix and the named failures held in the parked run, 52103156665. The probe's two new guards (the unreadable
   stop and a child's stop) run on CI only, so no mutant of them ran on the build host.
7. **The truncated slab run (R1).** Closed: the architect ruled (b), then the cap for four runs at once (§6.12). The
   ordered form at four runs at once ran five of its seven phases in the run's time on CI's runner, in both runs that
   showed it (52103156665 and 52121370297). Options were:
   - (a) keep it a failure, as built: the cage job is red until the workload changes;
   - (b) change the workload so the ordered form's phases fit the run's time at four at once: fewer mapping children,
     or the two last datagram sizes before the mappings. That changes the measurement, not its bound;
   - (c) a longer run for the ordered form at four at once, which is a change to a bound the WO keeps.
   Counting a truncated run as passing is not offered: that is the loosening R1 closes.

**Stated limits, recorded:**
- Group C (R1 item 10): anyone who can add labels (triage or write access) can add the override, today only the owner.
  The label passes an outsider's pull request only on the event of its own adding, for the head that event names:
  the gate reads that head. Any later event (new commits, an edit, a reopen, another label added or removed) fails it
  until the label is removed and added again, a cost paid by the gate, never a pass. The check reads who opened the
  pull request, not who wrote each commit. The apps are matched by login, not by account id (a Low, logged). `pull_request_target` runs the base branch's workflow file, so a change to it takes effect only once it is
  on `main`.
- The listing reads procfs's type to decide the skip. No hermetic test reaches that wiring, because the listing uses
  Node's own `opendir`. The churn measurement covers it, and so does `names.ts`'s own test.
- The listing's retry has no hermetic test, for the same reason.
- CNT-20: Node has no `openat`, so a directory swapped between the `O_PATH` check and the open is caught by CNT-18
  after the create. A directory missing at the check is left to the open; that is the same window.
- CNT-20: an error opening the directory other than ENOENT or ENOTDIR is a containment refusal, not the kernel's error.
- I3: functionfs, gadgetfs, hypfs and spufs are still absent. An autofs mount point is now refused. Two magics
  (rpc_pipefs, nfsd) come from the kernel's source and were not measured; so do R1's three (pidfs, dlmfs, ipathfs).
- CNT-18 (R1): a stacked file system reports its own type, so overlayfs over a kernel file system's lower layer reads
  as overlayfs and is not refused by type. Not fixed here.
- CNT-20 (R1): an `open` in `w`, `a` or `wx` whose open wins the window between the directory's check and the open
  leaves the entry it made, refused. `replace` now removes its own.
- SYS-24 (R1): the restart's outcome is read from systemctl's untranslated text (`LANG=C`). A systemd whose words
  differ reads unconfirmed, never declined or failed; so does a refusal naming the unit by an id other than the
  pinned name. `failed` is now read only from systemd's report that the unit's job failed (for the unit, its
  dependency, or the non-service form): any other non-zero exit, empty standard error and systemd's other job results
  (canceled, timed out, collected) included, answers issued with the outcome unknown, where before R1 it answered
  failed. Only the first line of standard error is read: systemctl prints its verdict there, and a line after it is
  not judged. The core's stub systemctl printed a failure text no systemctl prints;
  it now prints systemd's.
- Counts (R1), stated rather than recorded:
  - a retry the cage refuses writes no `cage-retried` row. The row counts retried reaches that were allowed; a refused
    one is the call's `containment-refused` row, the same as a first attempt refused.
  - the listing's skipped entries (procfs names gone before Node could type them) are not in `process.list`'s
    `vanished`. The cage hands the handler names only, so the handler cannot count what it never received. `vanished`
    stays a lower bound, as it was.
- `gone()` (the listing's skip) reads an error's own data properties, but compares them with string methods
  (`startsWith`, `slice`, `includes`). It relies on the node's lockdown, which freezes the built-ins before an
  edition loads, against an edition replacing those methods.
- I1: standard error forwarded elsewhere (a syslog file, a container runtime's log) is outside APR-41. So is a bind
  mount of the journal.
- I2: the read that crosses the bound is dropped whole (at most 64 KiB inside the bound). The answer says incomplete.

## 4. Adversarial pass, change review and reduction pass

1. **Adversarial pass** (a fresh agent, which ran the code it attacked against stubs and the real `/proc`):
   - **Medium, fixed:** L3 judged the directory's real path, so a root naming one kernel file (`fs:/proc/self/comm`)
     refused `w` and `a` on it. It now judges the file's would-be real path. A red-proof fails on the old judge.
   - **Low, fixed:** skipped entries did not count toward the bound, so a file system serving endless unknown-type
     names could keep a listing reading. They count now, and only procfs is skipped.
   - **Low, fixed:** I1 used `realpathSync`, which fails on a path not there, and fell back to the spelling. It now
     uses the cage's resolver. A red-proof fails on the old code.
   - **Low, recorded:** L3's ENOENT window (§3).
   - **Attacks that failed:**
     - L1's retry re-runs every check after the open.
     - L2's skip reads only an error's own data properties and needs a direct child's path.
     - I2 never hands on more than the bound.
     - I4 differs nowhere.
     - I1 refuses every spelling.
2. **Change review** (read-only reviewer): two Lows, no blocker.
   - **Low, fixed:** the listing skipped a gone entry on every file system. One that names entries without their type
     could hide a file that exists under a name the lstat cannot find. Off procfs it now fails the listing, as before.
   - **Low, fixed:** an open's retry did not run the checks before its open again. It does now. The listing's open
     needs no such step: `O_DIRECTORY` and `O_NOFOLLOW` keep it from opening anything but a directory.
   - **The reviewers disagreed on that second point.** The adversarial agent judged that nothing was lost, because the
     checks after the open cover it. The reviewer judged it a widened window before them. It is fixed either way.
   - Hardening items, recorded: I1's resolve (fixed above), and CNT-20's swap window (§3).
   - Change review: 4 findings (0 blocking), 2 hardening, 4 threat-model updates.
3. **Reduction pass (diff):** `−0 net · 0 duplicates removed · 0 dead paths removed · 4 protected kept · 3 findings below` (a fresh
   agent's pass; its three proposals were not taken). During the build, the file-system type read became one method
   instead of three copies, and the twelve bidirectional controls were dropped from I4's class as a subset of the
   default-ignorable code points.
   - Not taken: start's two APR-41 messages share a prefix and a suffix that could be one template. It would save about
     three lines and move the context of two deletion stubs.
   - Not taken: `code ?? -1` in the binding's close handler. `code !== 0` does not narrow away `null` in the type, so
     the fallback is what the type needs, and a cast would only hide it.
   - Not taken: the create check runs in `#openChecked` and `#openHeld`. Moving it would touch CNT-19's ordering for
     one line.
   - Protected, kept: the edition's unseen pattern (N1, held by test), and the labelled `belt-and-suspenders:` checks
     in `#heldInside` and the listing.
   - The round for the named failures (test code only): nothing removed. One finding, not taken: the parse of a run's
     report lines is in `whyNothing` and in `cage-real.test.ts`'s `lines`. Merging them would change the input of
     every cage verdict, which only CI's runner can prove.
4. **The round for the named failures** touched the cage fixture's test code only (its client, probe and tests), no
   trust boundary that ships, so it had no change review. Its proof is its rows, the stub build and the parked run.

## 5. Gates

- `node scripts/check.mjs` at this commit's tree, capped, with the cage suite and the module gate off. The leak gate
  is clean on `--tree` and `--history`. Every stub applies.
- Deletion rows:
  - 452 rows over the files the branch changed, at `842e4a5`: 451 red by assertion. One was masked by L3's earlier
    refusal (`cage-create-not-retried`); its test was fixed, and it is red.
  - 346 rows over the review round's changes, at `4521bb8`: 345 red. One (`cage-create-file-path`) failed by a thrown
    refusal; its test was fixed to fail by assertion, and it is red.
  - 59 rows over the host-linux test code, for the named failures (12 new rows): 58 red by assertion. The
    whole-body stub of `judgeFill` no longer applied over its new line; it was made again from the committed tree,
    still judging nothing, and is red.
  - Every id was compared, not counted. The coverage gate passes.
- Mutants: one for each guard this WO added, against the suite it lives in. All were killed:
  - the reader's skip, its procfs condition, its bound on names, its bound on skips and its skipped count;
  - `gone()`'s code, path and name checks;
  - the retry's admission and its single row;
  - L3's file path;
  - I1's resolve;
  - L4's exit code in the binding and in dispatch;
  - each cause `whyNothing` names, its clean fallback, and `judgeFill`'s named line: the 12 new rows are these mutants.
  The bound-on-skips mutant first hung the test; the test now reads a finite source, so it fails by assertion.
- Every stub this WO added or changed (77) was applied alone in a scratch worktree, and its package typechecks. A
  planted type error is refused, so the check can fail.
- The probe's new guards and the journal read run on CI only: the probe refuses its host-budget operations here.
- The CI run at the parked head is in the PR's description.

## 6. R1: the external red team's round

The external red team found nothing above Low: six Lows and six Infos. Each Low is fixed with a red-proof that fails
on `b7dd66e`; each Info's text is corrected or stated.

1. **L4: a restart's decline was read from systemctl's prefix alone.** A reply lost after the request carries the same
   `Failed to restart <unit>: ` prefix, when the job may be queued, so the row could say no job was queued when one
   may have been (SYS-24).
   - Fix (`systemd.ts` `restartEnd`, `services.ts`): `declined` only when the words after the prefix are exactly one
     of systemd's refusals (the unit not found, the unit masked, access denied, interactive authentication required,
     in v255's and the main branch's words; the first two measured on systemd 259). A failure to connect to systemd's
     bus is `unreached`: systemd was never asked, and the answer says so with the state read after it. `failed` is
     read only from systemd's report of the job's end. Any other words answer `issued`, reason `unconfirmed`, saying
     the words do not say whether the job was queued. The limit is SYS-24's and §3's.
   - Rows: `systemd-restart-declined-exact`, `-unreached`, `-failed-words`, `-unconfirmed`, `-unreached-outcome`,
     `hostlinux-restart-unreached-answer`, `hostlinux-restart-unconfirmed-answer`. Red-proofs, by the stub systemctl:
     four lost-reply texts and one near miss of a refusal are not `declined`; both spellings of a connect failure are
     not `failed`.
   - After the adversarial pass: systemd's other job results (canceled, where another job replaced this one; timed
     out, which leaves the unit's state as it was; collected) also began with the unit's job and read `failed`. Only
     systemd's report that the job failed does now, from its own source at v255 and main. Row:
     `systemd-restart-failed-exact`.
2. **The slab verdict could pass a truncated run.** `judgeFill` never read a run's stop or its phases.
   - Fix (`client.ts`, `probe.c`): a run whose frame says it stopped as `unreadable` or for a failed `child` fails by
     that name. A run that did not run every phase it asked for fails as truncated, naming the phases it ran; a
     deadline or teardown stop after every phase ran is the fill's own end. A unit the service manager ended in
     failure (the OOM killer, a signal) fails the measurement by its result. The ordered form's frame now says why it
     started no further phase (`budget`, `deadline`, `unreadable`); before, a budget and a deadline both read `none`.
     The test passes each measurement the phases it asked for.
   - By the architect's ruling on decision 7 (§6.12), a run at its budget before every phase ran is truncated too.
     The exception R1 first built for it, and its row, are gone.
   - Rows: `fixture-cage-fill-stopped-named`, `-truncated`, `-unit-failed`, `fixture-cage-phases-sized`.
     The red-proof is hermetic, fed run reports in the shapes CI's runner printed in 52103156665, one for each stop
     kind and each end record. Every existing check stays; no bound changed.
   - After the adversarial pass: a measurement without the launcher returned before its units' results were read,
     and a stop named like an inherited member of an object read as one the verdict names. Rows:
     `fixture-cage-fill-unit-failed-bare`, `fixture-cage-fill-stopped-own`.
3. **APR-41 missed a journal directory that is a dangling link.** The real-path resolve stops at a link whose target
   is absent, so a root over the target started, and the target could appear later.
   - Fix (`start.ts`): a journal directory or a root whose last part is a link is also judged by what the link names,
     resolved against its directory, whether or not that exists, through a chain of up to 40. The comment and APR-41
     say so.
   - Rows: `node-journal-link-followed`, `-chain`, `-bounded`. Red-proof: hermetic, in a temp tree (a dangling link, a
     chain, a relative link, a loop).
4. **Blank characters reached the approver raw.** Some characters drawn blank were in no class.
   - Fix (`unseen.ts`, `config.ts`): measured from the Unicode data Node carries, the shared definition takes every
     White_Space character but the plain space, every filler that is not default-ignorable already, and the
     characters fonts draw blank. The edition's root also refuses private-use, unassigned and lone surrogate code
     points. Each user
     escapes or refuses them as it did; the counts are §2.3's.
   - A test holds the definition to a fixed list of the 4,211 code points it matches, as ranges, measured over all
     1,114,112, and checks every White_Space and default-ignorable code point against it. The edition's copy stays
     held to the core's (N1).
   - A basis of blank glyphs is now refused as not one line, before it is counted as having no letter.
   - Rows: `unseen-blank-measured`, `hostlinux-root-blank-measured`; `unseen-shared-class` also names the new test.
   - After the adversarial pass: the root's pattern lacked lone surrogates, which the approver's view and a basis
     refuse already. An environment value is UTF-8 and cannot carry one, so this is consistency, not a way in. Same
     row.
5. **The edition-list test could be got around** by a link or a file under `packages/`, or a new workspace glob.
   - Fix (`editions.test.ts`): every entry under `packages/` and `pins/` counts, whatever its type, and the root
     `package.json`'s `workspaces` must be exactly the known globs, in order. After the adversarial pass: `packages/`
     and `pins/` must be directories, each known edition a directory and each known pin a regular file, and a manifest
     without `workspaces` fails.
   - The test reads the repository's layout, so it has no source line for a stub (`unlisted.json`); its red-proof is a
     fixture tree, with each way in.
6. **`replace` left its temporary file in CNT-20's window.** CNT-18's refusal after the open was thrown before
   `replace`'s cleanup.
   - Fix (`cage.ts`): the open tells `replace` it made the file, and `replace` removes it on that refusal too, under
     CNT-8's rule on where its directory resolves. CNT-20's stated limit adds the entries an `open` in `w`, `a` or `wx`
     leaves when it wins the window.
   - Rows: `replace-temp-removed-refused`, `replace-temp-made-heard`. Red-proof: hermetic, the directory ext4 at the
     check and mqueue after the open.
7. **The Infos' text.**
   - pidfs: the comment and CNT-18 said it has no path. On a current kernel a pidfd's file can be bind-mounted onto
     one; the cage refused such a file as not regular, and now by its type too. Row: `cage-kernel-fs-added-r1`.
   - dlmfs (ocfs2's) and ipathfs (the qib driver's) have magic numbers in the kernel's source: added, same row.
   - Stacked file systems: stated as a CNT-18 limit (§3).
   - R4's bound: §2.1 now says the fixed figure was replaced by the budget CAGE-24 holds the run to, and what it
     measured; no other bound changed.
8. **Counts.** Stated, with why, in §3: a refused retry's row, and the listing's skipped entries in `vanished`.
   `gone()`'s reliance on the lockdown is stated there too.
9. **R4's host walk: 180 s, by the architect's ruling.** The walk before R4's runs is a setup step, not a bound the
   verdict judges. It had 60 s, and a cold disk took
   13 s to over 60 s. One that still does not finish fails R4 by name. Nothing that encloses it is shorter: the walk's
   process has 30 s more, the test and its step set no limit, and the job runs under the default of six hours.
10. **Group C's pull-request check, the gate's option (b), 2026-12-27.** The rule is everyone's, the project's owner
    included: a pull request into `main` whose author is not one of the project's apps fails until the gate, having
    read it, adds the label `outside-author-reviewed`.
    - `.github/workflows/author.yml`, a workflow of its own: `pull_request_target` (opened, reopened, synchronize,
      edited, labeled, unlabeled) into `main`; `permissions: {}` on the workflow and the job; no action, no checkout,
      no secret; one step on the runner's bash. The author's login and type and the label names come through `env`
      only, never inside the script. It passes an author whose type is `Bot` and whose login is exactly one of the
      three apps, or a pull request with the label as one element of its label names; anyone else fails, naming the
      roadmap's CSR-WO-3005 entry. The job's name, for the gate's required check: `pull-request author`.
    - The step is inline: a job with no checkout has no file of the repository to run. So the test
      (`author-check.test.ts`) reads the workflow, holds its shape (the trigger, both empty permission sets, no
      `uses:`, no secret, no expression inside the script, the apps exactly, the label), and runs the step's own text
      under bash with GitHub's flags: each app passes, look-alikes and an app's login as a `User` fail, the label
      passes any author, a name that only holds the label's text does not, and an unknown author without it fails.
      That last test needs bash, so it is a declared skip on Windows.
    - The change review's option for its second Medium, by the architect's word before the gate: an outsider's
      labelled pull request passes only on the `labeled` event of `outside-author-reviewed` itself. New commits
      (`synchronize`) fail whatever the labels, and the message says the gate removes the label and adds it again
      after reading them. The event's action and label come through `env` (`github.event.action`,
      `github.event.label.name`), pinned in the shape test. Wider than the word asked: every other event after the
      label fails too, since an edit or a reopen after new commits would otherwise pass the new head with the label
      still on. Red-proof (fails on the step before it): a labelled outsider's `synchronize` fails, the label's own
      `labeled` event passes, each app's `synchronize` passes; an edit, a reopen, an open, another label added or
      removed, the label removed, the label named by the event but not on the pull request, and a near spelling of the
      action or the label each fail. Three mutants (the action dropped, the event's label dropped, the old pass on
      the label alone) each killed. Rows: `author-check-label-event-action`, `-label-event-name`, one for each half.
    - Rows: `author-check-app-type`, `-login-exact`, `-label-element`, `-fails-otherwise`, `-job-permissions`. The
      workflow is a named test-code control of the deletion runner, as the cage fixture's client is. Their §8 title
      is the release-integrity row's, the nearest built control: what code may reach the project.
    - Passes over group C:
      - change review: 2 Medium, 1 Low, 2 hardening, 3 threat-model updates. The Mediums are the gate's steps above
        (a required check matched by name can be met by a same-named job a fork adds, the gate's step; the label
        outlived later pushes, now built, above). The Low, logged by the architect's word: the apps are matched by
        login, which a rename can change, not by account id; not built, the spec names logins. Hardening, not built: an app's pass does not check that the pull request's
        head is in this repository (the builders' tool opens only same-repository heads, and so does dependabot).
        The other hardening note (a condition or an error let through on the job) is met by the pin below.
      - adversarial pass, by running the step: the step held, 4,000 generated label lists among them, a pass exactly
        when the label is an element. Its gaps were the test's: the shape checks read a line at a time, so an action
        or a second step in flow form, a secret by another spelling, a condition that skips the job, an error let
        through or another shell passed them. Fixed: every line of the workflow outside its script is pinned
        exactly, with a red-proof for each spelling; the step's cases add a quote just before the label's text
        inside a name and look-alikes a glob comparison would match, each killing a mutant that survived; row
        `author-check-label-start`. Low, stated: label lists in shapes the expression cannot produce (a nested
        array, an object) would pass.
    - Not met: the spec asks the job to run and pass on this pull request. It cannot: `pull_request_target` runs the
      file as it is on `main`, where it is not yet. Its first run is the next pull request after the merge.
11. **Passes over R1.**
    - Both passes read `dd1225f`; the fixes after it (`44a8bef` to `55e256b`) were checked by their red-proofs, rows
      and the full check, not by a further independent read.
    - Change review (a fresh read-only reviewer, the diff `b7dd66e..dd1225f`): 0 findings, 0 hardening, 2 threat-model
      updates (the restart row's new outcome and reason are codes no consumer branches on; `coversJournal` only adds
      names to a refusal). It noted the canceled job result, fixed in item 1.
    - Adversarial pass (a fresh agent, by running code at `dd1225f`): no Critical, High or Medium; Lows and Infos:
      - fixed, each with a red-proof that fails on `dd1225f`: the canceled and timed-out job results read `failed`
        (item 1); a unit's failure without the launcher, and a stop by an inherited name (item 2); a link in a known
        edition's or pin's place, `packages/` itself a link, and a manifest without `workspaces` (item 5); lone
        surrogates in the root (item 4).
      - stated as limits, not fixed:
        - SYS-24: only systemctl's first line of standard error is judged; a line after it is not.
        - judgeFill: a phase's `budget` or `cap` stop is the probe's own reading of its charge; the verdict does not
          know the run's budget (the probe derives it from its own cgroup's limit), so it takes the probe's word that a
          phase ended there. Every phase must still have run and kept something. Among the mapping children's lines,
          one is enough to count the phase as run; a child that failed is caught by `child` or by its unit's result.
        - APR-41: only a link in the last part of a journal directory or a root is followed. A dangling link higher in
          the path is joined lexically, and so is `..` after a link in a dangling link's target. Only root can make a
          journal directory such a path, and the root is the operator's.
        - Blank characters: two combining marks that some installed fonts draw with no outline pass, as marks, and so
          does a third code point that one font alone draws empty, its own defect. The definition follows the Unicode
          data, not one font.
        - The edition list does not read nested directories under an edition or other package managers' workspace
          files; npm's `packages/*` takes one level.
      - `replace`, the restart's exact refusals, APR-41's chains and loops (no hang, no blowup) and every property
        class of blank character held.
    - CI on `565515b` (run 52121370297) found two more, fixed:
      - the five Linux-only tests R1 added skipped on Windows undeclared; they are declared now, as their siblings
        are;
      - the approver's view kept its own copy of the space separators and two blank glyphs, which R1's shared
        definition now holds, so the view's deletion row turned nothing red. The copy goes (what the view escapes is
        unchanged); the shared definition's row names the view's tests, and the view's row leaves the lock.
    - Reduction pass (diff, on that one finding): −1 duplicate (the view's blanks), 1 row folded into another,
      nothing else taken.
12. **Decision 7, the architect's ruling: what each ordered form certifies, the cap, and what each phase raised.**
    - Before R1 the ordered form was certified on five of its seven phases, even at one run (52129069414): R5's order
      put the 3776 and 7872 B datagrams after the mappings, whose children run to the deadline, and the verdict did
      not ask which phases ran. R1's verdict fails such a run; the sizes now run before the mappings.
    - **One run** fills each phase to the run's budget and must run all seven. It certifies the worst order's fill
      against UNCHARGED_PER_RUN (1.5 GiB): 628 MB uncharged at worst in 52134096068, 669 MB in 52139669321, 623 MB in
      52145945325.
    - **Four runs at once** certify that concurrent runs each stay under their bound with every phase kind run
      together. At full fill (52134096068) three of the four ran each phase about 1.5 times slower than the fourth,
      which kept one run's pace, and reached the end of their files at 7.2 to 7.3 s, at their deadline, so none
      started its mappings. Trimming the mapping children could not help: they wait, idle, for their phase. Each
      run's CPU, recorded since 52139669321, did not explain it alone: two runs sharing a CPU lost nothing, and the
      slowest run there was alone on its CPU. The runner's own pace varied 2 to 3 times between runs (one run's files
      ended at 4601 ms in 52134096068 and 2105 ms in 52139669321).
    - **The cap** (`c3`, four runs at once only): each phase fills a third of the room its charge had left when it
      began. At full fill the slowest runner measured needed about 7.25 s before the mappings; a third is about
      2.4 s. In 52145945325, on a runner whose one run kept that slow pace (files at 4933 ms), the four capped runs
      ended their files at 2.1 to 2.3 s and ran their mappings to the deadline; every datagram and files phase
      stopped at its cap. They left 1,045 MB uncharged at worst together, against 4 × 1.5 GiB, and over the 4 ×
      100 MB floor that shows they filled.
    - What each phase raised: the host's SUnreclaim rise from the end of the phase before it to the end of this one,
      in MB, sampled every 100 ms. At four at once a phase ends at the latest of the four runs, and the rise is the
      four runs' together; a phase shorter than a sample can read 0 or below, and its rise falls in the next.

      | Phase | One run, 52134096068 | One run, 52145945325 | Four, full fill, 52139669321 | Four, capped, 52145945325 |
      |---|---|---|---|---|
      | datagrams 100 B, 1 in 28 | 147 | 155 | 351 | −1 |
      | datagrams 704 B, 1 in 16 | 13 | 14 | 192 | 94 |
      | datagrams 1728 B, 1 in 16 | 84 | 45 | 366 | 93 |
      | datagrams 3776 B, 1 in 8 | −10 | 89 | 272 | 33 |
      | datagrams 7872 B, 1 in 4 | 62 | 39 | 56 | 0 |
      | tmpfs files | 354 | 309 | 720 | 615 |
      | mappings, 10 children | 62 | 54 | 391 | 379 |
      | peak rise | 715 | 710 | 2,358 | 1,258 |

    - The phase ends behind the table are in each run's frame (`at_ms`, since this item) and the rise in the job's
      `slab phases` line.
    - Checked by the verdict's hermetic red-proof (a capped run that ran every phase passes; one without its mappings
      is truncated; `c3` is no phase outside the ordered form, nor `c10` or an unknown token in it), three mutants of
      the cap's reading (all killed), the 65 rows over the verdict (all red) and the full check. Not by a further
      independent read.
    - Reduction pass (diff): −1 exception and its row; nothing else to remove.
