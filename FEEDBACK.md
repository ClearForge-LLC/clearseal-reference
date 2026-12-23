# FEEDBACK: CSR-WO-3000 (the Linux host edition's tool set) — STOPPED at the flag-and-stop

Branch `wo/CSR-WO-3000`, cut from live `main` at `57b87b5` (#160). Measured on Node v24.21.0, on the build host on
2026-12-17 (UTC) and on CI's `ubuntu-latest` runner (run 49964782769, job `wo3000-probe`, a temporary job reverted
before parking). The probe changed no setting and no service on either machine, and restarted nothing on the build host.
It wrote probe lines to its own user journal, and one small result file per run, since removed. Every commit's author
and committer is the project bot's noreply address.

**`main`'s FEEDBACK** was `-2023`'s; it stays in `2160d99`. At the merge of `main` for the build (`a2561e1`), `main`'s was
`-3004`'s and `-3004a`'s (§1 to §23); it stays in `a2561e1`.

Entries are in the WO's shape: finding · where · type · smallest core change · recommendation · decision-needed.

## The stop, first

**Stopped, per the WO's flag-and-stop, before writing `packages/host-linux`.** No tool, manifest or test was built:
every shape I could build would depend on the rulings asked for below. The branch holds this FEEDBACK only (the probe and
its CI job were committed, run and reverted).

Which clauses fire:

1. **"a tool would need a core change": yes, for six of the ten tools and for the journal backend** (§0.1; F1 to F4).
2. **"the core classifies its fixed invocation as `arbitrary_exec`": no, but this is the WO's headline question, and the
   answer is worse.** The core never infers a class: a tool declares its rung, and a restart tool would declare
   `state_change`. But the core has **no way to express** a fixed-argument program invocation **at any rung**. The reach
   harness marks every child process undeclared, whatever the class and domain (`containment/harness.ts:217`, "A child
   process never is"). That holds for `arbitrary_exec` with a null domain too. It holds even when the spawn sits inside
   a `svc:` binding the cage admitted (measured, §0.2). And the supply-boundary test forbids an edition to import
   `node:child_process` at all (`test/boundary/supply-boundary.ts:71`). So the question goes to the architect as a
   **core ruling** (F1), as the WO says.
3. **"the journal cannot be written under `append`'s synchronous contract without weakening it": yes, as the row
   store.** A synchronous write to the journal can be made, but the journal never acknowledges a row, so a write that
   returns does not mean the row was kept. Measured instance: on the build host, 20,000 synchronous writes threw
   nothing, and fewer than 10,000 were kept in every run (§0.3). `append` cannot keep "throws if the row cannot be
   written" over that. **As the anchor it can work.** That needs a core change too, since today the anchor is a
   `FileAnchor`, hard-coded (`audit/config.ts:103`). It also bears on a ratified ruling and on a P3 exit clause (F3).
4. "anything would put a real key, host name or fleet name in the repository": no.

The questions are F1 to F7 (§2). Each names the smallest core change I can see. None is made here.

## 0. Measured first

### 0.1 Where each tool's data comes from

"Cage" means `ctx.cage.open(path, "r")` under a `read_only` tool's domain, run through the core's own `RecordingCage`.
Every `/proc` file below is a regular file (size 0), and the cage admits it under `fs:/proc` on both machines (CNT-1 and
CNT-2 hold on procfs).

| Tool | Best source | Build host | CI runner | Through the core today? |
|---|---|---|---|---|
| host status | `/proc/uptime`, `/proc/loadavg`, `/proc/meminfo` | admitted | admitted | **yes** |
| network summary | `/proc/net/dev` (interfaces); `/proc/net/tcp`, `tcp6`, `udp`, `udp6` (listening sockets: state `0A`, local address only) | admitted | admitted | **yes** |
| file read | `cage.open(<root>/<name>, "r")` | as the teaching edition | as the teaching edition | **yes**, with a fixed root (F4) |
| file write (`owned_state`) | `cage.replace` (CNT-4…CNT-10) | as the teaching edition | as the teaching edition | **yes**, with a fixed root (F4) |
| directory list | none | `cage.open` of a directory: refused, "it is a directory, not a regular file" | same | **no**: the `Cage` interface has no list operation (`containment/cage.ts:92`), and an edition may not import `node:fs` (F2) |
| process list | enumerate `/proc/<pid>/`, then read `stat` and `status` | `/proc` is mounted `hidepid=invisible` here: the service user sees only its own processes | 196 pids visible; `/proc/1/stat` admitted | **no**: enumerating needs a directory list (F2). And the result depends on the host's `hidepid`, which the README would have to state |
| disk summary | `/proc/self/mountinfo` (admitted) plus `statfs` per mount point | `statfs("/")` under `fs:/proc`: harness red, "undeclared fs:/" | same | **partial**: mounts yes, usage no. `fs:/` is refused as a domain (`containment/domain.ts:39`), and `statfs` is no cage operation (F2) |
| service status | the service manager's bus (`GetUnit`, then the unit's `ActiveState`) or `systemctl show` | both answer unprivileged (exit 0) | both answer unprivileged (exit 0) | **no** for the unit's state: a bus connection is a unix socket, and a program is a spawn. The harness marks both undeclared (§0.2), and the edition may import neither `node:net` nor `node:child_process` (F1). **Partial** from cgroup v2 files (`/sys/fs/cgroup/system.slice/<unit>/cgroup.events`, `memory.current`), read through the cage: whether the unit has processes, but not active, failed or activating (the adversarial pass, §3) |
| journal for one unit | `journalctl -u <unit> -n <N> --since <t>`, fixed argv | the system journal is unreadable without the `systemd-journal` or `adm` group; the user's own is readable | the runner user is in `adm` and `systemd-journal`; it reads the system journal | **no**: a spawn (F1). Reading the journal's binary files directly would also need a directory list and a parser of journald's file format. Here the files are readable only by that group |
| service restart | the bus's `RestartUnit`, or `systemctl restart <unit>`, fixed argv | not run on the build host (the probe restarts nothing there) | unprivileged: refused, "Access denied as the requested operation requires interactive authentication" | **no**: a spawn or a socket (F1). On a host it also needs a polkit rule or a unit permission for the service user, which is `-3001`'s scaffold |

So four tools can be built today (host status, network summary, file read, file write), with part of a fifth (the disk
summary's mount list); six cannot be built whole. Building the four alone would ship an edition with less than half the
WO's tools. Its manifest, README and
fine-grained split would then change again once F1 and F2 are ruled. So I did not build it (the scope fence: a core
change the edition needs is a stop).

### 0.2 The fixed invocation, by every route the core offers

A restart tool's natural shape is a `state_change` tool whose domain is `svc:<unit>` entries, whose handler calls
`ctx.cage.service(unit)`, and whose binding runs a fixed program with a fixed argument vector (no shell, no caller text).
I ran the core's reach harness over that shape, on both machines, with the binding supplied as the harness's `effects`:

| Route | Harness verdict (both machines) |
|---|---|
| `svc:systemd` domain, `cage.service("systemd")`, binding runs `/usr/bin/true` (`spawnSync`, no shell, no arguments) | **FAIL**: `undeclared spawn:/usr/bin/true (shim)`. The shim also refuses the spawn, so no run completes |
| the same, binding connects to the service manager's bus socket (`net.connect(<unix path>)`) | **FAIL**: `undeclared net:<the bus socket path> (shim)` |
| `fs:/proc` domain, `statfsSync("/")` | **FAIL**: `undeclared fs:/ (shim)` |
| A spawn straight from the handler (`state_change` under `svc:`, and `arbitrary_exec` under `null`) | **FAIL**, both: `undeclared spawn:/usr/bin/true` |

The cage admits the `svc:` reach itself. But the edition has no way to bind what it does:
- the default binding rejects, "no binding for service …: the edition binds services at deploy" (`containment/cage.ts:153`);
- `startNode` takes an edition's `definitions` and `configSchema` and nothing else (`node/start.ts:62`);
- the node's entry refuses any other export (`node/cli.ts:50`);
- the registry's `cageFor` option is never passed by `startNode`, so every served tool gets the `RecordingCage` with
  default effects (`pinning/registry.ts:122`).

The supply-boundary checker does list `cage` as an export kind (`supply-boundary.ts:62`). Architecture §5 (*Where OS
primitives live*) also says an edition may export "registered implementations of those interfaces when a host edition
needs them". But no path carries one to a running node.

### 0.3 The journal: store or anchor

How a Node process can write the journal with no native dependency:
- **A unix datagram socket** to the journal's native socket: not available. Node's `dgram` refuses `unix_dgram` with
  `ERR_SOCKET_BAD_TYPE`, on both machines.
- **A fixed program, synchronously** (`spawnSync("/usr/bin/systemd-cat", ["-t", <fixed tag>])`, the row on stdin): it
  works, at a mean of 2.8 to 4.2 ms per row on the build host and 3.7 ms on the runner (50 rows each). The event loop
  is blocked for each row, so a tool call's rows (three or four, my estimate) cost about 15 ms. It is a spawn, so F1 applies.
- **The service's own stdout, when its unit sets `StandardOutput=journal`** (`fs.writeSync(1, row)`): synchronous, and
  about 1 µs per row. The descriptor is a stream socket to the journal. No program is spawned, and no new reach is made
  either: the descriptor is the process's own. It needs `-3001`'s unit.

**What the journal does with a row it was sent.** It sends no acknowledgement. In a transient user unit with
`StandardOutput=journal`, 20,000 synchronous `writeSync` calls in a tight loop, every run on the build host in order:

| Machine | Written | Threw | Stored (read back with `journalctl --user -u <unit>`) |
|---|---|---|---|
| build host, run 1 (straight after a 2,000-row unit) | 20,000 | 0 | 7,997 |
| build host, run 2 | 20,000 | 0 | 9,956 |
| build host, run 3 (minutes after run 2) | 20,000 | 0 | **0** |
| build host, runs 4 and 5 (each 40 s or more after the last) | 20,000 | 0 | 9,953 · 9,954 |
| CI runner, one run | 20,000 | 0 | 20,000 |

The build host runs journald's defaults (`RateLimitIntervalSec=30s`, `RateLimitBurst=10000`). Run 1's 7,997 fits a budget
shared with the 2,000-row unit just before it (7,997 + 2,000 is about 10,000). Run 3's 0 does not fit a 30-second window:
it is reported, not explained. **The rate limit as the cause is my inference:**
no suppression message was visible to this user, and the runner's journald configuration was not read. A unit can set
its own limit (`LogRateLimitIntervalSec=`, `LogRateLimitBurst=`, `systemd.exec(5)`), so `-3001`'s unit could lift it.
That does not give `append` an acknowledgement. A row the journal does not keep, for this reason or any other (a full
disk, a restart of journald), never makes `append` throw. `systemd-cat` exits 0 in the same way, since its write to the
stream succeeded. **As the row store, the journal would weaken AU's "a node stops rather than serve unrecorded"**: the
WO's second flag clause.

**As the anchor** (`AnchorSink`, AU-12's "the OS log in P3"), the same loss is bounded, though not detected:
- checkpoints are rare (one per 100 rows or 5 minutes by default), far below any rate limit;
- each checkpoint covers the whole log up to its count, so a dropped checkpoint costs only the interval until the next
  kept one. `audit verify` reports rows past the last kept checkpoint as unanchored (exit 4, AU-12);
- what is **not** detected is the drop itself. AU-12 already says `verify` "cannot know how many checkpoints there should
  have been". A dropped checkpoint is a silent widening of AU-12's window, never a lost row;
- the rows stay in the JSON-lines store, under `append`'s contract as it is.

The anchor's value is different ownership. The service user can append to the journal and cannot rewrite or truncate
it. **Read-back, measured in a user unit only:** on both machines, a user reads its own unit's entries with
`journalctl --user`, unprivileged. Under `-3001`'s system unit, stdout lands in the **system** journal, so the
deployed shape's read-back is **not measured**. Reading the system journal needs `systemd-journal` or `adm` membership:
the runner has it, and a dedicated service user would not.

**Recommendation:** the journal as the **anchor**, written through the service's own stdout descriptor under `-3001`'s
unit (no spawn, no socket). `audit verify` reads the anchor from a file the operator exports from the journal (with
`journalctl`, in a form not measured for a system unit), so verify's input stays a file. The hash chain, the checkpoints and `audit verify`
hold unchanged; the JSON-lines store stays the row store. F3 asks for the core seam this needs.

### 0.4 Tensions inside the WO

- **"One configured root" and "the restart allowlist as an operator setting, read at start".** An edition's definitions
  are a static export. The edition reads no environment: `process` is forbidden to it (`supply-boundary.ts`, rule (c)).
  `readEditionConfig` returns only host, port and resource URL to the core (`node/start.ts:87`). And the root and the
  allowlist are in the tool's hashed `containment_domain`. The teaching edition's answer is a fixed root, where moving it
  is a code change and a re-pin (`teaching/src/config.ts`). For a generic host edition that means every operator edits
  code to name their units. F4.
- **Unit names.** The `svc:` grammar is `^[a-z0-9][a-z0-9._-]{0,63}$` (`containment/domain.ts:31`). It cannot spell a
  template instance (a name with `@` between template and instance), an escaped name (`\x2d`), an upper-case letter,
  or a name over 64 characters, all of which systemd allows. Architecture §5 (*Containment matching*): a sink the schemes cannot express is
  a proposal to the canonical form, a version bump. F5.

Four more, found by the adversarial pass (§3) and checked by me where marked:
- **§2's "a path through a symlinked directory: refused" fails against the core's cage (checked).** The cage judges the
  real path, so a symbolic link to a directory *inside* the root admits the open (`<root>/linkdir/f.txt`, admitted). A
  directory link that leads *outside* is refused, as the roadmap's clause requires. The edition cannot add the stricter
  refusal, because it may not `lstat`. Either the WO's line becomes "a symlinked directory leading outside the root:
  refused", or the cage gains a no-link-anywhere mode (a core change). F6.
  - `..` and an absolute path are a different case. The cage admits a `..` that stays inside (`<root>/real/../real/f.txt`,
    admitted, checked), but the edition's pinned input schema can refuse both, as the teaching edition's name pattern
    does. Those two lines of §2 can be met as written.
- **Is an overwrite `owned_state`? A question, not a finding.** CAP-5 quotes the standard: "if the basis cannot be stated
  in one line, the tool is not `owned_state`". `capability/RULES.md` §4 quotes it again: "a destructive operation on
  owned data (clearing a workspace, deleting a memory) fails the recoverability clause and is not `owned_state`". An
  in-place overwrite through `replace` leaves no earlier version, so I cannot state a one-line basis for it. The teaching
  edition's `owned_state` tool is create-only (`wx`). So the WO's file write is create-only under `owned_state`, unless
  the architect reads a whole-file replace as recoverable. F6.
- **"No command-line arguments by default" and "no peer addresses by default"** imply an opt-in. The WO's fine-grained
  rule forbids a mode argument that widens a tool. So the opt-in, if wanted, is a second tool. F6.
- **A `/proc` root is too broad (checked).** Under `fs:/proc` the cage opens `/proc/self/environ`: the node's own
  environment, which holds its settings. CNT-12 covers named files, not this. The reads should pin single-file roots
  (`fs:/proc/uptime`, …), which the domain grammar allows and the cage admits (the adversarial pass, measured).

## 1. What was built

Nothing under `packages/`. The temporary probe (`scripts/wo3000-probe.mjs` and a `wo3000-probe` CI job) was committed,
run on both machines and reverted. No deletion row is owed: no control was added.

## 2. Findings and questions

**F1 · The core cannot express a fixed program invocation, or a unix-socket bus call, at any rung.**
- *Where:* `containment/harness.ts:217`; `test/boundary/supply-boundary.ts:71`; `containment/cage.ts:153`;
  `node/start.ts:62`; `node/cli.ts:50`.
- *Type:* core gap, and the WO's named stop.
- *Smallest core change:* a core-owned `svc:` binding for systemd. The core itself would hold one fixed program path per
  operation (`systemctl show`, `systemctl restart`, `journalctl -u`). Each would take a fixed argument vector, and its
  only variable is the unit name, which must equal a pinned `svc:` entry and be passed after `--`. The harness would
  declare a `spawn` reach as inside the domain only when it is that binding's own, for a declared `svc:` entry. The
  edition keeps importing nothing but types. Alternative: carry the edition's `cage` export (already a checked kind) to
  `startNode`'s `cageFor`. That moves the spawn into edition code the supply-boundary test was written to keep it out of.
- *Recommendation:* the core-owned binding. The program path and argument vector then live in one audited place (N1),
  and the edition stays type-only.
- **Decision-needed: yes.** Does the reference model a fixed invocation at all, and as a core `svc:` binding or as an
  edition-supplied cage?

**F2 · The cage has no directory listing and no `statfs`.**
- *Where:* `containment/cage.ts:92` (the `Cage` interface).
- *Type:* core gap.
- *Smallest core change:* `Cage.list(dir)` (judged as a read-mode open of a directory: the real path beneath a root, no
  final link followed, recorded as an `fs` reach in mode `r`), and `Cage.statfs(path)` judged the same way.
- *Recommendation:* `list` is needed for the directory-list tool and the process list. `statfs` would also need the
  mount points in the disk tool's domain, and `/` cannot be one. So either drop usage from the disk summary (mounts
  only), or rule how a disk tool may name `/`.
- **Decision-needed: yes.**

**F3 · An edition cannot supply an audit backend, and the anchor is a hard-coded file.**
- *Where:* `audit/config.ts:61` (`AUDIT_STORE` is `jsonl` or `seam-only`); `audit/config.ts:103` (`FileAnchor`);
  `supply-boundary.ts:64` (`"audit-store": null`, "the core does not define yet").
- *Type:* core gap.
- *Smallest core change:* an `AUDIT_ANCHOR=stdout-journal` value, owned by the core (the core's own process entry writes
  the anchor line to its stdout descriptor), selected before any edition loads, as every audit setting is.
- *It touches a ratified ruling and an exit clause.*
  - Architecture §5 (*Audit store and anchoring*) rules that host editions write audit rows to the OS log "as the primary
    store".
  - P3's exit gate requires "audit rows are present in the system journal after the reboot".
  - With the journal as the anchor only, the journal holds checkpoints, not rows.
- *Recommendation:* the journal as the anchor (§0.3), never as the contracted row store, because the journal never
  acknowledges a row. If rows must be in the journal, the core could also mirror each row there after its JSON-lines
  write, best effort and outside `append`'s contract. The JSON-lines row stays the one that throws.
- **Decision-needed: yes.** Amend §5's ruling and P3's exit clause to "checkpoints in the journal"; or keep them, with
  rows mirrored to the journal best effort while JSON-lines carries `append`'s contract.

**F4 · An operator-configured root and unit allowlist cannot reach a static, pinned definition.**
- *Where:* `node/start.ts:87`; `teaching/src/config.ts`.
- *Type:* WO and core design tension.
- *Smallest core change:* `startNode` builds an edition's definitions from its validated settings
  (`definitions(config)`), before the pin gate hashes them. The operator's manifest then pins their own root and their
  own unit list.
- *Recommendation:* that change; or, without it, the teaching pattern (fixed defaults; a port edits code and re-pins).
- **Decision-needed: yes.**

**F5 · The `svc:` grammar cannot name many real systemd units.**
- *Where:* `containment/domain.ts:31`.
- *Type:* canonical-form limit.
- *Smallest core change:* widen the `svc:` grammar to systemd's unit-name character set (`@`, `\`, `:`, upper case,
  256 characters) as a canonical-form version bump.
- *Recommendation:* widen it, or accept that the restart allowlist names only plain lower-case units, stated in the
  README.
- **Decision-needed: yes**, but only if F1 is ruled in.

**F6 · Four lines of the WO contradict the core as it stands** (§0.4: the symlinked directory, the overwrite, "by
default", the `/proc` root).
- *Type:* WO amendment.
- *Recommendation:*
  - test "a symlinked directory leading outside the root: refused";
  - make the write create-only under `owned_state`, plus an overwrite tool tagged `state_change` if one is wanted
    (or rule that a whole-file replace is recoverable);
  - make each "by default" opt-in its own tool, or drop it;
  - pin single-file `/proc` roots.
- **Decision-needed: yes**, when the WO is amended after F1 to F4. (`..` and an absolute path need no amendment: the
  schema refuses them.)

**F7 · The supply-boundary test's `cage` kind rejects every conforming cage** (pre-existing; found by the adversarial
pass, checked).
- *Where:* `test/boundary/supply-boundary-child.ts:84` requires exactly `open`, `connect`, `service` and `reached`. The
  `Cage` interface has had `replace` since `-2013` (`containment/cage.ts:95`). So an edition class that implements
  `Cage` fails the check. Nothing exports a cage today, so nothing is red.
- *Type:* pre-existing core-test defect.
- *Recommendation:* if F1 is ruled toward an edition-supplied cage, add `replace` there in that work order. Otherwise
  record it for the backlog.
- **Decision-needed: no** (backlog), unless F1 goes that way.

## 3. Adversarial and reduction passes

**The adversarial pass.** The WO's pass attacks a built edition as a caller with a token. There is no edition, so I
turned it on the stop itself. A fresh subagent was given the WO and the core's sources, but not my conclusion. It was
asked to find, for each tool and for the journal backend, a route that works under the unchanged core and passes the
supply-boundary test, the node's entry, the cage, the harness and the registry. It ran its own experiments (read-only,
in a scratch directory). Its verdict matches §0.1, with one rating apart (below).

It concluded that both flag clauses fire. Its additions are in this FEEDBACK:
- the cgroup source for service status (§0.1);
- the four WO tensions (§0.4, F6), three of which I re-ran myself (the symlinked directory, `..`, `/proc/self/environ`);
- F7, which I read at the cited line.

Two more of its observations, not re-measured by me:
- a process list could be walked from `/proc/<pid>/task/<pid>/children` without a directory listing, but it misses
  children of threads other than the main one, so it is not a complete list;
- the system journal's files here are compressed (zstd), so reading them directly would also need a decoder the
  edition may not import (`node:zlib` is not allowed).

Neither changes the stop. It recommended the journal as the anchor, as §0.3 does.

**One disagreement, left as it stands:** it rates the process list *partial* (the walk above); §0.1 rates it *no*,
because a list that silently misses processes is not the tool the WO asks for. Both readings need F2 for a whole list.

**The reduction pass, sized to the diff.** The diff is this FEEDBACK, and a probe and its revert that cancel out
(`git diff 57b87b5 -- . ':!FEEDBACK.md'` is empty), so nothing in code is left to reduce. In FEEDBACK I cut:
- the stop's first clause down to its count and a pointer, because F1 to F4 carry its detail;
- the adversarial verdict's tool-by-tool list, because it repeated §0.1.

The rest each carries a measurement or a question.

## 4. CI on the branch

- Run 49964782769 on `c0b029f` (the probe commit): `wo3000-probe` green (job 154008413365).
- Run 49966186976 on `735ba20` (the first FEEDBACK commit, the tree otherwise equal to `main`): green, every job.
- The head after it differs from `735ba20` in this FEEDBACK only. A file cannot name the run of its own commit; the PR
  carries it.
