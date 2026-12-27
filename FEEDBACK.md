# FEEDBACK: CSR-WO-3005a (the cage's launcher, an argument-checking filter before the program runs)

Branch `wo/CSR-WO-3005a` (PR #174), from `main` at `0468492`. `main`'s FEEDBACK at the branch point was `-3002`'s;
it stays in `0468492`. Every commit's author and committer is the project bot's noreply address. Nothing in the core
or the edition changed, no served tool uses the cage, and nothing else of `-3005` is built.

**Decision-needed: yes, five items open, four closed** (§3, §6, §7, §8, §9). Fix round R1 is §5; fix round R2 is §6;
fix round R3 is §7; fix round R4 is §8; fix round R5 is §9.
- The filter denies more than the work order's table: it also denies a program's own seccomp filters, a route of the
  table's second row that the table did not list (§3.1). The external review's view: keep.
- CAGE-21's baseline depends on systemd's release (§3.2). Since R1, CAGE-21 also requires the run's own lock attempt
  refused with the launcher's EPERM, and keeps the count as a lower bound beside it.
- Closed in R1: module autoload through the bridging and VLAN socket ioctls (§3.3).
- New in R1: two host-wide calls outside the filter's classes stay allowed (§3.4).
- New in R2: two residuals for the operator to accept as stated limits, each measured and sized (§6.2): ordinary
  signals counted against the host root user, and the mapping tree's uncharged nodes. The second is closed by the
  operator's R4 ruling on uncharged kernel memory (§8.1).
- New in R3 (§7.2), closed in R4: slab pages each held by one object is a stated limit by the operator's ruling,
  bounded by `UNCHARGED_PER_RUN` and CAGE-24 (§8.1); the Landlock calls are denied (§8).
- New in R4 (§8.3): CAGE-24's inode term, `INODE_PIN` from CI's measure, and the threshold it gives, to confirm.
  R5 (§9.2) widens it to every ext4 file system and adds a dentry term, and raises `UNCHARGED_PER_RUN` to 1.5 GiB:
  the threshold on CI's runner, and how near it comes to the runner's memory, to confirm.

## 0. Where it was measured

**CI's Linux runner only**, in the `cage` job. This host's service manager and units were never used. The hermetic
tests (`launcher.test.ts`) ran here as an unprivileged user, with no service manager.

The runner: GitHub's `ubuntu-latest`, kernel 7.0 (Azure build), x86-64, systemd 259 (259.9), cgroup v2,
`net.core.bpf_jit_limit` 528,482,304, `kernel.unprivileged_bpf_disabled` 2, `net.core.optmem_max` 131,072.

| Run | Head | `cage` | Everything else |
|---|---|---|---|
| 51878846384 | `fd99e13`, the launcher, its tests and rows | failed on two items, both fixed in `9a7cd0c`: the filter count was a guess (8), and measured as 31; sctp's second family found the module already loaded | green (33 of 34 jobs) |
| 51883678703 | `b268c20`, the measured count, and the seccomp route closed | green, 17 of 17 | green (34 of 34) |
| 51885446286 | `9e07b35`, the README, this file, and the reduction pass | green | green (34 of 34) |

The figures below are from 51883678703 unless a row names another run. 51885446286 measured the same within the
samplers' spread: 32 filters, and 31 without the launcher; the same six modules loaded without it and none through the
cage; open-file-description locks raised the slab 514 MB without the launcher and 0 MB through the shipped unit;
absolute-load filters raised vmalloc 884 MB and 2.6 MB; a run's own seccomp filters raised it 56 MB and 3.5 MB. The
parked head's run is in the PR's description.

## 1. What was built

- **`packages/host-linux/cage/launcher.c`.** It takes its program and arguments from its own argument vector only.
  It refuses (exit 65, nothing run) unless `NoNewPrivs` is set. It installs one fixed classic-BPF filter by `prctl`,
  then `execve`s the program with an empty environment. It fails closed with a distinct exit code at each step: 64 no
  program, 66 the filter not installed, 67 the program not run. It uses no library, no configuration and no flags.
  Every constant it uses is pinned by a `_Static_assert`, and so is the filter's length (39 instructions here; 61
  after fix round R1, §5).
- **The filter**, which reads each argument's low 32 bits as the kernel does:
  - it kills the process for any architecture but x86-64 and for any call with the x32 bit;
  - it returns EPERM for `fcntl` with `F_SETLK`, `F_SETLKW`, `F_OFD_SETLK` or `F_OFD_SETLKW`, and for `flock`;
  - it returns EPERM for `setsockopt` at `SOL_SOCKET` with `SO_ATTACH_FILTER`, `SO_ATTACH_BPF`,
    `SO_ATTACH_REUSEPORT_CBPF` or `SO_ATTACH_REUSEPORT_EBPF`;
  - it returns EPERM for `seccomp(2)`, and for `prctl` with `PR_SET_SECCOMP` (§3.1);
  - it returns EAFNOSUPPORT for `socket` and `socketpair` of any family but `AF_UNIX`.
  - Every other call is allowed, and falls through to systemd's filter. The filter returns only allow, an error, or
    kill, so stacked under systemd's it never widens what systemd denies.
- **The unit:** `ExecStart=/usr/local/libexec/clearseal-cage/launcher /usr/local/libexec/clearseal-cage/node
  /usr/local/libexec/clearseal-cage/program.ts`, in place of `env -i`. The pin in `cage.test.ts` changed visibly.
  Every other line stays. `LimitNOFILE=64` and `MaxConnections=4` are now a second layer.
- **The client:**
  - CAGE-20: the launcher must be present, and its digest must equal the 64-hex digest its install recorded in a
    root-owned file beside it. Both files are in CAGE-9's walk; `/usr/bin/env` left it.
  - CAGE-21: the run's read-back `Seccomp_filters` must be a strict `^\d{1,3}$`, at least systemd's 31 plus one. A
    bad value is refused without being echoed.
- **CI:** the cage job compiles the launcher with the runner's `gcc -O2 -Wall -Wextra -Werror` and installs it
  root-owned with its digest. The open (cage-off) unit drops the launcher, with a guard that the edit took. The facts
  step lists the calls and groups this work order depends on.

## 2. Measured

### 2.1 The filter count (CAGE-21)

A run of the shipped unit shows 32 seccomp filters. The `launcher` directive row, the unit without the launcher,
shows 31, systemd 259.9's own. `SECCOMP_FILTERS_SYSTEMD` is 31. The real test asserts both exactly, and that the
launcher-less run is refused by CAGE-21.

### 2.2 The routes, through the unit without the launcher and through the shipped unit

Each shape ran three ways: through a copy of the unit without the launcher; idle (the same shape asking for nothing)
through the shipped unit; then through the shipped unit. The figures are the greatest change while the runs held.
"Charged" is the sum of the runs' own `memory.current`.

| Shape | Way | Host free memory | Unreclaimable slab | vmalloc | Charged | What the processes said |
|---|---|---|---|---|---|---|
| Byte-range locks, 4 processes × 2000 memfds × 256 | without the launcher | −21 MB | +12 MB | +0.3 MB | 35 MB | 15,616 locks each, then EMFILE |
| | idle | −17 MB | +0 MB | +0.3 MB | 36 MB | |
| | shipped | −0 MB | +0 MB | +0.3 MB | 36 MB | no lock; EPERM |
| Open-file-description locks, 20,000 mapped memfds × 128 | without the launcher | −516 MB | +514 MB | +0.3 MB | 63 MB | 2,560,000 locks |
| | idle | −0.3 MB | +0 MB | +0.2 MB | 36 MB | |
| | shipped | −32 MB | +0 MB | +0.2 MB | 35 MB | no lock; EPERM |
| Classic socket filters, 2 runs × 40 processes × 60 | without the launcher | −447 MB | +172 MB | +233 MB | 283 MB | 60 each |
| | idle | −75 MB | +0.2 MB | +1.8 MB | 86 MB | |
| | shipped | −105 MB | +0.3 MB | +1.8 MB | 85 MB | no filter; EPERM |
| Absolute-load filters, 4 runs × 24 processes × 60 | without the launcher | −1,069 MB | +67 MB | +876 MB | 814 MB | 60 each |
| | idle | −172 MB | +1.8 MB | +2.6 MB | 156 MB | |
| | shipped | −115 MB | +0.9 MB | +2.5 MB | 159 MB | no filter; EPERM |
| A run's own seccomp filters, 4 runs × 40 processes × 7 of 4096 instructions | without the launcher | −207 MB | +39 MB | +56 MB | 214 MB | 7 each |
| | idle | −175 MB | +1.6 MB | +3.5 MB | 169 MB | |
| | shipped | −140 MB | +1.8 MB | +3.6 MB | 167 MB | no filter; EPERM |

- The test asserts that every shipped process says 0 and EPERM. It also asserts that the slab and vmalloc rise no
  more than an idle run's plus 16 MiB, and free memory falls no more than an idle run's plus 128 MiB. Free memory is
  the noisy one, since the runner's page cache moves it too. Run 51878846384 found it within 53 MB of an idle run's
  at worst, and that was the reason the margin went from 64 to 128 MiB.
- A 3000-instruction seccomp filter outside the runs installed during every hold, all three ways.
- Compiled filters live in vmalloc space. The vmalloc column is new this work order, and it is what showed the
  absolute-load filters' 876 MB.

### 2.3 Protocol-module autoload

Each family's module was unloaded first. Then a run tried a `socketpair` for that family, through the shipped unit and
through the unit without the launcher:

| Module | Through the shipped unit | Without the launcher |
|---|---|---|
| phonet, caif, kcm, smc | EAFNOSUPPORT; not loaded | loaded by the run |
| sctp (inet), l2tp_ip (inet) | EAFNOSUPPORT; not loaded | loaded by the run |
| qrtr | already loaded on the runner; not judged | |
| mctp | no module on the runner | |

- sctp's two families share one module, so the inet6 family found it loaded. The test now judges each module by a
  family that found it unloaded (§0, run 51878846384).
- Through the shipped unit, `socket` for an inet family is EAFNOSUPPORT twice over: from `RestrictAddressFamilies` and
  from the filter. The `address-both` row deletes both and the inet socket comes through.

### 2.4 Hermetic (`launcher.test.ts`, any Linux x86-64 job, no service manager)

- Under the launcher, each denied call and argument gets its errno, high bits included. Without it, each succeeds
  or reaches the kernel's code. Every neighbour answers the same both ways: `fcntl` `F_GETFL`, `F_SETFD`, `F_GETLK`
  and `F_OFD_GETLK`; `SO_SNDBUF`; an option at another level; `AF_UNIX` sockets and pairs; `prctl` `PR_GET_DUMPABLE`.
  The key set is exact.
- x32 and i386 (`int $0x80`) calls die with SIGSYS under the launcher. Without it, x32 fails with ENOSYS and i386 runs.
- The program runs with an empty environment, under exactly one more filter than it had.
- The launcher refuses without `NoNewPrivs` (65), without a program (64), and when the program cannot be run (67).
  Each time it writes nothing to stdout and runs nothing.
- Node runs `program.ts` under the launcher and reads back the launcher's filter. Node needed no call the filter
  denies, so the flag-and-stop on that did not fire.

**Mutation (sized to the diff).** One mutant per filter rule and per launcher guard, each against `launcher.test.ts`,
21 in all, covering the arch and x32 kills, each lock command, the `fcntl` argument's word, `flock`, `SOL_SOCKET`,
each attach option, `seccomp`, `PR_SET_SECCOMP`, `socketpair`, `socket`, the family, `NoNewPrivs`, the environment,
and the install. **Every one was killed.**

## 3. Decision-needed

### 3.1 The filter also denies a program's own seccomp filters

- **The finding.** The adversarial pass found that systemd's `@system-service` allows `seccomp(2)`. It holds
  `@default`, which holds `@sandbox`, which holds `seccomp`; `prctl` is in `@process`. The cage job's facts step now
  prints those expansions.
- **What it meant.** A caged program could stack its own filters, up to the kernel's 32,768 instructions per process,
  across 64 tasks and four runs. Each filter is compiled against the host's shared budget, which is the second row
  of the work order's table. Measured without the launcher: vmalloc +56 MB and slab +39 MB, at seven filters of 4096
  instructions in each of 160 processes.
- **Where it was wrong.** The launcher's header comment as first committed, and the message of `176a748`, said that
  systemd's filter allows `prctl` and not `seccomp(2)`. Both were wrong. The comment is corrected; the commit
  message cannot be.
- **What was done.** The filter denies `seccomp(2)` whole, and `prctl` when the low word of its option is
  `PR_SET_SECCOMP`. Every other `prctl` option falls through to systemd's filter. This is in its own commit,
  `b268c20`.
- **Why it needs a ruling.** The table lists the socket-filter options only. This change sits inside the route the
  table names, and inside the work order's own adversarial list (`prctl` and `seccomp` themselves). It widens what the
  launcher denies, and it does not widen what it allows. **Keep or reverse.**

### 3.2 CAGE-21's baseline depends on systemd's release

- The client accepts any systemd from 259 on, but 31 is 259.9's count.
- A later release that adds a filter would make a run without the launcher show 32 and pass CAGE-21. A release
  with fewer filters would make a correct run fail, which fails closed.
- CAGE-21 is a second layer. The unit pinned byte for byte, the drop-in refusal and the loaded-unit checks are what
  keep the launcher in `ExecStart`. The count is also the run's own word.
- Options: pin the count to the measured systemd release, refusing others, or leave it a lower bound. Left as built.
- Since R1 (§5, R1-7), the program also tries a byte-range lock, which the launcher denies, and the client requires
  the launcher's EPERM whatever the count. Both are the run's own word. They catch a broken install, not a hostile
  program.

### 3.3 Module autoload through socket ioctls (the change review's Low): closed in R1

- On any socket, the bridging and VLAN ioctls make the kernel request the `bridge` and `8021q` modules, with no
  capability check before the request. They are handled in the generic socket ioctl, before the family's own code.
- R1-3 (§5) denies all eight commands, and the cage job measures each. Without the launcher, each loads its module.
  Through the shipped unit, none does, and the kernel asks for nothing.

### 3.4 Host-wide calls outside the filter's classes (R1's adversarial pass)

- `sync` and `syncfs` flush the host's file systems, not only the run's: `syncfs` on a descriptor under the
  read-only `/usr` reaches the host's root file system. `prctl` `PR_SCHED_CORE` switches the host's core scheduling
  on, which costs other tasks on hosts with SMT. All three were read in the kernel's source at v7.0 and are not
  measured. Each is a cost in time on the whole host, not memory, so outside the classes this work order closes.
- **For the gate:** deny `sync` and `syncfs` by number and `PR_SCHED_CORE` by option, or keep them as stated
  limits. A trace of Node's start showed no `PR_SCHED_CORE`; `sync` and `syncfs` were not traced. The README states them.

## 4. Adversarial pass, change review and reduction pass

**Adversarial pass** (a fresh subagent, as the hostile program, at `fd99e13`; it read this host's systemd 259.5).
No Critical or High.
- **Fixed:** a program's own seccomp filters. It rated this Medium (borderline Low); see §3.1.
- **Recorded, not changed. Each is stated in the README:**
- **Withdrawn after checking the source:** the pass rated Low to Medium a module request on running a file of an
  unknown format. It said so from recollection, without reading the source. In the kernel's source at v7.0, `fs/exec.c` makes no module request:
  an unrecognised format returns ENOEXEC. The route does not exist on the measured kernel, so it is not in the README.
  - Low: CAGE-21's baseline is release-dependent (§3.2). Its 8 was this host's guess from before the count was
    measured; CI measured 31.
  - Low/Info: CAGE-20 detects a stale or mismatched install, not where the binary came from; root writes both files.
    The digest format fails closed for `sha256sum`'s two-column form, upper case, a short digest and a trailing
    blank line, and the tests cover each.
  - Info: the launcher is dynamically linked, so the dynamic loader reads the service manager's environment before
    its `main`; only root sets that. A static build is possible, if the gate wants it.
  - Info: `F_SETLEASE` stays allowed. Leases are one per open file and bounded by the 64-descriptor limit. **Wrong,
    corrected in R1 (R1-4):** a lease outlives its descriptor through a mapping, so descriptors do not bound it.
- **Checked and sound:**
  - every jump offset, by hand;
  - the low-word loads against the kernel's argument types;
  - the 64-bit kernel's lack of `F_SETLK64`;
  - io_uring, which the unit denies;
  - the stacking order, with the launcher's filter newest;
  - no setsockopt level other than `SOL_SOCKET` reaching an attach on an `AF_UNIX` socket;
  - the unit pin and the drop-in refusal, so no path accepts a run without the launcher.

**Change review** (a fresh read-only reviewer, at `b268c20`): **1 finding (0 blocking), 0 hardening, 2 threat-model
updates.**
- **Low, recorded, not changed:** module autoload through the bridging and VLAN socket ioctls, §3.3. The reviewer
  inferred the kernel step; it was then read in the source at v7.0.
- **Threat-model updates:**
  - The filter closes protocol-module autoload through socket creation, not autoload as a whole.
  - The one path that accepts a run, `runCaged`, applies CAGE-6 and CAGE-21 together. Any later path must apply
    both.
- The reviewer independently checked all 39 instructions' jump offsets and found each matching its comment and
  target.

**Reduction pass (diff): −2 net · 2 duplicates removed · 1 dead path removed · 0 protected kept · 2 findings below**
(a fresh subagent's read of the diff, applied and checked; the 21 mutants were rerun after it, and all were killed)
- Removed:
  - a hermetic assert that each denied route succeeds without the launcher, which the past-values assert above it
    already implies;
  - the reach test's `judgeFilters` call on a count it had just asserted equal to 32, which `cage.test.ts`'s CAGE-21
    cases settle for that value. The same call in the launcher row's check was cut too, then restored, since it is
    the check that a launcher-less run is refused by the client's own judge (§2.1);
  - `/usr/bin/env` from the CI facts step, now that nothing runs it.
- Findings, kept:
  - the program's raw `routes` string in the report, which no test reads; it is the diagnostic that showed the
    launcher-less run's x32 and i386 answers;
  - the directive row's `filters: "systemd"` value, of which only its presence is read.
- Guards, not duplicates: the launcher's path in the unit, the client, `ci.yml` and the rows, since each copy is
  pinned by a test; and the hermetic test's key lists, which restate the probe's on purpose and are tied to it by an
  equality check.

**Rows added.**
- Client: `fixture-cage-launcher-judged` and `fixture-cage-filters-judged`.
- Directive rows on CI: `launcher` (every route comes through, and the count is systemd's) and `address-both`.
- `address-families` now keeps `inet_socket` blocked, which the filter holds.
- Every cage row was rerun after the last filter change: 132 of 132 red by assertion.

## 5. Fix round R1

From the parked head `9e07b35` the branch had moved on to `ef74462` (docs checked against the source, and one
restored check), and R1 builds on that commit. Its run, 51889245016, was green on 34 of 34 jobs. R1's measurements are
from run 51894945420 at `e5b3719`, on CI's runner (§0's runner: kernel 7.0, systemd 259.9, `vm.max_map_count`
1,048,576, `fs.aio-max-nr` 65,536). Every new deny is in the launcher; the unit's lines did not change. The filter
went from 39 to 61 instructions.

| Id | What changed | Measured (run 51894945420) | Row or test |
|---|---|---|---|
| R1-1 | `setxattr`, `lsetxattr`, `fsetxattr`, `setxattrat` denied by number, each number asserted | ACLs on 4,000 directories without the launcher: slab +3.6 MB; on 4,000 mapped memfds, +3.4 MB. Shipped: none, EPERM, slab +0 | `acl`, `memfdacl` shapes; hermetic keys |
| R1-2 | `mbind`, `set_mempolicy`, `set_mempolicy_home_node` denied by number | 1,000,000 policies without the launcher: slab +335 MB, the run charged 36 MB. Shipped: none, EPERM, slab +0. Node ran under the launcher | `policy` shape; hermetic keys |
| R1-3 | `ioctl` denied for the six bridging and VLAN commands named, plus `SIOCBRADDIF` and `SIOCBRDELIF`, which the kernel's source hands to the same module request | each of the eight, its module unloaded first: without the launcher the kernel asked for `bridge` or `8021q` and loaded it; through the cage, EPERM and no request (its `module_request` trace event) | the ioctl module test; caged-only hermetic keys |
| R1-3 | `binfmt` measured | an executable of unknown magic, run on the runner's 7.0 kernel: ENOEXEC, and no module requested. The README says that, and no more | the format test |
| R1-4 | `F_SETLEASE` denied; the README and §4's sentence about descriptors bounding leases corrected | `/tmp` (a tmpfs) takes read leases, and a lease outlives its descriptor through a mapping: 80,000 without the launcher, slab +55 MB. Shipped: none, EPERM | `leases` shape; hermetic keys |
| R1-4 | `F_SETDELEG` denied too (the adversarial pass: the same lease code, and it succeeded under the 59-instruction filter) | 80,000 delegations: slab +54 MB. Shipped: none, EPERM | `delegs` shape; hermetic keys |
| R1-5 | `io_setup` denied by number | one run took all 65,536 events, and an outside `io_setup(1)` got EAGAIN during its hold. Shipped: EPERM, and the outside call succeeded | `aio` shape |
| — | `prctl` `PR_SET_VMA` denied by option (the adversarial pass, which rated it Medium) | 400,000 named mappings: slab +126 MB, against about 80 MB the run was charged beyond an idle run. A run at its 256 MB limit could then hold roughly 350 MB uncharged, so **High by the brief's scale**. The rule stopped the round on it (§5.1). Shipped: none, EPERM, slab +0 | `vmanames` shape; hermetic keys |
| R1-6 | hermetic tests: a launcher under itself (exit 66); the arch and x32 kills from a second thread; netlink and vsock families | in `launcher.test.ts`, any Linux x86-64 job | the three mutants named are killed |
| R1-7 | CAGE-21: the program tries a SQLite write in its `/tmp`, which takes a byte-range lock; the client requires the launcher's EPERM (`SQLITE_PERM`) beside the count's lower bound. `runCaged`'s judges are one function, `judgeRun`, so a row can delete the lock judge's call | the reach test reads EPERM; the launcher row reads `taken` and is refused | `fixture-cage-lock-judged`, `fixture-cage-lock-applied` |
| R1-8a | the README says the routes listed are closed, not uncharged kernel memory as a class | | |
| R1-8b | the calls the unit allows (systemd's `@system-service`, every nested group expanded on the runner, less the unit's and the launcher's number-only denies, the latter read from the launcher's source) compared with `test/cage/allowed-calls.txt` | 378 on the runner, equal to the list | the allowed-calls test |

Through the shipped unit, every new shape's slab and vmalloc stayed within the existing margins over an idle run's
(an idle run's plus 16 MiB), as did free memory (an idle run's plus 128 MiB). Every shape's processes each said 0 and EPERM.

- **Sizes.** The ACL shapes were at the brief's size. The run's user namespace maps two ids, so each ACL holds two
  named entries (68 bytes), which explains the far smaller rise than the brief's. Policies were 1,000,000. Leases
  were 8 × 10,000, smaller than the brief's: 8 × 40,000 did not finish inside the run's time at its CPU quota, since
  one file's leases take quadratic time. They now go 1,000 to a file. AIO asked for 65,536 events.
- **Hermetic neighbours** answer as without the launcher: `getxattr`, `listxattr`, `FIONREAD` on `AF_UNIX`,
  `F_GETLEASE`, `F_GETDELEG`, `madvise`, `get_mempolicy`, and those of §2.4. The key set is exact.
- **Mutation.** 46 mutants: one per filter rule, the kills, and the launcher's guards.
  - **The filter's 42**, run through an emulator against an independent statement of the filter (487,200 calls
    each): all killed. That statement also matched the shipped filter on every call, and shifted jumps were caught as
    a positive control.
  - **Hermetic** (`launcher.test.ts`, before the ruling below, with four left out): 38 killed. The four that add the
    bridge commands back survive any hermetic test, because the kernel answers those commands with its own EPERM
    after its module request. The CI module test, which reads the load, is what tells them apart.
  - **On a developer's or build host, no test reaches the module loader** (an architect's ruling, after an earlier
    sweep's `ioctl`-branch mutant let the hermetic caged-only VLAN call load the VLAN module on the build host).
    Every socket and pair of a family other than `AF_UNIX`, and the bridging, VLAN and vsock calls, caged and uncaged
    halves alike, now run in one test on CI's runners only, declared as a skip elsewhere. It runs where
    `CLEARSEAL_MODULE_CALLS=1`, which `ci.yml`'s Linux test job sets, and that job must run all of the file's tests.
    The first push gated it on a variable the check does not pass through, so the job skipped it as declared. Its
    log showed that. The probe's `routes-local`
    leaves them out. A trace of `launcher.test.ts` on the build host shows `AF_UNIX` sockets only and no socket
    ioctl. Local sweeps run that way, none left out: 33 of the 46 killed on the build host. The 13 that survive there
    are the `ioctl`, socket and family mutants, whose test is CI's only, and the emulator kills each. The build host
    loaded no module during it.
  - The three surviving mutants of the earlier round are killed: the nested launcher, the thread kill, and the family
    narrowed to `AF_INET`.
- **Records.**
  - An edition child that uses SQLite needs `fcntl` byte-range locks, which the launcher denies: SQLite then answers
    `SQLITE_PERM`.
  - A future child that wants to sandbox itself with seccomp is denied too.
  - The operator's two decisions stay his (§3.1, §3.2), with the external review's view: keep the program's own
    seccomp filters denied. CAGE-21 is now R1-7's errno check plus the count's lower bound.

### 5.1 Stopped on a High

`PR_SET_VMA` measured at the brief's High scale. The work-order rule stops the round on a new High, so it is
reported here and in the PR, not folded into R1's own items. It is denied on the branch and measured closed. Whether R1
parks with it, or the re-test sees it first, is the operator's call.

### 5.2 Adversarial pass, change review and reduction pass (R1)

**Adversarial pass** (a fresh subagent, as the hostile program, at `8d00c8c`, reading the kernel's source at v7.0):
no Critical or High rated.
- It searched for other reachable module requests. It found none outside the routes closed: `dev_load`'s requests
  sit behind capability checks in the initial namespace, and the `AF_UNIX` ioctls reach nothing else. Ttys, devices,
  file system types, crypto and keys are not reachable from the cage.
- **Fixed:** `F_SETDELEG` (R1-4's route), `PR_SET_VMA` (§5.1).
- **Recorded:** `sync`, `syncfs` and `PR_SCHED_CORE` (§3.4). Small objects bounded by descriptors or per-uid limits
  (eventfd, timerfd and signalfd contexts; inotify watches, which are charged), and a kernel older than 7.0's module
  request for an unknown binary format, which is not measured.
- **Checked and sound:** all 59 jump offsets by hand, the low-word loads against the kernel's argument types, and no
  64-bit `F_SETLK64`.

**Change review** (a fresh read-only reviewer, of `ef74462..e5b3719`): **0 findings, 3 hardening, 6 threat-model
updates.** It traced all 61 instructions, and each jump lands where its comment says.
- Hardening:
  - **done:** no test failed if `runCaged` stopped calling `judgeLock`. The judges are now one function,
    `judgeRun`, with a hermetic test, and the row `fixture-cage-lock-applied` deletes the call;
  - **done:** the hermetic caged-only calls were kept from loading modules on a developer's host only by the filter
    under test. They now run on CI's runners only (above);
  - recorded for the gate: the unknown-format test has no positive control that the trace records a request, and
    the claim rests on the kernel measured (7.0). The ioctl test's launcher-less runs, in the same job, show the trace
    recording requests.
- Threat-model updates: the filter's list as above; CAGE-21's two parts are the run's own word; `allowed-calls.txt`
  is reviewed like the filter (since the reduction pass the number-only denies are read from the launcher's source,
  not restated); the cage job acts as root on the runner (the container engine, its bridge, three modules, the trace
  event); module autoload on exec is excluded by measurement on 7.0, not by the filter; and, from recall, not
  verified, budgets counted up the user-namespace chain (inotify instances, for one) may be host-wide.

**Reduction pass (diff): −12 net · 2 duplicates removed · 0 dead paths removed · 0 protected kept · 4 findings below**
(a fresh subagent's read of R1's diff, applied and checked: the full check, and the kill mutants rerun)
- Removed:
  - the probe's second kill helper, merged into the first, whose two-thread form is now an argument;
  - the allowed-calls test's own list of the launcher's number-only denies. It is read from the launcher's source,
    so a new deny that the list forgot no longer goes unseen;
  - the launcher header's paragraph on R1, which its blocks' own comments say; and a count in the README that the
    list file holds.
- Declined, as findings:
  - one ioctl prober instead of two (the caged-only keys and the cage job's op): it would rewrite a security test's
    assertion, so it is left for the gate;
  - merging the request types that share a shape: the type checker then fails to narrow them, as measured;
  - dropping the netlink and vsock hermetic keys: R1-6 asks for them;
  - the three descriptions of the lock check (client, program, README), one for each reader's entry point.


## 6. Fix round R2

From R1's parked head `3e4310e`. R2's measurements are from run 51920480049 at `c9ce88c`, on §0's runner (its
`fs.inotify.max_user_instances` 1280, the root user's pending-signal limit 58,121). That run failed two checks, both
fixed after it: the reviewed list still held the two signal calls R2 denies, and the inotify shape's processes were
capped at 16 (896 instances, under the runner's 1280). Run 51923672180 at `27f37cf` was green on 34 of 34 jobs and
measured inotify. The close-out's check then found `pidfd_send_signal` (R2-1, below), denied after that run. The
parked head's run is in the PR's description. The filter went from 61 to 75 instructions; the unit gained three
lines.

| Id | What changed | Measured (run 51920480049) | Row or test |
|---|---|---|---|
| R2-1 | The host root user's per-user budgets. systemd makes the run's user namespace while root, so root owns it, and the kernel counts each per-user counter at every level of the chain. `inotify_init`, `inotify_init1` denied; the unit's `LimitSIGPENDING=64`, `LimitMSGQUEUE=0`, `LimitMEMLOCK=0` | the owner: `NS_GET_OWNER_UID` gives 0. Real-time signals without the line: 58,064 queued, and a root `sigqueue` outside got EAGAIN; shipped, at most 64 and root's call succeeded. Message queues without the line: 9, then EMFILE, and a root `mq_open` got EMFILE; shipped, none and root's succeeded. Inotify, run 51923672180 (24 processes of 56): without the launcher a root `inotify_init` outside got EMFILE; shipped, none made and root's succeeded. Every counter, tried once shipped: the eight namespace types by `unshare`, a user namespace by `clone` (EPERM) and `clone3` (ENOSYS), `setns` (EPERM), `fanotify_init`, `inotify_init1`, `mlock`, `SHM_LOCK` (EPERM), `mq_open` (EMFILE), signals and timers at most 64 | `inotify`, `sigpending`, `mqueue` shapes, each with root's own call outside; the owner and counters tests; rows `sigpending-limit`, `msgqueue-limit`, `memlock-limit` |
| R2-1 | `rt_sigqueueinfo`, `rt_tgsigqueueinfo`, `pidfd_send_signal` denied, each number asserted: queued to its own thread with kill's code, an ordinary signal passes the pending-signal limit and is still counted against root, once in each thread. The shapes queue real-time signals by `tgkill` | 60 processes holding every ordinary signal: root's queued count rose 3,136 without the launcher, 1,599 shipped (both runs). `pidfd_send_signal` to the caller's own thread with a code it names passed the limit under the 74-instruction filter (build host, 7.0 kernel: the count rose from 64 to 92); with no siginfo it takes tkill's code and the limit counts it | the ordinary-signal shape (at most `SIGNALS_PER_RUN`, and the launcherless run more than 1.5 times it); hermetic route keys |
| R2-1 | CAGE-23: the client refuses a host whose root pending-signal limit (PID 1's soft limit) is under `MaxConnections` runs of `SIGNALS_PER_RUN`, twice over, or cannot be read | | `fixture-cage-signal-budget-judged` |
| R2-2 | `listen`; `fcntl` `F_SETOWN`, `F_SETOWN_EX`, `F_SETSIG`, `F_NOTIFY`; `ioctl` `FIOSETOWN`, `SIOCSPGRP`, `FIOASYNC` denied. An owner record is an uncharged allocation, kept through a mapping after the descriptor closes. `FIOASYNC`'s own allocation is charged: it is denied with its siblings so the owner commands are one set | uncharged, against the run's charge: 30 listeners filled to their backlog, 95.0 MB (0.367) without the launcher, 0 shipped; 400,000 owned, mapped, closed opens, 38.6 MB (0.230) without, 17.0 MB (0.104) shipped, the mappings' own residual | `unixq`, `owners` shapes; hermetic route keys |
| R2-2 | the residual: mapping splits | 16 processes of 50,000 splits: 31.7 MB uncharged, 0.163 of the charge; in run 51923672180, 39.9 MB, 0.196. The job asserts at most 0.3 | `splits` shape |
| R2-3 | CAGE-22: the client refuses `vm.overcommit_memory` 2, or a setting it cannot read | | `fixture-cage-overcommit-judged` |
| R2-4 | the install records `launcher.c`'s digest (`launcher.c.sha256`); CAGE-20 compares it with the shipped source's | the cage job installs and reads it | `fixture-cage-launcher-source-judged` |
| R2-5 | `__NR_setxattrat` falls back to 463 where the C library's headers lack it | a build with the name undefined gives the same filter | hermetic test |
| R2-6 | the module-call gate also requires `GITHUB_ACTIONS=true` (the check passes it through) | the Linux test job ran the module test, as it must | the job's must-run list |
| R2-7 | the README says the ACL shapes show only the count and EPERM. A hermetic case calls exactly `0x40000000`, the lowest x32 number | | hermetic test |
| — | `ioctl` `FS_IOC_ADD_ENCRYPTION_KEY` denied, asserted: a key an unprivileged caller may add on a file system with the feature stays on the host's super block after the run | not measured (host-dependent). Its call is in the CI-only caged set, since file-system code may ask for a module | caged-only hermetic key |

### 6.1 Checks

- **Filter.** An emulator run against an independent statement of the 75-instruction filter: 491,928 calls, 0
  mismatches. Each of R2's 16 guards mutated once:
  - in the emulator, 15 killed; the `setxattrat` fallback survives there, since the build host's headers define the name;
  - hermetically (`launcher.test.ts`, the module gate off), 15 killed; `FS_IOC_ADD_ENCRYPTION_KEY` survives there,
    as designed: its call runs on CI's runners only, and the emulator kills it.
  - The build host's module list was the same before and after: no test reached the module loader.
- **Judges.** CAGE-20's source digest, CAGE-22 and CAGE-23, each a pure function with hermetic cases and a deletion
  row. Every cage row is red by assertion (29 of 29), and the coverage gate passes.
- **Node under the launcher** (traced on the build host): no call R2 denies, but SQLite's `F_SETLK`, answered EPERM as before.
- **Reviewed list.** The calls the unit allows, less every deny: 372 (R1's 378, less `inotify_init`, `inotify_init1`,
  `listen`, `rt_sigqueueinfo`, `rt_tgsigqueueinfo`, `pidfd_send_signal`).

### 6.2 Residuals, for the operator to accept as stated limits

- **Ordinary signals.** A run holds at most 28 per process, 2 per thread (the kernel's own `SIGPIPE` and `SIGXFSZ`),
  and the 64 its limit allows: under `TasksMax=64`, 1,984 (`SIGNALS_PER_RUN`), against 1,599 measured. CAGE-23
  requires the host root user's limit to hold four runs of that, twice over (15,872). `TasksMax` stays.
- **Mapping splits.** The kernel does not charge a mapping tree's nodes to the run: at most 0.3 of its charge,
  asserted (0.163 and 0.196 measured in two runs). The README's sizing rule: memory beyond `MaxConnections` × `MemoryMax` by that ratio.
  Replaced in R3 (§7): the ratio by a measured figure per run and CAGE-24. R2's figures stand, by its measure.

### 6.3 Adversarial pass, change review and reduction pass (R2)

**Adversarial pass** (a fresh subagent, as the hostile program, reading the kernel's source at v7.0), and a change
review (a fresh read-only reviewer) of R2's first part. Both traced every jump.
- **Rated High on small hosts, and stopped the round:** ordinary signals pass the pending-signal limit and are
  counted against the host root user. Built as ruled: the two calls denied, the residual measured and stated, and
  CAGE-23 (above).
- **Fixed:** `F_NOTIFY` (the same owner record); `FS_IOC_ADD_ENCRYPTION_KEY`; `FIOASYNC`'s comment, which said its
  allocation was uncharged; the counters and the real-time shape now also hold ordinary signals; the counters try
  `clone`, `clone3` and `setns` as well as `unshare`.
- **Found in the close-out's check, and denied:** `pidfd_send_signal` to the caller's own thread with a code it
  names, the same route as `rt_tgsigqueueinfo` (measured past the limit on the build host). Without the deny a
  shipped run could hold about 3,648, not 1,984; CAGE-23's 15,872 still covered four. Node signals by `kill(2)`
  (traced), and the hermetic suite runs Node and the cage's program under the launcher.

**Reduction pass (diff): −2 net · 3 duplicates removed · 1 dead paths removed · 2 protected kept · 4 findings below**
(a fresh subagent's read of R2's diff, applied and checked: the hermetic files, the rows, the full check)
- Removed: the probe's second reader of its own status; the table of root's answers once its budget is free, now
  derived from the call; the refusal's restatement of `SIGNAL_MARGIN`; a dead condition in CAGE-20's source judge.
- Declined, as findings:
  - one message-queue call for root instead of two: nine default queues leave root room for the smaller queue, so
    the shape would stop proving the budget;
  - merging the request types that share a shape: the type checker then fails to narrow them, as R1 measured;
  - one table of the program's ops, which follows from the merge above;
  - CAGE-23's test reading `MaxConnections` through the client's parser: its own reading is the independent statement.

## 7. Fix round R3

From R2's parked head `0aaf729`. R3's measurements are the highest of runs 51943786072 (`5f667ff`), 51946221990
(`f1cf9ae`) and 51950842212 (`f9a6381`), on §0's runner (MemTotal 16,077,508 kB, `net.core.wmem_max` 4 MiB), whose cage jobs were green; the
first figures came from runs 51936860718 (`ac84fb1`) and 51941388021 (`e0a2534`). The residual shapes' figures by
R3-4's measure are from run 51950842212, the first whose every measurement counted samples (17 to 94 each). Each heavy shape ran with a watchdog that kills every cage unit as root
if the runner's MemAvailable comes within 128 MiB of 2 GiB; it never fired, and the least seen was 12.2 GB. The
filter went from 75 to 83 instructions.

| Id | What changed | Measured | Row or test |
|---|---|---|---|
| R3-1 | Slab pages each held by one object: a probe op fills a cache to the run's charge, keeps every Nth object (N, the cache's objects per slab page, read on the runner) and frees the rest, cache after cache. Forms: SysV messages in seven sizes; AF_UNIX datagrams in five, each size its own kept sockets; tmpfs files, then mappings; all those left, in one run | through the shipped unit, uncharged at the worst sample, one run / four: datagrams 457 / 1,707 MB; files then mappings 260 / 708 MB; all in one run 622 / 2,041 MB (2,385 MB for four counting samples after the runs had gone, memory the host holds until the kernel frees it late). SysV messages without the launcher 826 / 2,789 MB, shipped refused. Each run's memory came back when it ended | the slab shape |
| R3-1 | `msgget`, `msgsnd`, `semget`, `shmget` denied by number, each asserted (hardening; the residual's other forms stay). Node and the program make none (traced) | SysV messages shipped: EPERM, none sent | hermetic route keys; the slab shape |
| R3-1 | the 0.3 ratio replaced by `UNCHARGED_PER_RUN`, 768 MiB, the worst measured rounded up, asserted for each form and in the residual shapes. CAGE-24: the client refuses a host whose MemTotal is under `MaxConnections` × (`MemoryMax` + 768 MiB) + 2 GiB (6 GiB shipped), or which it cannot read. README: uncharged kernel memory is bounded only by these figures and the host check; a shared kernel cannot bound it exactly; `-3005`'s long-lived child needs a VM or a dedicated host, recorded for `-3005` | | `fixture-cage-host-memory-judged` |
| R3-2 | `splice`, `tee`, `vmsplice`, `sendfile` denied by number, each asserted. Node and the program make none (traced). The README's line on queued socket data: true for copied data only | read 256 MiB or 1 GiB of `/usr/lib` into the page cache, splice it into AF_UNIX sockets never read, drop the caches as root during the hold. Without the launcher, 246 to 265 MB (256 MiB) and 163 to 430 MB (1 GiB) more page cache stayed than after an idle run's, over three runs; a 256 MiB run was charged 46 MB in all, and one 1 GiB run was charged to its limit and killed (it read 218 MB of file pages in itself). Shipped: EPERM, at most 2.4 MB over idle | hermetic route keys; the splice shape |
| R3-3 | README install requirement: no uid-0 service whose own `LimitSIGPENDING` is under CAGE-23's 15,872 | during the ordinary-signal hold, a root `sigqueue` under a limit of 201 got EAGAIN | the ordinary-signal shape |
| R3-4 | the residual's uncharged figure is the greatest per-sample (rise − charged), over this measurement's own runs only. A sample counts only while each of them is there to read: once a run's processes are gone its charge reads 0 while the kernel frees its slab pages late (the owners shape read 71 MB shipped that way in run 51941388021). Each measurement must count at least 10 samples | before the last two rules, mapping splits read 45.9 MB and 71.6 MB (runs 51936860718, 51941388021); with a run left from the shape before counted as one of the measurement's, the gate dropped every later sample and splits read 2.4 MB, then 0 (found in the close-out's check). Fixed, run 51950842212: mapping splits 58.3 MB shipped (0.303 of the charge); owner records 64.6 MB without the launcher, 30.8 MB shipped; listener queues 99.9 MB without, 0 shipped | the residual shapes |
| Info | the splits shape is asserted against `UNCHARGED_PER_RUN` | as above | the residual shapes |

### 7.1 Checks

- **Filter.** An emulator run against an independent statement of the 83-instruction filter: 498,232 calls, 0
  mismatches. Each by-number guard mutated once (24, R3's eight with them), with ten others: 33 of 34 killed; the
  `setxattrat` fallback survives there, as in R2. Hermetically (the module gate off), 33 of 34;
  `FS_IOC_ADD_ENCRYPTION_KEY` survives there, as designed. The build host's module list was the same before and after.
- **Reviewed list:** 364 calls (R2's 372, less R3's eight).
- **Judge.** CAGE-24 is a pure function with hermetic cases and a deletion row. Every cage row is red by assertion
  (30 of 30), and the coverage gate passes.
- **Build host.** A first local trial of the files form ran the shared `/tmp` (a tmpfs) out of inodes, and its
  cleanup left the files behind. They were removed, the probe honours `TMPDIR` and removes every file it made, and
  later local trials ran on disk. Then ruled: no memory, slab, page-cache, inode or budget shape runs on a build host
  at all, capped or on disk. The cage suite now needs `CI` and `GITHUB_ACTIONS` both `true` beside `CLEARSEAL_CAGE`
  (its declared skip the same), like the module calls, and the probe refuses each such op unless it is on CI or in
  a cage unit (the root of its own cgroup namespace, with a memory limit). On the build host the probe refused
  `slabfrag`, `preread` and `splits` before running them, and the hermetic suites, which run none of those ops,
  passed. The allowed paths are CI's to prove.

### 7.2 Decision-needed

- **The slab residual and CAGE-24's threshold.** `UNCHARGED_PER_RUN` (768 MiB) and `HOST_MARGIN` (2 GiB) are the
  operator's to confirm. The figures are the worst of the forms driven in 7 s, not a ceiling: the combined run
  filled until its time ran out, and the datagram forms scale with the host's `net.core.wmem_max`, which CAGE-24
  does not read. Four runs' 2,385 MB, counted after they had gone, sits within 4 × 768 MiB.
- **Landlock** (`landlock_create_ruleset`, `landlock_add_rule`, `landlock_restrict_self`) stays allowed. Its rules
  are accounted objects a run can make in bulk and free selectively: one more form of the same residual, slower
  than datagrams per byte. Not measured; a deny by number is a program decision, outside this round's list.

### 7.3 Adversarial pass and reduction pass (R3)

**Adversarial pass** (a fresh subagent, as the hostile program, reading the round's diff and the kernel's
behaviour). No Critical or High.
- **Medium, acted on:** the first per-run figure measured the probe's chosen caches, not a run's worst. Every
  datagram phase had stopped at its budget, and the kept sockets filled in the first one, so later sizes kept
  nothing. Now each size keeps to sockets of its own, the 8 KiB cache is added, the combined form runs in one run,
  and the figure moved from 421 MB to 618 MB.
- **Medium, fixed:** the probe's floor read the host's MemAvailable, which a run cannot see (`ProcSubset=pid`), so it
  never fired; it is gone, and the watchdog is the floor.
- **Medium, fixed:** the watchdog's pattern missed the variant units the splice shape runs. It now covers them.
- **Medium, recorded:** Landlock rules (§7.2).
- **Low, recorded:** CAGE-24 reads MemTotal, not a container's limit or what is free. A run cannot change it, and
  the client reads the shipped units, not drop-ins, whose drift is the digest checks'.
- **Low, recorded:** CAGE-24 takes the first `MemoryMax=` line, where systemd takes the last. The shipped file has
  one.
- **Low, recorded:** the number asserts check numbers, not jumps; the emulator and the cage job's EPERM checks cover
  the jumps, and the pass traced each to the deny.
- **No other route found** among the allowed calls that moves page-cache pages by reference and holds them.
- **Found in the close-out's check, fixed:** the shipped splice assertion would also have passed if the walk found
  no files. It now needs an EPERM. And R3-4's gate counted a run left from the shape before as one of the
  measurement's, so every later sample was dropped: the splits shape read 0 at `f1cf9ae`, a pass that measured
  nothing. Earlier runs are now left out, and each measurement must count at least 10 samples.
- **Not this WO's, recorded:** a core test's stub (SYS-7, the process-group kill) lost the race its grandchild's
  pid file runs against the kill in one CI shard (run 51943786072); the same shard was green at the next head. The
  stub's race is the one a ready file closes; it is outside this WO's files.

**Reduction pass (diff): −18 net · 3 duplicates removed · 2 dead paths removed · 3 protected kept · 5 findings below**
(a fresh subagent's read of R3's diff; applied and checked by the hermetic files, the rows and the full check; the
net count is by hand, over the lines the removals touched)
- Removed: the probe's floor and its MemAvailable reader, dead in the cage; a second number reader folded into the
  cgroup reader; an unused sample field; the datagram pair setup written twice, now one helper; the client's
  restatement of the README's figures.
- Declined, as findings: the SysV fill, now the measured "before" of R3-1's deny; the `SHM_LOCK` key, still the
  memlock row's statement; a shared `MaxConnections` parser, which saves no lines; one README paragraph for the
  three statements on uncharged memory, which say different things; the splice shape's socket setup, which also
  sets its own sending end non-blocking. Kept as protected: the hermetic route lists against the probe's keys, the
  CAGE-24 test's own statement of 6 GiB, and the declared-skip titles.

## 8. Fix round R4

From R3's parked head `f9a6381`, with R3's two held commits (`049cc6e`, the build-host gate; `cec841d`, the figures).
Measured in runs 51987730142 (`4bf4673`), whose cage job measured the inode pin and failed three other tests, each fixed after it (§8.4), and 51993859628 (`205b5ed`), green on every job, on §0's runner. Figures are the higher of the two. No exhaustion shape ran on the build host: the probe refused `mmapin`
there before running it, and the cage suite skipped as declared. The filter went from 83 to 86 instructions.

| Id | What changed | Measured | Row or test |
|---|---|---|---|
| R4-1 | `landlock_create_ruleset`, `landlock_add_rule`, `landlock_restrict_self` denied by number, each asserted. A rule holds a reference to a cached inode, for the ruleset's life and with no descriptor open, while the run pays for the rule. Node and the program make none (traced over the hermetic launcher suite: 0 calls) | hermetic: without the launcher the version query answers, and a rule or restriction on no descriptor EBADF; under it, EPERM each. Shipped: the pinning run's ruleset EPERM | hermetic route keys; the inode-pin shape |
| R4-1 | Host inodes pinned by mapping: a run maps one page of each file it can see and closes each; the inode and dentry stay. No filter closes it. CAGE-24 adds the inodes in use on the file system holding `/usr` at `INODE_PIN` (2 KiB) each, counted once for the host, and refuses a file system that reports no inode count (btrfs) or a failed statfs | after the host walked `/usr`, a run of 8 processes mapped 216,555 and 218,515 files (of the 220,474 it walked; the host walked 569,366, `/usr/local` with them); a drop of the inode and dentry caches during the hold left 290,153,088 B and 298,105,704 B more slab than an idle run's, beyond each run's own (87 and 88 MB for the mappings): 1,340 and 1,364 B an inode. `/usr`'s file system: 1,096,751 and 1,096,742 of 18,690,560 inodes in use, a term of 2,143 MiB; CAGE-24's threshold on the runner 8,287 MiB (4 × (256 + 768) + 2,143 + 2,048), against MemTotal 15,700 MiB | `fixture-cage-inode-pin-judged`, `fixture-cage-host-memory-judged`; the inode-pin shape |
| R4-1 | Recorded for `-3005`, not built: binding only the files Node needs, not `/usr`, closes the pin by construction | | |
| R4-2 | The slab shape's verdict is a pure judge (`judgeFill`): a fired watchdog, too few samples, a run without its frame, a phase that kept nothing, or less than 100 MB uncharged a run fails it, beside the bound. A fired watchdog fails the splice shape too | hermetic, including a `slabfrag` that returns at once (its frame alone, or nothing); run 51950842212's lines pass it, the lowest shipped form 260 MB for one run | `fixture-cage-fill-judged`; the slab shape |
| R4-3 | CAGE-23 and CAGE-24 take exactly one `MaxConnections=` and one `MemoryMax=` line (an indented one counts), and `MaxConnections` at least 1 | hermetic: a doubled line, an indented second line, and 0, each refused | `fixture-cage-one-setting-judged` |
| R4-1 (change review) | CAGE-24 refuses what the inode term cannot count: a file system mounted below `/usr` but under `/usr/local`, a bound `/bin`, `/sbin` or `/lib*` that is not a link into `/usr` (`judgeUsrLayout`), a `/usr` file system not ext4 or with no inode in use. The inode-pin shape asserts each process's mappings were in place before the drop and held past it, the runs there at the read, and at least 512 B an inode mapped | hermetic | `fixture-cage-usr-layout-judged`, `fixture-cage-inode-pin-judged`; the inode-pin shape |
| R4-4 | CAGE-24 refuses a host whose `net.core.wmem_max` or `wmem_default` (a new socket's start, not capped by `wmem_max`) is over 4 MiB, the value the uncharged figure was measured with, or unreadable. README: CAGE-24 compares with MemTotal, less than the memory installed, so a 6 GiB machine is refused; mapping splits at R3's measure (58.3 MB) | hermetic | `fixture-cage-socket-buffers-judged` |
| R4-2 (CI) | Each slab run now pins itself to the CPU it starts on (§8.4). With four runs on their own CPUs the four-at-once figures rose, each within 4 × `UNCHARGED_PER_RUN`: datagrams 1,723 MB, files then mappings 1,024 MB, all forms in one run 2,193 MB; all forms, one run, 649 MB; SysV without the launcher 2,519 MB (R3's 2,789 the highest). The README's table is the highest of R3's three runs and R4's two | run 51993859628 | the slab shape |
| R4-5 | README: a root process's signal limit comes from a service's `LimitSIGPENDING=`, `DefaultLimitSIGPENDING=` in `system.conf`, or the PAM limits of root's sessions; none may be under 15,872 | | |
| R4-6 | The test runner makes a private directory for each run, points `TMPDIR`, `TEMP` and `TMP` at it, fails naming every entry the tests leave in it, and removes it (and on SIGINT or SIGTERM). Every test that left one now removes it at its process's exit or after its hook: the audit kits, the release fixtures' npm cache and tarballs, the release tree's scratch, the Python vectors, the teaching hostile CA, the runner's and the check's own caches; and 15 files that wrote under a fixed `/tmp` make their directories in the run's | before: one whole-suite run left 45 entries under the system's temporary directory; after: none, and the full check passes with the check on. npm's own compile cache is passed over by name and goes with the run's directory | `runner-run-leaves-nothing`; the runner's proof test |

### 8.1 Operator rulings (fix round R4)

- **Uncharged kernel memory on a shared kernel is a stated limit**, bounded by `UNCHARGED_PER_RUN` and CAGE-24's
  refusal of a host too small for it. This accepts §7.2's slab residual and §6.2's mapping-tree nodes as stated, and
  R4's inode pin with them.
- **Truly hostile long-lived programs, the rest of `-3005`, run in their own small virtual machine.** That is
  `-3005`'s design input, in the README's limits.

### 8.2 Checks

- **Filter.** An emulator run against an independent statement of the 86-instruction filter: 500,596 calls, 0
  mismatches. Each by-number guard mutated once (27, R4's three with them), with ten others: 36 of 37 killed; the
  `setxattrat` fallback survives there, as before. Hermetically (the module gate off), R4's three mutants: 3 of 3
  killed, the unmutated suite green.
- **Reviewed list:** 361 calls (R3's 364, less Landlock's three).
- **Judges.** Each new term is pure with hermetic cases and a row; every cage row is red by assertion
  (35 of 35, with R4's five), and the runner's rows with R4-6's (20 of 20), and the coverage gate passes.
- **Build host.** No exhaustion shape ran here: the probe refused `mmapin` before running it, and the cage suite skipped as declared. Nothing of this session's was deleted in the shared `/tmp`; its own scratch folders are under its scratchpad, and the hygiene work's stream folders, made outside any checkout, were removed by path. The 27 `.clearseal-systemd-test-*` folders and 2 others found in the build user's home are from earlier or killed runs; none was deleted, and the systemd test already removes its own in an after-hook. The shared `/tmp` held 4,010 `clearseal-*` entries before the round's full check and 4,010 after it: the check added none (the leftovers are older, and the operator's to clear).

### 8.3 Decision-needed

- **CAGE-24's inode term.** `INODE_PIN` (2 KiB) is above the cost measured on CI's runner (1,340 and 1,364 B an inode in R4's two runs),
  and the term counts every inode in use on `/usr`'s file system, not only those a run can see, so it is generous
  on a host with much else on that file system: on the runner it is 2,143 MiB, about 1.5 times the measured cost of every inode in use there. Both are the operator's to confirm.

### 8.4 Adversarial pass and reduction pass (R4)

**Change review** (a fresh read-only reviewer on the round's diff, its own read of the filter's 86 instructions and
of the unit). No Critical, High or Medium. Five Lows, all introduced by this round's terms and all acted on:
- the inode term counted only `/usr`'s file system, while the unit also binds `/bin`, `/sbin` and `/lib*`, and a
  mount below `/usr` would be seen too: now refused (`judgeUsrLayout`);
- statfs counts were taken from any file system type, though the cost was measured on ext4: now ext4 only;
- zero inodes in use passed the term: now refused;
- `net.core.wmem_default` sets a new socket's buffer whatever `wmem_max` says: now held to 4 MiB too;
- the inode-pin shape could pass with the mappings released before the drop: each process now holds until the run's
  end and reports when its mappings were in place, and the shape asserts against the drop and a floor of 512 B an
  inode.
Hardening, one done and two recorded: a sample count that is not a number now fails `judgeFill` (done); the
one-line reader does not follow systemd's continuation lines or sections (recorded: the installed units are
checked byte-equal to the shipped ones first, so the text it reads is the shipped text); `net.unix.max_dgram_qlen`
is not read (fix round R5: it is per network namespace, and `PrivateNetwork=` gives each run its own, so the host's
value does not shape a run's datagrams; nothing to pin). Its other routes for pinning a cached object by reference (descriptors, `SCM_RIGHTS` in flight, a
task's working directory, pidfds) are bounded by `LimitNOFILE=64` and `TasksMax=64`; fanotify, io_uring and inotify
are refused. Every judge's arithmetic fails closed on NaN, Infinity and units outside K, M and G.

**Found in the first CI run (51987730142), fixed:**
- The files form, four runs at once, printed no frame: R3's verdict had passed that silently in two of its three
  runs, and `judgeFill` failed it. Every run had pinned itself to CPU 0, so four shared one CPU and overran
  `RuntimeMaxSec`. Each run now pins itself to the CPU it starts on.
- The cage-off tests' `pty` and `fill` ops were refused by the probe's host-budget gate (R3's held commit, first on CI
  here): the open units get neither the job's environment nor a cage. The job now plants `CI` and `GITHUB_ACTIONS` in
  the service manager's environment beside the canary, and removes them after; the job-shape test pins both lines.
- The elapsed-time detector read the inode shape's `held` as a time; it is `pinnedSlab`. The check this push skipped
  locally would have caught it.

**Reduction pass (diff): −6 net · 2 duplicates removed · 0 dead paths removed · 6 protected kept · 2 findings below**
(a fresh subagent's read of the cage part of R4's diff; applied and checked by the hermetic files, the rows and the
full check)
- Removed: `FillKind` restated the probe request's union, now derived from it; the pinning-process count was written
  four times, now once. `judgeFill` moved into `client.ts` (one file fewer, no new test-code control).
- Declined: the pinning run's own Landlock call, which the brief asks for beside the route keys; a one-element
  `INODE_PIN_TYPES`, whose line a stub uses as context. Kept as protected: the CI gate written in the suite, the
  declared skips and the probe (the deletion baseline reads its own copy); the host-budget op list beside the probe's
  dispatch; `onlySetting`, shared by two judges; both inode asserts (a hard link counts as two paths, so neither
  implies the other); the walk-only branch's hold rule; the separate watchdog checks of each shape.
- Findings: the README, the judge's comment and its message each state CAGE-24's refusals (the comment is a stub's
  context); `node-compile-cache` is npm's, made in any temporary directory it is given, and only the runner's directory
  removes it.

## 9. Fix round R5

From R4's parked head `d6ba5fe`. The fourth external re-test found no Critical or High, and two Mediums inside the
accepted class (§8.1) but past its stated bounds, which were measured floors: R5 raises the bounds to what was shown
and says so. The closure for both stays the separate kernel the operator ruled (§8.1). Measured in run 52009814441 (`1d55357`) on
§0's runner, whose cage job failed one test, the paced shape (§9.3); its fix is the parked head. No exhaustion shape ran on the build host.

| Id | What changed | Measured | Row or test |
|---|---|---|---|
| R5-1 | The slab shape's worst form is a better order: small datagrams first (100, 704 and 1,728 B, 1 in 28, 16 and 16 kept) while the budget is whole, then tmpfs files, then mapping splits in 10 forked children (each its own `vm.max_map_count`), then 3,776 and 7,872 B (1 in 8 and 4), for 7.5 s of the run's 10 (8 s in the parked run); the earlier forms stay. `UNCHARGED_PER_RUN` is 1.5 GiB (from 768 MiB): the higher of the job's figure and the 1,096 MB shown elsewhere, with headroom. README, CAGE-24 and the job's bound follow; the README says it is a measured floor, not a ceiling, that a later better-ordered fill may pass it, and that the closure is a separate kernel | 483 MB one run, 2,083 MB four at once (all slab; 455 and 1,968 MB unreclaimable), under R4's worst through the shipped unit (649 and 2,193 MB) and under the 1,096 MB shown elsewhere: the probe stops a phase at the run's charge budget, which the kept datagrams and files reach first, so the later phases ran short or not at all. `UNCHARGED_PER_RUN` is 1.5 GiB by the brief's rule (the higher of the job's figure and 1,096 MB, with headroom); every form stayed under it | the slab shape; `fixture-cage-host-memory-judged` |
| R5-2 | CAGE-24's inode term counts every inode in use on every mounted ext4 file system (once a device, read through a mount point whose own device is it) at `INODE_PIN`, since they share one inode cache, and adds a dentry term: every inode in use on `/usr`'s file system at 4 KiB (`DENTRY_PIN`), a dentry's page, since the dentry cache is shared by every file system. A host whose ext4 count cannot be read, or with none found, is refused. A CI shape: a loop ext4 of 320,000 empty files, walked by the runner on every CPU while a run, its caches dropped first, walks 20,000 of `/usr`'s files paced among them and maps them; an idle run beside the same walk is the baseline | the terms 7,054 MiB with the loop mounted (6,428 MiB without: 1,097,406 ext4 inodes in use at 2 KiB and 1,096,759 on `/usr`'s at 4 KiB); the held figure is the parked head's run's, in the PR's description; CAGE-24's threshold on the runner 15,644 MiB (16,270 MiB with the loop), against MemTotal 15,983 MiB (16,366,600 kB; R4's 15,700 MiB was wrong) | `fixture-cage-ext4-term-judged`, `fixture-cage-ext4-unreadable-refused`, `fixture-cage-dentry-term-judged`, `fixture-cage-ext4-device-checked`; the paced pin shape |
| R5-3 | `judgeUsrLayout` refuses unless `/usr` is a directory (by `lstat`), follows each bound link to its end (`realpath`, however many hops) and requires it inside `/usr` on `/usr`'s device. The comment now says the mount table and `statfs` are the node's own mount namespace's | hermetic: `/usr` a link with a mount under its target; a two-hop `lib64` link out and one back in; a link inside `/usr`'s path on another device | `fixture-cage-usr-directory-judged`, `fixture-cage-link-device-judged`, `fixture-cage-link-end-judged` |
| R5-4 | `judgeFill` judges each run's lines on their own: one frame, at least one phase, every phase kept something, and the runs' count | hermetic: four frames from one run and none from three is failed by run | `fixture-cage-fill-judged-per-run`, `fixture-cage-fill-runs-counted` |
| R5-5 | The runner catches a run directory it cannot read or remove and reports it as one more problem after the tests' failures, never in their place. Its comment states what it cannot see: a path a test spells itself, Node's compile cache where `NODE_COMPILE_CACHE` points elsewhere, and a detached writer after the run's end | hermetic: a failing test beside a directory whose mode keeps its file; the failure, the entry and the removal's EACCES, in that order | `runner-removal-reported` |
| R5-6 | README: the filter's 86 instructions. The host's `net.unix.max_dgram_qlen` is no longer read: it is per network namespace, and `PrivateNetwork=` gives each run its own | | |
| R5-7 | The probe's cage-unit test (a cgroup namespace's root with a memory limit) also matches a memory-limited container; its comment says what it checks, and the CI gate stays the rule | | |
| R5 (change review) | The dentry term counts the dentry cache's slab, which SLUB sizes by the host's possible CPUs (`dentryPage`: 4 KiB up to 15, 8 KiB from 16), not a fixed page; a kernel command line that sets the slab order, its object count or slab debugging is refused. A bound link that ends under `/usr/local`, whose mounts are not judged, is refused. The probe's children array is bounded across phases, and its children ignore SIGPIPE | hermetic; on the runner the computed slab is 4,096 B and the cache's own order, read as root, 0 | `fixture-cage-dentry-page-judged`, `fixture-cage-slab-cmdline-refused`, `fixture-cage-link-local-refused` |
| R5-8 | README: a hard link is one more name and one more dentry for an inode; the dentry term counts inodes, and root controls `/usr` | | |

### 9.1 Checks

- **Judges.** Every new guard is pure with hermetic cases and a row, one mutant each: 12 new rows (9 for the brief's
  items, 3 for the change review's). Every row over the changed files is red by id, 68 of 68 (47 cage, 21 runner),
  each stub typechecked in a scratch worktree, and the coverage gate passes.
- **Build host.** No exhaustion shape ran here; the slab and pin shapes ran only in CI's cage job. The shared `/tmp`
  held 4,010 `clearseal-*` entries before the round and after its full checks.

### 9.2 Decision-needed

- **CAGE-24's threshold with R5's terms.** On CI's runner it is 15,644 MiB of MemTotal's 15,983 MiB, about 340 MiB
  spare: 4 × (256 MiB + 1.5 GiB), the ext4 term (1,097,406 inodes in use at 2 KiB), the dentry term (1,096,759 at
  4 KiB) and 2 GiB. A host with more on its ext4 file systems, or a 16 GiB machine, is refused. The dentry term
  counts every inode in use on `/usr`'s file system, several times what a run can see (a walk of `/usr` meets about
  569,000 files with `/usr/local`), because a walk on every preflight would cost seconds; binding only the files
  Node needs (recorded for `-3005`) would shrink both terms. The operator's to confirm.

### 9.3 Adversarial pass and reduction pass (R5)

- **Change review** (an independent read-only reviewer, on the round's diff): one Medium, acted on (the dentry slab
  size, above); hardening, one done (link ends under `/usr/local`) and one recorded (`pinTerm` does not check that
  `/usr`'s device is among the ext4 devices counted: every ext4-driver mount shows in the mount table as ext2, ext3
  or ext4, so it is); threat-model updates in the README (the node's own mount namespace, at the run's start). Minor
  items: the children array's bound and SIGPIPE (done); the ordered form's later phases may not start (recorded:
  its figures are floors, and the lines show which ran); the paced shape's bound is the whole-host term (as the brief
  asks).
- **CI cause, fixed:** in run 52009814441 the paced run walked 31,247 entries at 160 µs each, reached its 5 s
  deadline at 17,547 files and mapped none: `/usr` holds about 1.8 entries a file. It is paced at 100 µs an entry,
  as long as the walkers' 80,000 entries took (3,604 ms); the floor is unchanged.
- **The parked run's red cage job (52014780692), fixed by the architect's ruling in a held commit:** R2's owner-record
  check compared the runs' whole uncharged figure, which moved about 30 MB between CI runs (51 MB without the launcher
  against 65 MB shipped there; 55 against 36 and 66 against 46 in the two runs before), wider than its gap. It now
  compares the records' own slab cache, read from `/proc/slabinfo` as root while four runs at once each way make
  1,280,000 owners: the cache whose rise without the launcher most exceeds its shipped rise must rise by at least
  0.9 of an object an owner, its shipped rise must stay under 5% of that, and the records must hold at least twice the
  30 MB. The other R2 checks are unchanged. In run 52025370328 the measure found its cache: `kmalloc-rnd-14-64` rose
  1,345,920 objects without the launcher and none shipped (86 MB), but four runs of 400,000 did not finish inside
  `RuntimeMaxSec` (9 lines of 32 without the launcher; three shipped units reached the limit). Each process now holds
  until one end, 7.5 s after its probe started, and stops opening 1.5 s before it, so every process prints its line and
  every record is there at once; 40,000 opens a process; each line carries its loop's time.
- **The architect's rerun of that job found a second cause, mine, fixed in a second held commit:** R5 gave the slab
  fill 9.5 s in the program for the ordered form, so a slow run of the `all` form four at once reached
  `RuntimeMaxSec=10` before the program wrote anything (no frame, no lines). The ordered form fills for 7.5 s and
  holds 0.3 s. In run 52025370328 two more causes showed, fixed in a third commit:
  - **The probe's time counted from its spawn, not the run's start:** three shipped owner runs, four at once and slow
    to start, reached the limit. The probe now has until 9.2 s after the run's own start: its start in `/proc/self/stat` against the monotonic clock (the unit's `ProcSubset=pid` hides `/proc/uptime`; the change review found the first form read it).
  - **The ordered form forked its 16 children at their phase:** each copied every mapping and descriptor the earlier
    phases made, on the run's one CPU, and three runs of four at once printed every phase but not their frame (the
    probe was stopped at its time). The children now fork at the run's start and wait for their phase; the frame and
    the split lines carry their time since the start.
  - **R4's inode pin read 2,166 B an inode against `INODE_PIN` (2,048 B) on that runner, Decision-needed:** its disk
    was slow (the host's `/usr` walk took 40 s, 4 to 24 s before; the idle run walked 10,435 entries of 220,474), so the
    pinning run mapped 147,279 and held 319 MB. That is the slow walk R5's paced shape measures (4,261 B an inode), far
    inside CAGE-24's term. Whether R4's own bound should allow for a slow walk is the architect's call; it is unchanged.
- **After merge, main's cage job (run 52052929511) went red on the owners' producer floor, fixed at cause on its own
  branch:** without the launcher the runs made 1,041,360 owners against a floor of 0.9 of the nominal 1,280,000, since
  20 of the 32 processes reached their deadline on a slower runner; their cache still rose 1,041,300 objects (67 MB),
  none shipped. That floor measured the runner, not the deny. A first fix kept a byte clearance on the owners made
  (at the records' size, twice the 30 MB), but the architect's rerun of that job made 921,700 (59 MB), under it too.
  By the architect's ruling both clearances are gone, the producer's and the records': twice the 30 MB was sized to
  the noise of the runs' whole uncharged figure, which the check no longer reads, not to the records' own cache, which
  rose no objects shipped. The check now asks for at least 250,000 owners made without the launcher (every process
  still printing its line), the cache's rise at least 0.9 of an object an owner made, and its shipped rise under 5% of
  that. The shipped EPERM, the uncharged bound and the 10 samples are unchanged.
- **Reduction pass (diff):** −12 net · 1 duplicate removed (the two inode-pin shapes share one measure, and its
  parse) · 1 dead path removed (the host's `max_dgram_qlen` read) · 0 protected kept · 0 findings.

## 10. Gates

- R5: `node scripts/check.mjs`, 25 steps, each exited 0, at `17e3ca1`'s tree (capped, the cage suite and module gate off; the commit after it changes only Markdown); the leak gate clean on `--tree` and `--history`; 68 of 68 rows over the changed files red by id; the coverage gate passes. The first full check found the paced shape's skip undeclared, fixed before the push.
- R4: `node scripts/check.mjs`, 25 steps, each exited 0, at `4b17732`'s tree (capped, the cage suite and module gate off); the leak gate clean on `--tree` and `--history`; every cage deletion row red by assertion (35 of 35, with R4's five), the runner's rows (20 of 20, with R4-6's one), and the coverage gate passes. The first full check found the job-shape test pinning the old environment line, fixed before the push. The whole deletion set is CI's.
- R3: `node scripts/check.mjs`, 25 steps, each exited 0, at the parked head's tree; the leak gate clean on `--tree`
  and `--history`; every cage deletion row red by assertion (30 of 30, with R3's one), at that tree.
- R2: `node scripts/check.mjs`, 25 steps, each exited 0, at the parked head's tree; the leak gate clean on `--tree`
  and `--history`; every cage deletion row red by assertion (29 of 29, with R2's three), at that tree.
- R1: `node scripts/check.mjs`, 25 steps, each exited 0, at this commit's tree; the leak gate clean on `--tree` and
  `--history`; every `fixture-cage` deletion row red by assertion (26 of 26, with R1's two), at this commit's tree.
- `node scripts/check.mjs`: 25 steps, each exited 0, at `b268c20`'s tree. The leak gate is clean on `--tree` and
  `--history`.
- The CI run at the parked head is in the PR's description.
- Not done here: the external red team, which runs before merge, and the CHANGELOG entry, which follows `-3002`'s
  precedent of an entry written at landing.
