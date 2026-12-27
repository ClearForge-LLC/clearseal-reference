# CSR-WO-3005a — The cage's launcher: an argument-checking filter before the program runs

> **Status: merged `f0af91c` (PR #174, 2026-12-27) on the gate's ruling.** The launcher went through an external red
> team, five fix rounds and four re-tests (FEEDBACK §5 to §9). The last two re-tests found no Critical or High; their
> Mediums were bounds of one class the gate accepted as a stated limit. The gate's rulings: uncharged kernel memory on
> a shared kernel is a stated limit, bounded by `UNCHARGED_PER_RUN` and CAGE-24's refusal of a host too small for it;
> the higher host memory that refusal needs is accepted for now, and the rest of `-3005` shrinks it; truly hostile
> long-lived programs, the rest of `-3005`, run in their own small virtual machine; no fifth re-test; the filter keeps
> denying a program's own seccomp filters; CAGE-21 stays a lock check with the filter count as a lower bound; and
> ordinary signals, at most 1,984 a run, are a stated limit with CAGE-23's refusal. Open for `-3005`: whether
> `INODE_PIN` allows for a slow walk (FEEDBACK §9.3). Earlier status, kept for the record: written 2026-12-26 and fired
> on the gate's go ("Please start the launcher, the first part of CSR-WO-3005, which closes the three gaps recorded as
> limits"), the first part of `-3005`, on `-3002`'s merged fixture (`9c9d44c`). The rest of `-3005` (an edition in its
> own long-lived child) is not in this work order.

## Why

`-3002`'s cage holds every reach class it measured, but three kernel routes stay open, because systemd filters a
system call by its number and never by its arguments (FEEDBACK §0.16, §0.17; the README's stated limits):

| Route | What it costs the host (measured on CI's runner, kernel 7.0) | What must be denied |
|---|---|---|
| Lock memory, not charged to the run | about 513 MB in one run under the shipped bounds | `fcntl` with `F_SETLK`, `F_SETLKW`, `F_OFD_SETLK`, `F_OFD_SETLKW`; `flock` |
| Socket-filter memory, partly charged, and the host's shared compiled-filter budget | about 1,063 MB of free memory, 793 MB charged, four runs | `setsockopt` at `SOL_SOCKET` with `SO_ATTACH_FILTER`, `SO_ATTACH_REUSEPORT_CBPF` (and the eBPF forms `SO_ATTACH_BPF`, `SO_ATTACH_REUSEPORT_EBPF`, measured) |
| Protocol-module autoload | a caged run made the host load phonet, caif, kcm, smc, sctp and l2tp_ip | `socketpair` for any family but `AF_UNIX` (and `socket`, as a second layer to `RestrictAddressFamilies`) |

The gate ruled (2026-12-25) that these are stated limits until a launcher with an argument-checking system-call
filter closes them, and that the launcher comes before `-3005` runs any hostile child. This is that launcher.

## What to build

**`packages/host-linux/cage/launcher.c`**: a small C program, the unit's new `ExecStart` in front of the node.
- It takes the program to run and its arguments from its own argument vector (which only the shipped unit sets), and
  nothing from its environment or its input.
- It confirms `NoNewPrivs` is already set (the unit sets it) and refuses otherwise; it installs **one** seccomp filter,
  a fixed classic-BPF program written out in the source and reviewed line by line, then `execve`s the program with an
  **empty environment** (replacing `env -i`). On any failure it exits non-zero before the program runs; the client
  treats a run with no completion frame as a refusal, as today.
- The filter: check the architecture is `AUDIT_ARCH_X86_64` and the call number has no x32 bit (anything else: kill
  the process; the cage is x86-64 only, CAGE-13), then deny with `EPERM` (or `EAFNOSUPPORT` for the socket families) exactly the calls and arguments in
  the table, and allow everything else to fall through to systemd's own filter. It must not widen anything systemd's
  filter denies. Stacked filters apply the strictest result, and this filter is installed in addition, never instead.
- **No library dependency** (no libseccomp): the program is short enough to read whole. No dynamic behaviour: no
  configuration file, no flags that change the filter.
- **Where it comes from:** the CI job compiles it with the runner's `cc` and installs it root-owned at
  `/usr/local/libexec/clearseal-cage/launcher`; `-3001` decides how a real host gets it (recorded, not built here).
  The client checks it like the interpreter (root's, not writable by others, on a trusted path; CAGE-9's walk), and
  pins its digest: the install records the built digest in a root-owned file beside it, and the client refuses if
  they differ.

**The unit** (`clearseal-cage@.service`): `ExecStart=/usr/local/libexec/clearseal-cage/launcher
/usr/local/libexec/clearseal-cage/node /usr/local/libexec/clearseal-cage/program.ts`. Every other line stays; the pin
in `cage.test.ts` changes visibly.

**The read-back**: the program reports `Seccomp_filters` from `/proc/self/status`. The client requires at least one
more filter than a run without the launcher has (measure the baseline; it is systemd's count), so a unit that lost the
launcher, or a launcher that installed nothing, is refused. Strict pattern, as the other read-back fields.

**`LimitNOFILE=64`, `MaxConnections=4` and the other bounds stay.** They are layers now, not the defence.

## Tests (CI's runner only, never a build host's real service manager)

- **Hermetic, any Linux CI job, no systemd:** run the probe under the launcher as an unprivileged user with
  `NoNewPrivs` set by the test: each denied call and argument gives its errno; each neighbour that must stay allowed
  (`fcntl` `F_GETFL`, `F_SETFD`, `F_GETLK`; `setsockopt` of an ordinary option; `socketpair(AF_UNIX)`; `socket(AF_UNIX)`)
  works. Without the launcher, the denied ones succeed (or reach the family's code). The launcher refuses when
  `NoNewPrivs` is not set.
- **In the cage job:** `-3002`'s R3 measurements (`locks`, `ofdlocks`, `filters`, the module autoload of each family
  measured) run through the shipped unit and are blocked: no lock and no filter is taken, the host's free memory and
  unreclaimable slab move by no more than noise, and no module loads (unload each first, as R3 did). Node starts, spawns
  its child and runs every class under the launcher.
- **Rows:** a directive row that deletes the launcher from `ExecStart` (each route comes through, measured, with the
  same caps as R3's ops); client rows for the digest check and the `Seccomp_filters` read-back.
- **The README's stated limits** are rewritten: the three routes are closed, with the numbers before and after; what
  the launcher does not cover is said plainly. FEEDBACK records the measurements with run ids.

## Scope fence

- The launcher, its unit line, its client checks and its tests. Nothing else of `-3005`: no edition in its own
  process, no long-lived child, no restart, no per-child uid, no lifetime bound for a long-lived child (each is
  recorded for the rest of `-3005`).
- No change to the core's decision of a call; a core change is a stop. No served tool uses the cage. `arbitrary_exec`
  stays refused by default.
- No new runtime dependency, no library, no binary committed to the repository (the source is; CI builds it).
- No install script or deploy step (`-3001`). No real service manager on the build host; CI's runner only.
- Public text is class-level: no reproduction, no advisory ids, no internal names, no model names.

## Flag-and-stop

Stop and say so when:
- Node, or the program, needs a call or argument the filter denies (name it; do not widen the filter on your own);
- the filter cannot be written as a fixed program without a library, or would have to change per kernel;
- a measurement needs the build host's real service manager;
- a new Critical or High appears.

## Adversarial and reduction passes

A fresh subagent attacks the launcher and its filter as the hostile program inside the cage: every way around each
denied route (the 32-bit `fcntl64`/x32 entry points, `ioctl` or other calls that take a lock or attach a filter,
`io_uring` (still denied by the unit), a filter installed by a child before the launcher's, argument tricks such as
high bits in a 32-bit field, `prctl` and `seccomp` themselves), and every way the client could accept a run without
the launcher. Then a reduction pass sized to the diff. Report both in FEEDBACK. No model names.

## Kickoff prompt

`/goal`:
> CSR-WO-3005a: the cage launcher, an argument-checking seccomp filter in front of the caged program, closing -3002's
> three stated kernel routes, measured on CI's runner only, parked with every CI job green, merge nothing

Kickoff:
- Sync from live `main` and branch `wo/CSR-WO-3005a`. Commit this WO as the first commit.
- Read this WO, `-3002`'s FEEDBACK §0.14 to §0.17, `packages/host-linux/cage/`, `test/cage/` and the README's
  per-process cage section.
- Build in this order: the launcher and its hermetic tests; the unit line and the read-back; the cage-job
  measurements and rows; the README.
- Park with every CI job green; report the head and the run, with the numbers before and after. Do not merge.
