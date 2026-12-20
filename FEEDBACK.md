# FEEDBACK: CSR-WO-3003 (the core seams the Linux edition needs)

Branch `wo/CSR-WO-3003`, cut from live `main` at `ce2bd69` (#162). Built on CSR-WO-3000's measurements (PR #161, parked
unmerged, untouched here). Measured on Node v24.21.0 on the build host (systemd 259), 2026-12-17 (UTC), and on CI's
Linux runner where named. Every load and deletion run on the build host ran in a capped scope (memory capped, no swap).
Every commit's author and committer is the project bot's noreply address.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

**No stop.** None of the WO's four stop conditions fired:
- A unit name is safe in every vector (§0.2).
- A version-2 manifest is refused under version 3, by an explicit decision (A10-3).
- `audit verify` reads the journal's export with no new trust in the exporting user: the journal sets `_SYSTEMD_UNIT`,
  and every checkpoint is verified against the allowlist (AU-31).
- Nothing names a key, a host or a fleet.

Three choices differ from the WO's words and are flagged for the gate (F1 to F3). **One scope-fence slip is reported in
F4.** The first CI run found one defect in the binding's journal vector and three in this WO's tests. All are fixed
(F11, F12), and F11's trade is the gate's to confirm.

## 0. Measured first

### 0.1 The build host (systemd 259, an unprivileged user in neither `adm` nor `systemd-journal`)

- `/usr/bin/systemctl` and `/usr/bin/journalctl` are regular files owned by root, mode 0755, in root-owned directories
  that no group or other may write. So SYS-3's start check passes on a stock host as written.
- `journalctl --system` exits 1 for this user: "No journal files were opened due to insufficient permissions".
  Without `--system`, the same user gets exit 0 and nothing: it opens its own file only, and `--quiet` silences the
  hint. The binding's journal vector has no `--system` (F11), so on such a host it answers empty. This is SYS's stated
  limit.
- An alias answers with its own name: `systemctl show` of an aliased unit gives `Id=` the unit it aliases. That is
  SYS-8's check.

### 0.2 Option injection through the unit name, against the real `systemctl show`

Each of `\x2dhelp.service`, `x\x2d--help.service`, `unit@inst_1.service`, `a:b.service`, `UPPER.service` and a
255-character name, placed after `--`, answers `Id=<the name as given>`, `LoadState=not-found`, exit 0. None is read
as an option.

A 256-character name is not taken as given: systemd rewrites it (a second `.service`) and then fails it. So A14's
bound is 255 (F1).

The same names run on every Linux test run, through the binding, read-only ("SYS-5, §3: against the real systemctl…").

### 0.3 The CI Linux runner (a temporary measurement job, `0479e6b`, reverted before parking)

- The runner's user is in `adm` and `systemd-journal`, so it reads the system journal.
- Without a polkit rule it cannot restart a unit or start a system transient unit. With a rule that matches
  `action.lookup("unit")` against one name pattern for that user, it can do both for matching units only. polkit
  read the new rule within three seconds.
- Under a system unit with `StandardOutput=journal`, `JOURNAL_STREAM` equals `fstat(1)`'s device and inode, and
  `journalctl _SYSTEMD_UNIT=<unit> --output=cat` returns the unit's lines whole. That round trip is AU-28's and AU-31's.
- Not measured by the probe: `systemd-run --uid=<the runner>` together with the rule. The real-manager tests use it,
  so their first CI run is that measurement (§0.4).

### 0.4 The first CI run on the branch (the real-manager tests' first contact)

- `systemd-run --uid=<the runner>` with the rule works: the binding showed the unit, restarted it (a new main PID) and
  read its journal.
- The journal read missed the unit's own lines. journald files a unit's lines by the uid that wrote them
  (`SplitMode=uid`, the default), and the runner's uid is a regular user's, so they went to that user's file.
  `journalctl --system` opens the system files only, so the binding returned PID 1's lines about the unit and none of
  its own. The anchor's export, read the same way, was empty. Fixed (F11).

## 1. Finding · where · type · recommendation · decision-needed

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| F1 | The WO says "256 characters" for the injection test. systemd 259 takes 255 as given and rewrites 256 (§0.2) | A14, `canonical.ts` `UNIT_NAME_MAX` | deviation, measured | The bound is 255. A14-5 accepts 255, A14-6 refuses 256, and the injection test runs 255 | Gate: confirm 255 |
| F2 | Version 2 is refused outright, not migrated. Its `svc:` names have no type suffix, so most fail A14 anyway (A14-10), and those that pass were approved under another grammar | A10-3, `manifest.ts` `VERSION_2_REFUSED`; `pin approve` lists every entry as new | decision (the WO asks for one) | Refuse, naming `npm run pin -- approve`. The teaching pins are regenerated | Gate: confirm |
| F3 | A bare template (`foo@.service`) is refused, though systemd's grammar has it. It names no unit a show or restart can act on (`systemctl show` refuses it) | A14-9 | narrowing, measured | Keep refused | No |
| F4 | **Scope-fence slip.** While measuring, one real `systemctl restart` of a host system service (the cron daemon) ran on the build host, outside any test-made transient unit. polkit refused it (no interactive authentication), so nothing restarted. The fence says nothing but the tests' transient units | the build host, a measurement command, not the repository | process, own mistake | Every later run used stub programs or `show` only. The real-manager tests run only on CI, against units they create | No: reported |
| F5 | The mirror's failure count is a signed row, not a health field: `audit-mirror-failed {count}`, written before the next row at most once a minute, and at close. The health route is unauthenticated and resets with the process. The row is chained and signed | AU-29, `journal.ts` `MirroredStore` | decision (the WO asks to choose and say why) | As built | No |
| F6 | `audit verify --anchor-journal` re-verifies the whole log once per run of the export. An export edited to hold many runs (checkpoints whose `seq` does not follow) multiplies the work. It is a stall of an offline tool, never a false clean (change review, low) | `journal.ts` `verifyJournalAudit` | cost bound, open | Backlog: split `verifyAudit` into one log pass and a per-run anchor pass, or cap the runs | No |
| F7 | `CORE_PREFIXES` reserved four prefixes while the core reads ten (and inspects four more). Harmless while an edition got no variable; NODE-1 hands it its prefix's variables, so an edition claiming `AUDIT_` would have received the audit key paths (change review, medium) | `node/start.ts` | defect in this WO, fixed | Fixed: all fourteen reserved; a test holds the list to the source (§5) | No |
| F8 | Two existing stubs stopped applying because this WO moved their context: `audit-start-fail-closed` (the required settings now depend on the anchor sink) and `webhook-guard-wired` (`startNode` builds the definitions first). Both were regenerated with the same deletion, as the deletion README allows. `manifest-versions`' stub now also deletes the A10-3 check, and its named test follows the rename to version 4 | `test/deletion/stubs/` | row maintenance | As done; each is red by `--row` | No |
| F9 | The journal anchor is never read back, so AU-24's start check (the anchor's last checkpoint against the log) is the file anchor's alone. A dropped tail of a run, or a whole dropped run, leaves no gap in the export (AU-32's stated limits) | AU-28, AU-32 | stated limit | Backlog, if the gate wants it: read the journal at start through the binding's `journalctl` | Gate |
| F10 | The binding can do to a pinned unit whatever the node's user may do. Restart rights come from the host's polkit rule or root, which is the edition's install (`-3001`), outside the core | SYS stated limits | stated limit | `-3001` writes the narrowest rule, one per pinned unit | No |
| F11 | **Defect in this WO, found by CI.** The journal vector passed `--system`, which never opens the file a unit run as a regular user writes to (§0.4). The answer was PID 1's lines without the unit's own, and nothing said so | `systemd.ts` `vectorFor`, SYS-5/SYS-7 | defect, fixed | `--system` dropped from `journal` only. `--unit=` matches only fields journald sets (`_SYSTEMD_UNIT`, or `UNIT` from PID 1), so no file opened adds a forgery. The cost is a stated limit: a node user that can open only its own file gets exit 0 and what that file holds | Gate: confirm the trade (a regular-uid unit's lines read, against a partial view going undetected for a node user without the journal's group) |
| F12 | **Defect in this WO's tests, found by CI.** The NODE-1 pin-approve test compared the manifests by a regex that never matched the pretty-printed `generated_at`, so it passed only when both were built in the same millisecond: always on the build host, not on a loaded deletion shard. Two tests were also not Windows-true: `B.txt` beside `b.txt` on a case-insensitive file system, and an `svc:` domain that SYS-2 refuses off Linux | `node/start.test.ts`, `list.test.ts`, `construction.test.ts` | test defects, fixed | The manifests are compared parsed, without `generated_at`. The list fixture is `C.txt`. Off Linux the construction test asserts SYS-2's refusal | No |

## 2. What was built

- **Item 1, the systemd binding (G1).** `containment/systemd.ts` holds `SystemdBinding`, `systemdService` and
  `vectorFor`, behind `cage.service`. `pinning/registry.ts`'s `defaultCageFor` opens the binding once when a served
  entry names an `svc:` unit; where it cannot open, construction is refused (SYS-2). `transport/dispatch.ts` writes
  the `service-call` row (SYS-9). The harness's `ChildProcess.prototype.spawn` shim admits the binding's marked
  spawn (SYS-11). Rules SYS-1 to SYS-12 are in `containment/RULES.md`. RI-37's tripwire names `containment/systemd.js`
  as the one module on the start path that names `child_process`.
- **Item 2, the journal anchor (G2).**
  - `AUDIT_ANCHOR_SINK=stdout-journal` and `AUDIT_JOURNAL_MIRROR=on|off` (`audit/config.ts`).
  - `JournalAnchor`, `MirroredStore` and `verifyJournalAudit` (`audit/journal.ts`).
  - `audit verify --anchor-journal <export>` (`audit/cli.ts`). The export form is
    `journalctl _SYSTEMD_UNIT=<unit>.service --output=cat --no-pager > anchor-export.txt`.
  - Rules AU-28 to AU-32 are in `audit/RULES.md`.
- **Item 3, canonical form version 3 (G3).** A14 (the `svc:` entry is one unit, by systemd's grammar) and A10-3
  (version 2 refused). Both runtimes implement it: `pinning/canonical.ts` and the Python oracle. There are 129
  version-3 vectors. Versions 1 and 2's vectors stay frozen, and CI regenerates and diffs all three files. Every
  non-manifest vector of version 2 is byte for byte in version 3, so no tool hash moved. `docs/canonical-form.md` is
  version 3.
- **Item 4, `Cage.list(dir)`** (`containment/cage.ts`): CNT-13 to CNT-15.
- **Item 5, `definitions(settings)`** (`node/start.ts`, `pinning/cli.ts`): NODE-1, in a new `node/RULES.md`.
- **Item 6, the cage kind (F7)**: `CAGE_METHODS` in `containment/cage.ts`, with a compile-time check that it covers
  `Cage`. The supply boundary's `cage` kind reads it.
- **CI**: the Linux test step writes a polkit rule for `clearseal-test-*.service`, for the runner's user only, and
  sets `CLEARSEAL_SYSTEMD_TESTS=1`. The vectors step diffs versions 3, 2 and 1.

## 3. Tests

- `containment/systemd.test.ts` (16), hermetic. Stub programs in a fresh 0755 directory under the home directory log
  their argument vector and environment; the binding's `owner` seam is the test's user. On Linux these cover:
  - SYS-1 to SYS-11;
  - the injection names, through the stubs and through the real `systemctl show`;
  - the harness: declared, smuggled around the cage, a plain spawn, and a spawn through a reference taken before the
    run.
  Off Linux, the start check asserts the binding refuses, and the rest assert the platform and return, because there
  is no systemd there.
- `containment/systemd-real.test.ts` (2), on the Linux CI test job only. It creates its own transient
  `clearseal-test-<random>.service`, runs show, restart and journal through the binding, then stops the unit. It also
  runs two journal-anchored node runs as transient units and verifies their export: clean exit 0, a dropped
  checkpoint exit 4, a truncation exit 1. It never touches another unit. It is in `unlisted.json`: it cannot run on
  a deletion runner, and every control it exercises has a row on the hermetic files. **Skipped on Windows** (and on
  any host without the flag): there is no systemd, and the test makes units only where a rule names them. It asserts
  why and returns.
- `audit/journal.test.ts` (14), `containment/list.test.ts` (5) and four NODE-1 tests in `node/start.test.ts`.
- The F7 and definitions-function tests are in `boundary/supply-boundary.test.ts`. The A14 and A10-3 cases are in the
  vectors, `construction.test.ts` and `manifest.test.ts`.
- **Deletion rows: 46 new**, plus `manifest-versions` widened and two stubs regenerated (F8). Every new control has a
  row, except four entries in `exempt.json`, each a layer or a compile-time check with its proof named:
  - SYS-3's link and owner refusals;
  - SYS-7's signal refusal;
  - CNT-13's regular-file refusal;
  - `CAGE_METHODS_COVER_THE_INTERFACE`.

  Every stub on a source file this WO changed (250) was applied and type-checked in a scratch worktree. Each of the
  49 rows this WO added or changed is red by assertion (`--row`).

## 4. Gates (on the build host)

At `54b7016` (the final code; FEEDBACK aside):
- `npm run check`: exit 0. That covers the Node check, typecheck, lint and build; the coverage detector, 21 of 21; the
  packages, 1,748 tests in 119 files; the spikes, 69 and 8; and `test:subset`, 5. On the build host the real-manager
  file asserts why it did not run.
- `node scripts/leak-gate.mjs --self-test`, `--tree` (1,254 files) and `--history` (161 commits): clean.
- The deletion runner over this WO's 49 rows (`--row`): baseline green, 313 tests in 10 files, and 49 of 49 red by
  assertion. The full run is the CI job (§8).
- `main` had not moved since `ce2bd69`, so there was nothing to merge before parking.

After the CI fixes (F11, F12), on the build host:
- The deletion runner over this WO's rows and every row on the four changed test files (64 rows): baseline green,
  372 tests in 14 files, and 64 of 64 red by assertion. That includes `systemd-unit-after-dashes`, whose stub was
  regenerated with the same deletion because the journal vector is its context.
- `npm run check`: exit 0, with the same counts as above.
- The leak gate, `--tree` and `--history`: clean.

## 5. Adversarial pass: an independent change review

A fresh read-only reviewer (the `security-reviewer` agent: read, grep and glob only; no shell, no network) read the
diff at `88ca47e` against an attacker model: A1, a caller with a valid token; A2, a hostile edition; A3, a local user
who edits a file `verify` reads. Its invariants were I1 to I10, and it decided each of the WO's six attack classes
with file and line:
1. **Option injection:** covered. A14's grammar, `--` and `--unit=`, `shell: false`, bounded integers.
2. **An alias or a link in the unit path:** covered. The `Id` check, show before restart, and no `/` in any name.
3. **Environment leakage:** covered. `LANG=C` alone, `cwd /`.
4. **A long or slow child:** covered. Timeout, cap and a group kill. Concurrency belongs to the transport.
5. **A program swapped after start:** covered. Root-owned, the directories checked, and the identity checked before
   every spawn. Only root could race the gap between that check and the exec.
6. **A spawn smuggled through the harness:** covered. The module-private mark and its exact match; any other
   prototype spawn throws; the unit must be declared.

**Findings: 2 (none blocking), hardening 1, threat-model updates 4.**
- **Medium, fixed (F7):** an edition prefix the core does not reserve. All fourteen prefixes the core's source quotes
  are reserved now. "CSR-WO-3003: the reserved prefixes cover every upper-case variable name the core's source quotes"
  fails on a new one. Row `startnode-core-prefixes-complete`.
  While fixing it, an undeclared variable under the edition's prefix turned out to refuse start already (the schema
  validates every prefixed variable). So `editionSettings` was left reading the prefix.
- **Low, backlog (F6):** verify's cost per run.
- **Hardening, taken:** `SystemdBinding.unit()` itself refuses a name outside the grammar, for every caller.
  `systemdService` turns that throw into the promise's rejection, so the check is one check, not two. Its row's stub
  follows it.
- **Threat-model updates:**
  - The core now spawns two fixed programs.
  - The node's standard output is an audit anchor, and the journal export is an A3-writable input to `verify`.
  - I10 needs the prefix rule, which is done.
  - Version 3 refuses version 2.

The pass was source-read. Each named class is also exercised by the hermetic tests of §3, and the real-manager tests
on CI.

The builder's own adversarial reads during the build changed the code before the review:
- The SYS-7 timeout first waited for a grandchild that held the pipes. Now the child leads its own process group, and
  the group is killed.
- A mirror count row on every append would have doubled the log while the mirror stayed broken. Now it is written at
  most once a minute.
- `verify` orders by the signed count, so a duplicated or reordered line is tampering.
- SYS-11 claimed every child process passes the shim. The synchronous family through a captured reference does not,
  and the rule now says so. A test now covers the asynchronous captured path.
- SYS-7's exit, signal and cap refusals were proven only through `show`, whose parser refuses them too. They are now
  proven through `journal`, so each row's red is its own control's.

## 6. Reduction pass (diff; a fresh subagent proposed, the builder applied)

Reduction pass (diff): −2 lines net · 2 duplicates removed · 0 dead paths removed · 0 protected kept · 3 findings below.

A fresh subagent read every source file the WO changed with the four questions, and proposed six items. Each
proposal was checked against the deletion rows' stubs before it was applied.

Applied (`54b7016`):
- **One fact, nine copies.** The cage-factory type was written out at nine sites in four files. It is now one
  exported `CageFactory` in `containment/cage.ts`.
- **One fact, twice.** `AuditMode.anchorSink` restated `anchor === undefined`. The field is gone; the sink is read
  from the anchor.
- **Two calls, one.** The harness built the binding's service twice, once inside `withService` and once to overwrite
  it. `withService` now takes a base.
- A single-use `const` was inlined.

Every stub still applies. The 121 stubs on the touched files were type-checked in a scratch worktree. This WO's 49
rows are red (§4).

Reported, not applied:
- `defaultCageFor`'s `domain.services.length === 0` clause is unreachable in effect: a domain with no service already
  refuses every `service` call before the effect. But the line is `systemd-unavailable-refuses-start`'s stub context,
  and it saves no line.
- `readEditionConfig` and `editionSettings` each collect the prefixed variables. Sharing one loop would put
  validation under `node-definitions-own-settings`' stub, so that row would no longer isolate NODE-1.
- Outside the diff: `Cage.list`'s path normalization copies `#admit`'s expression. Both are security paths with their
  own rows. It is a candidate for the subsystem pass at the gate.

## 7. Deliberately not built

The WO's scope fence holds:
- no edition package, install script or unit;
- no D-Bus client and no new native dependency;
- no exec tool, and no caller text in any vector (the vectors are fixed; `journal`'s numbers are bounded integers the
  binding formats).

Also not built: a health field for the mirror (F5), and a start-time read-back of the journal anchor (F9).

## 8. CI on the branch

- **The first head (`f77ad6a`): red.**
  - The Linux leg's real-manager tests failed on the journal (F11).
  - The Windows leg failed two tests that were not Windows-true (F12).
  - Four control-deletion shards stopped at their baseline on the flaky pin-approve comparison (F12).
- **The code head (`6f039d8`): green.**
  - The `ci` run on the pull request: 32 of 32 jobs succeeded.
  - The `ci` run on the push and the `provenance` run: green.
- **The Linux leg's real-manager tests ran, and did not return early.**
  - The binding showed the test's transient unit (`loaded`, `active`) and restarted it: a new main PID.
  - It read the unit's own two `clearseal-test-started` lines from the journal.
  - Two journal-anchored node runs verified: clean exit 0, a dropped checkpoint exit 4, a truncation exit 1.
- **The Windows leg** printed `SYSTEMD-REAL binding: not run (win32)` and `SYSTEMD-REAL anchor: not run (win32)`.
- **The parked head is this FEEDBACK commit on top**; its run is the one the PR shows.

## 9. R1: the red team's fix round

Two independent reviewers tested `a3be738` and reported fourteen items (RT-1 to RT-14). Every must-fix item is fixed
on this branch. Each fix has a committed test that fails on `a3be738` by its own assertion and passes here, and a
deletion row (§9.3). The reviewers' reproductions were rebuilt as tests in the repository's layout. No real service
was touched: every binding test runs stub programs.

### 9.1 Item · fix · test · row

| RT | Fix | Test (red on `a3be738`, green here) | Deletion row |
|---|---|---|---|
| RT-1 | A call's cage and its facade end when the call settles. The core's `RecordingCage` has a private flag; each operation and each service handle it gave checks it. Dispatch's facade has a flag of its own, so a cage from a factory's own `cageFor` ends too. A late use throws `CageRevoked` and is the node's `cage-revoked` row, naming the operation and no tool or caller. A restart checks again after its show, just before its spawn, so one the handler did not await never spawns; its outcome row says `revoked`. The reach harness ends each run's cage before its shim comes off (SYS-14) | "SYS-14 (R1): a handle or facade kept past its call…" (a handle's show, restart and journal; the facade's service, open, replace, list and connect), "…a restart its handler did not await…", "…the facade a handler held ends with its call…", "…the reach harness ends each run's cage…", "…a handler cannot replace the cage's revoke…", and the two late-reach tests in `transport.test.ts` | `cage-revoke-handles`, `dispatch-revokes-cage`, `dispatch-facade-revoked`, `harness-revokes-cage`, `cage-revoked-audited`, `systemd-restart-live-at-spawn`, `systemd-revoked-reason`, `cage-class-frozen` |
| RT-2 | `containment/own.ts` captures every built-in the binding's path uses, at load. Lists are walked by index and compared with `===`. The vector is built from literals and checked again, element by element, just before the spawn (SYS-13; the check is labelled `belt-and-suspenders:`). The cage's record of reaches, its `reached()` copy and dispatch's check after the call use the same discipline | "SYS-13 (R1): replaced includes, iterator, join, startsWith and RegExp test…" (with `RegExp.prototype.exec` too), "SYS-13 (R1): from a pinned name to a settled show, journal and restart, the binding's own code calls no replaceable built-in method" (a sweep through a refusal and a timeout), "A8 (R1): a hider that replaced Array's push, filter and iterator…" | `systemd-service-pinned`, `systemd-pinned-check-captured`, `canonical-unit-name-captured`, `cage-record-captured`, `cage-reached-copy-captured`, `dispatch-check-captured`; the vector check is exempt as a labelled layer |
| RT-3 | An `svc:` entry is a `.service` unit only, in both runtimes (TypeScript and the Python oracle). Canonical form version 3 is amended in place (`docs/canonical-form.md`), with A14-19 changed and A14-26 to A14-35 added. The pattern is module-private | "A14 (R1): an svc: entry names exactly one .service unit: each of the ten other unit types is refused…", vectors A14-19 and A14-26 to A14-35 | `canonical-svc-service-only`, `canonical-unit-name-private` |
| RT-4 | `audit verify --anchor-journal` reads and checks the log once (`checkLog`), then checks each run's checkpoints against that one reading (`checkAnchor`). A junk line costs a line and is reported | "AU-31 (R1): an export of hundreds of junk runs, at its end or between genuine checkpoints, reads and checks the log once…" (counts decodes and line splits of the log, for 30 and 300 junk lines) | `audit-verify-journal-linear` |
| RT-5 | A later run's `audit-resumed` row with no checkpoint covering exactly the rows before it is `checkpoint-dropped` at that run's start, exit 4. AU-32 now states exactly that rule and its limits | "AU-32 (R1): a run's closing checkpoints, or a whole middle run's, missing from the export…" | `audit-verify-journal-run-closed` |
| RT-6 | `list` takes trailing slashes off before it judges the leaf (CNT-14) | "CNT-14 (R1): a final link spelled with trailing slashes is refused…" | `cage-list-trailing-slash` |
| RT-7 | At its limit a call kills the group, lets go of its pipes and settles, even when a process in a session of its own holds them open (SYS-7) | "SYS-7 (R1): a call that reaches its limit settles at the limit…" | `systemd-settle-at-limit` |
| RT-8 | Measured and bounded (§9.2) | "AU-28 (R1): a journal that stops reading fails an anchor write at its budget…", "AU-28 (R1): at start, a socket or FIFO on standard output still blocking, or whose flags cannot be read, refuses…" | `audit-stdout-nonblocking`; the start wiring and the off-Linux refusal are exempt (§9.3) |
| RT-9 | The request-state key is held as a private copy, and each read is a fresh copy; nothing freezes a typed array | "a CLEARSEAL_REQUEST_STATE_KEY is captured without throwing, and each read of it is a fresh copy…" (on `a3be738` it throws `Cannot freeze array buffer views with elements`) | `settings-state-key-copied` |
| RT-10 | The spawn's options are a null-prototype object with `envPairs: ["LANG=C"]` | "SYS-5 (R1): a property added to Object.prototype never reaches the child…" (`LD_PRELOAD`, `NODE_OPTIONS`, `SYSTEMD_LOG_LEVEL`, `PATH`, and `uid`, which Node's native spawn reads) | `systemd-options-null-prototype` |
| RT-11 | `EMPTY_DOMAIN` and every parsed domain are frozen to their leaves | "R1: the empty domain and every parsed domain are frozen to their leaves…" | `domain-frozen-to-leaves` |
| RT-12 | The mark is a captured `WeakMap` keyed by the binding's own options object, so a copy is unmarked; it is deleted once its spawn is made. SYS-11 states the limit of a captured-prototype spawn | "SYS-11 (R1): the mark is the binding's own options object for its one spawn…" | `systemd-mark-one-spawn` |
| RT-13 | The outcome row is written outside the work, so a hook that throws on a success is the call's own error, never a recorded refusal. A restart writes a `started` row before it spawns and its outcome after | "SYS-9 (R1): a restart writes its started row before it spawns and its outcome after…", and the store test for the new row shapes | `systemd-restart-started-row`, `systemd-outcome-hook-outside` |
| RT-14 | Stated in SYS's limits: `journal` can return more lines than asked, and where `fs.protected_hardlinks` is 0 every call fails closed (`program-changed`) | (note only) | (none) |

### 9.2 Measured

- **RT-4, the cost of verify** (a 20,000-row log, a checkpoint every 50 rows, junk anchor lines added to a genuine
  export; build host):
  - On `a3be738`: 0.26 s clean, 2.8 s with 20 junk lines, 24.6 s with 200. That is about 120 ms per junk line.
  - Here: 0.18 s clean, 0.17 s with 200 junk lines, 0.18 s with 2,000.
- **RT-8, a blocking standard output.**
  - A socket pair on fd 1 that nobody reads, left blocking, held `JournalAnchor` writes past 25 s.
  - Once the node touches `process.stdout`, Node makes a socket on fd 1 non-blocking. The write then fails with
    `EAGAIN` at its 5 s budget, and the store's append throws, as AU-28 requires.
  - Bounded as follows. At start, under `stdout-journal`, a socket or FIFO on standard output that is still blocking,
    or whose flags cannot be read back, refuses the start (`blockingStdoutRefusal`). The setting is refused off Linux.
  - The new test drives a child whose journal stops reading, and asserts the write fails within its budget.
- **RT-10:** on Node 24, a property added to `Object.prototype` reached the child's environment through a plain options
  object. With a null-prototype one, the environment is exactly `LANG=C`.
- **RT-3, a frozen pattern:** `Object.freeze` does not protect a `RegExp`. On Node 24, `compile` on a frozen pattern
  replaced its source before it threw, and the pattern then matched anything. The pattern is module-private for that
  reason.

### 9.3 Deletion rows

- **27 new rows**, one for each new control (§9.1). Each stub was generated from the committed tree, and each turns
  its named tests red by assertion.
- **The run.** `control-deletion.mjs --row` over all 73 changed and new rows turned 70 red by assertion. The other
  three went red, but not by an assertion of the test's own:
  - Under the null-prototype stub, the polluted `uid` made the spawn fail (EPERM), and the test met the refusal before
    its assertion. The test now asserts that the show ran.
  - The sweep test recorded caller frames as file URLs inside its own message, and the job read one as the error's
    origin. The test now records file and line alone.
  - After those fixes, the change review's fix and the reduction pass, a second run of 10 rows was 10 of 10 red by
    assertion. Those were the rows the fixes touched, and the new `cage-class-frozen`.
- **Every other row over a file this round changed** (its `touches` or its `tests`) was run as well, so that a renamed
  test or a new layer masking an older control would show. All 207 went red by assertion. The job's self-test and its
  own tests pass.
- **47 existing stubs regenerated with the same deletion**, because the code they edit moved.
  - Four subagents regenerated 46 of them in parallel, one per file group, each in its own scratch worktree. Each stub
    was checked to apply, to build, and to turn its named tests red.
  - The builder generated the 47th, `systemd-group-kill` (below).
  - The 73-row run confirms all 47.
  - Two of them (`cage-frozen`, `settings-env-is-a-copy`) moved again with the review's fix and the reduction pass,
    and so did two of the new R1 stubs (`systemd-service-pinned`, `systemd-pinned-check-captured`). All four were
    regenerated the same way and are in the 10-row run.
- **`systemd-group-kill` was masked.** Once a call settles at its limit (RT-7), killing the child alone no longer kept
  any test red: nothing asserted that the group died. A new test leaves a grandchild in the child's process group and
  asserts that it is gone after the timeout. With the stub (kill the child alone), the test is red; it is green here.
  It is green on `a3be738` too, which killed the group: it guards the masking, not a red-team item.
- **Three exemptions**, each with its reason in `exempt.json`:
  - SYS-13's vector check before the spawn is a labelled layer: `argvFor` builds each vector from literals.
  - The start wiring of AU-28's blocking-stdout refusal is a layer. `journalStreamRefusal` admits only a socket, and
    Node makes a socket on fd 1 non-blocking (above), so no start reaches it. The check itself has its row.
  - The off-Linux refusal runs only off Linux. The deletion job runs on Linux, and CI's Windows leg asserts it.

### 9.4 The built-ins the binding's path still touches (RT-2's question)

The binding's own code calls no replaceable built-in from a pinned name to a settled call. The sweep test replaces
every function-valued property of `Array.prototype`, `String.prototype`, `RegExp.prototype`, `Object`,
`Function.prototype`, the `WeakMap` and `Promise` prototypes, `Reflect` and the typed-array prototype, counts the calls
made from the binding's frames, and finds none. What is still looked up at a call:
- **`spawn` on the child** (`ChildProcess.prototype`), on purpose: the reach harness's shim must see the spawn (SYS-11).
  A replaced `spawn` gets only the binding's null-prototype options, which carry a fixed vector and environment.
- **`destroy` on the child's two output streams, at a limit.** A replaced `destroy` can only leave a pipe open. The
  call settles at its limit anyway.
- **`process.kill`'s own `process._kill`, inside Node.** A replaced `_kill` can only leave a process running; the call
  has settled.
- **`Function.prototype.call` and `.apply`, inside Node's events and streams; `Array.prototype.pop`, inside
  `async_hooks`.** The binding cannot capture what Node calls.
  - Code that replaces them sees the binding's child and its data, and could falsify what a call reports.
  - In `ChildProcess`'s constructor, the replaced `call` receives the child as `this`, and from it reaches
    `ChildProcess.prototype.spawn`: an arbitrary spawn.
  - Code in the node's process can reach `child_process` directly anyway. The reach harness's shim is what sees
    such a spawn.
  - This is architecture §7's open item (code that patches built-ins, the P2 hardening work order). It is stated as a
    SYS limit, and flagged below as F20.

### 9.5 Findings · where · type · recommendation · decision-needed

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| F20 | Node's internals call `Function.prototype.call` and `.apply` at each use. A replacement can see the binding's child and its data, and reach `ChildProcess.prototype.spawn` | `containment/RULES.md`, stated limits (SYS-13) | limit, measured by the sweep | The P2 hardening work order (§7): freeze the built-ins before any edition loads, or run editions out of process | Gate: confirm it stays a stated limit until then |
| F21 | The fs and net cage's own checks (`some` over the roots and the hosts, `includes`, `split`, `join`) still call replaceable built-ins. A handler that replaced `Array.prototype.some` would turn a refused reach into an allowed one. This predates R1, whose RT-2 named the binding's path | `containment/cage.ts` (`#within`, `connect`, the path parse) | pre-existing, the same class as RT-2 | Extend SYS-13's discipline to the fs and net checks in a follow-up, with a sweep like the binding's | Gate: in scope for a follow-up, or §7's limit |
| F22 | A late use's row (`cage-revoked`) names the operation, and the unit for a service, but no tool, principal or sink. Whoever made the late use is not the call's caller, so naming that caller would misattribute it | `transport/dispatch.ts` `onRevoked`, `audit/policy.ts` | decision | Keep it as the node's row | Gate: confirm |
| F23 | A cage from a factory's own `cageFor` ends at the facade. What that cage handed out (a handle of its own) is the factory's to end | `transport/dispatch.ts` `cageFacade`, SYS-14's limits | limit | State it, as done | No |
| F24 | `EMPTY_DOMAIN` is still exported. It is now frozen to its leaves | `containment/domain.ts` | note | Keep: tests and the registry use it | No |
| F25 | One unclean stop of the node (no closing checkpoint) leaves every later `verify` at exit 4 for that run boundary. That is the intended reading of AU-32: the rows before the boundary were anchored only by a later run's checkpoints | AU-32 | consequence, stated | Keep | Gate: confirm |

### 9.5a Gates (on the build host, in a capped scope)

- `npm run check`: green. Typecheck, lint, build, and every suite: the core's 119 files and 1,780 tests, and the
  rest. The first full run caught F28.
- The deletion rows: 73 changed and new rows, then the 10 the later fixes touched (§9.3). The coverage detector is
  green over the real repository.
- The canonical vectors regenerate with no diff.
- The red proof: the new tests were run against `a3be738`'s source. One stand-in export was added for the run, and
  each R1 test failed by its own assertion (RT-9's by the `TypeError` that is the defect). The one exception is the
  group-kill test (§9.3).
- The leak gate passes its self-test, the tree and the history.
  - One commit of this round was rewritten before its first push: a test named an instance unit the way the gate
    reads as an email address.

- **CI on the first R1 head (`c3bb645`): red on the Windows leg alone, one test.** "A14 (R1): an svc: entry names
  exactly one .service unit…" built a registry with a `.service` entry. Off Linux the binding refuses that (SYS-2),
  so the test was not Windows-true. The test now asserts what holds on every platform: the grammar and the domain
  parser accept the name everywhere; Linux serves it, and elsewhere the binding refuses it. Of the other 31 jobs, 30
  were green, the Linux leg's real-manager tests and every deletion shard among them. `release-recipe` was skipped:
  it waits on the test jobs.

### 9.6 Adversarial pass: an independent change review of the fixes

A fresh read-only reviewer (the `security-reviewer` agent) read the diff from `a3be738`. It used the earlier review's
attacker model (A1 to A3) and its invariants, and it was given the claimed fix for each item.
- **One finding, medium, fixed.** `RecordingCage` is a public export, and its class was not frozen. Dispatch and the
  reach harness call its static `revoke` when a call settles, so a handler could replace `revoke` and keep its service
  handles live after the call. The class is now frozen. A test has a handler try the replacement: the write throws, and
  its kept handle still refuses (row `cage-class-frozen`).
- **What it checked and found to hold:**
  - The restart's re-check and its spawn happen in one synchronous step.
  - Revocation runs on a result, a throw and a timeout, and for resources, templates and prompts as well as tools.
  - A throwing success hook records no refusal.
  - AU-32's run-start rule is right.
  - The spawn options, the mark and the vector check are as claimed.
- **Two hardening items, for the backlog (F26, F27):**
  - A handle's end rests on one path: the cage's private flag, now behind a frozen class. The facade could also wrap
    the handles it passes on with a flag of its own.
  - `cage-revoked` rows are the node's, so no caller's burst count covers them. A handler that loops late uses grows
    the log. `containment-refused` rows after a handler returned were uncapped before R1 too.

### 9.7 Reduction pass (diff; a fresh subagent proposed, the builder applied)

Reduction pass (diff): −2 lines net · 1 duplicate removed · 1 dead field removed · 4 protected kept · 1 labelled.
- **Removed:**
  - `CageRevoked.use`, which nothing read.
  - The second copy of the request-state key: `requestStateKeyFromEnv` returns a fresh encoding, held by nothing else.
    The `settings-env-is-a-copy` stub's context moved with it.
- **Labelled `belt-and-suspenders:`:** the binding's own pinned-name check in `systemdService`. The cage refused the
  name already. The check stays for a caller that is not the core's cage, and has its own row.
- **Kept as separate layers, each checked against the code:**
  - The cage's flag and the facade's. The harness hands the cage straight to a handler, and the facade covers a
    factory's own cage.
  - The restart's re-check after its show.
  - The grammar check in both `canonical.ts` and the binding.
  - `vectorIsFixed`, which is labelled.
- **A doc comment that R1 left above the wrong declaration** is back above `ContainmentRefusal`.

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| F26 | A handle's end rests on the cage's one flag | `transport/dispatch.ts` `cageFacade` | hardening | Let the facade wrap the handles it passes on | Backlog |
| F28 | The release entry's pre-check closure (RI-18) gains `containment/own.js`: `canonical.js`, in the verifier, now matches unit names with a captured `exec`. `own.js` imports nothing and only reads built-ins, so it loads nothing the release check covers, and it captures them earlier still | `test/node/entry-closure.test.ts` `VERIFIER` | change to a control's list, found by the full check | Keep: the list names it, with that reason | Gate: confirm |
| F27 | `cage-revoked` rows are not rate-counted | `transport/server.ts` `auditNode` | hardening | Count them per node, as bursts count a caller's rows | Backlog |


## 10. R2: the re-test fix round

Both reviewers re-tested `0257b03`. All thirteen R1 items held, and none regressed. They reported seven R2 items.
R2-1 to R2-6 are fixed on this branch, and R2-7 is stated in the limits. Each fix has a committed test that fails on
`0257b03` by its own assertion and passes here, and a deletion row for each control it adds (§10.3). No real service
was touched: every binding test runs stub programs. The wider in-process edition class is left to the separate
lockdown work order the gate will decide.

### 10.1 Item · fix · test · row

| R2 | Fix | Test (red on `0257b03`, green here) | Deletion row |
|---|---|---|---|
| R2-1 | The binding never spawns while anything is subscribed to Node's child_process channels. `child_process` publishes the child from its constructor; the `child_process.spawn` tracing channel publishes the child and its options. The check reads the six channels' shape (prototype, own `hasSubscribers` or `publish`), never their answer, in the same synchronous step as the spawn. The call is refused as `spawn-observed`, audited, and nothing runs. Behind it, as a labelled layer against a subscriber that appears after the check: the options are fixed fields on a sealed null-prototype object, `stdio` takes Node's one normalised write, each entry is fixed and sealed, and `spawnfile` and `spawnargs` are read back by `===` (a difference kills the group and refuses, `vector-differs`) | "R2: while any subscriber is on Node's child_process channels, the binding never spawns…" (each channel; a swapped child handle; a forged stdout), "R2: a channel given an own hasSubscribers or publish… counts as observed", "R2: a spawn-channel subscriber that appears after the binding's check… cannot change its spawn…", "R2: such a late subscriber that rewrites what the child records it spawned…" | `systemd-spawn-observed`, `systemd-spawn-channels`, `systemd-spawn-observed-shape`, `systemd-options-fixed`, `systemd-options-sealed`, `systemd-stdio-entries-fixed`, `own-write-once`, `systemd-spawn-readback` |
| R2-2 | A call's end no longer rests on the globals. Dispatch's limit timer, its race and the handler's combined signal, and the server's verifier timer and race, use `setTimeout`, `clearTimeout`, `AbortSignal.any` and a race built from a captured `Promise` and `then`, all read at load (`own.ts`). SYS-14 states which captures it claims | "R2: a call ends at its limit, and its kept handle with it, though an earlier call replaced setTimeout, clearTimeout, Promise.race and AbortSignal.any", "R2: a verifier that never answers is still timed out at its limit, though setTimeout and clearTimeout were replaced" | `dispatch-captured-clock`, `dispatch-captured-race`, `dispatch-captured-signal`, `server-captured-clock`, `server-captured-race` |
| R2-3 | A cage and every handle it gives, and dispatch's facade, are bound to their call (SYS-15). Dispatch runs each handler inside its call's token (an `AsyncLocalStorage` whose methods are read at load). A use from another call, or from outside every call, throws `CageForeign` and is the node's `cage-foreign` row, naming the operation and no tool. SYS-15 states the limit: the token follows Node's async resources, not the call | "SYS-15 (R2): while a call runs, its handle and its cage serve it alone…", "SYS-15 (R2): the facade refuses another call's use while its own call runs…" | `cage-foreign-check`, `facade-foreign-check`, `dispatch-runs-in-call`, `dispatch-binds-cage`, `dispatch-foreign-row` |
| R2-4 | A run that opens the store and closes before its first row signs nothing (AU-33) | "AU-33 (R2): a run that opens the store and closes before its first row signs nothing…" (runs of 6, 0, 0 and 4 rows) | `store-empty-run-signs-nothing` |
| R2-5 | The 25 tests that assumed Linux means systemd now ask the binding. Where it cannot serve, each asserts SYS-2's refusal instead, and says so in its output | The 25 themselves, run in a Linux container with no service manager (§10.2) | (none: no control) |
| R2-6 | `journalStreamRefusal` requires standard output to be a socket (`S_IFSOCK`), as the journal's stream is. A FIFO or a regular file whose device and inode `JOURNAL_STREAM` names is refused | "AU-28 (R2): standard output must be a socket…" (a seam on every platform; a real FIFO, file and socket on Linux) | `journal-stream-socket` |
| R2-7 | Stated in `containment/RULES.md`, "Code in the node's process", by name: the cage's fs and net checks (F21); `push` in `Cage.list`; `EventEmitter.prototype.on`, `EventEmitter.init`, `call` and `apply`, and `Object.prototype.then`; the stdio handles and the spawn channels past their shape; the Function constructor reaching `getBuiltinModule`; the timers and races outside a call's end, by file; in dispatch, the handler's start, the `AbortController` and `addEventListener`; `await` reading `Promise.prototype.then`; and what carries a call's token. SYS-13's text now names more than `call` and `apply` | (note only) | (none) |

### 10.2 Measured

- **R2-1, what a subscriber holds** (Node 24.21, stub programs):
  - Node publishes the options after it sets `spawnfile` and `spawnargs` and normalises `stdio`, and before it reads
    `file`, `args`, `cwd`, `envPairs`, `stdio`, `uid` and `gid`. On `0257b03` a subscriber turned stdin into a
    descriptor of the node's own, and the child read it.
  - With the options fixed (`f6defef`), the adversarial pass still broke the spawn through the message's child:
    replacing the child's own handle's `spawn` ran `/bin/sh` with another environment while the binding reported a
    show, and replacing its `stdout` gave the binding a forged answer. That is why the check refuses any subscriber,
    and why the fixed options are now the layer behind it.
  - Node itself aborts (a native assertion, not an exception) on a `stdio` entry of type `fd` with no number, on a raw
    string entry, and on `ipc` set on a plain pipe. The tests write only shapes Node accepts, so that they fail by
    assertion.
  - A channel with no subscriber has `Channel.prototype`; Node swaps the prototype on the first subscribe and back on
    the last unsubscribe. That is what the check reads.
- **R2-5, the 25 tests:** run in a Linux container (`~/bin/capped-run`, 8 GiB, no network) with no `/run/systemd/system`
  and no `systemctl`, against the node's own build. On `0257b03` exactly 25 tests failed for want of a service
  manager; here all 25 pass, each asserting SYS-2's refusal. Of the suite there, the only failures were 10 tests of
  git and `ssh-keygen`, which the image lacks; none involves systemd. Rerun on this push's head: the same 10, and 29
  tests print the binding's SYS-2 refusal in place of their service-manager assertions.
- **R2-2, the bursts timer:** with `setTimeout` replaced by a function that returns a number, the server answered a
  timed-out verifier with 500, not 503: `transport/bursts.ts` calls `setTimeout(…).unref()`, which threw. That timer is
  outside a call's end and is named in R2-7's list (F31).

### 10.3 Deletion rows

- **20 new rows**, one for each new control (§10.1). Each stub was generated from the committed tree, applies, builds,
  and turns its named tests red by assertion.
- **15 existing stubs regenerated with the same deletion**, because the code they edit moved.
- **Every other row over a file this round changed** (its `touches`, its `tests` or its stub) was run as well, so a
  renamed test or a new layer masking an older control would show. All 199 went red by assertion.
- **Four rows missed on their first run, and were fixed before this push:**
  - `systemd-unit-after-dashes`: the stub dropped `--` where the vector is built but not where it is checked, so the
    read-back refused the spawn before any test could notice. The stub now drops it in both places, as one vector.
  - `systemd-stdio-entries-fixed` and `own-write-once`: the swap test turned a pipe entry that already held its handle
    into an fd, and Node then failed that socket outside the test. The test now leaves the pipes their handles.
  - `dispatch-captured-race`: the poisoned race never settled and attached nothing to its inputs, so the call's own
    deadline rejected unhandled and the test's close waited for ever. The poisoned race now takes each input's outcome
    and settles late.
- **Two exemptions**, each with its reason in `exempt.json`: dispatch's `end()` at the limit timer and at a disconnect.
  Both are labelled layers: the handler's settle ends the call anyway. The reason for AU-28's start wiring is
  corrected: until R2, "admits only a socket" was an overstatement; R2-6 makes it true.
- **Layers kept as rows.** The fixed options and the read-back are now behind the `spawn-observed` check, which would
  mask them. They keep their rows because their tests subscribe from a replaced `ChildProcess.prototype.spawn`, after
  the check, which is the one route left to them.

### 10.4 Findings · where · type · recommendation · decision-needed

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| F29 | R2-1's check refuses every service call while anything subscribes to Node's child_process channels, a tracing or APM agent included. This goes beyond fixing the options, which the round's item asked for: the adversarial pass showed fixed options leave the child itself to the subscriber | `containment/systemd.ts` `spawnObserved`, SYS-5 | decision | Keep: a watched spawn is a spawn someone else can change | Gate: confirm, or rule that a known tracer is admitted |
| F30 | A subscriber that appears after the check (from a replaced `ChildProcess.prototype.spawn`), or a replaced `Channel.prototype`, still reaches the child. The fixed options and the read-back cover the options, not the child's handle or streams | SYS-5, the stated limits | limit, the in-process class | The lockdown work order | Gate (with that WO) |
| F31 | With `setTimeout` replaced, a timed-out verifier is answered 500, not 503: `transport/bursts.ts` calls `setTimeout(…).unref()` at call time | `transport/bursts.ts` | limit, listed in R2-7 | The lockdown work order | No |
| F32 | With `AbortController` replaced, a call still ends at its limit, but the handler's own signal is not aborted. One whose constructor throws: the call is answered, with no `handler-timeout` row | `transport/dispatch.ts` `runHandlerOnce` | limit, listed in R2-7 | The lockdown work order | No |
| F33 | A call's token follows Node's async resources, not the call. Code shared between calls (a flusher, a queue) runs another call's closure as the first call's, and refuses the second call's own use there | SYS-15, `containment/call.ts` | limit, stated (widened after the change review) | The lockdown work order | Gate: confirm it stays a stated limit |
| F34 | With AU-33, an empty run under the file anchor signs nothing, so a crashed run's adopted rows stay unanchored on an idle node until the next row is written | `audit/store.ts` `#checkpointIfPending` | consequence | Keep: signing an empty run is what made a replay read clean | Gate: confirm |
| F35 | Dropping the first checkpoint of a later run reads clean when the run before it ended on seq 0: the sequence numbers run on, and the next checkpoint covers the dropped one's rows. Only the widened-window notice (exit 4) is lost | AU-32 | pre-existing, minor | Backlog | No |
| F36 | A forged non-`Buffer` chunk on the child's `stdout` throws inside the data listener, outside any promise, and so crashes the node. It is reachable now only by the route in F30 | `containment/systemd.ts` the stdout listener | hardening | Catch it as `malformed-output` | Backlog |
| F37 | The handles a factory's own cage (`cageFor`) gives are not bound to the call; the facade binds only the cage it fronts | SYS-15's limits | limit, stated | As F23 | No |

### 10.5 Gates (on the build host, in a capped scope)

- `npm run check`: green. Typecheck, lint, build, and every suite: the core's 119 files and 1,791 tests, and the
  rest.
- The deletion rows: the 20 new rows, the 15 regenerated stubs, and the 199 other rows over the files this round
  changed (§10.3), all red by assertion. The coverage detector is green over the real repository.
- The canonical vectors regenerate with no diff.
- The red proof: each R2 test was run against `0257b03`'s source with this branch's tests, and failed by its own
  assertion. The one regression guard, "R2: a call that made a refused reach and then held past its limit…", is green
  on both: it guards the limit's new end against the late-reach rows R1 fixed, not an R2 item.
- The binding's tests in a Linux container with no service manager (§10.2).
- The leak gate passes its self-test, the tree and the history.

### 10.6 Adversarial pass: an independent change review, and probes

- **The change review.** A fresh read-only reviewer (the `security-reviewer` agent) read the diff from `0257b03`.
  - **One finding, low, fixed in the text.** SYS-15's limit named only `AsyncResource.bind` and
    `AsyncLocalStorage.snapshot`. In fact any async resource made during a call (a timer, a queue, a pooled socket, an
    emitter) carries that call's token. SYS-15, the stated limits and `call.ts` now say so (F33).
  - **Checked and held:** AU-33's guard (a run with pending adoption signs nothing); the socket check (it fails
    closed); the captured timers and race (a non-native thenable from the verifier rejects, and so fails closed); and
    revocation at the limit's timer.
  - **Noted, not reported:** a factory's own cage's handles are not bound (F37). `approve` receives the bound cage
    outside the call's token, so a use there is refused, which fails closed.
- **The probes.** A general-purpose subagent attacked each fix with stub programs and loopback only, from `f6defef`.
  - **R2-1: broke.** Through the channel message's child, not its options (§10.2). This is fixed by the
    `spawn-observed` check, and both reproductions are now cases of its test.
  - **R2-2: held.** Each of `setTimeout`, `clearTimeout`, `Promise.race`, `AbortSignal.any` and `Date.now` was replaced
    by a plausible, a throwing or a never-settling version, alone and all together. In every case the call was 500 at
    its limit, its handle was revoked, its signal was aborted, and the next call was 200. `AbortController` is the
    exception (F32).
  - **R2-3: held.** Another call's use, a listener fired by another call, a thenable awaited by another call, a
    module-level timer, and a use after the call were each refused. The call's own uses through timers, immediates,
    file and stream callbacks, emitters and pooled sockets were allowed. A shared flusher carries the first call's
    token (F33).
  - **R2-4: held.** About 750 seeded sequences of runs (0 to 7 rows, checkpoints every 1 to 4, closed or crashed,
    with empty runs). No honest sequence read as tampering, and every drop, duplicate, swap and end-replay of a line
    was caught, with one minor exception (F35).
  - **R2-6: held.** A regular file, `/dev/null`, a shell pipe and a FIFO were refused, as were an unset or
    zero-padded `JOURNAL_STREAM` and another socket's numbers. Only a socket whose device and inode it names passes.

### 10.7 Reduction pass (diff; a fresh subagent proposed, the builder applied)

Reduction pass (diff): −4 lines net · 1 duplicate mechanism removed · 0 dead paths removed · 5 protected kept · 9 findings above.
- **Removed:** `sealOwn`'s wrapper. It is now the captured `Object.preventExtensions` itself, as `freezeOwn` is the
  captured `Object.freeze`.
- **Removed while building:** five helpers added for R2-2 and R2-3 and then found unneeded (`resolvedOwn`,
  `rejectedOwn`, `AbortControllerOwn`, `abortOwn`, `onceOwn`). The facade's captured reject went with them.
- **Kept, each checked against its callers:** `writeOnceOwn`'s `settle`, which is passed two different functions;
  the write-once `socket`, which Node writes after the spawn; `fixAllOwn`; `anySignalOwn`, whose point is its capture;
  and the labelled layers (the fixed options, the read-back, `vectorIsFixed`, and dispatch's `end()` at the limit and
  at a disconnect).

## 11. R3: the second re-test fix round

Two reviewers re-tested `a878f5e`. They answered no to the priority question, and every R2 fix held. The R3 items lie
beside those fixes. R3-1 to R3-10 are fixed on this branch, and R3-11 is stated in the rules files. Each fix has a
committed test that fails on `a878f5e` by its own assertion and passes here, and a deletion row for each control it
adds (§11.3). F29's, F33's and F34's decisions stand as the R2 code has them. No real service was touched: every
binding test runs stub programs.

### 11.1 Item · fix · test · row

| R3 | Fix | Test (red on `a878f5e`, green here) | Deletion row |
|---|---|---|---|
| R3-1 | A resumed run's pending adoption is cleared only after its `audit-resumed` row is written. A first write that throws leaves it pending, so the run signs nothing at close, and its next row tries the adoption again. After the adversarial pass (F41), a row also counts as written only when all of it is: the store writes on after a short count until the row is whole or a write throws, and a write that fails after part of a row stops its appends, so the torn row stays the final line (AU-33, AU-3) | "AU-33 (R3): a run whose first write fails (ENOSPC) signs nothing at close…" (journal anchor and file anchor), "AU-33, AU-3 (R3): a run whose first row the disk takes only part of…" | `store-adoption-after-write`, `store-row-written-whole`, `store-torn-row-stops` |
| R3-2 | The verifier's answer is adopted first, as a native promise's resolve adopts it, then raced on the captured race. A throw, a rejection or a throwing `then` is the node's `verifier-contract` line, reason `verifier-threw` (500). The delegated approver's verifier is adopted the same way, and moved to the captured clock and race (auth G6) | "R3: the verifier's answer is adopted…" (200 for a thenable and a plain verdict, 503 for a thenable that never settles, 500 with its line for a throwing `then` and a throwing verifier); in `delegated-verifier.test.ts`, a thenable and a plain verdict, and the 5 s bound with `setTimeout` and `Promise.race` replaced | `server-verifier-adopted`, `server-verifier-contract`, `approval-verifier-adopted`, `approval-captured-clock`, `approval-captured-race` |
| R3-3 | `replace` checks its cage again, live and for its own call, just before its rename, with no `await` between. Refused, the temporary file is removed and the use is the node's `cage-revoked` row | "R3: a replace its handler did not await is refused before its rename once the call has ended…" | `cage-replace-recheck` |
| R3-4 | The facade's `reached` runs `live` and the foreign check like every other method (kind `cage`, operation `reached`). Dispatch keeps its own read | "R3: a cage's record of reaches is read only by its own call while it runs…" | `facade-reached-live` |
| R3-5 | The cage ends in the same synchronous step as dispatch reads its reaches, on the ok path and on the throw or limit path. A reach lands before the read, and fails the call, or after the end, and is `cage-revoked` | "R3: a refused reach a handler makes k microtasks after it returned, for k from 0 to 12…", and the same after it threw | `dispatch-end-at-read-ok`, `dispatch-end-at-read-throw` |
| R3-6 | Between Node's `new ChildProcess()` and the spawn: `_handle` must be an own data field holding an object of the Process prototype read at load, with no own `spawn`, and that prototype's `spawn` must be the one read at load. The `spawn` is then fixed on the handle. A constructor an inherited setter broke, or any failed clause, is `spawn-observed`, and nothing runs (SYS-5) | "R3: an inherited _handle setter or an async_hooks init hook that takes the child's handle gets the call refused (spawn-observed)…" (seven cases), "R3: the handle's spawn, once checked, is fixed…" | `systemd-handle-construct`, `systemd-handle-own-data`, `systemd-handle-prototype`, `systemd-handle-no-own-spawn`, `systemd-handle-proto-spawn`, `systemd-handle-checked`, `systemd-handle-spawn-fixed` |
| R3-7 | `timerHolds` (`own.ts`): after `setTimeoutOwn`, the timer's own data `_onTimeout` must be the callback and `_idleTimeout` the delay as Node keeps it; otherwise the limit is reached at once. At dispatch (a `handler-timeout` before the handler runs), the server's verifier deadline (503), the delegated approver, and the binding (`timeout`) | "R3: a limit whose timer an inherited _onTimeout setter took…", "R3: a limit whose delay an inherited _idleTimeout setter stretched…", "R3: a verifier deadline whose timer…", "one whose 5 s timer…", "R3: a binding limit whose timer…" | `dispatch-timer-holds`, `server-timer-holds`, `approval-timer-holds`, `systemd-timer-holds`, `timer-holds-delay` |
| R3-8 | The call token's own `getStore` and `enterWith` are fixed at load, since Node's `run` looks both up on its receiver. Dispatch reads the reaches through the method read at the call's start and the captured apply, not `Function.prototype.bind` | "R3: a replaced AsyncLocalStorage.prototype.enterWith…", "…getStore…", "R3: a replaced Function.prototype.bind does not hide a refused reach…" | `call-fixed-enter-with`, `call-fixed-get-store`, `dispatch-reached-captured` |
| R3-9 | The output cap kills the group, destroys the pipes and settles, as the timeout does (one `halt`) (SYS-7) | "SYS-7 (R3): a call that reaches its output cap settles at once, though a grandchild in a session of its own keeps the output open" | `systemd-settle-at-limit` (its stub now removes the shared settle; this test added to its names) |
| R3-10 | Two R2 tests that were binding-gated have platform-true copies on a `cage.open` handle. The two real-manager tests skip through the runner (`t.skip` with the reason), and `scripts/test.mjs` counts a skip only in a file `DECLARED_SKIPS` names, while its condition holds; the summary line names each | "R3: a call ends at its limit, and the cage it kept with it…" and "R3: while a call runs, its cage serves it alone…" (every platform; green on both trees, as copies of tests that held); "the real-manager tests, declared, skip where CLEARSEAL_SYSTEMD_TESTS is not 1…" (`tooling/runner.test.ts`) | The first copy is named on the three `dispatch-captured-*` rows, the second on `dispatch-runs-in-call` (§11.3); the runner is tooling, listed in `unlisted.json` |
| R3-11 | Stated in `containment/RULES.md` (SYS-5, SYS-7, SYS-13, SYS-14, SYS-15 and the stated limits), `audit/RULES.md` (AU-32, AU-33) and `auth/CHECKS.md` (G6) | (note only) | (none) |

### 11.2 Measured

All on Node 24.21, with stub programs; nothing ran against a real service.

- **What Node's constructors assign:**
  - `Timeout`: `_idleTimeout`, then `_idlePrev`, `_idleNext` and `_idleStart`, then `_onTimeout`, each an own data
    field. A delay outside 1 to 2^31−1 becomes 1.
  - `ChildProcess`: `_handle = new Process()`, then the handle's owner symbol. A setter that swallows the handle makes
    the constructor throw a `TypeError`.
  - A probe child made at load, never spawned, keeps no event loop alive.
- **R3-6 on `a878f5e`:** in each of the six ways the test took the handle when it was run there, the swapped `/bin/sh`
  ran, and the call ended in `malformed-output`, or a `TypeError` for the swallowed handle. A seventh case, another
  object in the handle's place, was added afterwards so that the prototype clause has a case of its own; its row
  holds it. Here each case is `spawn-observed`, and nothing runs. On `a878f5e`, a `spawn` swapped after the check
  ran its program too; here the fixed `spawn` refuses the swap.
- **R3-8:** a sweep of the built-ins the call token's `run` and `inCall` touch. On `a878f5e` a replaced
  `AsyncLocalStorage.prototype.getStore` and `.enterWith` are each called during a run; here neither is.
- **R3-5:** a refused reach k microtasks after the handler returns, k from 0 to 12:
  - here, k 0 to 3 are `containment-refused`, and k 4 and above `ok` with the node's `cage-revoked` row;
  - after a throw on `a878f5e`, k = 4 left an `error` outcome beside the call's own `containment-refused` row.
- **R3-7 and R3-9 on `a878f5e`:** the binding's stolen limit ran its child after 5,008 ms. Its output cap settled
  only after 4,009 ms, when the grandchild let the pipes go. Here both settle at once.
- **R3-10:** `node:test` reports a skipped test as `test:pass` with `skip` set to its reason, and counts it as
  skipped, not passed. The runner reads that event.

### 11.3 Deletion rows

- **27 new rows**, one for each new control (§11.1). Each stub was generated from the committed tree, applies,
  builds, and turns its named tests red by assertion.
- **20 existing stubs regenerated with the same deletion**, because the code they edit moved. Two of them
  (`audit-chain-link`, `audit-principal`) were regenerated a second time after F41's fix.
- **Rerun as well:** every other row over a file this round changed (its `touches`, its `tests` or its stub). That
  was 253 rows over the tree at the first run. After later changes, every row over the files they touched was rerun:
  the 40 over the store, its test and the clock tests, and the 14 over `call-bounds.test.ts`. All went red by
  assertion.
- **One row was red for the wrong reason, and is fixed.** `dispatch-captured-clock` went red because R3's
  `timerHolds` caught the poisoner's bare replacement timer, so the handler never ran and nothing was kept. The
  poisoner in both clock tests now forges a timer that holds what it was given, and the row is red because the call
  is not ended at its limit.
- **Six rows missed on their first run, and were fixed before this push:**
  - `server-captured-clock` and `approval-captured-clock`: R3's `timerHolds` saw through the tests' replaced
    `setTimeout`, which returned a bare timer, so the limit still came, at once. The replacement now forges a timer
    holding what it was given, which only the clock captured at load gets past. The captured clock is still a
    control: `timerHolds` alone does not stop a forged timer.
  - `cage-foreign-check`, `facade-foreign-check` and `dispatch-runs-in-call` were named on the platform-true copy of
    the foreign-use test. It goes through the facade, so the facade's check and the cage's each cover the other, and
    it left the first two rows. Its name also said the call's own use runs, but its keeper never used its cage; it
    now does, and the copy holds `dispatch-runs-in-call`.
  - `approval-verifier-adopted`: the test was red under the stub by a `TypeError`, not by an assertion. It now
    compares the outcome.
- **Coverage:** G6 is named by `server-verifier-adopted`. `tooling/runner.test.ts` is in `unlisted.json`, since it
  tests the runner and no control. The detector is green over the real repository.

### 11.4 Findings · where · type · recommendation · decision-needed

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| F38 | An inherited accessor for `spawnfile` or `spawnargs` runs inside Node's own `spawn`, after the binding's handle check and before Node calls the handle. It replaces the child's `_handle`, and another program runs on Node's handle while the row says `ok`; the read-back passes. Measured here and on `a878f5e` | `containment/systemd.ts`, SYS-5 | limit, in-process class (stated after this pass) | The lockdown work order. A narrower step is to define the child's own `spawnfile` and `spawnargs` before the spawn, so no inherited accessor runs there; F39 would remain | Gate: the lockdown WO, or the narrow step now |
| F39 | An `async_hooks` init hook on a stdio pipe, which Node makes inside its `spawn`, reaches the child through the handle it was given at construction, and does what F38 does. Measured here and on `a878f5e` | SYS-5, the stated limits | limit, in-process class | The lockdown work order (the spawn out of process) | Gate (with that WO) |
| F40 | A cage operation in flight when its call ends carries on. A `replace` whose rename the thread pool had not yet run lands after the call was answered `ok`. A refusal its later check records (CNT-7) is a `containment-refused` row in the call's name, written after the call's `ok` row. R3 narrows it: in the probe's 30 paced trials, a landing after the end fell from 18 on `a878f5e` to 2 here (the builder's rerun here: 3 of 33) | `transport/dispatch.ts`, `containment/cage.ts`, SYS-14 | limit (stated after this pass), also on `a878f5e` | Dispatch waits for its cage's operations in flight, within the call's limit, before it reads the reaches | Gate: build it, or keep it stated |
| F41 | The store ignored `writeSync`'s count. A full disk that took part of the `audit-resumed` row and failed the next write left the adoption cleared, and the run signed the crashed run's rows at close. Measured with `ulimit -f`, here before the fix and on `a878f5e`. The late change review of the fix then found that the store kept appending after a torn row, so the next row fused onto it in the middle of the log | `audit/store.ts`, AU-33, AU-3 | defect, fixed in this round (beyond R3-1's letter, within its aim) | A row counts only when it is whole (`store-row-written-whole`). The store writes nothing after a torn row (`store-torn-row-stops`): verify names it as a torn final line (exit 3), and the next start refuses the log (AU-20) | Gate: confirm the addition |
| F42 | A verdict is a plain object. An inherited `then` on `Object.prototype` that answers only for a refused verdict turned a wrong bearer into an authenticated request, under a principal of its choosing, recorded in the tool-call row. Measured here and on `a878f5e`. The verifier's own promise reads it, before any code of the core's | auth G6, the stated limits | limit, in-process class | The lockdown work order | Gate (with that WO) |
| F43 | `scripts/test.mjs` now counts a skip in `systemd-real.test.ts`, by name and reason, where `CLEARSEAL_SYSTEMD_TESTS` is not 1. Every other skip still fails the run. This is how R3-10's "skipped through the runner" is built | `scripts/test.mjs` `DECLARED_SKIPS` | decision | Keep: the count now says what did not run | Gate: confirm the runner may count a declared skip |
| F44 | The node's and the delegated approver's verifier calls carry the same adopt, deadline, race and clear, twice | `transport/server.ts`, `approval/service.ts` | reduction, not applied | One helper, when the lockdown work order reworks this path. Merging now would retire eight rows `rows.lock` holds | No |

Not in R3, as ruled:
- `async_hooks` forging output through the spawn's pipes: the lockdown work order. F39 widens it: a hook can also
  swap the handle.
- `defaultCageFor` is exported and builds a live effect for any domain its caller passes: the lockdown work order,
  to restrict it to admitted domains or stop exporting it.
- F35: backlog, and now a stated exception in AU-32.

F29, F33 and F34 stand as the R2 code has them.

### 11.5 Gates (on the build host, in a capped scope)

- `npm run check`: green. Typecheck, lint, build, and every suite: the core's 122 files and 1,817 tests, with the
  two real-manager tests skipped as declared, and the rest.
- The deletion rows: the 26 new rows, the 20 regenerated stubs, and every row over the files this round changed
  (§11.3), all red by assertion. The coverage detector is green.
- The canonical vectors regenerate with no diff.
- The red proof: each R3 test was run against `a878f5e`'s source with this branch's tests, and failed by its own
  assertion. Four tests are green on both trees, as expected:
  - "a thenable, a plain verdict and a native promise are each taken as the verdict": `a878f5e` raced on the
    global `Promise.race`, which adopts. The test guards the adoption the captured race now needs, and its row
    holds it;
  - the two platform-true copies (R3-10), of tests that held;
  - the runner's "a skip in a file no declaration names fails the run", which held before R3 as well.
- The core's tests in a Linux container (`~/bin/capped-run`, 8 GiB, no network) with no `/run/systemd/system` and
  no `systemctl`, on this branch's source at `3406e51`. The head differs from it in this file; in the Windows fix below, which changes only `call-bounds.test.ts`'s temporary paths and how the runner prints a declared skip; and in the store's stop after a torn row and the clock tests' forged timer (§11.3, F41). None of those touches the binding. Of
  1,729 tests, 1,717 passed and the two real-manager tests skipped as declared. The 10 failures are the same 10 as
  in R2: tests of git and `ssh-keygen`, which the image lacks, and none involves the binding. 36 binding tests print
  SYS-2's refusal in place of their service-manager assertions, and the platform-true copies (R3-10) ran and passed.
- The leak gate passes its self-test, the tree and the history.
- **CI, first push (`37ae46c`):** Linux, the deletion shards and provenance were green; Windows failed three new
  tests.
  - `call-bounds.test.ts` stripped the drive from a temporary directory on a drive other than the working one, so the
    cage and `fs` looked on the wrong drive. It now makes its directory under `/tmp`, which Windows reads on the
    current drive, as the containment tests do.
  - The runner printed a declared skip's file with the platform's separator. It now prints the path as
    `DECLARED_SKIPS` spells it.
  - The 14 rows over `call-bounds.test.ts` were rerun, all red by assertion.

### 11.6 Adversarial pass: an independent change review, and probes

- **The change review.** A fresh read-only reviewer (the `security-reviewer` agent) read the diff from `a878f5e`. It
  found nothing.
  - Checked and held: the store's adoption guard (close and the timer both sign only with no adoption pending); the
    verifier's adoption, each failure failing closed with no stray rejection; `timerHolds`, read from own data
    descriptors only; the end at the read of the reaches; the replace's re-check, its temporary file removed; the
    handle check; the cap's settle; and the runner's one declared file.
  - Noted: an `AsyncLocalStorage` built on Node's older store may look up other members at a run. The probes below
    replaced `Map.prototype.get` and `has` against Node 24's context frame, and changed nothing: Node reads the
    frame through its own captured copies.
- **The probes.** A general-purpose subagent (on Opus, for judgement) attacked each fix with stub programs and
  loopback only, here and on `a878f5e`. The builder reran A1 to A4 on this branch, and each reproduced.
  - **R3-6: beaten twice, after the check** (F38, F39). R3-6 asked for the handle at construction, and that holds. The
    rules now state what Node's own `spawn` leaves open.
  - **R3-3 and R3-5: beaten by an operation in flight** (F40), stated.
  - **R3-1: beaten by a short write** (F41), fixed.
  - **Outside the brief:** a verdict's inherited `then` (F42), stated.
  - **Held:** R3-8 (`Map.prototype.get` and `has` against the context frame); R3-10 (an undeclared file that imports
    the declared one and skips fails the run); R3-3 against a handler that returns at once or after 0 to 24 event
    loop turns (50 of 50 refused); R3-1 against a first write that fails outright.

- **A late change review.** The whole-row write (F41) came after the reviews above. A second fresh `security-reviewer`
  read that change, and the runner's one-line fix, from `046d64d`. It found one issue, low: after a torn row, the
  store kept appending. That is fixed (F41), with a row. It confirmed that the loop never writes a row twice, never
  loops forever, and never signs a row it did not write whole.

### 11.7 Reduction pass (diff; a fresh subagent proposed, the builder applied)

Reduction pass (diff): nothing to remove · 0 duplicates removed · 0 dead paths removed · 2 protected kept · 1 finding above (F44).
- **Not applied:**
  - The verifier helper (F44): it would merge controls, and so retire rows.
  - Removing `handleIsNodes`'s prototype-`spawn` clause: the fixed `spawn` would shadow a replaced one, but the call
    would then run, not be refused and audited, and SYS-5 states the refusal.
  - An own-data-descriptor helper shared by `timerHolds` and `handleIsNodes`: about 0 lines net.
- **Kept, each checked:**
  - the labelled `end()` layers in dispatch;
  - `halt`, which already merged the timeout and the cap;
  - the `steered` branch, which runs before the handler, as the timeout's catch cannot;
  - both fixed `AsyncLocalStorage` methods, since Node's `run` looks up both.

## 12. R4: the third re-test fix round

Two reviewers re-tested `595a015`. Both answered no to the priority question, and R3-1 to R3-9 held. R4-1 to R4-6 are
fixed on this branch, and R4-7 is stated in the rules files. Each fix has a committed test that fails on `595a015` by
its own assertion and passes here, and a deletion row for each control it adds (§12.3). The gate's rulings on F29,
F33, F34, F40, F41 and F43 stand. No real service was touched: every binding test runs stub programs.

### 12.1 Item · fix · test · row

| R4 | Fix | Test (red on `595a015`, green here) | Deletion row |
|---|---|---|---|
| R4-1 | The file anchor writes each checkpoint line with the log's own whole-line write (`writeWhole`, `audit/store.ts`): on through a short count until the line is whole or a write throws. After a write fails mid-line it takes nothing more, so its append fails, `audit verify` names the torn final line (exit 3), and the next start refuses the anchor (AU-3, AU-20). The journal anchor already looped (`journal.ts`) | "AU-3, AU-20 (R4): a file anchor whose checkpoint line the disk takes only part of…" (a write seam: a short count, then EFBIG); on Linux, "AU-3 (R4): under a real file-size limit (ulimit -f)…" (a child under `ulimit -f 1`) | `anchor-written-whole`, `anchor-torn-stops`; `store-row-written-whole` now names both tests too, since its stub breaks the shared write |
| R4-2 | `scripts/test.mjs` fails a skipped suite declared nowhere, naming it (Node's summary counts neither the suite nor its tests). It refuses to run when its arguments, `process.execArgv` or `NODE_OPTIONS` carry `--test-name-pattern`, `--test-skip-pattern` or `--test-only` in either spelling, or a Node config file (F45) | "a skipped suite in a file no declaration names fails the run…"; "a test filter in … is refused, and nothing runs" (eight routes) (`tooling/runner.test.ts`) | `runner-suite-skip-counted`, `runner-filter-refused` (`scripts/test.mjs` is now a named test-code control) |
| R4-3 | The binding kills the group by number only until Node reaps the child: a listener put first on `exit` marks the reap, and a limit or the cap after it kills nothing (SYS-7). The read-back kill after the spawn runs before any reap, in the same step, and is unchanged | "SYS-7 (R4): once Node has reaped the child, its limit kills nothing by the child's number…" (a stub that exits at once, leaving a process in its group holding the pipes) | `systemd-no-kill-after-reap` |
| R4-4 | `READ_ONLY_MODES`, an exported mutable set, is gone. `isReadOnlyMode()` (a literal compare) is the one check, for the cage and the reach harness. The package's entry point never exported the set | "R4: what counts as a read_only tool's write is no export anyone can widen…" (adds `"w"` to every set and array `cage.ts` and `harness.ts` export) | `read-only-mode-not-exported`; `read-only-mode` regenerated |
| R4-5 | One function reads a verifier's answer once (`readVerdict`, `transport/verifier.ts`). An answer that is no object is `not-a-verdict`, one whose fields throw is `verdict-unreadable`, and `ok` without a non-empty principal id is `ok-without-principal`: each a `verifier-contract` breach (500), never a `transport-error`. The principal is read once. Each deadline answers a private symbol, so a verifier's `"timeout"` is `not-a-verdict`, not the deadline. On the approval and window routes a breach (`verifier-threw` included) is 500, counted by its reason in the burst row and charged to the address, as the transport does (G6) | "R4: an answer that is no verdict, or cannot be read…" (seven cases, `refusal-audit.test.ts`); "R4: a delegated approver's verifier that breaks its contract…" (seven cases on the approval routes, one on a window route, `delegated-verifier.test.ts`) | `verdict-not-an-object`, `verdict-unreadable`, `verdict-principal-read-once`, `verdict-ok-without-principal`, `server-verdict-contract`, `server-timed-out-sentinel`, `approval-verifier-contract`, `approval-timed-out-sentinel`, `listener-contract-counted`, `routes-contract-counted` |
| R4-6 | The binding arms its limit's timer and checks it (`timerHolds`) before the spawn; a timer that does not hold refuses `timeout` with nothing spawned. Every refusal from there to the spawn clears it | "R4: a limit whose timer does not hold is refused before the spawn…" (show and restart; spawns counted on `ChildProcess.prototype.spawn`) | `systemd-timer-before-spawn`; `systemd-timer-holds` regenerated at the new check and names this test too |
| R4-7 | Stated in `containment/RULES.md` (SYS-5, SYS-7, SYS-13, the inherited-accessor limit, the reach harness's settle) and `auth/CHECKS.md` (G6). Each either/or is stated, not built (§12.2) | (statement only) | (none) |

### 12.2 R4-7: what was stated, and how each was checked

Each was reproduced on this branch before it was written; the numbers are from those runs.

- **SYS-7, a restart's two steps.** A restart runs its `show` step under the restart's own limit and cap, then the
  restart under the same limit again: up to twice the limit (120 s at the defaults). Stated, not split (read from
  `#run`, whose limit is the operation's, not the vector's).
- **SYS-13, refusal-path reads.** The `argument` refusal formats its bound with the global `String`, and
  `unit-differs` quotes systemd's name with the global `JSON.stringify`. Both run after the decision to refuse, so a
  replaced one changes the message or throws in its place; the call is refused either way. Stated, not captured.
- **SYS-5, a look-alike handle.** An inherited `_handle` setter that put a Proxy over Node's handle passed the shape
  check; Node's `spawn` then threw `Illegal invocation`, the call was refused `spawn-failed`, and the stub never ran.
  Stated: the clause checks shape, not identity, and nothing runs either way.
- **The limit timer's other fields.** With an inherited `_idleStart` accessor, a binding call with a 333 ms limit
  ran its 5 s program to the end and answered `ok` at 5 s; `timerHolds` passed. Stated exactly (it reads `_onTimeout`
  and `_idleTimeout` only), for CSR-WO-3004; the other fields are not required to be own data.
- **The steered verifier deadline.** With the deadline's `_onTimeout` steered at the transport, a plain verdict
  answered 200 and a native promise 503. Stated in G6.
- **The reach harness's settle.** A handler that left a 80 ms timer writing outside every root passed the harness,
  and the write happened after it. Stated in the containment limits.

### 12.3 Deletion rows

- **17 new rows**: 16 for the new controls (§12.1), and `verdict-ok-without-principal` for a check that had no row
  before and moved into `readVerdict` this round (F48). Each stub was generated from the committed tree, applies, builds,
  and turns its named tests red by assertion.
- **27 existing stubs regenerated**, because the code they edit moved or changed: 15 with the same deletion, 12
  rewritten against the new text with the same effect (`approval-captured-race`, `approval-verifier-adopted`,
  `outage-503`, `read-only-mode`, `server-captured-race`, `server-verifier-adopted`, `store-row-written-whole`,
  `systemd-group-kill`, `systemd-handle-construct`, `systemd-timer-holds`, `verifier-timeout`,
  `window-requests-verified-only`).
- **Rerun as well:** every row over a file this round changed (its `touches` or its `tests`): 250 rows, the new ones
  among them. On the first pass 249 went red by assertion, each on its own control's tests, and one stayed green:
  `cage-symlink-leaf`, whose regenerated stub had lost its second hunk. A hunk count against `595a015` found one more,
  `approval-unauthenticated-aggregated`, red on its first hunk alone. Both were regenerated whole and rerun red, so
  all 250 are red as named. Every other regenerated stub keeps its hunk count.
- **A local run, not a defect:** three of the six local streams first stopped at their baseline. Two streams ran
  `containment/reach.test.ts`, which uses a fixed temporary root, at once. Its rows were rerun in one stream, all red.
  CI runs each shard on its own runner.
- **Coverage:** `tooling/runner.test.ts` left `unlisted.json`: its rows now hold it. G6 stays on one row
  (`server-verifier-adopted`). The detector is green over the real repository.

### 12.4 Findings · where · type · recommendation · decision-needed

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| F45 | A Node config file carries test filters the arguments never name: `--experimental-config-file=<file>`, or `--experimental-default-config-file` with a `node.config.json` in the working directory, whose `nodeOptions` held `test-skip-pattern` and dropped a failing test (measured, Node 24). Found by the builder's own probe; the change review noted the same gap. An env file's `NODE_OPTIONS` was already caught | `scripts/test.mjs` | defect in R4-2's fix, fixed in this round | The runner refuses both flags, with a test each | Gate: confirm the addition |
| F46 | After R4-3 a process the child left in its group, still running once the child exited and was reaped, is not killed at the limit or the cap. Before R4 the group kill reached it; and once the group had no member left, the same kill could reach whatever group had reused the number, which is what R4-3 closes. The call still settles | SYS-7 | limit, as ruled (stated) | Killing such a process safely needs the group held by something that cannot be reused (a cgroup per call, or the spawn out of process): with CSR-WO-3004 | No |
| F47 | The R4-4 report said the set also widened the cage's own check. At `595a015` the cage compared `mode === "r"` and never read the set, so that half did not reproduce; the harness half did, and is fixed. The cage now calls the same function | `containment/cage.ts` | note | None | No |
| F48 | The verifier's `ok`-without-principal check had no deletion row before R4 | `transport/server.ts`, now `readVerdict` | coverage gap, fixed | `verdict-ok-without-principal` | No |
| F49 | `TIMED_OUT` is declared in both `server.ts` and `service.ts`, beside the race F44 leaves duplicated | `transport/server.ts`, `approval/service.ts` | reduction, not applied | Fold into F44's helper when that is reopened | No |

Not in R4, as ruled: the in-process class goes to CSR-WO-3004. F29, F33, F34, F40, F41 and F43 stand.

### 12.5 Gates (on the build host, in a capped scope)

- `npm run check`: green. Typecheck, lint, build, and every suite: the core's 122 files and 1,846 tests, with the
  two real-manager tests skipped as declared, and the rest. The runner's own tests (11) are among them.
- The deletion rows: the 17 new rows, the 27 regenerated stubs, and every row over the files this round changed
  (§12.3), all red by assertion. The coverage detector is green.
- The canonical vectors regenerate with no diff.
- The red proof: each R4 test was run against `595a015`'s source with this branch's tests, and failed by its own
  assertion, with one exception. The transport's Proxy case ("a Proxy that throws on every read") is green on both
  trees. Adoption reads `then` first, so `595a015` already refused it as `verifier-threw`. It guards that reason,
  which `readVerdict` must not change.
- The core's tests in a Linux container (`~/bin/capped-run`, 8 GiB, no network) with no `/run/systemd/system` and
  no `systemctl`, on this branch's source at `407de57` (the head differs only in this file). Of 1,758 tests, 1,746
  passed and the two real-manager tests skipped as declared. The 10 failures are the same 10 as in R2 and R3: tests
  of git and `ssh-keygen`, which the image lacks, and none involves the binding. 38 binding tests, the two R4 tests
  among them, print SYS-2's refusal in place of their service-manager assertions.
- The leak gate passes its self-test, the tree and the history.
- CI runs on this push on every platform, Windows included; the PR carries its result.

### 12.6 Adversarial pass: an independent change review, and probes

- **The change review.** A fresh read-only reviewer (the `security-reviewer` agent) read the diff from `595a015` to
  `4e8a5b4`. It found nothing. The config-file refusal (F45) came after it and had no independent review; its tests
  and row are above.
  - Checked and held: `writeWhole` advances on every pass and never writes a byte twice, and the anchor refuses
    everything after a torn line; the timer is armed and checked in the same step as the spawn, and every early
    refusal clears it; `reaped` is set from Node's synchronous `exit`, so it is never set before a kill is needed;
    `readVerdict` reads each field once, and a null `unavailable` is caught as unreadable; the deadline's symbol;
    the runner's checks run before anything else.
  - Its two threat-model notes, that SYS-7 now names the process left in the group and that G6 names the counted
    approver breach, are in this round's rules text. Its gap, a filter in a Node config file, is F45.
- **The builder's probes.** Each R4-7 statement was reproduced (§12.2). On the runner: an env file's `NODE_OPTIONS`
  is seen; a config file is not, and is now refused (F45); `--test-shard` drops nothing through `run()`; a todo
  suite is already counted as todo.

### 12.7 Reduction pass (diff; a fresh subagent proposed, the builder applied)

Reduction pass (diff): nothing to remove · 0 duplicates removed · 0 dead paths removed · 1 protected kept · 1 finding above (F49).
- The round's own changes reduce: the log's write loop and the anchor's are one function, the cage and the harness
  share one read-only check, and the transport and the approver share one reading of a verdict.
- **Declined:** deleting the comment above the cage's mode check. It says no patchable `Set.prototype.has` stands in
  the path, which test A6 holds; the function's own comment says only why it is no export.
- **Kept:** `readVerdict`'s `id` beside `principal`, which carries the string already checked so the approver never
  reads `principal.id` again.

## 13. R5: the last re-test fix round

Two reviewers re-tested `e616445`. Both answered no to the priority question, and R4-1, R4-3, R4-4 and R4-6 held.
R5-1 to R5-7 are fixed on this branch, and R5-8 is stated in the rules files. Each fix has a committed test that
fails on `e616445` by its own assertion and passes here, and a deletion row for each control it adds (§13.3). No real
service was touched: every binding test runs stub programs.

**The disclosure rule (the gate's ruling for R5) governs this section.** Each entry here gives the kind of defect and the
remedy; how to reproduce one, route by route, lives only in the tests' code. In this push the rules files' stated limits were
cut to class level as well (§13.2). §9 to §12 stand as written.

### 13.1 Item · class · fix · test · row

| R5 | Class | Fix | Test (red on `e616445`, green here) | Deletion row |
|---|---|---|---|---|
| R5-1 | Runner verdict: a run could pass with a test that did not, through settings the runner did not make, failures outside its counts, or passes that were not plain | `scripts/test.mjs` rebuilt on three rules, not one more flag. **Only what it sets:** it refuses a non-empty `NODE_OPTIONS`, any option given to Node itself, anything but one glob, and a Node config file in its working directory; the test processes get its environment without any `NODE_*` variable. **Any failure fails the run:** every failure event Node reports (a test, a suite, a hook, at any depth) fails it, and the counts must also be clean. **Only a plain pass passes:** todo, expected failure and any undeclared skip fail it. A declared file runs on its own, so a declared skip is matched by the path the runner passed and the exact declared name, never by the file an event names | `tooling/runner.test.ts` "CSR-WO-3003 R5: the runner runs only with what it sets…": rule 1 (five tests), rule 2 (one, over six fixtures), rule 3 (four) | `runner-node-options-refused`, `runner-node-own-options-refused`, `runner-one-glob-only`, `runner-config-file-refused`, `runner-env-without-node-vars`, `runner-any-failure-fails`, `runner-todo-fails`, `runner-expect-failure-fails`, `runner-skip-by-own-file`, `runner-skip-exact-name`; `runner-filter-refused` and `runner-suite-skip-counted` regenerated |
| R5-2 | Principal identity: what was served and audited could differ from what was checked | `readVerdict` returns a frozen copy with no prototype holding the id as checked. The transport serves and audits the copy alone, and the delegated approver uses the same id (G6) | `refusal-audit.test.ts` "R5: the principal served and audited is the copy checked…" (two tests) | `verdict-principal-copied` |
| R5-3 | Checkpoint count: a whole anchor line whose sync failed was signed again later | A checkpoint line written whole counts as written though its fsync failed (`AnchorUnsynced`): the store counts it and writes nothing more. The next start reads the anchor by AU-24's rule, stated (AU-3, AU-24) | `journal.test.ts` "AU-3, AU-24 (R5): the store stops after the failed fsync…" (an fsync seam on the anchor) | `anchor-unsynced-counts`, `anchor-unsynced-stops` |
| R5-4 | Torn-tail classification: a crash-shaped final row could be reported as tampering | Only complete lines are decoded, strictly; bytes after the last newline are a torn tail, valid UTF-8 or not, and one that is not UTF-8 is never read as a row (AU-20). One function serves the store's start, `audit verify` and the journal reading | `journal.test.ts` "AU-20 (R5): a log row the disk cut inside a multi-byte character…" (a write seam) and, on Linux, "AU-20 (R5): under a real file-size limit (ulimit -f)…", and on CI's Linux runner `tmpfs-real.test.ts` "on a small tmpfs the log fills, a row the disk cuts inside a character…" (F50) | `utf8-complete-lines` |
| R5-5 | Verdict reading: a refusal's fields were taken without their types checked | Each field is read once and type-checked; none is converted later. `error` absent or an RFC 6750 code, else `verifier-contract` (`error-not-a-code`), on the approval routes as at the transport. `reason` kept only when it is one of the core verifier's reasons (`REFUSAL_REASONS`, the one list, which that verifier's type follows), else dropped. `retryAfterS` kept only when it is a number | `refusal-audit.test.ts` "R5: a refused verdict's fields are type-checked when read…" (five); `delegated-verifier.test.ts` "R5: a delegated approver's refusal is read as the transport reads one" | `verdict-error-a-code`, `verdict-reason-known`, `verdict-retry-after-number` |
| R5-6 | Harness lifetime: a cage supplied to the harness outlived its run | The harness gives each run's handler its cage behind a flag of its own, as dispatch's facade does, and ends it at the handler's settle whatever cage is behind it. A later use is refused, reaches nothing, and is a red result; verdicts are decided after the last run | `corrections.test.ts` "R5: the harness ends whatever cage a run's handler held when the handler settles…" | `harness-handed-cage-ends`, `harness-late-use-red` |
| R5-7 | Refusal reasons: two different causes shared one reason | A limit whose timer does not hold is refused `timer-not-held`; a limit reached stays `timeout` (SYS-7) | `systemd.test.ts` "R5: a call whose limit's timer does not hold is refused timer-not-held…" | `systemd-timer-not-held-reason` |
| R5-8 | Rules text | Stated (§13.2) | (statement only) | (none) |

### 13.2 R5-8: what was stated

- **G6 after R5-2 and R5-5** (`auth/CHECKS.md`): the copy served, the fields type-checked as read, the one list of
  reasons, and what a refusal's `error` may be.
- **SYS-13's call-time reads at class level** (`containment/RULES.md`): the two lookups made on purpose, then the class
  (Node's own child-process, events and streams code, and the refusal paths after the decision to refuse), with the
  members found named as examples of it, not as a list.
- **SYS-14 after R4 and R5**: the binding's limit is checked before the spawn (R4) and refused `timer-not-held` (R5);
  the reach harness ends the cage its handler held, whatever cage is behind it.
- **SYS-7**: `timer-not-held` beside `timeout`. **AU-3, AU-20, AU-24**: the unsynced checkpoint, complete-line decoding,
  and the next start after a failed fsync, stated.
- **The stale comment** near the binding's group kill now says what a limit kills since R4.
- **The disclosure rule on the stated limits:** each per-route recipe in the containment limits (spellings,
  measured timings, members by name) was cut to its class and its consequence; one sentence in SYS-5's text
  likewise. The rules files were searched for the rest. The tests keep the detail.

### 13.3 Deletion rows

- **20 new rows**, one for each control R5 adds (§13.1). Each stub was generated from the committed tree, one hunk,
  and applies and builds; each turns every test it names red by assertion.
- **14 existing stubs regenerated**, because the code they edit moved: 12 with the same deletion, and two rewritten
  against the rebuilt runner with the same effect (`runner-filter-refused`, which now deletes rule 1's four
  refusals, and `runner-suite-skip-counted`). `runner-filter-refused`'s control line names rule 1. The renamed
  R3 and R4 binding tests are renamed in their rows too.
- **Rerun as well:** every row over a file this round changed (its `touches` or its `tests`): 198 rows, the new ones
  among them, all red by assertion on every test each names. After the reduction pass (§13.7) two stubs over its
  line were regenerated with the same deletions, and the eight rows over `transport/verifier.ts` were run again,
  all red. After the text was put in the builder's own words, `audit-utf8-strict` was regenerated over its new comment
  with the same deletion, and the 27 rows over `audit/verify.ts`, `containment/harness.ts` and the runner's
  refusals were run again, then the runner's 12 rows after its comment changed: all red. The two rows over `containment/reach.test.ts`, whose temporary root is fixed,
  ran in one stream.
- **Coverage:** the detector is green over the real repository.

### 13.4 Findings · where · type · recommendation · decision-needed

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| F50 | The ruling asked for R5-4's real-disk test on a small tmpfs on Linux. This build host refuses a mount to an unprivileged user, so the first push tested the real disk with a file-size limit (`ulimit -f`) instead. Now CI's Linux test job mounts a 64 KiB tmpfs for the runner's user (`sudo -n`, as for the polkit rule), and `tmpfs-real.test.ts` fills it to one page: the kernel takes the row's first page and refuses the rest (`ENOSPC`), the cut inside a character. Measured on a 64 KiB tmpfs in a rootless container: red on `e616445` by its own assertion (`malformed-row`, exit 1), green here. Elsewhere it skips, declared by name in the runner. The file-size test stays | `audit/tmpfs-real.test.ts`, `.github/workflows/ci.yml`, `scripts/test.mjs` | deviation from the ruling's test, fixed | None | No |
| F51 | Of the runner routes R5-1 named, one already failed the run on Node 24.21 through the counts; every other route passed it on `e616445`. Rule 2 covers that one by its event as well, and its fixture is kept | `tooling/runner.test.ts` | measurement | None | No |
| F52 | The reach harness's new cage wrapper and dispatch's cage facade are one shape (six methods, each behind a live check) with different checks. Merging them would change dispatch's facade, which is outside this round | `containment/harness.ts`, `transport/dispatch.ts` | reduction, not applied | One wrapper taking the check, at the next change to the facade | No |
| F53 | G6's row restates what `readVerdict`'s own comment says, and earlier rounds' FEEDBACK rows restate it again | `auth/CHECKS.md`, `transport/verifier.ts` | prose duplication | Trim at the next docs pass, keeping one home | No |
| F54 | `readVerdict` still returns the checked id beside the principal (kept in §12.7 so the approver never read `principal.id` again). Since R5 the principal is a frozen copy holding that id, so the field restates it | `transport/verifier.ts`; read in `approval/listener.ts`, `ceiling/routes.ts` | reduction, not applied | Read `principal.id` and drop the field when those files next change | No |
| F55 | The first CI run found one stub that no longer built: `outage-503` edits the transport, which reads the verdict type R5-5 narrowed, so its comparison with a reason no verifier gives was a type error. The local build check had covered the stubs over the files R5 changed, not those over files that read their types | `test/deletion/stubs/outage-503.patch` | stub defect, fixed | The stub compares the reason as a string, with the same effect (the 503 branch is never taken); red by assertion. A build check after a type change covers every stub over a file that reads that type | No |
| F56 | The first CI run found the rule-1 test's npm route failing on Windows before the runner ran: there `npm exec -- node` looked for a package named `node`, and `--offline` refused it. The route now runs `npm exec -c`, a command line, which resolves no package; on `e616445`'s runner that route still passes a run whose test fails | `tooling/runner.test.ts` | test defect, fixed | None | No |

Not in R5, as ruled: the in-process class goes to CSR-WO-3004. F29, F33, F34, F40, F41, F43 and F49 stand.

### 13.5 Gates (on the build host, in a capped scope)

- `npm run check`: green. Typecheck, lint, build, and every suite: the core's 123 files and 1,869 tests, with the
  two real-manager tests and the tmpfs test (F50) skipped as declared, and the rest. The runner's own tests (21) are
  among them.
- The deletion rows (§13.3): the 20 new rows and every row over the files this round changed, all red by assertion.
- The red proof: each R5 test, and the two R3 and R4 binding tests whose expected reason R5 changed, was run against
  `e616445`'s source with this branch's tests: 25 tests, each red by its own assertion.
- The canonical vectors regenerate with no diff.
- The core's tests in a Linux container (`~/bin/capped-run`, 8 GiB, no network) with no `/run/systemd/system` and
  no `systemctl`, on this branch's source before the tmpfs test was added. Of 1,871 tests, 1,859 passed and the two real-manager tests skipped as
  declared. The 10 failures are the same 10 as in R2 to R4: tests of git and `ssh-keygen`, which the image lacks, and
  none involves the binding. 39 binding tests, R5's among them, print SYS-2's refusal in place of their
  service-manager assertions. A first run with the tree mounted read-only failed more: tests that plant files in the
  tree. Run with the tree writable, as on the host, only the 10 remain.
- The leak gate passes its self-test, the tree and the history.
- The tmpfs test (F50), on a 64 KiB tmpfs in a rootless container: red on `e616445`, green here. It is in
  `unlisted.json`, since the deletion runners mount no tmpfs; its control's row is `utf8-complete-lines`.
- CI: the first run on this round's push found F55 and F56, both fixed. CI runs again on the fix on every platform,
  Windows included; the PR carries its result.

### 13.6 Adversarial pass: an independent change review, and probes

- **The change review.** A fresh read-only reviewer (the `security-reviewer` agent) read the diff from `e616445` to
  the rules commit, with the threat model this round assumes (a remote client and a third-party verifier, a failing
  disk and an offline editor, a contributor's test file and CI environment, a tool handler). It found nothing: no
  finding, no hardening item. Its four threat-model notes match this round's rules text (G6, the runner's rules,
  AU-3 and AU-20, SYS-14).
- **Its one open inference**, that a runner started inside a test context runs no file and so fails closed, was
  checked: it exits 1, "passed no tests".
- **The builder's probes.** Every runner route R5-1 named was run against `e616445`'s runner (F51) and against this
  one, which fails each. The R5-3 and R5-4 shapes were run through the seams and, for R5-4, a real file-size limit.

### 13.7 Reduction pass (diff; a fresh subagent proposed, the builder applied)

Reduction pass (diff): ±0 lines (one copy of a list gone) · 1 duplicate removed · 0 dead paths removed · 4 protected kept · 3 findings above (F52, F53, F54).
- **Applied:** the RFC 6750 codes were stated twice in `transport/verifier.ts` (the verdict type and the list the
  read checks); the list is now the one statement and the type is taken from it.
- **Not applied:** merging the harness's cage wrapper with dispatch's facade (F52), and dropping `readVerdict`'s `id` (F54); each changes files outside this round.
- **Kept:** the verdicts' copies of each run's reaches, which hold them against a late use after the harness
  decided; the counts check beside the per-event rules, which catches a missing summary; the R5 binding test beside
  the renamed R3 and R4 tests, the only one asserting that a limit reached stays `timeout`; one runner fixture per
  failure kind.

## 14. R6: the fix round after the second re-test

Both reviewers re-tested `4417f31` and again answered no to the priority question. The principal copy, anchor fsync,
torn UTF-8, RFC 6750 codes and `timer-not-held` closed, and two of the runner's rules held. R6-1 to R6-6 are fixed on
this branch, and R6-7 is stated in the rules files, the runner's header and CONTRIBUTING. Each fix has a committed test
that is red on `4417f31`, failing an assertion of its own, and passes here, and a deletion row for each control it adds (§14.3). No
real service was touched: every binding test runs stub programs.

**The disclosure rule holds for this section.** Each entry names the kind of defect and its remedy; how to reproduce
one lives only in the tests' code.

### 14.1 Item · class · fix · test · row

| R6 | Class | Fix | Test (red on `4417f31`, green here) | Deletion row |
|---|---|---|---|---|
| R6-1 | Harness lifetime: a handle the run's cage gave outlived the run, and a late use of it was refused but never red | `runCage` puts every file, socket and service handle the cage hands out under the run's end (a proxy over an empty target, so a frozen handle binds none of its answers); a member read or a method called after the settle is refused and is a red result, named by its operation. The run's own `RecordingCage` is revoked at the settle, before the drain | `corrections.test.ts` "R6: the harness ends every handle its cage gave…" (three: the run's own cage, a handed cage, and the cage revoked before the drain through a factory's own reference) | `harness-handle-wrapped`; `harness-revokes-cage` re-proven (F60) |
| R6-2 | Audit durability: after a failed fsync of the log the store wrote on, and its next checkpoint signed rows that might not be on disk | The first failed fsync of the log is kept (`LogUnsynced`). Every later append and flush throws it, and no checkpoint is tried, by the timer or at close. The next start adopts the unanchored rows (AU-9, AU-25) | `journal.test.ts` "AU-9 (R6): after the log's fsync fails…" (an fsync seam on the log) | `log-unsynced-append`, `log-unsynced-flush`, `log-unsynced-latch`, `log-unsynced-no-sign` |
| R6-3 | Runner trust: the runner honoured variables of its own environment that steer Node or npm, and the oracle cross-check took any interpreter it was named | One rule at the runner's start: any `NODE_*` variable but `NODE_DISABLE_COMPILE_CACHE`, npm's `NODE_EXE` on Windows (F67) (and `NODE_OPTIONS`, which its own R5 refusal judges), and npm's script-shell or node-options setting, refuses the run. CI sets `NODE_DISABLE_COMPILE_CACHE=1` for every job, and runs `scripts/check-npm-config.mjs` with Node directly before any npm command (F57). `CLEARSEAL_PYTHON` must name a regular file by its full path, and any candidate must answer, isolated (`-I`), that it is CPython 3 (F61) | `runner.test.ts` "CSR-WO-3003 R6: the runner refuses its own risky environment…" (five rule-1 cases and the npm check); `vectors.test.ts` "R6: the oracle cross-check runs only an interpreter it can identify as CPython 3" (four; the bare name and the look-alike program are red on `4417f31`, the other two hold there too) | `runner-env-refused`, `npm-config-checked`, `oracle-python-full-path`, `oracle-python-cpython` |
| R6-4 | Silent passes: a test of one platform's behaviour returned early elsewhere, so a body that never ran counted as a pass | Each such test now skips off its platform with its reason (`test/fixtures/platform.ts`), and is declared by file, exact name and condition in `scripts/declared-skips.mjs`, which the test runner and the control-deletion baseline both read (F59). 24 tests converted, and R6-3's POSIX-only test declared the same way (F58) | `runner.test.ts` "R6-4: a test of another platform's behaviour is counted as skipped by name…" | `runner-skip-while-holds`; `runner-skip-exact-name` and `runner-skip-by-own-file` regenerated over the shared list |
| R6-5 | Verdict reading: a refusal's `unavailable` was not type-checked | `unavailable` must be absent, or a plain object whose `retryAfterS` is a number in (0, 3600]; anything else is a `verifier-contract` breach, `unavailable-malformed` (F62) | `refusal-audit.test.ts` "R6: an unavailable verdict is a plain object with a retry-after in range…" (twelve: eleven refused, one accepted) and R5's throwing retry-after, now a breach | `verdict-unavailable-plain`, `verdict-unavailable-range`; `verdict-retry-after-number` re-proven |
| R6-6 | Verify scope: one byte that was not UTF-8 anywhere in a journal export failed the verify, though such lines are to be ignored | The export is split into lines on its bytes; only the anchor lines are decoded, strictly. An anchor line that is not UTF-8 is a malformed checkpoint, and a cut last one is torn | `journal.test.ts` "AU-31 (R6): a line that is not UTF-8 and not an anchor line is ignored…" | None: the removed whole-export decode is an absence, and the strict decode of an anchor line a layer behind the checkpoint's own checks, exempt with the proof (F65) |
| R6-7 | Rules text | Stated (§14.2) | (statement only) | (none) |

### 14.2 R6-7: what was stated

- **The runner's trust model**, in the runner's header comment and in CONTRIBUTING: what it refuses (its
  environment, its arguments, a config file, Node's own test controls) and what it trusts (what each test process
  reports). Test code that imitates the reporter, ends its own process, or runs its body in a worker or child
  process with its output captured is for review. The header also states rule 1's environment refusal and R6-4's
  declared platform skips.
- **AU-24**: when the unsynced checkpoint line is lost, its seq is signed again over another count; the anchor on disk
  holds it once, and a copy taken before the loss disagrees with it.
- **AU-9** after R6-2, **AU-31** after R6-6, **G6** (`auth/CHECKS.md`) after R6-5.
- **SYS-13**: its built-ins named by class, not listed. **SYS-5**: its limit paragraph at class level.
  **SYS-14**: its broken sentence mended, and the harness after R6-1.
- **The harness's limit**, restated for R6-1, with what the change review raised: an object the handler built from a
  handle before its settle acts on that handle's resource unchecked, the in-process class.

### 14.3 Deletion rows

- **12 new rows**, one for each control R6 adds that a test can see (§14.1): `harness-handle-wrapped`, the four
  `log-unsynced-*`, `runner-env-refused`, `npm-config-checked`, `runner-skip-while-holds`, `oracle-python-full-path`,
  `oracle-python-cpython`, `verdict-unavailable-plain`, `verdict-unavailable-range`. Each stub was generated from the
  committed tree in a scratch worktree, one hunk, and turns every test it names red by assertion. A thirteenth was
  withdrawn before any push (F65). Two test-code files the stubs edit are named as such in the deletion runner
  (`scripts/check-npm-config.mjs`, `test/pinning/harness.ts`), and `scripts/declared-skips.mjs` with them.
- **23 existing stubs regenerated**, because the code they edit moved: the same deletions, except
  `verdict-retry-after-number` (the type check of R6's contract), `store-empty-run-signs-nothing` (over the line R6
  extended), and the three runner rows over the declared skips, which now edit the shared list. Rows repointed:
  `harness-revokes-cage` and `cage-revoke-handles` (F60), and `verdict-retry-after-number` to R6's tests.
- **Rerun:** every row over a file this round changed: 257 rows, all red by assertion but the two named in F60 and F65,
  which were then fixed. After those fixes and the reduction, the 28 rows over the runner, the skip list, the npm
  check, `audit/journal.ts` and `cage-revoke-handles` ran again: all red. The rows over `containment/reach.test.ts`,
  whose temporary root is fixed, ran in one stream.
- **One exemption** (`test/deletion/exempt.json`): verify's decoding of the anchor lines alone, an absence (the whole-
  export decode is gone) and a layer (F65), with the AU-31 (R6) test as its proof.
- **Coverage:** the detector is green over the real repository.

### 14.4 Findings · where · type · recommendation · decision-needed

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| F57 | One of the three runner routes cannot be closed inside the runner: a script-shell setting that names a program other than a shell makes npm skip the script and exit 0, so the runner never starts. The runner's own rule covers the setting when it does start; for the rest, CI runs `scripts/check-npm-config.mjs` with Node directly, before any npm command, and it fails when npm's own reading of its configuration (every `.npmrc`, and its environment variables) sets script-shell or node-options. The ruling named a refusal at the runner's start; this second piece is a shape it did not name | `scripts/check-npm-config.mjs`, `.github/workflows/ci.yml` | ruling shape extended | Keep the CI step; a local `npm run check` under such a setting is outside both, as is any command npm never starts | Yes |
| F58 | The ruling counted about nine early returns. The inventory found 24 tests whose body asserts nothing but the platform before returning, and converted all of them; tests that assert a real platform behaviour before returning (a Windows refusal, a measured Windows result) are kept, since their body runs | test files listed in `scripts/declared-skips.mjs` | inventory | None | No |
| F59 | The control-deletion baseline refused every skip, so the converted tests stopped it on Linux. `DECLARED_SKIPS` moved to `scripts/declared-skips.mjs`, which both runners read: the baseline admits exactly the declared skips whose condition holds. Proven by a test in `scripts/control-deletion.test.mjs` (a declared skip, the same skip where its condition does not hold, in another file, and under another name); no deletion row, since a row's tests must lie under `packages/` | `scripts/declared-skips.mjs`, `scripts/control-deletion.mjs` | found while building R6-4, fixed | None | No |
| F60 | The handle wrapper masks two R1 rows, `harness-revokes-cage` and `cage-revoke-handles` (the run over the changed files found the second): with the revoke deleted, R1's kept service handle is still refused, by the wrapper. The revoke is now proven through the one reference the facade does not cover, a cage factory's own; that test is also red on `4417f31`, where the revoke came after the drain | `containment/harness.ts`, `corrections.test.ts` | row masked by a new layer, re-proven | None | No |
| F61 | `CLEARSEAL_PYTHON`: the ruling's first option is built (a regular file by its full path, identified as CPython 3), not the removal. The identification is a probe of the program's answer, so a program that answers as CPython does and serves the oracle with something else still passes, as a `python3` first on `PATH` would | `test/pinning/harness.ts` | stated residue | None; the variable's removal remains the other option the ruling allowed | No |
| F62 | R6-5's range is (0, 3600] s: the transport's own Retry-After bound, and the core's own verifier never answers below 1 s. A third-party verifier that answered `unavailable: true` or `{}` got a `503` before R6 and gets a `500` contract breach now | `transport/verifier.ts` | behaviour change | Name it in the release notes | No |
| F63 | The change review noted that a checkpoint the interval timer starts throws out of its callback when the log's fsync fails, as before R6; since R6 that happens once, since the store stops after it | `audit/store.ts` | observation, pre-existing | None in R6 | No |
| F64 | Minting: every push of this round minted its token through the other connector, the one the open question to the gate is about (its name is kept out of this public repository and given to the operator directly), narrowed to this repository and revoked after each push, as directed while the gate considers the question | push path | process | The gate's answer | No |
| F65 | The strict decode of an anchor line, built for R6-6, had a row that stayed green under its stub: a line decoded loosely still fails the checkpoint's form or signature check. It is a layer, not a control a test can see, so it is labelled `belt-and-suspenders:` and exempt with that reason; the row, new this round, was withdrawn before any push | `audit/journal.ts`, `test/deletion/exempt.json` | row withdrawn, layer exempt | None | No |
| F66 | The reduction pass found the transport's Retry-After bound (3600 s) written twice: `RETRY_AFTER_MAX_S`, new in `transport/verifier.ts`, and the literal in `transport/server.ts`'s 503 path, a file R6 does not change | `transport/server.ts` | reduction, not applied | Use the constant when that file next changes (its stub `outage-503` edits that line) | No |
| F67 | The first CI run's Windows job refused every run: npm's Windows launcher sets `NODE_EXE` to the Node it starts, and the runner's environment rule refused it. Node itself reads no such variable, so it joins the short list by name, and the rule-1 test shows it reaches no test process. The Linux jobs and every deletion shard passed on that run | `scripts/test.mjs` | found by CI, fixed | None | No |
| F68 | The second CI run's Windows job failed one R6-4 test: its expected skip reason named Node's platform id, where the POSIX-only condition names Windows in words. The runner's output was right; the test now expects the reason the file's own condition gives, on every platform | `test/tooling/runner.test.ts` | found by CI, test corrected | None | No |

Not in R6, as before: the in-process class goes to CSR-WO-3004. F29, F33, F34, F40, F41, F43, F49 and F52 to F54 stand.

### 14.5 Gates (on the build host, in a capped scope)

- `npm run check`: green. Typecheck, lint, build, and every suite: the core's 123 files and 1,896 tests, with five
  skipped as declared (the two real-manager tests, the tmpfs test, and two Windows-only tests), and the rest. The
  deletion runner's self-test and its own tests (19, the baseline's new one among them), and `.github/scripts`' 215.
- The deletion rows (§14.3).
- The red proof: each R6 test, run against `4417f31`'s source with this branch's tests: 26 tests red, each failing an
  assertion of its own. Four more hold there too, as guards: the accepted 5 s verdict, the per-test skip condition, and the
  oracle's refusal of a directory and of Node's executable, which `4417f31`'s probe also failed.
- The canonical vectors regenerate with no diff.
- The core's tests in a Linux container (`~/bin/capped-run`, 8 GiB, no network) with no `/run/systemd/system` and no
  `systemctl`: 1,885 passed, 5 skipped as declared. The 10 failures of every round are there (git and `ssh-keygen`,
  which the image lacks); none involves the binding, and 39 binding tests print SYS-2's refusal. One more failed: the
  rule-1 test's npm route runs `node` by name (since F56), and the image has none on its `PATH`. Run again with Node
  on the `PATH`, the runner's 29 tests pass there.
- The leak gate passes its self-test, the tree and the history.
- CI: the first two runs on this round's pushes each found one Windows fault (F67, then F68); every other job passed
  both times. CI runs again on the fixes on every platform, Windows included; the PR carries its result.

### 14.6 Adversarial pass: an independent change review

- **The change review.** A fresh read-only reviewer (the `security-reviewer` agent) read the diff from `4417f31` with
  the rules files as the threat model (a remote party whose bytes reach a verifier answer, the journal export or the
  log; a third-party verifier or edition; a test author). It found nothing: no finding, no hardening item. Its five
  threat-model notes match this round's text (G6, AU-9, AU-31, SYS-14, the runner).
- **Its observations, acted on:** an object a handler builds from a handle before its settle escapes the wrapper, the
  in-process class, now in the harness's stated limit (§14.2); the interval timer's first failed checkpoint (F63).

### 14.7 Reduction pass (diff; a fresh subagent proposed, the builder applied)

Reduction pass (diff): −2 net lines in the change and one copy of the npm settings check · 2 duplicates removed · 1 dead path removed · 1 protected kept · 1 finding above (F66).
- **Applied:** the runner's environment filter lost a guard no value can meet (environment values are strings) and one
  stage; `check-npm-config.mjs` lost its own environment check, which npm's reading of its configuration already
  makes; the declared skips are one list for both runners (F59).
- **Not applied:** the Retry-After bound in `transport/server.ts`, outside this round (F66); merging the two
  `unavailable-malformed` checks, which are proven by two rows.
- **Kept:** the strict decode of an anchor line, labelled `belt-and-suspenders:` (F65); the platform conditions in
  both `test/fixtures/platform.ts` and the skip list, each the other's cross-check, which `runner-skip-while-holds`
  proves.


## 15. R7: the fix round after the third re-test

Both reviewers re-tested `5d5e863` and again answered no to the priority question. The three Mediums left each lay in
machinery this PR had built for its own use, so this round takes machinery out rather than adding to it: the
harness's per-handle wrapper, CI's path through npm, and the npm configuration pre-check are gone. R7-1 to R7-5 are
fixed on this branch, and R7-6 is stated in the rules files, the runner's header, CONTRIBUTING and the changelog. Each
fix has a committed test that, on `5d5e863`, fails an assertion of its own and passes here, and a deletion row for each
control it adds (§15.3). No real service was touched: every binding test runs stub programs.

**The disclosure rule holds for this section.** Each entry names the kind of defect and its remedy; how to reproduce
one lives only in the tests' code.

**Four items need a decision before merge**: F83 first (CI's write-back measurement contradicts the R7-2 claim), then F70, F71 and F82; F69 reverses a ratified limit.

### 15.1 Item · class · fix · test · row

| R7 | Class | Fix | Test (red on `5d5e863`, green here) | Deletion row |
|---|---|---|---|---|
| R7-1 | Harness lifetime: the harness's own wrapper handed the real handle back through a method's return value, a listener's `this` and an object member | The wrapper is deleted. The harness runs each run as dispatch runs a call: its own call token, the core cage bound to it, the facade dispatch uses (moved to `containment/facade.ts`, F52's one mechanism), and the facade and core cage revoked at the settle. The core cage guards each file handle and socket it gives on the object itself (each reaching method an own accessor that checks the cage) and closes or destroys it at its end. The same leak in dispatch, where such handles outlived the call (a stated SYS-14 limit), is fixed in the core by the same change (F76) | `corrections.test.ts`: a file and a socket reached as a receiver, as a listener's `this` and through a member, used after the return, each refused and red; what no guard sees is closed at the end. `call-bounds.test.ts`: a handle kept as a receiver past its call is the node's `cage-revoked` row | `cage-handle-guarded`, `cage-handle-ended`; `harness-late-use-red`, `harness-revokes-cage`, `harness-handed-cage-ends` re-proven; `harness-handle-wrapped` withdrawn with the wrapper |
| R7-2 | Audit durability: after a failed fsync of the log, the next start took the rows the page cache still held, fsync-ed them with success and signed them | The failure writes a marker beside the anchor (beside the log under the journal anchor), created exclusively, fsync-ed with its directory, naming the run's known signed count, its starting rows, the rows written and the error. A start that finds it refuses. `npm run audit -- recover` verifies the signed prefix, cuts the log there, appends an `audit-recovered` row, fsyncs, and removes the marker last; a rerun reaches the same end (F72) | `journal.test.ts`: the four "AU-9 (R7)" tests, and the R6 AU-9 test's new tail (the start refuses); the review's two (F70, §15.6). `writeback-real.test.ts` measures it on CI's Linux job (F73) | `log-unsynced-marker`, `start-refuses-unsynced`, `recover-verifies-first`, `recover-cuts`, `recover-marker-removed`, `recover-journal-unknown-count`, `recover-nothing-signed` |
| R7-3 | Gate trust: how npm was configured could let `npm run check` report success without running a gate | `scripts/check.mjs` runs every gate (the Node version, typecheck, lint, build, the runner, the subset) by spawning this Node on each tool's entry file with a fixed argument list, no shell and named variables only, and fails on any step that does not exit 0. CI's test, deletion and provenance jobs call it with `node`; `npm run check` calls it too, locally. The npm pre-check and its row are removed | `check.test.ts`: no workflow runs a gate through npm; under each route (a script shell set to `undefined` or holding a line break, the workspaces and if-present settings together, a shell planted on PATH and in ComSpec) a failing step leaves the gate red and a passing one is seen to run; a missing step fails it; steering options or variables are refused | `check-step-exit`, `check-options-refused`, `check-gate-name`; `npm-config-checked` withdrawn |
| R7-4 | Silent passes: six tests still returned early on a platform | Each converted: split into a declared skip, made a declared skip whole, or rewritten to assert the platform's refusal (F77). A check fails any test file or helper that returns before asserting under a platform condition. The runner names, per job, every declared test that ran and every one that skipped, and `CLEARSEAL_MUST_RUN` makes CI's Linux job fail unless the real-manager, tmpfs and write-back tests ran | `early-return.test.ts` (red on `5d5e863`, naming the six); `runner.test.ts` "R7-4: …" | `runner-must-run`, `runner-must-run-exists`; `early-return.test.ts` listed as no control's proof (it checks the tests) |
| R7-5 | Oracle trust: a two-line program passed the interpreter probe, and a module on `PYTHONPATH` was loaded by the oracle | The probe asks the candidate for the SHA-256 of a fresh nonce with its implementation and major version, so a printed line fails. The probe and the oracle itself run with `-I` and named variables only (PATH, and SYSTEMROOT on Windows). CI sets up a fixed interpreter and names it in `CLEARSEAL_PYTHON`; the vectors' regeneration uses it too (F80) | `vectors.test.ts`: a program printing what the R6 probe expected is refused; a sitecustomize on PYTHONPATH runs in neither | `oracle-python-computed`, `oracle-run-isolated`, `oracle-probe-isolated`; `oracle-python-cpython` repointed |
| R7-6 | Rules text | Stated (§15.2) | (statement only) | (none) |

### 15.2 R7-6: what was stated

- **SYS-14 and the harness's limit**, after R7-1: the harness ends a run through dispatch's own path; the core cage
  guards its handles on the object and ends them; the routes only the close stops are named, unheard (F74); a cage
  factory's handles are red only when the factory passes the run's `onRevoked` (F75).
- **AU-9, and when a start refuses**, following R7-2: the marker, its contents and place, the start's refusal, the recovery's four
  steps, why it cuts rather than re-reads, the journal-anchor case it refuses (F70), and the device class outside reach:
  one that loses written data and then accepts no write at all, the marker's included (F71).
- **The runner's trust model**, in its header and CONTRIBUTING: CI starts the gates with Node itself, and how npm is
  configured is beyond what the gate checks.
- **"Never returned from early"**, in CONTRIBUTING, now true and kept true by the early-return check.

### 15.3 Deletion rows

- **21 new rows**, one for each control this round adds that a test can see: the 14 of §15.1 and the 7 the change
  review's fixes add (`cage-socket-closed-natively`, `cage-socket-handle-taken`, `cage-ends-late-handle`,
  `harness-makecage-hears`, `recover-journal-unknown-count`, `recover-nothing-signed`, `runner-must-run-exists`). Each
  stub was generated from the committed tree in a scratch worktree, one hunk, built there, and turns every test it
  names red by assertion.
  `scripts/check.mjs` is named as a test-code control in the deletion runner.
- **Two rows withdrawn**, each with the mechanism it proved: `harness-handle-wrapped` (the wrapper) and
  `npm-config-checked` (the npm pre-check). `rows.lock` drops both in the same change.
- **Stubs regenerated** where the code they edit moved: 23, the same deletions. The three facade rows now touch
  `containment/facade.ts`; `log-unsynced-latch` edits a line R7 made separate; `oracle-python-cpython` now takes any
  program that exits 0, its R6 meaning under R7's probe.
- **Rerun:** every row over a file this round changed: 291 rows, each red by assertion at the end, in at most six capped
  streams, with the rows over `containment/reach.test.ts` (whose temporary root is fixed) in one. The rows over the
  files the review's fixes and the reduction then changed ran again, and after the last fix every row over `cage.ts`
  (42): all red. The first full run found four misses, each fixed: two R7 tests that reached the next start before
  asserting the step's effects (reordered); a CNT-2 test whose fake member could not be guarded (now configurable, F81);
  and `release-messages-printable`, which never proved the forged-link test the R7-4 split separated out (F78).
- **Coverage:** the detector is green; `writeback-real.test.ts` and `early-return.test.ts` are listed as no control's
  proof, with their reasons.

### 15.4 Findings · where · type · recommendation · decision-needed

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| F69 | R7-1 removes a limit SYS-14 stated and the gate ratified: a file handle or socket a call opened stayed usable after the call. The core cage now guards and ends them, under dispatch as in the harness. An edition that kept such a handle across calls on purpose now gets `CageRevoked` | `containment/cage.ts`, `containment/RULES.md` SYS-14 | ratified limit reversed | Ratify the new behaviour | Yes |
| F70 | Under the journal anchor, a store knows only the checkpoints it signed itself. A run on a log that already had rows, whose fsync failed before its own first checkpoint, leaves a marker whose count is not the log's signed count. Recover refuses it with any export and changes nothing, so the start stays refused until the operator decides by hand (`audit verify`) and removes the marker. This was the change review's Medium: without the refusal, an export lacking the earlier checkpoints let recover cut signed rows. A fresh log whose first fsync fails now recovers (nothing was ever signed) | `audit/recover.ts`, `audit/store.ts` | ruling's recovery incomplete in one case, safe | Either the journal-anchored store learns the earlier count at start, or recover takes its cut point from an export the operator vouches for | Yes |
| F71 | The ruling named a start that refuses on a missing close when the marker cannot be written. No such rule exists, and adding one would reverse AU-25: every crash resume would refuse. A device that refuses the marker too leaves the next start adopting the unanchored rows as before; it is stated as outside the store's reach | `audit/store.ts`, AU-9 | ruling's shape not built | Keep AU-25's resume; or rule that a missing close refuses | Yes |
| F72 | Recover cuts the rows after the last checkpoint rather than re-reading them past the page cache: Node has no direct read. Those rows are lost to the cut and counted in the `audit-recovered` row | `audit/recover.ts` | stated choice | None | No |
| F73 | The write-back measurement runs only on CI's Linux job: a device-mapper device over a loop device, set up with `sudo -n` on the hosted runner, which the test switches to the error table under a run and back (its first form, a loop device over a tmpfs the test filled, is F83). It is not in a private namespace (the runner is a throwaway VM); on the build host, which has no root, AU-9 is proven by fault injection alone. CI's Linux job must run it (`CLEARSEAL_MUST_RUN`). What it measured is F83 | `.github/workflows/ci.yml`, `writeback-real.test.ts` | measurement placement | None | No |
| F74 | Routes the core cage's accessors do not see (the descriptor's number, a method taken from the prototype, a stream built over the handle) are stopped by the end's close or destroy alone: no row, and no red in the harness. The in-process class | `containment/cage.ts` | stated limit | CSR-WO-3004 | No |
| F75 | The R6 test of a handle a factory's cage gave was removed with the wrapper. `makeCage` now receives the run's `onRevoked` as a third argument, and a factory that passes it to its `RecordingCage` has that cage's late handle uses fail the tool; the restored test fails on `5d5e863`, by an assertion of its own. No edition passes `makeCage` today | `containment/harness.ts` | coverage restored | None | No |
| F76 | The ruling's "a core leak through those routes is a core finding": dispatch handed the same handles, which outlived the call. Fixed in the core, with a dispatch test | `containment/cage.ts`, `call-bounds.test.ts` | core finding, fixed | None | No |
| F77 | The early-return check is wider than asked: it also fails a bare return that skips later assertions on a platform. It found six: one split into an `ONLY_LINUX` part, two split with a declared skip on the other side, one made a declared skip whole, one rewritten as if/else, one that now records a diagnostic on Windows and asserts elsewhere. One split renamed a test that a row named, and the row follows it | test files, `scripts/declared-skips.mjs` | inventory | None | No |
| F78 | The forged-link test (split out by R7-4) has no row: a release error is made printable twice, in `ReleaseError` and again by the release CLI's output, so deleting either leaves it green. Before the split, its row's stub turned the combined test red through its other half only | `release/digest.ts`, `release/cli.ts` | layered control, no row | Label one layer `belt-and-suspenders:` or drop one | No |
| F79 | Not every CI step goes through `check.mjs`: the dev walkthrough job (a development harness, not a gate) and the bill of materials still run npm. The runner no longer passes over npm's `NODE_EXE` (F67's exception, now unneeded); `check.mjs` allows it by name so a local Windows `npm run check` runs. Tests that look for npm or a Windows shell fall back to npm beside Node and to `cmd.exe` when `npm_execpath` and `ComSpec` are not passed | `.github/workflows/ci.yml`, `scripts/check.mjs` | scope note | None | No |
| F80 | The interpreter's identity is what it computes, not a line it prints; a program built to compute what the probe asks would still pass. On CI it rests on the fixed path the workflow sets up; locally, on `python3` from PATH unless `CLEARSEAL_PYTHON` names one | `test/pinning/harness.ts` | stated residue | None | No |
| F81 | A handle whose own member is non-configurable cannot be guarded: the cage's open then throws a `TypeError` and the handle is still closed at the end (fail closed). Only a test's fake did this; it now sets its member as Node's own are set | `containment/cage.ts`, `post-open.test.ts` | observation | None | No |
| F82 | Minting: every push of this round minted its token through the other connector, as F64 records, narrowed to this repository and revoked after each push. The operator asked that this file keep naming that connector; F64 keeps its name out of this public repository under the identifier rule. The two instructions conflict, and the name is given to the operator directly until they rule | push path | process, instructions in conflict | The operator's ruling | Yes |
| F83 | On CI's loop device over a full tmpfs, the second run's flush did not fail: no marker, and the next start ran. Read past the cache, 15 of the 71 rows the cache held were on the device. After the next run the device held 29 rows and `verify` exited 1 (`truncated-behind-checkpoint`). So the device lost rows while every fsync, the log's own included, reported success, and a later run signed over the gap. R7-2's marker reacts to a failed fsync only; a loss no fsync reports is outside its reach, like F71's device. CI's kernel log, read on the next run, shows no I/O error from the loop device or ext4: the block layer never reported the loss. The likeliest reading, not proven, is that the loop driver takes a short write into the full tmpfs as success. So the rig, not AU-9's mechanism, was at fault, and the test now fails a device-mapper device outright (F73); on CI's fourth run it measured the whole of AU-9's path (§15.5). The class it exposed, a device that loses data and reports no failure, is stated in AU-9 as outside the store's reach | `writeback-real.test.ts`, `.github/workflows/ci.yml`, AU-9 | measurement rig replaced; class stated | Ratify the stated class | Yes |
| F84 | SYS-7's test of a slow child stops `systemctl show` after 300 ms; under a loaded runner a normal call can take longer, and one deletion shard's baseline stopped there once (§15.5). Not caused by R7 | `containment/systemd.test.ts` | timing flake | Widen the bound or measure it on the runner, in a later work order | No |

Not in R7, as before: the in-process class goes to CSR-WO-3004. F29, F33, F34, F40, F41, F43, F49, F53 and F54 stand;
F52 is settled by R7-1 (one facade).

### 15.5 Gates (on the build host, in a capped scope)

- `node scripts/check.mjs` (every gate, as CI runs it): green, 22 steps. The core's 126 files and 1,926 tests, with seven
  skipped as declared (the two real-manager tests, the tmpfs and write-back tests, and three Windows-only tests); the
  spikes' 69 and 8; the subset's 5; the coverage detector's 21. The deletion runner's self-test and its own 19 tests, and
  `.github/scripts`' 215.
- The deletion rows (§15.3).
- The red proof: every R7 test, run against `5d5e863`'s source with this branch's tests: 22 tests red, each failing an
  assertion of its own (the early-return check's nine self-tests on synthetic sources hold there, as they should).
- The canonical vectors regenerate with no diff, run as CI now runs them (`-I`).
- The core's tests in a Linux container (`~/bin/capped-run`, 8 GiB, no network) with no `/run/systemd/system` and no
  `systemctl`: 1,915 passed, 7 skipped as declared. The 10 failures of every round are there (git and `ssh-keygen`,
  which the image lacks), and rule 1's npm route, which runs `node` by name with none on the image's `PATH`; none
  involves the binding, and 39 binding tests print SYS-2's refusal.
- The leak gate passes its self-test, the tree and the history.
- **CI's first run of this round failed, on five counts, each fixed in the next push:**
  - On Windows, `audit recover` could not cut. Node opens an `O_APPEND` file there for appends alone, and the
    truncation was refused (EPERM). The cut now takes a descriptor of its own opened without `O_APPEND` (the operator
    file check unchanged), and the row is then appended as before. The step had never worked on Windows; the journal
    tests found it.
  - The runner's own tests spawn runners that inherited the job's `CLEARSEAL_MUST_RUN`, so their fixture runs failed
    it. Those tests now drop it, as they already drop `CLEARSEAL_SYSTEMD_TESTS`.
  - The write-back measurement never reached its assertions. The runner image's `dd` (Ubuntu 26.04 ships the Rust
    rewrite) refused `iflag=direct`. The test now reads past the cache with `O_DIRECT` through the job's own Python
    (`-I`, `PATH` alone) into a page-aligned buffer, and reports a read it cannot make rather than stopping there.
  - The R7 oracle test's Windows skip was not declared: added to the skip list.
  - On Windows, `ssh-keygen` exited 255 under the gate's named variables. Each step now also gets Windows' own
    system variables (`SystemDrive`, `ProgramData`, `USERNAME`, `HOMEDRIVE`, `HOMEPATH`, `PATHEXT` and the like); none
    steers Node.
- **CI's second run** (`eb6dd0a`): Windows green; the Linux test job red on two counts.
  - The runner's tests still inherited the job's real-device settings (`CLEARSEAL_TMPFS`), so a planted declared skip
    no longer held. They now drop every `CLEARSEAL_*` variable; reproduced with the job's settings and fixed.
  - The write-back test reached its measurement and failed it (F83). A step now prints, whatever the gate's result,
    the kernel, the loop device's settings and the kernel log, and the marker's expected `seq` is corrected to 71 (the
    second run's `audit-resumed` row).
- The real-manager and tmpfs tests are named as run on the Linux job ("declared, and ran here").
- **CI's third run** (`b1d601d`): every job green but Linux's write-back test, which measured the same loss. The kernel
  step showed kernel 7.0, the loop device with direct I/O off, the `error` target available, and no I/O error in the
  kernel log. The device is now device-mapper over a loop device on the runner's disk, switched to the error table
  under the second run and back before the measurement (F73, F83).
- **CI's fourth run** (`84d18b9`): every job of the pull-request run green, on ubuntu and Windows, every deletion shard
  included. The write-back test ran there and passed, and the runner named it as run. Under the error table the flush
  failed with EIO and left the marker `{"count":10,"error":"EIO","seq":71,"start":10}`. With the device whole again, a
  fresh descriptor's fsync reported success, the cache held 71 rows against 10 on the disk, and the next start refused.
  `audit recover` cut to the 10 signed rows, and after the next run the disk's copy verified clean (exit 0). In the
  push run of the same commit, one deletion shard (21 of 22) stopped at its baseline: SYS-7's 300 ms bound on a slow
  `systemctl show` fired on the unpatched tree under the runner's load. No stub ran. R7 changes neither that test nor
  the binding, and the same shard passed in the pull-request run. A timing flake, reported as F84.

### 15.6 Adversarial pass: an independent change review

- **The change review.** A fresh read-only reviewer (the `security-reviewer` agent) read the diff from `5d5e863`, with
  the rules files and the northstar as the threat model (an edition's handler inside the node, a hostile environment
  around CI). Two findings: a Low (the cage's socket end read the handler-writable `destroy`, so a handler could turn
  it off) and a Medium (F70: under the journal anchor a recovery could cut signed rows, given an export without them).
  Three hardening items: a handle that lands after the end was never ended; `check.mjs` judged only `NODE_OPTIONS`; and
  recover's error said nothing changed after its cut.
- **All five acted on**, each with a test red before its fix and a row: the end calls Node's own destroy and native
  close, read at load; a late handle is ended as it lands; `check.mjs` takes the runner's `NODE_*` rule; recover's error
  says to run it again; under the journal anchor a count the run never knew is refused (F70). Its note that removing the
  must-run files would quietly lift the rule is fixed too (`runner-must-run-exists`).
- **A second read**, after the last code change, of everything since the first (the five fixes, the `makeCage`
  argument, the must-run file check, the reduction): it found no way for recover to cut signed rows, under either
  anchor or with a forged marker short of write access beside the log, and confirmed each fix. One Low: a socket whose
  `_handle` the handler took and cleared before the end kept its native handle open, since the end found the handle
  through that member. Fixed: the end also closes the native handle it read when it gave the socket, with that
  handle's own close read then (a second close of a native handle does nothing). A test red before the fix (the peer's
  connection stayed open) and a row, `cage-socket-handle-taken`; the native-close row's stub regenerated, and every
  row over `cage.ts` (42) red again. This last fix had no third read.

### 15.7 Reduction pass (diff; a fresh subagent proposed, the builder applied)

Reduction pass (diff): about −30 lines net · 3 duplicates removed · 3 dead paths removed · 0 protected kept · 2 findings below.
- **Applied:** recover writes its row with the store's own `writeWhole` (its weaker copy removed); `check.mjs`'s
  typecheck list built from its workspace list; recover's already-done branch removed (a rerun's cut takes its own
  earlier row off); `check.mjs`'s separate checks for a missing entry, a spawn error, a signal and a step count folded
  into the one exit check that already caught each; the store's latch made one line.
- **Not applied (outside the diff):** the workspaces' own `build` and `typecheck` scripts, which nothing but the tour's
  core build calls now; the `dist` removal written in them and in `check.mjs`.
- **Kept, unlabelled, reported:** the `NODE_*` refusal in both `check.mjs` and the runner, and three environment
  allowlists (the gate's, the runner's, the oracle's): each is its own gate and its own row's line.

## 16. R8: the fix round after the fourth re-test

Both reviewers re-tested `7127434` and found one High: a file handle from the core cage outlived its call by routes
the handle object itself offered, one of them across tool domains. R8 is a design change, not a further guard: a
handler never holds a Node handle, only a frozen object of methods over a handle the cage keeps to itself, and the
cage ends that handle itself. R8-1 to R8-5 are fixed on this branch and R8-6 is stated. Each fix has a committed
test that, on `7127434`, fails an assertion of its own and passes here, and a deletion row for each control it adds
(§16.3). No real service was touched: every binding test runs stub programs.

**The disclosure rule holds for this section.** Each entry names the kind of defect and its remedy; how to reproduce
one lives only in the tests' code.

**The architect's ruling on R8-1's flag-and-stop is built:** the cage never closes a descriptor under an operation
(F85). Operations run as single bounded steps. At the end new ones are refused, the one running settles, its result is
refused and audited as `cage-revoked`, and only then does the cage close its handle. The residual, at most one step
of at most 64 KiB per file landing after the end, audited, is a stated limit (SYS-14, F85), not a decision.

**Five items need a decision before merge**: F83 first (still open from §15), then F88 (new: where the marker sits), F70, F71 and F69. F82 is settled (§16.4).

### 16.1 Item · class · fix · test · row

| R8 | Class | Fix | Test (red on `7127434`, green here) | Deletion row |
|---|---|---|---|---|
| R8-1 | Handle lifetime: what the cage gave outlived its call through a transfer, a held stream or a symbol member, and could carry a write into another tool's domain | `open` and `connect` give a `CageFile` or `CageSocket`: a frozen object with no prototype and no symbol member, whose members are its methods alone, so it can be neither cloned nor transferred. The methods close over the handle the cage keeps and call that handle's own methods read at the open (a socket's are read at load). Each checks its arguments (safe integer counts and positions in range; bytes or a string) and then the call: live, and that call. A file's steps run one at a time and read or write at most 64 KiB each (the change review's Low, F89); a handler's own close waits for every step asked for before it, and a use after it is refused. At the end a socket is destroyed at once, and a file is closed only once its running step settles, whose result is refused and audited (F85). The same applies to sockets: a socket could be transferred (F86). R7's per-handle accessors and its native close are removed | `corrections.test.ts`: the shape; transfer, a stream and the prototype's write under a long read; a connection's copy; another tool's run; a write queued at the end lands in its own file only; the arguments and positions; the steps one at a time and bounded; a late use refused at the use; the handler's own close. `call-bounds.test.ts`: the same routes through dispatch, each the node's `cage-revoked` row | `cage-gives-no-handle`, `cage-socket-no-handle`, `cage-file-sealed`, `cage-socket-sealed`, `cage-step-checks-call`, `cage-file-checked-at-use`, `cage-inflight-refused`, `cage-file-steps-serial`, `cage-file-step-bounded`, `cage-file-counts-checked`, `cage-step-after-close`, `cage-file-close-waits-queue`, `cage-file-closed-at-end`, `cage-socket-destroyed-at-end`; three R7 rows withdrawn; the bytes check exempt as a layer |
| R8-2 | Audit durability: a marker that could not be made failed silently, and a start looked for it by the anchor's name alone | (a) At start the store makes, fsyncs and removes a probe file where the marker would go, and does not start if it cannot. (b) The marker sits beside the log; a start refuses one found there or where R7 put it, beside the anchor file, and `audit recover` reads either and refuses two. (c) When the marker cannot be written, that failure is named in the error the append and every later caller get, which says to stop the node and recover by hand. F71's device, one that accepts no write at all, stays outside | `journal.test.ts`: the four "AU-9 (R8)" tests; `writeback-real.test.ts` now also asserts, on CI's failing device, that the marker's own failure is named | `marker-beside-log`, `start-refuses-r7-marker`, `recover-two-markers`, `marker-failure-reported`, `marker-place-proven`; three R7 marker rows regenerated |
| R8-3 | Gate trust: the optional development walkthrough job still ran gates through npm | `scripts/check.mjs` has a `walkthrough` gate, run by name only: the build, the harness's typecheck and the walkthrough itself, each with this Node. The job calls it. A test fails any workflow step that runs npm, npx, pnpm or yarn other than a named install, the bill of materials, the audit report or the pack. The directive check fails when it finds no file | `check.test.ts`: the three "R8-3" tests | `directives-empty-fails`; the workflow is exempt as configuration (§16.3) |
| R8-4 | Silent passes: the early-return lint was stated as a guarantee; must-run paths were compared as given | CONTRIBUTING states the lint is best effort, and the must-run list as the guarantee. The lint learns six more forms. Must-run paths are normalised to the repository-relative POSIX form, and one outside the repository fails the run | `runner.test.ts`: the two "R8-4" tests; the lint's six new self-tests, red against the earlier scanner | `runner-must-run-normalised`, `runner-must-run-inside` |
| R8-5 | Process integrity: moving a native handle out before the run's end aborted the process at the end | Nothing a handler holds carries a native handle (R8-1). The process abort is reproduced on `7127434` in a child process (F87) | `corrections.test.ts` "R8-5: …" | covered by `cage-gives-no-handle` |
| R8-6 | Rules text | Stated (§16.2) | (statement only) | (none) |

### 16.2 R8-6: what was stated

- **SYS-14 and the harness's limit**: what the facade is, why the cage never closes under a step (F85), and the
  residual of one step of at most 64 KiB per file, audited. What is left is the in-process class: code that replaces
  Node's built-ins or prototypes inside the process before the open (F90). The harness's drain bounds what its verdict
  sees (F92).
- **AU-9**: "a later start cannot miss a marker that was written", now true at either place. What a start can still
  miss is a marker that could not be written; that failure is named to every caller, and F71's device stays outside.
  The stale count of R7's tests is corrected.
- **"Never through npm"**, in CONTRIBUTING: every gate, the walkthrough's included, runs with Node; npm runs only the
  installs, the bill of materials, the audit report and the pack, as a test names them.
- **Stale counts**: the numbers of methods and tests the re-test named are corrected in SYS-14 and AU-9.

### 16.3 Deletion rows

- **22 new rows**, one for each control this round adds that a test can see: 16 for §16.1, and 6 more for what the
  change review's fix and its follow-ups add (`cage-file-checked-at-use`, `cage-file-steps-serial`,
  `cage-file-step-bounded`, `cage-file-counts-checked`, `cage-step-after-close`, `cage-file-close-waits-queue`). Each
  stub was generated from the committed tree in a scratch worktree, one hunk, and turns every test it names red by
  assertion. `scripts/check-directives.mjs` is named a test-code control in the deletion runner.
- **Three rows withdrawn**, each with the mechanism it proved: `cage-handle-guarded` (the per-handle accessors),
  `cage-socket-closed-natively` (the native close at the end) and `cage-socket-handle-taken` (the native handle read at
  connect). `rows.lock` drops them in the same change.
- **Rows repointed**, because R8 renamed or replaced the tests they named:
  - `cage-handle-ended`, `harness-revokes-cage` and `harness-late-use-red` now name the R8 tests of the same routes.
    The last no longer names the connection test, whose tool fails on its shim reaches whatever the row deletes.
  - `cage-step-checks-call` names the tests only the start's check turns red: a connection's late write, and steps
    queued behind a running one.
  - Two R7 marker rows follow a retitled test.
- **Stubs regenerated** where the code they edit moved: 13, the same deletions.
- **Exempt, with reasons, and labelled `belt-and-suspenders:` at the site where they are code:**
  - the workflow step the R8-3 tests read (configuration, not a package's source);
  - the cage's wait before a file's close: Node's own close waits for that handle's operations too, and with the
    wait deleted the queued-write tests stayed green;
  - the write's bytes check: the cage's writes are its own steps of Node's write, which refuses anything else with the
    same TypeError, and with the check deleted the argument test stayed green. It was a control while the cage's
    `writeFile` was Node's own, which takes an iterable or a stream.

  Each was verified with its stub applied. Two other checks I had first taken for layers proved to be controls when
  measured: the count check (without it, Node writes at the current position when given a bad one) and the refusal
  after the handler's close (without it, a step queued behind a running one runs after the close). Each now has a
  test and a row.
- **Rerun:** every row over a file this round changed, 162 rows, each red by assertion at the end. They ran in at most
  six capped streams, with the rows over `containment/reach.test.ts` (whose temporary root is fixed) in one. Earlier
  runs found six misses, each fixed:
  - two rows still named R7 titles R8 had removed, so their streams stopped at the baseline;
  - a recover test that failed in its cleanup before its assertion;
  - R8-5's test, whose assertion message carried the child's stack frames, so the failure read as the cage's (F87);
  - the bytes check, a layer once the writes became steps;
  - a connection test that could not prove the late-use row.
- **Coverage:** the detector is green.

### 16.4 Findings · where · type · recommendation · decision-needed

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| F85 | Measured before the design: a descriptor closed under a queued operation is reused by the next open in the process, and the queued write then lands in that other file. The same holds for a raw descriptor and for a `FileHandle` closed natively. Node's own `FileHandle.close` waits for that handle's operations in flight. So the cage never closes under a step. Per file at most one step of at most 64 KiB, queued before the end, lands after it, in its own file; its result is refused and is the node's `cage-revoked` row (in the harness, a red result while the drain lasts, F92). The steps queued behind it never start. This is a stated limit, by the architect's ruling | `containment/cage.ts`, SYS-14 | stated limit | None | No |
| F86 | The connection route was measured too: a socket could be moved to another thread, and its copy wrote after R7's end; the peer received it. So `connect` gives the same facade. A socket is destroyed at once at the end: its writes run on this thread, and a destroy cancels them | `containment/cage.ts` | measurement, fixed | None | No |
| F87 | R8-5's abort was reproduced on `7127434`, in a child process: a native handle reached through the handle object and moved to another thread made the run's end abort the process. Here the child exits 0. At first the red-proof script and the deletion runner read this test's failure as the cage's, not the test's, because its assertion message carried the child's stack frames. The child's stderr now goes to the log, and the failure is the test's own assertion | `corrections.test.ts` | red proof, explained | None | No |
| F88 | The change review's Medium. The marker now sits beside the log, on the log's device, where R7's sat beside the anchor file, which can be on another device. A device that fails after the start's probe, the log's fsync and then the marker's own, leaves no marker. The failure is then named to every caller (stop the node, recover by hand), but a start after a restart finds nothing. The ruling placed the marker beside the log. Also writing it beside the anchor file would add a second write path, and `audit recover` refuses two markers today, so it would need two identical markers to count as one | `audit/store.ts`, AU-9 | ruled placement, residual stated | Ratify the place; or rule a second copy beside the anchor file, with recover taking two identical markers | Yes |
| F89 | The change review's Low, fixed: a file's steps were not serialised, so every write a handler issued and never awaited, each as large as its buffer, could land after the end, against the stated bound. A file's steps now run one at a time, each checked at the use and again as it starts, and each reads or writes at most 64 KiB. A step counts as busy from when it is queued, so a handler's close waits for the steps asked for before it, as Node's does. My first form refused those, and its own test caught that. Tests, red on `7127434`, measure one 64 KiB step landed of three writes, and the close | `containment/cage.ts` | fixed | None | No |
| F90 | The change review's hardening item: a file's methods are read off each handle at its open, not from `FileHandle`'s prototype at load as a socket's are (Node does not export the class). Code that replaces that prototype before an open is the in-process class | `containment/cage.ts` | stated limit, the in-process class | CSR-WO-3004 | No |
| F91 | Must-run paths are normalised lexically: a link inside the repository is not resolved. This only matters in a CI environment hostile enough to plant one, where the job is already lost. The lint's new forms follow `path.sep` and `path.delimiter` only where compared to a literal | `scripts/test.mjs`, `early-return.test.ts` | observation | None | No |
| F92 | The harness's drain is about 25 ms. A late use is refused at the use, so its red result is in. Only the running step's own refusal can settle after the harness returns; there it reaches no verdict, but under dispatch it is still the node's `cage-revoked` row. The test of a write queued at the end asserts its refusal and the file's contents in the harness, and its row through dispatch | `containment/harness.ts` | stated limit | None | No |
| F79 | Superseded by R8-3: the walkthrough job runs through `check.mjs`; the only npm steps left are the named installs, the bill of materials, the audit report and the pack | `.github/workflows/ci.yml` | superseded | None | No |
| F82 | Settled: the architect ruled that the identifier rule wins. The connector's name stays out of this public repository and was given to the operator directly. Every push of this round minted its token the same way, narrowed to this repository and revoked after each push | push path | settled | None | No |

Not in R8, as before: the in-process class goes to CSR-WO-3004. F29, F33, F34, F40, F41, F43, F49, F53, F54, F78, F80
and F84 stand.

### 16.5 Gates (on the build host, in a capped scope)

- `node scripts/check.mjs` (every gate, as CI runs it): green, 22 steps. The core's and the teaching package's 126 files
  and 1,952 tests, with seven skipped as declared (the two real-manager tests, the tmpfs and write-back tests, and three
  Windows-only tests); the spikes' 69 and 8; the subset's 5. The deletion runner's self-test passes.
  - Its first run failed three teaching tests: a fixture there wrapped the cage's file in a Proxy, which a frozen
    object does not allow. The fixture now wraps it in a plain object, as a handler still can. The rows naming those
    tests are red again.
- The deletion rows: the rows over the changed files (§16.3), then the whole manifest: all 965 rows, each red by assertion, in six capped streams.
- The red proof: every R8 test, run against `7127434`'s source with this branch's tests: 29 tests red, each failing an
  assertion of its own:
  - R8-1: ten in `corrections.test.ts` and four in `call-bounds.test.ts`;
  - R8-2: the four "AU-9 (R8)" tests;
  - R8-3: three;
  - R8-4: the two runner tests, and the lint's six self-tests, against the earlier scanner.

  The test of a late use refused at the use passes there, as it should: there, a late use was refused at once by the
  earlier guard. It holds a row, not a fix.
- The walkthrough gate, end to end, in a scratch worktree with the harness installed offline: 11 of 11 steps, exit 0.
- The core's tests in a Linux container (`~/bin/capped-run`, 8 GiB, no network), with no `/run/systemd/system` and no
  `systemctl`: 1,940 passed, 7 skipped as declared. The 11 failures of every round are there: git
  and `ssh-keygen`, which the image lacks, and rule 1's npm route, which runs `node` by name with none on the image's
  `PATH`. So is a 12th, R8-3's directive test, which makes a git repository, and the image has no git. None involves
  the binding, and 39 binding tests print SYS-2's refusal.
- The leak gate: passes its self-test, the tree and the history.
- **CI's first run of this round** (`7bb4ed5`): every job green on ubuntu, every deletion shard, the walkthrough job
  (now through `check.mjs`), the leak gate, the audit and provenance; red on Windows on one test. R8-3's walkthrough
  test found no job, because Windows checks the workflow out with CRLF (only `packages/` is pinned to LF) and its
  pattern was anchored on LF. The test now reads the workflow's line endings as LF, the same assertion, and passes
  against a CRLF copy. The next run's result is in the pull request's checks.
- **CI's second run** (`ea74152`): the pull-request run green on every job, ubuntu and Windows. The push run's
  deletion shard 12 stopped at its baseline: the harness test of the routes to a kept file asserted that the long read's
  refusal was in the verdict, and on that runner the read settled after the harness's drain, which F92 states it may.
  No stub ran. The assertion is removed; the read's refusal is still asserted in that test, and its row through
  dispatch, where no drain applies.

### 16.6 Adversarial pass: an independent change review, and a second read

- **The change review.** A fresh read-only reviewer (the `security-reviewer` agent) read the diff from `7127434`. Its
  threat model was the rules files and the northstar: an edition's handler inside the node, a failing storage device
  under the audit store, and a hostile environment around CI. It found:
  - a Medium, the marker on the log's device (F88). This is stated and left to the architect, since the ruling chose
    the place;
  - a Low, the steps not serialised (F89), now fixed;
  - a hardening item, the file methods read at open (F90), which is the in-process class;
  - three threat-model updates.
- **The fix took three tries; each time a test showed what was wrong.**
  - First, removing the check at the use, as a duplicate of the start's, made a late use wait behind a running step.
    Its refusal could then miss the harness's verdict. The check stays, its reason is written at the site, and it has a
    test and a row.
  - Second, serialising made a handler's close refuse a write asked for just before it. A step now counts from when
    it is queued.
  - Third, measuring the two checks I had first taken for layers showed both were controls (§16.3).
- **A second read** of everything after the review (the queue, the 64 KiB steps, the close, the reduction) found
  nothing. It answered four questions with paths:
  - no close under a running step, and no step after the close;
  - no more than one step, nor one over 64 KiB, after the end;
  - no new way for the queue to stall: a step that never settles held the close before too, and a file is a regular
    file opened non-blocking;
  - a queued step keeps its caller's call, so another tool's step is refused at the use.
- Neither reader saw text addressed to a reviewer in the data.

### 16.7 Reduction pass (diff; a fresh subagent proposed, the builder applied)

Reduction pass (diff): −3 lines net · 2 duplicates removed · 1 dead comment removed · 2 protected kept · 2 findings below.
- **Applied:** the cage takes `isSafeInteger` from `own.ts` instead of capturing it again; an import alias in place of
  a second name; a comment left from R7's native close removed and one corrected; `check.mjs` writes the walkthrough's
  name once and derives the whole run's order from it.
- **Kept, unlabelled, reported:** the facade's unreachable `catch` around the close (its close is a captured async
  call); the error-code extraction written three times in the store.
- **Protected:** the two `belt-and-suspenders:` layers in code (§16.3).
- **Also applied:** `writeFile` now uses the same stepped write as `write`, so its own loop is gone.

## 17. R9: the fix round after the fifth re-test

Both reviewers re-tested `7bb4ed5` and found R8's High closed: the facade holds. R9 is a small
round. R9-1 to R9-3 are fixed on this branch, and R9-4 is stated in SYS-14,
`CageRevoked`'s comment and the harness's limit. Each fix has a committed test that fails an assertion of its own on
`7bb4ed5` and passes here, and a deletion row for each control it adds (§17.3). Before any R9 work, the head was made
green on CI: `ec7d22f`, the F96 fix pushed alone, passed every job (§17.5). No real service was touched.

**The disclosure rule holds for this section.** Each entry names the kind of defect and its remedy; how to reproduce
one lives only in the tests' code.

**Decisions before merge are unchanged from §16**: F83, F88, F70, F71 and F69.

### 17.1 Item · class · fix · test · row

| R9 | Class | Fix | Test (red on `7bb4ed5`, green here) | Deletion row |
|---|---|---|---|---|
| R9-1 | Call lifetime: an operation begun before the end could still act after it | An `open` that truncates checks its cage again, live and for its own call, immediately before the truncation, with no `await` between, as `replace` checks before its rename: refused, its handle closed and the file whole. A `list` checks again before it reads the directory and before it answers, and a `list` that fails after the end is refused, not its error (F97). Up to its first `await`, each runs on its entry's check. `replace`'s temporary-file write is stated under F40 (F93) | `call-bounds.test.ts`: "R9: an open in w its handler did not await truncates nothing…", "R9: a list its handler did not await answers nothing…", "R9: a list its handler did not await that fails once the call has ended is refused…" (red on `7bb4ed5` and on the head before it), each through dispatch and each the node's `cage-revoked` row | `cage-open-truncate-checks-call`, `cage-list-checks-call`, `cage-list-failure-refused` |
| R9-2 | Silent passes: a must-run entry that could never match passed | An entry that names a file `DECLARED_SKIPS` does not name fails the run: nothing could hold it to run | `runner.test.ts` "R9: a must-run path that names an existing file with no declared skip is refused…" | `runner-must-run-declared`; `runner-must-run-exists` re-proven (§17.3) |
| R9-3 | Test validity: the marker-place test passed only for a user that a mode stops | The probe's name holds a non-empty directory, which no user, root included, can unlink or open as a file. The title and its row are unchanged | As root in a capped container: `7bb4ed5`'s form fails (the start went ahead), this one passes (F94) | `marker-place-proven` re-proven |
| R9-4 | Rules text | Stated (§17.2) | (statement only) | (none) |

### 17.2 R9-4: what was stated

- **SYS-14**:
  - an end starts no step and spawns nothing, and refuses the answer of a step still running;
  - that step, at most 64 KiB per file, may land, and what a read took can already be in the buffer the handler passed;
  - R9's checks in `open` and `list`;
  - what is left of F40, CSR-WO-3004's gate: an `open` submitted before the end can still create an empty file where
    its mode allows; a `replace`'s temporary file is written by Node's own `writeFile`, into that file alone, and is
    removed unrenamed; a rename the pool had not yet run.
- **`CageRevoked`'s and `revoke`'s comments** no longer say nothing was reached; they say no step starts and a running
  step's answer is refused.
- **The harness's limit** drops R7's guard on the handle object: since R8 a handler holds only the cage's objects, so
  every late use goes through a refusal that is heard.

### 17.3 Deletion rows

- **Four new rows**, one for each control R9 adds that a test can see: `cage-open-truncate-checks-call`,
  `cage-list-checks-call`, `cage-list-failure-refused`, `runner-must-run-declared`. Each stub was generated from the committed tree in a scratch
  worktree and turns its test red by assertion.
  - `cage-list-checks-call` deletes both of the list's new checks, in two hunks. Each check alone refuses what the
    other would: on Linux the check before the read refuses first, and the check before the answer covers a read
    that began before the end, and Windows, where nothing awaits before the read. Measured: with either removed alone
    both list tests pass; with both removed they fail.
- **`runner-must-run-exists` re-proven.** Since R9 an entry with no declared skip fails on that rule, so the R7 test's
  missing file, which was not declared, would have failed either way: red for the wrong reason. The test now names a
  declared file the tree lacks, alone, which only the existence check judges. Its stub was regenerated, along with
  two other runner stubs whose context moved, and `cage-list-trailing-slash`, now in the list's private method.
- **Rerun:** every row over a file changed since the last full run, 140 rows, each red by assertion, in at most six
  capped streams, with the rows over `containment/reach.test.ts` in one; after F97's fix, every row over `cage.ts` and
  `call-bounds.test.ts` again, 69 rows, each red by assertion. The whole manifest ran at R8's end (§16.5).
- **Coverage:** the detector is green.

### 17.4 Findings · where · type · recommendation · decision-needed

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| F93 | `replace`'s temporary file is written, chmod-ed and synced by Node's own methods, not checked steps, so a `replace` begun before the end can go on writing after it. Only that temporary file is touched. After the end the rename is refused, and the file is removed, unless its directory has come to resolve outside every root, when CNT-8 leaves it where it is. Stated under F40, as the ruling allows, rather than stepped: a test could only watch a file that is deleted moments later | `containment/cage.ts`, SYS-14 | stated under F40 | CSR-WO-3004 | No |
| F94 | The marker-place test is proven for root in a capped container (rootless, uid 0 inside): with `7bb4ed5`'s mode-based form the start went ahead; with the directory it refuses (EISDIR). Not run as the host's root, which this host's agents never are | `journal.test.ts` | measurement | None | No |
| F95 | An `open` submitted before the end can still create an empty file where its mode allows. The open's syscall is issued on the entry check, with no `await` before it, and once the pool runs it the call may have ended. It truncates nothing after the end (R9-1) | `containment/cage.ts` | stated under F40 | CSR-WO-3004 | No |
| F96 | CI's push run of `ea74152` failed one deletion shard at its baseline. A harness test asserted that a long read's refusal reached the verdict; on that runner the read settled after the drain, which F92 states it may. The assertion was removed in its own push before R9 (§16.5), and its refusal is still asserted there and through dispatch. Flagged because it removes an assertion: the property it held is one the design says it does not guarantee | `corrections.test.ts` | flaky assertion removed | Accepted at park (2026-12-20): the removal stands; the harness does not wait for steps in flight | No (ruled) |
| F97 | A `list` that failed once its call had ended, its directory's open or read failing or passing the bound, gave its caller that error, unheard: the error skipped the check before the answer. The ruling refuses a late result whatever it is, so it is fixed, not stated: `list` passes any error that is not already a cage refusal through the live check, and it is `CageRevoked`, audited once. A `list` already reading at the end still reads on, read only, to the end of the directory, and is stated under F40 | `containment/cage.ts`, SYS-14 | fixed (R9-1); remainder stated under F40 | None; the read-on is CSR-WO-3004's | No |

### 17.5 Gates (on the build host, in a capped scope)

- `node scripts/check.mjs` (every gate, as CI runs it): green, 22 steps. The core's and the teaching package's 126 files
  and 1,956 tests, with seven skipped as declared; the spikes' 69 and 8; the subset's 5. The deletion runner's
  self-test passes.
- The deletion rows (§17.3).
- The red proof against `7bb4ed5`'s source with this branch's tests: the three R9-1 tests and the R9-2 test, each red by
  an assertion of its own; R9-3 as root in a container (F94).
- The three R9-1 tests rely on a busy thread pool, so they ran 30 times, six at once in a capped scope: every run
  passed all three.
- The leak gate: `--tree` and `--history`, clean.
- CI: `ec7d22f` (F96's fix alone, before R9): the push run, the pull-request run and provenance green on every job,
  ubuntu and Windows, all 22 deletion shards. This round's head: in the pull request's checks.

### 17.6 Adversarial pass: an independent change review

- **The change review.** A fresh read-only reviewer (the `security-reviewer` agent) read the diff from `ec7d22f`, with
  the rules files and the northstar as the threat model. No findings and no hardening items. Its answers:
  - The entry check covers `open` and `list` up to their first `await`.
  - No path reaches the truncation without the new check: `w` and `w+` set `O_TRUNC`, the open strips it, and only
    the checked truncation follows. `replace` opens its temporary file in `wx`.
  - Neither `list` check leaks a descriptor.
  - CI's own must-run entries are all declared.
- **One fix, one sentence made exact.** It named two things the text said too broadly:
  - a `list` already reading at the end reads on and answers nothing, but an error from that read reached its caller
    as itself. The ruling refuses every late result, so this was fixed (F97), with a test and a row;
  - a `replace`'s temporary file is also chmod-ed and synced, and CNT-8 leaves it where its directory has come to
    resolve outside every root, now stated under F40 (F93).
- The reviewer saw no text addressed to a reviewer in the data.

### 17.7 Reduction pass (diff; a fresh subagent proposed, the builder applied)

Reduction pass (diff): nothing to remove in code · 0 duplicates · 0 dead paths · 0 protected · 2 findings below.
- **Not applied:** two comment trims in `cage.ts` (−3 lines, wording only). One of the comments is part of a stub's
  context.
- **Kept, checked:**
  - both `list` checks: on Linux each refuses a case the other does not, and the row deletes both;
  - the runner's existence check and its declared check: they never fire together, and each judges an entry the other
    cannot.

## 18. R10: text only, after the sixth re-test

One reviewer re-tested `f5e3a0a` and closed R8's facade (its regression tests held), R9's rule for must-run entries
and R9's marker test as root. What was left is the F40 class: work the cage had queued on the thread pool ahead of a
call's end that finishes once the end has passed. The gate ruled F40 a stated limit (2026-12-18), to be built in full
by CSR-WO-3004. The one defect R10 fixes is in the text: what SYS-14, and the docstring of `CageRevoked`, said went
beyond the code. **R10 changes text only.** It changes no code, no test and no deletion row, and every stub still applies to the
tree unchanged.

**The disclosure rule holds for this section.** Each entry names the kind of behaviour and its remedy; how to
reproduce one lives only in the tests' code.

**Decisions before merge are unchanged from §16**: F83, F88, F70, F71 and F69.

### 18.1 What was stated

- **SYS-14** (`containment/RULES.md`):
  - What the end refuses: a use after it, and a step that reaches its check after it, audited; nothing starts and
    nothing spawns.
  - That work already queued ahead of the end may finish after it, within the call's own domain, and that Limits says
    which of its outcomes are refused and which reach the handler.
  - An `open` whose truncation began before the end completes it after the end; one that reaches its check after the
    end is refused and leaves the file whole.
  - A `list` refused at either of its checks reads no further or answers nothing; one whose last check passed ahead of
    the end can still return its names after it. A `list` that fails after the end is still refused (R9).
  - Per file at most one step lands after the end. A read or a write moves at most 64 KiB; a facade's `truncate` is
    one step to any length, so the 64 KiB bound is no longer claimed for it.
  - F40's remainder adds what the reviewer found: the open's truncation, the outcome of an `open` that fails or of a
    `replace` that settles after the end, and the `list` that answers after its last check. It also adds what the
    independent read found (§18.4): a `connect` that fails after the end, an open's late refusal row, a service
    operation already running at the end, and a handler's close that was waiting when the end came.
  - The evidence column's two R9 titles about an open and a list are marked as covering an open or a list that
    reaches its check after the end. The titles stay as they are, because deletion rows name them.
- **`CageRevoked`'s docstring** (`containment/cage.ts`) now says what it is thrown for, and that not every outcome of
  work queued ahead of the end is refused with it.
- **The `#file` docstring** repeated the 64 KiB bound for every step; it now gives the bound for reads and writes and
  names truncate as unbounded. It is a comment in the same file, read with SYS-14, and no stub uses it as context.
- **The R9 changelog line** said neither operation acts after the end; it now says neither starts that step after it.

### 18.2 The reviewer's items, stated under F40 for CSR-WO-3004

| # | Item | Where | Type | Fix suggested for CSR-WO-3004 | Decision-needed |
|---|---|---|---|---|---|
| F98 | An `open` that truncates checks the cage right before the truncation, but that truncation is itself queued work: one started ahead of the end completes after it, so a file can be emptied once the call is over, within the call's domain | `containment/cage.ts` (`#openChecked`), SYS-14 | stated under F40 | Do the truncation (and `replace`'s rename) synchronously, with a function captured at load, right after the live check, so nothing destructive is left queued across the end | No |
| F99 | A `list` that got past its last check ahead of the end still waits for its directory handle to close before it answers, so its names can reach the handler after the end | `containment/cage.ts` (`#listing`), SYS-14 | stated under F40 | Run the live check once more after that close, just before the answer | No |
| F100 | An `open` that fails after the end, and a `replace` whose success or failure arrives after the end, reach the handler as they are: no `CageRevoked`, no row. (An `open` whose file arrives after the end is already refused, and so is a `list` that fails then.) | `containment/cage.ts` (`open`, `replace`), SYS-14 | stated under F40 | Give `open` and `replace` the same settle wrapper `list` has since R9: an outcome that is not already a cage refusal passes through the live check first | No |
| F101 | A facade's `truncate` is a single step of any length, so the "at most 64 KiB lands after the end" bound held for reads and writes only, not for it | `containment/cage.ts` (`#file`), SYS-14 | stated under F40 | None was suggested; the bound is now claimed for reads and writes only | No |

**Left as is, for CSR-WO-3004.** Two comments in `cage.ts` say the same as the old text: the one at the open's
truncation check, and the one at the list's read check. Each lies in a deletion stub's context, so changing either
would mean regenerating that row, which R10 rules out. Once F98 and F99 are built, both become true.

**F95 superseded in part.** §17.4's F95 says an open truncates nothing after the end; F98 replaces that sentence.

### 18.3 Gates (on the build host, in a capped scope)

- `node scripts/check.mjs` (every gate, as CI runs it): green, 22 steps. The core's and the teaching package's 126 files
  and 1,956 tests, with seven skipped as declared; the spikes' 69 and 8; the subset's 5.
- No row changed: every stub applies to the changed tree, and the coverage detector is green. Nothing R10 changed
  is a line a stub deletes.
- The leak gate: `--tree` and `--history`, clean.
- CI: in the pull request's checks.

### 18.4 Adversarial pass: an independent read of the text against the code

- **The read.** A fresh read-only reviewer (the `security-reviewer` agent) read SYS-14 and both docstrings after the
  change, sentence by sentence, against `cage.ts`, `facade.ts` and `systemd.ts`. Every changed sentence was true. It
  found four places where SYS-14 still claimed more than the code did, at Low, none a vulnerability. Each is now
  stated in SYS-14:

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| F102 | A service operation already running at the end (`show`, `journal`, or a restart past its check before the spawn) finishes, is answered to its handler and writes its `ended` row: its check is at its start only | `containment/systemd.ts`, SYS-14 | stated under F40 | CSR-WO-3004: the same settle wrapper as F100, for service answers | No |
| F103 | A `connect` that fails after the end rejects as itself; only one that succeeds is refused. A later check of an open in flight that finds a refusal writes a `containment-refused` row after the call's answer, as a `replace`'s does | `containment/cage.ts` (`#connected`, `#openChecked`), SYS-14 | stated under F40 | CSR-WO-3004: with F100 | No |
| F104 | A handler's own close, waiting when the end comes, resolves after it, unrefused. SYS-14 read as if its answer were refused; that sentence now names the late step's answer | `containment/cage.ts` (`#hold`), SYS-14 | stated under F40 | None: it only closes the handler's own file | No |
| F105 | The evidence column quoted the two R9 titles without their scope | SYS-14 | text | Fixed: scope added beside the titles | No |

- It confirmed the two comments left in §18.2 are false today, as stated there, and pointed at F95 (above).
- It saw no text addressed to a reviewer in the data.

### 18.5 Reduction pass (diff)

Reduction pass (diff): nothing to remove. The diff is text only, and each sentence it changes states one fact once.
SYS-14 is the rule; the two docstrings and the changelog point at it.
