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
