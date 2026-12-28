# CSR-WO-3006 — The Lows backlog, a robust inode bound, and a trigger for code from outside the project

> **Status: merged `9881a28` (PR #180, 2026-12-27).** Its external red team found nothing above Low; fix round R1
> fixed the six Lows with red-proofs and corrected the text its Infos name (FEEDBACK §6). Group C's pull-request job is
> built on the gate's option (b). The gate's steps for it, done 2026-12-27: the repository's Actions policy allowing
> only `pull_request_target` for `.github/workflows/author.yml` is active; the job's first run passed on PR #181; and
> `pull-request author` is required on `main`, pinned to the GitHub Actions app, with runs from all outside
> contributors held for approval. Earlier status, kept for the record: written 2026-12-27,
> not fired. The backlog the external re-tests of `-3000` and `-3005a` left as Lows
> and Infos, grouped by subsystem, plus one fragile CI figure and the trigger that brings the rest of `-3005` back.
> Security-relevant (the core's cage changes): the architect reviews it, a change review and an adversarial subagent
> run before park, and an external red team runs only if either finds a Medium or above. The stop rule holds.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main`. **Branch:** `wo/CSR-WO-3006`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session. **Phase:** P3.

## Group A — the core's cage (`packages/core/src/containment/cage.ts`, `containment/RULES.md`)

- **L1, a false refusal on `/proc`.** `#heldInside` refuses a descriptor on procfs whose device and inode differ from
  `before`'s (about line 1344). Under pid reuse, or when the kernel evicts and re-creates a `/proc` inode between the
  resolve and the open, a legitimate read is refused. Fix it without widening: on that mismatch, re-resolve once and run
  every check again on the new handle (device and inode, the kernel's name for it, CNT-18), not only the
  device-and-inode compare; refuse if any fails. The refusal stays the default, and the retry is counted in the row.
  Red-proof: a stubbed eviction passes after the retry; a real swap (another process's entry) is still refused.
- **L3, a create lands before CNT-18.** `#openChecked` and `#replace` open with `O_CREAT` before `#heldInside` applies
  CNT-18, so a file can be created on mqueue (or another kernel file system) and then refused. Check the parent
  directory's file system (statfs of the directory held by descriptor) before any create, and refuse there.
  Red-proof: a create under a mounted mqueue is refused and leaves no entry.
- **I3, CNT-18's list.** Compare `KERNEL_FS_TYPES` with the kernel's own magic numbers for pseudo file systems that
  can be mounted. Add each one that is missing (for example hugetlbfs, autofs, rpc_pipefs, nfsd), or record why not,
  with a hermetic case each.
- **The inode bound, made robust** (`packages/host-linux/test/cage-real.test.ts`, the R4 and R5 inode-pin shapes). The
  shape asserts the slab a drop leaves against `INODE_PIN` alone (2 KiB an inode). But the measure is the inode
  **and** dentry caches together, and CAGE-24 budgets both: `INODE_PIN` for every ext4 inode in use, plus the dentry
  term for `/usr`'s. A slow-disk runner has read 2,166 B, over the bound. Assert against what CAGE-24 actually
  budgets for the inodes mapped (`INODE_PIN` plus the dentry term per inode), and keep the per-inode figure as a
  diagnostic. Do not raise CAGE-24's threshold: the runner must still pass its own host check. Red-proof: the old
  per-inode assertion fails on the slow figure, and the new one passes it and fails at twice the budget.

## Group B — the Linux host edition's tools (`packages/host-linux/src/`)

- **L2, `process.list` under fork churn** (`processes.ts`, about line 80; the listing read in `cage.ts`'s
  `#listing`). A process that exits between the listing and its read gives ENOENT and fails the call. Skip an entry
  that vanished, count it, and say so in the answer (`vanished: n`). Any other error still refuses. Red-proof: a stub
  listing with a vanished entry answers with the count.
- **L4, "ran and failed" when systemd declined** (`services.ts`'s restart handler; `containment/systemd.ts`). A
  restart systemd refused (a job it would not queue) is reported as a run that failed. Report the decline as its own
  outcome, with systemd's reason, distinct from a unit that ran and exited non-zero (with its exit code), in both the
  answer and the audit row.
- **I2, the byte bound on busy hosts** (`network.ts`'s `networkSummary`). A socket table over `MAX_TABLE_BYTES` (16
  MiB) is refused, while the time budget answers `complete: false`. Answer `complete: false` for the byte bound too,
  with what was read and the reason, never more than the bound.

## Folded in where they fit

- **I1, APR-41 keyed on `svc:` only** (`node/start.ts`, `refuseStderrBesideServices`; `approval/RULES.md`). A served
  entry whose `fs:` root covers the journal's storage (`/var/log/journal`, `/run/log/journal`) can read the same
  standard error. Refuse that too, with the same message shape, or record in APR-41 why not.
- **I4, invisible characters, three lists** (`approval/visible.ts` `INVISIBLE`, `capability/ladder.ts`
  `NOT_ONE_LINE`, `host-linux/src/config.ts` `UNSEEN`). Make them one shared, tested definition: Unicode's
  default-ignorable code points, the bidirectional controls, and the line and paragraph separators. Each user keeps its
  own refusal. Red-proof: one case per class, at each user.

## Group C — the trigger for code from outside the project

The gate held the rest of `-3005` (an edition in its own small virtual machine) until code from outside the project
runs. Two checks make that moment visible:
- **A pull-request job.** It fails unless the pull request's author is the repository's owner or an organization
  member (`author_association`), or one of the project's apps (`clearforgekey[bot]`, `clearforge-builders[bot]`,
  `dependabot[bot]`). Its message points at the roadmap's `-3005` entry. No personal account is named anywhere.
  Whether it becomes a required check is the gate's branch-protection call. Two things to settle, each with its reason
  in FEEDBACK:
  - **Who controls the job.** In a plain `pull_request` workflow the pull request's own copy of the workflow runs, so
    an outside pull request could delete the job meant to catch it. Either run it from the base branch
    (`pull_request_target`, with no checkout of the pull request's code, no secrets and `permissions: {}`), or keep
    it in `pull_request` and write that limit down with what covers it. Choose one.
  - **How the owner's own pull requests read.** An organization member whose membership is private can read as
    `CONTRIBUTOR` or `NONE`. Measure what `author_association` says on the repository's own recent pull requests (the
    apps', and any the owner opened) before relying on it. If it cannot tell the owner from an outsider without naming a
    personal account, stop and report; never name one.
- **A hermetic test.** The editions are exactly `packages/core`, `packages/host-linux` and `packages/teaching`, and
  `pins/` holds exactly their manifests (and the example policy). A new one fails with the same pointer.
The workflow change needs the builder's workflow-scoped push.

## Scope fence

- Only the items above. No change to how the core decides a call beyond L1's single retry and L3's earlier refusal; any
  other change is a stop.
- No new runtime dependency. No served tool gains a capability.
- Heavy shapes on CI's runner only. Nothing on the build host's service manager, kernel module loader or `/dev/kvm`,
  and no exhaustion shape runs there.
- Public text is class-level: no reproduction, no advisory ids, no internal names, no model names.

## Flag-and-stop

Stop and say so when:
- a fix would widen what the cage allows beyond L1's retry;
- the inode bound cannot be made robust without raising CAGE-24's threshold;
- the author check would need a personal account named, or cannot tell the owner from an outsider;
- a new Critical or High appears.

## Adversarial and reduction passes

A change review, then a fresh adversarial subagent on the round's diff: L1's retry as a way past the inode check (a
swap timed between the two resolves), L3's statfs against a mount that changes after it, L2's vanished count as a way
to hide entries, I2's partial answer as a way to exceed the bound, I4's shared list against each user's own needs, and
the author check against a forged or renamed app. Then a reduction pass sized to the diff. Report all three in
FEEDBACK. No model names.

## Kickoff prompt

`/goal`:
> CSR-WO-3006: the Lows backlog in two groups (the core's cage; the Linux edition's tools), I1 and I4 folded in, the
> inode-pin bound made robust against what CAGE-24 budgets, and the pull-request and edition-list checks that bring
> back the rest of CSR-WO-3005, each red-proofed, parked with every CI job green, merge nothing

Kickoff:
- Sync from live `main` and branch `wo/CSR-WO-3006`. Commit this WO as the first commit.
- Read this WO, `containment/RULES.md`, `cage.ts` around `#heldInside`, `#openChecked`, `#replace` and `#listing`,
  the three host-linux handlers, `approval/RULES.md` APR-41, the inode-pin shapes in `cage-real.test.ts`, and the
  roadmap's `-3005` entry.
- Build group A, then B, then the folded items, then C.
- Run the change review, the adversarial subagent and a reduction pass; report them in FEEDBACK.
- Park with every CI job green; report the PR, the head and the run. Do not merge.
