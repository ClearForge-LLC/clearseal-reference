# FEEDBACK: CSR-WO-3005a (the cage's launcher, an argument-checking filter before the program runs)

Branch `wo/CSR-WO-3005a` (PR #174), from `main` at `0468492`. `main`'s FEEDBACK at the branch point was `-3002`'s;
it stays in `0468492`. Every commit's author and committer is the project bot's noreply address. Nothing in the core
or the edition changed, no served tool uses the cage, and nothing else of `-3005` is built.

**Decision-needed: yes, three items** (§3):
- The filter denies more than the work order's table: it also denies a program's own seccomp filters, a route of the
  table's second row that the table did not list (§3.1).
- CAGE-21's baseline depends on systemd's release (§3.2).
- One module-autoload route is outside the table and stays open: the change review's Low (§3.3).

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
  Every constant it uses is pinned by a `_Static_assert`, and so is the filter's length (39 instructions).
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

### 3.3 Module autoload through socket ioctls (the change review's Low)

- On any socket, the bridging and VLAN ioctls make the kernel request the `bridge` and `8021q` modules, with no
  capability check before the request. They are handled in the generic socket ioctl, before the family's own code.
- This was read in the kernel's source at v7.0 (`net/socket.c`); it is not measured. Using either module beyond
  loading it needs a capability the run lacks.
- Not fixed: it is outside the table, and the work order's stop rule logs a Low. It is stated in the README, with
  the host's defence (block unused modules at install, or turn module loading off) for `-3001`.
- **For the gate:** add an `ioctl` entry to the filter for those commands (a small change, measurable on the runner
  as the families were), or keep it a stated limit.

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
  - Info: `F_SETLEASE` stays allowed. Leases are one per open file and bounded by the 64-descriptor limit.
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

## 5. Gates

- `node scripts/check.mjs`: 25 steps, each exited 0, at `b268c20`'s tree. The leak gate is clean on `--tree` and
  `--history`.
- The CI run at the parked head is in the PR's description.
- Not done here: the external red team, which runs before merge, and the CHANGELOG entry, which follows `-3002`'s
  precedent of an entry written at landing.
