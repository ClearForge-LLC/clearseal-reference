# FEEDBACK: CSR-WO-3002 (the Linux per-process cage): part A, measured; stopped for the gate

Branch `wo/CSR-WO-3002` (PR #171), from `main` at `9ca0e3e`. `main`'s FEEDBACK at the branch point was `-3000`'s; it
stays in `9ca0e3e`. Part A only: nothing in the core or the edition changed, nothing is served, and nothing of part B
is built. Every commit's author and committer is the project bot's noreply address.

## Where it was measured

**CI's Linux runner only.** A TEMPORARY job (`wo3002-probe`) ran a probe script six times:

| Run | Commit | Workflow run | What it added |
|---|---|---|---|
| 1 | `1d3616a` | 51744449690 | the base table; its record was cut at 64 KiB, so its results are not used |
| 2 | `4047b29` | 51744856594 | the base table, whole |
| 3 | `5a571e0` | 51747027246 | a pid namespace, a dynamic user, the user manager under each AppArmor setting, both mechanisms with netlink allowed |
| 4 | `1e0bc10` | 51748903493 | bwrap inside a scope of the user manager; which details a polkit rule can see |
| 5 | `0c411f6` | 51749640676 | units installed at deploy |
| 6 | `f2148b8` | 51752382209 | unprivileged user namespaces off around each candidate, and the gaps run 5 left |

Run 1's cut is inferred to be `process.exit` cutting short a large write to a pipe; from run 2 on, the record went to a
file that the job printed. Both the job and the script are reverted in `e8ad8a5`, so this PR's diff against `main` is
this file alone. Where a cell ran in more than one run it agreed, except the costs, which are given per run.

The runner:
- GitHub's `ubuntu-latest`, image `ubuntu26 20261214.36.1`: Ubuntu 26.04.1 LTS, kernel 7.0 (Azure build);
- systemd 259 (259.9), polkit 127, util-linux 2.41.3, Node v24.21.0, cgroup v2;
- bubblewrap 0.11.1 and libseccomp's Python binding, installed by the probe from the image's archive;
- AppArmor enabled, with `kernel.apparmor_restrict_unprivileged_userns=1` (the distribution's default);
- `kernel.unprivileged_userns_clone=1` and `user.max_user_namespaces` at 58121;
- a user with passwordless `sudo`.

**The probe's footprint on the runner.** It:
- installed those two packages;
- wrote and removed polkit rules of its own;
- installed unit files of its own (`wo3002-*`), with sockets under `/run`, and started transient units and scopes;
- enabled lingering for the runner's user;
- set three sysctls and restored each;
- planted and wrote marker files under the runner's temporary directory, its home, `/var/tmp`, `/tmp` and `/opt`;
- connected to, and at once closed, every listening Unix socket on the host, once per caged child. That may have
  socket-activated services on the runner.

It ran nothing against a unit it did not create.

**Not on the build host.** The probe refused to start unless it was on a GitHub Actions Linux runner with its own
variable set. On the build host it was only syntax-checked (`node --check`). **The disposable P3 host** was not
provided, so nothing ran there.

## 0. Measured first

### 0.1 Method

The caged program is the probe itself in child mode: one Node process that tries each reach and reports what it got.
Each cell is also read back from inside the child: its own namespaces against the host's, and `NoNewPrivs`, `Seccomp`
and `CapBnd` from `/proc/self/status`. So a setting the mechanism accepted but did not apply shows up as a reach, not
as a pass. Every row has a positive control: the same child, uncaged, reached every target.

The targets were:
- the parent's listeners, on the host's loopback only: TCP on IPv4 and IPv6, a UDP echo, a Unix path socket and an
  abstract socket;
- a public web host by TCP, and a public resolver by a raw DNS query over UDP, with the addresses resolved by the
  parent and handed over;
- a name lookup;
- every listening Unix socket on the host: 51 path sockets (52 in run 4) and 2 abstract names, which include the
  system bus and the service manager's sockets;
- a marker file planted outside the root in three places;
- writes to four places outside the root, checked on the host afterwards;
- a victim process of the same user;
- `/proc`, `/sys`, `sudo -n`, and a new user namespace from inside.

A writable root inside the cage is the negative control: it worked in every cell that ran.

### 0.2 What a caged child reaches

Generated from the runs' records, one row per mechanism, with the run in brackets. R = reached, x = blocked (the
errno is in the record). "Own ns" marks with ● the namespaces the child had of its own (network, mount, pid, user).
"New userns" means a `unshare(2)` call from inside, through util-linux `unshare --user`; `clone` with namespace flags
was not tried. "Limits read back" is `memory.max` read from inside; bwrap mounts no `/sys`, so for it the limits are
exercised instead (§0.7).

The sets:
- **"Full", for the service manager:**
  - network: `PrivateNetwork`, `IPAddressDeny=any`, `RestrictAddressFamilies=AF_UNIX`;
  - file system: `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`, `PrivateDevices` and
    `TemporaryFileSystem=/run /srv /mnt /media`, with the root as the only writable path;
  - privilege: `NoNewPrivileges`, an empty `CapabilityBoundingSet`, `SystemCallFilter=@system-service` with
    `SystemCallErrorNumber=EPERM`, `ProtectProc=invisible`, `ProcSubset=pid`, `PrivateIPC`, `PrivateUsers`,
    `RestrictNamespaces`, `RestrictSUIDSGID`, and the kernel and clock protections;
  - resources: `MemoryMax`, `MemorySwapMax=0`, `TasksMax`, `RuntimeMaxSec`.
- **The user manager's "full":** the network set, `ProtectSystem=strict`, `ProtectHome=read-only`, `PrivateTmp`,
  `NoNewPrivileges`, the same system call filter, `PrivateUsers`, `ProtectProc` and the resource limits. It has no
  `TemporaryFileSystem`.
- **bwrap:** `--unshare-all --die-with-parent --new-session --clearenv --cap-drop ALL`, with `/usr`, `/etc`, Node and
  the program bound read-only, a private `/proc`, `/dev` and `/tmp`, and the root bound writable.
- **The seccomp filter:** default-allow. `socket()` fails for every family but `AF_UNIX`, and `unshare`, `setns`,
  `mount`, `umount2`, `pivot_root`, `ptrace`, `bpf`, `keyctl`, `add_key`, `request_key`, `perf_event_open`,
  `userfaultfd` and `open_by_handle_at` fail. It was built at probe time with libseccomp's Python binding (216 bytes,
  x86-64).

| Mechanism (run) | IP: TCP, UDP, lookup, host loopback | inet socket made | abstract: ours / host's | path: ours / host's | bus / manager | read outside (of 3) | writes landed (of 4) | other pids in /proc | signal same user | other's environ | sudo | new userns | own ns: net mnt pid user | NNP / seccomp / bounding set | uid | limits read back |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| uncaged (the control) (3) | **R** | R | R / 2/2 | R / 37/51 | R / R | 3 | 4 | all | R | R | R | R | ○ ○ ○ ○ | 0 / 0 / all | 1001 | no |
| (a) system unit, no settings (3) | **R** | R | R / 2/2 | R / 37/51 | R / R | 3 | 4 | all | R | R | R | R | ○ ○ ○ ○ | 0 / 0 / all | 1001 | no |
| (a) system unit, full (3) | x | x | x / 0/2 | x / 0/51 | x / x | 0 | 0 | none | R | x | x | x | ● ● ○ ● | 1 / 2 / none | 1001 | yes |
| (a) system unit, full + `PrivatePIDs` (3) | x | x | x / 0/2 | x / 0/51 | x / x | 0 | 0 | none | x | x | x | x | ● ● ● ● | 1 / 2 / none | 1001 | yes |
| (a) system unit, full + `DynamicUser` (3) | x | x | x / 0/2 | x / 0/51 | x / x | 0 | 0 | none | x | x | x | x | ● ● ○ ● | 1 / 2 / none | 62672 | yes |
| (a) user manager, `PrivateNetwork` only, restriction on (3) | **R** | R | R / 2/2 | R / 37/51 | R / R | 3 | 4 | all | R | x | x | R | ○ ○ ○ ● | 0 / 0 / all | 1001 | no |
| (a) user manager, full, restriction on (3) | x | x | R / 2/2 | R / 37/51 | R / R | 3 | 4 | all | R | x | x | R | ○ ○ ○ ● | 1 / 2 / all | 1001 | yes |
| (a) user manager, full, restriction off (3) | x | x | x / 0/2 | R / 35/51 | R / R | 2 | 0 | all | R | x | x | R | ● ● ○ ● | 1 / 2 / all | 1001 | yes |
| (b) bwrap (3) | x | R | x / 0/2 | x / 0/51 | x / x | 0 | 0 | none | x | x | x | R | ● ● ● ● | 1 / 0 / none | 1001 | unreadable |
| (b) bwrap + seccomp (3) | x | x | x / 0/2 | x / 0/51 | x / x | 0 | 0 | none | x | x | x | x | ● ● ● ● | 1 / 2 / none | 1001 | unreadable |
| (b) util-linux unshare, restriction off (3) | x | R | x / 0/2 | R / 37/51 | R / x | 3 | 4 | none | x | x | x | R | ● ● ● ● | 0 / 0 / all | 0 | no |
| (c) bwrap in a system unit (netlink allowed) (3) | x | x | x / 0/2 | x / 0/51 | x / x | 0 | 0 | none | x | x | x | R | ● ● ● ● | 1 / 2 / none | 1001 | unreadable |
| (b+) bwrap in a user scope (4) | x | R | x / 0/2 | x / 0/52 | x / x | 0 | 0 | none | x | x | x | R | ● ● ● ● | 1 / 0 / none | 1001 | unreadable |
| (b+) bwrap + seccomp in a user scope (4) | x | x | x / 0/2 | x / 0/52 | x / x | 0 | 0 | none | x | x | x | x | ● ● ● ● | 1 / 2 / none | 1001 | unreadable |
| (a′) socket template, `User=` the node's (5) | x | x | x / 0/2 | x / 0/51 | x / x | 0 | 0 | none | R | x | x | x | ● ● ○ ● | 1 / 2 / none | 1001 | yes |
| (a′) socket template, `DynamicUser` (5) | x | x | x / 0/2 | x / 0/51 | x / x | 0 | 0 | none | x | x | x | x | ● ● ○ ● | 1 / 2 / none | 61536 | yes |
| (a′) socket template, `DynamicUser` + `PrivatePIDs` (6) | x | x | x / 0/2 | x / 0/51 | x / x | 0 | 0 | none | x | x | x | x | ● ● ● ● | 1 / 2 / none | 64346 | yes |
| (a) system unit, full, unprivileged userns off (6) | x | x | x / 0/2 | x / 0/51 | x / x | 0 | 0 | none | R | x | x | x | ● ● ○ ● | 1 / 2 / none | 1001 | yes |
| (a′) socket template, `DynamicUser` + `PrivatePIDs`, unprivileged userns off (6) | x | x | x / 0/2 | x / 0/51 | x / x | 0 | 0 | none | x | x | x | x | ● ● ● ● | 1 / 2 / none | 64346 | yes |

What decides the table:
- **The user manager applies only part of its settings under AppArmor's restriction.**
  - With only `PrivateNetwork`, the child had the host's network namespace and reached everything. The unit reported
    success.
  - With its full set, the settings the system call filter enforces held: inet sockets could not be created, so IP
    egress was blocked. The settings that need a mount or network namespace were no-ops: the child read every outside
    file, its writes landed on the host, and it reached the host's abstract and path sockets and the system bus.
  - With the restriction off (run 3), the same full unit got its own network and mount namespaces, and nothing it
    wrote landed.

  On this host class the user manager's sandbox fails open, and reports success while doing so.
- **The full system unit leaves the node's own processes signalable.** The child runs as the node's user, in the host's
  pid namespace. `PrivatePIDs=yes` (systemd 257 and later) closes it (ESRCH). `DynamicUser=yes` closes it (EPERM). The
  rest of the reach is unchanged with either.
- **A Unix path socket is a file-system reach, not a network one** (§0.3). Only hiding `/run`, or not binding it as
  bwrap does, stops it. On this runner `/run` holds the container engine's socket, which is root on the host.
- **bwrap has no resource bounds of its own.** Alone, the child held 512 MiB and kept 100 processes. A scope of the
  user manager adds the bounds without a grant (§0.7).
- **util-linux `unshare` is a namespace primitive, not a sandbox.**
  - Under the restriction it refuses: it cannot write its uid map. bwrap, under the same setting, has an AppArmor
    profile of its own; that the profile is why bwrap runs is inferred.
  - With the restriction off it runs as uid 0, with every capability, in its own namespaces. It leaves the outside
    file system, the host's path sockets and the system bus reachable.
- **(c) as first built did not start, and so failed closed.**
  - Under `RestrictAddressFamilies=AF_UNIX`, bwrap could not create the netlink socket it uses to bring its loopback
    up.
  - Under `ProtectKernelTunables` and `ProtectControlGroups`, it could not mount its `/proc`.
  - With `AF_UNIX AF_NETLINK` and without those two settings it ran, at bwrap's reach.
- **With unprivileged user namespaces off** (`kernel.unprivileged_userns_clone=0`, run 6):
  - bwrap refused, alone and in a user scope ("No permissions to create a new namespace");
  - the user manager's full unit refused (217/USER);
  - the full system unit still caged, apart from signals, as at the default;
  - the socket template with `DynamicUser` and `PrivatePIDs` still caged, signals included.

  The root service manager makes its namespaces without the unprivileged path.

### 0.3 The service manager's settings, one class at a time

Each class alone in a system unit (run 3):

| Set | Holds | Leaves open |
|---|---|---|
| `PrivateNetwork` alone | TCP, UDP, name lookups, the host's loopback, abstract sockets: an own network namespace | every path socket (37 of 51), the system bus, the file system |
| `IPAddressDeny=any` alone | IP egress and the loopback (EPERM, or a TCP timeout) | abstract and path sockets; inet sockets can still be created |
| `RestrictAddressFamilies=AF_UNIX` alone | inet sockets cannot be created (EAFNOSUPPORT) | abstract and path sockets |
| file-system set without `TemporaryFileSystem=/run` | reads and writes outside the root | 22 path sockets under `/run`, among them the system bus, the service manager's own socket and the container engine's socket |
| file-system set with `TemporaryFileSystem=/run …` | every path socket (0 of 51), every file outside the root | the network |
| privilege set | set-uid programs, capabilities, new namespaces, other processes in `/proc` | the network, the file system, signals |

### 0.4 What each needs from the node's user and the host, and how it fails

| Mechanism | What the node must hold | What that gives code in the node's process | When a requirement is missing |
|---|---|---|---|
| (a) a transient system unit, made per invocation | root, or a polkit grant for `org.freedesktop.systemd1.manage-units` | **root, measured.** Under a rule of the shape CI's test job uses (this user, a unit-name pattern), the node's user started a transient unit that ran as uid 0 by default, opened `/etc/shadow` (a zero-byte read) and ran a shell. A name outside the pattern was refused. The rule cannot be narrowed further. For a transient unit, nine detail keys were tried in a rule that granted a name only when the key had a value (run 4). `unit`, `verb` and `polkit.message` had values; `command_line`, `program`, `exec_start`, `user`, `properties` and an invented key did not | no grant: refused, "interactive authentication required". `user.max_user_namespaces=0` with `PrivateUsers`: refused (217/USER). Unprivileged user namespaces off: still cages (run 6). Fails closed |
| (a) a transient scope | as above | as above | a scope refuses every sandbox setting ("Unknown assignment"); it takes resource limits only |
| (a) the user manager | nothing: the node's own manager, with lingering | nothing beyond the node's user | **fails open** under AppArmor's restriction (§0.2), reporting success. `user.max_user_namespaces=0`, or unprivileged user namespaces off: refused (217/USER) |
| (b) bwrap | nothing: unprivileged user namespaces, and on this distribution bwrap's own AppArmor profile | nothing beyond the node's user | `user.max_user_namespaces=0`: refused (ENOSPC). Unprivileged user namespaces off: refused. Fails closed, so a host hardened that way has no cage of this kind |
| (b) util-linux `unshare` | unprivileged user namespaces without AppArmor's restriction | nothing beyond the node's user | refused under the restriction |
| (b+) bwrap in a user scope | the user manager (lingering), bwrap, and a compiled seccomp filter | nothing beyond the node's user | as bwrap. A scope carries no sandbox settings, so the user manager's partial application does not arise |
| (c) bwrap in a system unit | as (a) | as (a): root | as (a) and (b) |
| (a′) a socket-activated template, installed at deploy (§0.5) | nothing at run time. The operator installs two unit files as root, and the node connects to a socket its user owns (mode 0600) | running that template's one fixed program in its fixed sandbox, and nothing else. Another user's connect was refused (EACCES) | unprivileged user namespaces off: still cages (run 6). `user.max_user_namespaces=0`: not run, though the full system unit refused there. A missing socket or unit: not run |
| (a″) a fixed template under a start-only grant (§0.5) | a polkit rule: this user, the template's instance names, verb `start` | starting that template's fixed program. A transient unit under its name, `set-property`, `stop` and `set-environment` were each refused | as (a) |

On item 2, the grant:
- The node needs no grant for the user manager, for bwrap alone or in a user scope, or for the socket-activated
  template. None of these widens what code in the node's process can do.
- The start-only grant adds one fixed program.
- A transient system unit per invocation needs a grant that is root. Under the trusted-code limit (`SECURITY.md`) it
  would be root for every installed edition. That is the WO's flag-and-stop condition, and it rules out (a) and (c)
  in the shape the WO first names.

### 0.5 Units installed at deploy (runs 5 and 6)

This is the service manager's sandbox without a run-time grant. The program and the settings are fixed in unit files
that the operator installs as root at deploy; the node only triggers them.

**(a′) Socket activation.** The setup:
- a `.socket` unit: `ListenStream` on a path under `/run`, `Accept=yes`, `SocketUser` the node's user,
  `SocketMode=0600`;
- a template service with the full set of §0.2, `StandardInput=socket` and `StandardOutput=socket`, and one fixed
  `ExecStart`.

Each connection the node makes is one instance. The child took its input from the stream's first line and wrote its
record back on the stream. Measured:
- **Its reach is the full system unit's:** every class in §0.2 blocked, the limits read back from inside (256 MiB, swap
  0, 64 tasks), and its own network, mount and user namespaces.
- **Signals depend on the uid and pid settings:**
  - with `User=` the node's user, it still signalled a process of that user;
  - with `DynamicUser=yes` it ran as a uid of its own, and the signal failed (EPERM);
  - with `DynamicUser=yes` and `PrivatePIDs=yes` it had its own pid namespace as well, and the signal failed (ESRCH).
- Another user's connect was refused (EACCES).
- **Its lifetime is not the node's.**
  - A child that read end-of-file exited, and its instance ended.
  - A child that ignores the hang-up kept running after the node closed its connection (run 6), and its instance
    stayed active. Only `RuntimeMaxSec` (60 s there, not waited out) or a stop ends it.
- **Cost:** `/usr/bin/true` through the socket took 47 ms median, 49 at the 90th percentile, with `DynamicUser` and
  without `PrivatePIDs` (run 6). A whole child record took about 100 ms.

**(a″) A start-only grant.** The setup is a fixed template service, with one fixed `ExecStart` and a small sandbox. A
polkit rule admits `manage-units` for this user, for that template's instance names, for verb `start` only. Measured as
the node's user:
- `systemctl start` of an instance worked;
- a transient unit named as an instance of the template was refused, with or without `User=root`: the name already has
  a fragment file;
- `set-property --runtime`, `stop` and `set-environment` were each refused.

So this grant reached that template's fixed program, and none of the other routes tried. Routes not tried one by one:
- a drop-in, `daemon-reload`, or `link`: these need write access to unit directories this user lacks;
- other polkit actions.

### 0.6 Cost per invocation

`/usr/bin/true` under each, ten runs, median and 90th percentile in milliseconds. Each run had its own runner, and the
same cell differs between runs by up to two times.

| Mechanism | run 3 | run 4 | run 5 | run 6 |
|---|---|---|---|---|
| uncaged | 4 / 4 | 3 / 3 | 4 / 8 | 4 / 4 |
| (a) system unit, no settings | 30 / 31 | 20 / 23 | 27 / 28 | 29 / 33 |
| (a) system unit, full | 73 / 81 | 39 / 47 | 65 / 74 | 67 / 101 |
| (a) user manager, full | 49 / 51 | 31 / 36 | 42 / 46 | 45 / 51 |
| (b) bwrap, no filter | 6 / 7 | 3 / 4 | 6 / 6 | 6 / 7 |
| (c) bwrap in a system unit | 57 / 62 | 30 / 37 | 52 / 59 | 53 / 55 |
| (b+) bwrap in a user scope, no filter | not run | 8 / 16 | 15 / 16 | 14 / 17 |
| (b+) bwrap + filter in a user scope | not run | not run | not run | 15 / 21 |
| (a′) socket template, `DynamicUser` | not run | not run | not run | 47 / 49 |

### 0.7 A long-lived child (item 3, for `-3005`)

| Property | (a) system unit, full | (b) bwrap, no filter | (b+) bwrap in a user scope | (a′) socket template |
|---|---|---|---|---|
| serialized lines in and out | 3 of 3 echoed over its pipes, about 100 ms in all | 3 of 3, about 40 ms | 3 of 3 (run 4, no filter) | the stream carries them both ways (the child's record) |
| the launcher dies | **the child keeps running**: its lifetime is the unit's | the child dies (`--die-with-parent`) | the child dies (run 4, no filter) | **a child that ignores the hang-up keeps running** |
| a time limit | `RuntimeMaxSec=2` ended it at 2.1 to 2.2 s | none in the tool | `RuntimeMaxSec=2` ended it at 2.1 s, and with the filter at 2.2 s | `RuntimeMaxSec` set, not exercised |
| restart | `Restart=on-failure` restarted it 3 times in 3.5 s | none in the tool | none: a scope is not restarted | per connection; not measured |
| memory and tasks | killed over `MemoryMax`; EAGAIN past `TasksMax` | none: 512 MiB held, 100 processes kept | killed over `MemoryMax`; EAGAIN past `TasksMax`, with the filter too (run 6) | limits read back from inside; not exercised |

So for `-3005`:
- bwrap in a user scope gives a child that dies with the node and is bounded in memory, tasks and time. The node owns
  restarts.
- A unit, transient or socket-activated, gives a child whose lifetime the node must end itself.

### 0.8 Not measured, and why

- **The kernel's interfaces directly, from Node.** Node has no binding for `unshare(2)`, `clone3` namespace flags,
  `seccomp(2)` or Landlock, so this needs a native addon or a helper program. The scope fence rules out a new runtime
  dependency, so neither was built. Landlock was not tried for the same reason.
- **Unix datagram sockets** (the journal's native socket, `/dev/log`). Node cannot open `unix_dgram` (measured in
  `-3000` §0.3), so the child could not try them. That the cages hiding `/run` and `/dev` hide them as files is
  inferred, not measured.
- **`clone` with namespace flags from inside.** The filter fails `unshare` and `setns` but does not inspect `clone`'s
  flags, and only `unshare(2)` was tried.
- **The (a′) cells left open:** a missing socket or unit, `user.max_user_namespaces=0`, its restart, and its limits
  exercised rather than read back.
- **AppArmor's rules for bwrap itself:** only the profile's presence was read; the rules were not audited.
- **polkit's own log of a rule.** `polkit.log` lines never reached the journal in runs 2 and 3, so what a rule sees was
  measured by behaviour instead (§0.4).
- **The disposable P3 host:** not provided. Every number above is from the CI runner.

### 0.9 The architecture's open question, answered

*Whether a per-process egress cage on Linux is achievable with the service manager's sandboxing alone, or needs a
namespace tool* (architecture §2).

**The service manager's sandboxing alone achieves it, but not from a non-root node on demand.** It works:
- as a socket-activated template installed at deploy (a′);
- or as a transient system unit under a grant that is root.

The user manager's own sandboxing does not achieve it on this host class: it fails open.

**A namespace tool achieves it unprivileged** (b+), on hosts that allow unprivileged user namespaces, and only those.

### 0.10 Recommendation

**(b+): bwrap with a fixed seccomp filter, inside a transient scope of the node's own user manager.** The scope carries
the memory, task and time limits. The settings are fixed in code. bwrap is a host program the node checks as the
systemd binding checks its programs, and the fixture refuses when either part is missing.

**Its host limit first:** on a host with unprivileged user namespaces off, bwrap refuses. The fixture then fails
closed, and there is no cage of this kind there.

Why (b+) over the rest:
- It fits part B as the WO writes it: settings in code, no unit file, no deploy step.
- It blocked every egress class and every file-system, process and privilege reach measured, on the distribution's
  default settings.
- It needs no grant, so the trusted-code limit does not turn it into root.
- Its child dies with the node.
- It costs about 15 ms with its filter.

What it does not give:
- systemd's settings beyond what bwrap and the filter cover;
- a restart: the node owns that;
- a uid of the child's own. The child keeps the node's uid, though in its own pid and user namespaces it did not reach
  the node's processes (measured).

What part B would still need:
- **The filter's source.** The probe built it with libseccomp's Python binding at run time, which part B cannot depend
  on. Part B needs either the compiled program carried as reviewed bytes, one per architecture, or a small BPF builder
  in code. Either is security-critical code.
- **The host's parts:** a lingering user manager and bubblewrap. Installing them is `-3001`'s step.

**The measured alternative, (a′): a socket-activated template with `DynamicUser` and `PrivatePIDs`.** Over (b+) it
gives:
- no namespace tool, and no filter of ours: systemd's maintained system call groups;
- a uid of the child's own and a pid namespace of its own;
- a cage on hosts with unprivileged user namespaces off (measured), so it suits hardened hosts.

Its costs:
- two unit files installed as root at deploy, with the program fixed there rather than in code;
- a child whose lifetime the node must end;
- about 47 ms per invocation.

The scope fence puts unit files in `-3001`, so this needs the gate to amend the fence.

**Ruled out by measurement:**
- (a) and (c) as a transient system unit per invocation: their grant is root;
- the user manager's own sandboxing as the cage: it fails open under AppArmor's restriction;
- a scope's sandboxing: refused;
- util-linux `unshare`: not a sandbox.

(a″), the start-only grant on a fixed template, is a narrower form of (a′) that needs a polkit rule. It offers nothing
(a′) lacks, so it is not recommended.

### 0.11 The question for the gate

**Which mechanism does part B build?**
- **(b+)** bwrap with a fixed seccomp filter, in a scope of the user manager. This rules bubblewrap a checked host
  program, and rules how the filter is carried (reviewed bytes per architecture, or a builder in code). Hosts with
  unprivileged user namespaces off get no cage: the fixture refuses.
- **(a′)** a socket-activated template with `DynamicUser` and `PrivatePIDs`. This amends the scope fence so that part B
  ships the two unit files as the fixture's (CI installs them; deploy stays `-3001`'s), and accepts a child whose
  lifetime the node must end.

Until the gate rules, part B is not started.

### 0.12 The gate's ruling, and the scope amendment

The operator ruled (a′), as relayed to the builder word for word: "The choice on the reference server was to do the
system D, yours and the architect suggestion. I agree with that." It answered §0.11's question. **The work order is
widened** so that part B ships the two unit files as the fixture's own (`packages/host-linux/cage/`); CI installs
them on its runner, and deploy stays `-3001`'s. The work order's text is amended in a later docs PR.

Part B was built as the ruling set it out:
- a `.socket` unit (`ListenStream` under `/run`, `Accept=yes`, `SocketMode=0600`, and `SocketUser` the node's user,
  the one per-host value, as an install drop-in);
- a template service with §0.2's full set, `DynamicUser=yes`, `PrivatePIDs=yes`, `MemoryMax`, `TasksMax`, a short
  `RuntimeMaxSec`, one fixed `ExecStart`, and `StandardInput`/`StandardOutput` the socket.

The node holds no grant and no polkit rule: it only connects. Settings never come from a caller.

### 0.13 Part B: what CI's runner measured, the adversarial pass, the change review, and the reduction pass

Measured in the `cage` job on CI's runner (systemd 259.9), never on a build host. Runs 51763413765 and 51763892964 are
the first two heads; run 51765866843 is the head with the fixes below (`cage` green).

**What the cage holds**

- **Every reach is blocked through the cage, and with the cage off the same program reaches each one.** The evidence
  is the host's:
  - every listener counts what reaches it (TCP over IPv4 and IPv6, UDP, a Unix path socket, an abstract socket, and
    sockets planted under `/var/lib` and in `/dev/shm`): zero through the cage, more than zero with it off;
  - the files are planted outside the directories the unit hides by name (`/etc`, `/usr/local`, `/boot`, `/var/lib`,
    `/opt`, `/dev/shm`);
  - writes are checked on the host;
  - a timeout is never taken as a block.
- **Bounded lifetime.** A run that ignores its hang-up, its termination and its own session, and leaves a grandchild
  in a session of its own, was gone 10,093 ms after it started (`RuntimeMaxSec=10`, `KillSignal=SIGKILL`). With the
  cage off it outlived the bound. The run's cgroup read 256 MiB of memory, swap 0 and 64 tasks.
- systemd 259 names an `Accept=yes` Unix instance `<n>-<cookie>-<pid>_<pidfd id>-<uid>`.

**The unit's own deletion rows.** Each directive was deleted from a copy of the shipped service on the runner.

- **It alone holds something:**
  - `PrivateNetwork`: abstract sockets.
  - `RestrictAddressFamilies`: inet sockets.
  - `TemporaryFileSystem=/run …`: the system bus.
  - The new `TemporaryFileSystem=/etc …` line: the planted reads and the `/dev/shm` write.
  - `PrivatePIDs`, `PrivateUsers`, `PrivateIPC` and `DynamicUser`: each shows in the read-back.
  - `MemoryMax`, `MemorySwapMax` and `TasksMax`: the cgroup read `max`, `max` and 17436.
  - `RuntimeMaxSec` and `KillSignal=SIGKILL`: the run outlives the bound.
- **A layer, measured, not a sole holder** (`exempt.json`):
  - `PrivateTmp`, `ProtectHome` and `ProtectSystem`: `DynamicUser` implies them. (Corrected in §0.14, R1-2: the
    explicit `PrivateTmp=yes` was weaker than what `DynamicUser` implies, not a layer.)
  - `IPAddressDeny` backs `PrivateNetwork` and `RestrictAddressFamilies`.
  - The privilege set backs itself.
  - The service-manager attempt (`systemctl` as the dynamic user) fails with `/run` visible too. The system bus line
    holds that class.

**Adversarial pass and change review**

Part B stopped once on these findings, under the ruling's rule that a new Critical or High stops the work. The two
reviews disagreed on severity: the adversarial subagent said High and the change review said Medium. The skill's
second check settled F1 at Medium (a primitive: not exploitable while the program is the fixed, byte-checked one)
and F2 at Low, so the stop rule did not apply and the fixes went in, in scope.

- **F1, the file system is a deny-list. Medium, partly fixed.**
  - Fixed: `/etc`, `/var`, `/opt`, `/usr/local`, `/boot`, `/dev/shm` and `/dev/mqueue` are now emptied, with the
    fixture's own directory bound back read-only.
  - **Still open:** a top-level directory the unit does not name stays readable. On the runner that is
    `/imagegeneration` and `/snap`; `/sys` is read-only but visible.
  - The full fix is an allow-list root (`TemporaryFileSystem=/` with read-only binds of `/usr` and the links into
    it). It was not tried in this WO, because a failed start breaks every class at once. Part A's §0.3 line "every
    file outside the root" was measured only in hidden directories, so it was overstated.
- **F2, the verdicts were the program's word. Low, fixed for the test.**
  - The listeners now count on the host, a timeout is never a block, and the files are planted on the host.
  - The client checks the read-back's types.
  - The read-back is still the program's word: a check for a unit that did not take effect, not proof against a
    hostile program (README).
- **F3, `/dev/shm` and `/dev/mqueue` were shared with the host. Medium, fixed and measured.**
- **Medium hardening applied:**
  - `LimitCORE=0` (corrected in §0.14, R1-15: it does not stop a core pattern that pipes, measured);
  - `StandardError=null` (no write channel into the host journal);
  - `ProtectControlGroups=private`;
  - the client now refuses when `NeedDaemonReload` is not `no`, and when the interpreter, the program or their
    directory is a link, another owner's, or writable by others.
- **Not done, backlog for the gate:**
  - a size cap on the private `/tmp`;
  - `CPUQuota`;
  - `CollectMode`;
  - a second `SystemCallFilter` line against `@keyring`, `io_uring` and `userfaultfd` (not measured);
  - the allow-list root above.

**Reduction pass (sized to the diff)**

- Removed the program's `readback` request, which nothing sent.
- Removed an alias of the test's work directory.
- Kept the service-manager attempt: it is red-proofed (reached with the cage off) even though no directive alone
  holds it.
- Nothing else in the diff duplicates a control: each client check has its own row, and each unit directive has a
  row or a measured layer.

### 0.14 Part B fix round R1: what changed, what CI's runner measured, the reviews, and the reduction pass

The external red team at the parked head found one High and six Medium, plus Lows; with this WO's open F1 they make
R1-1 to R1-16. All of them were measured in the `cage` job on CI's runner (systemd 259.9, kernel 7.0, x86-64), never
on a build host. One commit per group; the allow-list root has its own commit. Runs, by head:

| Run | Head | `cage` |
|---|---|---|
| 51778604993 | group 1 | failed: the fill test expected a frame from a run `MemoryMax` had killed |
| 51779018399 | group 1, measured fix | green |
| 51779356838 | group 2 | green |
| 51781128438 | group 3, and a temporary measurement of root candidates | green |
| 51784283196 | group 4, the allow-list root | failed: a pseudo-terminal opened, and the root check refused two mount points |
| 51786136518 | group 5, and the group 4 fix | failed: `/sys/devices` readable under the root |
| 51786707179 | the change review's fixes, and a temporary measurement of `/sys` | failed (the same), the three ways measured |
| 51787851832 | the adversarial pass's fixes, and the `/sys` fix | green |

The round's last head and run are in the PR's description.

**Group 1: unit changes**

- **R1-1 (High): io_uring opens socket families the address-family filter does not see.**
  - Changed: a second line, `SystemCallFilter=~io_uring_setup io_uring_enter io_uring_register @keyring
    userfaultfd`. Node starts and runs under it.
  - The probe is a small C helper built in the job (`test/cage/probe.c`). Caged: `io_uring_setup` gives EPERM.
    Open: an io_uring socket op yields an inet socket and a vsock socket.
  - The runner has vsock loopback. The host listens on vsock. The caged run's plain and io_uring connects are
    refused, and the host's listener counts nothing; with the cage off it counts the connection.
  - Row `io-uring-filter`: with the line deleted, the io_uring classes, the keyring and `userfaultfd` come through.
- **R1-2 (Medium): an explicit `PrivateTmp=yes` weakened what `DynamicUser` implies.**
  - Changed: `PrivateTmp=disconnected`.
  - Caged: a 1 GiB fill of `/tmp` and `/var/tmp` moved the host's free space by 24–28 KiB. The run was charged
    256 MiB, its `MemoryMax`, and was killed before its frame.
  - With the cage off, and with the line set back to `yes` (row `private-tmp-disconnected`): 1 GiB dropped on each.
  - §0.13's "a layer `DynamicUser` implies" was wrong for this line; corrected there.
- **R1-3: the cgroup file system was writable.** Changed: `ProtectControlGroups=strict`. Caged it is mounted
  read-only. Row `cgroup-strict`: the run gets the host's cgroup namespace and a writable mount.
- **R1-4: failed instances stayed loaded.** Changed: `CollectMode=inactive-or-failed`. After the hold and the
  timeout no instance is loaded. Row `collect-mode`: the failed instance stays `loaded failed failed`.
- **R1-5: CPU.**
  - Changed: `CPUWeight=20` and `CPUQuota=50%`. A busy loop used 0.50 CPU-seconds a second caged and 1.00 open.
  - Rows: `cpu-quota` (1.00 with the line deleted) and `cpu-weight` (`cpu.weight` 100 with it deleted).
  - The unit and README say a completion frame does not mean the run ended.
- **R1-6: pseudo-terminals.**
  - Measured: open, a run took the host's count from 0 to 100; caged, none.
  - In groups 1–3 that was `InaccessiblePaths=/dev/ptmx /dev/pts`. Under the allow-list root that line did not hold
    (run 51784283196), so it was replaced by `DevicePolicy=strict` with the null, zero, full and random devices
    allowed. The open now gives EPERM.
  - Row `device-policy`: with the line deleted, a pseudo-terminal opens.

**Group 2: the directive set cannot silently shrink**

- **R1-7 (Medium): directives could be deleted with CI green.**
  - Changed: `cage.test.ts` pins every directive line of both units, by section, so a change is a visible test
    change.
  - New classes only the system-call filter denies: `ptrace`, `add_key` and `userfaultfd` give EPERM caged and are
    reached open. `bpf`, `perf_event_open` and `mount` give EPERM caged; open they give EINVAL, EACCES and EPERM, so
    they are recorded and not red-proofed. Row `syscall-filter`: ptrace comes through.
  - Row `restrict-namespaces`: a new user namespace comes through. The namespace class is now made by the probe, not
    by util-linux.
  - The old privilege class was blocked for the wrong reason. It is replaced by a root-owned set-uid copy of the
    probe that reports its euid. Caged: the euid is the run's. Open, and with `DynamicUser` deleted: 0.
  - Every class has an expected reason set. A block for any other reason, a timeout included, fails.
- **The exemption's reason was rewritten.** Every line is pinned. The layers are measured:
  - `ProtectHome` and `ProtectSystem` under the allow-list root;
  - `IPAddressDeny`;
  - the privilege set.
  The rest of the kernel-facing set is pinned, not measured one by one.

**Group 3: the client and `ExecStart`**

- **R1-8 (Medium): the service manager's environment entered the cage.**
  - Changed: `ExecStart=/usr/bin/env -i …`, and `env`'s path is in the trust walk. The job plants a canary and
    `NODE_OPTIONS` with `set-environment`.
  - Every caged run reported no environment names. The open run saw both, and the manager's own.
- **R1-9 (Medium): limits the host does not enforce.** The client refuses without the memory, pids or cpu controller
  (CAGE-7, row `controllers-judged`). From the adversarial pass, it also refuses a host that does not account swap.
- **R1-10: the socket was not tied to its unit.** The client requires the socket unit to be active and listening on
  the one path, with `Accept=yes` (CAGE-8, row `socket-unit-judged`). From the adversarial pass, exactly one socket
  must listen on the path. On CI an impostor unit is refused in both orders:
  - started after the cage's socket is stopped: "not active and listening";
  - started while the cage's socket listens: "2 sockets listen".
- **R1-11: hostile text in refusals.**
  - The read-back is matched against strict patterns before any message, and a non-match is never echoed (row
    `readback-judged`).
  - All seven namespaces are judged. The unit gives the run its own UTS and cgroup namespaces, measured.
  - Values from `systemctl` are quoted and cut.
  - Every refusal is capped at 4096 characters (row `refusal-capped`).
- **R1-12: the real test.**
  - The host-socket attempts have no deadline: tried equals the list.
  - Each pid seen while held must be gone.
  - Refusals are measured on the real service manager, each before and after `daemon-reload`, then undone: a
    template drop-in in `/run`, one for every service in `/etc`, and a runtime property.
  - `set-property` refuses a template and took the `@preflight` instance. The client looks at that instance, so the
    case shows a property set there, not on a run's instance. From the adversarial pass, a drop-in in the template's
    control directory is measured too.
  - The caged half runs first with AppArmor's user-namespace restriction as the runner has it, then with it off.
- **R1-13: interpreter and path trust.**
  - The installed interpreter's digest must equal the running one's (CAGE-10, row `interpreter-judged`).
  - Every path the kernel walks is checked: to the socket's directory, the units, `env`, the interpreter, the
    program, the probe, the root and `systemctl`. Each directory and each link must be root's and not writable by
    group or others, and links are followed as the kernel follows them (CAGE-9; rows `trust-judged` and
    `links-followed`).
  - On the runner `/usr/bin/env` is a link into another tree, and the walk covers that tree.

**Group 4: the allow-list root (R1-14, Medium, was F1)**

- Measured first:
  - `TemporaryFileSystem=/:ro` had no effect on systemd 259: both candidates saw the host's whole tree (run
    51781128438).
  - `RootDirectory=` on an empty root-owned skeleton worked. It is shipped with `MountAPIVFS=yes`, `BindLogSockets=no`,
    the read-only binds of `/usr` and its links, and `/usr/local`, `/run`, `/var` and the shared memory emptied.
- The CI job plants a canary directory at the host's top level, with a file, a listening socket and a FIFO with its
  reader open. Caged, none is reached, and no byte reaches the FIFO. Open, all three are.
- The run's root entries are asserted against an exact list, and its `/etc`, `/home` and `/tmp` must be empty.
- The client refuses a skeleton holding anything but readable root-owned directories (CAGE-11, rows `root-judged` and
  `root-listed`). The CI job creates the skeleton's `root` at 0755.
- Rows, under the root:
  - `root-directory`: with the line deleted, the canary's file, socket and FIFO come through;
  - `local-hidden`: the planted read, the write and the huge-page file system come through;
  - `log-sockets`: the journal's stream socket is reachable;
  - `sys-hidden`.
- Two path-hiding lines stopped holding under the root, so path-hiding is not to be trusted there:
  - `/dev/ptmx`, replaced by the device policy (R1-6);
  - the `/sys` subtrees: readable with `InaccessiblePaths=`, with or without its `-` prefix, and with the API file
    systems off (run 51786707179). Read-only empty file systems over them hold, and are shipped. `/sys` keeps only
    its file systems' view.
- For `-3005`, not fixed here:
  - mounts the host makes after a unit starts propagate into it;
  - a long-lived child cannot use `RuntimeMaxSec=10`, so its lifetime bound needs a design of its own.

**Group 5: two architect rulings, made for the operator to confirm or reverse**

The held brief and its commit called them rulings without saying whose. They are the architect's, and the operator has
not yet confirmed them.

- **R1-15 (Medium): core dumps.** The client refuses a core pattern that pipes (CAGE-12, row `core-pattern-judged`).
  - The runner's pattern pipes to the system's coredump helper. The test sets a pattern that pipes to a counting
    helper. The client refuses first. A crash sent straight to the socket then reaches the host's helper once,
    measured. The pattern is then set to a plain file.
  - From the change review, the client also refuses the kernel's socket form (`@`). That form is not measured here.
  - A file-template pattern is an install requirement for `-3001` (README).
  - §0.13's `LimitCORE=0` claim is corrected there.
- **R1-16: architecture.** The client refuses anything but x86-64 (CAGE-13, row `arch-judged`); the README says so.
- **Decision needed: two more host requirements of the same kind.** The reviews led to two: systemd 259 or later
  (CAGE-14, row `systemd-judged`) and swap accounting. Each narrows which hosts the cage accepts and fails closed.
  They are built, and flagged for the same confirmation.

**Change review** (the security-audit skill, one read-only reviewer, at the group 5 head). In the skill's terms:
1 finding (0 blocking), 2 hardening, 3 threat-model updates.

- **Finding (Medium, medium confidence): the core-pattern check refused only the pipe form.** Fixed with the `@` case.
- **Hardening, both applied:**
  - check the systemd release on the host's side (CAGE-14);
  - refuse a root the node cannot list (row `root-listed`).
- **Threat-model updates, carried for the architect:**
  - the core-pattern requirement reads "a plain file template";
  - the probe helper is a file the cage depends on, checked for owner but not for bytes;
  - the set-uid copy of the probe is CI-only and must never be part of what `-3001` installs.
- **Dropped by the reviewer, recorded:**
  - the architecture check reads Node's build, not the kernel's;
  - the README's list of refusals was out of date, now rewritten;
  - the controllers check reads availability at the root, not enablement at the unit.

**Adversarial pass** (the adversarial subagent, at the group 5 head, before the `/sys` fix; its report also describes a
line the group 4 fix had removed, so parts of it read an earlier state)

- **Fixed:**
  - **The set-uid root copy of the probe ran every op as root, path-taking ones included.** Medium: a local root
    primitive on any host that copied the job's recipe, though not on the runner, whose user already has root. Rated
    High "if the recipe were reused". Now the copy answers its euid only, and CI asserts it refuses the rest.
  - **The same core-pattern gap as the change review.** Medium-high here, Medium there. Both severities are given,
    not averaged.
  - **The host's huge-page file system was bound into each run.** It is emptied now and has a class; row
    `local-hidden` measures it. The pool itself is outside `MemoryMax`: no reserved huge pages is an install
    requirement for `-3001`, not checked, and **not fixed** here.
  - **A second socket could take over the path.** Fixed by the listener count (R1-10).
  - **The runtime-property case passed on the decoy instance.** It is now described as what it is, and the template's
    control directory is measured too (R1-12).
  - **Swap accounting was not checked.** Fixed (R1-9).
  - **The vsock classes could silently not run.** They must now run on CI.
  - **A misspelt class in a row would measure nothing.** That now fails.
  - **Some preflight errors escaped as raw text.** Each becomes a bounded refusal naming its code (row
    `errors-bounded`).
  - **The cgroup class's name claimed a write.** It now names a writable mount.
- **Backlog for the gate:**
  - writable directories under `/usr` the run could reach;
  - module autoload through an unknown binary format;
  - pinning the runner image.
- **Reviewed at an earlier head.** Neither review saw the device policy, the `/sys` mounts, the huge-page line, CAGE-14,
  the bounded-error wrapper or the listener count. Those are measured and have rows, but no independent reviewer has
  read them.

No reviewer rated a finding High outright, and the change review's blocking threshold was not met, so the stop rule
did not apply. Whether it should have, for the set-uid finding's conditional High, is the operator's to see.

**Rows added this round.**
- Client: `controllers-judged`, `socket-unit-judged`, `trust-judged`, `links-followed`, `interpreter-judged`,
  `root-judged`, `root-listed`, `core-pattern-judged`, `arch-judged`, `systemd-judged`, `errors-bounded`,
  `refusal-capped`. All 18 client rows fail by assertion under their stubs.
- Directive rows on CI: `io-uring-filter`, `private-tmp-disconnected`, `cgroup-strict`, `collect-mode`, `cpu-weight`,
  `cpu-quota`, `device-policy`, `syscall-filter`, `restrict-namespaces`, `root-directory`, `local-hidden`,
  `log-sockets`, `sys-hidden`.

**Reduction pass (diff): 0 net · 1 duplicate removed · 0 dead paths removed · 0 protected kept · 2 findings below**

- Removed: the set-uid probe's path, written in the test as well as the program; the test now imports it. The
  round's other removals were made as it went: the old privilege class, two path-hiding lines that did not hold, and
  the temporary measurement steps.
- **Finding 1:** the run's root is named in the unit and in the client. The pin keeps the unit's line visible, but
  nothing ties the two together.
- **Finding 2:** the runtime-property case and the control-directory case overlap. Both are kept, because they take
  different paths into the service manager.

### 0.15 Part B fix round R2: what changed, what CI's runner measured, the reviews, and the reduction pass

The external re-test of R1 found no Critical and no High: one Medium, some Lows and some Info items, numbered R2-1 to
R2-11 here. Everything was measured in the `cage` job on CI's runner (systemd 259.9, kernel 7.0, x86-64), never on
a build host. Runs, by head:

| Run | Head | `cage` |
|---|---|---|
| 51799181372 | the round's first commit, and a temporary measurement of `/sys/fs` | failed: the service manager's reason, and two rows (below) |
| 51800814834 | the measured fix, and a temporary measurement of bpffs | failed before any test: the facts step could not list the host's bpffs as the runner's user |
| 51801883135 | the change review's fix | green |
| 51804009440 | the adversarial pass's fixes | failed: two rows' planted files sat in the wrong directory, and the open run had none to reach |
| 51805823203 | `/sys/fs` emptied whole, the static group | failed: with `/sys/fs` empty, a unit without `ProtectControlGroups=` does not start, so its two rows now delete both |
| 51807471546 | the close-out | green; the Windows `test` job failed from the round's first commit on: the pin's swap check assumed LF line ends, now normalized |
| 51811290716 | the line-end fix | green, every job |

The round's last head and run are in the PR's description.

- **R2-1 (Medium): huge pages need no file system.** A run can map them with `MAP_HUGETLB`.
  - Changed: preflight refuses a host where any size's `nr_hugepages` or `nr_overcommit_hugepages` is not 0
    (CAGE-15, pure judge, row `hugepages-judged`). The README's wording is corrected.
  - Measured:
    - With `vm.nr_overcommit_hugepages=256`, the client refused, naming it.
    - Straight to the socket, untouched, a 512 MiB mapping under the run's 256 MiB limit succeeded. The host's
      surplus pages went from 0 to 256 and its available memory fell by about 516 MiB, while the run was charged at
      most 34 MB.
    - Touched, the run was charged (at most 134 MB) and got SIGBUS. That charge depends on the cgroup mount's
      `memory_hugetlb_accounting` option, which the runner has.
    - The knob is set back to 0 in the test and in an `always()` step.
- **R2-2: the pin kept no order.**
  - Changed: the pin lists the unit's lines in file order. With the two `SystemCallFilter=` lines swapped, the pin
    fails (hermetic test). The unit says order matters, above the pair and in its header.
- **R2-3: the run's `memory.pressure`.**
  - Changed: `MemoryPressureWatch=no`. The cgroup class reads the mount flags from the last stacked mountinfo line.
    A class opens every file under `/sys/fs/cgroup` for writing, counting what it tried; a walk that tried nothing
    answers a reason no class expects.
  - Measured:
    - Caged: nothing opens. Open: files open.
    - With the line deleted, the file is the run's uid's and the read-only view gives EROFS: the line is a second
      layer (row `memory-pressure`, stays).
    - With it and `ProtectControlGroups=strict` deleted, a file opens (row `pressure-both`).
    - With only the latter deleted, nothing opens (row `cgroup-strict`, stays).
    - Under the empty `/sys/fs` (R2-5) a unit without `ProtectControlGroups=` does not start
      (`226/NAMESPACE`, no `/sys/fs/cgroup`): it fails closed. Both rows that delete it delete the empty `/sys/fs`
      too.
- **R2-4: a second layer for pseudo-terminals.**
  - Changed: `TemporaryFileSystem=/dev/pts:ro`.
  - Measured:
    - Caged: EPERM.
    - With the device policy deleted: ENODEV, from the emptied `/dev/pts` (row `device-policy`, that reason only).
    - With the new line deleted: EPERM (row `pts-hidden`).
    - With both deleted, one opens (row `pty-both`).
- **R2-5: the host's mounts under `/sys/fs`** (bpffs, pstore, the FUSE control file system; the runner has no
  selinuxfs).
  - Measured, with temporary variants:
    - A path the host lacks stops the unit (`226/NAMESPACE`).
    - A `-` before a path of `TemporaryFileSystem=` makes systemd ignore the whole line, with a warning.
    - `InaccessiblePaths=` with `-` changed nothing.
    - An empty file system per mount held for pstore and FUSE but not for bpffs. Making bpffs's path inaccessible
      changed nothing, and a private bpffs did not start.
    - `TemporaryFileSystem=/sys/fs:ro` held: no bpffs, pstore or FUSE control file system, and the cgroup view came
      back read-only.
  - Changed: that one line. It also hides the host's per-file-system entries under `/sys/fs`. The run's mounts under
    `/sys` are asserted against an exact list. A class lists `/sys/fs` (only `cgroup`), and row `sys-fs-hidden`
    deletes the line.
  - Superseded within the round: a per-mount line and a host check (CAGE-18) that refused other mounts under
    `/sys/fs`, and a bpffs that was not root's alone. Both are removed with their row and stub.
- **R2-6: the dynamic uid is shared by concurrent runs.**
  - Changed:
    - The unit comment and the README say "a uid not the node's, shared by concurrent runs".
    - Preflight refuses a static account or group of the dynamic user's name (CAGE-16, pure judge, row
      `account-judged`). An entry passes only as systemd's own: an id in the dynamic range and, for the account,
      the name `Dynamic User`.
  - Measured:
    - Two runs held at once ran as two instances with one uid, 63107, neither root nor the node's. `getent` showed
      systemd's dynamic entry.
    - A static account (uid 999) and a static group were each refused, before and after a reload.
  - For `-3005`: a uid of its own per run needs its own design. Without `User=`, systemd names the dynamic user for
    the unit.
- **R2-7: `socketpair(2)` is not filtered by the address-family list.** No unit fix: Node needs it to start a child.
  - Measured:
    - A run tried inet, vsock and TIPC pairs. The inet and vsock pairs gave EOPNOTSUPP.
    - With the `tipc` module unloaded first, the TIPC pair gave EAFNOSUPPORT. Neither the caged run nor the run with
      the cage off loaded the module, so whether a run can make the host load one is not measured here.
    - With the module loaded, a run got a working TIPC pair, in its own network namespace with no bearer.
  - The README states this as a limit.
  - The mitigations:
    - For `-3001`: block unused protocol modules at install.
    - For `-3005`: deny `socketpair` when the child spawns nothing.
  - **Decision needed:** should the client refuse a host where `tipc` is loaded or loadable? R2-7 asked for no fix,
    so this round adds none.
- **R2-8: rows that claimed more than they proved.**
  - `sys-hidden` reaches one class per `/sys` subtree. The runner's `/sys/hypervisor` is empty on the host, so it
    has nothing to red-proof.
  - The emptied paths have one row each:
    - `usr-local-hidden`, `shm-hidden` and `hugepages-hidden` reach.
    - `/dev/mqueue`: with its line deleted, the run still sees no queue of the host's (stays), and with
      `PrivateIPC=yes` deleted too it sees the host's (row `mqueue-both`).
    - `/var`: a root whose own `var/` holds a planted file. With the line deleted, the run reads it (row
      `var-emptied`).
    - `/run`: the same with `run/`. With the line deleted the file stays hidden: the API file systems that
      `RootDirectory=` brings already make `/run` an empty tmpfs. The unit says the line is a second layer (row
      `run-emptied`, stays). Whether the line would hold alone is not measured: no row deletes both. A row with a
      root of its own fails if no planted file is there.
  - The run's `/run` and `/var` are asserted to hold exactly what systemd puts there.
  - `service_manager` now matches the cage's reason: with `/run` empty, `systemctl` stops at "not booted", before
    any bus.
- **R2-9 (Info): CAGE-10** hashes `/proc/self/exe`, not a path it resolves.
- **R2-10 (Info): the probe helper.**
  - It is out of preflight. The real test checks it is root's, mode 0755, before installing its set-uid copy.
  - Preflight refuses a host where that copy exists (CAGE-17, pure judge, row `ci-only-judged`). The test measures
    the refusal with the copy installed, and an `always()` step removes it.
- **R2-11 (Info): sizing, for `-3001` and `-3005`.** The unit sets no total across runs and no I/O limit: eight runs at
  once may use eight times its memory and CPU. A slice with its own limits is theirs. No change here.

**Change review** (one read-only reviewer, of the round's diff as it stood at the second temporary measurement)

- No Critical or High.
- One Low, **fixed and then superseded**: the host check counted the host's bpffs as covered without looking at it.
  `/sys/fs` is now empty, so bpffs is no longer in view.
- **Hardening, recorded:**
  - The client no longer checks the probe helper. The real test does, since it never ships.
  - The `/sys/fs` check read the client's own mount view (moot now).
- **Threat-model updates, for the gate:**
  - The per-file-system entries under `/sys/fs` were in view. That is fixed now, by the empty `/sys/fs`.
  - Per-uid kernel quotas are shared across runs (R2-6).
  - `socketpair` can reach a protocol module's code (R2-7).
  - The memory bound depends on a host check for huge pages (R2-1).

**Adversarial pass** (the adversarial subagent, at the change review's fix)

- No Critical or High.
- **Medium, measured and documented:** `socketpair` with TIPC. Its measurement is in R2-7.
- **Medium, not measured, for the re-test and `-3005`:** a run's Unix-socket buffers may not be charged to its
  memory limit. The unit sets no descriptor limit of its own, so the manager's default applies. A measurement like
  R2-1's, and an explicit `LimitNOFILE=`, are the lead.
- **Fixed:**
  - The pseudo-terminal rows accepted either reason. Each now names its own.
  - The cgroup walk could pass having tried nothing.
  - The `/run` and `/var` rows passed if their line did nothing. They now plant a file.
  - A static group of the dynamic user's name went unchecked, and a static account in the dynamic range passed.
  - The `MemoryPressureWatch` comment overstated; it is now a measured second layer with a both-deleted row.
  - The README's device list was incomplete.
  - The set-uid copy was installed before the probe helper was checked, and had no `always()` removal.
  - The per-file-system entries under `/sys/fs` were in view, and the README's bpffs reason was wrong: both gone with
    the empty `/sys/fs`.
- **Recorded, not changed:**
  - The client's `getent` is not in the walk of paths that must be root's.
  - Locks a run can hold on files under `/usr`.
  - Another unit could share the dynamic user's name.
  - The manager's other defaults (descriptor limit, OOM settings) are not pinned in the unit.
- **Reviewed at an earlier head.** Neither review saw the commits after the change review's fix. Not read by an independent reviewer,
  though measured on CI with rows:
  - the empty `/sys/fs` line, and the removal of the `/sys/fs` host check;
  - CAGE-16's rewrite for the static group;
  - the planted `/run` and `/var` rows, and `pressure-both`;
  - the run with the TIPC module loaded;
  - the pin's line-end fix.

**Reduction pass (diff): −4 net · 1 duplicate removed · 2 dead paths removed · 2 protected kept · 2 findings below**

- Removed:
  - a diagnostic that repeated the caged report it follows;
  - two facts lines that served only this round's bpffs and account measurements;
  - an export used once.
- Corrected, not removed: the `always()` step that removes the set-uid copy named the wrong path.
- The round's larger removals were made as it went: the `/sys/fs` host check with its row and stub, the per-mount
  line, the `same` row field, and the temporary measurement steps.
- **Protected:**
  - the TIPC and huge-page measurements, and the memory-pressure record. They assert little, but they are the
    evidence for the README's limits and for this section.
  - the runner facts the README cites: the module, the huge-page counts and the cgroup mount options.
- **Finding 1:** the real test's `getent` wrapper repeats the client's, which is not exported.
- **Finding 2:** the pin repeats every unit line by design, because it pins the order.

**Rows added this round.**
- Client: `hugepages-judged`, `account-judged`, `ci-only-judged`. All 21 client rows fail by assertion under their
  stubs.
- Directive rows on CI: `usr-local-hidden`, `run-emptied`, `var-emptied`, `shm-hidden`, `mqueue-hidden`,
  `mqueue-both`, `hugepages-hidden`, `pts-hidden`, `pty-both`, `sys-fs-hidden`, `memory-pressure`, `pressure-both`.
  `local-hidden` is split into these.

### 0.16 Part B fix round R3: kernel memory a run pins, the bounds, what remains, and the Lows

The second external re-test (of R2) found no Critical and no High. It found two Medium of one class (kernel memory a
run pins that its memory cgroup is not charged for) and some Lows, numbered R3-1 to R3-7 here. The full closure of
the Mediums, an argument-checking system-call filter of our own, is the operator's decision and is not in this round.
Everything was measured in the `cage` job on CI's runner (systemd 259.9, kernel 7.0, x86-64, cgroup v2), straight
to the socket. Each measurement was sized to about half a GiB of host cost, about 1 GiB at most, if nothing stopped
it. One was not: the first socket-buffer measurement assumed a send-buffer ceiling smaller than the runner's
(4 MiB), so only the charge stopped it, at about 12 GiB asked. It is now sized from the ceiling it reads. The round builds on `a862b3c`, which is the re-tested `fde0698` plus a docs-and-comments commit. Runs, by head:

| Run | Head | `cage` |
|---|---|---|
| 51817256693 | the measurements, the bounds, and the Lows | green; its two-run "charged" figures read one run only (fixed below) |
| 51821093116 | the adversarial pass's measurements, and the sampling fix | one failure: the fifth connection's refusal came as EPIPE, not the reset the assert pinned; both are now accepted |
| 51822329201 | the close-out | green, 18 of 18 |

The round's last head and run are in the PR's description. The figures below are from 51821093116. 51822329201
measured the same within the samplers' spread: for example, the mapped-file locks took 389 MB of host free memory there
and 492 MB in 51821093116, with the slab +514 MB and +513 MB. "Charged" is the
sum of the runs' own `memory.current` at its greatest, sampled every 100 ms with the host's `MemFree` and
`SUnreclaim`.

- **R3-1 (Medium): byte-range locks are not charged to the run.** Probe ops `locks` (memfds, a lock on every second
  byte, highest first, then held) and `ofdlocks` (open-file-description locks on a mapped memfd, then its descriptor
  closed):

  | Through | Asked | Held | Unreclaimable slab | Host free memory | Charged |
  |---|---|---|---|---|---|
  | the unit without `LimitNOFILE` (row variant) | 4 processes × 2000 memfds × 256 locks | 2,048,000 | +393 MB | −389 MB | ≤ 44 MB |
  | the unit with `LimitNOFILE=64` | the same | 62,464 (EMFILE in each process) | +12 MB | −10 MB | ≤ 36 MB |
  | the unit with `LimitNOFILE=64` | 20,000 mapped memfds × 128 locks, each descriptor closed | 2,560,000 | +513 MB | −492 MB | ≤ 63 MB |

  - The lock slab's objects are 192 bytes, and the slab's rise matches the count: CI's kernel does not charge them.
    Whether another kernel does is kernel-dependent, and only kernel 7.0 is measured here.
  - The descriptor limit stops one shape and not the class. A mapped file keeps its locks with no descriptor, so
    only the run's CPU quota, its 10 s, and the host's map count bound them. Four runs at once can each do as much.
- **R3-2 (Medium): classic socket filters are only partly charged, and share a host-wide budget.** Probe op
  `filters` (AF_UNIX datagram sockets, a filter each, then held). Two runs at once, except the last row:

  | Through | Each run | Attached | Host free memory | Unreclaimable slab | Charged, all runs |
  |---|---|---|---|---|---|
  | without `LimitNOFILE` | 1 process × 3000 filters of 4096 length loads | 3000 each | −586 MB | +214 MB | ≤ 321 MB |
  | with `LimitNOFILE=64` | the same | 61 each (EMFILE) | −88 MB | +4 MB | ≤ 76 MB |
  | with `LimitNOFILE=64` | 40 processes × 60 | 60 each | −453 MB | +170 MB | ≤ 285 MB |
  | with `LimitNOFILE=64`, four runs | 24 processes × 60 filters of 1024 absolute loads | 60 each | −1063 MB | +65 MB | ≤ 793 MB |

  - The runner's user installed a 3000-instruction seccomp filter outside the runs before, during and after every
    hold, and each install succeeded. CI's budget, `net.core.bpf_jit_limit`, is 528,482,304 bytes, and these sizes
    did not use it up. Larger filters, or more, could use it up for every unprivileged process on the host. That is
    not measured.
- **Socket buffers, measured for completeness (the adversarial pass's lead):** a run that filled raised Unix send
  buffers unread (the host's `wmem_max` 4 MiB) was OOM-killed at its own 256 MiB limit. The journal shows the kill of
  that instance in 51821093116 and in 51822329201, and the slab rose 10 MB at most. That allocation is charged.
- **The bounds, in the unit and measured:**
  - `LimitNOFILE=64`, beside `TasksMax=64`. The run's soft and hard limits read 64. Node starts, spawns its child,
    and every class runs under it. Row `nofile-limit`: with the line deleted, the run's limit is not 64.
  - The socket's `MaxConnections=4` (from 8), which is what the fixture needs. With four runs held, a fifth
    connection is dropped (the socket's journal says "Too many incoming connections (4)"). Pinned.
  - What they bound: at most four runs at once, each of at most 64 tasks with 64 descriptors each. That caps
    filters per run, but nothing caps locks per run beyond its CPU and time.
- **What remains, stated in the README:**
  - `MemoryMax` does not bound byte-range locks or a large part of socket-filter memory, with the numbers above.
  - The compiled-filter budget is shared with the whole host.
  - The stop rule was weighed for this result too. R3-1's best shape is worse after the bound than R3-1's measured
    shape was before it: 513 MB uncharged in one run, against 393 MB. Four runs at once, or more locks per run, are
    not measured; whether that rises above Medium is the operator's call.
  - Closing both needs an argument-checking filter, which denies the lock commands (including the
    open-file-description ones), `flock`, and the socket-filter options. That filter is the operator's decision,
    and a requirement before `-3005` runs a hostile child.
  - R2-11's sizing note, which counted only charged memory, now says four runs at once, with the uncharged kernel
    memory on top.
- **R3-3: CAGE-15 and a hidden `/sys/kernel`.** With no huge-page sizes directory in view, or an empty one, a host
  passes only if `/proc/filesystems` lists no hugetlbfs. Hermetic cases: hugetlbfs listed is refused, an unreadable
  list is refused, and neither passes. Row `hugepages-judged`.
- **R3-4: the read-back's uid.**
  - The run's uid must be a dynamic user's (61184 to 65519). Hermetic: 998 refuses, 63107 passes. Row
    `readback-judged`.
  - Measured with a lone static group of the dynamic user's name: systemd starts no run ("User or group with
    specified name already exists"). CAGE-16's message for a group now says that, and the test asserts it.
- **R3-5: TIPC and protocol modules.**
  - The README no longer says the run did not load TIPC. On the runner TIPC's family has no module alias, so
    neither run could.
  - Ruling (the architect's, for the operator to confirm or reverse): preflight refuses a host with the TIPC module
    loaded, naming it (CAGE-19, pure judge, row `tipc-judged`). It reads `/sys/module/tipc` and the protocol list,
    which also shows a built-in TIPC, and refuses if that list cannot be read. The CI case loads TIPC, expects the
    refusal before and after a reload, and unloads it.
  - Measured on modules the runner has and does not turn off. Each was unloaded, then a caged run tried a
    `socketpair` for its family or protocol:
    - **phonet, caif, kcm and smc, and through the inet family sctp and l2tp_ip, were each loaded on the host by
      the caged run.**
    - qrtr was already loaded. No pair worked.
  - A run can therefore put any autoloadable protocol module's code into the host's kernel, and a check at
    preflight does not stop a later load. Blocking unused protocol modules at install is an install requirement for
    `-3001`, in the README.
  - This is R2-7's class, now measured, not a new one. The stop rule was considered: no pair reached beyond the
    run's own namespaces.
- **R3-6: rows that could pass without proving their edit.**
  - A hermetic test requires every directive row's variant to differ from the shipped service by exactly the lines
    it names, with the lines it leaves in their order. A variant that changes nothing, or reorders, fails it.
  - The memory-pressure row now asserts the file's measured owner (a uid in the dynamic range) and EROFS, not only
    records them.
  - The host's empty `/sys` subtrees must be exactly the measured set (`sys_hypervisor`).
- **R3-7: CAGE-17 says what it checks.** It refuses the CI job's set-uid probe copy only. Extending it to the job's
  open and minus units would refuse the CI host itself, which keeps them installed while every test runs, so the
  job would have to install them per test. That is recorded for the gate, not done.

**Adversarial pass** (the adversarial subagent, at the round's first head)

- No Critical or High.
- **Fixed, or measured:**
  - **The descriptor limit does not bound locks.** Medium. Open-file-description locks on mapped files outlive their
    descriptors. Measured above; the README no longer credits the limit for locks.
  - **The round's earlier "few descriptors" figure** was the program's 9 s wait for its helper, not a bound. That
    shape is replaced.
  - **The filter evidence used the cheapest filter to compile.** Medium. Absolute loads at four runs at once are
    measured above. Whether larger filters could use up the budget is still not measured.
  - **Unix socket buffers.** Medium if uncharged. Measured: charged.
  - **The two-run "charged" figures read one run.** Low. The sampler now sums every run's cgroup; the figures above
    are re-measured.
  - CAGE-19 did not cover a view that hides `/sys/module` (Low). It now reads the protocol list too.
  - **Smaller fixes:**
    - CAGE-15 passed an empty sizes listing.
    - The fifth-connection assert was loose.
    - The variant test was blind to order.
    - The memory-pressure pattern was wider than the dynamic range.
    - A "not" limit row passed on an unread value.
- **Recorded, not changed:**
  - A client check that refuses unless the host's module loading is off (`kernel.modules_disabled`, or an empty
    `kernel.modprobe`) would close module autoload at preflight. It would refuse stock hosts, the runner included,
    so it is for `-3001` and the operator.
  - Seccomp filters stacked inside a run use the same budget. Not measured.
  - Runs share one uid, so a burst can race the per-uid in-flight descriptor cap. One more reason for a uid per run.

**Reduction pass (diff): −6 net · 1 duplicate removed · 2 dead paths removed · 1 protected kept · 0 findings below**

- Removed:
  - a second copy of the `/proc/meminfo` reader;
  - the row field that only recorded (its one use became an assertion);
  - the CPU-bound lock shape.
- **Protected:** the measurement tests themselves. They assert the bounds and record the class's numbers, which the
  README and this section cite.

**Rows added this round.**
- Client: `tipc-judged`. All 22 client rows fail by assertion under their stubs.
- Directive rows on CI: `nofile-limit`.

### 0.17 Operator ruling on R3: the kernel-memory routes are stated limits, and the launcher comes before -3005

The operator ruled on R3's result (2026-12-25). The fixture merges with the remaining kernel-memory routes as stated
limits. An argument-checking launcher of our own, a system-call filter that checks arguments, becomes a requirement
before `CSR-WO-3005` runs any hostile child. This ruling is not the merge's approval: the operator approves that
separately.

What the launcher must close, all three (the README's stated limits):

| Route | What it costs the host (§0.16) | What the filter denies |
|---|---|---|
| Lock memory, uncharged | lock objects outside the run's memory limit, about 513 MB in one run under the shipped bounds | the byte-range and open-file-description lock commands (`F_SETLK`, `F_SETLKW`, `F_OFD_SETLK`, `F_OFD_SETLKW`), and `flock` |
| Socket-filter memory, partly uncharged, and the host's shared compiled-filter budget | about 1,063 MB of free memory with 793 MB charged, four runs at once | the socket options `SO_ATTACH_FILTER` and `SO_ATTACH_REUSEPORT_CBPF` |
| Protocol-module autoload, measured in R3 | the host loads a module's code into its kernel for a caged run | `socketpair` for any family but `AF_UNIX` |

- **Until the launcher:**
  - Blocking unused protocol modules at install is the operator's defence for `-3001`.
  - The lock and filter routes have no install-time defence. `LimitNOFILE=64` and at most four runs at once are the
    bounds there are.
- **Not covered by the ruling:**
  - The CAGE-19 ruling (TIPC refused at preflight) is still the architect's, for the operator to confirm or reverse.
  - So are the R1 rulings (piped core dumps refused; x86-64 only).
- **This section is docs only.** No code or test changed.

## 1. Gates

- The leak gate's `--tree` and `--history` ran clean on every commit before its push.
- Part A: the email rule fired on template unit names containing an at sign. That commit was amended before its push,
  so no pushed commit carries it.
- Part B:
  - eslint and tsc ran on the changed files;
  - the client's six deletion rows go red by assertion, locally;
  - the deletion coverage gate is clean;
  - the CI `cage` job installs the two units as root on its runner only. No step of this work ran a service manager
    or a unit on a build host.
- The reduction pass is in §0.13. The external red team runs before merge.
