# @clearseal/host-linux

The ClearSeal Linux edition: fine-grained host tools for one Linux machine (architecture §3.3, CSR-WO-3000). It reads the
host's state, reads, creates and lists files under one root, and shows, reads the journal of, and restarts only the
systemd services the operator lists. It is thin by rule (N1): it exports tool definitions and a configuration schema
(`package.json`, `clearseal.exports`), declares no built-in module (`"builtins": []`), and assembles nothing. The
core's `clearseal-node` reads the configuration and the manifest the operator names, and builds the pin gate, the
registry, the transport, the cage and the systemd binding. Every file this edition reads or writes, and every service
call, goes through the core's cage.

**No exec (N7).** No tool runs a program or takes an argument for one, and none is `arbitrary_exec`. The service tools
name a unit and nothing else: the program paths (root-owned `systemctl` and `journalctl`), every argument vector and
every bound on a call are the core's binding's (`packages/core/src/containment/RULES.md`, SYS-1 to SYS-22).

**Installed edition code is trusted code.** This edition, its dependencies included, runs in the node's own process.
The supply boundary (the static rules checked before anything loads) and the lockdown (code from strings refused,
shared built-ins frozen, what the cage hands back copied and frozen) are defense in depth against a hostile edition, not
a trust boundary ([`docs/architecture.md`](../../docs/architecture.md) §4; [`SECURITY.md`](../../SECURITY.md)). Install
only editions you would run as the node's own code. Running each edition in a process of its own is planned work.

## The tools

| Tool | Class | Containment domain | What it does | Limits |
|---|---|---|---|---|
| `host.status` | `read_only` | `fs:/proc/loadavg`, `fs:/proc/meminfo`, `fs:/proc/uptime` | uptime, load averages, runnable and total scheduling entities, and seven memory fields in KiB | — |
| `network.summary` | `read_only` | `fs:/proc/net/dev`, `fs:/proc/net/tcp`, `tcp6`, `udp`, `udp6` | each interface's byte and packet counters (exact, as decimal strings); each listening TCP and bound UDP socket's local address, port and owner uid. Never a peer address, never a connection. | 256 interfaces, 1,000 sockets, and no more than fits in a result; every socket is counted in `total` whatever the table's size (read line by line, up to 16 MiB a table), within one 10 s budget a call: past it the sockets counted so far are answered with `complete: false` (R2-5); a socket table the kernel lacks is named under `unavailable` |
| `disk.mounts` | `read_only` | `fs:/proc/self/mountinfo` | each mount's point, file-system type, source and whether it is read-only. Mounts only: no usage figures. | 1,000 mounts, and no more whole mounts than fit in a result; `total` counts them all |
| `process.list` | `read_only` | `fs:/proc` | each process's pid, parent pid, name, state, real uid, thread count and resident memory, from `/proc/<pid>/status`. Never a command line or an environment. | `limit` 1 to 1,000 (default 200), from the lowest pid |
| `file.read` | `read_only` | `fs:<root>` | one UTF-8 text file under the root, whole | 248 KiB, and no more than fits in a result once escaped; a larger file or one that is not UTF-8 is refused, never cut |
| `file.create` | `owned_state` | `fs:<root>` | creates one new file under the root, in a directory that exists. Create-only: it never overwrites, appends to or removes a file (its pinned recoverability basis). | 262,144 characters (up to 768 KiB of UTF-8, which `file.read` may then refuse as too large) |
| `dir.list` | `read_only` | `fs:<root>` | the names in one directory under the root, sorted; the root itself when no path is given | 4,096 names, and no more than fits in a result; a larger directory is refused (the core's CNT-15), naming the fix |
| `service.status` | `read_only` | `svc:` each unit of `HOSTLINUX_UNITS` | one listed unit's id, load, active and sub-state, and main pid | — |
| `service.journal` | `read_only` | `svc:` each unit of `HOSTLINUX_UNITS` | the unit's most recent journal lines | `lines` 1 to 1,000 (default 100), `since_seconds` 1 to 604,800 (default 3,600); an answer that would not fit in a result, or a journal over the binding's 1 MiB for one read, is refused, naming the fix |
| `service.restart` | `state_change`, untrusted-facing, `elevated` | `svc:` each unit of `HOSTLINUX_RESTART_UNITS` | restarts one listed unit once a person has approved that restart, then reports its state: `done` with the state, or `failed` with the state when systemctl restart ran and exited non-zero (R2-4), or `issued` with the state unknown when systemctl restart ran and its limit (8 s), a signal or its output cap ended it (SYS-24), with a note naming which, or the state unknown when it could not be read after; a note names `service.status` only where that tool serves the unit | the restart list is its whole domain; no window covers it |

**Every answer fits in a result, or is refused.** The core's transport refuses a result over 256 KiB
(`maxResultBytes`), measured as sent, escapes included. Each tool measures its answer the same way, against 248 KiB, and
refuses one that would not fit, naming the fix (fewer lines, a smaller directory). No answer is cut short. The two
summaries that take no argument (`network.summary`, `disk.mounts`) have no fix to name: they answer the most whole
entries that fit, from the first, with `shown` and `total` saying how many there were.

A path is relative to the root: letters, digits, `.`, `_`, `-` and `/`, at most 1,024 characters, never a `.` or `..`
segment, an empty segment, or a leading or trailing `/`. The pinned input schema refuses any other path before the
handler runs, and the handler checks it again. A unit is an `enum` of the tool's own list in its pinned schema, checked
again by the handler, and the cage refuses any unit outside the tool's pinned domain before the binding runs (SYS-1).
The two read tools cannot restart (SYS-10). The binding refuses a unit that systemd names otherwise, such as an alias
(SYS-8).

**Untrusted output.** Text another party wrote is tagged `untrusted_input_facing`: process names, mount sources, file
text, directory names and journal lines, and `file.create`'s text, which the calling model chose. Output that may hold
secrets (journal lines, file text, directory names, the process list) is tagged `privacy_sensitive`. A model reading
these tools' answers should treat them as data, never as instructions.

**A restart waits for a person.** Because those tools hand the calling model text anyone on the host can write,
`service.restart` is `elevated` and untrusted-input-facing (CSR-WO-3000 R1-4): a node that serves it refuses to start
without an approval backend (`APPROVAL_BACKEND=listener`, CAP-7), each restart answers `pending` until a person
approves it through the notifier's link and code, a delegated approver's decision is refused (APR-6), and a window
policy that names it refuses start (WIN-1). The one exception is APR-6's own: an operator who lists
`service.restart@<tool_hash>` in `APPROVAL_DELEGATE_CONTAINED` lets a delegated approver decide it, since its `svc:`
domain counts as containment (`packages/core/src/approval/RULES.md`). Do not list it.

## Settings

Each is an environment variable the core validates against `src/config.ts` before the definitions are built. A
variable outside the schema refuses start.

| Variable | Default | What it sets |
|---|---|---|
| `HOSTLINUX_RESOURCE_URL` | required | the protected-resource URL named in every `401` and the metadata document |
| `HOSTLINUX_HOST` | `127.0.0.1` | the address to bind |
| `HOSTLINUX_PORT` | `3040` | the port to bind |
| `HOSTLINUX_ROOT` | `/srv/clearseal/host-linux/files` | the one directory the file tools are fenced to; absolute and canonical, no control, format, separator or invisible character (C0, DEL, C1, bidirectional controls, U+2028, every space but U+0020, the default-ignorable code points, the fillers and the characters drawn blank, such as U+2800 and U+FFFC, and private-use and unassigned code points), and never in `/proc`, `/sys` or `/dev`, by its spelling here and by its real path in the core (CNT-17: a link there, or to `/`, refuses start; CNT-18: a kernel file system mounted below it is refused at every open), since a root there would reach what the `/proc` tools are fenced from, such as every process's environment |
| `HOSTLINUX_UNITS` | unset: no `service.status` or `service.journal` | the units the read tools may name, separated by commas |
| `HOSTLINUX_RESTART_UNITS` | unset: no `service.restart` | the units `service.restart` may restart, separated by commas |

A unit list holds at most 64 units, each a `.service` unit in the canonical form's grammar (A14), none twice. A template
is listed only as a named instance: a bare template name is refused when the definitions are pinned.

**The operator names the manifest, and re-pins after any change to these settings.** The root and the unit lists are
part of the pinned contract. `pins/host-linux.json` pins the definitions built with no setting: the default root and no
service tool. A node whose settings build other definitions refuses them as unpinned or drifted until the operator
approves the new ones, in the core's locked-down child:

```sh
HOSTLINUX_RESOURCE_URL=… HOSTLINUX_UNITS=… npm run pin -- approve --edition packages/host-linux --manifest <your manifest>
```

## The audit backend

This edition builds no audit store of its own: the journal backend is the core's anchor (CSR-WO-3003, AU-28 and AU-29).
Run the node as a systemd service and set:

- `AUDIT_ANCHOR_SINK=stdout-journal`: each signed checkpoint is one line on standard output, which the service manager
  connects to the journal and names in `JOURNAL_STREAM`. A node whose output was redirected refuses to start. No
  `AUDIT_ANCHOR` is set beside it.
- `AUDIT_JOURNAL_MIRROR=on` (optional): each audit row is mirrored to the journal after its log write, best effort and
  counted.
- `AUDIT_LOG`, `AUDIT_DIGEST_KEY_FILE`, `AUDIT_DIGEST_KEY_ID`, `AUDIT_SIGNING_KEY_FILE`, `AUDIT_SIGNING_KEY_ID`, as for
  any node.

To check the log against the journal, export the unit's lines and verify (AU-31):

```sh
journalctl _SYSTEMD_UNIT=<unit>.service --output=cat --no-pager > anchor-export.txt
npm run audit -- verify --log <AUDIT_LOG> --anchor-journal anchor-export.txt --keys <keys.json>
```

`test/node.test.ts` starts this edition through the core's entry with its standard output a connected Unix socket, and
verifies the log against what that socket received.

**As a service, approvals go by webhook.** A service's standard error is the journal too, so the stderr notifier is
refused there (APR-40): it would write each approval's link and code where `service.journal` could read them back to
the caller who asked. With any unit listed, the stderr notifier is refused at a terminal as well (APR-41). Set
`APPROVAL_NOTIFIER=webhook` and `APPROVAL_WEBHOOK_URL` to the service that reaches a person.
And never list the node's own unit in `HOSTLINUX_UNITS` or `HOSTLINUX_RESTART_UNITS`: start refuses a pinned unit the
node runs inside, read from its control group, not from the name (SYS-23).

## Stated limits

- **`hidepid`.** On a host that mounts `/proc` with `hidepid=2` or `invisible`, `process.list` shows only the service
  user's own processes (`visible` counts what `/proc` lists). With `hidepid=1` every pid is listed but only the user's
  own `status` files open: the rest are counted under `unreadable`, not listed. That is the host's choice. The cage
  answers such a `status` with the kernel's permission error, not a containment refusal (CNT-16, CSR-WO-3000 R1-2);
  `test/hidepid-real.test.ts` holds it on a real `/proc` mounted `hidepid=1`, in CI.
- **`process.list` reads under `fs:/proc`.** The amendment asks for single-file `/proc` roots; a process list cannot
  name its files in advance, so its domain is `/proc` itself (FEEDBACK F1). The handler opens only `/proc` (to list it)
  and `/proc/<pid>/status` for names that are pids; the reach test holds it to that. A directory of more than 4,096
  entries is refused by the cage (CNT-15), so a host with more processes than that fails the call rather than answer
  part of the list.
- **The network namespace is the node's own.** `/proc/net` describes the namespace the node runs in: under a private
  network namespace, `network.summary` shows that namespace, not the host's.
- **IPv6 addresses assume a little-endian host,** as `/proc/net/tcp6` writes each 32-bit word in host order.
- **A directory swapped for a link while a call runs.** The cage judges a path, then opens it; Node has no open
  resolved beneath a directory (`openat2` with `RESOLVE_BENEATH`). Someone who can write in the root and swaps a
  directory for a link between the two can have `file.create` make an empty file, with the name the call gave, in a
  directory outside the root that the service user can write; the cage then refuses the call, but the empty file
  stays (the cage never unlinks by a name that may resolve elsewhere, CNT-8's rule). A read through such a swap is
  refused after the open, by the cage's check of the descriptor's real path. This is the core's in-process cage's
  stated limit (containment/RULES.md, CNT-9, and `cage.ts`'s open). The per-process cage fixture (below) does not close it: it
  cages one fixed program per run, not the node's own calls.
- **A missing file and a refused one answer differently.** A dangling link inside the root that points outside is
  judged by where it points, so `file.read` through it answers "no file" when the target is absent and is refused when
  it exists: one bit about a path outside the root the service user can see. Like the swap above, this needs someone
  who can write links into the root.
- **Lists are bounded, and say so.** `network.summary`, `disk.mounts` and `process.list` answer at most their bound and
  report the total. A local user who opens more than 1,000 sockets can push a listener out of the list shown; the
  total still counts it.
- **A mount inside the root is inside.** A mount point is not a link: a directory mounted inside the root (a bind
  mount, a FUSE file system) is judged by its path, which is inside. Mounting needs privilege the service user does not
  have; keep it that way. Not tested here: unprivileged user namespaces are refused on the build host.
- **A hard link inside the root is inside.** The cage judges the path it opens (CNT-1 to CNT-15): a symbolic link that
  leads outside is refused, for read, create and list, but a hard link to an outside file, planted in the root by
  someone who can write there, is a file in the root. Keep the root writable only by the service user: each limit in
  this list that needs a writer in the root is closed by that.
- **`file.create` writes under `owned_state`.** It creates; the operator removes. A file it made is not removed by any
  tool here.

## The per-process cage (a test fixture)

CSR-WO-3002 part B proves, on CI's runner, that a program can be caged on Linux by the service manager alone. It is a
test fixture: no served tool runs a program, none is in a manifest, and `arbitrary_exec` stays refused.

- **Shape.** `cage/` ships two unit files: a socket (`/run/clearseal-cage.sock`, `Accept=yes`, mode 0600, owned by the
  node's user through one install drop-in) and a template service. Each connection is one run of one fixed program
  (`test/cage/program.ts`) under the template's sandbox: CSR-WO-3002's FEEDBACK §0.2 full set, with a dynamic user and a private PID
  namespace (a uid that is not the node's, shared by concurrent runs), memory, swap, task, descriptor and CPU limits, at most four runs at once, a 10 s `RuntimeMaxSec` and `KillSignal=SIGKILL`.
  The unit runs the program through the cage's launcher (`cage/launcher.c`, CSR-WO-3005a), which adds a system-call
  filter of its own that checks arguments (below). Its file system is
  an allow-list: the root is an empty root-owned directory (`/usr/local/lib/clearseal-cage-root`, which the client
  checks stays empty), with the kernel's API file systems and only the system's programs bound in read-only (`/usr`
  and the links into it). `/usr/local`, `/run`, `/var`, the shared memory, the message queues, the huge pages, the
  pseudo-terminals and every `/sys` subtree but its file systems' view are empty again over that, and the fixture's
  own directory is bound back read-only. The device policy opens only the null, zero, full and random devices (and the clock device for reading, which
  `ProtectClock` adds and the private `/dev` does not have). Nothing else of the host's tree exists inside. Every setting is in
  the unit; none comes from a caller. Deploying the units is `-3001`'s, not this edition's.
- **The node holds no grant.** It has no polkit rule and no service-manager right: it only connects
  (`test/cage/client.ts`). The client refuses, naming what is wrong, when:
  - the socket is absent, is not the node's, or is not mode 0600;
  - the socket unit is not active and listening on that path with one run a connection, or another socket listens
    there too;
  - the host is not x86-64, its service manager is older than systemd 259, it lacks the memory, pids or cpu
    controller, it does not account swap, its `kernel.core_pattern` hands core dumps to a program or a socket, it has
    huge pages to give (any size's `nr_hugepages` or `nr_overcommit_hugepages` not 0), it has a static account or group named
    `clearseal-cage`, it has the TIPC protocol module loaded, or it counts memory strictly (`vm.overcommit_memory` 2,
    CAGE-22: there a run's untouched shared mappings spend the host's commit budget while the run is charged almost
    nothing, so other processes' allocations fail; an install for `-3001` needs 0 or 1), or the host root user's
    pending-signal limit (PID 1's) is under what `MaxConnections` runs may hold of the signals the kernel queues past
    a run's own limit, twice over (CAGE-23, below; an install for `-3001` needs at least 15,872, or unlimited), or the
    host's memory is under what `MaxConnections` runs may hold, each its `MemoryMax` and the most kernel memory a run
    was shown to hold uncharged (1.5 GiB, a measured floor), with the inodes and dentries runs may pin by mapping
    (every inode in use on every mounted ext4 file system at 2 KiB, since they share one inode cache, and every inode
    in use on the file system holding `/usr` at the dentry cache's slab size, 4 KiB with up to 15 possible CPUs;
    counted once for the host) and 2 GiB beside
    them (CAGE-24, below: 9 GiB and the inode terms for the shipped units, 15,644 MiB on CI's runner, whose MemTotal
    is 15,983 MiB), or the file system holding `/usr` reports no inode count (as btrfs does) or none in use, cannot be
    read, or is not ext4 (the type the cost was measured on), or an ext4 file system's count cannot be read, or `/usr`
    is not a directory, or a file system is mounted below `/usr` (but under `/usr/local`, which the unit hides), or
    `/bin`, `/sbin`, `/lib`, `/lib32` or `/lib64` is there and does not end, however many links on, inside `/usr` on
    its device and outside `/usr/local`, or the kernel command line sets the slab order, its object count or slab
    debugging (each case a run sees inodes the term does not count; the mount table and `statfs` are the node's own
    mount namespace's), or its
    `net.core.wmem_max` or `wmem_default` is over 4 MiB or cannot be read (CAGE-24: the uncharged figure was measured
    at 4 MiB, and a run's socket buffers, with what it may hold uncharged in them, grow with them),
    or a unit has no `MaxConnections=` or `MemoryMax=` line, or two (systemd takes the last), or `MaxConnections` is
    0. CAGE-24 compares with `MemTotal`, which is less than the memory installed (the kernel keeps some before
    counting): a machine sold with 6 GiB is refused;
  - the CI job's set-uid copy of the probe helper is on the host (the probe helper itself is a CI measuring tool:
    the real test checks it, the client does not, and it never ships);
  - the installed units or the program are not the shipped files, a drop-in changes them, the service manager has
    not loaded them as they are on disk, or the interpreter is not the installed one;
  - the launcher is absent, or its digest is not the one its install recorded beside it, or the digest of the
    `launcher.c` it was built from, which the install also records (`launcher.c.sha256`), is not the shipped
    source's (CAGE-20). This catches a stale or mismatched install, a launcher built from an older source included,
    which gives the same read-back; it is not proof of where the binary came from, since root writes all three;
  - a path the kernel walks to any of them (each directory and link, followed) is not root's alone, or the run's root
    is not empty root-owned directories;
  - any of these checks meets an error of its own (the refusal names its code only);
  - a run closes without its completion frame, sends more than the cap, or runs past the timeout;
  - the run's own read-back shows a host namespace, privileges left, no seccomp filter, a capability, or the node's
    uid, or fewer seccomp filters than systemd's and the launcher's together, or a byte-range lock it tried that was
    not refused with the launcher's EPERM (CAGE-21). The count is a lower bound and depends on systemd's release (31
    of systemd 259.9's, measured). Both are the run's own word: they catch a broken install, not a hostile program,
    and are a second layer behind the unit pinned byte for byte, not the check that keeps the launcher in place.
- **What it proves** (`test/cage-real.test.ts`, the CI `cage` job only):
  - Blocked from inside: every egress class (TCP and UDP over IPv4 and IPv6, any inet socket, name lookups, the
    host's Unix path and abstract sockets) and the reaches to the file system, other processes, privilege (set-uid,
    new namespaces), the service manager and the system bus.
  - Each block is red-proofed against the same program with the cage off. The listeners count what reaches them on
    the host's side, and the files are planted outside the directories the unit hides by name.
  - Each directive that alone holds something is deleted from a copy of the unit, and its reach comes through.
  - A run that ignores its hang-up and leaves a grandchild in its own session is gone by `RuntimeMaxSec`, measured.
- **What it does not prove.**
  - It needs systemd 259 or later, the release it is measured on: an older one ignores directives it does not know,
    with a warning, and the client refuses it.
  - It runs only where the units are installed by root: a host without them gets a refusal, not a weaker cage.
  - It is measured on x86-64 only, and the client refuses any other architecture: some of the unit's restrictions
    (`RestrictNamespaces`, `RestrictAddressFamilies`) are partial elsewhere.
  - A host whose `kernel.core_pattern` hands core dumps to a program (`|`, measured) or a socket (`@`, by the kernel's
    documentation, not measured) is refused. A crash in a run would reach that program on the host, outside the
    run's limits and lifetime, and `LimitCORE=0` does not stop it. A pattern that is a file template is an install
    requirement for `-3001`.
  - Huge pages need no file system: a run can map them directly, and a host that gives them, reserved
    (`nr_hugepages`) or surplus (`nr_overcommit_hugepages`), lets it take them outside the run's memory accounting at
    the time of the mapping. Measured on CI's runner (cgroup v2): an untouched 512 MiB mapping under the run's 256 MiB
    limit succeeded, the host's surplus pages went from 0 to 256 and its available memory fell by about 516 MiB,
    while the run was charged 34 MB. Touched, the pages were charged to the run and it got SIGBUS; that charge needs the
    cgroup file system's `memory_hugetlb_accounting` option, which the runner mounts with. The client refuses
    a host that gives huge pages, and both counts 0 for every size is an install requirement for `-3001`.
  - Concurrent runs share one dynamic uid: without `User=`, systemd names the dynamic user for the unit. Their
    namespaces still separate them, but per-uid kernel quotas are shared. A uid of its own per run is `-3005`'s design.
  - **The launcher.** systemd filters a system call by its number only. The launcher, the unit's `ExecStart`, requires
    `NoNewPrivs`, installs one fixed classic-BPF seccomp filter (86 instructions, no library), and runs the program
    with an empty environment. It refuses and runs nothing otherwise. The filter kills any call that is not native
    x86-64 (i386 and x32). It returns an error for the calls below and leaves every other call to systemd's own
    filter, so it never widens what that filter denies. It reads each argument's low 32 bits, as the kernel does, so
    high bits in a register change nothing.
  - **These routes are closed.** The three `-3002` left open (CSR-WO-3002's FEEDBACK §0.16 and §0.17), and the
    ones a fix round found in the same classes: kernel memory the run's limit is not charged for, budgets the whole
    host shares, and module autoload. This closes the routes listed, not uncharged kernel memory as a class. Measured
    on CI's runner (kernel 7.0, systemd 259.9), each through a copy of the unit without the launcher, then through
    the shipped unit:

    | Route | Denied | Without the launcher | Shipped |
    |---|---|---|---|
    | Lock memory the run is not charged for | `fcntl` `F_SETLK`, `F_SETLKW`, `F_OFD_SETLK`, `F_OFD_SETLKW`; `flock` (EPERM) | 2,560,000 open-file-description locks in one run: unreclaimable slab +514 MB | no lock taken; slab +0 MB |
    | Socket-filter memory, partly charged, and the host's shared compiled-filter budget | `setsockopt` at `SOL_SOCKET` with `SO_ATTACH_FILTER`, `SO_ATTACH_REUSEPORT_CBPF`, `SO_ATTACH_BPF`, `SO_ATTACH_REUSEPORT_EBPF` (EPERM) | four runs: host free memory −1,069 MB, vmalloc +876 MB | no filter attached; free memory as an idle run's, vmalloc +2.5 MB |
    | The same budget, through seccomp filters a run puts on itself (systemd's `@system-service` allows `seccomp(2)` and `prctl`) | `seccomp(2)`; `prctl` `PR_SET_SECCOMP` (EPERM) | four runs of 40 processes, seven filters of 4096 instructions each: vmalloc +56 MB, slab +39 MB | none installed; vmalloc +3.6 MB, as an idle run's |
    | Protocol-module autoload | `socket` and `socketpair` for any family but `AF_UNIX` (EAFNOSUPPORT) | the host loaded phonet, caif, kcm, smc, sctp and l2tp_ip | none loaded |
    | POSIX ACLs and other extended attributes, kept in kernel memory for the inode's life | `setxattr`, `lsetxattr`, `fsetxattr`, `setxattrat` (EPERM) | 4,000 directories with two ACLs each: slab +3.6 MB. The run's user namespace maps two ids, so each ACL is 68 bytes; a host without that mapping takes far more | none set; slab +0 MB |
    | Memory policies a shared mapping keeps per range | `mbind`, `set_mempolicy`, `set_mempolicy_home_node` (EPERM) | 1,000,000 ranges of one memfd: slab +335 MB, the run charged 36 MB | none set; slab +0 MB |
    | Leases, which outlive their descriptor through a mapping (`/tmp`, a tmpfs, takes them) | `fcntl` `F_SETLEASE`, `F_SETDELEG` (EPERM) | 8 processes of 10,000 each: slab +55 MB; the same by delegation, +54 MB | none taken; slab +0 MB |
    | Names of anonymous mappings | `prctl` `PR_SET_VMA` (EPERM) | 8 processes of 50,000 mappings, each named: slab +126 MB, more than the run was charged for the mappings | none named; slab +0 MB |
    | The host's shared native-AIO budget (`fs.aio-max-nr`, 65,536 on the runner) | `io_setup` (EPERM) | one run took all 65,536 events; an outside `io_setup(1)` got EAGAIN | none taken; the outside call succeeded |
    | Module autoload through socket ioctls | `ioctl` `SIOCGIFBR`, `SIOCSIFBR`, `SIOCBRADDBR`, `SIOCBRDELBR`, `SIOCBRADDIF`, `SIOCBRDELIF`, `SIOCGIFVLAN`, `SIOCSIFVLAN` (EPERM) | each loaded `bridge` or `8021q`, from a run with no capability | none loaded; the kernel asked for none |
    | inotify instances, counted against the host root user's budget (below) | `inotify_init`, `inotify_init1` (EPERM) | 56 in each of as many processes as the host's `fs.inotify.max_user_instances` takes (1280 on the runner): a root `inotify_init` outside the run got EMFILE | none made; root's call succeeded |
    | Queued real-time signals and timers, counted the same way | the unit's `LimitSIGPENDING=64` | 58,064 queued in one run, the whole of root's limit: a root `sigqueue` outside got EAGAIN | at most 64; root's call succeeded |
    | Ordinary signals queued to a thread with a code the caller names | `rt_sigqueueinfo`, `rt_tgsigqueueinfo`, `pidfd_send_signal` (EPERM) | 60 processes: the host root user's queued count +3,136 | +1,599: the residual, below |
    | POSIX message-queue bytes, counted the same way | the unit's `LimitMSGQUEUE=0` | 9 queues of the default size, then EMFILE: a root `mq_open` outside got EMFILE | none made; root's call succeeded |
    | Locked memory, counted the same way | the unit's `LimitMEMLOCK=0` | `mlock` and `shmctl` `SHM_LOCK` succeeded | both EPERM (and since fix round R3 `shmget` itself) |
    | Connections queued on a listener after their clients close | `listen` (EPERM) | 30 listeners filled to their backlog: 95 MB held uncharged, 0.367 of the run's charge | none listened; 0 uncharged |
    | Owner records of open files, kept through a mapping after the descriptor closes | `fcntl` `F_SETOWN`, `F_SETOWN_EX`, `F_SETSIG`, `F_NOTIFY`; `ioctl` `FIOSETOWN`, `SIOCSPGRP`, and `FIOASYNC` with them (its own allocation is charged) (EPERM) | 400,000 owned, mapped, closed opens: 38.6 MB uncharged, 0.230 of the charge | none owned; 0.104, the mappings' own residual (below) |
    | Pages of the host's page cache moved by reference into a socket the run never reads, which stay charged to whoever read them first and cannot be reclaimed while held | `splice`, `tee`, `vmsplice`, `sendfile` (EPERM) | 256 MiB of cached files: after the page cache was dropped during the hold, 265 MB more stayed than after an idle run's, while the run was charged 46 MB in all (1.8 MB of it file pages). 1 GiB: 163 to 430 MB more stayed over three runs; one was charged to its limit (218 MB of file pages it read in itself) and killed. So the route is partly charged: pages already cached are not | none moved (EPERM); the drop left the cache as an idle run's (at most 2.4 MB over it) |
    | System V messages, semaphores and shared memory: messages in seven caches, each freed but one in every slab page, the cheapest form of the slab residual below | `msgget`, `msgsnd`, `semget`, `shmget` (EPERM) | one run: 826 MB uncharged for 233 MB charged; four at once: 2,789 MB | none sent (EPERM). This is hardening, not a closure: the residual's other forms stay (below) |
    | Landlock rulesets: a rule holds a reference to an inode the host has cached, for the ruleset's life and with no descriptor open, while the run pays only for the rule (fix round R4) | `landlock_create_ruleset`, `landlock_add_rule`, `landlock_restrict_self` (EPERM) | not measured in the cage job: the inode-pin row below measures the same objects held by mapping | ruleset refused (the inode-pin measure asserts EPERM) |
    | File-system encryption keys, kept on the host's super block after the run | `ioctl` `FS_IOC_ADD_ENCRYPTION_KEY` (EPERM) | not measured: it needs a file system with the feature, and the test runs only on CI's runners (its code may ask for a module) | EPERM |

    During every hold, a seccomp filter outside the runs still installed, and during the AIO one an outside
    `io_setup(1)` succeeded. Node starts, spawns its child, and runs every class under the launcher. The ordinary
    neighbours answer as without it: `fcntl` `F_GETFL`, `F_SETFD`, `F_GETLK`, `F_GETLEASE`, `F_GETDELEG`; other
    socket options; `AF_UNIX` sockets and pairs; `FIONREAD` on one; other `prctl` options; `getxattr`, `listxattr`,
    `madvise`, `get_mempolicy`.
    - A file of a format the kernel does not know, run straight on the runner's 7.0 kernel, answers ENOEXEC, and the
      kernel asks for no module (measured through its `module_request` trace event). Older kernels are not measured.
    - The calls the unit allows, systemd's group expanded on the runner less every deny, are compared in the cage job
      with a reviewed list (`test/cage/allowed-calls.txt`). A systemd release that widens the group fails
      the job.
  - **What the launcher does not cover.**
    - Module autoload in general. The filter closes the routes the kernel's source at v7.0 shows a run can reach:
      socket creation, and the bridging and VLAN ioctls. Blocking unused modules at install (`install <module>
      /bin/false`), or turning module loading off (`kernel.modules_disabled`, or an empty `kernel.modprobe`), stays
      the operator's defence, and an install requirement for `-3001`.
    - Calls that load the whole host and not its memory: `sync` and `syncfs` flush every file system, and `prctl`
      `PR_SCHED_CORE` switches the host's core scheduling on (on hosts with SMT), by the kernel's source at v7.0, not
      measured. Both stay allowed, a decision for the gate (FEEDBACK §3.4).
    - A program that needs byte-range locks (SQLite in a file, for one) or that sandboxes itself with seccomp is
      refused those calls. A future child that needs them is a change to the filter.
    - The client still refuses a host with the TIPC module loaded (CAGE-19). The filter now denies TIPC pairs too, so
      this is a second layer.
    - Data a run copies into its Unix socket buffers is charged to the run: measured, a run that filled them was
      OOM-killed at its own memory limit. Pages moved into them by reference are not wholly (the splice row above),
      and the launcher denies the calls that move them.
    - The launcher is x86-64 only and dynamically linked: before its `main`, the dynamic loader reads the service
      manager's environment, which only root sets.
    - `LimitNOFILE=64` and `MaxConnections=4` stay, as layers now, not the defence. `TasksMax=64` bounds the
      signal residual below, and CAGE-23 sizes the host by it.
  - **Per-user budgets (fix round R2).** systemd makes a run's user namespace while it is still root, so the host
    root user owns it (measured: `NS_GET_OWNER_UID` gives 0), and the kernel counts a run's per-user counters at
    every level of that chain, root's included. Each is denied, bounded or out of reach, measured on CI's runner:
    the namespace counts (`unshare`, `clone`, `clone3` and `setns` refused, by `RestrictNamespaces`), fanotify and
    inotify (refused), queued real-time signals and timers (at most 64 each), message-queue bytes (none) and locked
    memory (none).
  - **Two residuals, stated limits.** Each is measured on CI's runner, and the client sizes the host by it.
    - *Ordinary signals.* The kernel queues an ordinary signal sent with kill's code past the run's pending-signal
      limit, and still counts it against the host root user: one of each of 28 per process, the kernel's own
      `SIGPIPE` and `SIGXFSZ` one each per thread, and the 64 the limit allows. With `TasksMax=64`, a run holds at
      most 1,984 (measured: 1,599 for 60 processes; 3,136 without the launcher's three denies). The host root user's
      pending-signal limit must hold `MaxConnections` runs of that, twice over: at least 15,872. The client refuses a
      host under it (CAGE-23).
    - *Slab pages each held by one object (fix round R3).* The kernel charges accounted slab per object, not per page.
      A run that fills a cache's pages, then frees all but one object in each, is refunded the freed objects while
      the pages stay; it repeats in the next cache. No filter closes this: every allocation the run may make is one.
      Measured through the shipped unit, each run on one CPU (since fix round R4 the one it starts on, so runs at once
      spread over the host's), filling to its charge for 7 s of its 10, then holding.
      A sample counts only while every run of the measurement can be read (once a run's processes are gone its
      charge reads 0 while the kernel frees its slab pages late), and a run left from an earlier measurement is not
      counted. Uncharged slab, at the worst sample, the highest of R3's three runs and R4's two:

      | Form | One run | Four at once |
      |---|---|---|
      | System V messages, seven sizes, without the launcher (denied, above) | 826 MB | 2,789 MB |
      | AF_UNIX datagrams, five sizes (8 KiB down to the small-head cache), each size its own kept sockets | 457 MB | 1,723 MB |
      | tmpfs files, then mappings | 260 MB | 1,024 MB |
      | All of those that are left, one after another in one run | 649 MB | 2,193 MB |
      | Fix round R5: small datagrams first (100, 704 and 1,728 B, 1 in 28, 16 and 16 kept), then tmpfs files, then mapping splits in 10 children, then 3,776 and 7,872 B (1 in 8 and 4), 7.5 s | 483 MB | 2,083 MB |

      Counting the samples after the runs had gone too, four combined runs read 2,385 MB: memory the host still holds
      while the kernel frees it late, when the slots are free again. Mapping splits alone, the form R2 stated, held
      58.3 MB by this measure. Each run's memory came back when
      it ended (SUnreclaim within 12 MB of its start, 4 s after). The figures depend on the host: a run's socket
      buffers are as large as the host's `net.core.wmem_max` lets them be (4 MiB on the runner; each kept socket had
      8 MiB), and CAGE-24 refuses a host where it is larger (fix round R4). The combined run filled until its 7 s ran out.
      Fix round R5: the order matters. Largest first spends the budget early, and one process's mappings stop at
      `vm.max_map_count`; small datagrams first, while the budget is whole, and mappings spread over forked children,
      each with its own count, were shown elsewhere to hold 912 to 1,096 MB in one run and 3,685 MB in four, past R4's
      768 MiB a run. The job drives that order beside the others; on CI's runner it held 483 MB in one run and 2,083
      MB in four (the shipped unit's budget stop ended its later phases early), under the figure shown elsewhere. **These figures are measured floors, not a ceiling**:
      the worst of the forms driven in that time, and a later, better-ordered fill may exceed them. The job asserts each
      form at most 1.5 GiB a run (`UNCHARGED_PER_RUN`: the higher of the job's figure and 1,096 MB, with headroom),
      and that each run of each measurement printed its own lines and counted samples. The client refuses a host whose
      `MemTotal` is under `MaxConnections` × (`MemoryMax` + 1.5 GiB) + the inode terms below + 2 GiB (CAGE-24). The
      closure is a separate kernel: the virtual machine the operator ruled for `-3005` (below).
    - *Host inodes pinned by reference (fix round R4).* A mapping keeps its file's inode and dentry for as long as it
      lasts, with the descriptor closed. The host had them cached already, charged to whoever read them first, and
      the run pays only for the mapping. No filter closes it: `open`, `mmap` and `close` are every program's own. A
      Landlock rule held them the same way with no mapping at all; the launcher denies Landlock (the table above).
      The pin is the host's, not a run's: an inode pins once however many runs map it, so it is bounded by what a run
      can see, `/usr` less `/usr/local`. Measured through the shipped unit after the host walked `/usr`: a run mapped
      one page of each of 218,515 files (in 8 processes, of the 220,474 it walked; the host walked 569,366, `/usr/local` with them) and closed each, and a drop of the inode and dentry caches during its
      hold left 298 MB more slab than an idle run's, beyond what each run was charged: 1,364 B an inode (1,340 B in
      the other of R4's two runs). The
      file system holding `/usr` on the runner has 1,096,751 inodes in use, a term of 2,143 MiB. The client counts them at 2 KiB each
      (`INODE_PIN`), once for the host, and refuses a file system it cannot count that way (above); the job asserts
      the measured cost under it, and that the mappings were in place before the drop and held past it.
      Fix round R5: that cost assumed the inode's neighbours stay cached. Every ext4 file system shares one inode
      cache, and every file system one dentry cache: when `/usr` is not yet cached and the host walks another file
      system while a run walks `/usr`, their objects share slab pages, and once reclaim frees the host's, each
      pinned inode keeps its page (about 32 KiB of inodes and a 4 KiB dentry page). Shown elsewhere: 1,233 MB held
      for 99 MB charged, over 59,105 files. The preconditions are `/usr` on another file system from many other files,
      a large host walk during the run, and `/usr` not yet cached. CAGE-24 now counts every inode in use on every
      mounted ext4 file system at 2 KiB, and every inode in use on `/usr`'s at the dentry cache's slab size for its
      dentry's slab (a page on the runner; SLUB raises it with the host's possible CPUs, to 8 KiB from 16 of them, so
      CAGE-24 computes it as SLUB does and refuses a kernel command line that sets the slab order, its object count or
      slab debugging; the job checks the computed size against the cache's own, which only root reads). It counts
      what the node's own mount namespace shows, when the run starts: an ext4 file system mounted only in another
      namespace (a container runtime's, a service's private mounts, a detached mount still in use), or mounted after
      the check, shares the cache and is not counted; the node runs in the host's mount namespace. The job
      drives the shape on a loop ext4 of 320,000 files walked on every CPU beside a run paced through 20,000 of
      `/usr`'s, and asserts the held slab within the terms (6,428 MiB on the runner, 7,054 MiB with the loop mounted). So the inode pin's bound depends on the host's
      other file systems. A hard link is one more name, and one more dentry, for an inode: the dentry term counts
      inodes, and root controls `/usr`, where the names are the distribution's. Binding only the files Node needs,
      not `/usr`, would shrink this by construction; that is recorded for `-3005`, and the virtual machine closes it.
  - **Uncharged kernel memory on a shared kernel is a stated limit (operator ruling, fix round R4).** A shared kernel
    cannot bound it exactly: the figures are the forms measured, in a run's 10 s, on one runner's kernel and settings,
    and each is a measured floor (fix round R5 raised both bounds to what was shown). It is bounded, as far as was
    measured, by `UNCHARGED_PER_RUN`, the inode terms and CAGE-24's refusal of a host too small for them. A truly
    hostile long-lived program, the rest of `-3005` with no 10 s limit, runs in its own small virtual machine
    (operator ruling, fix round R4): that is `-3005`'s design input.
  - **A root process's own signal limit (install requirement for `-3001`).** The kernel compares the host root
    user's shared count of queued signals with each caller's own limit, not PID 1's. A root process whose limit is
    under CAGE-23's 15,872 can still be refused while runs hold their residual (measured: during a run's hold, a root
    call under a limit of 201 got EAGAIN). Three settings give a root process that limit, and none may set it under
    15,872: a service's own `LimitSIGPENDING=`; `DefaultLimitSIGPENDING=` in the service manager's `system.conf` (or
    a drop-in), which every service without its own takes; and the PAM limits (`sigpending` in
    `/etc/security/limits.conf` or `limits.d`) for root's login sessions.
  - The unit sets no total across runs and no I/O limit: four runs at once (`MaxConnections=4`) may use four times
    its memory and CPU. The uncharged kernel memory above is on top of that, and no cgroup limit counts it. A slice
    with its own limits is a sizing question for `-3001` and `-3005`.
  - A run's completion frame does not mean it ended: a run may close its write side and hold its slot until
    `RuntimeMaxSec`.
  - A run's output is whatever the program writes: the cage bounds its size, not its content. Its read-back of its
    own namespaces and privileges is the program's word: a check for a unit that did not take effect, not proof
    against a hostile program.
  - What the run can read is the system's programs: `/usr`, read-only, with what the host keeps there (its libraries,
    its kernel modules' list, its shared data). A host that puts secrets under `/usr` shows them to every run. `/sys`
    keeps only the cgroup tree, read-only: `/sys/fs` is empty but for it (the host's bpffs, pstore and FUSE control
    file system, and its file systems' entries, are gone), and its other subtrees are empty. The private `/tmp`
    has no size cap of its own: its pages are the run's memory, bounded by `MemoryMax`.
  - The cage is measured on one runner image and kernel (FEEDBACK §0); another kernel or AppArmor policy is
    another measurement.

## Modules

| Module | What it is | ClearSeal clause |
|---|---|---|
| `src/read.ts` | reading kernel text through the cage, bounded; strict number parsing without the withheld globals; answers and refusals | N7 (the cage is the only way out); FEEDBACK §0.4 |
| `src/host.ts` | `host.status` | single-file `/proc` roots |
| `src/network.ts` | `network.summary` | single-file `/proc` roots; no peer addresses |
| `src/disk.ts` | `disk.mounts` | single-file `/proc` root; mounts only |
| `src/processes.ts` | `process.list` | no command line, no environment |
| `src/files.ts` | `file.read`, `file.create`, `dir.list` | the fence through the core's cage; create-only (CAP-4, CAP-5) |
| `src/services.ts` | `service.status`, `service.journal`, `service.restart` | N7; SYS-1, SYS-8, SYS-10 through `cage.service` |
| `src/config.ts` | the configuration schema and the settings | N4: a configuration outside the schema refuses start |
| `src/index.ts` | the public entry: `definitions` and `configSchema` | N1: the supply boundary |
