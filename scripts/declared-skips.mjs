// The skips the suite declares (CSR-WO-3003 R3, R5, R6), read by the test runner (scripts/test.mjs), which counts a
// skip only as declared here, and by the control-deletion runner, whose baseline admits exactly these skips and no
// other. One list, so the two cannot disagree.

/** A group of declared skips: the tests named, while `holds` is true. */
const group = (/** @type {() => boolean} */ holds, /** @type {string[]} */ ...tests) => Object.freeze({ tests: Object.freeze(tests), holds });
const groups = (/** @type {{ readonly tests: readonly string[], readonly holds: () => boolean }[]} */ ...list) => Object.freeze(list);
const onWindows = () => process.platform === "win32";
const offLinux = () => process.platform !== "linux";
const offWindows = () => process.platform !== "win32";
/**
 * The skips allowed, by file, exact test name and condition (CSR-WO-3003 R3, R5, R6). Each test listed skips, saying
 * why, while its condition holds, so the count says it did not run; where the condition does not hold it must run, and
 * a skip fails as any other. The real-manager tests need the CI runner's polkit rule and CLEARSEAL_SYSTEMD_TESTS=1, the
 * tmpfs test its mount, the write-back test (R7) its loop device; R6: a test of one platform's behaviour skips on the others (test/fixtures/platform.ts).
 * @type {Readonly<Record<string, readonly { readonly tests: readonly string[], readonly holds: () => boolean }[]>>}
 */
export const DECLARED_SKIPS = Object.freeze({
  "packages/core/test/containment/systemd-real.test.ts": groups(
    group(
      () => process.env["CLEARSEAL_SYSTEMD_TESTS"] !== "1",
      "show, restart and journal a transient unit the test made, through the real programs; the unit is stopped after",
      "two runs anchor to the journal; the export verifies clean, a dropped checkpoint is exit 4, a truncation exit 1",
    ),
  ),
  "packages/core/test/containment/kernelfs-real.test.ts": groups(
    group(
      () => process.platform !== "linux" || process.env["CLEARSEAL_KERNELFS_ROOT"] === undefined,
      "an open and a listing through a bind mount of /proc, a link to it, procfs below the root, and a bind mount of /sys are refused",
      "red-proof (CSR-WO-3006 L3, CNT-20): a create, an append, an exclusive create and a replace in a mounted mqueue below the root are refused before the open, and leave no entry",
    ),
  ),
  "packages/core/test/audit/tmpfs-real.test.ts": groups(
    group(
      () => process.platform !== "linux" || process.env["CLEARSEAL_TMPFS"] === undefined,
      "on a small tmpfs the log fills, a row the disk cuts inside a character reads as a torn final line (exit 3)",
    ),
  ),
  "packages/core/test/audit/writeback-real.test.ts": groups(
    group(
      () => process.platform !== "linux" || process.env["CLEARSEAL_WRITEBACK"] === undefined || process.env["CLEARSEAL_WRITEBACK_FAIL"] === undefined || process.env["CLEARSEAL_WRITEBACK_MEND"] === undefined,
      "on a device that fails every write, the log's fsync fails, the marker beside the log cannot be synced either and the failure says so, and the next start refuses; the recovery step then cuts what the disk never took",
    ),
  ),
  "packages/core/test/audit/journal.test.ts": groups(
    group(
      offLinux,
      "AU-28 (R1): a journal that stops reading fails an anchor write at its budget, and the write never blocks",
      "AU-3 (R4): under a real file-size limit (ulimit -f) the file anchor's write is short and then fails: the append fails, the next writes nothing, and the next start refuses the torn anchor",
      "AU-20 (R5): under a real file-size limit (ulimit -f), a row cut inside a character reads as a torn final line (exit 3)",
      "AU-28 (R2): by fstat, a real FIFO or regular file JOURNAL_STREAM names is refused, and a connected Unix socket is accepted",
    ),
    group(onWindows, "AU-9 (R8): a store whose marker cannot be made beside its log refuses to start, and writes nothing"),
  ),
  "packages/core/test/auth/corrections.test.ts": groups(
    group(
      onWindows,
      "A9: a FIFO is refused at once, without blocking the start",
    ),
  ),
  "packages/core/test/containment/adversarial.test.ts": groups(
    group(
      offLinux,
      "A3: the opened descriptor is checked after the open: a file swapped in from outside is closed and refused",
    ),
    group(
      onWindows,
      "A2: a dangling symlink leaf is refused, and nothing is created outside the root on write",
      "R-1: a symlink swapped into the leaf between check and open cannot create or truncate a file outside the root (O_NOFOLLOW)",
      "A4: a direct read through an in-root symlink to outside fails the tool",
    ),
  ),
  "packages/core/test/containment/adversary-windows.test.ts": groups(
    group(
      offWindows,
      "CSR-WO-1006 §5.3: links, junctions, short names, case, devices, streams and trailing dots on Windows",
    ),
  ),
  "packages/core/test/containment/corrections.test.ts": groups(
    group(
      onWindows,
      "swap-then-open through dispatch in w, a and wx: the victim is byte-identical, the call fails with the containment error, and exactly one audit line names the sink",
      "the cage records the kernel's refusal and throws ContainmentRefusal, not the raw ELOOP",
      "WO §5.4: a handler that catches the refusal and returns success still fails the call, and the audit line is written",
    ),
  ),
  "packages/core/test/containment/reach.test.ts": groups(
    group(
      onWindows,
      "WO §5.1: a symlink inside the root that points outside it is refused (POSIX: the real path is checked)",
    ),
  ),
  "packages/core/test/containment/regular-files.test.ts": groups(
    group(
      onWindows,
      "a FIFO inside the root is refused as a fifo, for reading and for writing, at once",
      "a socket and a device are refused naming their type",
      "a FIFO or a socket swapped in between the lstat and the open is refused, and the open does not wait",
      "a node sent more FIFO reads than it has slots refuses every one inside the timeout and frees every slot",
    ),
  ),
  "packages/core/test/approval/terminal.test.ts": groups(
    group(
      offLinux,
      "standard error a Unix stream socket, as the service manager's journal stream is: start is refused",
      "standard error a FIFO: start is refused",
      "standard error an interactive terminal (a pseudo-terminal): the same node starts",
    ),
  ),
  "packages/core/test/containment/kernel-root.test.ts": groups(
    group(
      offLinux,
      "a root that is a link into /proc or to /, or lies below one, is refused by the factory and by a cage; one naming a /proc file stays",
      "a root swapped for a link into /proc after its factory was built reaches nothing there",
    ),
  ),
  "packages/core/test/containment/kernel-fs.test.ts": groups(
    group(
      offLinux,
      "overlapping opens of the same /proc/<pid>/net files each answer, none refused",
      "another process opening this process's /proc/<pid>/net files in a loop refuses none of the cage's opens",
      "off procfs a descriptor the kernel names deleted is still refused (CNT-1); on procfs one that is not the file resolved before the open is refused",
      "an open and a listing on procfs or sysfs under a root that names neither are refused; on ext4 they answer",
      "the root holding the file is judged, not another root that names /proc; a type that cannot be read refuses",
      "red-proof: a retry runs the checks before its open again: a leaf made a link after the first open is refused before any second open",
      "CSR-WO-3006 L3 (CNT-20, CNT-17): a root that names one procfs file still opens it to append; the file beside it stays refused",
      "red-proof: a stubbed eviction passes on the retry, marked retried, after one more open; with no retry it was refused",
      "a persistent swap, and another process's entry, are refused after one retry, never a second",
      "the retry runs every check again: on procfs under a root that names no kernel file system CNT-18 refuses it; the same retry on ext4 answers",
      "an open that creates is never retried: the moved descriptor is refused at once",
      "a retried open is counted in the call's cage-retried row, and the call answers",
      "red-proof: a create, an append, an exclusive create and a replace in a directory on mqueue are refused before any open, and leave no entry",
      "on ext4 the same creates answer; a directory that is not there is left to the open's own error; a type that cannot be read refuses before the open",
      "hugetlbfs (0x958458f6): an open and a listing under a root that names no kernel file system are refused",
      "autofs (0x187): an open and a listing under a root that names no kernel file system are refused",
      "rpc_pipefs (0x67596969): an open and a listing under a root that names no kernel file system are refused",
      "nfsd (0x6e667364): an open and a listing under a root that names no kernel file system are refused",
      "binderfs (0x6c6f6f70): an open and a listing under a root that names no kernel file system are refused",
      "xenfs (0xabba1974): an open and a listing under a root that names no kernel file system are refused",
      "openpromfs (0x9fa1): an open and a listing under a root that names no kernel file system are refused",
      "pidfs (0x50494446): an open and a listing under a root that names no kernel file system are refused",
      "dlmfs (0x76a9f425): an open and a listing under a root that names no kernel file system are refused",
      "ipathfs (0x726a77): an open and a listing under a root that names no kernel file system are refused",
      "red-proof (CSR-WO-3006 R1): a replace whose temporary file's open wins CNT-20's window, its directory ext4 at the check and mqueue after the open, is refused and leaves no temporary file",
    ),
  ),
  "packages/core/test/boundary/author-check.test.ts": groups(
    group(
      onWindows,
      "the step passes each of the project's apps and the label on any author, and fails a look-alike, a user with an app's login, and an author it does not know",
      "red-proof: an outsider's labelled pull request fails on new commits and on every event but the label's own adding, which the message says to repeat; an app's new commits pass",
    ),
  ),
  "packages/core/test/node/own-unit.test.ts": groups(
    group(
      offLinux,
      "red-proof (CSR-WO-3006 I1): the stderr notifier beside an fs: root over the journal's files refuses start, above them, at them or below them; a root beside them does not",
      "red-proof (CSR-WO-3006 R1): a journal directory that is a link is judged by what the link names, whether or not that exists, so a root over its target refuses start",
    ),
  ),
  "packages/core/test/containment/denied.test.ts": groups(
    group(
      offLinux,
      "an open and a listing below a directory without search permission inside the root answer EACCES; nothing is refused",
      "a link inside the root to an outside directory without search permission is still refused, by the cage, and a write below a denied directory",
    ),
  ),
  "packages/host-linux/test/files.test.ts": groups(
    group(
      offLinux,
      "dir.list refuses a listing that would not fit in a result, naming the fix, rather than cut it short",
      "file.read reads a file whole, file.create creates one, dir.list lists a directory's names sorted",
      "a symbolic link planted inside the root that leads outside it is refused, for read, create and list, and nothing outside is read or written",
      "a link to a directory inside the root is admitted, since the cage judges the real path; a link at a listing's leaf is refused",
      "'..', an absolute path, a '.' segment, an empty one, a blank and an over-long path are refused by the handler before any reach, as the pinned schema refuses them",
      "file.create never overwrites: a path in use is refused and its file unchanged; a missing directory and an over-long text are refused",
      "file.read refuses a file over 248 KiB, one whose answer would not fit in a result once escaped, and one that is not UTF-8; a missing file or directory is refused by name",
    ),
  ),
  "packages/host-linux/test/node.test.ts": groups(
    group(
      offLinux,
      "a caller with a valid token reads host state, and reads, lists and creates under the root",
      "'..' and an absolute path are refused before the handler; a planted link leading outside is refused by the cage",
      "the node's journal carries every row as its log holds it, and its checkpoints verify the log (AU-28, AU-29)",
    ),
  ),
  "packages/host-linux/test/cage-real.test.ts": groups(
    group(
      () => process.env["CLEARSEAL_CAGE"] !== "1" || process.env["CI"] !== "true" || process.env["GITHUB_ACTIONS"] !== "true" || process.platform !== "linux",
      "every reach is blocked through the cage, the run's read-back shows the cage, and nothing it wrote landed",
      "with the cage off the same program reaches every class, and the client's read-back check refuses the run",
      "a run that ignores its hang-up, its termination and its own session is gone by RuntimeMaxSec, measured",
      "with the cage off the same run outlives that bound",
      "each directive that alone holds a reach or a read-back, deleted from the unit, lets that one through",
      "each directive that alone holds a limit or the lifetime, deleted from the unit, lets that one go",
      "a run cannot fill the host's disk through its /tmp or /var/tmp: its pages are its own, bounded by its memory",
      "a run's CPU is held to its quota, measured",
      "each change to the cage or to what it needs of the host is refused: drop-ins, a runtime property, another unit on the socket's path, a static account or group, the CI-only set-uid copy, a loaded TIPC module",
      "a host that gives huge pages is refused; straight to the socket, a run's huge-page mapping is measured on the host",
      "concurrent runs share one dynamic uid, not the node's, and no more than four run at once, measured",
      "each route to kernel memory or a host-wide budget: through the unit without the launcher each takes its cost, measured; through the shipped unit none is taken and the host's memory moves as an idle run's",
      "fix round R2: the run's user namespace is owned by the host root user, as systemd makes it while it is root",
      "fix round R2: each per-user counter the kernel keeps up the user-namespace chain is denied, bounded or out of the run's reach, measured",
      "fix round R2: ordinary signals a run queues past its pending-signal limit, counted against the host root user: halved by the launcher, at most SIGNALS_PER_RUN, measured",
      "fix round R3: slab pages each held by one object, through the shipped unit: one run and four at once, by AF_UNIX datagrams and by tmpfs files then mappings, at most UNCHARGED_PER_RUN a run; by SysV messages, refused",
      "fix round R3: cached file pages a run splices into AF_UNIX sockets it never reads: without the launcher, the page cache left after a drop during the hold, against an idle run's; through the shipped unit, refused",
      "fix round R4: host inodes a run pins by mapping, through the shipped unit: after the host walks /usr, the slab a drop of the inode and dentry caches during the hold leaves, against an idle run's and less each run's own, is within what CAGE-24 budgets for each inode mapped (INODE_PIN and the dentry slab) and within its term; Landlock refused",
      "fix round R5: host inodes a run pins by mapping when its walk is paced among the host's walk of another ext4 file system, through the shipped unit: the slab a drop leaves, against an idle run's with the same host walk, is within CAGE-24's inode and dentry terms counted with that file system mounted",
      "fix round R2: kernel memory a run holds beyond its charge, through calls it may make, is at most UNCHARGED_PER_RUN; through listen and F_SETOWN, which the launcher denies, it is more",
      "data a run queues unread in its Unix socket buffers, measured on the host",
      "a family module the runner does not turn off, unloaded first: a caged socketpair for its family loads nothing; without the launcher the same pair loads it, measured",
      "the bridging and VLAN socket ioctls, their modules unloaded first: a caged run's loads neither; without the launcher each loads its module, measured",
      "a file of a format the kernel does not know, run straight on the host: whether the kernel asks for a module, measured",
      "the calls the unit allows, systemd's group expanded on the runner less the unit's and the launcher's denies, are the reviewed list",
      "a lone static group of the dynamic user's name: what systemd runs a run as, measured",
      "a piped core_pattern is refused before any run; under one a caged crash does reach a helper on the host; then the pattern is set to one that is not a pipe",
    ),
  ),
  "packages/host-linux/test/launcher.test.ts": groups(
    group(
      () => process.platform !== "linux" || process.arch !== "x64",
      "under the launcher each call and argument its filter denies gets its errno, high bits in a 32-bit argument included; without it each succeeds or reaches the kernel's code; every neighbour is answered the same",
      "the x32 and i386 entry points, the lowest x32 number included, kill the process under the launcher, and not without it",
      "the launcher builds with a C library whose kernel headers do not name setxattrat, and its filter is the same",
      "the program runs with an empty environment, under exactly one filter more than it had",
      "the launcher refuses, and runs nothing, without NoNewPrivs, without a program, when its filter cannot be installed, or when the program cannot be run",
      "Node starts under the launcher, runs the cage's program and reads back the launcher's filter and its refusal of a lock",
    ),
    // Calls that can make the kernel load a module (CSR-WO-3005a R1): CI's runners only, never a developer's host.
    group(
      () => process.platform !== "linux" || process.arch !== "x64" || process.env["CLEARSEAL_MODULE_CALLS"] !== "1" || process.env["GITHUB_ACTIONS"] !== "true",
      "on CI's runners only: the socket families other than AF_UNIX, both ways, and under the launcher the bridging and VLAN ioctls and a vsock socket (each would ask the kernel for a module)",
    ),
  ),
  "packages/host-linux/test/hidepid-real.test.ts": groups(
    group(
      () => process.env["CLEARSEAL_HIDEPID"] !== "1",
      "another user's pid is counted as unreadable and the call answers; no reach is refused",
    ),
  ),
  "packages/host-linux/test/reach.test.ts": groups(
    group(
      offLinux,
      "the kernel reads and the file tools reach only their declared sinks, and every sink they reach is named",
      "each tool with an entry of its domain taken away goes red, naming the undeclared sink",
      "the service tools reach only their declared units through the binding, and a unit taken from a domain goes red",
    ),
  ),
  "packages/host-linux/test/reads.test.ts": groups(
    group(
      offLinux,
      "host.status, network.summary and disk.mounts read live /proc, each only the files its domain pins",
      "under each single-file domain the cage refuses every other /proc file, the node's own environment first",
      "process.list reads /proc's names and /proc/<pid>/status alone, lists at most its limit, in pid order",
      "process.list answers no command line: each process has its seven fields only, and this test's own arguments appear nowhere",
    ),
  ),
  "packages/core/test/containment/systemd.test.ts": groups(
    group(
      offLinux,
      "SYS-14 (R1): the facade a handler held ends with its call whatever cage is behind it, a cage factory's own included",
    ),
    group(
      () => process.platform !== "linux" || process.env["CLEARSEAL_SYSTEMD_TESTS"] !== "1",
      "SYS-5, §3: against the real systemctl, each such name is shown as its own not-found unit, never read as an option",
    ),
  ),
  "packages/core/test/containment/truncate.test.ts": groups(
    group(
      offWindows,
      "CNT-11 on Windows (D9, as measured on the CI runner): a w open of a hidden file is EPERM through Node's own open(w), from its CREATE_ALWAYS, and opens and is emptied through the cage",
    ),
  ),
  "packages/core/test/boundary/supply-boundary.test.ts": groups(
    group(
      onWindows,
      "red-proof F68: a named pipe anywhere in an edition's tree is refused by name, before anything is read, by the static rules and by the export check alone",
    ),
  ),
  "packages/core/test/containment/windows-links.test.ts": groups(
    group(
      onWindows,
      "adversarial A9: a link to a directory whose real path is longer than PATH_MAX is refused before a write open truncates anything outside",
    ),
  ),
  "packages/core/test/node/operator-files.test.ts": groups(
    group(
      onWindows,
      "resolved through links: a root that is a link to the directory holding the audit files refuses start",
    ),
    group(offLinux, "CNT-17 (CSR-WO-3000 R1-3): a root that is a link into /proc, or to /, refuses start, naming the root and where it leads"),
  ),
  "packages/core/test/pinning/vectors.test.ts": groups(
    group(
      onWindows,
      "a program that answers the version probe as Python 3 would, and is no Python, is refused",
      "a program that prints exactly what the R6 probe expected, whatever it is asked, is refused",
    ),
  ),
  "packages/core/test/release/digest.test.ts": groups(
    group(
      onWindows,
      "an entry whose name is not UTF-8 is refused, so no link hides behind a twin its name decodes to",
      "a pipe inside a package is refused",
    ),
    group(
      offWindows,
      "a junction to a volume GUID path is refused, though lstat reports it as a directory",
    ),
  ),
  "packages/core/test/release/attach.test.ts": groups(
    group(
      onWindows,
      "a tree's link with a forged line in its name is refused printably, by the digest command",
    ),
  ),
  "packages/core/test/node/release-start.test.ts": groups(
    group(
      onWindows,
      "SIGUSR1 opens no inspector on a verified node",
    ),
  ),
  "packages/teaching/test/writing.test.ts": groups(
    group(
      onWindows,
      "a FIFO is refused without blocking",
    ),
  ),
  "packages/host-linux/test/cage.test.ts": groups(
    group(
      offLinux,
      "fix round R5: a link is followed to its end however many hops, and a mount point another file system covers is not read for its count",
    ),
  ),
  // CSR-WO-3005a R5: a directory's mode keeps its entries from being removed only off Windows, and not for root.
  "packages/core/test/tooling/runner.test.ts": groups(
    group(
      () => process.platform === "win32" || process.getuid?.() === 0,
      "a directory the run cannot remove is reported after the tests' failures, never in place of them",
    ),
  ),
});

/** Whether a skip of `name` in `file` (a path from the repository root, with forward slashes) is declared, and its
 *  condition holds. */
export const declaredSkip = (/** @type {string} */ file, /** @type {string} */ name) =>
  Object.hasOwn(DECLARED_SKIPS, file) && (DECLARED_SKIPS[file] ?? []).some((g) => g.tests.includes(name) && g.holds());
