# CSR-WO-3000 — The Linux host edition's tool set

> **Status: merged `9ca0e3e` (PR #161, 2026-12-24) on the gate's ruling, after an external red team, two fix rounds (R1, R2) and two re-tests (FEEDBACK §9 to §11).** Its Lows are backlog. Earlier status, kept for the record: written; stopped 2026-12-17 (PR #161); amended the same day, fireable once `CSR-WO-3003` merges. P3's first build, in the order the gate set on 2026-12-16 (`-6000` → `-3000` → `-6001` →
> `-3002` → `-3001`); it may go ahead of `-6000` on the gate's word while `-6000`'s inputs are set up.
>
> **Classed security-critical:** it is the first edition that acts on a real host (service restarts, file writes).
> The architect reviews it, and recommends an external red team before merge under the cadence ruling's second
> exception (a work order the architect names, with this reason); the gate decides.

## Amended 2026-12-23 (read first; overrides the 2026-12-17 amendment where they differ)

**Status line:** written; amended twice; fireable now. `-3003` merged at `c0fdd7c`, `-3004` at `2030f22`, `-3004a` at
`ec7ec6c` (PR #168).

What `-3004` and `-3004a` changed for any edition, this one included (node/RULES.md is the authority):

- **One loader, checked first (NODE-12).** The node's start, `pin` and the supply check all load an edition through the
  core's one loader, which runs the static rules on the exact files it loads and loads nothing while any finding stands.
  An edition that does not pass `npm run boundary` does not start. Build against it from the first commit.
- **JavaScript in the module goal only (NODE-9).** The node loads `.js` the walk read, hashed at start; every file is
  parsed as an ES module. No `then` export, no conditional exports, no `.ts` at load.
- **Free names by allowlist (rule (c)).** A name the file does not bind must be one of `PERMITTED_GLOBALS`
  (`node/edition-check.ts`; today: Array, Date, Error, JSON, Map, Object, Promise, RegExp, String, Symbol, undefined,
  AbortSignal, Buffer, Event, TextDecoder, clearImmediate, clearTimeout, console, crypto, performance, setImmediate,
  setTimeout). **`Math`, `Number`, `Set`, `parseInt`, `BigInt` are not on it.** Parsing `/proc` text needs number
  handling: either write it with what is permitted, or add a name through the documented process (why it is needed,
  that it reaches no forbidden or withheld capability, a test), in its own commit, named in FEEDBACK §0.
- **Built-ins only as declared (NODE-10).** `"builtins": []` in `package.json` is expected for this edition: every host
  read goes through the cage or the systemd binding.
- **What the lockdown removes (NODE-11, NODE-13 and the rest):** `process`, network globals, `SharedArrayBuffer`,
  `Atomics`, `WebAssembly`, `BroadcastChannel`, `navigator`, `WeakRef`, `FinalizationRegistry`, the compression streams,
  `ArrayBuffer.prototype.transfer` and `transferToFixedLength`, the legacy `RegExp` statics. An unclassed global stops
  the start.
- **What the cage hands back (SYS-20, SYS-21, and `-3004a` round 2's result gate):** bytes the cage copied, and frozen
  plain records and errors; `stat` answers a record with mode bits, never Node's `Stats`; a close resolves with
  nothing. Tests compare plain data, never `instanceof` a Node class.
- **Pinning:** `npm run pin -- approve --edition <dir>` loads the edition in the core's locked-down child; there is no
  in-process import path to use instead.
- **Stated limit, carried into this edition's README:** installed edition code is trusted code. The supply boundary and
  lockdown are defense in depth against a hostile edition, not a trust boundary (`architecture.md` §4); editions in
  their own process is a backlog work order.

Unchanged: the tools, the fine-grained rule, no exec, the symlink test, create-only writes, single-file `/proc` roots,
the classed-security-critical status and the gate's red-team call before merge.

## Amended 2026-12-17 (read first)

The first run stopped at this WO's flag-and-stop, with nothing built (PR #161; its FEEDBACK is the measurement). This
amendment overrides the text below wherever they differ.

- **Built on `CSR-WO-3003`**, which must be merged first: service status, journal and restart go through the core's
  systemd binding behind `cage.service` (never a spawn or socket in the edition); the directory list and the process list
  use `Cage.list`; the root and the unit allowlist are operator settings built into the definitions before pinning
  (`definitions(config)`); the `svc:` grammar is canonical form version 3.
- **The journal backend is not this WO's.** `-3003` builds the journal as the core's audit anchor. This edition builds no
  `AuditStore`.
- **Data sources** are §0.1 of the stopped run's FEEDBACK: `/proc` and cgroup files through the cage, and the binding.
  Each `/proc` read pins **single-file roots** (`fs:/proc/uptime`, …), never `fs:/proc`, which reaches
  `/proc/self/environ`.
- **Disk summary: mounts only** (`/proc/self/mountinfo`). Usage is backlog.
- **File write is create-only, under `owned_state`** (CAP-5: an in-place overwrite leaves no earlier version, so its
  one-line basis cannot be stated). An overwrite, if wanted, is a separate tool tagged `state_change`.
- **No opt-in modes.** The process list carries no command-line arguments, and the network summary no peer addresses.
  There is no tool that adds them.
- **The symlink test, corrected:** a symbolic link to a directory that leads *outside* the root is refused (the cage
  judges the real path; a link to a directory inside the root is admitted). `..` and an absolute path are refused by the
  pinned input schema.
- The process list states in its README that a host mounting `/proc` with `hidepid` shows only the service user's own
  processes.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main`. **Branch:** `wo/CSR-WO-3000`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session. **Phase:** P3.

**Grounds:**
- `docs/northstar.md`: N1 (every tool through the core's gate), N2 (fail closed), N6, N7 (no exec, and exec never
  claims a containment domain), N8.
- `docs/architecture.md` §3.3 (*Linux host*), §4 (the core ↔ edition supply boundary), §8, and the rulings in §10.
- `docs/roadmap.md` P3: `-3000`'s line, its fine-grained amendment of 2026-12-16, and P3's exit gate.
- The teaching edition (`packages/teaching`), as the pattern for how an edition tags, pins and serves its tools.
- `packages/core/src/containment/` (the cage, CNT-1…CNT-n) and `packages/core/src/audit/store.ts` (`AuditStore`,
  `AnchorSink`; AU-12 names the OS log as P3's anchor).

## The tools

A new package, `packages/host-linux`, an edition like `packages/teaching`: every tool admitted by the core's pin gate
from a committed manifest, never served around it.

- **Reads (`read_only`):** host status (uptime, load, memory), service status for one unit, the journal for one unit
  (bounded lines, bounded time), the process list (bounded, no command-line arguments by default: they carry
  secrets), disk summary, network summary (interfaces and listening sockets, no peer addresses by default).
- **Files, fenced to one configured root, through the core's cage:** read a file; write a file (`owned_state`, with its
  one-line recoverability basis); list a directory. Real-path resolution, beneath-only, no final symlink followed. **A
  symlink planted inside the root that points outside it is refused**: a required negative test, and P3's exit clause.
- **Service restart (`state_change`):** bounded to a declared allowlist of units; its containment domain *is* that list.
  A unit not on the list is refused before anything runs.

**Fine-grained** (the roadmap's 2026-12-16 amendment): one action per tool, never a mode argument that widens a tool
(no `files` tool with `op: read|write`), so that P6's map can grant a caller one action without another. Every
argument is bounded by the pinned schema; a unit name is drawn from the allowlist, never free text.

**No exec** (N7). No tool runs a caller-supplied program or argument. The edition's manifest contains no
`arbitrary_exec` entry: a test asserts it (P3's exit clause).

## Build

### 0. Answer first, in FEEDBACK §0

For each tool, **where its data comes from**, measured on the build host and on CI's Linux runner:
- prefer the kernel's own interfaces (`/proc`, `/sys`) read through the cage or a declared read-only sink;
- where a host program is unavoidable (the journal, a service restart), a **fixed program path and fixed argument
  vector**, no shell, no caller text in it, declared as a sink the reach test proves, or the service manager's bus
  interface if one is reachable without a new native dependency. Weigh both and say which each tool uses and why.

**If the core's capability model cannot express a fixed-argument program invocation without classifying it as
`arbitrary_exec`, stop** (below). That is a core ruling, not an edition's workaround.

For the journal `AuditStore` backend: `AuditStore.append` is synchronous and must throw if the row cannot be written
(a node stops rather than serve unrecorded). Measure how a Node process can write the journal under that contract,
and whether the journal is better as the **anchor** (`AnchorSink`, AU-12's "the OS log in P3") than as the row store.
Recommend, with the hash chain, checkpoints and `audit verify` holding either way.

### 1. Build

- The package, its tools, its committed manifest (pinned like the teaching edition's), and its entry.
- Each tool's capability tag and containment domain; `owned_state` with its basis; the restart allowlist as an
  operator setting, read at start, refused at start when malformed.
- The journal backend as §0 recommends.
- The edition's README: what each tool reads or changes, its limits, and what an operator configures.

### 2. Tests (each with a deletion stub that turns it red)

- A symlink inside the fenced root pointing outside it: refused, for read, write and list.
- `..`, an absolute path, and a path through a symlinked directory: refused.
- A unit not on the allowlist: refused before anything runs; nothing spawned.
- The manifest holds no `arbitrary_exec` entry; a planted one is refused at construction.
- Each read's bounds (lines, time, count) hold; the process list carries no arguments by default.
- The reach test names every sink each tool touches, and goes red on an undeclared one.
- The journal backend: a row written is read back; a write that fails throws; `audit verify` on the journal's record
  holds and reports a truncation.
- Control-deletion rows for every new control, and the coverage detector green.

### 3. CI

The edition's suite on CI's Linux runner. Tests that need a real service manager or journal say so, and skip only
where the runner has none, naming why; on the Linux runner they run.

## Scope fence

- No change to the core's behaviour. A core change the edition needs is a stop, not an edit.
- No exec tool, and nothing that takes caller text into a program's arguments.
- No new runtime dependency with native code. Any new dependency is past the two-week age floor and audited.
- No install script, service unit or deploy step: that is `-3001`. No cage fixture: that is `-3002`.
- No real host but the build host and CI's runner; no production node.

## Flag-and-stop

Stop and say so when:
- a tool cannot be written without exec, or the core classifies its fixed invocation as `arbitrary_exec`;
- the journal cannot be written under `append`'s synchronous contract without weakening it;
- a tool would need a core change;
- anything would put a real key, host name or fleet name in the repository.

## Adversarial and reduction passes

A fresh subagent attacks the edition as a caller with a valid token: escape the fenced root (symlinks, `..`, a race
between check and use, a hard link, a bind mount), restart a unit off the list (case, a suffix, a unit alias, a
template instance), smuggle program arguments through any field, and read a secret through the process list or the
journal. Then a reduction pass sized to the diff. Report both in FEEDBACK.

## Kickoff prompt

`/goal`:
> packages/host-linux serves the Linux edition's fine-grained tools (host, service and journal reads, process, disk and network summaries, file read, write and list fenced to one root through the core's cage, and restarts bounded to a declared unit allowlist) through the core's pin gate, with no exec and no arbitrary_exec in its manifest, a symlink escape refused, a journal audit backend, and every control with a deletion row. Parked as one unmerged PR from wo/CSR-WO-3000 with CI green, or stopped at a flag-and-stop with the question in FEEDBACK.

Kickoff:
- Sync from live `main` and branch `wo/CSR-WO-3000`.
- Read this WO, then architecture §3.3, §4 and §8, the teaching edition, `containment/` and `audit/store.ts`.
- Answer §0 first, with measurements.
- Build; run the adversarial subagent and a reduction pass; report both in FEEDBACK.
- Report the PR link and the green run. Do not merge.
