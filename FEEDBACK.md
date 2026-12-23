# FEEDBACK: CSR-WO-3000 (the Linux host edition's tool set): the build

Branch `wo/CSR-WO-3000` (PR #161), with live `main` merged in at `a2561e1` by a merge commit (`8ccbb84`). The first
run, which stopped at the flag-and-stop with nothing built, keeps its FEEDBACK in `9dcb82b`; its §0.1 is the data-source
measurement this build starts from. `main`'s FEEDBACK at the merge was `-3004`'s and `-3004a`'s; it stays in `a2561e1`.
Measured on Node v24.21.0 on the build host (Linux 7.0, 2026-12-23 UTC) and on CI's runners where named. No system
service was shown, restarted or read on the build host: every service and journal test runs against stub programs.
Every commit's author and committer is the project bot's noreply address.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## 0. Measured first

### 0.1 Where each tool's data comes from

Through the core's `RecordingCage` (from the built core), on the build host:

| Tool | Source | Domain | Build host |
|---|---|---|---|
| `host.status` | `/proc/uptime`, `/proc/loadavg`, `/proc/meminfo` | one `fs:` root per file | each read, 0.4 to 2.2 ms |
| `network.summary` | `/proc/net/dev`; `/proc/net/tcp`, `tcp6`, `udp`, `udp6` (bound sockets, local address only) | one `fs:` root per file | each read; `/proc/net` is a link to `/proc/self/net`, followed once when the root is registered |
| `disk.mounts` | `/proc/self/mountinfo` (mounts only; usage is backlog, as amended) | `fs:/proc/self/mountinfo` | read |
| `process.list` | `cage.list("/proc")`, then `/proc/<pid>/status` for each pid | `fs:/proc` (§0.5) | 105 names, 41 pids, every status read in 11 ms; `/proc` is mounted `hidepid=invisible` here, so only the service user's own processes |
| `file.read`, `dir.list` | `cage.open(<root>/<path>, "r")`, `cage.list(<root>/<path>)` | `fs:<root>` | as the teaching edition, and CNT-13 to CNT-15 |
| `file.create` | `cage.open(<root>/<path>, "wx")` | `fs:<root>` | as the teaching edition's create-only write |
| `service.status`, `service.journal` | `cage.service(unit).show()`, `.journal({ lines, sinceSeconds })` | `svc:<unit>` per read unit | stubs only (§0.6) |
| `service.restart` | `cage.service(unit).restart()`, then `.show()` | `svc:<unit>` per restart unit | stubs only (§0.6) |

Under a single-file root the cage refuses `/proc/self/environ` (measured), as the amendment wants. The first run measured
the same files on CI's runner (196 pids visible there, no `hidepid`); the edition's suite reads them there again on
every run (§6).

### 0.2 The fixed invocation: the core's binding, not the edition's

The first run's F1 is answered by `-3003`'s core binding (`containment/RULES.md` SYS-1 to SYS-22). Every service tool
calls `ctx.cage.service(unit)` and nothing else: the program paths, the argument vectors and the unit check are the
core's. The edition imports no built-in at all (`"builtins": []`), spawns nothing and opens no socket. No tool is
`arbitrary_exec`, so the first flag clause does not fire.

### 0.3 The journal backend: the core's anchor

As amended on 2026-12-17, the journal is `-3003`'s core audit anchor (`AUDIT_ANCHOR_SINK=stdout-journal`, rows mirrored
best effort with `AUDIT_JOURNAL_MIRROR=on`, AU-28 and AU-29), and this edition builds no `AuditStore`. The README says
how an operator configures it. `append`'s contract is unchanged, so the second flag clause does not fire.

### 0.4 Numbers without `Math`, `Number`, `parseInt`, `Set` or `BigInt`

No name is added to `PERMITTED_GLOBALS`. A decimal field from `/proc` is matched against a strict pattern (digits, an
optional fraction) and only then given to `JSON.parse`, which is permitted. A hexadecimal field (a socket's address and
port) is read digit by digit from a fixed table. Counters that can pass 2^53 (an interface's byte and packet counts)
are answered as exact decimal strings, never rounded. Collections are `Map`s and arrays.

### 0.5 The process list needs `fs:/proc`, which the amendment rules out

The 2026-12-17 amendment says the process list uses `Cage.list`, and that each `/proc` read pins single-file roots,
never `fs:/proc`, because `fs:/proc` reaches `/proc/self/environ`. Both can't hold for the process list: listing
`/proc` needs a root at `/proc`, and the pids are not known when the domain is pinned. Measured: under `fs:/proc` the
cage lists `/proc` and reads `/proc/<pid>/status`, and it also reads `/proc/self/environ`. F1 (§2) is the question. This
build gives `process.list` the domain `fs:/proc`. Its handler reads only `/proc`'s names and `/proc/<pid>/status` for
names that are all digits, and the reach test holds it to those.

### 0.6 Tests never touch a real service

- On the build host, unprivileged user namespaces are refused (`unshare -rm`: "write failed /proc/self/uid_map:
  Operation not permitted"; the kernel's AppArmor restriction on unprivileged user namespaces is on), so a private
  namespace is not available. Every service and journal test uses stub programs, as the core's own systemd tests do
  (`SystemdBinding.open` with programs the test wrote, owned by the test's user).
- A node started by `startNodeFromEnv` builds its registry with the core's own cage factory, which opens the real
  binding when a tool pins an `svc:` unit (`node/start.ts`). So a node started end to end in these tests serves the tools
  with no `svc:` entry, and the service tools are served end to end through the core's pin gate, registry and transport
  with the stub binding (`pinForTest` with `cageFor`, as `systemd.test.ts` SYS-9 does). No core change is made for this.

### 0.7 Settings

`definitions(settings)` (NODE-1) builds the tools from three settings, each refused at start when malformed:
- `HOSTLINUX_ROOT`, the fenced root, by default `/srv/clearseal/host-linux/files`;
- `HOSTLINUX_UNITS`, the units `service.status` and `service.journal` may read;
- `HOSTLINUX_RESTART_UNITS`, the units `service.restart` may restart: its containment domain is that list.

A service tool is defined only when its list is set. A unit is drawn from the pinned list by the input schema's `enum`,
never free text. The committed manifest (`pins/host-linux.json`) pins the defaults, so it holds the seven tools that need
no unit; an operator who names units pins their own.
