# FEEDBACK: CSR-WO-3000 (the Linux host edition's tool set): the build

Branch `wo/CSR-WO-3000` (PR #161), with live `main` merged in at `a2561e1` by a merge commit (`8ccbb84`). The first
run, which stopped at the flag-and-stop with nothing built, keeps its FEEDBACK in `9dcb82b`; its §0.1 is the data-source
measurement this build starts from. `main`'s FEEDBACK at the merge was `-3004`'s and `-3004a`'s; it stays in `a2561e1`.
Measured on Node v24.21.0 on the build host (Linux 7.0, 2026-12-23 UTC) and on CI's runners where named. No system
service was shown, restarted or read on the build host: every service and journal test runs against stub programs.
Every commit's author and committer is the project bot's noreply address.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## 0. Measured first

### 0.1 Where each tool's data comes from

Through the core's `RecordingCage` (from the built core), on the build host:

| Tool | Source | Domain | Build host |
|---|---|---|---|
| `host.status` | `/proc/uptime`, `/proc/loadavg`, `/proc/meminfo` | one `fs:` root per file | each read, 0.4 to 2.2 ms |
| `network.summary` | `/proc/net/dev`; `/proc/net/tcp`, `tcp6`, `udp`, `udp6` (bound sockets, local address only) | one `fs:` root per file | each read; `/proc/net` is a link to `/proc/self/net`, followed once when the root is registered |
| `disk.mounts` | `/proc/self/mountinfo` (mounts only; usage is backlog, as amended) | `fs:/proc/self/mountinfo` | read |
| `process.list` | `cage.list("/proc")`, then `/proc/<pid>/status` for each pid | `fs:/proc` (§0.5) | 105 names, 41 pids, every status read in 11 ms; `/proc` is mounted `hidepid=invisible` here, so only the service user's own processes |
| `file.read`, `dir.list` | `cage.open(<root>/<path>, "r")`, `cage.list(<root>/<path>)` | `fs:<root>` | as the teaching edition, and CNT-13 to CNT-15 |
| `file.create` | `cage.open(<root>/<path>, "wx")` | `fs:<root>` | as the teaching edition's create-only write |
| `service.status`, `service.journal` | `cage.service(unit).show()`, `.journal({ lines, sinceSeconds })` | `svc:<unit>` per read unit | stubs only (§0.6) |
| `service.restart` | `cage.service(unit).restart()`, then `.show()` | `svc:<unit>` per restart unit | stubs only (§0.6) |

Under a single-file root the cage refuses `/proc/self/environ` (measured), as the amendment wants. The first run measured
the same files on CI's runner (196 pids visible there, no `hidepid`); the edition's suite reads them there again on
every run (§6).

### 0.2 The fixed invocation: the core's binding, not the edition's

The first run's F1 is answered by `-3003`'s core binding (`containment/RULES.md` SYS-1 to SYS-22). Every service tool
calls `ctx.cage.service(unit)` and nothing else: the program paths, the argument vectors and the unit check are the
core's. The edition imports no built-in at all (`"builtins": []`), spawns nothing and opens no socket. No tool is
`arbitrary_exec`, so the first flag clause does not fire.

### 0.3 The journal backend: the core's anchor

As amended on 2026-12-17, the journal is `-3003`'s core audit anchor (`AUDIT_ANCHOR_SINK=stdout-journal`, rows mirrored
best effort with `AUDIT_JOURNAL_MIRROR=on`, AU-28 and AU-29), and this edition builds no `AuditStore`. The README says
how an operator configures it. `append`'s contract is unchanged, so the second flag clause does not fire.

### 0.4 Numbers without `Math`, `Number`, `parseInt`, `Set` or `BigInt`

No name is added to `PERMITTED_GLOBALS`. A decimal field from `/proc` is matched against a strict pattern (digits, an
optional fraction) and only then given to `JSON.parse`, which is permitted. A hexadecimal field (a socket's address and
port) is read digit by digit from a fixed table. Counters that can pass 2^53 (an interface's byte and packet counts)
are answered as exact decimal strings, never rounded. Collections are `Map`s and arrays.

### 0.5 The process list needs `fs:/proc`, which the amendment rules out

The 2026-12-17 amendment says the process list uses `Cage.list`, and that each `/proc` read pins single-file roots,
never `fs:/proc`, because `fs:/proc` reaches `/proc/self/environ`. Both can't hold for the process list: listing
`/proc` needs a root at `/proc`, and the pids are not known when the domain is pinned. Measured: under `fs:/proc` the
cage lists `/proc` and reads `/proc/<pid>/status`, and it also reads `/proc/self/environ`. F1 (§2) is the question. This
build gives `process.list` the domain `fs:/proc`. Its handler reads only `/proc`'s names and `/proc/<pid>/status` for
names that are all digits, and the reach test holds it to those.

### 0.6 Tests never touch a real service

- On the build host, unprivileged user namespaces are refused (`unshare -rm`: "write failed /proc/self/uid_map:
  Operation not permitted"; the kernel's AppArmor restriction on unprivileged user namespaces is on), so a private
  namespace is not available. Every service and journal test uses stub programs, as the core's own systemd tests do
  (`SystemdBinding.open` with programs the test wrote, owned by the test's user).
- A node started by `startNodeFromEnv` builds its registry with the core's own cage factory, which opens the real
  binding when a tool pins an `svc:` unit (`node/start.ts`). So a node started end to end in these tests serves the tools
  with no `svc:` entry, and the service tools are served end to end through the core's pin gate, registry and transport
  with the stub binding (`pinForTest` with `cageFor`, as `systemd.test.ts` SYS-9 does). No core change is made for this.

### 0.7 Settings

`definitions(settings)` (NODE-1) builds the tools from three settings, each refused at start when malformed:
- `HOSTLINUX_ROOT`, the fenced root, by default `/srv/clearseal/host-linux/files`;
- `HOSTLINUX_UNITS`, the units `service.status` and `service.journal` may read;
- `HOSTLINUX_RESTART_UNITS`, the units `service.restart` may restart: its containment domain is that list.

A service tool is defined only when its list is set. A unit is drawn from the pinned list by the input schema's `enum`,
never free text. The committed manifest (`pins/host-linux.json`) pins the defaults, so it holds the seven tools that need
no unit; an operator who names units pins their own.

## 1. Built

`packages/host-linux`, a thin edition (N1): `definitions(settings)` and `configSchema`, declared in `package.json`
(`clearseal.exports`), `"builtins": []`, type-only imports of the core through its entry. The supply-boundary check
reports it clean, and the pin CLI approved its manifest in the core's locked-down child (`pins/host-linux.json`, seven
tools).

| Tool | Class | Domain | Untrusted · privacy |
|---|---|---|---|
| `host.status` | `read_only` | `fs:/proc/loadavg`, `fs:/proc/meminfo`, `fs:/proc/uptime` | no · no |
| `network.summary` | `read_only` | `fs:/proc/net/dev`, `tcp`, `tcp6`, `udp`, `udp6` | no · no |
| `disk.mounts` | `read_only` | `fs:/proc/self/mountinfo` | yes · no |
| `process.list` | `read_only` | `fs:/proc` (F1) | yes · yes |
| `file.read` | `read_only` | `fs:<root>` | yes · yes |
| `file.create` | `owned_state`, create-only basis | `fs:<root>` | yes · no |
| `dir.list` | `read_only` | `fs:<root>` | yes · yes |
| `service.status` | `read_only` | `svc:` the read list | no · no |
| `service.journal` | `read_only` | `svc:` the read list | yes · yes |
| `service.restart` | `state_change`, `elevated` (F2) | `svc:` the restart list | no · no |

- **No exec.** No tool names a program or an argument; the service tools name a unit, and the binding's fixed vectors
  do the rest (§0.2). No tool is `arbitrary_exec`. Only `service.restart` is `elevated` (F2).
- **Fine-grained.** Each tool does one thing; the only inputs are a path, a text, a unit, a line count, a span and a
  process limit. No tool takes a mode, a program argument or a peer address.
- **The fence is the core's cage.** The file tools open `<root>/<path>` through `cage.open` and list through
  `cage.list`; a link that leads outside is refused by the cage (CNT-1 to CNT-15), and a path with a `.` or `..` segment,
  an empty segment, a leading or trailing `/`, a character outside `[A-Za-z0-9._/-]` or more than 1,024 characters is
  refused by the pinned schema and again by the handler. The patterns are flat (the core's validator refuses nested
  quantifiers), so the path rule is two patterns, one under `not`.
- **Create-only.** `file.create` opens with `wx`: a name in use, a link at the leaf included, is refused, never followed
  or overwritten.
- **Units from a list.** Each service tool's unit is an `enum` of its own list in the pinned schema, checked again by
  the handler; its domain is that list as `svc:` entries in canonical order, so the cage refuses any other unit before
  the binding runs (SYS-1). A bare template name fails the canonical grammar (A14), so a template is listed only as a
  named instance.
- **Bounds, refused not cut.** A kernel file over 4 MiB, a status file over 64 KiB, a file over 248 KiB and a directory
  over 4,096 names each fail the call or are refused, naming the bound. Every answer is measured as the transport
  measures a result, escapes included, against 248 KiB, and refused naming the fix when it would not fit (F5). Lists of
  interfaces, sockets, mounts and processes are bounded and say how many there were (F8).
- **The root setting.** `HOSTLINUX_ROOT` is absolute, canonical, free of control characters, and never in `/proc`,
  `/sys` or `/dev` (F4).
- **The journal backend** is the core's anchor (§0.3). `test/node.test.ts` starts this edition through the core's own
  `clearseal-node` entry, under its lockdown flags, with `AUDIT_ANCHOR_SINK=stdout-journal`, `AUDIT_JOURNAL_MIRROR=on`
  and its standard output a connected Unix socket that `JOURNAL_STREAM` names, as systemd connects one. The rows it
  mirrored equal its log's lines, and `audit verify --anchor-journal` on what the socket received exits 0 (measured: 10
  rows, 10 checkpoints, 0 rows after the last).
- **Wiring.** The workspace and its build in `scripts/check.mjs`, the built package in the deletion runner, the
  lockfile entry, the declared Linux skips, and the edition tests' source imports in `one-door.test.ts`'s row 10 list.
  No core source changed.

## 2. Finding · where · type · recommendation · decision-needed

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| F1 | `process.list` cannot hold to single-file `/proc` roots: it must list `/proc`, and pids are not known when the domain is pinned, so its domain is `fs:/proc`, which reaches `/proc/<pid>/environ` and `cmdline` at the cage (§0.5). The handler opens only `/proc` and `/proc/<digits>/status`; the reach test and the `hostlinux-pid-filter` row hold it to that. Both reviews named it: the cage, the second layer, is missing for this one tool | `src/processes.ts` | WO mechanism vs its acceptance; Low (change review) | Built with `fs:/proc`. To close it: a core domain form for a listed directory with per-entry file roots (a core change, so not here), or drop `process.list` until there is one | **Yes**: keep `fs:/proc` with the handler and row as the guard, or drop the tool until the core can express it |
| F2 | `service.restart` was `state_change`, not `elevated`: text any local party can write (journal lines, file text, process names) reaches the calling model through the node's own read tools, and could prompt a restart that no person approved | `src/services.ts` | Medium (change review); fixed | Now `elevated`: a node serving it needs an approval backend (CAP-7), and each restart answers pending until a person approves it or a window covers it. Tested end to end: pending with nothing spawned, approved by link, one restart, then `used`. Row `hostlinux-restart-elevated` | **Yes**: the WO names only the allowlist. Keep approval (built), or rule that the allowlist alone suffices |
| F3 | A directory in the root swapped for a link during `file.create` can leave an empty file with the caller's name in an outside directory the service user can write. The cage refuses the call after the open and never writes content. Measured by the attacker: 1,786 empty files outside in 20,000 racing rounds through the cage, 20 in about 100 calls through the transport before the rate limit | core `containment/cage.ts` (open), `src/files.ts` | Low; core's stated limit (CNT-9 class, CNT-8 leaves a created file) | Stated in the README; closed by the edition OS cage (`-3002`, `openat2` `RESOLVE_BENEATH`). Needs a writer in the root, which the README says to rule out | No |
| F4 | `HOSTLINUX_ROOT` accepted `/proc`, `/sys` and `/dev`: a root of `/proc` let `file.read` return the node's own environment and other processes' (attacker, reproduced with a real node) | `src/config.ts` | Low (operator setting); fixed | Refused at start in `/proc`, `/sys` or `/dev`, and with a control character. Row `hostlinux-kernel-root` | No |
| F5 | Answers over the transport's 256 KiB result cap failed with its internal error, not the tool's refusal: escapes (a control character takes six bytes) made a 64 KiB file, a directory of 1,100 long names, or a long journal too large, and the README's 256 KiB was wrong | `src/read.ts`, `src/files.ts`, `src/services.ts` | Low; fixed | One bound for every answer, measured as the transport measures (escaped), at 248 KiB, refused naming the fix. It replaces the journal's raw-byte check (its row `hostlinux-journal-bytes` is removed, `hostlinux-answer-bound` added) and `file.read`'s separate 256 KiB | No |
| F6 | On a `/proc` mounted `hidepid=1`, other users' pids are listed but their `status` does not open, and `process.list` failed the whole call (attacker, by reading; this host is `hidepid=invisible`) | `src/processes.ts` | Low; fixed | Such a pid is counted under `unreadable`, not listed; tested with a cage that answers `EACCES` | No |
| F7 | A dangling link inside the root, pointing outside, answers "no file" when its target is absent and is refused when it exists: one bit about an outside path | core `resolveReal` | Low; stated | Stated in the README; needs a writer in the root | No |
| F8 | `network.summary`, `disk.mounts` and `process.list` answer at most their bound and report the total; a local user with more than 1,000 sockets can push a listener out of the list shown | `src/network.ts`, `src/disk.ts` | Low (change review); stated | Kept: a summary that says how much it left out. The alternative is to refuse over the bound | Confirm |
| F9 | A hard link or a mount inside the root is inside (the cage judges paths). Bind mounts were not testable: unprivileged user namespaces are refused here | the cage | Info; stated | Stated in the README | No |
| F10 | A FIFO in the root is refused with "reached outside its containment domain" (the core's message for a non-regular file through the transport). It fails closed; the message misleads | core `transport` | Info | A core message change, outside this WO's fence | No |
| F11 | Under the create race (F3), refused creates also left 2,460 empty files inside the root (the cage never unlinks by a name that may resolve elsewhere); those names are then taken | core `containment/cage.ts` | Info | As F3 | No |

## 3. Tests

Seven files in `packages/host-linux/test`, 50 tests, all passing on the build host:
- `definitions.test.ts` (every platform): the tools per setting; each tool's class, flags and domain, every domain in
  canonical order; no `arbitrary_exec` in any build or the committed manifest, only `service.restart` elevated; the
  committed manifest admitted whole by the pin gate, and service tools without a re-pin refused as unpinned; a planted
  `arbitrary_exec` tool refused at construction, by the exec switch and, with it off, by its domain; `service.restart`
  refused without an approval backend; the path schema (`..`, `.`, absolute, empty segment, trailing `/`, blank,
  backslash, 1,025 characters refused; `.profile`, `...`, `a..b`, 1,024 characters admitted); the unit enum (another
  unit, case, suffix, option, another template instance, a bare template refused); the journal and process bounds; the
  settings refused at start.
- `parse.test.ts` (every platform): each parser on kernel text, strict decimals, counters and hex; RFC 5952 addresses;
  the kernel-file bound; `hidepid=1`'s unreadable pids.
- `reads.test.ts` (Linux): the four kernel reads on live `/proc`, each reaching only its pinned files; `/proc/self/environ`,
  `cmdline` and `/proc/1/status` refused under each single-file domain; `process.list`'s limit, order and seven fields,
  no command line.
- `files.test.ts` (Linux): read, create and list; a link leading outside refused for each, nothing outside read or
  written; a link inside admitted for read and refused at a listing's leaf; every malformed path refused by the handler
  before any reach; create-only; the size, escape and UTF-8 refusals.
- `services.test.ts` (systemd hosts; elsewhere each asserts the binding's refusal, SYS-2): status, journal and restart
  through the pin gate, registry, approval service and transport with stub programs; the binding's fixed vectors;
  off-list units, variants and options refused with nothing spawned; the handler and cage layers each shown alone;
  restart pending, approved, run once; an alias refused even when approved; a read tool cannot restart.
- `reach.test.ts` (Linux): the reach harness over every tool passes and names every sink; each tool with a domain entry
  taken away goes red naming it; the service tools through the binding, red for a unit taken away.
- `node.test.ts` (Linux): the end-to-end node on the journal anchor (§1).

The Linux-only tests are declared skips (`scripts/declared-skips.mjs`); none returns early (the early-return rule is
green). No test shows, restarts or reads a real unit.

## 4. Deletion rows

Twenty-eight rows (`hostlinux-*`), one hunk each, generated from the committed source and built in a scratch worktree
before running. Every row went red by assertion under its stub, with every named test red (26 rows name one test,
two name two).
They cover: the path schema's three parts and the handler's three re-checks; create-only; `file.create`'s text bound;
`file.read`'s bound; the one answer bound; the kernel-file bound; the unit enum and its re-check; the journal's untrusted
tag; no `arbitrary_exec`; `service.restart` elevated; the strict decimal, counter and hex parsers; the number re-check;
the socket state filter; the pid filter; the process limit; single-file `/proc` roots; a domain naming every sink (the
reach harness); the unit list's repeat and size checks; the kernel-root refusal. `hostlinux-journal-bytes` was added
and then removed in this PR (F5: its check became the one answer bound, `hostlinux-answer-bound`). The coverage
detector is green: every new test file is in a row.

## 5. Adversarial pass

A fresh subagent attacked with a valid token, using real nodes through the core's entry, the transport, and the cage
directly, with stub programs for every service call. It wrote nothing in the repository. It found no way out of the
root, no restart off the list, no smuggled argument and no secret through the process list or the journal: nothing
Critical, High or Medium. Its Lows are F3 (reproduced), F4 (reproduced), F5 (reproduced), F6 (by reading) and F7
(reproduced); its Infos F9 to F11. What held, in short:
- **Paths:** every malformed path refused by the schema (`..`, `/`, `.`, empty and trailing segments, 1,025 characters,
  control characters, `%2e`, backslash, look-alike Unicode, arrays, `null`, prototype keys); duplicate keys and lone
  surrogates refused by the core's parser; the handler's re-check behind it.
- **Links:** file and directory links leading outside, dangling links, relative and two-level links, links into
  `/proc/self`: refused by the cage for read, create and list. Read and list races, 20,000 and 12,000 rounds: no outside
  byte or name returned (O_NOFOLLOW and the post-open check).
- **Units:** 34 spellings refused by the enum; each lower layer shown alone (handler, SYS-1, the service effect, the
  binding's grammar); an alias refused by SYS-8, a read tool's restart by SYS-10; nothing spawned for any refusal.
- **Arguments:** every spawn used the binding's fixed vectors; the journal's bounds refused at the schema and again by
  SYS-6.
- **Settings and pins:** malformed lists refused at the schema, at `definitions` or by A14; a node whose root differs
  from its pin refused to start (drift).
- **Secrets:** a process with a secret in its arguments and environment never showed it; a process naming itself with
  a forged `Uid:` line got no field in (the kernel escapes it).
Not testable here: bind mounts (no user namespaces), FUSE stalls, `hidepid=1`, real systemd.

**What neither review saw.** Both reviews ran while the tree moved. The attacker did not probe the approval path of
the elevated restart (F2), and the fixes for F4, F5 and F6 landed after both reviews; each has its own tests and rows,
but no second adversarial run covered them. The external red team, which the gate calls before merge, starts from
this list.

## 6. Change review

The `clearforge-security-audit` change review (a read-only reviewer, no shell) returned five findings and two
hardening items; none Critical or High, so nothing blocked. F2 (Medium) is fixed. F1, F3, F7 and F8 are above. The
hardening items, both taken: `file.create` is now `untrusted_input_facing` (its text is the model's, as the teaching
edition's create-only tool), and `dir.list` `privacy_sensitive`; re-pinned. Its threat-model notes: whether a
non-elevated `state_change` tool may run unapproved beside tools feeding the model untrusted text (answered for this
edition by F2), and that the README's "keep the root writable only by the service user" is the condition the stated
limits rest on.

Change review: 5 findings (0 blocking), 2 hardening, 3 threat-model updates.

## 7. Reduction pass (diff)

A fresh subagent asked the four questions of the package; it proposed four cuts and I took three:
- `src/tools.ts` folded into `src/index.ts`, its only importer (one module fewer; the manifest's hashes unchanged);
- the handle check in `services.ts` removed: the core's `cage.service` resolves the binding's handle or rejects, so
  it could not fire, and no row named it;
- the test helper's unused service-call parameter removed.

Not taken: deleting the README's module table, which restates each `src/*.ts` header's clauses. It is prose, so it is
the operator's to cut; listed here. Protected, kept: every handler re-check of what the pinned schema checks (path,
text, unit, numbers, unit list, root), each with its own row. During the passes `file.read`'s 256 KiB bound and the
journal's 192 KiB byte check also became the one answer bound (F5), and the journal's row with it.

Reduction pass (diff): −19 net · 0 duplicates removed · 1 dead path removed · 1 module merged · 6 protected kept · 1 finding below (the module table, for the operator)

## 8. Gates

- **The full check (`scripts/check.mjs`)** on the build host: everything green except one rule, which the first run
  caught: `node.test.ts`'s setup returned early off Linux. It now runs its setup only on Linux, with no return (the
  early-return rule is green). Rerun on the branch as pushed: §9.
- **Deletion:** the 28 rows red (§4), the coverage detector green, `rows.lock` in step.
- **Leak gate** over the tree: clean. Test template instances use `app@i_1.service`, since an instance such as
  an instance named with a plain word after the `@` reads as an address to its e-mail rule.
- **Supply boundary:** `host-linux: clean`. **One door:** the edition tests' source imports listed in row 10.
- **Pin:** `pins/host-linux.json` re-pinned through the locked-down child after each definition change; the test holds
  the committed manifest to the definitions built with no setting.

## 9. CI

- **Run 51382601189 on `81caa8e`:** 32 of 33 jobs green; `test (windows-latest)` red. No test failed there (2,269
  passed, 50 skipped), but the runner refused three skips no list declared: `reach.test.ts`'s Linux-only tests were
  never added to `scripts/declared-skips.mjs`, and on Linux nothing skips, so no local run could show it. Fixed by
  declaring them; a check of every `skip:` in the edition's tests against the list now finds all 17 declared. The same
  run showed the definitions test green on Windows with a binding-free cage factory (`81caa8e`).
- **Run 51388174481 on `76c8f93`:** `test (windows-latest)` green; control-deletion shard 15/22 red in its baseline
  (and the aggregate gate with it), on `packages/core/test/node/native-bytes.test.ts`'s inventory test, which this WO
  does not touch. PR 169 (docs only) had failed the same file's control on Windows.
- **The cause, measured.** The file, as CI runs it (`scripts/test.mjs`), 30 times each under a 4-CPU cap, three at a time:
  `main` (`a2561e1`) failed 1 of 30 and `76c8f93` 2 of 30. Every failure was the `WritableStream` probe answering
  `read later/held` at one k (60 twice, 5 once), with two more runs flipping to `as called` at one k without failing.
  Every other probe's line was the same in all 60 runs, and the control found `CompressionStream` alone in every run.
  The probe's sink read its chunk after a 20 ms timer while the act comes after k event-loop turns; under load 60 turns
  outlast 20 ms, so the filled and the detached runs at one k fall on opposite sides of the act, which reads as a hazard
  no native work made. Not this WO, and not nondeterminism in the lockdown.
- **The fix,** in its own commit (`core test fix: native-bytes' WritableStream sink reads after the act, not a timer`):
  the sink waits on a promise the measurement releases right after its act. The inventory, its classes and names are
  untouched. After it: 30 of 30 under the same cap, and 30 of 30 at six streams on four CPUs, every `WritableStream`
  line `read later/not held` at every k and every control `["CompressionStream"]`. The row naming the file
  (`lockdown-uncopied-globals`) is still red, both named tests by assertion.
- **A vacuous line, found at close-out.** The definitions test filtered the committed manifest's entries by
  `capability_class`, which a manifest entry does not hold (it holds a name and a hash), so the line could not fail. It
  now holds the committed manifest to the build with no setting, name and hash, and goes red when one hash changes
  (shown); the tools it pins are the ones shown not to be `arbitrary_exec`. Row `hostlinux-no-exec` still red.
- The run on the fixes: reported with the PR.

## 10. Fix round R1 (the external red team's findings on `fdd9c00`)

The round's findings are named here by class only. The plan is written first and the outcome follows it.

### 10.1 Plan

| Item | Class | Fix, at its cause | Red-proof (fails on `fdd9c00`) | Row |
|---|---|---|---|---|
| R1-1 core lock | High: the approval link and code readable back by a tool, so a caller approves its own call | The core's `stderr` notifier is allowed only when standard error is an interactive terminal; otherwise start is refused, naming the webhook notifier. Kept minimal: one check where the notifier is chosen, with a seam for the core's own in-process tests (as `StartNodeOptions` already is: the entry passes none). Stated in the core's approval RULES and both READMEs, with the deployments it now refuses | A real node refused for each refused kind of standard error (a journal-style socket, a regular file, a pipe); one under a pseudo-terminal still starts | one |
| R1-1 own-unit lock | (same High, second lock) | The node refuses to start when a pinned `svc:` unit is the unit it runs in, resolved from the kernel's record of its own control group, not from any spelling; an alias is already refused at every call by the binding (SYS-8), so the canonical name is the only one that can reach the node's own journal. **Placement:** in the core's start, not the edition: an edition's `definitions` does no I/O and a handler cannot learn its own process, so the edition cannot resolve it. Flagged for the gate | A node with its own unit listed refuses start; with the notifier lock deleted, the flow still stops here | one |
| R1-1b | Report only | Measured on `main`: can a read tool return what the stderr notifier wrote (for example standard error redirected into a readable root)? Its severity, who can trigger it, and whether the core lock closes it | — | — |
| R1-2 | Medium: a permission error inside a domain classed as a containment refusal | In the cage: a path inside the domain whose resolution fails for lack of permission, below an ancestor whose real path is inside the domain, answers a permission error (nothing is opened), not a containment refusal; a link leading outside is still refused | The cage on a directory without search permission; a real `/proc` mounted `hidepid=1` in CI (this host refuses user namespaces; the runners can mount one in a private namespace with sudo) | one |
| R1-3 | Medium: the kernel-root check made by spelling | In the core: an `fs:` root whose real path lies in `/proc`, `/sys` or `/dev` while its pinned spelling does not is refused at start, and fails closed in the cage on every call (a root swapped for a link later) | A root that is a link into `/proc` refuses start; swapped after start, the call is refused | one |
| R1-4 | Low: a restart decided by something other than a person | `service.restart` pinned `untrusted_input_facing: true`: human-only (APR-6), never in a window (WIN-1); re-pinned | A delegated approver refused; a window policy naming it refuses start | one |
| R1-5 | Low: a restart's outcome misreported | The tool answers what is known: issued, and its state unknown, when the restart outlasts the tool's own limit (below the handler's) or the follow-up status read fails | Stub restarts slower than the limit, and a failing follow-up read | one |
| R1-6 | Low: three read tools fail opaquely or refuse with a fix the caller cannot apply | The journal's output cap answered as the tool's refusal naming `lines`; `network.summary` reads its tables in bounded chunks, keeping only what it reports; `disk.mounts` drops whole mounts to fit and reports how many it left out | Each against stub or temporary inputs | one each |
| Info | The root setting accepts non-ASCII control and format characters; caller-chosen text beside the unit in the approver's view | Refuse every control, format, line- and paragraph-separator character in the root (schema and re-check). The approver's view: measured and reported | A root with each such character refused | one |

Every service test runs against stubs. Then a diff-sized reduction pass, and the gates.

### 10.2 Outcome

| Item | Built | Red-proof on `fdd9c00` | Rows |
|---|---|---|---|
| R1-1 core lock (APR-40) | `startNode` refuses, with the listener backend and `APPROVAL_NOTIFIER=stderr`, a node whose standard error is not an interactive terminal (`isatty(2)`, read once; a test seam, `stderrIsTerminal`, for in-process starts), naming the webhook notifier. Rule in `approval/RULES.md`; the settings table's `APPROVAL_NOTIFIER` row; the root, teaching and host-linux READMEs. | `terminal.test.ts`: a regular file, a Unix stream socket (as the journal connects one) and a FIFO each start on `fdd9c00` (red); a pseudo-terminal starts on both | `approval-stderr-terminal-only` |
| R1-1 own-unit lock (SYS-23) | `startNode` refuses a pinned `svc:` unit that is a `.service` component of the node's own control group (`/proc/self/cgroup`, every hierarchy; a seam, `controlGroup`). An unreadable file, other than absent, refuses start. Placed in the core, not the edition: an edition's `definitions` does no I/O and cannot know the node's unit, and every edition that pins `svc:` gets it. Rule in `containment/RULES.md`; the host-linux README. | `own-unit.test.ts`: the node's own unit, a nested group and a user manager above it all start on `fdd9c00`, with standard error a terminal (red) | `node-own-unit-refused`, `node-own-unit-unreadable` |
| R1-1b | Report only: §10.3 | — | — |
| R1-2 (CNT-16) | In the cage, on Linux: a path whose real path cannot be resolved for lack of permission is judged by the deepest ancestor that resolves, unless the entry just below it is a link; inside a root the open or listing answers the kernel's EACCES or EPERM. Off Linux it is refused as before (no check after the open there, CNT-3). | `denied.test.ts` (a `000` directory in the root: refused on `fdd9c00`, red); `hidepid-real.test.ts` on a real `hidepid=1` `/proc` in CI (§10.4) | `cage-denied-is-kernels`, `cage-denied-link-judged` |
| R1-3 (CNT-17) | In the core, for every `fs:` root: its real path, resolved once when its cage factory is built, refuses start when it is the whole file system or lies in `/proc`, `/sys` or `/dev` while the spelling does not. The edition's spelling check stays. | `kernel-root.test.ts` and `operator-files.test.ts`: a root linked to `/proc` and one linked to `/` start on `fdd9c00` (red) | `cage-root-real-kernel`, `cage-root-whole-fs` |
| R1-4 | `service.restart` pinned `untrusted_input_facing: true`: Rule-of-Two, so human-only (APR-6) and never windowed (WIN-1). No re-pin was needed: the committed manifest pins the seven tools that need no setting, and the service tools need a unit list. | `services.test.ts`: the registry marks it human-only and a window policy naming it refuses start; both false on `fdd9c00` (red) | `hostlinux-restart-untrusted` |
| R1-5 (SYS-24) | The binding: the restart limit 60 s → 8 s, the show before a restart under the show's limit, so show + restart + the tool's show (28 s) fit the 30 s handler limit; a refusal carries `issued` only where systemctl restart ran and its limit or a signal ended it, and the row's outcome is then `issued`. The tool answers `restart: "issued", status: "unknown"`, or `restart: "done", status: "unknown"` when the show after it fails. | `services.test.ts`: a restart past its limit, a hung show before it, a failing show after it, and the budget (red on `fdd9c00`: a failure, a refused row, a 60 s limit) | `systemd-restart-issued-row`, `systemd-pre-show-not-issuing`, `systemd-pre-show-own-limit`, `systemd-restart-within-handler`, `hostlinux-restart-issued-answer`, `hostlinux-restart-state-unknown` |
| R1-6 | The journal's `output-cap` answered as the tool's refusal naming the fix; `network.summary` and `disk.mounts` read their tables line by line (`eachLine`, 16 MiB a table), keep what they report and count the rest, and answer the most whole entries that fit (`fitting`). | `large-tables.test.ts` (a 5 MB udp table, 1,000 mounts of 400-character paths) and the journal case in `services.test.ts`: each fails on `fdd9c00` (red) | `hostlinux-journal-cap-refusal`, `hostlinux-table-streamed`, `hostlinux-table-bound`, `hostlinux-summary-fits` |
| Info, root characters | `HOSTLINUX_ROOT` refuses `\p{Cc}\p{Cf}\p{Zl}\p{Zp}` at start, naming the code point. | `definitions.test.ts` (red) | `hostlinux-root-unseen` |
| Info, approver's view | Measured, not changed: §10.5 | — | — |

Changed from the plan: CNT-16 holds for a read-mode open and a listing only, and the entry just below the resolving
ancestor must not be a link (both from the change review, §10.6); CNT-17 also refuses a root that resolves to the whole
file system, the same class by another link; SYS-23 removes systemd's one-underscore escape before it compares (§10.6);
the plan's "an alias is already refused at every call by the binding" was wrong for `journal`, which runs no show, so
it is a stated limit of SYS-23, and the code comment that said it is corrected. The development walkthrough
(`dev/as-harness/walkthrough.ts`, a named gate CI does not run) started its node with standard error on a pipe and the
stderr notifier, which APR-40 refuses; it now sets the webhook notifier to a closed loopback port, as the test harness
does. Spawned test nodes got the same; in-process starts pass the seam.

Red-proofs on `fdd9c00`, measured: the round's tests run against `fdd9c00`'s eight changed source files, everything
else at the round's head. `terminal.test.ts` 1 of 4 (the three refused kinds red by assertion; the pseudo-terminal passes,
as it should), `operator-files.test.ts` 3 of 4 (CNT-17 red), `services.test.ts` 7 of 14 (R1-4, the four R1-5 cases, R1-6
and the restart's answer shape red), `definitions.test.ts` 12 of 14 (the restart's flag and the root characters red).
`own-unit`, `denied`, `kernel-root` and `large-tables` fail there at import, since they import what R1 adds; their proof
by assertion is each guard's deletion row, which turns the named tests red with that guard alone removed.

### 10.3 R1-1b, measured on `main` (report only)

`main` has the same class, through another tool. Measured with the teaching node on `main`, standard error redirected
to a note-shaped file inside the notes root: `notes.publish` answers pending; `notes.read` of that file returns the
approval line, link and code; `show` and `approve` on the listener both answer 200; the redeemed call publishes. It
needs an operator's misconfiguration (standard error into a served root) and a caller that can reach the approval
listener (loopback by default). Severity: Medium by default, High where the listener is exposed beyond loopback. It is
the class R1-1 is, not a new finding beyond it, and **APR-40 closes it**: a file is not a terminal, so that node no longer
starts. Not closed by it: a terminal whose output is recorded and read back; the webhook endpoint is the operator's.

### 10.4 R1-2: where a real `hidepid=1` `/proc` test runs

Not on the build host: it refuses unprivileged user namespaces (writing `/proc/self/uid_map` is refused), and its own
`/proc` is mounted `hidepid=invisible`, which hides other users' pids rather than listing them unreadable. **It runs on
the CI Linux test runner**: a step after the check mounts `/proc` with `hidepid=1` in a private mount and PID namespace
(`sudo -n unshare`), drops to the runner's user, and runs `hidepid-real.test.ts` with `CLEARSEAL_HIDEPID=1` and
`CLEARSEAL_MUST_RUN` naming it, so a skip there fails the job. Off that step the case skips as declared; measured here,
with `CLEARSEAL_MUST_RUN` set and the namespace absent the run fails, and on this host's own `/proc` the mount assertion
fails. The test takes the last `/proc` line of `/proc/self/mounts` (the namespace keeps the host's below it).

### 10.5 Info: the approver's view

Measured from the code, not changed. The view's `arguments` is the whole approved call (APR-37): beside
`arguments.unit` it carries `clientCapabilities` (an object the client chooses, within its byte bound) and, on the
modern era, `inputResponses` and `requestState`. Each has a member line in the node's shape (APR-36), which states its
key, length and scripts, but nothing says the text is the caller's. For `service.restart` the unit is from an enum, so
that free text is the only caller prose in the view. Recommendation, a core change for its own round: label every member
of the call other than `protocolVersion` as the caller's in the shape's header.

### 10.6 Adversarial pass: the independent change review

A read-only reviewer with no stake in the code, on the round's diff (the security-audit skill's change review): **0
findings, 6 hardening items, 4 threat-model notes.** Acted on, in scope and small:
- CNT-16 let a write-mode open through to the kernel; with `O_CREAT` a permission changed between the check and the open
  could create an empty file outside the root before the check after the open refused it. Now reads and listings only,
  with a row (`cage-denied-reads-only`) and a test.
- systemd escapes a cgroup component that starts with `_`, `.` or a controller's name and a dot; SYS-23 compared the
  escaped name. Now unescaped, with a row (`node-own-unit-unescaped`) and a test.
- The output cap now marks a killed restart issued too, and the answer says the restart may still be running, not that
  systemd took it: the binding cannot know systemctl asked before it was stopped.
- The table bound is 16 MiB, not 64, so one `network.summary` reads at most 64 MiB of kernel text over its four tables.
Stated, not built (each needs a mistaken operator or a non-caller principal):
- A kill for a changed vector after the spawn, and a spawn error once the child has a pid, record a restart `refused`
  that may have run: audit accuracy only.
- SYS-23 compares the pinned side by name, and `journal` runs no alias check, so an alias of the node's unit pinned for a
  journal tool passes both; nor does it see a scope, a private cgroup namespace, or a standard error inherited from
  another unit. APR-40 closes the flow alone in each. (Wrong: §11.2 corrects it. A recorded terminal with a blinded
  SYS-23 passes both; APR-41 closes that flow.)
- CNT-17 tests by path, not file-system type: procfs or sysfs mounted elsewhere (a container's `/host/proc`) is not
  refused. `statfs`'s type would cover it.
- A reach below a directory the process may not search is now recorded allowed, so the tripwire's refused-reach count no
  longer counts it.
Threat-model notes: a logged terminal passes APR-40 (`docker -t` under a journald or file log driver, `screen -L`):
the RULES row now says so. The others are the comment fixed above and the delegate opt-in below.

### 10.7 Decisions for the architect

1. **A delegate can still decide a restart, by an explicit opt-in.** `APPROVAL_DELEGATE_CONTAINED` naming
   `service.restart@<tool_hash>` turns human-only off, because APR-6 counts a `svc:` domain as containment. By default a
   restart is a person's. Refusing the opt-in for a `svc:` domain is a core rule change, left for a ruling; the README
   says not to list it.
2. **The own-unit lock is in the core, not the edition**, as the plan flagged: the edition's `definitions` does no I/O,
   and every edition pinning `svc:` gets it.
3. **APR-40 refuses existing deployments**: any node with the listener backend and the stderr notifier whose standard
   error is not a terminal (a systemd service, a container without a TTY, `nohup`, CI, `2>` to a file). Each needs the
   webhook notifier. The root README says so.

### 10.8 Reduction pass, and the gates

Reduction pass (diff): −10 net · 2 duplicates removed (`parseSockets` and `parseMountinfo`, wrappers only tests called
once the summaries read line by line) · 1 fact derived, not restated (`MAX_TABLE_BYTES = 4 * MAX_PROC_BYTES`) · 0
protected kept · 3 findings below. Run by a fresh agent over the round's diff. Findings for the owner: the restart
note's "8 s" and the journal refusal's "1 MiB" restate the binding's `SERVICE_TIMEOUT_MS` and `SERVICE_OUTPUT_CAP`, which
the core's package entry does not export to an edition; `bounded` (interfaces) and `fitting` (sockets, mounts) are two
truncations in one answer; `HOSTLINUX_ROOT`'s character check overlaps the schema's C0 pattern, deliberate (the
schema's pattern cannot name C1 or format characters) and not labelled.

Deletion rows: 21 new, one per guard R1 adds. 21 old stubs whose context R1 moved were re-cut with the same deletion
(13 byte-identical in their changed lines; 8 whose guarded line R1 rewrote). Every stub applies. Run locally, by id: the
21 new and the 219 old rows over the changed files, 240 of 240 RED by assertion; after the reduction, the 12 rows over
its files, 12 of 12 RED. The coverage gate is green; `hidepid-real.test.ts` is in `unlisted.json` with its reason.

### 10.9 After the first park: the Windows failure, and what opening the binding reaches

Run 51516914257 at `0edf985`: 31 of 32 jobs green; `test (windows-latest)` failed R1-4 in `services.test.ts`. Its two
`pinForTest` calls passed no `cageFor`, and the core's default factory opens the systemd binding for any entry naming
an `svc:` unit, which refuses on Windows (`ContainmentConstructionError`). The fix is test-only: a recording factory with no
binding, as every other service test passes. The 10 rows naming `services.test.ts` were rerun, 10 of 10 RED.

Every R1 test checked for the same. The only other that pins an `svc:` unit without a binding-free factory is
`own-unit.test.ts`, whose starts go through `startNode`, which has no `cageFor` seam (adding one is a core change, not
made). It passes on Windows because its assertion takes the binding's refusal as "not SYS-23", as the test says.

What opening the binding does (`SystemdBinding.open`, SYS-2, SYS-3): on Linux, an `lstat` of `/run/systemd/system`, and
of `systemctl` and `journalctl` and every directory above each, with their identity. **No program runs, no socket is
opened, and nothing reaches the service manager**: a program runs only when a call reaches a unit handle, and these tests
call no tool through that registry. Measured under `strace` (program runs, connects, stats) on the build host:
- the two R1-4 pin calls with the default factory: stats of those three paths, twice; no program run, no connect. With
  the binding-free factory: none of the three.
- the whole of `services.test.ts` and `own-unit.test.ts`: programs run are node, the tests' stub programs in their own
  directories and `/bin/sleep` (run by the stubs); every connect is TCP to 127.0.0.1; no Unix socket at all, so no D-Bus
  and no manager socket.

**One test on the build host does reach the real service manager, and it predates R1** (CSR-WO-3003):
`packages/core/test/containment/systemd.test.ts`, "SYS-5, §3: against the real systemctl", runs wherever the real binding
opens, which it does here, and calls the real `systemctl show` for nine unit names that exist nowhere (each answers
`LoadState=not-found`). That is a read through the service manager: no unit that exists is named, nothing is started,
stopped or restarted. Every full check and every deletion row naming that file on the build host ran it, this round and
earlier ones. Not changed here (outside R1's scope, and it checks SYS-5 against the real program); **a decision for the
architect**: gate it as `systemd-real.test.ts` is (CI only, `CLEARSEAL_SYSTEMD_TESTS=1`), or keep it. `systemd-real.test.ts`,
which starts and restarts a transient unit it made, is skipped as declared on the build host and runs only in CI.

## 11. Fix round R2 (the external re-test of R1, on `0edf985`)

No Critical or High. Every fix has a test that is red on `b1c09fa` and a deletion row for each guard. Wherever a test can
use existing exports, it does, so that it fails on `b1c09fa` by assertion rather than at import.

### 11.1 Plan

Measured first, on the build host, before planning:
- **The procfs quirk is real here.** A second open of `/proc/self/net/dev` or `/proc/net/udp` makes the kernel name the
  first descriptor `… (deleted)`; `/proc/loadavg` does not. Both descriptors and the name keep the same device and inode.
- **`statfs` of `/proc/self/fd/N` reports the held file's own file system**, the descriptor the kernel calls deleted
  included: procfs `0x9fa0`, sysfs, cgroup2, devpts, ext4 for a tree file, tmpfs for a scratch file.
- **devtmpfs reports tmpfs's magic** (`/dev` reports the same type as `/tmp` and `/run`), so no type check can tell it
  apart.

The items:

- **R2-1 (Medium), the cause.** On Linux each open, replace and listing resolves the real path and its device and inode
  before it opens. After the open, a kernel name ending ` (deleted)` is still refused, as CNT-1 says, unless `statfs` of
  the descriptor says procfs. The test is the descriptor's file system type, never a path prefix: `/proc/<pid>/cwd`, `root`
  and `fd` lead off procfs and keep CNT-1's check. On procfs the descriptor is judged by its device and inode against
  that pre-open real path, which must be inside the root. There is no retry.
  Tests: two overlapping opens, and a child looping opens of the test's own `/proc/<pid>/net/*` while the cage reads, each
  printing the kernel names it saw, so a green row can be diagnosed.
- **R2-2 (Medium), the cause.** After every open and listing, `statfs` the descriptor (through its `/proc/self/fd` link)
  and refuse procfs, sysfs, debugfs, securityfs, tracefs, cgroup and cgroup2, configfs, bpf, pstore, efivarfs, devpts,
  mqueue, binfmt_misc, nsfs, fusectl and the security modules' file systems.
  - **Exception:** only where the root that holds the descriptor's real path names one of `/proc`, `/sys` or `/dev`. The
    root is judged alone, never by any other root in the domain.
  - **Fails closed:** a `statfs` that fails is a refusal.
  - **devtmpfs:** a stated limit, since its device nodes are already refused as files that are not regular.
  - **Tests:** a mount-free test through a seam for the file system type in the cage's effects, which is what the deletion
    row runs. Then a real bind mount of `/proc`, a link to it, and procfs mounted below the root, in CI's namespace step
    beside the hidepid test. `CLEARSEAL_MUST_RUN` names both files, the step check is updated, and the namespace file is
    unlisted, as the hidepid test is.
- **R2-3 (Low).** Start is refused when the listener's notifier is stderr and any served entry pins an `svc:` unit. It
  needs neither the terminal check nor the cgroup, and it comes after SYS-23 and before the registry is built.
  - APR-40 and SYS-23 stay.
  - The own-unit test's "another unit" case moves to the webhook notifier, so it is not masked.
  - §10.6's "APR-40 closes the flow alone in each" is corrected: a recorded pseudo-terminal with a blinded SYS-23 passed
    both.
- **R2-4 (Low).** Once a restart's `started` row is written, it never ends as `refused`. Kept per invocation:
  - **A systemctl restart that exits non-zero** ends with a new outcome, `failed`. The tool answers that the restart ran
    and failed, with the state read after it.
  - **A restart that is revoked, signalled, or ended by its limit or the output cap** ends `issued`, with its reason.
  - **The show before the restart** stays `refused` on any error; it gets a row.
  - Every reader of the outcome is checked for the new value.
- **R2-5 (Low).** `network.summary` gets one time budget per call across its four tables, checked between reads, on an
  injected clock. Past it, the tool answers what it counted with `complete: false`. The byte bound stays, and reaching it
  also answers `complete: false` rather than refusing. `disk.mounts`, which reads through the same function, answers the
  same way: a scope note, the same class. Descriptions and pinned hashes are checked.
- **R2-6 (Low).** Each restart note names its reason (its limit, a signal, the output cap, the call ending). A note names
  `service.status` only when that tool serves the unit.
- **Info.** I1: `HOSTLINUX_ROOT` also refuses default-ignorable code points, U+2800, and every space separator but
  U+0020. I2: mountinfo is split on single spaces after ` - `, so an empty source stays empty. I3: SYS-7's restart timing
  is brought up to date.
- **R2-7 (the architect's ruling).** `systemd.test.ts`'s real-`systemctl` test runs only where `CLEARSEAL_SYSTEMD_TESTS=1`
  (CI), with a declared skip elsewhere, and the CI job's `CLEARSEAL_MUST_RUN` names the file.
  - Rows naming that test are checked.
  - **The proof:** the whole suite traced on the build host, with no run of the real `systemctl` or `journalctl` and no
    connect to the manager's sockets.
  - The binding's open (stats only, §10.9) is unchanged.

Cage, start and binding edits stay single-threaded. The change review runs before the outcome.

### 11.2 Outcome

| Item | Built | Rule | Proof |
|---|---|---|---|
| R2-1 (Medium) | On procfs, by the descriptor's file system type, no name is read after an open or listing. The descriptor's device and inode must equal those of the file resolved before the open, whose real path must be inside a root. Off procfs, CNT-1 is unchanged. | CNT-1 | `kernel-fs.test.ts`: twenty rounds of overlapping opens; 300 opens beside another process looping opens of the same files; a swapped descriptor refused. Each test prints the kernel name it saw. Rows `cage-procfs-by-inode`, `cage-procfs-same-file`. |
| R2-2 (Medium) | After every open and listing, `statfs` of the descriptor. A kernel file system type is refused unless the root holding the file names `/proc`, `/sys` or `/dev`. A type that cannot be read refuses. devtmpfs is a stated limit. | CNT-18 | `kernel-fs.test.ts`, through the effects' `fsType` seam. `kernelfs-real.test.ts` on real mounts in a CI mount namespace: a bind mount of `/proc` and of `/sys`, a link to one, procfs below the root, and a root that is the bind mount. Rows `cage-kernel-fs-refused`, `cage-kernel-fs-own-root`, `cage-fs-type-unreadable`. |
| R2-3 (Low) | With the listener backend, the stderr notifier refuses start wherever a served entry pins an `svc:` unit. It comes after SYS-23, before the registry. | APR-41 | `own-unit.test.ts`: at a terminal beside another unit, and with a control group naming none. Row `node-stderr-beside-services`. |
| R2-4 (Low) | A restart is marked when systemctl restart is spawned, so its row never ends `refused` after that. A non-zero exit ends `failed`, and the tool answers that it ran and failed, with its state. Any other end, revoked included, ends `issued`. | SYS-24 | `systemd.test.ts` (binding), `services.test.ts` (tool). Rows `systemd-restart-failed-outcome`, `systemd-restart-spawn-marks`, `systemd-restart-exit-ran`, `hostlinux-restart-failed-answer`. |
| R2-5 (Low) | One 10 s budget for each `network.summary` call across its socket tables, on an injected clock. Past it the tool answers what it counted, with `complete: false`. The byte bound stays a refusal. `network.summary` is re-pinned. | (edition) | `large-tables.test.ts`. Row `hostlinux-network-budget`. |
| R2-6 (Low) | A restart's note names its reason (its limit, a signal, the output cap). It names `service.status` only where that tool serves the unit. | (edition) | `services.test.ts`. Rows `hostlinux-restart-note-reason`, `hostlinux-restart-note-served`. |
| I1 | `HOSTLINUX_ROOT` also refuses default-ignorable code points, U+2800, and every space but U+0020. | (edition) | `definitions.test.ts`. Row `hostlinux-root-invisible`. |
| I2 | mountinfo is split on single spaces, so an empty source stays empty. | (edition) | `parse.test.ts`. Row `hostlinux-mount-empty-source`. |
| I3 | SYS-7's restart timing is corrected: 10 s for the show, then 8 s for the restart. | SYS-7 | docs |
| R2-7 | The real-`systemctl` test is CI only, with a declared skip elsewhere. CI's `CLEARSEAL_MUST_RUN` names its file. | (tests) | Traced on the build host, §11.4. |

Changed from the plan:
- **R2-1: no name is read on procfs at all.** The first build still read the kernel name and refused a deleted one only
  off procfs. Its looping-opener test then failed three runs in three: the name changed between the `readlink` and the
  `realpath` of the same link.
- **R2-4: marked at the spawn, not at the `started` row.** A refusal between the row and the spawn ran nothing and stays
  `refused`. This includes the program's identity, the vector, the timer and an observer. The held item's words were
  "once started is written"; its intent was "though systemctl ran", and a row there would otherwise say issued for a
  restart that never ran. The R1 limit is closed too: a kill for a changed vector after the spawn now ends `issued`.
- **R2-5: the byte bound stays a refusal, and `disk.mounts` is unchanged.** The plan had a table past the byte bound
  answer `complete: false` too, and `disk.mounts` answer the same way. The item asks for the time budget in place of
  the call's limit and keeps the byte bound. A table past the bound (`MAX_TABLE_BYTES`, four single reads) is
  refused by name (`TableTooLarge`), as at R1. Which of the two a large host meets first was not measured. Answering
  past the byte bound partially as well is a small change, if the architect wants it.
- **R2-6: the call ending has no note.** A restart revoked after its spawn ends `issued` in its row (R2-4), but its
  caller is gone, so no answer carries a note. The notes are for the limit, a signal and the output cap.
- **§10.6 corrected:** "APR-40 closes the flow alone in each" was wrong. A recorded terminal with a blinded SYS-23
  passed both. APR-41 closes that flow.

**Red-proofs on `b1c09fa`, measured.** Each run uses `b1c09fa`'s changed sources with the head's tests:

| Test file | Passed on `b1c09fa` | Red there |
|---|---|---|
| `kernel-fs.test.ts` (cage) | 1 of 5 | both R2-1 tests, both R2-2 tests |
| `own-unit.test.ts` | 3 of 4 | APR-41 |
| `systemd.test.ts` | 47 of 50 | both R2-4 tests |
| `services.test.ts` | 12 of 16 | R2-4, R2-6, and both R1-5 note checks |
| `large-tables.test.ts` | 3 of 4 | R2-5 |
| `definitions.test.ts` | 11 of 15 | I1, the R1 Info wording, and the two manifest checks the re-pin moved |
| `parse.test.ts` | 11 of 12 | I2 |

The `kernel-fs.test.ts` test that passes on `b1c09fa` checks what the procfs exception must not admit; its proof is its
deletion row.

**Deletion rows.** R2 adds 16 rows: one per guard, and one for the change review's real-path check (§11.3).
- **Re-cut stubs.** 23 older stubs whose context R2 moved are re-cut with the same deletion. 8 of them sit on a guarded
  line that R2 rewrote.
- **First run.** 286 rows ran over every file R2 changed: 283 red. Three missed, each now fixed:
  - `cage-procfs-by-inode`: its test threw rather than asserting. The looping-opener test now collects its failures and
    asserts on them.
  - `hostlinux-restart-failed-answer`: its stub did not build. It is re-cut.
  - `cage-undeclared-reach`: a second copy of the inside check hid it (§11.3).
- **Reruns.** The 116 rows over the cage, and the three that missed, then went red, all 116. The 57 rows over `start.ts`
  and `network.ts` went red after the reduction cuts.

### 11.3 Adversarial pass and change review

The change review was one read-only reviewer on the R2 diff. It found no findings and two hardening items; both are
built:

| Hardening item | What was built | Row |
|---|---|---|
| On procfs, identity rested on one device and inode pair taken before the open. | A second layer: the kernel's name for the descriptor, read once, must be the file resolved before the open, with or without " (deleted)". It is labelled belt-and-suspenders. The R2-1 quirk changes only that suffix, so a single read cannot race it. | `cage-procfs-same-file` drops both layers. |
| The CNT-18 exemption read only the pinned spelling of the first root holding the file. A root spelled under `/proc` that resolves elsewhere, such as `/proc/self/root/...`, exempted procfs or sysfs mounted below it. Only operator configuration reaches this. | The exemption needs a root holding the file that names `/proc`, `/sys` or `/dev` both as pinned and by its real path. | New row `cage-kernel-root-real`, with a test using a `/proc/self/root` spelling. |

Also changed in the same commit: the post-open check now asks whether the file is inside through `#inside`, the same
check as before the open. R2's first build used a second copy of that loop. That copy hid the `cage-undeclared-reach`
row: with its stub applied, the copy still refused, so the row stayed green.

Two more items from the review are recorded, not built:
- **A rare spurious refusal, by the reviewer's reading of the kernel (not measured).** A procfs pid entry may get a new
  inode if its dentry is evicted between the check before the open and the open. That open is refused: it fails closed,
  and the window is tiny.
- **The budget clock can step backward.** The `network.summary` budget uses the wall clock by default. The 30 s handler
  limit still bounds the call.

Threat-model updates:
- The `failed` outcome in service-call rows.
- APR-41's refusal at start.
- CNT-18 covers every open, listing and temporary file on Linux.

### 11.4 R2-7: no test reaches a real service manager on the build host

The whole test step (`node scripts/check.mjs test`) was run on the build host under
`strace -f --seccomp-bpf -e trace=execve,connect`. The trace holds 13,659 execs and 6,856 connects.
- **No run of a real `systemctl`, `journalctl`, `busctl` or D-Bus client.** Every `systemctl` and `journalctl` exec, 98
  in all, is a test's own stub program in its temporary directory.
- **No connect to a systemd or D-Bus socket.** The only Unix sockets connected to are two tests' own journal sockets
  under `/tmp`, and the name service cache.
- **The SYS-5 real test skipped as declared.** Off CI it needs `CLEARSEAL_SYSTEMD_TESTS=1`. On CI, the job's
  `CLEARSEAL_MUST_RUN` names its file, so a skip there fails the job.

The same run found one failure: `one-door.test.ts` did not name the new kernel-fs test among the files whose text a
child node runs (its looping opener). It is now named.

### 11.5 Decisions for the architect

1. **R2-4: a restart is marked at its spawn, not at its `started` row** (§11.2). Confirm, or rule that the row is the
   mark.
2. **R2-5: the byte bound stays a refusal, and `disk.mounts` is unchanged** (§11.2). Confirm, or rule that both answer
   partially.
3. **devtmpfs is a stated limit.** It reports tmpfs's file system type. Its device nodes are refused as files that are
   not regular; its directories can be listed under a root that does not name `/dev`.
4. **The PR's title and body.** The build host's write path can push and open a pull request, but cannot edit one, so
   PR 161 still describes the first run. The title and a class-level body are drafted. The operator applies them, or the
   write path gains an edit.

### 11.6 Reduction pass, and the gates

A fresh agent read the diff with the four questions. Taken:
- APR-41's check sat between the SYS-23 doc block and `refuseOwnUnit`, and `network.summary`'s doc sat on the budget
  constant. Both doc blocks move back to their functions.
- The budget constant is no longer exported, since nothing else reads it.
- R2's second copy of the "inside a root" loop was folded back into `#inside` in the change review's commit (§11.3).

Found, not taken:
- The list of served entry kinds is built three times in `start.ts`: twice before R2, a third time by APR-41. One helper
  would hold it. It saves no lines and changes the stub context of rows over `start.ts`, so it is left for the gate
  pass.
- The first kernel-fs test checks for refusals twice: through the cage's refusal hook and through rejected opens. Both
  are kept: the hook is the audit seam.
- A fallback restart note ("how it ended is unknown") is unreachable today. Removing it needs a narrower key type.

Reduction pass (diff): ±0 net · 1 duplicate removed · 0 dead paths removed · 1 protected kept · 3 findings above.

Gates, on the build host before the push:
- **Full check:** `node scripts/check.mjs`, 25 steps, each exit 0. 2,349 tests passed, with 10 declared skips.
- **Coverage gate:** passes.
- **Leak gate:** `--tree` and `--history` both clean.
- **Identifier scan:** over the changed files and messages, its only hits are JWT algorithm names in pre-existing row titles.
- **Commits:** all authored by the bot.

### 11.7 The first R2 CI run: one row green on CI only

Run 51537331240 on `2ccb1ff`: 31 of 33 jobs passed. In deletion shard 21, `systemd-settle-at-limit` stayed green. That
row passed in every local run and on CI at R1, and R2 does not touch its stub or the path it deletes.

- **The cause is in the test's stub program.** The `capsetsid` case started its setsid grandchild in the background and
  at once wrote past the output cap. If the cap came before the grandchild called setsid, the group kill took the
  grandchild too. The pipes then closed, and even a binding with its settle at the cap deleted settled in time.
- **Reproduced on the build host.** Delaying the grandchild's setsid by 0.3 s gives the same miss, word for word.
- **The fix.** Both setsid cases now wait for a ready file the grandchild writes from inside its own session.
- **Proof.** The row went red three runs in three, in parallel, beside eight busy loops. The binding suite passes. No
  other row names either test.
