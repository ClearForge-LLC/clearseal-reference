# CSR-WO-3005b — An edition in its own small virtual machine: spike, stop for the gate, then the build

> **Status: parked 2026-12-27 by the gate, not fired.** Every edition today is written and reviewed inside the
> project, so the in-process lockdown and the cage's stated limits cover the risk there. This work order comes back
> before any edition from outside that circle runs (a third party's, a client's, or one an agent wrote that nobody
> reviewed); the roadmap's `-3005` entry holds the condition, and `-3006`'s checks make the moment visible. It is the
> rest of `CSR-WO-3005` after `-3005a` (merged `f0af91c`), written on the gate's ruling of 2026-12-26 that a truly
> hostile long-lived program runs in its own small virtual machine, because a shared kernel cannot bound the kernel
> memory it holds uncharged (`-3005a` FEEDBACK §6 to §9). When it returns: part A is a spike that measures,
> recommends and stops for the gate; parts B and C are the two build work orders, written in full from part A's
> measurements. Security-critical from part B on: an external red team runs before each merge, and the stop rule holds.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main`. **Branch:** `wo/CSR-WO-3005b`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session. **Phase:** P3.

**Grounds:**
- `SECURITY.md`: installed edition code is trusted code; a process of its own per edition is planned work.
- `docs/architecture.md` §5 (the core and edition boundary, line 168), the threat model's hostile-edition row (line 289).
- `packages/core/src/containment/RULES.md`: one edition's busy work holds every call in the process; a process per
  edition is the remedy. Still open: the emitter capture default, code loaded before the entry, the reach harness.
- `packages/core/src/node/RULES.md`: the loader's locked-down child (one shot, `exports` and `pin` only).
- `-3004`, `-3004a`: the stated limits against a hostile edition; the cage boundary is a copy boundary (frozen plain
  data out, byte copies only).
- `-3002`, `-3005a` and `packages/host-linux/README.md`: the per-process cage, its measured bounds and stated limits.

## Why

Today the node imports the installed edition into its own process (`cli.ts`, "What this is not: a sandbox"). The
lockdown, the static rules and the copy boundary make that hard to abuse, but they are defence in depth: a
deliberately hostile edition is a stated limit, and one edition's busy work stalls every call. `-3002` and `-3005a`
built a per-process cage for a short run on the shared kernel and measured what that kernel cannot bound: uncharged
kernel memory (slab held one object a page, pinned inodes and dentries), which only measured floors and a host-size
refusal hold. For a program that lives for hours, the closure is a separate kernel.

## The design to measure (part A proves or refutes each line)

- **One long-lived child per installed edition, inside its own small virtual machine.** The guest runs Node and the
  core's child entry, then imports the edition, locked down as today. The node keeps everything that decides a call:
  the pin gate, the ceiling, approval, audit, the containment domain and its cage.
- **Serialized data only, one channel.** The node and the guest talk over one host-to-guest socket (virtio-vsock or a
  virtio serial port, measured) carrying framed JSON: a call (tool name, arguments, the call's frozen context) in, one
  result out, with the frame, size and time caps the loader child has today.
- **The cage becomes a request back to the node.** A handler reaches the host only through `ctx.cage` (the static
  rules forbid the file and network built-ins). In the guest, each `Cage` method (`open`, `replace`, `list`,
  `connect`, `service`, `reached`) is a request on the same channel, bound to the call's token. The node runs it on the
  real `RecordingCage` for that call and returns what `-3004a`'s result gate already returns: primitives, frozen plain
  records and byte copies. The guest never sees a host file, socket or service directly.
- **What the VM holds:** no network device, no host file system share beyond a read-only image of Node, the core and
  the edition (built at install, its digest pinned), no credentials, no clock the guest can set on the host.
- **The bounds:** the guest's memory and vCPUs are fixed at start (no balloon, no hotplug); the virtual-machine
  monitor (VMM) runs as a host process in its own cgroup with `MemoryMax` covering guest memory and the VMM's own, under
  a systemd unit built on `-3002`'s (dynamic uid of its own per child, no capabilities after start, seccomp, no
  network). A lifetime bound and a restart policy per child replace the cage's 10 s `RuntimeMaxSec`.
- **Windows:** a stated limit. The edition stays in-process there, as today.

## Part A — the spike (measure, recommend, stop)

Everything heavy runs on CI's runner only, gated like the module calls (`CI` and `GITHUB_ACTIONS`). Nothing reaches
the build host's service manager or `/dev/kvm`, and no exhaustion shape runs on the build host.

### A0. Answer first, in FEEDBACK §0

A table of what CI's `ubuntu-latest` runner gives: `/dev/kvm` present and usable by the runner user (or after a
documented `udev` rule in the job), the kernel, the CPU's virtualization flags, nested-virtualization status, and the
memory and vCPUs available. **If KVM is not usable there, stop and report**: the rest of part A needs it.

### A1. The VMM

Compare at least Firecracker, Cloud Hypervisor and QEMU's `microvm` machine, each measured, not read:
- how it is obtained: a signed or checksummed upstream release, pinned by digest, at least two weeks old (the
  dependency age floor), downloaded by CI, never committed;
- its licence; whether it needs a daemon; its own seccomp filter and privilege drop (Firecracker's jailer or an
  equivalent); the host system calls it needs;
- vsock or serial support; boot time to the guest's ready line; the VMM's resident memory beside the guest's;
- its security record, class-level only in public text.
Recommend one, with the reasons. The choice is the gate's.

### A2. The guest

A minimal kernel and a read-only root image holding only the pinned Node binary, the core's child entry and the
edition, with no shell and no package manager. Measure: the image's size and how it is built reproducibly in CI from
pinned inputs; boot to ready; steady memory with the Linux host edition loaded; whether the core's lockdown and the
static rules pass unchanged inside the guest.

### A3. The channel and the cage requests

A throwaway harness, under `spikes/3005b-vm/`, that no package imports:
- one call round trip, node to guest and back (median and 99th percentile over 1,000 calls);
- each `Cage` method proxied for one Linux host edition handler (`process.list`, `network.summary`, a file read and a
  service query), with byte-for-byte equal answers to the in-process path;
- the frame, size and time caps refuse an oversized or late result, and a guest that writes garbage or nothing.

### A4. What the VM bounds, measured

Re-run `-3005a`'s heaviest residual shapes **inside the guest** (the slab fill, the inode pin by mapping, the splice
route, the ordinary-signal queue), with the guest's memory capped. Record, on the host: the VMM cgroup's charge, the
host's unreclaimable slab and `MemAvailable`, and root's pending-signal count. **The expected result is that the host
pays at most the VMM cgroup's charge.** Any route by which a guest moves host kernel memory beyond that charge is a
finding, reported before anything else.

### A5. The host requirements

What an operator's host needs: KVM, the VMM's version, memory per child, and which `-3005a` host refusals (CAGE-22 to
CAGE-24) a VM child no longer needs. Say whether `UNCHARGED_PER_RUN`, `INODE_PIN` and the `/usr` bind still matter.

### A6. Recommendation, then STOP

FEEDBACK §1: the VMM, the guest build, the channel, the cage-request shape, the per-child bounds and lifetime, the
host requirements, and what parts B and C build, each with its measurement. Then stop: park the spike as one unmerged
PR with CI green, for the gate's ruling.

**Part A may build:** the spike harness and its own lockfile (past the age floor, audited by hand), a CI job that
downloads the pinned VMM and kernel and runs the measurements, and FEEDBACK. **No change under `packages/`.**

## Parts B and C — the build (outline; written in full after the gate rules on part A)

- **Part B (`-3005c`): the edition child in its VM.** The guest image build, the host unit for the VMM, the framed
  channel, the cage-request proxy in the node, lifetime and restart, a client check for each host requirement A5
  names, and CI tests that red-prove every reach class from inside the guest. The node serves calls through the child;
  the in-process path stays for Windows and as a fallback the operator must choose, never silently.
- **Part C (`-3005d`): what a separate process makes possible.** One edition's busy work no longer stalls another
  (containment/RULES.md's stated limit), per-call time bounds enforced by the node, and the stated limits of `-3004`
  and `-3004a` against a hostile edition rewritten as closed, measured, or still open with reasons.
- **Folded into part B from the Lows backlog:** I1, APR-41 tied to `svc:` (`refuseStderrBesideServices`,
  `node/start.ts:592`), because part B changes how `startNode` starts an edition. The other backlog items (L1, L3, I3
  in `containment/cage.ts`; L2 in `host-linux/src/processes.ts`; L4 in `host-linux/src/services.ts` and
  `containment/systemd.ts`; I2 in `host-linux/src/network.ts`; I4) are in files part B does not change, and stay in
  the backlog.

## Scope fence (part A)

- Measurement only. No change under `packages/`; the core's decision of a call does not change.
- No VMM, kernel, image or other binary committed; CI downloads each pinned by digest. No new runtime dependency.
- KVM and every heavy shape on CI's runner only. Nothing on the build host's service manager, `/dev/kvm` or kernel
  module loader.
- Public text is class-level: no reproduction, no advisory ids, no internal names, no model names.

## Flag-and-stop

Stop and say so when:
- KVM is not usable on CI's runner (A0);
- no VMM meets the age floor with a verifiable release;
- an edition handler reaches the host other than through `ctx.cage`, so the cage-request design cannot hold it;
- a guest moves host kernel memory beyond the VMM cgroup's charge (A4): report it first;
- a measurement needs the build host's real service manager, `/dev/kvm` or module loader;
- a new Critical or High appears.

## Adversarial and reduction passes

A fresh subagent, as the hostile edition inside the guest, attacks the spike's design: the channel (framing, size,
timing, a forged call token, a request for another call's cage), the cage requests (paths, symlinks, a handle the node
did not mint), the VMM's host surface, and every way the node could accept a result from the wrong guest or a guest it
did not start. Then a reduction pass sized to the diff. Report both in FEEDBACK. No model names.

## Kickoff prompt

`/goal`:
> CSR-WO-3005b part A: measure on CI's runner whether an installed edition can run in its own small virtual machine
> with serialized calls and cage requests back to the node, recommend the VMM, guest, channel and bounds, and stop for
> the gate, parked with every CI job green, merge nothing

Kickoff:
- Sync from live `main` and branch `wo/CSR-WO-3005b`. Commit this WO as the first commit.
- Read this WO, `-3005a`'s FEEDBACK §6 to §9, `packages/core/src/node/` (the loader child), `transport/dispatch.ts`,
  `containment/cage.ts` and the host-linux README's per-process cage section.
- Answer A0 first; stop if KVM is not usable. Then A1 to A5 in order.
- Run the adversarial subagent and a reduction pass; report both in FEEDBACK.
- Park with every CI job green; report the PR, the head and the run, with the measurements. Do not merge.
