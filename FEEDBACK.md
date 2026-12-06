# FEEDBACK: CSR-WO-2005 (the teaching edition completes: four tools, the exec fixture, clause annotations, the failure tour)

Branch `wo/CSR-WO-2005`, cut from `main` at `dbc44a8` (the WO's docs merge). Built on Node v24.21.0 on the
build host, 2026-12-06. Every commit's author and committer is the project bot's noreply address. One pull
request, left unmerged.

**Stopped at §7, first bullet** (a core test helper, §4 D1), then **ruled**: the architect's rulings on this
PR's FEEDBACK are built in fix round 1 (§11). D1 is applied; the core's diff is that helper's three lines.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## 1. Promote-or-needs-none on `-2009`'s FEEDBACK: needs none

Its findings and the gate's rulings on them are recorded in architecture §10 (the two 2026-12-04 rows) and
the roadmap by docs PR #114 (`a046c00`).

## 2. Gates

- `npm run check`: typecheck, lint and build green; test 21 (deletion coverage) + **1,336 of 1,339** + 69 + 8 + 5 (`test:subset`) on the
  build host (`-2009` closed at 21 + 1,302 + 69 + 8 + 5). The three failures are D1's, and nothing else fails.
  CI run `47647238399`: ubuntu-latest the same; windows-latest 1,334 of 1,339 (2 skipped by design: the FIFO
  case and the POSIX race measurement; the 3 failures are D1's); the leak gate, the self-test, 18 of 22
  shards, audit and sbom green; shards 5 to 8 stop at their baseline for D1.
- `npm run leak-gate`: self-test, tree and history clean.
- `npm run control-deletion`: rows **543 before, 548 after** (five new; 22 existing rows extended to name
  the new tests and the tour's steps). The 27 rows this WO added or changed each go red by assertion
  (`--row`, run on the build host); the self-test passes. On CI the shards holding `entry-shebang`,
  `entry-main-real-path`, `entry-refuses-preloads` and `entry-preloads-from-node-options` stop at their
  baseline for D1's reason.
- `git diff a046c00 -- packages/core`: **empty**, tests and helpers included.
- `npm run tour`: **0.6 s** on the build host; 1.1 s on ubuntu-latest and 1.5 s on windows-latest (CI run `47647238399`).
- Reduction pass (diff): −14 net · 4 duplicates removed · 1 dead path removed · 1 protected kept · 2 findings kept (§7).

## 3. Hashes (`pins/teaching.json`, regenerated with `npm run pin -- approve`; the first 12 hex digits, the full hashes are in the manifest)

| Tool | Before (`dbc44a8`) | After |
|---|---|---|
| `notes.read` | `8d8cfa77e141…` | the same: unchanged |
| `notes.append` | none | `63d3668ba2a3…` |
| `notes.publish` | none | `eb3c89718dfb…` |
| `notes.replace` | none | `a46920fcf2f0…` |

## 4. Decision-needed

**D1. The core's test helper starts the teaching edition with no approval backend.** · `packages/core/test/node/process.ts:19` (`TEACHING_CONFIG`), used by `installed.test.ts` (2 tests) and `preload.test.ts` (1 test) · scope-question · decision-needed: **yes, it is the §7 stop.**
- Those tests start the real edition against the committed manifest. The edition now pins two `elevated`
  tools, so CAP-7 refuses the start: `ObligationError: tool "notes.publish": elevated requires an approval
  backend; none is configured; …`. §1.6.2 named `test/node.ts` and `p1-exit.test.ts`; these core tests
  were not foreseen.
- The fix is three lines in the core's test helper, measured on a copy of the branch (not on the branch):
  `installed.test.ts` 3 of 3 and `preload.test.ts` 24 of 24 pass with it.
  ```diff
     AUTH_AUDIENCE: AUDIENCE,
  +  // CSR-WO-2005: the teaching edition pins elevated tools, so it starts only with an approval backend (CAP-7).
  +  APPROVAL_BACKEND: "listener",
  +  APPROVAL_LISTENER_PORT: "0",
   });
  ```
- No other way meets the goal: the exported definitions must be the four tools, and the committed manifest
  must pin them. Recommendation: rule the three lines in, in this PR or a follow-up, and say whether the
  class changes (WO preface: a core change makes the PR wait for the external red team).

**D2. A hard link whose name in the root is removed after the open is written through.** · `src/write.ts` `overwrite`; `test/writing.test.ts`, the known-limit case · risk (Info to Low) · decision-needed: yes.
- Plant `link(outside, root/a.md)`. The tool opens `root/a.md` with `r+`; the racer unlinks `root/a.md`;
  the handle's file now has one link, outside the root, so `nlink === 1` passes and the outside file is
  truncated and written. Reproduced deterministically (a cage that unlinks after its real open).
- **Its cause is overwriting an existing file in place.** No sequence of `cage.open` calls and handle
  checks closes it: a racer who links and unlinks between checks defeats any finite set (the adversarial
  pass found a narrowing, a second `r` open compared by dev/ino, which a three-move race still beats).
  The fix at the cause is a write that never touches an existing file: create a new file in the root and
  rename it over the note. The cage has no rename (§4 fence), so it is a core change.
- What it takes today: write access to the root, live, during an approved call; on Linux with
  `fs.protected_hardlinks=1` (the usual default, and this host's), a link only to a file the attacker can
  already write. README states it.
- Recommendation: a cage `replace(path, bytes)` (temp file and rename inside the root, or `openat2` with
  `RESOLVE_BENEATH` where available) in a core WO; until then, as stated. I did not add the narrowing: it
  adds a second open to every write and does not close the race.

**D3 (Medium, adversarial). A `notes.publish` approval covers the note's name, not its text.** · `src/publish.ts` · risk · decision-needed: yes.
- The grant binds the arguments (APR-2), and publish's only argument is `name`. The note is read when the
  approved call runs. The adversarial pass published text written after the approval, twice: a note
  created by `notes.append` (no approval) after its name was approved, and a note replaced under a window.
  The person sees the name only, never the text.
- So the Rule-of-Two decision does not cover the untrusted bytes actually published. The ruled input is
  `name` (§1.1), so I did not change it.
- Options: (a) a pinned `sha256` argument the handler checks against the bytes it reads (the grant then
  binds the content, but a model cannot compute a digest reliably, so the tool becomes hard to use);
  (b) a core feature that binds an approval to what the handler will read; (c) accept and state (done: README, known limits). Recommendation: (b) as a core WO, (c) meanwhile.

**D4. The tour lives in `packages/teaching/test/tour/`, not `packages/teaching/tour/`.** · §1.5 · scope-question · decision-needed: yes (confirm).
- The supply-boundary check reads every file of an edition except its top-level `test/` and
  `node_modules/`. A tour in `tour/` is three findings (`core-import`, `control-constructed`,
  `process-referenced`): measured with a planted one-line file, then removed. Under `test/` it is
  development code, like the tests, and the check is unchanged. `npm run tour` is the root script as asked.

**D5. The header check's deletion row is filed under "Leak gate over tree and history".** · `test/deletion/controls.json`, `teaching-module-headers` · scope-question · decision-needed: yes.
- The runner requires a `section8`, and §8 has no row for the edition's own checks. "Control-deletion job"
  is exempt (a row there fails the detector). The leak gate is the other check over the repository's own
  text. Recommendation: an architecture §8 row for the teaching edition's annotations, and move the row.

**D6. APR-17 caps what a person can approve of `notes.replace`'s text at about 16 KiB.** · `src/replace.ts`; `test/writing.test.ts`, the APR-17 case · scope-question · decision-needed: no.
- Its pinned schema takes 64 KiB as §1.1 says; a call over 16 KiB serialized is refused approval
  (`too-large`): 15,000 characters pending, 17,000 refused. README states it. `notes.append` takes 64 KiB.
  Recommendation: leave the schema at the ruled 64 KiB, or lower it to 16 KiB so the schema says what can
  be approved; the gate's call.

**D7. Two places where the WO's words and the core differ.** · §1.5 steps 6 and 10 · note · decision-needed: no.
- Step 6: "with the hash changed by one character, a delegate is refused again". By APR-6 a stale hash
  refuses **start** (`DelegationError: APPROVAL_DELEGATE_CONTAINED: "notes.publish": its pinned tool_hash
  is …, not the one listed`). The tour shows that, in the core's words.
- Step 10: "a window policy that lists `notes.publish` (Rule-of-Two, WIN-3)". The refusal is WIN-1's (no
  window over a Rule-of-Two approval); WIN-3 is the elevated-only rule. The tour cites WIN-1.

## 5. The Windows measurements (§3 item 6)

Measured on windows-latest, CI run `47647238399`, from `test/writing.test.ts`'s WINDOWS-MEASURE lines:
- **A hard link** is creatable in either root there (NTFS), and every writing tool refuses it, its target
  unchanged: `notes.append` "There is already a note named append-link.md; notes.append never overwrites
  one."; `notes.replace` "The note hard.md has more than one link, so it is not overwritten.";
  `notes.publish` "The published copy of today.md has more than one link, so it is not overwritten." So
  Node reports the link count on Windows, and the §1.2 check holds there.
- **A symbolic link** as the last component: `notes.replace` 500 and `notes.publish` 500, refused by the
  cage; its target unchanged.
- **The removed-after-open race** (D2) is measured on POSIX only (the test is skipped on Windows). On
  Windows the cage's own stated race is the larger one: no `O_NOFOLLOW` and no post-open path check, so a
  link swapped in between its check and its open is followed. Both are stated in README's known limits;
  neither is a core change for this WO.

## 6. Adversarial pass (a fresh subagent that wrote none of it; loopback only)

1. **Medium:** D3, the publish grant binds the name. Stated; decision-needed.
2. **Low:** tour steps 3 and 9 are in no deletion row. Kept as they are, with the reason:
   - Step 3: no existing row deletes the verifier's `unsigned` or `unknown-key` check, so there is no row to
     name it in. The step asserts the exact gate and check, so it fails if either refusal changes. Rows for
     those two checks are a core matter: a finding for the next provenance WO, not this one.
   - Step 9: the exec fixture is refused twice over by design, so deleting either rule leaves the other
     refusing, and the step stays green. Each rule alone is proven by `exec-fixture.test.ts`, which removes
     the other cause, and those tests are in the `exec-domain-refused` and `exec-tools-forbidden` rows.
3. **Low:** step 4's clause line cited APR-5, which it does not try. Fixed: the citation is gone.
4. **Low:** every test file left its audit keys and the issuer's CA in the temporary directory (since before
   this branch). Fixed: `cleanup` removes them; one run of `writing.test.ts` now leaves none (measured:
   the count before and after is equal).
5. **Info, the core's stated limit, confirmed:** a notes root swapped for a symlink in a loop during
   `notes.append` (it needs rename rights on the root's parent) created 167 empty files outside the root in
   1,000 calls; no existing file was opened or changed (`wx` has `O_EXCL`; `r+` has no `O_CREAT`). The cage
   states this (an intermediate swap, `openat2` needed); an OS cage closes it.
6. **Info:** D2 confirmed, and the narrowing measured (above). Also the core's: `realpathSync` on a
   `/proc/self/fd` link to a deleted file returns `<name> (deleted)`, so a file of that name planted in the
   root passes the cage's post-open check. Recommendation: the core compares the descriptor's dev/ino with
   the root's subtree, or treats a ` (deleted)` suffix as unresolvable; for the core.
7. **Info:** an interrupted tour printed "FAIL step N" for a control that did not fail (its exit code was
   right). Fixed: an interrupted tour stops without a step verdict.

What held: every name probe (`..`, absolute, U+2215, U+FF0F, U+2024, U+FF0E, NUL, a trailing separator,
case variants) refused by the pinned pattern; roots swapped after start refused by the cage, outside files
unchanged; a link made between the stat and the truncate is safe (the handle's file had one name, the
root's, at the stat; a later link only names the note twice); a `notes.replace` grant redeemed for
another tool, note, text or principal is refused (`wrong-tool`, `wrong-arguments`, `unknown`), unspent;
`notes.append` never overwrote anything; no refusal names a link's target; no tour step can pass on a
stale or shared line; SIGINT and SIGTERM at steps 1, 4, 6, 10, 11 and 12 left no listener and no
directory. SIGKILL leaves the tour's temporary directories, keys included: nothing in a process can clean
up after SIGKILL.

## 7. Reduction pass (a fresh subagent; diff-sized)

Made: `write.ts` closes its handle in one `finally` (it leaked one if `truncate` threw); one `nameOf`, one
`openNote`, one `codeOf` and one oversize refusal replace three or four copies each; `MAX_TEXT` and `NAME`
are no longer exported; `textOf` and `isError` live once in the harness; the exec fixture's third test,
which the first two cover, is gone. No description, schema or tag changed, so no hash moved.

Kept, with the reason:
- The tour's twelve step titles are also in `tour.test.ts`: the test needs them to name its tests before
  the tour runs, and the deletion rows name those tests. The test checks the two lists are equal.
- `notes.publish`'s "changed while it was being written" branch is reached only by a race (the copy exists
  at `create`, is gone at `overwrite`). It fails closed and costs two lines.
- The `belt-and-suspenders:` regular-file check in `write.ts`: protected.

The WO's three questions: the helper is now 62 lines, 39 of them code; the tools share the write helper, the text schema
and its byte check, and nothing that should differ; no tour step can call a test (the tests export
nothing, and the tour prints its own account), and the tour itself is a test.

## 8. The README's known limits, re-measured

| Limit | Before | Now | Measured by |
|---|---|---|---|
| A hard link in the notes root, read | stated | **stays** | `test/notes.test.ts`, "known limit (adversarial A11)" |
| A hard link in a root, written | (no writing tool) | **refused**; the removed-after-open race stated (D2) | `test/writing.test.ts`, the §1.2 cases and the known-limit case |
| A symbolic link on Windows is followed | stated | **changed**: refused since `-1006`; the check-to-open swap remains | `test/notes.test.ts`, the symlink and junction cases (windows-latest) |
| A FIFO blocks the read; "a core defect, reported for a follow-up" | stated | **gone**: refused at once since `-1006` | `test/p1-exit.test.ts`, the containment clause; `test/writing.test.ts`, the FIFO case |
| A publish approval covers the name, not the text | (no tool) | **new** (D3) | the adversarial pass |
| The writing tools on Windows | (no tool) | **refused** on windows-latest: hard link and symlink, every writing tool | `test/writing.test.ts`, WINDOWS-MEASURE lines |

## 9. What did not work, and why

- The tour at `packages/teaching/tour/`: the supply-boundary check would have had to be loosened (D4).
- The header row's first `section8`, "Control-deletion job": that title is exempt, and the detector refuses
  a row under an exempt title. Refiled (D5) before any push.
- `approval-delegation-hash`, once the writing test was named in it, timed out instead of going red: under
  its stub the one-character-off node started and the test never closed it. The test now closes a node
  that starts after all, and the row goes red by assertion (the `-2009` lesson, again).
- The ruled write discipline does not close the hard-link race (D2), and no edition-side change can.
- The interop spike imported the harness's `restoreEnv`, which this WO removed (the harness no longer
  changes `process.env`); lint found it, and the spike no longer calls it.

## 10. Deliberately not built

- The three-line core helper change (D1), and any cage `replace` or `rename` (D2): core changes.
- A content-binding argument for `notes.publish` (D3): it changes the ruled input.
- The D2 narrowing: it adds an open to every write and closes nothing.
- A delete tool (it needs a cage `unlink`, §4); the dev authorization-server harness (`-2006`); an OS cage
  (P3, P4); a provenance ingress (the tour calls the verifier directly).
- Beyond the WO, and built because it is reversible and strictly better: `notes.publish` refuses a source
  note with a second link, whose bytes may be another file's (row `teaching-publish-source-one-link`).
- Placement, beyond the WO's words: the exec fixture's definition is in `test/exec-fixture.ts`, which
  `exec-fixture.test.ts` and the tour both import (a tour importing a `*.test.ts` file would run its
  tests). Both files open with the architecture §3.3 and N7 comment.

## 11. Fix round 1: the architect's rulings on this PR's FEEDBACK

Every fix has a red-first test, shown failing by assertion on the old head (`d985687`), and a deletion row.
The class stays not security-critical (D1 is test configuration; the architect records it in §10).

**D1, applied as measured.** `packages/core/test/node/process.ts`, `TEACHING_CONFIG`, gains
`APPROVAL_BACKEND: "listener"` and `APPROVAL_LISTENER_PORT: "0"` with a one-line comment: the three lines of
§4 D1, unchanged. It is the whole core diff (`git diff a046c00 -- packages/core`: 3 lines added).
- Red first: CI run `47647238399` on `1e8fe6c`, both runners: `installed.test.ts` (2) and `preload.test.ts`
  (1) fail, `ObligationError: tool "notes.publish": elevated requires an approval backend; none is
  configured`, and the shards holding `entry-shebang`, `entry-main-real-path`, `entry-refuses-preloads` and
  `entry-preloads-from-node-options` stop at their baseline.
- After: both pass on the build host (`npm run check` below), and the four rows' baselines are green
  (`control-deletion --row`, 38 rows, below).

**D3, `notes.publish` binds the text it publishes.** It takes `name` and `text`. The handler reads the note
(after its one-link check), reads at most the text's length plus one byte, and refuses unless the bytes equal
the UTF-8 of `text` exactly; then it publishes those bytes. The grant binds both arguments (APR-2), so the
person approves the exact text published, and sees it. `untrusted_input_facing` stays true. The description
says so. Refusal: "The note <name> does not hold exactly the text this call gives, so nothing is published."
- The adversarial pass's two cases, on a real node, now refused (`test/writing.test.ts`, "notes.publish binds
  the text it publishes"): a note added by `notes.append` after its name and text were approved, with other
  text; and a note replaced under a window (agent-a's window over `notes.replace`) after the approval. In
  each, nothing is published. A third: redeemed with the note's new text instead, the grant answers
  `wrong-arguments`.
- Red first: on `d985687` each fails by assertion (the old schema refuses `text`); the adversarial pass's
  repros against that head published the swapped text.
- Row: `teaching-publish-binds-text` (the stub drops the comparison): both cases red by assertion.
- The publish tests now give the note's text; the exact-bytes case publishes a control character, an
  accented letter and an astral one. A note that is not UTF-8 cannot be published any more: no text equals
  it. Its old `larger than a note may be published` refusal is gone with `MAX_NOTE`'s use there.

**D6, extended to D3: the largest limit at which every schema-valid call can be approved is 2,713
characters, for both elevated tools.** `notes.append` keeps 64 KiB.
- **The measure** (APR-17, `packages/core/src/transport/dispatch.ts:673`): a call is refused approval when
  `Buffer.byteLength(JSON.stringify({ arguments }))` is over `MAX_APPROVAL_CALL_BYTES`, 16,384. The pinned
  `maxLength` counts code points.
- **The worst code point:** every code point from U+0000 to U+10FFFF is put through `JSON.stringify` and its
  UTF-8 bytes counted, in a test (`test/writing.test.ts`, "2,713 is the largest text at which the worst call
  the schema admits fits APR-17's measure", which derives the number from the core's own
  `MAX_APPROVAL_CALL_BYTES` and `NOTE_NAME` and requires it to equal the pinned `APPROVABLE_TEXT`; it prints
  `APR17-MEASURE limit 16384 bytes; worst code point 6 bytes; overhead 103 bytes; largest text 2713 (16381
  bytes; one more 16387)`): the most is 6, for the control characters
  `JSON.stringify` writes as `\u00XX` (U+0000–U+001F but for `\b \t \n \f \r`) and for a lone surrogate
  (`\udXXX`). A lone surrogate never reaches the schema: the transport's parser refuses it ("Parse error:
  lone surrogate escape", measured on a node). An astral code point is 4 bytes for one code point.
- **The worst call:** the longest name `NOTE_NAME` admits (a 64-character stem and `.txt`, 68 bytes) and the
  call's keys and quotes are 103 bytes. 103 + 6 × 2,713 = **16,381** bytes; 2,714 characters is 16,387, over.
  The key order a caller chooses measures the same. (`requestState` and `inputResponses`, which only a
  modern-era caller adds and these tools never ask for, are outside the schema and count toward APR-17 too:
  a caller who adds them can still make its own call too large.)
- **Why the worst call bounds every call** (`test/writing.test.ts`, "so every call the schema admits fits"):
  a schema-valid call's arguments are exactly `name` and `text` (`additionalProperties: false`, both
  required), in either order; every character `NOTE_NAME` admits is one byte in JSON, so the overhead is
  largest for the longest name; and `JSON.stringify` writes each code point of the text on its own, so the
  call's size is that overhead plus the sum of the text's code points' costs, each at most 6. The test then
  enumerates the whole name space by cost (every stem length 1–64, both extensions, both key orders: 256)
  and asserts overhead + 6 × 2,713 ≤ 16,384 for each, the costliest at 16,381; and it checks the
  decomposition exactly over 1,000 random schema-valid calls (names of every length and both
  extensions, either key order, texts at random lengths and at the limit, from cheap to the costliest code
  points): every one fits, the largest at 16,374 bytes.
- **On a node** (`test/writing.test.ts`, one test per tool): 2,713 × U+0000 and 2,713 × U+001F with the
  longest name are each answered *approval pending*; 2,714 is refused by the pinned schema, never as
  `too-large`.
- Red first: on `d985687` (`notes.replace`'s 64 KiB) the 2,714-character call was refused `too-large`,
  failing the test by assertion.
- Row: `teaching-approvable-text-limit` (the stub raises the limit by one): the measurement test and both
  node tests red by assertion.
- `approval-refuses-too-large` no longer names the writing test: the old 15 KB / 17 KB case is replaced, and
  no schema-valid call reaches that refusal any more, so the new tests cannot discriminate its stub. Its own
  core tests still do.

**D5, done.** Architecture §8 has the row "Teaching edition: every module names its clause" (built, P2,
`-2005`), and `teaching-module-headers` is filed under it.

**D2, D4, D7 and the step-3 gap:** accepted or recorded by the architect; nothing changes here. README's D2
limit stays as stated.

**Hashes** (the first 12 hex digits; the full hashes are in `pins/teaching.json`):

| Tool | `d985687` | Now |
|---|---|---|
| `notes.read` | `8d8cfa77e141…` | unchanged |
| `notes.append` | `63d3668ba2a3…` | unchanged |
| `notes.publish` | `eb3c89718dfb…` | `938e314bf2f0…` (name and text; the limit) |
| `notes.replace` | `a46920fcf2f0…` | `bacd71ea3c98…` (the limit) |

**What did not work, this round: two platform skips.** The first push of this round (`c08fcbf`) was red on
windows-latest with no test failing: 1,342 of 1,344 passed and 2 were skipped, and the runner counts a skip as
a failure. Both were mine, from round 0, hidden there behind D1's failures: the FIFO-and-directory case and
the removed-after-open measurement were `skip`ped on Windows. Now neither skips: the directory case is its own
test and runs everywhere; the FIFO case records on Windows that no FIFO can be made in its file system; and
the race measurement runs on Windows too, recording what happens and asserting only that the target changed
exactly when the tool said it wrote (on POSIX it still asserts the write-through).

**Gates, this round** (build host, at the round's last code commit):
- `npm run check`: green, 21 + **1,344** + 69 + 8 + 5 (was 21 + 1,336 of 1,339 + 69 + 8 + 5); 1,345 after the
  skip fix below.
- `npm run control-deletion`: rows **548 → 550** (`teaching-publish-binds-text`, `teaching-approvable-text-limit`);
  the self-test passes, and the 38 rows that name a teaching test, the four `entry-*` rows and
  `approval-refuses-too-large` each go red by assertion on a green baseline (36 files, 698 tests).
- `npm run leak-gate`: clean. `git diff a046c00 -- packages/core`: the three D1 lines only.
- `npm run tour`: 12 of 12, 0.6 s; LEFTOVERS: none.
- CI at `2f71601`: green. Push run `47653365270` and pull-request run `47653371093`, 30 of 30 jobs each
  (both runners' `npm run check`, the leak gate, the self-test, all 22 shards, audit, sbom); provenance
  green, release skipped as always. ubuntu-latest and windows-latest: 21 + 1,345 + 69 + 8 + 5 (the
  measurement split one test in two), no skip. The tour: 0.8 s and 1.5 s.
- CI at `a47b9cc` (FEEDBACK and README only): green, push run `47654041520` and pull-request run
  `47654046033`, 30 of 30 jobs each.
- CI at `7372079` (the every-call test): green, push run `47654717218` and pull-request run `47654722064`,
  30 of 30 jobs each; provenance green. The commit that adds this line extends that test to the whole name
  space and changes this file; its own checks are on the PR.
- windows-latest, newly measured: the removed-after-open race reproduces there as on Linux
  (`KNOWN-LIMIT platform=win32 a hard link removed after the open: replaced, target written`); a directory
  is refused (500); no FIFO can be made. README's known limits say so.
