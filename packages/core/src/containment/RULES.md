# Containment: the cage's file rules added since `-1006` (CSR-WO-2013)

The cage (`cage.ts`) is the only way a handler touches a file. Its matching rules, its three layers around an
open, and their stated limits are in `RecordingCage.open`'s comment and in architecture §5 *Containment
matching*. This file holds the rules `-2013` added. Each has its red-proof and a control-deletion row
(`test/deletion/controls.json`).

The in-process cage is **not an OS boundary**. A handler that calls `fs` directly bypasses it. The reach
harness catches that in tests, and an edition's OS cage stops it in production.

## The post-open check judges the descriptor (CSR-WO-2013 §1.2)

| Rule | Statement | Red-proof |
|---|---|---|
| CNT-1 | On Linux, after every open, a descriptor whose kernel name (`/proc/self/fd/N`) ends in ` (deleted)` is closed and the reach refused, whether or not a file of that name exists. That suffix is how the kernel names a file whose last name is gone. A file of that name planted in a root would otherwise resolve inside it (`-2005` adversarial 6). | the note hard-linked at `<name> (deleted)`, its own name removed after the open: refused, though dev/ino match (`test/containment/post-open.test.ts`) |
| CNT-2 | On Linux, after every open, `fstat` of the descriptor must equal `lstat` of its name's real path on dev and ino (both read as `bigint`), or the descriptor is closed and the reach refused. The name judged inside a root is then the file held. | a descriptor whose `fstat` is another file than its name: refused. A separate file planted at `<name> (deleted)` is refused by both CNT-1 and CNT-2 |
| CNT-3 | On macOS and Windows none of CNT-1, CNT-2 or the real-path check after the open runs: there is no `/proc`. Today's behaviour is kept and no check is invented that the platform cannot back. The check before the open and the descriptor's regular-file check still apply. | each CNT-1 and CNT-2 case opens there (asserted on the macOS and Windows CI runners) |

**What CNT-1 and CNT-2 change for a reader.** `/proc` follows the inode, so a file renamed after the open
is still the file held, and the open succeeds (asserted). A file unlinked between the open and the check is
refused. A `replace` that lands just as a reader opens the old file can therefore refuse that reader, in that
narrow window only. The reader is refused, never served a part.
