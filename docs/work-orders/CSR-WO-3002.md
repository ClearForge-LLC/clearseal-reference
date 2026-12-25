# CSR-WO-3002 — The Linux per-process cage: spike, stop for the gate, then the fixture

> **Status: merged `9c9d44c` (PR #171, 2026-12-25) on the gate's ruling.** Part A measured and stopped; the gate ruled
> for a socket-activated systemd template installed at deploy (FEEDBACK §0.12) and **amended this work order's scope
> fence**: part B ships the template's two unit files as the fixture's own (`packages/host-linux/cage/`), CI installs
> them on its runner, and deploy stays `-3001`'s. Part B was built and went through an external red team, three fix
> rounds and two re-tests. By the gate's ruling (FEEDBACK §0.17) three kernel routes are stated limits until an
> argument-checking launcher closes them, a requirement before `-3005` runs any hostile child. The gate confirmed the
> architect's three refusals (a piped or socket core pattern, an architecture other than x86-64, a loaded TIPC
> module). Lows are backlog. Earlier status, kept for the record: written 2026-12-25 and fired on the gate's go, P3,
> after `-3000` in the order the gate set on 2026-12-16.
>
> **Part A is a spike** that measures and stops for the gate's ruling on the mechanism. **Part B builds the fixture**
> on the mechanism ruled, in the same work order and pull request, after the ruling. Part B is classed
> security-critical (it is the first thing that runs a program under a cage of the node's making); the architect
> reviews it and recommends an external red team before merge; the gate decides.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main`. **Branch:** `wo/CSR-WO-3002`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session. **Phase:** P3.

**Grounds:**
- `docs/northstar.md`: N1 (supply boundary), N2 (fail closed), N7 (no arbitrary exec by default).
- `docs/architecture.md` §3 (*Exec posture*: "Linux: a proven per-process cage, delivered as a test fixture in the
  edition"), §5 (the cage fixture is a unit-scoped sandbox applied per invocation, not the service unit's own sandbox),
  §8 row *Linux per-process cage (fixture)*, and the open question "whether a per-process egress cage on Linux is
  achievable with the service manager's sandboxing alone, or needs a namespace tool".
- `docs/roadmap.md`, P3's exit gate: "the fixture tool's egress attempt from inside the cage is blocked and the block
  is asserted by a test".
- `packages/core/src/containment/` (the cage, the systemd binding, SYS-1 to SYS-24) and `packages/host-linux`.
- `CSR-WO-3005` (proposed): editions in their own process builds on what this work order measures and rules.

## The question

A tool that must run a program (none does today: N7 forbids `arbitrary_exec` by default, and `-3000` runs only the
core's fixed systemd programs) needs a cage the kernel enforces, not one the node's own code enforces. Before one is
built, measure, not assume:

1. **Which mechanism holds.** For each candidate, measured on Linux:
   - (a) the service manager's own sandboxing, applied per invocation as a transient unit or scope: network
     (`PrivateNetwork`, `IPAddressDeny`, `RestrictAddressFamilies`), file system (`ProtectSystem`, `ProtectHome`,
     `TemporaryFileSystem`, `ReadOnlyPaths`, `InaccessiblePaths`), privilege (`NoNewPrivileges`,
     `CapabilityBoundingSet`, `SystemCallFilter`), resources (`MemoryMax`, `TasksMax`, `RuntimeMaxSec`);
   - (b) a namespace tool run by the node (unprivileged user, mount, network and pid namespaces, with a seccomp
     filter), for example `bwrap`, or the kernel's interfaces directly;
   - (c) both: (b) inside (a).
   For each: what a caged child can and cannot reach (egress by TCP, UDP, a Unix socket, an abstract socket, DNS, the
   host's loopback; the file system outside its root; the service manager's own socket and D-Bus; other processes;
   `/proc` and `/sys`); what it needs from the node's user and the host (privilege, polkit rules, kernel settings such
   as unprivileged user namespaces and AppArmor's restriction of them); its cost per invocation; and how it fails when
   a requirement is missing (refuse, or run uncaged).
2. **What the node must hold to make it.** Whether the node, as a non-root service user, can create the cage per
   invocation, and with what grant; and whether that grant itself widens what an edition in the node's process could
   do (the trusted-code limit, `SECURITY.md`).
3. **What `-3005` can reuse.** Whether the same mechanism can host a long-lived edition child with serialized data
   only, and what changes for a long-lived child (lifetime, restart, resource limits).

## Where it is measured

- **Never on the build host's real service manager, and never against a real unit.** The build host refuses
  unprivileged user namespaces (measured in `-3000`, §0.6); its real systemd is off limits.
- **CI's Linux runner** (it has systemd and `sudo`, as `systemd-real.test.ts` and the hidepid and kernel-fs namespace
  steps use), and **the disposable P3 host** if the gate provides one before part A ends. Measurements say where they
  ran, with the kernel, systemd version and the relevant settings. A measurement that could not be made says so; none
  is estimated.
- A TEMPORARY CI job may run part A's probes and is reverted in the same PR, as `-3000`'s §0 probe was.

## Part A: measure, then STOP

FEEDBACK §0 first: the table of (1) to (3) above, every cell measured or marked not measurable with the reason, and
the architect's recommendation. Then **stop**: park the PR with CI green and the question for the gate. Nothing in
part A changes the core's or the edition's behaviour, and nothing is served.

## Part B: the fixture, on the gate's ruling

Built only after the gate rules the mechanism:
- **`packages/host-linux/cage`**: a test fixture, not a served tool and not in any pinned manifest, that runs one
  fixed program under the ruled cage, per invocation, with a fixed argument vector, no shell, a minimal environment,
  a timeout and an output cap, as the core's systemd binding does. The cage's settings are fixed in code, never taken
  from a caller.
- **A fixture tool that attempts egress from inside the cage**, and tests that assert each attempt is blocked (TCP,
  UDP, Unix and abstract sockets, DNS, loopback), plus file system, process and privilege escapes the spike found
  reachable without the cage. Each test fails without the cage (a red-proof against the fixture with its cage turned
  off), and each control has a deletion row.
- **Fail closed:** where the host cannot make the ruled cage (a setting missing, a grant absent), the fixture refuses
  and says what is missing; it never runs uncaged.
- **The edition's README and the architecture's §8 row** state what the cage proves and what it does not, class-level.

## Scope fence

- No served tool runs a program. `arbitrary_exec` stays refused by default (N7). The fixture is a test fixture.
- No change to the core's decision of a call. A core change the fixture needs is a stop, not an edit.
- No new runtime dependency. A namespace tool is a host program the node checks (identity, owner, mode) as the
  systemd binding checks its programs, never a bundled binary; if part B needs one, the gate rules it.
- No install script, service unit or deploy step: that is `-3001`. No edition in its own process: that is `-3005`.
- No real service manager on the build host; no production node; stubs or CI's runner only.

## Flag-and-stop

Stop and say so when:
- part A's measurements are done (always: the ruling is the gate's);
- no mechanism blocks egress without privilege the architecture rules out, or without widening what code in the
  node's process can do;
- a measurement needs the build host's real service manager or a real unit;
- anything would put a real key, host name or fleet name in the repository.

## Adversarial and reduction passes

Part B: a fresh subagent attacks the fixture as the program inside the cage: reach the network by any family, the
host's loopback, the service manager, D-Bus, another process, a file outside the root; raise privilege; outlive the
timeout; exhaust memory or processes. Then a reduction pass sized to the diff. Report both in FEEDBACK.

## Kickoff prompt

`/goal`:
> CSR-WO-3002 part A: measure the Linux per-process cage (the service manager's sandboxing per invocation, a namespace tool, or both) on CI's runner, never the build host's real service manager, and stop with FEEDBACK §0's table and the architect's recommendation, parked as one unmerged PR from wo/CSR-WO-3002 with CI green.

Kickoff:
- Sync from live `main` and branch `wo/CSR-WO-3002`.
- Read this WO, then architecture §3, §5 and §8, `containment/` (the systemd binding), and `packages/host-linux`.
- Answer §0 first, with measurements; say where each ran.
- Stop at part A's end; report the PR link and the green run. Do not merge.
