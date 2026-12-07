# FEEDBACK: CSR-WO-2013 (core follow-ups from the teaching edition)

Branch `wo/CSR-WO-2013`, cut from `main` at `2f33756` (the WO's docs merge). Measured on Node v24.21.0 on the
build host (Linux, x86_64), 2026-12-06, and on the CI matrix (ubuntu and windows) where named. Every
commit's author and committer is the project bot's noreply address.

**Built, and parked unmerged for the external red team and the gate** (the WO classes this PR
security-critical).
- **Every §1 item is built.** `cage.replace` writes a whole file atomically or not at all. The post-open
  check judges the descriptor on Linux. The approver's view escapes blank look-alikes and marks
  mixed-script words. The edition writes through `replace`. Every test file owns its `/tmp` fixtures.
- **Two §7 flags, both ruled the same day.**
  - §1.4: both `unsigned` and `unknown-key` get rows. `unsigned` was first ruled exempt, then given a row by
    a stub that deletes it in both places it is decided.
  - macOS is not a claimed platform.
- **Decisions for the gate:** D1, D2 and D4 (section 2), and the probe's future (section 7).
- **Pinned hashes are unchanged.**
- **Rows:** 551 → 571, every one red by assertion.
- **`main` moved by one docs commit during the build** (`14b8ffe`, #121). It merges cleanly with this branch.
- **The fix round CSR-WO-2013a is section 10**: the external red team's R1–R9, and D1, D2 and D4 as ruled.
  Rows 571 → 582. Still parked for the red team's re-test.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## 0. Promote-or-needs-none on `-2006`'s FEEDBACK: needs none

Its findings and the gate's rulings on them are in architecture §10 (2026-12-06, the `-2006` row) and the
roadmap's `-2014`, recorded by docs PR #120 (`2f33756`).

## 1. §0 answers

### Q1. `replace` on this Node: every §1.1 guarantee holds on Linux and on Windows, both measured

**Scope, by the architect's ruling of 2026-12-06.** The WO said "Linux, macOS and Windows (CI has all
three)". CI runs ubuntu and windows only, and macOS is not a platform this reference measures or claims.
Read as corrected: Linux and Windows. **Other platforms are neither measured nor claimed**, and nothing here
is answered for them from documentation.

**The probe.** `packages/core/test/containment/replace-platform.test.ts` uses Node's own `fs` and nothing
else:
- a temporary file in the same directory, every byte written and `sync`ed;
- the file renamed over the path with its handle still open;
- then the path's dev/ino compared with the handle's, as `bigint`, so a 64-bit inode compares exactly.

Every rename error is counted, never thrown. The probe runs in `npm test` on both CI platforms and prints
`REPLACE-MEASURE` lines. It is in `unlisted.json`: it is a measurement and asserts no control.

**Evidence.** Linux was measured on the build host. Windows was measured on the `windows-latest` runner of CI
run 47696067812 (commit `5153f66`), from the job log.

```
REPLACE-MEASURE platform=linux hard link at the path: other link unchanged, nlink back to 1
REPLACE-MEASURE platform=linux symlink at the path: replaced, target unchanged
REPLACE-MEASURE platform=linux directory open r + fsync: ok
REPLACE-MEASURE platform=linux after its rename: path dev/ino equals the handle's; nlink 1
REPLACE-MEASURE platform=linux superseded by a later replace (same): the first handle's nlink is 0
REPLACE-MEASURE platform=linux reader over 300 replaces: writer dev/ino after rename {"same":300}, rename errors {}; reader 4071 reads, 0 torn, errors {}
REPLACE-MEASURE platform=linux two writers x300: rename errors p={} q={}; reader 2745 reads, 0 torn, errors {}; final p
REPLACE-MEASURE platform=linux killed before the rename: old file whole; temporary files left: 1

REPLACE-MEASURE platform=win32 hard link at the path: other link unchanged, nlink back to 1
REPLACE-MEASURE platform=win32 symlink at the path: replaced, target unchanged
REPLACE-MEASURE platform=win32 directory open r + fsync: EPERM
REPLACE-MEASURE platform=win32 after its rename: path dev/ino equals the handle's; nlink 1
REPLACE-MEASURE platform=win32 superseded by a later replace (rename-failed): the first handle's nlink is 1
REPLACE-MEASURE platform=win32 reader over 300 replaces: writer dev/ino after rename {"same":230,"rename-failed":70}, rename errors {"EPERM":71}; reader 51390 reads, 0 torn, errors {}
REPLACE-MEASURE platform=win32 two writers x300: rename errors p={"EPERM":143} q={"EPERM":61}; reader 83618 reads, 0 torn, errors {}; final p
REPLACE-MEASURE platform=win32 killed before the rename: old file whole; temporary files left: 1
```

| §1.1 guarantee | Linux | Windows |
|---|---|---|
| A hard link at the path: the other link's file is unchanged | holds | holds |
| A reader in another process sees the old or the new file, never a part | holds: 0 torn in 4,071 reads over 300 replaces | holds: 0 torn in 51,390 reads |
| Two writer processes: the file is one writer's whole bytes | holds: 0 torn, no rename error | holds: 0 torn. A rename over a file another handle holds open fails with `EPERM` (204 of 600). That is "not at all", never a part |
| The directory can be `sync`ed after the rename | yes: `open(dir, "r")` + `fsync` | **no:** a directory cannot be opened (`EPERM`). The sync is skipped on win32 |
| After the rename, the path names the handle's dev/ino | 300 of 300 | yes (`bigint` ino) |
| A crash before the rename leaves the old file whole, and a temporary file behind | yes, 1 left | yes, 1 left |

**No §1.1 guarantee fails on either platform, so §7's first bullet does not apply.** Two differences go into
`containment/RULES.md` CNT-7 and CNT-9 as stated limits:
- **Windows `EPERM`.** A rename over a file another handle holds open fails there. The replace then throws,
  removes its temporary file and leaves the old file whole. So a concurrent reader can make a replace fail.
  - Through `cage.replace`, measured on the runner of CI run 47698845719 (`e683cd9`):
    `{"replaced":162,"EPERM":138}` over 300 replaces with a reader running, 0 torn in 7,882 reads.
  - Two cage writers, 200 replaces each: `{"replaced":59,"EPERM":141}` and `{"replaced":88,"EPERM":112}`,
    0 torn.
- **No directory sync on Windows.** The rename is atomic there, but not synced to the directory.

### Q2. The post-open check today: an unlinked descriptor passes when a file named `<name> (deleted)` exists

The probe runs the cage of `2f33756` unchanged. Its `CageEffects.open` opens the file inside a root, and then,
standing in for a racer, removes the name and plants something.

```
Q2 plant=none: readlink(/proc/self/fd/N) = <base>/root/note-none.txt (deleted)
    -> REFUSED: containment refused a fs reach to <base>/root/note-none.txt in mode r
Q2 plant=separate-file: readlink(/proc/self/fd/N) = <base>/root/note-separate-file.txt (deleted)
    -> OPENED (post-open check passed); realpathSync(/proc/self/fd/N) = <base>/root/note-separate-file.txt (deleted)
Q2 plant=hard-link-to-same-inode: readlink(/proc/self/fd/N) = <base>/root/note-hard-link-to-same-inode.txt (deleted)
    -> OPENED (post-open check passed); realpathSync(/proc/self/fd/N) = <base>/root/note-hard-link-to-same-inode.txt (deleted)
```

- **Nothing planted:** `realpathSync` walks the link's text and finds no file of that name. The path is
  unresolvable, so the reach is refused.
- **A separate file planted at `<name> (deleted)`:** the walk resolves to the planted file, which is inside the
  root, and the check passes. The descriptor is a different file. This is `-2005`'s adversarial finding 6.
- **The same file hard-linked at `<name> (deleted)` before the unlink:** it passes too. The descriptor's own name
  is gone, and the file now lives on only under a name the check misread.

**What §1.2 changes, and how I read it.**
- I read §1.2 from the descriptor's side, the way `open` checks any descriptor. It `readlink`s the
  `/proc/self/fd/N` target. A target ending in ` (deleted)` is refused. Otherwise the target is resolved, and
  `fstat` of the handle must equal `stat` of that resolved target on dev and ino.
- That refuses the second and third cases. The first stays refused, now by the suffix rule.
- The two checks overlap on the separate-file plant: either refuses it. So each deletion row needs an input
  only its own check refuses:
  - **the suffix row:** the same-inode hard link. Its dev/ino match.
  - **the dev/ino row:** a handle from `CageEffects.open` whose descriptor and `stat()` disagree. No suffix is
    involved.
- **A side effect, stated:** a handle opened on a file that a rename then replaces does not change on Linux.
  `/proc` follows the inode, so its target names the inode's new name, or ends in ` (deleted)` once the inode
  is unlinked.
  - Only a handle whose file is unlinked between the open and the check is refused. That is the case `-2005`'s
    FEEDBACK named, and §1.5 re-checks it.
  - A reader that opens just as a `replace` lands can therefore be refused, never served a part. It is
    refused when the file it opened is unlinked before the check runs. That is not rare under load: 12 to
    16% of concurrent reads in a tight loop of replaces (section 6, C9).

### Q3. The approval view: blanks `visible()` does not escape today

- **What was measured.** `visible()` was run on every code point from U+0000 to U+FFFF, surrogates excluded.
  **63,340** come back unchanged.
- **How.** Each of those that has a glyph was drawn at 48 px with DejaVu Sans Mono (the common monospace face on
  Linux terminals) and with DejaVu Sans, and its ink was counted: pixels above 25% grey. The probe ran in the
  session scratchpad, with `fonttools` 4.60.1 and `pillow` 11.3.0 through `uv`. Nothing was added to the
  repository.
- **Thresholds.** **Blank** means no ink. **Nearly blank** means less than 10% of the ink of `x`.

| Font | Has a glyph for | Blank (no ink) | Nearly blank (< 10% of `x`) |
|---|---|---|---|
| DejaVu Sans Mono | 3,253 of 63,340 | U+0020, U+00A0, U+2000–U+200A, U+202F, U+205F, **U+FFFC** | U+02D9 DOT ABOVE (a visible dot, 25 px of 256: not a blank) |
| DejaVu Sans | 5,324 of 63,340 | the same, plus **U+2800** | none |

- **What starts §1.3's list.**
  - Every space separator (`Zs`) except U+0020. That includes U+1680 and U+3000, which neither font draws.
  - U+2800, as the WO names it.
  - **U+FFFC OBJECT REPLACEMENT CHARACTER**, which both fonts draw blank. It is not `Zs`, and the WO did not
    name it.
- **Coverage, stated.** About 60,000 of the 63,340 code points have no glyph in either font. A terminal draws
  them from a fallback font, which I cannot measure here. They are **unmeasured, not clean**.
- **Not added.** Combining marks (`Mn`, `Me`) are drawn as a mark over nothing when they stand alone, but they
  are not blank. Escaping them would break every script that uses them. They are not in the list.

## 2. Decision-needed

### §1.4: a §7 flag, raised before building and ruled by the operator the same day

The WO asks for a deletion row for each of the verifier's `unsigned` and `unknown-key` checks. §7's fifth
bullet stops the build when "a stub cannot be made to turn its test red by the check it removes". Each stub
was applied and the verifier's answer measured:

| Stub | An unsigned message | An unknown kid |
|---|---|---|
| none | refused, `structure` / `unsigned`; audited | refused, `signature` / `unknown-key`; audited with sender and kid |
| `unsigned`'s name arm dropped | refused, `structure` / `missing-field`; audited | |
| `signature` no longer a required key | refused, `structure` / `signature-encoding`; audited | |
| the `unknown-key` check deleted (with a non-null assertion, so the stub builds) | | `verify()` **throws** `TypeError: Cannot read properties of undefined (reading 'notBefore')`; **no verdict, no audit row** |

- **`unsigned` is a layer.** With it gone, an unsigned message is still refused at the same gate, and only the
  check's name changes. A row would go red for a name only, which `test/deletion/README.md` and `exempt.json`
  (WIN-15's wildcard) call a layer. **First ruled: exempt as a layer.**
  - **Re-ruled the same day, at the end of the build: a row.** A third stub I had not offered is honest.
  - **Two places decide it.** The refusal of an unsigned message is decided by the structure gate's required
    `signature` key and by the absent-signature path of `signature-encoding`. The README's rule for a
    control decided in two places is that its stub deletes both.
  - **The stub** (`provenance-unsigned`) removes only the absent-signature decision in each place. It keeps
    the refusal of a malformed signature: every `signature-encoding` test passes under it.
  - **With it applied,** the verifier throws on an unsigned message (`TypeError` in `edVerify`) and audits
    nothing. That is `unknown-key`'s basis.
  - **Its test** asserts the verdict, the audit row and that nothing is thrown. Tour step 3 goes red too
    (2 of 2).
- **`unknown-key` is not a layer.** With it gone, nothing is accepted. But the verifier answers an attacker's
  message with an exception instead of a verdict, and the refusal is never audited. Both are visible to its
  caller. **Ruled: a row, whose test asserts the named refusal and its audit row and catches any throw.**
- **The rest of the WO was ruled to proceed meanwhile.**

### Rulings on this WO itself (2026-12-06)

- **macOS:** the architect ruled that the WO's "Linux, macOS and Windows" means Linux and Windows. CI is
  left alone, no runner is added, and §3 is green on ubuntu and windows. The WO text is corrected on `main`
  by the architect's next docs PR.

### D1 · CNT-7 refuses a replace another process superseded · `containment/cage.ts` · design · decision-needed: yes

§1.1 step 4 says that if the path does not name the file written, "record a refusal naming `path` and
throw". Built literally. That fails closed, but it cannot tell a benign race from an attack.
- **The benign race.** When two writers replace one path, the later rename can land before the earlier
  one's check. The earlier one then records a refusal, although its bytes were whole and simply replaced.
  - Measured on Linux: 76 refusals in 400 replaces from two processes.
  - Through the edition with its lock removed: 63 false refusals in 3,000 concurrent publish rounds, and
    2,839 of 6,000 concurrent replaces.
  - Within one process the edition's lock prevents it.
- **The alternative.** Treat "the written file now has no name anywhere" (`fstat` `nlink` 0, measured on
  Linux) as superseded rather than refused.
- **What that would cost.** A racer who removes the temporary file and puts a planted file at its name
  between the CNT-6 check and the rename would then go unrecorded. That racer could already plant the file
  at `path` directly, so the alternative closes nothing new and loses only the record.
- **Recommendation:** keep it strict. The gate decides.

### D2 · APR-32 marks Japanese words that mix Han and kana · `approval/visible.ts` · design · decision-needed: yes

- **What happens.** By `Script_Extensions` alone, Han, Hiragana and Katakana are three scripts. So in
  `東京タワー` the two Han letters are escaped (`\u{6771}\u{4EAC}タワー`), and most Japanese text gains
  escapes. Korean that mixes Hangul and Han is affected the same way.
- **Safe, but noisy.** Escaping too much only lengthens a view, but it hurts a Japanese-reading approver.
- **The usual fix.** UTS #39 §5.1's augmented script sets: Han with Hiragana and Katakana as Japanese, Han
  with Hangul as Korean, Han with Bopomofo. That is about ten lines. It is not built, because §1.3 says to
  judge by `Script_Extensions` and §4 fences UTS #39 off.
- **Recommendation:** a follow-up item, if the gate wants it.

### D3 · Four existing stubs regenerated, with the same edits · `test/deletion/stubs/` · process · decision-needed: no

Each control moved, and the regenerated stub makes the same edit to it.
- **`cage-backslash-drive`:** `open`'s check before the open moved into `#admit`, so that `replace` is judged
  by the same code.
- **`cage-descriptor-recheck`:** the inside-a-root comparison moved into `#heldInside`. The stub deletes
  that comparison alone; CNT-1 and CNT-2 have their own rows.
- **`approval-visible-classes` and `approval-visible-backslash`:** `INVISIBLE` became one `v`-flag class
  with the blanks added.
- **`teaching-publish-binds-text`** (in §1.6): its trailing context named the removed line.

Every row is red after the change (section 4).

### D4 · A read or publish during a replace of the same note is refused · `packages/teaching` · design · decision-needed: yes

`notes.read` takes no lock, and `notes.publish` locks the copy, not the note. A concurrent `notes.replace`
therefore makes them answer as containment refusals (CNT-1).
- **Measured:** 9.5% and 14.7% with replaces running continuously, at most 0.2% with one per round.
- **Grants:** a refused publish's grant is spent.
- **Before this WO** such a read could see an empty or partial note.
- **The fix:** holding the note's path in both tools. That serialises a `read_only` tool behind writers, so
  it is the architect's call. It is stated in the README meanwhile.

## 3. What was built

| Item | What | Rules | Rows |
|---|---|---|---|
| §1.1 | `Cage.replace`. `#admit` is shared with `open`. `CageEffects.rename` is an optional seam. The dispatch facade forwards `replace` | CNT-4…CNT-10 (`containment/RULES.md`, new) | `replace-admits-as-open`, `replace-temp-through-cage`, `replace-temp-checked`, `replace-lands-where-named`, `replace-removes-temp` |
| §1.2 | `#heldInside`: the ` (deleted)` suffix refused, and dev/ino of the descriptor equal to its resolved name's. Linux only | CNT-1…CNT-3 | `cage-deleted-name`, `cage-held-dev-ino`; `cage-descriptor-recheck` regenerated |
| §1.3 | The blank look-alikes escaped; mixed-script words marked | APR-32 (`approval/RULES.md`) | `approval-visible-blanks`, `approval-visible-mixed-script`; two regenerated |
| §1.4 | `unknown-key`: a row asserting the verdict and the audit row, and that nothing is thrown. `unsigned`: the same, by a stub that deletes it in both places it is decided (§2, the operator's re-ruling) | `provenance/RULES.md`, new section | `provenance-unknown-key`, `provenance-unsigned` |
| §1.5 | Every test file that opens a `/tmp` path creates and removes its own (`mkdtemp`). The undeclared-reach tests assert the refused reach's kind and sink | — | `cage-undeclared-reach`, names unchanged |
| §1.6 | `notes.replace` and `notes.publish` write through `cage.replace`; `overwrite` goes. `notes.replace` still never creates. The lock stays | README known limits | `teaching-replace-through-cage-replace`, `teaching-publish-through-cage-replace`, `teaching-replace-never-creates` added; `teaching-write-one-link` and `teaching-write-checks-before-truncate` removed with `overwrite`; `teaching-write-serialised` rebuilt on the rename seam |

**§1.5's files.**
- **Changed:** `test/fixtures/containment-tools.ts` (the outside file is per process: `/tmp/clearseal-reach-out-<random>`),
  `containment/reach.test.ts`, `transport/resources-prompts.test.ts`, `containment/corrections.test.ts` and
  `containment/adversarial.test.ts`.
- **Left as they are, with the reason:**
  - The pinned notes root `/tmp/clearseal-reach/notes` cannot move: the fixture manifest hashes the
    `read_note` domain. Only `reach.test.ts` uses it now.
  - Paths that are only strings, never opened, need nothing: refused config values, supply-boundary
    fixture text, and the 10,000-entry domain test.
  - Files that already used per-file random roots were left alone.
- **A full-suite check, run at the end.** A script read every tracked test file that names `/tmp`,
  `tmpdir()` or `mkdtemp`: 30 files.
  - **Every file that creates or opens a fixture makes its own root:** `mkdtemp`, or a random name.
  - **The one fixed root still opened is the pinned `/tmp/clearseal-reach`.** Only `reach.test.ts` imports
    it, and that file creates it in its `before()` and removes it in its `after()`.
  - **Every other literal `/tmp` path is a string that is never opened:**
    - domain strings that `construction.test.ts` parses;
    - source text the supply-boundary checker scans;
    - environment values the config schema refuses (`teaching/test/config.test.ts`);
    - a CLI specifier and an edition's source text (`node/cli.test.ts`);
    - `/tmp/clearseal-reach/zzz` in `reach.test.ts`, which the cage refuses before any open.
- **The 50-run loop.** `cage-undeclared-reach`, run 50 times with its three files in parallel: **50 of 50
  red** after the change. It was also 50 of 50 on the base, so the PR #118 miss did not reproduce in 50 runs.
  The fix removes its cause, which is a file shared across test files. Command:
  `node scripts/control-deletion.mjs --row cage-undeclared-reach` in a loop, in a capped scope.

**§1.6's F1 re-test.** Two concurrent approved publishes of one copy, on a real node over HTTP, with the
lock removed by applying `teaching-write-serialised`'s stub:

| | Lock removed | Lock in place |
|---|---|---|
| Rounds | 3,000 | 3,000 |
| Hybrid copies | **0** | 0 |
| Rounds in which both publishes wrote | 19 | 898 |
| False containment refusals (500) | **63** | 0 |
| Leftover temporary files | 0 | 0 |

- Concurrent `notes.replace`, 3,000 rounds without the lock: 0 hybrids in 6,000 writes, but **2,839 false
  refusals**. With the lock: 0 refusals.
- **The lock is kept.** Without it there are no torn copies, but real calls get false 500s with refusal audit
  rows, and the stale-copy test goes red. These numbers go to the reduction pass.

## 4. Gates and acceptance

- **Row counts.** `controls.json` went from **551** rows (at `2f33756`) to **571**: 22 added, and 2 removed
  with the control they deleted (`teaching-write-one-link` and `teaching-write-checks-before-truncate`, both
  in `overwrite`). `exempt.json` is unchanged at 35 entries: the `unsigned` exemption was added, then
  removed by the re-ruling. `rows.lock` matches. Fourteen rows came from §1, eight from §5's fixes.
- **Every new or regenerated row is red by assertion** in a local `--row` run:
  - `cage-deleted-name`, `cage-held-dev-ino`, `cage-descriptor-recheck` and `cage-backslash-drive`;
  - the five `replace-*` rows;
  - `approval-visible-classes`, `approval-visible-backslash`, `approval-visible-blanks` and
    `approval-visible-mixed-script`;
  - `provenance-unknown-key` and `provenance-unsigned`, 2 of 2 each: the new test and tour step 3;
  - `teaching-replace-never-creates`, `teaching-replace-through-cage-replace`,
    `teaching-publish-through-cage-replace`, `teaching-write-serialised` (4 of 4) and
    `teaching-publish-binds-text`.
- **Every stub applies:** 571 of 571 pass `git apply --check`, on the final tree.
- **The full job runs on CI** for every push (section 9).
- **Locally:**
  - `npm test` is green on the final tree (`abf28dd`): 21, 1,399, 69 and 8 tests, 0 failed.
  - `npm run lint`, `npm run typecheck` and `node scripts/deletion-coverage.mjs` all pass.
  - `npm run tour`: 12 of 12, nothing left behind, step titles unchanged.
- **`pins/` is unchanged:** `git diff 2f33756 -- pins` is empty, and the drift test passes.

| Tool | `2f33756` (first 24 hex digits) | Now |
|---|---|---|
| `notes.append` | `63d3668ba2a36738d71d7c1d` | unchanged |
| `notes.publish` | `938e314bf2f0ba7130e520ef` | unchanged |
| `notes.read` | `8d8cfa77e141f0dec1c96a23` | unchanged |
| `notes.replace` | `bacd71ea3c985f31d46914c7` | unchanged |

## 5. Stated limits added

- **CNT-3:** on Windows no post-open descriptor check runs (there is no `/proc`). Other platforms are
  neither measured nor claimed.
- **CNT-7:** after the rename, the check is detection, not prevention.
- **CNT-9:**
  - a directory component swapped for a symlink between the check and the rename is followed, then
    detected, never prevented. The edition OS cage closes it (a `renameat2` on a descriptor, or `openat2`
    `RESOLVE_BENEATH`);
  - a crash leaves a `.clearseal-replace-*` file;
  - a second process can make a replace record a refusal although its bytes were whole (D1);
  - on Windows a rename over a file another handle holds open fails (`EPERM`), and the directory is not
    synced;
  - durability is only what the platform's `fsync` gives.
- **CNT-1:** a file whose real name ends in ` (deleted)` is refused too.
- **CNT-9, added by §5:**
  - a landed file moved back to the path evades CNT-7;
  - a temporary file created outside a root by a swap before its own open stays there;
  - readers are refused during a concurrent replace: 12–16% under a tight loop.
- **CNT-10:** a replaced file's owner, ACLs and extended attributes are not kept, and on Windows no
  permission bits are copied.
- **APR-32:** a whole-script confusable is not marked; UTS #39 is not attempted (D2). Japanese and Korean
  words that mix scripts are marked.
- **The edition's README:**
  - `notes.replace`'s check-then-replace race: a note removed from outside the edition between the check
    and the rename is created again;
  - the limits above, in the edition's words.
- **Closed, and moved there:** D2 (a hard link removed after the open) and the torn copy.

## 6. Adversarial pass (two fresh subagents that wrote none of it; loopback only; no filesystem filled)

The core reviewer took the core diff at `b7c34cf`. The edition reviewer took §1.6 at `8bf18f4`. Each worked
with running probes in the session scratchpad. **A process slip, mine.** I applied the core reviewer's fixes
in the shared checkout while the edition reviewer was still reading it. The edition reviewer saw the tree
move and re-ran every probe on an archive of `8bf18f4`, and every row on a clean clone, so its results
stand.

**Nothing found lets a caller write outside a root.** Every finding is fixed or stated:

| # | Severity | Finding | Outcome |
|---|---|---|---|
| C1 | Medium | `replace` overwrote a file that `open("w")` cannot write (a rename needs only the directory's permission), and reset the file's mode, so a 0600 note came out 0664. The edition reviewer found the same at the tool level (E1): a regression from the in-place write, which refused with `EACCES` | **fixed:** CNT-10. An existing file must pass `access(W_OK)`, and its permission bits are copied to the temporary file before the rename. Rows `replace-refuses-unwritable` and `replace-keeps-mode`. Stated: owner, ACLs and extended attributes are not kept |
| C2 | Medium | APR-32 ignored the compatibility forms of letters whose script is Common: mathematical, fullwidth and letterlike `a`, `p`, `l`, `K`, Roman numerals, `µ` (1,006 code points) | **fixed:** any letter or digit that NFKC changes is escaped. Row `approval-visible-compat` |
| C3 | Medium | Private-use and unassigned code points split a word silently and were shown raw. An escaped blank also split a word, so a borrowed letter beside it stayed raw | **fixed:** `Co` and `Cn` are escaped, and a word now runs across every code point the helper escapes. Rows `approval-visible-unassigned` and `approval-visible-word-joins` |
| C4 | Medium (needs a racer) | CNT-6 did not tie the temporary file's *name* to its descriptor. A racer could rename the temp away inside the root and put an outside file's hard link at its name; the rename then moved the outside link over the note | **fixed:** the temp's name must still name its descriptor before the rename. Row `replace-temp-named`. `replace-temp-checked` now names the test only its own check refuses (the temp's directory moved out of the root) |
| C5 | Low (racer) | CNT-7 could be evaded by hard-linking the landed file back at the path after a directory swap | **fixed:** the file written must have exactly one name after the rename. Row `replace-landed-one-name`. Stated in CNT-9: a racer who *moves* the file back still evades it |
| C6 | Low | A rejected `close()` skipped the temp's removal. A temp created outside a root, by a swap just before its own open, stays | **fixed:** the first (row `replace-removes-temp`, which now names both tests). **Stated:** the second, in CNT-9 and the README |
| C7 | Low | The ` (deleted)` rule refuses a file whose real name ends in ` (deleted)` | **stated** in CNT-1. The WO mandates the rule |
| C8 | Low, pre-existing | Backslash look-alikes (U+FF3C, U+FE68, U+2216, U+29F5, U+29F9, U+2572) could forge an APR-29 escape | **fixed:** they are escaped. Row `approval-visible-backslash-alikes` |
| C9 | Info | Readers refused during a concurrent `replace`: 12–16% of `open("r")` in a tight loop of 2,000 replaces (8–10% with the cage of `2f33756`). "A narrow window" understated it | **stated** with the numbers, in `containment/RULES.md` |
| E2 | Medium (claim) | The edition's README said a reader sees the old note or the new one. A concurrent `notes.replace` makes `notes.read` and `notes.publish` refuse as containment escapes, and a refused publish's grant is spent. Measured: 9.5% of reads and 14.7% of publishes with `notes.replace` running continuously; at most 0.2% with one replace per round | **stated** in the README with the numbers. Holding the note's path in `notes.read` (`read_only`) and `notes.publish` too is **the architect's call** |
| E3 | Low | `notes.publish` refused a note replaced mid-publish (`nlink` 0) as "has more than one link" | **fixed:** its own reason. The decision (`nlink !== 1`) is unchanged, so this is no new control and has no row. `teaching-publish-source-one-link`'s stub was regenerated for the moved line |
| E4 | Low (claim) | "A publish never writes a copy the note no longer holds" overclaimed: the lock holds the copy, not the note | **fixed:** reworded to what the test proves (a publish that compared earlier never overwrites a later one's copy) in the code, the README, the test's name and the row |
| E5 | Low | The D2 test cannot fail for D2's claim: it stays green when an in-place write is put back | **fixed:** the README cites the planted-link cases and their rows as D2's proof. The D2 test is cited for the check-then-replace limit it does measure |
| E6 | Low (claim) | The README said only `notes.append` leaves empty files outside a swapped root; all three writing tools can | **fixed** in the README |
| E7 | Info | A handler that never settles holds its path's lock for good. No way to reach it was found | recorded here. Pre-existing |

**What held** (both reviewers, with probes):
- **Plain ASCII is unchanged:** 0 differences over 200,000 random strings.
- **The script list is complete**, and the worst view at the 16,384-byte cap takes 13.9 ms.
- **ZWJ, VS16 and combining marks do not split a word.**
- **`replace` refuses or errors on every bad path:** `..`, a backslash, a drive letter, a relative path,
  NUL, the root itself, `read_only`. It records only `w` and `wx`. A forced name collision gives `EEXIST`.
  ENOSPC on write, sync or rename leaves no temp. A SIGKILL mid-write leaves the old file and one temp.
- **No write through the edition ever changed another name's bytes,** whether the hard link was planted
  or raced.
- **The edition's lock:** 1,000 rounds of 3 replaces and 3 publishes at once gave 0 torn and 0 false
  refusals, and its key map drains to 0.
- **Every row of this WO is red by assertion,** read against its `control` line.

**Also reported, and recorded here rather than fixed:**
- **Not escaped, and unmeasured:** U+303F and U+16FE4. Nothing above U+FFFF was measured for blankness
  (§0 Q3 measured U+0000–U+FFFF only).
- **`provenance-unknown-key` takes about 62 s.** Under its stub, the tour's SIGINT test runs to its timeout
  and leaves an empty `clearseal-tour-sigint-*` directory in `TMPDIR`. This is the deletion job's cost,
  not a control's.
- **Three stubs had hunk headers about 47 lines off** (`cage-deleted-name`, `cage-held-dev-ino`,
  `cage-descriptor-recheck`). `git apply` tolerates the offset, and all three are red.

**Found after both passes, by the final review, and fixed:**
- **CNT-10 set the copied mode only after writing the bytes,** so a crash left a temporary file at the
  default mode. It also copied setuid, setgid and sticky bits. The mode is now set before any byte is
  written, and is the read, write and execute bits only.
- **The word-joining fix (C3) also joined words across a backslash.** The approver's view of a call is
  JSON, so `данные\nworld` read as one mixed word, and the Cyrillic was escaped. The backslash no longer
  joins (a test in `view.test.ts`).
- **Plain ASCII was re-checked on the final helper:** 0 differences from `2f33756`, over every ASCII code
  point and 200,000 random strings.

**These post-pass fixes were not re-attacked.** They are covered by their rows and suites, but no third
adversarial pass was run on them.

**Not tested:**
- bind mounts and overlayfs (unprivileged user namespaces are denied on the build host);
- a sticky directory or a second owner;
- real font rendering beyond §0 Q3's measurement;
- on Windows, the core reviewer only read the code. CI runs the tests there.

## 7. Reduction pass (a fresh subagent; diff-sized; each removal tested alone, then together)

**Removed (3 net lines):**
- **the cage's default `rename` effect.** It was stated twice: `replace` already falls back to Node's rename.
- **`replace`'s unreachable `normalized === undefined` branch.** `#admit` throws first, and the line now
  reads as `open`'s does.

Two stubs (`replace-admits-as-open` and `replace-refuses-unwritable`) were regenerated for the moved
context. All 21 rows whose stubs touch `cage.ts` are red after it.

**Kept, with the reason:**
- **the `serialised` lock.** No torn copies without it, but 63 false refusals in 3,000 publish rounds,
  2,839 in 6,000 concurrent replaces, and the stale-copy test goes red;
- **every check in `replace`.** Each has its own row, several are the WO's own steps, and no two are the
  same check;
- **`#admit`**, so `replace` is judged by `open`'s code (§2);
- **`#heldInside`'s three checks**, one row each;
- **the view's ASCII fast paths.** The verdict is the same without them, but every ASCII digit would then
  run about 160 regex tests;
- **the backslash look-alikes in `INVISIBLE`.** They are not letters or digits, so NFKC does not cover them;
- **`create` in `write.ts`**, which `notes.append` uses;
- **the platform probe `replace-platform.test.ts`.** About five of its raw-fs tests repeat guarantees that
  `replace.test.ts` asserts through the cage, but its `REPLACE-MEASURE` lines are §0 Q1's evidence on each
  platform. Whether to drop it now that FEEDBACK holds the numbers is **the architect's call**.

**Prose findings, left to the owner:** three facts are stated in two or three places (the lock's rationale,
the two-process measurement and the reader-refusal rate): the edition README, `containment/RULES.md` and
here.

## 8. Found here, belonging elsewhere

- **The `/tmp/clearseal-audit-*` directories.** The core's `test/audit/keys.ts` leaves them behind after
  test runs. It is test litter, not a fixture this WO's §1.5 governs (§1.5 is about files that *read* a
  shared path). It is a backlog item.
- **Architecture §10's `-2005` row** (2026-12-06) still describes the `r+`/`nlink` discipline. It is a dated
  record and was left as history; the architect may want to annotate it.

## 9. CI

**The last commit with code or rows is `3f0c1ae`, and its CI is green.** It adds the `provenance-unsigned`
row. Every commit after it changes `FEEDBACK.md` only.
- **`ci` on push (47711154098) and on PR #122 (47711159189):**
  - `test (ubuntu-latest)` and `test (windows-latest)`, each running `npm run check`;
  - the leak gate, `audit`, `sbom` and `dev-as-walkthrough`;
  - **the control-deletion job: 571 rows over 22 shards, every stub turning its named tests red by
    assertion.**
- **`provenance` (47711159275).**

The Windows runner measured every `REPLACE-MEASURE` line §0 Q1 quotes, ran the post-open and `replace`
tests, and ran the edition's rewritten hard-link tests. The earlier heads `499a16a` and `82eb9aa` were also
green on every run.

## 10. CSR-WO-2013a: the fix round (the external red team's R1–R9; D1, D2 and D4 ruled)

On top of `d50a948`, after a merge commit of live `main` (`ea0895a`, PR #124 and docs PR #123; no rebase).
`docs/architecture.md` merged cleanly, with `main` as the base. `FEEDBACK.md` conflicted: this PR's own
FEEDBACK was kept, and this section added; `-2014` part A's FEEDBACK stays in PR #124 and on `main`'s
history. **The architect may read "keep main as the base" otherwise for this file; say so and it moves.**
Each item is its own commit. Measured on Node v24.21.0 on the build host (Linux, x86_64), 2026-12-07, and on
CI (ubuntu and windows) where named.

**Decision-needed, at the top:**
- **R1's shape is not the WO's (decision-needed: yes).** There is no listener page. The approval listener
  answers `application/json`, so the WO's style sheet route does not exist. The WO's condition ("escape R and
  AL when the text also holds a digit or a left-to-right letter") was measured and does not close R1:
  - a field is not a line. In the listener's JSON, `["`U+05D0`","12"]` (a window's tools: two fields,
    neither holding both) is drawn as `["12","`U+05D0`"]` by GNU FriBidi 1.0.16;
  - AN digits reorder with no letter at all: `pay` U+0661 U+0662 U+0663 `-` U+0664 U+0665 U+0666 swaps the
    two numbers;
  - a renderer on an older Unicode draws a newly assigned code point with its block's default class. U+FBC3,
    class ON in Unicode 17, is AL to FriBidi's Unicode 16 tables, and reorders.
  - **Built instead (APR-33):** every code point of class R, AL or AN, and every code point in a block whose
    default class is R or AL, is escaped wherever it stands. That is 7 ranges from the UCD 17.0.0. With none
    raw, every code point of a line has one level, so every path is drawn in logical order (the evidence is
    below).
  - **The cost:** Hebrew, Arabic and the other right-to-left scripts are shown entirely as escapes, even a
    field of Hebrew alone. Recommendation: keep it; the WO's flag-and-stop names "R1 cannot be shown closed
    on a path", and the conditional shape cannot be.
- **R2 and R3's letter look-alikes (decision-needed: yes).** `confusables.txt` gives ordinary letters and
  marks as look-alikes of `/`, `:` and the backslash: Katakana U+30CE, the Devanagari visarga U+0903, CJK
  U+4E36 and U+4E3F, Coptic U+2CC6 and U+2CC7. Escaping them everywhere would mark common Japanese and Hindi,
  against D2's purpose. **Built:** a look-alike that is punctuation or a symbol is escaped wherever it
  stands. One that is a letter or mark is escaped unless another code point of its word shares one of its
  scripts: `"a"`U+30CE`"b"` is escaped, and U+30CE U+30FC U+30C8 is shown as written. Recommendation: keep it.
- **R4's cost, stated (decision-needed: no).** Digits count as Latin, as the WO says, so Han beside more
  digits is marked: `2025`U+5E74`12`U+6708 marks both Han letters. It is in APR-32 as a stated cost. The same
  rule decides `東京x1`: the word is still flagged, but its Han letters are escaped and the `x` is not (the
  adversarial pass, 4). Nothing is hidden: the escapes show that the word mixes scripts.
- **Structure look-alikes that `confusables.txt` does not list (decision-needed: yes).** The adversarial pass
  forged a second key with quotes and a colon the file does not give: `{"to":"mallory`U+301E`, `U+301D`to`
  U+301E U+2982` `U+301D`alice"}` passes `visible()` unchanged. Others: U+275D, U+275E, U+1F676–U+1F678;
  brackets U+2983, U+2984, U+2045, U+2046, U+27E6, U+27E7, U+298B, U+298C; U+0375 and U+2E41 for `,`; U+30FD
  for the backslash; and the combining marks U+030B, U+030E and U+0338 standing on a space. The WO's list is
  `confusables.txt`, so they are **not built**. A rule that would close them without a list is to escape every
  non-ASCII opening, closing and quotation mark (`Ps`, `Pe`, `Pi`, `Pf`) and every combining mark that starts
  a word. Its cost is ordinary CJK brackets such as U+300C and U+300D. Recommendation: a follow-up item.

### 10.1 The findings

| Finding | What | Built | Red-proof (test) | Row |
|---|---|---|---|---|
| R1 (Medium) | One right-to-left letter reorders what follows | **fixed**, in a different shape (above): APR-33 | the red team's case, AN digits and a Hebrew word alone escaped; every code point in the 7 ranges escaped; on the listener (by link, delegated), in the stderr line (a call and a window) and the webhook body, no right-to-left code point raw (`view.test.ts`) | `approval-visible-rtl` |
| R2 | JSON-structure look-alikes forge a second key | **fixed:** NFKC test widened to `P` and `S`; the look-alikes of `"` `:` `,` `{` `}` `[` `]` `/` from `confusables.txt` 18.0.0 (91 code points, with U+2024) as data in `visible.ts` (APR-34) | fullwidth `!` `+` `$` `@`, U+2025, U+FE52, U+2122 escaped; each look-alike the WO names escaped between quotes; a forged second key shown with each forged mark escaped; letter look-alikes alone and inside a word | `approval-visible-compat-punct`, `approval-visible-structure-alikes` |
| R3 | Backslash look-alikes | **fixed:** all 14 in `confusables.txt`, with U+20E5, U+1F67C, U+1F67D (APR-34). Six were already in `INVISIBLE` (`-2013` adversarial 8) and stay there only, so `-2013`'s row is still red by its own control | each one the WO names escaped before `u{0430}`; U+20E5 on a letter | `approval-visible-backslash-confusables` |
| R4 | A lone foreign letter beside digits | **fixed:** an ASCII digit counts as Latin in the tally and is never marked (APR-32). `rm -`U+0441 (a letter alone in its word) is a stated limit | `1`U+041E`0` and U+0430`1` mark the Cyrillic letter; a Cyrillic word ending in `1` marks nothing | `approval-visible-digit-latin` |
| D2 (ruled) | Japanese and Korean marked | **built:** UTS #39 §5.1's augmented sets (Jpan, Kore, Hanb), this table only; tied scripts held by the same code points count as one | `東京タワー`, Korean Hangul with Han, Han with Bopomofo, `第1回` shown as written; a Latin letter inside each still marked (the WO's flag-and-stop: not hit) | `approval-visible-augmented-sets` |
| R5 | `open(w)` truncates a ` (deleted)` leaf before the post-open refusal | **fixed:** on Linux `#admit` refuses it before any open, with or without a trailing slash (CNT-1) | `open` in `r` and `w`, and `w` with a trailing slash, refused with no open made, nothing truncated; `replace` refused, nothing created (`post-open.test.ts`) | `cage-deleted-leaf-admit` |
| R6 | `replace.test.ts` fails as root | **fixed:** as uid 0 it asserts root's behaviour (replaced, bits kept); never skips | the old test fails and the new one passes 22 of 22, both run as uid 0 in a capped rootless container | test-only; no control |
| R7 | A single-file root refused late, naming the temporary file | **fixed:** `replace` refuses at the start, naming `path`, when `path`'s directory is outside every root (CNT-9) | a root that is the note itself: refused naming the note, no temporary file opened (`replace.test.ts`) | `replace-dir-inside-root` |
| R8 | The cleanup unlinks by a name that may resolve outside | **fixed:** where the name's directory resolves is checked first. Outside every root, the temporary file is left where it lies. A link planted at the name is removed as a link (CNT-8; CNT-9 states the race left) | the directory moved outside and linked back: refused, and the temporary file is still there (the CNT-6 test, one assertion added by the reduction pass) | `replace-cleanup-inside-root` |
| R9 (Info) | The SIGINT test leaves its directory under the provenance stubs | **fixed:** every wait ends when the tour exits without the line, or at a 45 s deadline, so its `finally` runs | under `provenance-unsigned` and `provenance-unknown-key`: no directory left (it was left before), and the row runs in 3.9 s, not 62.6 s | test-only |
| D1 (ruled) | CNT-7 strict | **kept strict;** the measured rate is CNT-7's stated cost | Linux, two processes on one path: 244 refusals in 1,200 replaces (87, 83 and 74 in 400). Windows shows the race as a failed rename (`EPERM`, 243 of 400 at `d50a948`), never a CNT-7 refusal | none (a cost) |
| D4 (ruled) | read and publish during a replace | **built:** `notes.read` and `notes.publish` hold the note's path; publish takes its two paths in sorted order. The README states the cross-process limit | `note-lock.test.ts`: the gates force a rename into the read's and the publish's open; with the lock neither is refused | `teaching-read-holds-note`, `teaching-publish-holds-note` |

### 10.2 R1: the rendering evidence

GNU FriBidi 1.0.16 (UAX #9, its Unicode tables at 16.0), called through `fribidi_log2vis`, with the paragraph
direction set to LTR and to automatic. "Logical" means the displayed string equals the logical one.

**Each path's real output** (the listener's response by link and to a delegated approver, a window's
array of escaped fields, the stderr line for a call and for a window, and the webhook body). The inputs were
the red team's case, an Arabic letter beside digits, Arabic-Indic digits alone, a Hebrew word alone, a
Hebrew word then digits, and a JSON object of Hebrew keys and values:

| Path | Before (`a02fe37`), LTR / auto | After, LTR / auto |
|---|---|---|
| listener, by link | 0 of 6 logical | 6 of 6 |
| listener, delegated | 3 of 6 | 6 of 6 |
| listener, an array of escaped fields | 0 of 6 | 6 of 6 |
| stderr line (call and window) | 2 of 12 | 12 of 12 |
| webhook body | 1 of 6 | 6 of 6 |

**Exhaustively:** every code point that `visible()` leaves raw (151,667 of them), each placed in
`[approval] a 1 X 2 - 3 asks to run … 12 - 34`, is drawn in logical order; so are 100,000 random strings of
up to 16 code points (weighted toward the right-to-left blocks, digits and marks), each in a JSON object
beside digits. A first run of the table with only the explicit R, AL and AN entries left 80 of 20,000
random strings reordered: they held U+FBC3–U+FBD2 or U+FD90–U+FD91, which is why the blocks are included.
The tests assert the property (no right-to-left code point raw on any path), not FriBidi, which neither CI
platform need carry.

### 10.3 D4: the re-run

- **The teaching measurement, one process,** `notes.replace` running continuously against one note while
  20,000 reads and 20,000 publishes of it run, each call through its own core cage:
  - **with the lock: 0 reads and 0 publishes refused,** over 20,001 replaces, none torn;
  - without it (the two source files at the commit before): 2,940 reads (14.7%) and 2,923 publishes (14.6%)
    refused.
- **The F1 test, 3,000 rounds** (`one-writer.test.ts` with `ROUNDS` raised from 400, not committed), on a
  real node over HTTP: **0 hybrids.** Every note was exactly one text, and every copy was exactly an
  approved text that was published. Both publishes ran in 1,540 rounds, and all 6,000 concurrent replaces
  were reported replaced: 0 refusals.

### 10.4 Rows, stubs and pins

- **Rows: 571 → 582.** Eleven added: `cage-deleted-leaf-admit`, `replace-dir-inside-root`,
  `replace-cleanup-inside-root`, `teaching-read-holds-note`, `teaching-publish-holds-note`,
  `approval-visible-rtl`, `-compat-punct`, `-structure-alikes`, `-backslash-confusables`, `-digit-latin` and
  `-augmented-sets`. None removed. `exempt.json` is unchanged at 35, and `rows.lock` matches.
- **Every new row is red by assertion** in a local `--row` run. So is every row whose stub or tests this round
  touched: every `approval-visible-*`, `replace-*` and `cage-*` row, `read-only-mode`,
  `teaching-write-serialised`, the four `teaching-publish-*` rows and both provenance rows.
- **Five existing stubs regenerated with the same edits,** because a new line sits in their context:
  `replace-admits-as-open`, `replace-refuses-unwritable` and `replace-removes-temp` (R7's and R8's lines),
  and `approval-visible-compat` and `approval-visible-mixed-script` (the one `visible()` line that now has
  R1's and R2's tests). All five are `-2013`'s own. The checks of R5 and R8, and publish's body, were placed
  so that every older stub applies unchanged. `replace-admits-as-open`'s `control` text now names R7's
  check as a second layer.
- **Every stub applies:** 582 of 582 pass `git apply --check` on the final tree.
- **Pinned hashes are unchanged.** `git diff 2f33756 -- pins` is empty, and the drift test passes.
  `visible()` is still one function. There is no new runtime dependency.
- **Data in the source, never fetched:** the UCD 17.0.0 `DerivedBidiClass.txt` (dated 2025-07-24) and UTS #39
  `confusables.txt` 18.0.0 (dated 2026-08-06), each named in `visible.ts` by version, date and a 16-digit
  SHA-256 prefix. The full digest is refused by the leak gate's long-hex rule, and the branch's history was
  rewritten before its first push so that no commit carries it.

### 10.5 Gates

- **Locally, on the final tree:** `npm run typecheck`, `npm run lint` and `npm run build` pass. `npm test`
  passes: 21, 1,418, 69 and 8 tests, 0 failed. `npm run tour` passes: 12 of 12, nothing left behind.
  `deletion-coverage` passes, and so does the leak gate (`--self-test`, `--tree`, `--history`).
- **Plain ASCII is byte for byte unchanged** (the existing test, unchanged).
- **The worst 16 KB view takes 17.9 ms here, measured cold.** CI's loaded runner took 204.6 ms at `722287f`,
  which failed the 200 ms test on one shard's baseline (36 ms here then). So `scriptsOf` is now remembered per
  code point: a pure function of it, at most 65,536 entries. The test measures each input on its first run,
  built of code points no earlier view has seen, since a caller can keep that memory cold (the adversarial
  pass, 8).
- **Reduction pass (diff): −53 lines net · 2 duplicates removed · 0 dead paths removed · 1 protected kept ·
  0 findings below.** R8's test copied the setup of the CNT-6 test it now shares. Three notifier tests each
  inlined the same stderr and webhook capture. Kept: `view.test.ts`'s own copy of the right-to-left table,
  the oracle the helper's table is tested against.

### 10.6 Adversarial pass (a fresh subagent that wrote none of it; loopback only; the tree not touched)

It found no reordering on any path, no ASCII change, no deadlock and no unlink outside a root. Its
findings:

| # | Severity | Finding | Done |
|---|---|---|---|
| 1 | Medium, a regression of this round | D2's groups let Bopomofo or Hangul vouch for a Han look-alike, and Han for a Katakana one: U+4E36 U+3129 `{0041}`, U+30CE U+6771 and U+4E3F U+D55C were raw | **fixed:** look-alikes are judged by plain `Script_Extensions`. Each case is in the look-alike test, named by `approval-visible-structure-alikes` |
| 2 | Medium, outside the WO's list | Structure look-alikes that `confusables.txt` does not give | **not built; decision-needed** (top of this section) |
| 3 | Low, not a regression | Two look-alikes vouched for each other: U+30CE U+30CE, U+4E36 U+4E36, U+0903 U+0903 | **fixed:** only a code point that is not itself listed vouches. Tested beside 1 |
| 4 | Low | `東京x1` escapes the Han, not the `x` | **stated** (R4's rule; top of this section) |
| 5 | Low | The cleanup left a link that an attacker planted at the temporary file's name, because `resolveReal` followed it | **fixed:** the cleanup resolves the name's directory; unlink never follows a link. Test added (it fails on the code before) |
| 6 | Info | A trailing slash skipped R5's check, and `replace` then threw a raw `ENOTDIR` | **fixed:** trailing slashes are ignored by the check. Added to R5's test (which fails on the code before) |
| 7 | Info | Since R2, U+FF3C and U+FE68 are also escaped as compatibility forms, so `approval-visible-backslash-alikes` goes red at its third case. The regenerated `approval-visible-compat` stub deletes the widened test too | **stated;** the compat row's `control` text now says so. Both rows are red |
| 8 | Low | The timing test measured a warm cache | **fixed:** cold inputs, first run (above) |

**What held:**
- every R, AL and AN code point, and every block default, is in the table;
- 1,611 code points that FriBidi knows as R, AL, AN, an embedding or an isolate are all escaped;
- listener lines built from right-to-left controls, U+FBC3, U+10EC2, U+0890 and flags do not reorder;
- only fields the node itself writes skip `visible()`;
- ASCII is unchanged over 300,000 random strings;
- every new row, and every older row the round touched, is red;
- the lock held: 1,500 concurrent rounds and 2,000 rounds with crossed roots, with no refusal and no hang.


### 10.7 CI

**The round's last commit with code or rows is `187154f`, and CI is green on `5d61436`,** which adds only
FEEDBACK. Every commit after it changes `FEEDBACK.md` only.
- **`ci` on push (47729267138) and on PR #122 (47729272116):** 31 jobs each, all green:
  - `test (ubuntu-latest)` and `test (windows-latest)`, each running `npm run check`;
  - the leak gate, `audit`, `sbom` and `dev-as-walkthrough`;
  - **the control-deletion job: 582 rows over 22 shards, every stub turning its named tests red by
    assertion.**
- **`provenance` (47729272124)** is green.
- **The intermediate head `722287f` failed on one shard's baseline only.** Its timing test took 204.6 ms on a
  loaded runner. Every other job of both runs was green there, Windows included. Section 10.5 gives the fix.

## 11. CSR-WO-2013b: the quote and bracket net, named quotes, the remainder, marks with no base, and EPERM

Built on `bc3d58e`, from the architect's comment on PR #122 (the review of `-2013a` and the five items),
after `bc3d58e`'s CI had finished green. One commit per item. Measured on the build host (Node v24.21.0,
Linux), 2026-12-07, and on CI where named.

**Decision-needed, at the top: the forged-key class is not shown closed. The ruling's stop condition is hit,
so nothing past the five items is built.**
- **What is closed.** The five items are built and red-proofed. `-2013a`'s forged key (U+301D, U+301E,
  U+2982), with U+2983 and U+275E added, is shown with every forged mark escaped on the listener (by link and
  delegated), on the stderr line (a call and a window) and in the webhook body.
- **What the fresh adversarial retry still forged** (at `0f2596a`; each reproduced here, and each passes
  `visible()` unchanged). It rendered with Pillow and HarfBuzz in DejaVu Sans and DejaVu Sans Mono. Nothing
  was measured in a real terminal or browser.
  1. **A mark on a base the font cannot anchor it to.** U+030E (`Mn`) after an escaped letter, after a digit,
     or on the modifier letter U+02CC. DejaVu Sans Mono draws it in the next cell as a single-cell `"`:
     `…#Ok\u{0430}`U+030E` , `U+02CC U+030E` dry_run1`U+030E` : true` reads as `…\u{0430}", ˌ"dry_run1": true`.
     It reached the real listener as raw bytes. In the raw response it forges top-level fields beside
     `humanOnly`. APR-35 as built kept a mark on an escaped letter raw on purpose (a `-2013` test expects
     it); it now states this as not closed.
  2. **U+02B9 U+0315** (and similar modifier letter + mark pairs). They draw a `″` in proportional DejaVu
     Sans; in monospace they gain nothing over ASCII `''`.
  3. **Canadian Syllabics U+1426 and U+1425.** They are near-identical to `"` in DejaVu Sans, and raw when no
     Latin letter shares their word: `/srv/data/`U+1426`, `U+1426`/srv/tmp/` shows one string as two. This
     is APR-32's stated limit (a lone foreign letter alone in its word), now forging a boundary.
  4. **U+2340 APL backslash bar** as the backslash of a forged `\u{0022}` (weak to moderate in monospace).
  5. **Unbounded mark stacks** (60 × U+0332 on one letter). They could draw over neighbouring rows (not
     rendered).
  6. **U+226B and U+22D9** as the purpose's closing `»` on the stderr line (low; the real `»` still ends it).
- **Why another round of lists would not converge.** Findings 1 and 2 depend on the font. A rule can say
  which code points are raw, but which raw sequences draw a `"` changes with the face, the shaper and the
  renderer. **The question for the architect is what "closed" means.** A gate can sweep a property over every
  code point without a font, as item 1's test does. Rendering can only support it, never be the gate.
- **Options, with their costs.** None is built.
  - **(a) Marks:** escape a combining mark whose base is escaped, is a digit, or is a letter with no script
    (Common or Inherited, such as U+02B0–U+02FF and U+A700–U+A71F). This closes findings 1 and 2 as
    reproduced. Cost: rare IPA with diacritics on modifier letters, a bare keycap digit (`1`, U+20E3), and
    one `-2013` test expectation (`\u{0430}` then a raw U+0301). It is not complete: a font with no anchor for
    some other script's letters drifts the same way.
  - **(b) Lists:** add U+1425, U+1426, U+2340, U+226B and U+22D9 to the remainder list. The two syllabics go
    through the look-alike rule, so Cree words stay as written. Cost about nil.
  - **(c) Mark stacks:** escape the marks past about four on one base. Cost: rare deep stacks, such as Tibetan.
  - **(d) Residual:** whatever the architect does not order is a stated limit in APR-32 and APR-35, named
    for the red team.
  - **Recommendation:** (a), (b) and (c), then (d) for the font-dependent rest, with "closed" defined as the
    font-free property plus these reproductions.
- **Three readings of my own, for review.**
  - **U+2982 is in the remainder list,** although the comment names only U+0375, U+2E41 and U+30FD. It is
    in FEEDBACK §10, items 1 and 2 do not catch it, and it is the colon of the red-proof's forged key.
  - **Item 5 applies on every platform, not only Windows.** A rename refused with `EPERM` is the cage's
    refusal on Linux too (a sticky directory, an immutable file).
  - **`-2012`'s L-4 row now deletes both deciders.** Item 1 escapes the delimiter's look-alike brackets
    before `delimited` does. So that row's stub, as the deletion README requires, now also removes item 1:
    two hunks, `touches` widened. `-2012`'s delimiter test expects the view's escape spelling (`\u{00BB}`,
    not `\u{BB}`), equally strict.

### 11.1 The five items

| Item | Built | Red-proof (`view.test.ts`, `replace.test.ts`) | Row |
|---|---|---|---|
| 1 | Every non-ASCII `Ps`, `Pe`, `Pi` and `Pf` code point escaped wherever it stands (APR-34) | 16 brackets and quotes on no list, escaped between quotes; every such code point this Node knows escaped; the path test (U+2983) | `approval-visible-quote-bracket` |
| 2 | Every non-ASCII code point whose UCD 17.0.0 name contains `QUOTATION MARK`: 29, a fixed list (`UnicodeData.txt`, published 2025-08-16, SHA-256 prefix named) | the `So` ornaments U+275B–U+2760 and U+1F676–U+1F678, alone and between quotes; the path test (U+275E) | `approval-visible-quotation-names` |
| 3 | The remainder: U+0375, U+2E41, U+2982 and U+30FD, each with its source; U+30FD through the look-alike rule | each escaped between quotes; U+30FD before `∪{0022}` escaped, after Katakana shown as written; the path test (U+2982) | `approval-visible-remainder-alikes` |
| 4 | A combining mark (`Mn`, `Me`) that starts a word or follows anything but a letter, a digit, a spacing mark or a based mark, escaped (APR-35) | U+030B and U+030E after a space, U+0338 after `/`, two bare marks escaped; Latin, Devanagari and keycap-digit sequences as written | `approval-visible-baseless-mark` |
| 5 | A rename refused with `EPERM` is the cage's refusal naming `path` (CNT-7) | the rename seam failing with `EPERM`: a `ContainmentRefusal` naming the path, heard by the audit seam, the note whole, no temporary file left | `replace-eperm-refused` |

**The forged key on each path** (the test "2013b: the forged key …", against U+301D, U+301E, U+2982, U+2983 and
U+275E): the listener's view by link and to a delegated approver carries every mark as `\u{XXXX}`, with none raw
in the response bytes. So do the stderr line for a call and for a window purpose, and the webhook body.

**The Windows `EPERM` answer.** Before `-2013b`, a caller of `replace` saw a raw `EPERM` error. CI's Windows
runner at `d50a948`: 300 replaces under a concurrent reader gave 151 replaced and 149 `EPERM`. No temporary
file was left (CNT-8), and the note was never torn (the reader saw 0 torn reads in 6,504). Since `-2013b` the
caller sees the cage's refusal naming `path`, and the old file is whole with no temporary file left. The
Windows test now asserts that every non-replaced outcome is `refused`; section 11.4 quotes its CI line. CNT-7
states it.

### 11.2 Rows, stubs and pins

- **Rows: 582 → 587,** the five above. `rows.lock` matches, and `exempt.json` is unchanged at 35.
- **Every new row is red by assertion** in a local `--row` run. So is every row whose stub or tests this round
  touched: all 18 `approval-visible-*` rows, the four `window-*` purpose rows and the `replace-*` rows.
- **Eight stubs were regenerated with the same edits,** because a new line sits in their context:
  `approval-visible-compat`, `-mixed-script`, `-rtl`, `-structure-alikes` and `-backslash-confusables` (the
  `visible()` line and the named lists), and `replace-lands-where-named`, `replace-temp-checked` and
  `replace-temp-named` (item 5's lines). `window-purpose-lookalikes-escaped` was extended (above).
- **587 of 587 stubs apply.** Pinned hashes are unchanged (`git diff 2f33756 -- pins` is empty). `visible()`
  is one function, and there is no new dependency.

### 11.3 Gates

- **Locally:** typecheck, lint and build pass. `npm test` passes 21, 1,424, 69 and 8 tests, 0 failed.
  `npm run tour` passes 12 of 12. `deletion-coverage` passes, and so does the leak gate (tree and history).
- **Plain ASCII is byte for byte unchanged** (the existing test).
- **The worst cold 16 KB view takes 19.0 ms here.**
- **R1 still holds under FriBidi.** Every one of the 150,024 code points `visible()` leaves raw is drawn in
  logical order beside digits, as are 100,000 random strings and every path's real output.
- **Reduction pass (diff): nothing to remove · 0 duplicates removed · 0 dead paths removed · 1 protected
  kept · 1 finding below.**
  - **Kept and reported:** `delimited`'s bracket list in `notifier.ts` (`-2012` L-4). It is now a duplicate of
    item 1 for every bracket it names. It is unlabelled, but it is deliberate `-2012` work and its row now
    deletes both, so it is left for its owner.
  - **The list overlaps** between item 2 and item 1, and item 2 and `confusables.txt`, are as ruled.

### 11.4 CI

**CI is green on `aa36123`, the round's last commit with code, rows or rules.**
- **`ci` on push (47734197246) and on PR #122 (47734200921):** 31 jobs each, all green: ubuntu and windows
  `npm run check`, the leak gate, `audit`, `sbom`, `dev-as-walkthrough`, and **the control-deletion job: 587
  rows over 22 shards, each red by assertion.**
- **`provenance` (47734200785)** is green.
- **Item 5 measured on the Windows runner:**
  - `cage.replace x300 with a reader: {"replaced":196,"refused":104}; reader 13034 reads, 0 torn`;
  - `two cage writers x200: p {"replaced":61,"refused":139}, q {"replaced":110,"refused":90}; … 0 torn`.

  No raw `EPERM` reached a caller. The test asserts that no temporary file is left.

### 11.5 The architect's ruling on the stop: (a), (b), (c) and (d), built

Ruled on PR #122 after `7dcc343`. **"Closed" means a font-free property of code points.** It is decided by the
view's rules, swept by tests over every code point this Node knows, and each reproduced forgery is kept as a
regression test. Rendering evidence supports the property, but it is not the gate. Whatever depends on a font
beyond the property is a stated limit. My three readings in section 11 were accepted. As ruled, there was no new
adversarial round: the external red team is next.

| Ruling | Built | Red-proof (`view.test.ts`) | Row |
|---|---|---|---|
| (a) | A combining mark is escaped when its base is escaped, is a digit, or is a letter with no script (Common or Inherited). `withoutBase` became `unanchored`, a second pass that reads which code points the view already escapes. `-2013`'s expectation of `\u{0430}` then a raw U+0301 now expects both escaped, as ruled. APR-35 states the cost: keycaps and IPA on modifier letters | retry 1 (U+030E after `\u{0430}`, after a digit, on U+02CC) and retry 2 (U+0315 on U+02B9), each escaped; a bare keycap digit escaped; Latin, Devanagari, Thai and kana with a mark shown as written | `approval-visible-unanchored-mark` |
| (b) | U+1425, U+1426, U+2340, U+226B and U+22D9 join the remainder list, each with its source. The syllabics go through the look-alike rule | retry 3 (U+1426 beside `/`, `,` and a space; U+1425 beside a digit), retry 4 (U+2340 before `u{0022}`) and retry 6 (U+226B, U+22D9), each escaped | `approval-visible-retry-alikes` |
| (c) | The marks past four on one base are escaped; the count starts again at each base. APR-35 states the cost: deep stacks (some Tibetan) | retry 5 (60 × U+0332: four raw, 56 escaped); four marks shown as written; the count restarting on the next letter | `approval-visible-mark-stack` |
| (d) | APR-32 states what "closed" means and the font-dependent residual: a face that draws a raw letter of a script like `"` or the backslash inside a word of that script, or has no anchor for a mark on a letter of a script. APR-35 states the mark part. CSR-WO-2015, the structural view, is named as the work that closes reading structure from glyphs | a sweep over every `Mn` and `Me` code point this Node knows, after a space, a digit, an always-escaped letter (U+05D0) and a letter with no script (U+02B9): none is left raw | (the sweep is named by `approval-visible-unanchored-mark`) |

**Each of the retry's six reproductions is a test.** All six are closed by (a), (b) or (c). What remains is the
residual stated in (d), which no code-point rule can name.

- **Rows: 587 → 590,** the three above, each red by assertion in a local `--row` run. So is every
  `approval-visible-*` row and both `window-*` purpose rows.
- **Six stubs regenerated with the same edits:** `approval-visible-compat`, `-mixed-script` and `-rtl` (the
  `visible()` line now computes `shown` first), `-quotation-names` and `-remainder-alikes` (the list grew),
  and `-baseless-mark` (item 4's "none" now sits in the same set as (a)'s bases). 590 of 590 stubs apply.
- **Gates, locally:** typecheck, lint and build pass. `npm test` passes 21, 1,428, 69 and 8 tests, 0 failed.
  The tour passes 12 of 12. The leak gate is clean on tree and history. Pins are unchanged. Plain ASCII is
  byte for byte unchanged. **The worst cold 16 KB view takes 18.4 ms.** Every one of the 150,019 code points
  left raw, and 100,000 random strings, are still drawn in logical order by FriBidi.
- **Reduction pass (diff): nothing to remove · 0 duplicates · 0 dead paths · 0 protected · 0 findings.**
  `visible.ts` grew by 50 lines net (63 added, 13 removed) for (a) to (c). Item 4's `withoutBase` and ruling
  (a) were built as one pass with one set of bases from the start, rather than two passes.
- **CI is green on `477ebf7`, the ruling's last commit with code, rows or rules.**
  - `ci` on push (47739919296) and on PR #122 (47739924240): 31 jobs each, all green on ubuntu and windows,
    with the control-deletion job's 590 rows red over 22 shards.
  - `provenance` (47739924181) is green.

## 12. CSR-WO-2013c: the external red team's re-test at `2321e97`

The external red team re-tested `2321e97`. It found R1 and R5–R9 closed, R2–R4 closed as worded for single
code points, and a set of new findings (N1–N7 and R5's casefold). The architect disposed of them in a comment
on PR #122. Items 1–6 are built here, one commit each. As ruled, there was no new adversarial round. Measured
on the build host (Node v24.21.0, Linux), 2026-12-07, and on CI where named.

| Item | Finding | Built | Red-proof | Row |
|---|---|---|---|---|
| 1 | N5: window notifications escaped twice | The window book returns the proposal as made alongside its view. The service builds the notification from that raw proposal, so the notifier escapes each field exactly once (APR-19) | a U+202E in the principal and in the purpose reaches stderr and the webhook tool and purpose as `\u{202E}`, never `\u{005C}u{202E}`, never raw (`test/ceiling/escaped-once.test.ts`). On the code before, stderr showed `agent-\u{005C}u{202E}x` | `window-notification-escaped-once` (new) |
| 2 | R5, casefold | The ` (deleted)` check ignores ASCII case (CNT-1) | `x (DELETED)` and `x (Deleted)` refused before any open on `open(w)`, and by `replace`, nothing truncated or created (`post-open.test.ts`, the existing tests extended). They fail on the code before | `cage-deleted-leaf-admit` (its tests extended, its stub regenerated) |
| 3 | N4: the voucher could be a mark or an escaped code point | A letter look-alike is vouched for only by a letter of its word that the view leaves raw. The other rules are computed first (`plain`), and `lookAlikes` reads them (APR-34) | U+30CE with U+3099, U+FF70 before U+30CE, and U+0903 with U+0951 each escaped (with the mark on it, by ruling (a)). U+30CE U+30FC U+30C8 and a Devanagari word with a visarga shown as written | `approval-visible-raw-voucher` (new) |
| 4 | N6: names | U+1425 is FINAL DOUBLE ACUTE and U+1426 is FINAL DOUBLE SHORT VERTICAL STROKES (UCD 17.0.0). U+1420 FINAL GRAVE joins the remainder list, with its source | U+1420 escaped between quotes and beside `/` | named by `approval-visible-remainder-alikes` |
| 5 | N7: an allowed reach recorded before the refusal | `replace`'s directory check runs before `#admit` records the path (CNT-9) | a single-file root: `reached()` is exactly one refusal naming the path. It fails on the code before | `replace-dir-inside-root` (its test tightened, its stub regenerated) |
| 6 | N1, N2, N3: stated | APR-32 states N1 (the pair class: U+2032, U+02BC and U+02C8 doubled, ASCII `''` included; the Lisu whole-key case) and N2 (`1`, U+041E, U+041E unmarked). APR-34 states N3: the remainder list is reproduced cases, not a closed set. Each names CSR-WO-2015 as the structural closure | (stated limits) | (none) |

- **Rows: 590 → 592** (`window-notification-escaped-once`, `approval-visible-raw-voucher`), each red by
  assertion. So is every row whose stub or tests this round touched: all 78 `window-*` rows and all 22
  `approval-visible-*` rows, run one by one on the final tree, and the 15 `replace-*` and `cage-*` rows.
- **Stubs regenerated with the same edits:**
  - four of `-2012`'s window stubs (`window-no-peer-refused`, `window-notification-lifetime`,
    `window-notification-proposer`, `window-rows-proposer`), because item 1's lines sit in their context;
  - `approval-visible-compat`, `-mixed-script`, `-rtl`, `-quote-bracket`, `-quotation-names`,
    `-remainder-alikes` and `-retry-alikes`, and the L-4 stub's `visible.ts` hunk;
  - `replace-admits-as-open`, `replace-dir-inside-root` and `replace-refuses-unwritable`;
  - and `cage-deleted-leaf-admit`.

  592 of 592 stubs apply.
- **Gates, locally:**
  - typecheck, lint and build pass;
  - `npm test` passes 21, 1,431, 69 and 8 tests, 0 failed;
  - the tour passes 12 of 12;
  - `deletion-coverage` and the leak gate (tree and history) pass;
  - pins are unchanged, and plain ASCII is byte for byte unchanged;
  - **the worst cold 16 KB view takes 19.6 ms**;
  - FriBidi still draws all 150,018 raw code points, 100,000 random strings and every path's output in
    logical order.
- **A local slip, recorded:** one full run went red at the leak gate's self-test. That was my shell, not the
  code: it had exported the commit identity (`GIT_AUTHOR_*`, `GIT_COMMITTER_*`), which overrides the identities
  the self-test plants. Rerun without them, the run is green.
- **Reduction pass (diff): nothing to remove · 0 duplicates · 0 dead paths · 0 protected · 0 findings.**
  `delimited`'s duplicate bracket list stays, as ruled.
- **CI is green on `be62604`, the round's last commit with code, rows or rules.**
  - `ci` on push (47751494042) and on PR #122 (47751498678): 31 jobs each, all green on ubuntu and windows,
    with the control-deletion job's 592 rows red over 22 shards.
  - `provenance` (47751498733) is green.
