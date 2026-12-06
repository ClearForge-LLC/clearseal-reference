# FEEDBACK: CSR-WO-2013 (core follow-ups from the teaching edition)

Branch `wo/CSR-WO-2013`, cut from `main` at `2f33756` (the WO's docs merge). Measured on Node v24.21.0 on the
build host (Linux, x86_64), 2026-12-06, and on the CI matrix (ubuntu and windows) where named. Every
commit's author and committer is the project bot's noreply address.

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
  - A reader that opens just as a `replace` lands is therefore refused at worst, never served a part. It is
    refused only in the narrow window in which the file it opened is unlinked before the check runs.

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
  (WIN-15's wildcard) call a layer. **Ruled: exempt as a layer.**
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

## 3. What was built

| Item | What | Rules | Rows |
|---|---|---|---|
| §1.1 | `Cage.replace`. `#admit` is shared with `open`. `CageEffects.rename` is an optional seam. The dispatch facade forwards `replace` | CNT-4…CNT-9 (`containment/RULES.md`, new) | `replace-admits-as-open`, `replace-temp-through-cage`, `replace-temp-checked`, `replace-lands-where-named`, `replace-removes-temp` |
| §1.2 | `#heldInside`: the ` (deleted)` suffix refused, and dev/ino of the descriptor equal to its resolved name's. Linux only | CNT-1…CNT-3 | `cage-deleted-name`, `cage-held-dev-ino`; `cage-descriptor-recheck` regenerated |
| §1.3 | The blank look-alikes escaped; mixed-script words marked | APR-32 (`approval/RULES.md`) | `approval-visible-blanks`, `approval-visible-mixed-script`; two regenerated |
| §1.4 | `unknown-key`: a row asserting the verdict and the audit row, and that nothing is thrown. `unsigned`: exempt as a layer (§2, the operator's ruling) | `provenance/RULES.md`, new section | `provenance-unknown-key`; one `exempt.json` entry |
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

- **Row counts.** `controls.json` went from **551** rows (at `2f33756`) to **562**: 13 added, and 2 removed
  with the control they deleted. `exempt.json` went from 35 to 36 entries. `rows.lock` matches.
- **Every new or regenerated row is red by assertion** in a local `--row` run:
  - `cage-deleted-name`, `cage-held-dev-ino`, `cage-descriptor-recheck` and `cage-backslash-drive`;
  - the five `replace-*` rows;
  - `approval-visible-classes`, `approval-visible-backslash`, `approval-visible-blanks` and
    `approval-visible-mixed-script`;
  - `provenance-unknown-key`, 2 of 2: the new test and tour step 3;
  - `teaching-replace-never-creates`, `teaching-replace-through-cage-replace`,
    `teaching-publish-through-cage-replace`, `teaching-write-serialised` (4 of 4) and
    `teaching-publish-binds-text`.
- **Every stub applies:** 562 of 562 pass `git apply --check`.
- **The full job runs on CI** for every push (section 9).
- **Locally:**
  - `npm test` is green: 1,389 tests before §1.6. The teaching suite after it: 85 of 85.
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
- **APR-32:** a whole-script confusable is not marked; UTS #39 is not attempted (D2).
- **The edition's README:**
  - `notes.replace`'s check-then-replace race: a note removed from outside the edition between the check
    and the rename is created again;
  - the limits above, in the edition's words.
- **Closed, and moved there:** D2 (a hard link removed after the open) and the torn copy.

## 6. Adversarial pass

_In progress._

## 7. Reduction pass

_Not yet run._

## 8. Found here, belonging elsewhere

- **The `/tmp/clearseal-audit-*` directories.** The core's `test/audit/keys.ts` leaves them behind after
  test runs. It is test litter, not a fixture this WO's §1.5 governs (§1.5 is about files that *read* a
  shared path). It is a backlog item.
- **Architecture §10's `-2005` row** (2026-12-06) still describes the `r+`/`nlink` discipline. It is a dated
  record and was left as history; the architect may want to annotate it.
