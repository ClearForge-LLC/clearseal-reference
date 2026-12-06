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
