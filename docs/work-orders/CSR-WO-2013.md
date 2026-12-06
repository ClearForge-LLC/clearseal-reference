# CSR-WO-2013 — Core follow-ups from the teaching edition: an atomic replace, a stricter post-open check, a clearer approval view, and the rows and fixtures N5 needs

> **Status: fireable.** P2's remaining order, ruled 2026-12-06 under the gate's standing delegation:
> `-2006` (merged `3712fbf`) → this WO → the full-system red team. One builder runs at a time.
>
> **Corrected 2026-12-06 (architect):** this WO first named macOS and "all three" CI platforms. CI runs
> ubuntu and Windows only, and macOS is a platform this reference neither measures nor claims. Read every
> platform statement as Linux and Windows; other platforms are neither measured nor claimed.
>
> This PR **is classed security-critical**. It changes the cage (`containment/cage.ts`) and the
> approver's view (`approval/visible.ts`). It parks for the external red team and the gate's ruling
> before merge, whatever the architect's review finds.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** `main` (currently `3712fbf` plus this WO's
docs merge; verify live HEAD).
**Branch:** `wo/CSR-WO-2013`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session, in its own worktree.
**Phase:** P2.
**Phase exit gate:** unchanged (roadmap P2). This WO closes findings the full-system red team would
otherwise start from.

**Grounds:**
- `docs/northstar.md`: N2 (fail closed), N5 (every control proven by its deletion), N7 (the sink set).
- `docs/architecture.md`:
  - §8, rows *Reach harness*, *containment_domain as a sink set*, *Approval gate*, *Message provenance,
    three gates*;
  - §10, the two 2026-12-06 rows for `-2005` (its red team's F6 and its stated limits D2, F4, F5).
- `-2005`'s FEEDBACK (D2, the hard link whose name is removed after the open) and its red team (F6).
- `packages/core/src/approval/RULES.md` APR-18, APR-19, APR-29. `packages/core/src/provenance/RULES.md`.
- The intermittent control-deletion miss on PR #118 (2026-12-06; the comment on that PR states the cause).
- Seams:
  - `packages/core/src/containment/cage.ts`: `Cage`, `CageEffects`, `RecordingCage.open` and its
    post-open check (`/proc/self/fd`), `resolveReal`, `#inside`;
  - `packages/core/src/approval/visible.ts`, the one helper APR-18 names;
  - `packages/core/src/provenance/verify.ts`, the `unsigned` and `unknown-key` refusals;
  - `test/deletion/controls.json` and `test/deletion/stubs/`;
  - `packages/teaching/src/write.ts` (`overwrite`, `serialised`) and the tools that call it;
  - `packages/core/test/transport/resources-prompts.test.ts`, `packages/core/test/containment/reach.test.ts`,
    `packages/core/test/fixtures/containment-tools.ts`.

> **What this is:** five fixes that only the core can make, each found by building or attacking the
> teaching edition, plus the edition adopting the first one. Each ends in a red-proof and a deletion row.
>
> **What it is not:** a new control, a new capability rung, a native addon, or a change to any pinned
> tool's definition.
>
> **Why now:** the full-system red team will look at the cage, the approval view and provenance.
> Known holes there should be closed first, so its time goes to what nobody has found yet.

**Cadence:** build. One PR, left unmerged for the external red team.

## 0. Answer first, in FEEDBACK, before building

1. **`replace` on this Node.** Node has no `openat`, `renameat` or `openat2`. Measure what the
   temp-file-and-rename design in §1.1 guarantees on Linux and Windows (the two platforms CI runs), with
   evidence for each claim. Report whether any guarantee in §1.1 cannot hold on one of them. A native
   addon for `openat2` with `RESOLVE_BENEATH` is out of scope (N1, supply boundary): do not propose one.
2. **The post-open check today.** Show, with a running probe, what the check in `RecordingCage.open`
   does now when the descriptor's file was unlinked after the open, and when a file named
   `<name> (deleted)` exists beside it. State which case §1.2 changes.
3. **The approval view.** List the code points between U+0000 and U+FFFF that render blank or nearly
   blank in a common monospace font and that `visible()` does not escape today. Use your measurement
   as the start of §1.3's list, not a reason to shrink it.

## 1. Scope

### 1.1 A cage `replace(path, bytes)` (closes `-2005` D2 and the torn copy)

Add to `Cage` a method `replace(path: string, bytes: Uint8Array): Promise<void>` (exact name and
signature may differ if FEEDBACK says why). It writes a whole file atomically, or not at all:

1. The same checks as a write-mode `open` of `path`: the domain must allow writes there, the leaf
   must not be a link or a non-regular file, and the parent must resolve inside a root. Refused →
   `ContainmentRefusal`, recorded as today.
2. Create a temporary file **in the same directory** as `path` through the cage's own write-mode
   `open` (`O_CREAT|O_EXCL|O_NOFOLLOW`), under a name that cannot collide (random, with a fixed,
   documented prefix). Write all bytes and `sync` the handle.
3. Before the rename, check the temporary file's descriptor as `open` checks any descriptor (regular,
   inside a root, the dev/ino §1.2 adds). Then rename it over `path`. On POSIX, `sync` the directory
   after the rename where the platform allows it.
4. After the rename, check that `path` now names the temporary file's dev/ino and resolves inside a
   root. If not, the write landed somewhere the cage did not intend: record a refusal naming `path`
   and throw. Say in RULES what this can and cannot undo: it is detection after the fact.
5. On any failure before the rename, remove the temporary file. A crash can leave one behind; state
   that limit.

What this closes, and the red-proof for each:
- **A hard link at `path`** (planted before the call, or its other name removed after a check): the
  rename replaces the name, so the other link's file is byte for byte unchanged. Test both orders.
- **A crash between truncate and write:** there is no truncate. A reader sees the old file or the new
  file, never a part of either. Test with a concurrent reader over many replaces.
- **Two writers on one path,** in one process or two: each result is one writer's whole bytes. Test
  with two processes.

What stays open, written in `containment/RULES.md` as a stated limit: a directory component swapped
for a symlink between the check and the rename (Node has no `renameat`). The post-rename check
detects it after the fact, it does not prevent it. Name the edition OS cage as the layer that closes it.

### 1.2 The post-open check compares the file, not only the name

In `RecordingCage.open`, after the open, on Linux:
- a `/proc/self/fd/N` target that ends in ` (deleted)` is unresolvable (refused), whether or not a
  file of that name exists;
- otherwise, `fstat` of the descriptor must match `stat` of the resolved path on dev and ino. A
  mismatch is a refusal, recorded like any other.

The red-proofs:
- an open descriptor whose file is unlinked, with a file named `<name> (deleted)` planted inside a
  root → refused;
- a name that resolves inside the root to a different file than the descriptor (simulate it through
  `CageEffects.open`) → refused.

On Windows, keep today's behaviour and say so in RULES. Do not invent a check the platform
cannot back up.

### 1.3 The approver's view: invisible blanks and mixed-script look-alikes (`-2005` red team F6)

In `approval/visible.ts`, which stays the one helper APR-18 names:
1. **Escape blank look-alikes.** Every space separator (`Zs`) except U+0020, plus U+2800 (Braille
   pattern blank), plus anything §0 Q3 found, is shown as `\u{XXXX}`. Plain ASCII text stays
   unchanged.
2. **Mark mixed-script words.** In a word whose letters come from more than one script (judge by
   `Script_Extensions`, ignoring `Common` and `Inherited`), show every letter outside the word's
   majority script as `\u{XXXX}`. If two scripts tie, escape every letter outside Latin. So
   `аdmin` (U+0430 then Latin) shows as `\u{0430}dmin`, and `café` and `данные` stay unchanged.
3. Add one APR rule (the next free number, APR-32 unless FEEDBACK says otherwise), worded like
   APR-18, with its red-proof. Its stated limit: a word written entirely in one non-Latin script
   that looks Latin (a whole-script confusable) is not marked. Name UTS #39 as the fuller answer
   this does not attempt.

The red-proofs: each class from item 1, and each case named in item 2, shown escaped on the
listener's page and in both notifiers (APR-19's paths). Plain text is byte for byte unchanged.

### 1.4 Deletion rows the provenance verifier lacks (N5)

`provenance/verify.ts` refuses `unsigned` (at the structure gate) and `unknown-key` (at the signature
gate). No row in `test/deletion/controls.json` deletes either check. Add one row and one stub for
each. Each stub removes only that check, and each names a test that turns red by assertion. Step 3 of
`npm run tour` shows both refusals, so check the tour turns red under each stub. Record that in the
rows' tests if the harness allows it.

### 1.5 Test fixtures each file owns (the PR #118 miss)

`resources-prompts.test.ts` opens `/tmp/clearseal-reach/outside/secret.txt`. It never creates that
file. `reach.test.ts` creates it, and removes the directory in its `after()` while the other file can
still be running in the same row. If the file is unlinked between the cage's open and its post-open
check, the check refuses for a reason other than the one the `cage-undeclared-reach` stub removes.
The test then stays green under the stub.

1. Every test file that reads a path under `/tmp` creates that path itself, under a root of its own
   from `mkdtemp`, and removes it in its own `after()`. Search the whole suite, not only these two
   files, and list in FEEDBACK every file you change.
2. Under `cage-undeclared-reach`'s stub, its named test turns red by the refusal the stub removes,
   not by another. Show this by asserting on the refused reach's sink and kind, not only on the
   status.
3. Run that row 50 times in a loop with its three files in parallel, and report the count. It must be
   50 of 50 red.

§1.2 changes what a deleted descriptor means. Re-check this row after §1.2 lands.

### 1.6 The teaching edition uses `replace`

`notes.replace` and `notes.publish` write through `cage.replace`, and `write.ts`'s `overwrite`
(`r+`, the `nlink` check, the truncate) goes.
- **The `serialised` lock:** keep it unless the F1 re-test (concurrent publishes, at least 3,000 tries)
  shows 0 hybrid files without it. Then removing it is the reduction pass's call, with that number.
- **Pins:** no tool's definition changes, so every pinned hash stays as it is. Prove it with the drift
  test.
- **The edition's README:**
  - D2 and the torn-copy limit move from *stays* to *closed*;
  - the limit §1.1 leaves open goes in.
- **The tour:** `npm run tour` passes unchanged.

## 2. Invariants

- No pinned tool's definition, description or hash changes. `pins/*.json` diff is empty.
- The cage stays the only way an edition touches a file. `replace` goes through the same checks as
  `open`. It never bypasses them, and it never adds a mode string a domain could not already refuse.
- `visible()` stays one function, used on every path APR-18 and APR-19 name. Plain ASCII output is
  byte for byte what it is today.
- No new runtime dependency, no native code, and no change to the supply-boundary test.
- Every new or changed check has a deletion row whose stub turns a named test red by assertion.

## 3. Tests / acceptance

- `npm test` green on ubuntu and Windows CI.
- `npm run tour` passes.
- The control-deletion job is green: every stub red, including the new rows. Report the row count
  before and after.
- The rows for §1.1, §1.2 and §1.3 are added to the deletion manifest and the §8 table where a row's
  text changes.
- The 50-run loop of §1.5, and the F1 re-test of §1.6, reported with numbers.
- `containment/RULES.md`, `approval/RULES.md` and `provenance/RULES.md` updated, each new rule with
  its red-proof.

## 4. Scope fence: not in this WO

- `openat2`, `RESOLVE_BENEATH` or any native addon.
- UTS #39 confusable skeletons or whole-script confusable detection.
- The `cross-spawn` re-lock (date-gated: on or after 2026-12-13, its own item).
- Any change to `dev/as-harness`.
- Any new tool, rung, setting or transport behaviour.

## 5. Adversarial pass

Before parking, a fresh subagent attacks the diff, at least:
- **`replace`:**
  - race the rename against a planted hard link, a symlink at the leaf, and a symlink swapped into a
    directory component;
  - fill the disk mid-write;
  - make the temp file's name collide;
  - check what a crash leaves.
- **The post-open check:**
  - plant `<name> (deleted)`;
  - reuse a dev/ino across filesystems (bind mounts, if CI allows);
  - check what changes on Windows.
- **The view:** use a blank or a look-alike that §1.3 misses, a mixed-script word that splits on a
  combining mark, an escape that a caller's text could forge (APR-29), and a long view.
- **The rows:** a stub that makes its test red for the wrong reason.

Each finding gets fixed, or written down as a stated limit, in FEEDBACK.

## 5a. Reduction pass

A fresh subagent, sized to the diff. Each removal is tested alone, then all together. Report each
removal and each thing kept, with the reason.

## 6. Upward feedback

FEEDBACK.md for this WO: §0's answers with evidence; decisions needing the gate; every stated limit
added; the hash table (unchanged); the row counts; the loop and re-test numbers; anything this WO
found that belongs to another WO.

## 7. Flag-and-stop

Stop and say so, leaving the branch parked, when:
- §0 Q1 shows a guarantee in §1.1 cannot hold on a CI platform, and no design within §4's fence keeps it;
- `replace` would need a check weaker than `open`'s, or a new mode string;
- `visible()` would change output for plain ASCII text;
- any pinned hash would change;
- a stub cannot be made to turn its test red by the check it removes;
- anything would put a real key, host name or fleet name in the repository.

## 8. Kickoff prompt

`/goal`:
> The cage has an atomic replace that a hard link, a crash or a second writer cannot tear, and the teaching edition writes through it. The post-open check refuses a deleted descriptor and a dev/ino mismatch on Linux. The approver view escapes blank look-alikes and marks mixed-script words. Provenance unsigned and unknown-key have deletion rows. Every test file owns its tmp fixtures. Each change has a red stub. Pinned hashes unchanged. Parked as one unmerged PR from wo/CSR-WO-2013, or stopped at a flag-and-stop with the question in FEEDBACK.

Kickoff:
- **Sync:** fetch; branch `wo/CSR-WO-2013` from live `main`; confirm this WO is on `main`. Cadence:
  build.
- **Read first:**
  - this WO;
  - architecture §8 (the four rows named in Grounds) and the 2026-12-06 rows of §10;
  - `cage.ts` whole;
  - `visible.ts` and APR-18, APR-19, APR-29;
  - `provenance/verify.ts`;
  - `packages/teaching/src/write.ts`.
- **Answer §0 first,** in FEEDBACK, with running probes.
- **Gates:** flag-and-stop is §7. Commit each numbered item on its own. Push at each green checkpoint.
- **Report:**
  - the PR link;
  - §0's answers;
  - the row counts before and after;
  - the loop and re-test numbers;
  - the stated limits added.
