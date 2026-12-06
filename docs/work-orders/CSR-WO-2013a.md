# CSR-WO-2013a — Fix round on PR #122: the approver's view, three cage edges, and the rulings on D1, D2 and D4

> **Status: fireable** once the builder is free (`-2014` part A parks). One builder runs at a time.
>
> This round lands **in PR #122** (`wo/CSR-WO-2013`), on top of its head `d50a948`. It is **not** a new
> PR. PR #122 stays security-critical. After this round the external red team re-tests its findings, and
> the gate rules before merge.
>
> D1, D2 and D4 are ruled here by the architect under the gate's standing delegation. The gate may
> reverse any of them before merge.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Branch:** `wo/CSR-WO-2013` (merge live `main` into it
first; do not rebase).
**Author:** Claude (architect) · **Builder:** the builder coding-agent session.
**Phase:** P2.

**Grounds:**
- `CSR-WO-2013` (corrected 2026-12-06: Linux and Windows only);
- PR #122's FEEDBACK §2 (D1, D2, D4);
- the external red team's report of 2026-12-06 on `d50a948`, findings R1–R9, summarised in §1 below.
  It found no escape from a root, no torn or in-place write and no leaked descriptor. Its real findings
  are in the approver's view.

## 1. Scope

### 1.1 The approver's view (`approval/visible.ts`, APR-18, APR-29, APR-32)

1. **R1 (Medium): a right-to-left letter reorders what follows it.** One Hebrew or Arabic letter
   displays `pay א 100 - 200` as `pay 200 - 100 א`. APR-18 promises that nothing which reorders the
   text around it is shown raw. Close it on every path:
   - **The listener's page** draws the view in logical order: `direction: ltr` with
     `unicode-bidi: bidi-override`, or an equivalent you prove with a rendering probe.
   - **The stderr line and the webhook body** show every strong right-to-left character (bidi class
     `R` or `AL`) as `\u{XXXX}` when the text also holds a digit or a left-to-right letter.
   - **Measure it.** Use a UAX #9 implementation (fribidi or an equivalent) to show that the displayed
     order equals the logical order on each path.
2. **R2: JSON-structure look-alikes.** Fullwidth and other compatibility punctuation, plus look-alikes
   of `"` `:` `,` `{` `}` `[` `]` and `/` (for example U+02BA, U+A789, U+FF02, U+FF1A, U+2024, U+2215,
   U+FF0F), can forge a second key in the JSON the approver reads. Escape them:
   - widen the compatibility test from letters and digits to punctuation and symbols (`P`, `S`);
   - add the confusables of those structure characters from UTS #39 `confusables.txt`, as a fixed
     list in the source with the data version named.
3. **R3: backslash look-alikes.** Escape every confusable of U+005C in `confusables.txt`, plus
   U+20E5 (combining reverse solidus overlay). Those include U+27CD, U+1D20F, U+1D23B, U+31D4, U+2F02,
   U+244A, U+1F67C and U+1F67D.
4. **R4: a lone foreign letter beside digits.** Digits count toward a word's script tally as Latin,
   and are never marked themselves. So `1О0` and `а1` mark the Cyrillic letter, while `файл1` marks
   nothing. A single foreign letter alone in its own word (`rm -с`) is a stated limit in APR-32.
5. **D2, ruled: use UTS #39's augmented script sets.** Han, Hiragana and Katakana count as one set
   (Jpan). Han and Hangul count as one (Kore). Han and Bopomofo count as one (Hanb). So `東京タワー`
   and Korean mixed text are not marked, and a Latin letter inside them still is. This lifts
   `-2013` §4's fence for this one table only. It does not adopt confusable skeletons.

Red-proofs: each case above, on the listener's page and on both notifier paths, with a deletion row
for each new rule. Plain ASCII output stays byte for byte as it is today. The worst 16 KB input stays
under 200 ms.

### 1.2 The cage (`containment/cage.ts`, CNT rules)

1. **R5:** on Linux, `#admit` refuses a leaf whose name ends in ` (deleted)`. A path that `open`
   refuses is then refused by `replace` too, and by `open(w)` before it truncates.
2. **R7:** a root that is a single file. `replace` refuses it at the start, with a refusal that names
   the caller's `path`, not the temporary file's name. Write it into CNT-9.
3. **R8:** the `finally` never removes the temporary file by a name that now resolves outside a root.
   Check where it resolves first. Make CNT-8 and CNT-9 say exactly what happens.

### 1.3 The rulings

- **D1, ruled: keep CNT-7 strict.** A replace that another process supersedes reports a refusal.
  Write the measured false-refusal rate across processes into CNT-7 as a stated cost. Within one
  process the edition's lock prevents it.
- **D4, ruled: `notes.read` and `notes.publish` hold the note's lock.** They use the same `serialised`
  path lock as `notes.replace`, so in one process a read never races a replace of the same note.
  Across processes this stays a stated limit, and the README says so.
  - Re-run the teaching measurement: in one process, 0 refusals.
  - Re-run the F1 test: 0 hybrids.

### 1.4 Tests and the tour

- **R6:** `replace.test.ts` asserts root's own behaviour when `process.getuid?.() === 0`, instead of
  failing. It never skips.
- **R9 (info):** under the two provenance stubs, the tour's SIGINT test leaves
  `clearseal-tour-sigint-*` directories behind. Make that test remove its directory on a timeout too.

## 2. Invariants

As `-2013` §2. In particular:
- no pinned hash changes;
- `visible()` stays one function;
- no new runtime dependency;
- a confusables list is data copied into the source with its version named, never fetched.

## 3. Acceptance

- CI green on ubuntu and Windows.
- `npm run tour` passes.
- The control-deletion job is green, and every new row is red by assertion. Report the row count.
- FEEDBACK has a new section for this round: each finding R1–R9 marked fixed or stated, with its
  red-proof, and D1, D2 and D4 recorded as ruled.
- The PR title still says it is parked for the external red team.

## 4. Flag-and-stop

Stop when:
- a fix would change plain ASCII output;
- any pinned hash would change;
- R1 cannot be shown closed on a path;
- the augmented sets would hide a Latin letter inside a Japanese or Korean word.

## 5. Kickoff prompt

`/goal`:
> PR 122 carries the CSR-WO-2013a fix round: the approver view keeps logical order against a right-to-left letter on every path, escapes JSON-structure and backslash look-alikes, marks a lone foreign letter beside digits, and treats Japanese and Korean script sets as one. The cage refuses a deleted-suffix leaf, a single-file root up front, and never unlinks by an outside name. notes.read and notes.publish hold the note lock. Each change has a red stub, pinned hashes unchanged, CI green, still parked for the red team.

Kickoff:
- Read this WO and PR #122's FEEDBACK §2.
- Merge live `main` into `wo/CSR-WO-2013`.
- Commit each item on its own.
- Report: the PR link, the row count, the R1 rendering evidence, and the D4 re-run numbers.
