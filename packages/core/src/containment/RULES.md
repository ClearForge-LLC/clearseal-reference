# Containment: the cage's file rules added by CSR-WO-2013

The cage (`cage.ts`) is the only way a handler touches a file. Its matching rules, its three layers around an
open, and their stated limits are in `RecordingCage.open`'s comment and in architecture §5 *Containment
matching*. This file holds the rules `-2013` added. Each has its red-proof and a control-deletion row
(`test/deletion/controls.json`).

The in-process cage is **not an OS boundary**. A handler that calls `fs` directly bypasses it. The reach
harness catches that in tests, and an edition's OS cage stops it in production.

## The post-open check judges the descriptor (CSR-WO-2013 §1.2)

| Rule | Statement | Red-proof |
|---|---|---|
| CNT-1 | On Linux, after every open, a descriptor whose kernel name (`/proc/self/fd/N`) ends in ` (deleted)` is closed and the reach refused, whether or not a file of that name exists. That suffix is how the kernel names a file whose last name is gone. A file of that name planted in a root would otherwise resolve inside it (`-2005` adversarial 6). **Before the open too** (`-2013a` R5): on Linux `#admit` refuses a path whose leaf ends in ` (deleted)`, in any ASCII case (CSR-WO-2013c item 2: a case-folding directory resolves `x (DELETED)` to `x (deleted)`) and with or without a trailing slash, in every mode, before any open. **Since CSR-WO-2015 §1.3 item 1,** the leaf is judged as APR-21 judges identities (default-ignorable code points removed, NFKC, a Unicode case fold, upper then lower case; white space kept), so `x (del`U+200D`eted)` is refused too, as a case-folding directory may resolve it to `x (deleted)`, and so are `x （deleted）` and `x`U+00A0`(deleted)`, as a normalising file system (OpenZFS `normalization=formKC`) may (CSR-WO-2015 adversarial pass, 2). It only widens a refusal. A file system that aliases names otherwise, such as vfat and exFAT dropping trailing dots (`x (deleted).`, CSR-WO-2015 D5) or a vfat 8.3 short name, is not judged by name here: **since CSR-WO-2016 that class is closed by CNT-11**, which truncates nothing until the checks after the open have passed, so such an alias is refused after the open with its contents intact. The name check before the open stays because it is cheaper: `open(w)` makes no open at all, and `replace` refuses what `open` refuses. **Stated limit:** a file whose real name ends in ` (deleted)`, or does once ignorable code points are removed and case is folded, is refused, in every mode, on Linux. | the note hard-linked at `<name> (deleted)`, its own name removed after the open: refused, though dev/ino match. A leaf named `<x> (deleted)`: refused by `open` in modes `r` and `w` with no open made and nothing truncated, and by `replace` with nothing created; the same with U+200D, U+00AD, U+034F, U+FE0F or U+2060 inside the suffix, in any case, or with fullwidth or small parentheses, fullwidth letters, U+00A0 or U+3000, while `x`U+200B`(deleted)` and `x (deletedx)` are admitted (`test/containment/post-open.test.ts`) |
| CNT-2 | On Linux, after every open, `fstat` of the descriptor must equal `lstat` of its name's real path on dev and ino (both read as `bigint`), or the descriptor is closed and the reach refused. The name judged inside a root is then the file held. | a descriptor whose `fstat` is another file than its name: refused. A separate file planted at `<name> (deleted)` is refused by both CNT-1 and CNT-2 |
| CNT-3 | On Windows none of CNT-1, CNT-2 or the real-path check after the open runs: there is no `/proc`. Today's behaviour is kept and no check is invented that the platform cannot back. The check before the open and the descriptor's regular-file check still apply. Linux and Windows are the platforms this reference measures and claims; others are neither measured nor claimed. | each CNT-1 and CNT-2 case opens there (asserted on the Windows CI runner) |
| CNT-11 | **No truncation before the checks** (CSR-WO-2016 §1.1). A mode whose flags include `O_TRUNC` (`w`, `w+`, `wx`, `wx+`) is opened **without** it: `CageEffects.open` never receives `O_TRUNC`. Every check after the open runs on that descriptor (the regular-file check on every platform; CNT-1, CNT-2 and the real-path check on Linux), and only then is the same descriptor truncated, with `ftruncate(0)` (`FileHandle.truncate`). So a refusal after the open destroys nothing, on any root and whatever alias brought the open there. A truncate that fails closes the descriptor and passes its error through. **What a refusal leaves:** an existing file, whole; a file the open created (`O_CREAT` on a name that was absent), empty where it was created. The cage cannot know it made the file without `O_EXCL`, so it never unlinks by a name that may resolve elsewhere (CNT-8's rule), as before this rule. `wx` and `wx+` take the same path: the file is new, so the truncate changes nothing, and one path is simpler than two. `replace` is unchanged: it never opens its target, and its temporary file is opened `wx` through this `open`. On Windows the open without `O_TRUNC` and the truncate through the handle are shown on the CI runner. | a `w` and a `w+` open refused by the descriptor's regular-file check, on Linux and Windows: the contents intact; the same refusal with `O_TRUNC` put back on the open: the contents gone. The flags reaching `CageEffects.open` carry no `O_TRUNC` in any mode. An admitted `w`, `w+`, `wx` and `wx+` open: empty before any write, and only the bytes written after it. Linux: the note hard-linked at `<name> (deleted)` (CNT-1) and a file outside the root swapped in under the name: each refused, contents intact (`test/containment/truncate.test.ts`) |

**What CNT-1 and CNT-2 change for a reader.** `/proc` follows the inode, so a file renamed after the open
is still the file held, and the open succeeds (asserted). A file unlinked between the open and the check is
refused. A `replace` that lands just as a reader opens the old file can therefore refuse that reader. That is
not rare under load: in a tight loop of 2,000 replaces, 12 to 16% of concurrent `open("r")` calls were
refused (8 to 10% with the cage of `2f33756`, whose real-path check failed for the same unlinked files;
`-2013` adversarial 9). The reader is refused and audited, never served a part, and may try again.

## `replace`: a whole file, atomically or not at all (CSR-WO-2013 §1.1)

`Cage.replace(path, bytes)` writes a temporary file in the same directory and renames it over `path`. It
never truncates or writes an existing file in place. A reader sees the old file or the new one, a hard link
at `path` keeps its other name's bytes, and each writer's result is its whole bytes. It closes `-2005`'s D2
(a hard link whose name is removed after the open is written through) and the torn copy (a crash or a
second writer between a truncate and a write).

Measured on Linux and Windows, the two platforms this reference claims. Other platforms are neither
measured nor claimed.

| Rule | Statement | Red-proof |
|---|---|---|
| CNT-4 | `replace` judges `path` by the same code as a write-mode open of it (`#admit`), and records it as a reach in mode `w`. The domain must allow writes (a `read_only` tool's cage refuses), the leaf must be neither a link nor a non-regular file, and the real path must lie inside a root. A refusal is recorded, heard by the audit seam and thrown, and nothing is created. No new mode string. | a symbolic link at the path: refused, and its target unchanged. Also outside every root, a `read_only` cage and a directory at the path: each refused (`test/containment/replace.test.ts`) |
| CNT-5 | The temporary file is created through the cage's own `open` with mode `wx` (`O_CREAT\|O_EXCL`, and `O_NOFOLLOW` on POSIX), in the same directory, named `.clearseal-replace-` and 24 random hex digits. So it is checked and recorded like any open, and it can never be an existing file or a link. Every byte is written and synced before the rename. | an admitted replace records the path as `w` and its temporary file as `wx` |
| CNT-6 | Before the rename, the temporary file's descriptor is checked again as an open's is: a regular file, and on Linux CNT-1 and CNT-2 with the real path inside a root. Its name must also still name it (dev/ino; `-2013` adversarial 4). A temporary file moved, unlinked or swapped after its open is refused before anything is renamed. | the temporary file's directory moved outside the root and linked back: refused by the descriptor check alone (Linux). The temporary file renamed away inside the root and an outside file's hard link put at its name: refused by the name check alone. In both, the note is unchanged |
| CNT-7 | After the rename, `path` must name the temporary file's dev/ino and resolve inside a root, and the file written must have exactly one name (`nlink` 1; `-2013` adversarial 5), or a refusal naming `path` is recorded and thrown. **This is detection after the fact.** It undoes nothing: the write has already landed where the rename put it. On POSIX the directory is synced after the rename. Windows refuses to open a directory (measured: `EPERM`), so it is not synced there. **Stated cost (D1, ruled by the architect in `-2013a`: kept strict).** A replace that another process's rename supersedes before this check reports a refusal, although its bytes were whole. Measured on Linux at `-2013a`: 244 refusals in 1,200 replaces by two processes writing one path continuously (three runs of 400: 87, 83 and 74), about one in five. On Windows the same race shows as the rename failing with `EPERM` instead (243 of 400 in CI at `d50a948`). **What a caller of `replace` sees then (CSR-WO-2013b item 5):** until `-2013b`, a raw `EPERM` error. Since `-2013b`, the cage's refusal naming `path`, recorded and heard by the audit seam, on every platform. Nothing was renamed, so the old file is whole, and the temporary file is removed (CNT-8). A reader holding the file open on Windows causes the same refusal. On Linux a rename refused with `EPERM` (a sticky directory, an immutable file) is the same refusal. Within one process the teaching edition's lock prevents it: 0 refusals in 6,000 concurrent replaces (FEEDBACK, `-2013a`). Treating a written file with no name left (`nlink` 0) as superseded was not adopted: it would leave a racer's planted file unrecorded. | a rename that fails with `EPERM`: a refusal naming the path, heard by the audit seam, the note whole, no temporary file left (all platforms; on Windows also under a concurrent reader). A rename that lands somewhere else: refused, heard by the audit seam, the misplaced file left as it is. A directory component swapped for a symbolic link to outside: the write lands outside and is refused. The file written hard-linked outside the root after the rename: refused |
| CNT-8 | On any failure before the rename, the temporary file is removed, even if closing it fails, and the error passes through. It is removed by its name only if that name's real path still lies inside a root, checked first. A temporary file reached only through a name that now resolves outside every root is left where it lies, and the refusal or error passes through (`-2013a` R8). | a write that fails part way (`ENOSPC`, simulated on the handle): no temporary file is left, and the note is unchanged. The same with the close failing too. The temporary file's directory moved outside the root and linked back: refused, and the temporary file is still there, outside (Linux) |
| CNT-9 | The temporary file is made in `path`'s directory, so that directory's real path must lie inside a root. If it does not, as when the root is a single file, `replace` refuses at the start with a refusal naming `path`, before anything is created (`-2013a` R7), and before the path is recorded as an allowed reach: the refusal is the only reach recorded (CSR-WO-2013c item 5, the external red team's N7). Its other limits are stated below. | a root that is the note itself: refused naming the note, no temporary file opened, the note unchanged. The crash case (one temporary file left, the old file whole) and the measurements in `replace.test.ts` |
| CNT-10 | An existing file at `path` must be writable by this process (`access W_OK`), as `open(path, "w")` would need, or the replace fails as that open would (`EACCES`), and nothing is written. Its read, write and execute bits (never setuid, setgid or sticky) are set on the temporary file before any byte is written, so a private file stays private, even in a temporary file a crash leaves (`-2013` adversarial 1). On Windows the bits are not copied (only a read-only attribute exists, and a read-only file is refused). Its owner, ACLs and extended attributes are not kept; keeping them needs privilege. | a file the process may not write: refused, unchanged, no temporary file left. A `0600` file: still `0600` after the replace (POSIX) |

**CNT-9, what `replace` does not close.**
- **A root that is a single file cannot be replaced.** Its directory is outside the root, so no temporary
  file can be made beside it. It is refused up front, naming `path` (the row above). Declare the directory as
  the root to replace a file.
- **A directory component swapped for a symbolic link** between the check and the rename is followed by the
  rename, because Node has no `renameat`. CNT-7 detects it after the fact. It does not prevent it.
  Preventing it needs a rename resolved beneath a directory (`renameat2` on a descriptor, or `openat2` with
  `RESOLVE_BENEATH`). That is the edition OS cage's job (architecture §5), not this in-process cage's.
- **The landed file can be put back.** A racer who moves the landed file back to `path` (rather than
  linking it) after a directory swap leaves nothing for CNT-7 to see. The racer needs write access on both
  sides of the root, and could plant the same file directly.
- **A crash** between the temporary file's creation and the rename leaves the temporary file behind, under
  its fixed prefix. The old file is whole. Nothing removes the leftover file automatically.
- **A temporary file created outside a root.** If a directory component is swapped just before the
  temporary file's own `wx` open, the open creates the file outside the root before its post-open check
  refuses it, and the empty file stays there. This is `open`'s own stated limit in a write mode. Removing
  the file by a name that now resolves outside the root is not attempted.
- **A temporary file left outside.** When its directory is swapped for a link to outside after its open, CNT-6
  refuses before the rename, and CNT-8 leaves the file where it now lies rather than unlink it through that
  name. A racer who swaps the directory between CNT-8's check and the unlink still has it removed through the
  link: Node has no `unlinkat` on a directory descriptor. The file removed is then the cage's own temporary
  file or a file put at its random name, nothing else.
- **Two processes replacing one path.** Each result is one writer's whole bytes. But when one process's
  rename supersedes the other's before the other's CNT-7 check, that check finds the path naming a file it
  did not write. It records a refusal and throws, although its bytes were whole and simply replaced.
  - Measured on Linux: about one in five replaces (CNT-7's stated cost, ruled D1).
  - Within one process, the teaching edition holds one writer per path (`serialised`), so this does not
    arise there.
- **On Windows a rename over a file that another handle holds open fails** with `EPERM`. The replace is then
  refused by the cage (CNT-7, since `-2013b`), the old file stays whole and the temporary file is removed
  (CNT-8). So a concurrent reader can make a replace fail there.
- **Durability, not safety.** The temporary file and the directory are synced, but a platform's `fsync` is
  only as durable as its storage stack.
