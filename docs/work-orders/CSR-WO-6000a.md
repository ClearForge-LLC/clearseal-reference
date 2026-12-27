# CSR-WO-6000a — The entitlement spike, part one: the self-hosted issuer, before the hosted one is ready

> **Status: written 2026-12-27, not fired.** The first part of `CSR-WO-6000`, which can run before the gate's hosted
> issuer environment exists. Everything in `-6000` holds (the question, the rules on credentials, the scope fence,
> the flag-and-stop, the passes) except where this work order narrows it. Part two, the hosted issuer, runs from
> `-6000` itself once that environment is ready: an environment of its own that no live service signs in through.
> A spike: it measures and reports, and changes nothing under `packages/`.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main`. **Branch:** `wo/CSR-WO-6000a`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session. **Phase:** P6 (inside P3's order).

## What runs now

The self-hosted issuer the gate named for the spike, run by the builder's own user in a rootless container bound to
loopback on the build host, from an image pinned by digest and at least two weeks old. No system service is
installed, started or changed, and nothing listens on any address but loopback. If the container cannot run
rootless, or the image fails the age floor, stop and report.

Against it, in `-6000`'s order, with every token decoded from a real flow and a fresh login per identity:
- **§0's table** for this issuer: issuer, audience, subject, client claim(s), scope or roles, lifetime, signing
  algorithm, key rotation.
- **T1, client registration,** with a local stock MCP client only (no public exposure; the hosted client's run waits
  for part two and is recorded as not run).
- **T2, audience binding,** in full, including the sibling-node check: a node configured with one audience refuses a
  token bound to another's (`C3` against real tokens).
- **T3, agent identity; T4, claim stability; T5, token exchange** (if the issuer offers it; otherwise recorded as not
  offered); **T6, lifetime and revocation; T7, end to end** on loopback, with a signing-key rotation survived.

Test users, clients and resources are created inside the throwaway issuer and destroyed with it. Their credentials
never leave the build host and never enter the repository, a commit message or the PR body; FEEDBACK names them by
role, never by value.

## What waits for part two

Every hosted-issuer row of §0 and T1 to T7; the comparison across issuers; FEEDBACK §1's recommendation for
`-6001` (part one gives a provisional recommendation from one issuer, marked as such).

## May build

As `-6000`: throwaway probe scripts under `spikes/6000-entitlement/`, which no package imports, with their own
lockfile past the age floor and audited by hand before commit (no High or Critical), plus the container's pinned
reference. Claims reduced to names and shapes, never values. The leak gate runs on the tree and the history before
every push.

## Flag-and-stop

As `-6000`, and also when:
- the issuer cannot run rootless on loopback, or its image fails the age floor or has no verifiable digest;
- the node accepts a token it should refuse (for example, a sibling node's audience): report it before anything else.

## Adversarial and reduction passes

As `-6000`, against this issuer only. Report both in FEEDBACK. No model names.

## Kickoff prompt

`/goal`:
> CSR-WO-6000a: measure the self-hosted issuer on loopback against CSR-WO-6000's section 0 and T1 to T7 (T1 local
> only), with no token, secret or identifier in the repository, parked as one unmerged PR with CI green, or stopped at
> a flag

Kickoff:
- Sync from live `main` and branch `wo/CSR-WO-6000a`. Commit this WO as the first commit.
- Read this WO, `-6000`, roadmap P6, `auth/CHECKS.md` and `auth/verifier.ts`.
- Start the issuer rootless on loopback from its pinned image; stop if it will not.
- Answer §0 for it, then T1 to T7 in order.
- Run the adversarial subagent and a reduction pass; report both in FEEDBACK.
- Report the PR link. Do not merge.
