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
