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

### 0.13 Part B stopped: findings for the gate (2026-12-25)

Part B stopped at the adversarial stage: the operator's ruling says a new Critical or High stops the work and is
reported. Nothing below is fixed. Pushed head `343e089`; this section is a local commit, not pushed.

**What CI's runner measured on the pushed heads**

These are runs 51763413765 and 51763892964, the `cage` job, systemd 259.9.

- The shipped cage blocks every reach the program tries, and with the cage off the same program reaches every class.
- The bounded lifetime holds. A run that ignores its hang-up and leaves a grandchild in its own session was gone
  10,174 ms after it started (`RuntimeMaxSec=10`, `KillSignal=SIGKILL`). With the cage off it outlived the bound.
- systemd 259 names an `Accept=yes` Unix instance `<n>-<cookie>-<pid>_<pidfd id>-<uid>`.

The unit's own deletion rows: each directive was deleted from a copy of the shipped service.

- **It alone holds something:**
  - `PrivateNetwork` holds abstract sockets.
  - `RestrictAddressFamilies` holds inet sockets.
  - `TemporaryFileSystem=/run` holds the system bus.
  - `PrivatePIDs`, `PrivateUsers`, `PrivateIPC` and `DynamicUser` each show in the run's read-back.
  - `MemoryMax`, `MemorySwapMax` and `TasksMax` each show in the cgroup (`max`, `max`, 17436).
  - `RuntimeMaxSec`.
  - `KillSignal=SIGKILL`: with it deleted, the main process outlived the bound and its grandchild did not. The test
    counted 2 processes where 1 was the right count, which is a test bug.
- **A layer, not a sole holder:**
  - `PrivateTmp`, `ProtectHome` and `ProtectSystem`. `DynamicUser` implies `PrivateTmp=yes`, `ProtectSystem=strict`
    and `ProtectHome=read-only`, so deleting one alone changes nothing. They need an exempt.json "layer" entry, not a
    row.
  - The `service_manager` attempt, `systemctl` as the dynamic user, still fails with `/run` visible. It proves
    nothing as written: the system bus line holds that class.

**Findings: two reviews disagree on severity, a finding in itself**

The adversarial subagent rated 1 and 2 High; the independent change review rated the same defects Medium.

1. **The file system is a deny-list, not an allow-list.**
   - `ProtectSystem=strict` makes the tree read-only, not hidden. Only the homes, `/tmp`, `/var/tmp`, `/run`, `/srv`,
     `/mnt` and `/media` are hidden.
   - `/etc`, `/var/lib`, `/var/log`, `/opt`, `/usr/local`, `/boot` and `/sys` stay readable to the dynamic user, as
     their modes allow. A Unix socket there with open modes stays connectable.
   - The read targets sat only in hidden directories. Part A's §0.3 line "every file outside the root" was measured
     the same way, so the gate ruled on a claim the measurement did not support.
   - Proposed fix: an allow-list root (`TemporaryFileSystem=/` plus `BindReadOnlyPaths=` for `/usr`, the loader
     paths and the fixture's directory), with read and socket targets under `/etc`-like, `/var/lib`-like and `/opt`
     paths.
2. **The verdicts are the caged program's own word.**
   - Only writes are checked from the host. The listeners count nothing.
   - A timeout reads as "blocked", so a slow success passes.
   - `judgeReadBack` (CAGE-6) judges values the program writes, and with loose types (a numeric `capBnd`, a missing
     `uid`).
   - Proposed fix:
     - count connections and datagrams on every listener, and assert zero through the cage and more than zero with
       it off;
     - accept only an expected set of error codes;
     - read the instance's `/proc/<pid>/status` and namespaces from the host;
     - check the read-back's types.
3. **`/dev/shm`, `/dev/mqueue` and `/dev/hugepages`** (change review, Medium). `PrivateDevices` binds the host's into
   the private `/dev`, writable and shared with the host and with other runs. Not measured.
4. **Medium (adversarial):**
   - Disk fill through the private `/tmp`, with no size cap.
   - Core dumps (`LimitCORE=0` is missing).
   - `StandardError=journal` is a live write channel into the host journal.
   - `ProtectControlGroups=yes` leaves the host cgroup tree readable (`=private` exists from 257).
   - `@system-service` may keep `@keyring`, `io_uring` and `userfaultfd`. Not measured.
   - The client does not check `NeedDaemonReload`, the interpreter's owner and mode, or `NODE_OPTIONS` from the
     manager's environment.
5. **Low:** no `CPUQuota`, no `CollectMode`, and an unbounded diagnostic.

**Defects at the pushed head**

- `cage-real.test.ts` lines 141 and 179: the `before` and `after` hooks return early when the cage is absent. The
  early-return detector (`early-return.test.ts`) fails the test jobs on them. They need a declared shape, not an
  early return.
- The socket unit's comment cites `packages/host-linux/cage/README.md`, which does not exist. The class-level README
  section is written in the working tree, not committed.

**For the gate**

Fixing 1 to 3 changes the shipped unit, which is the mechanism the gate ruled on (its file system becomes an
allow-list). It also changes what part A told the gate. Does part B continue with these fixes in scope, and at
what severity are 1 and 2 recorded?

## 1. Gates

- The leak gate's `--tree` and `--history` ran clean on every commit before its push, the parked head included.
- On a draft of run 5 the email rule fired: template unit names contain an at sign. The probe was fixed and that
  commit amended before it was pushed, so no pushed commit carries the finding.
- The parked diff is this file only. The parked run must have no `wo3002-probe` job; the run that parks it is named in
  the PR.
- Part B's adversarial and reduction passes are part B's: part A builds nothing.
