# CSR-WO-3003 — Core seams for the Linux edition

> **Status: built, merged `c0fdd7c` (PR #163) on 2026-12-20, after an external red team and ten fix rounds (R1–R10,
> recorded at class level in its FEEDBACK §9–§18), on the gate's rulings and its stopping rule.** Kept below as it was
> fired. Fired on the gate's rulings of 2026-12-17 (G1, G2, G3). From `CSR-WO-3000`'s flag-and-stop
> (PR #161, its FEEDBACK §0–§2, F1–F7). The Linux edition needs five things the core does not have. This work order
> builds them in the core, and `CSR-WO-3000` (amended) then builds the edition on them.
>
> **Security-critical.** It puts process spawning into the core for the first time (G1) and touches the cage, the audit
> anchor and the canonical form. The architect reviews it, and an external red team runs before merge (the gate's
> ruling, under the cadence ruling's first exception: it changes the cage).

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main`. **Branch:** `wo/CSR-WO-3003`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session. **Phase:** P3 (core work the edition
needs).

**Grounds:**
- `CSR-WO-3000`'s FEEDBACK (PR #161; read it in full first): §0.1 (where each tool's data comes from), §0.2 (the fixed
  invocation by every route), §0.3 (the journal measured), §0.4 and F1–F7.
- `docs/northstar.md`: N1, N2, N3 (the canonical form), N5, N7 (no exec, and exec never claims a domain).
- `docs/architecture.md` §5 (*Audit store and anchoring*, amended 2026-12-17; *Where OS primitives live*; *File
  fence*), §10 (2026-12-17).
- `docs/canonical-form.md` (version 2), `containment/` (`cage.ts`, `domain.ts`, `harness.ts`, `RULES.md`),
  `audit/` (`config.ts`, `store.ts`, `RULES.md`), `node/start.ts`, `test/boundary/`.

## The rulings this builds

- **G1 (the gate):** a **core-owned** systemd binding. The core holds one fixed program per operation. The only variable
  is the unit name, which must equal a pinned `svc:` entry. Editions still never import `node:child_process`, and the
  supply-boundary test keeps refusing it. The edition-supplied cage (F1's alternative) is not taken.
- **G2 (the gate):** the system journal is the audit **anchor**, never the contracted row store, because it never
  acknowledges a row. Rows may be mirrored to it best effort. The JSON-lines store keeps `append`'s contract.
  Architecture §5 and P3's exit clause are amended accordingly.
- **G3 (the gate):** the `svc:` grammar widens to systemd's unit-name set, as a canonical-form version bump.
- **F2 (the architect):** the cage gains `list(dir)`. `statfs` is not built: the disk summary ships mounts only, and
  usage is backlog.
- **F4 (the architect):** `startNode` builds an edition's definitions from its validated settings before the pin gate
  hashes them.
- **F7 (the architect):** the supply-boundary test's `cage` kind is brought in line with the `Cage` interface.

## Build

### 1. The systemd binding (G1)

- A core module behind `cage.service(unit)`, for three operations:
  - **show:** a fixed, small set of properties (load state, active state, sub-state, and the main process id if any);
  - **restart:** the unit;
  - **journal:** a bounded number of lines for the unit, since a bounded time.
- **Fixed programs.** Absolute paths, resolved and checked at start: a regular file owned by root and writable by no one
  else; start refused otherwise. Never a `PATH` lookup.
- **Fixed argument vectors.** No shell. The unit name is the only variable, and it is placed where the program cannot
  read it as an option: after `--`, or as a `--unit=` value. Show by test that a unit spelled like an option cannot
  become one. Any other value in a vector (line count, time) is a number the core formats from a bounded integer,
  never caller text.
- **A fixed child environment:** empty but for what the program needs (`LANG=C`, measured). Nothing inherited.
- A timeout and an output cap on every call. A non-zero exit, a timeout or a cap is a refusal with a reason the caller
  sees and the audit records.
- **Only pinned units.** The unit must equal, byte for byte, an `svc:` entry of the calling tool's pinned domain. That
  holds before anything is spawned.
- **Audited:** each call is a named audit event (operation, unit, outcome).
- **The reach harness** declares a `spawn` reach as inside the domain only when it is this binding's own, for a declared
  `svc:` entry. Every other child process stays undeclared, `arbitrary_exec` included. The supply-boundary test still
  refuses `node:child_process` in an edition.
- A node on a host without the service manager refuses at start any tool whose domain names an `svc:` entry. No silent
  no-op.

### 2. The journal as the anchor (G2)

- An anchor setting the core reads before any edition loads: `file` (today's `FileAnchor`, the default) or
  `stdout-journal`. Under `stdout-journal`, each checkpoint line is written synchronously to the process's own standard
  output, which `-3001`'s unit connects to the journal. No spawn, no socket.
- An optional best-effort mirror of each row to the same descriptor, after the JSON-lines write. A failed mirror never
  throws and never changes `append`'s outcome; it is counted, and the count is visible in the health detail or a
  periodic audit row (choose, and say why).
- `audit verify` reads an anchor exported from the journal as a file. Choose the export form, document the command, and
  prove `verify` on it: a clean chain, a truncated one, a dropped checkpoint (reported as AU-12's widened window).

### 3. The `svc:` grammar widened (G3)

- systemd's unit-name set (`systemd.unit(5)`): ASCII letters of either case, digits, `:`, `-`, `_`, `.`, `\`, `@`, up
  to 256 characters, with a unit-type suffix. Write the rule in `docs/canonical-form.md` as **version 3**, with its
  vectors from both runtimes, as version 2 was done.
- What happens to a version-2 manifest is the spec's choice, stated and tested: refused with a clear re-pin message
  (as version 1 was), or verified under its own version. Silent acceptance under different rules is never an option.
- The grammar refuses a name that begins with `-`, whatever systemd accepts. The binding's option-injection test (§1)
  includes the names the wider grammar allows: `\x2d`, `@`, `:`, upper case, 256 characters.

### 4. `Cage.list(dir)` (F2)

- Judged like a read-mode open: the real path beneath a root of the tool's domain, no final link followed, a directory,
  recorded as an `fs` reach in mode `r`.
- Returns names only, sorted, bounded by a count the core sets (refuse past it; never truncate silently).
- `RULES.md` entries, red-proofs, deletion rows.

### 5. `definitions(config)` (F4)

- `startNode` accepts an edition's definitions as a function of its validated settings, called once at start, before
  the pin gate hashes anything. The operator's manifest then pins the operator's own root and units.
- A static array keeps working (the teaching edition does not change).
- The settings stay the core's capture (the edition still reads no environment).

### 6. The supply-boundary `cage` kind (F7)

The kind's required members match the `Cage` interface (`replace`, and `list` once added). A test fails if they drift.

## Tests

Every new control has a red-proof and a deletion row, and the coverage detector stays green. At least:
- an unpinned unit, a unit spelled as an option, a unit outside the grammar: refused, nothing spawned;
- a program path that is a link, writable by others, or missing: start refused;
- the harness: the binding's spawn admitted for a declared unit; any other spawn, and the same spawn for an undeclared
  unit, red;
- the anchor: `stdout-journal` writes each checkpoint once; a failed mirror leaves `append`'s result unchanged;
  `verify` on the exported anchor;
- the canonical form: version-3 vectors from both runtimes; the version-2 behaviour as chosen;
- `list`: beneath-only, a final link refused, a link to a directory outside refused, the bound refused;
- `definitions(config)`: the pinned definition is the one built from the settings, and a change of settings is drift.

On CI, the binding's tests that need a real service manager run on the Linux runner against a transient unit the test
creates and removes, and never restart anything else. Say what they skip on Windows, and why.

## Scope fence

- No edition package (that is `-3000` amended). No install script or unit (that is `-3001`).
- No D-Bus client, no new native dependency.
- No exec tool, and no caller text in any argument vector.
- No production host. On the build host, nothing but transient units the tests create.

## Flag-and-stop

Stop and say so when:
- the unit name cannot be made safe in an argument vector for one of the three programs;
- a version-2 manifest would be accepted under the version-3 rules without an explicit decision;
- `audit verify` cannot read the journal-exported anchor without new trust in the exporting user;
- anything would put a real key, host name or fleet name in the repository.

## Adversarial and reduction passes

A fresh subagent attacks the binding as a caller with a valid token and as a hostile edition: option injection through
the unit name, a unit alias or a symbolic link in the unit path, environment leakage into the child, a long or slow
child, a program swapped after start, a spawn smuggled through the harness. Then a reduction pass sized to the diff.
Report both in FEEDBACK. The external red team follows before merge.

## Kickoff prompt

`/goal`:
> The core gains a core-owned systemd binding behind cage.service (show, restart and journal for a pinned unit only, fixed programs and argument vectors, no shell, audited, declared by the reach harness), the journal as an optional anchor through the process's own stdout with a best-effort row mirror and audit verify on the exported anchor, the svc grammar widened as canonical form version 3 with vectors from both runtimes, Cage.list, definitions built from validated settings before pinning, and the supply-boundary cage kind matched to the interface, every control with a deletion row. Parked as one unmerged PR from wo/CSR-WO-3003 with CI green, or stopped at a flag-and-stop with the question in FEEDBACK.

Kickoff:
- Sync from live `main` and branch `wo/CSR-WO-3003`.
- Read `CSR-WO-3000`'s FEEDBACK in PR #161 in full, then this WO.
- Build items 1 to 6; run the adversarial subagent and a reduction pass; report both in FEEDBACK.
- Report the PR link and the green run. Do not merge: an external red team runs first.
