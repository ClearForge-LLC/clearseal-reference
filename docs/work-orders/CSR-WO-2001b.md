# CSR-WO-2001b — Red-team fixes on approval: finished requests stop counting, and containment lets a delegate decide only by per-tool opt-in

> **Status: fireable.** Ruled by the gate on 2026-11-30, findings M4 and M5 of the external red team
> on `main` at `258f0e8` (architecture §10). A new PR from `main`; it is independent of PRs #99 and
> #101 and does not wait on them.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** `main` (currently `258f0e8` plus this WO's
docs merge; verify live HEAD).
**Branch:** `wo/CSR-WO-2001b`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session, in its own worktree.
**Phase:** P2 · **Phase exit gate:** *"an unapproved `elevated` call is proven not to execute"* and
*"a grant redeemed twice is refused the second time"* stay proven; the §8 row *Approval gate* keeps
*built* with its red-proofs (`docs/roadmap.md` P2).
**Grounds:**
- `docs/northstar.md` N2 (fail closed), N5, N6.
- `docs/architecture.md` §5 *Approval mechanism*; §10, the 2026-09-28 ruling (a delegated approver
  decides only what CAP-7 alone requires) and the 2026-11-30 rulings row.
- The standard at the pinned edition `66b640d` §3: Rule-of-Two *"discharged by an elevated human
  confirmation or by demonstrable containment"*.
- `packages/core/src/approval/RULES.md` APR-6, APR-11, APR-12; `packages/core/src/capability/RULES.md`
  CAP-2.
- Seams: `packages/core/src/approval/book.ts` (`#sweep` :132-145, `open` :156-175),
  `packages/core/src/approval/policy.ts` (`humanOnly` :15-17), `packages/core/src/approval/settings.ts`,
  `packages/core/src/pinning/registry.ts` (:116-123), `packages/core/src/capability/ladder.ts`
  (`present` :117-128).

> **What this is:** two fixes the gate ruled.
>
> **M4.** `open` refuses when `#entries.size >= maxPending`, and `#entries` keeps every record, decided
> or expired, until `createdAt + requestTtl + grantTtl` (15 minutes by default). After about 1,000
> decisions, every principal is refused `too-many` for up to 15 minutes. **The gate's ruling:** *prune
> expired decisions and use per-caller limits instead of one global cap.*
>
> **M5.** `humanOnly(tag)` is false whenever CAP-2 is met without approval, and CAP-2 counts
> containment present for **any** non-empty `containment_domain` (`ladder.ts:120`). So pinning any
> domain on an untrusted-input `state_change` tool lets a delegated approver decide it, though the
> core's own cage (`RecordingCage`) is cooperative and nothing proves the tool is held to its domain.
> **The gate's ruling:** *deny by default; the pinned containment domain must match that specific
> tool, not any domain.*
>
> **M5b (added 2026-11-30, the gate's ruling on the gap this WO first left out).** CAP-2 is met today
> by containment alone, so a non-elevated untrusted-input `state_change` tool with a pinned domain
> registers and runs with no approval at all. **The gate's ruling, in his words as confirmed:** *"Require
> my approval for state-changing tools fed untrusted input, unless the tool is marked elevated"*; when
> the node refuses to start over such a tool, the refusal names the tool and says how to mark it
> elevated. He accepted that this goes further than the standard, which allows *demonstrable
> containment* in place of approval. §1.12–§1.15.
>
> Not in this WO: the approval-area lows (L8–L11), which are one batch after the mediums (`-2012`).

**Cadence:** build. One PR, left unmerged for review and the external red team.

## 1. Scope

### M4 — only live requests count, and the limit a caller meets is its own

1. **Live and finished.** A record is *live* while it is `pending`, or `approved` and not yet redeemed
   or expired. Every other record (declined, expired, redeemed) is *finished*.
2. **The per-caller limit is the operative one.** A principal holds at most `maxPendingPerPrincipal`
   **live** records (pending plus approved-unredeemed; today only pending count). One more is refused
   `too-many` and not notified (APR-11). A repeat of a pending request still reuses it.
3. **Finished records never block anyone.** They are kept only so a replayed link still writes a row
   naming its request (APR-15), and that retention is bounded on its own: at most
   `APPROVAL_MAX_FINISHED` finished records in all (default 1,000), the oldest finished one dropped
   first, and in any case dropped at `createdAt + requestTtl + grantTtl` as now. A replay of a dropped
   one is answered `unknown` and counted into APR-22's burst row, as any unknown link is.
4. **The global bound stays, as a memory backstop on live records only.** `maxPending` (renamed in
   prose to *the live-record bound*; the variable `APPROVAL_MAX_PENDING` keeps its name) counts live
   records only. Reaching it is refused with a **distinct** reason, `capacity`, audited once per
   burst, not `too-many`. Reasoning, recorded so it is not relitigated: the gate's ruling removes the
   global cap as the limit one caller's history imposes on another, which (2) and (3) do. A bound on
   memory is still an invariant (APR-12: *the table never exceeds its cap*), and with the default
   per-caller limit of 3 and bound of 1,000, reaching it takes 334 distinct authenticated principals
   each holding their full allowance at once; it is no longer reachable by one principal or by decided
   history.
5. **Prune at once.** `#sweep` moves a record from live to finished the moment it ends (decided,
   redeemed or expired) rather than leaving the count to a later timestamp; the finished bound in (3)
   applies from then.
6. **APR-11 and APR-12 rewritten** to state (1)–(5); `RULES.md`'s settings table gains
   `APPROVAL_MAX_FINISHED` with its reasoning, and `.env.example` gains it, blank.

### M5 — containment discharges the human obligation only by an explicit, per-tool, pinned opt-in

7. **Deny by default.** `humanOnly(tag)` becomes true whenever the tag carries a Rule-of-Two
   obligation (CAP-2 or CAP-3 in `obligationOf(tag).requires`), **whatever its containment domain**.
   A delegated approver decides only approvals CAP-7 alone requires, as the 2026-09-28 ruling meant.
8. **The opt-in: `APPROVAL_DELEGATE_CONTAINED`.** A comma-separated list of `<tool name>@<tool_hash>`
   entries, read from the settings snapshot before edition code runs. For a tool so listed, and only
   for it, its approvals may be decided by a delegated approver. At start, after admission, each entry
   must name a tool that is:
   - admitted, with **exactly that `tool_hash`** (the hash covers the pinned `containment_domain`, so
     the opt-in is bound to that tool's own domain: editing the domain, or anything else in the
     definition, voids it);
   - `elevated`, `untrusted_input_facing`, `state_change`, with a **non-empty** `containment_domain`,
     which is the only case where containment is what discharges Rule-of-Two (CAP-3 and
     `arbitrary_exec` are never delegable, N7).
   Any entry that fails any of these, a duplicate, or a malformed value → **start refused**, naming
   the entry and the reason. Unset or empty → no such tool is delegable.
9. **Where it is decided.** The registry computes each tool's `humanOnly` once at construction
   (`registry.ts:122`), now from the tag **and** whether the tool is in the opt-in list with its
   matching hash. One `approval-delegation-contained` audit row at start per opted-in tool, naming the
   tool, its hash and its domain. The exported `humanOnly(tag)` keeps its signature and means *deny by
   default*; the opt-in is a separate, explicit input.
10. **APR-6 rewritten** to say: a Rule-of-Two approval is decided only through the human confirm-URL,
    unless the operator has listed that exact pinned tool in `APPROVAL_DELEGATE_CONTAINED`; and that the
    listing is the operator's statement that the tool's cage holds it to its domain. The core's
    `RecordingCage` is cooperative, and editions with an OS-level cage must pass the reach harness
    (`containment/RULES.md`); `RULES.md` says so, plainly.
11. **Test data:** only the fixture tools and their computed hashes; no real tool name, host or
    deployment identifier (N6).

### M5b — an untrusted-input state change always needs approval (stricter than the standard)

12. **CAP-2 is met only by approval.** `capability/ladder.ts` CAP-2 becomes `anyOf: ["approval"]`
    (elevated, with an approval backend configured), as CAP-3 already is. Containment no longer
    discharges it. A non-elevated `untrusted_input_facing` `state_change` tool therefore fails its
    obligation at registry construction, and **start is refused** (N2), with or without a domain.
13. **The refusal says what to do.** The `ObligationError` for CAP-2 names the tool and states, in one
    plain sentence, how to fix it: mark the tool `elevated: true` in its capability tag (then re-pin the
    manifest) and configure an approval backend (`APPROVAL_BACKEND`). Its reason text in `ladder.ts` and
    `capability/RULES.md` CAP-2 are rewritten to match, and say that this is stricter than the
    standard and why.
14. **What containment still does.** A pinned domain still builds the tool's cage, and still matters for
    M5: it is a precondition of the `APPROVAL_DELEGATE_CONTAINED` opt-in (§1.8), which lets a delegate,
    rather than only a human, decide that tool's approvals. It no longer removes the need for an
    approval. `humanOnly` (§1.7) is unchanged by this: deny by default already holds.
15. **Editions and fixtures.** Any shipped or fixture tool that relied on containment alone is either
    marked `elevated` (and re-pinned in its manifest, with the vectors regenerated by the existing
    tooling) or, if its test exists to prove the old discharge, rewritten to prove the new refusal.
    List each one in FEEDBACK. A pinned manifest under `pins/` that changes is regenerated by the
    project's own pinning script, never by hand.

## 2. Invariants

- **N2, fail closed:** a bad opt-in refuses start; a full live-record bound refuses; nothing is evicted
  that is live.
- **N5:** every new control has a deletion row (§3).
- **N7:** no change lets an `arbitrary_exec` tool, or any CAP-3 approval, be decided by a delegate.
- **APR-2, APR-3** (a grant redeems once, by the same principal, tool and arguments) and **APR-10**
  (link and code to the notifier only) are unchanged.
- **Protected surfaces:** `pinning/gate.ts`, `pinning/manifest.ts`, `pinning/canonical.ts`,
  `transport/`, `auth/`, `provenance/` and `ceiling/` diff to empty. `capability/ladder.ts` changes for
  CAP-2 (§1.12–§1.13) and for any helper (7) needs, nothing else; CAP-3…CAP-7 and N7 are unchanged.
- **Stricter than the standard, recorded:** architecture §10 carries the departure (2026-11-30).

## 3. Tests / acceptance

- **M4, the red team's repro, as a test:** 1,000 decisions by one principal (each declined or
  expired), then a request by a different principal → **accepted**. Fails on `258f0e8`, passes after.
- A principal at its live allowance is refused `too-many`; once one of its records finishes it may
  open another; approved-unredeemed counts as live.
- The finished bound: past `APPROVAL_MAX_FINISHED`, the oldest finished record is dropped, and its
  link replayed is `unknown`; a live record is never dropped.
- The live-record bound reached by many principals → `capacity`, not `too-many`, one burst row.
- **M5:** an elevated, untrusted-input `state_change` tool with a non-empty domain and no opt-in →
  a delegated decision is refused `human-required` (fails on `258f0e8`, passes after); with a
  matching opt-in → the delegate's decision stands; the opt-in with a stale hash, a non-elevated tool,
  an empty domain, an `arbitrary_exec` tool, an unknown name, a duplicate or a malformed entry → start
  refused, each named.
- **Deletion rows** for: live-only counting, the per-caller live count, the finished bound, the
  `capacity` reason, deny-by-default in `humanOnly`, and each opt-in start check (the hash match at
  least), and CAP-2 met only by approval (§1.12). `--self-test` and
  `scripts/deletion-coverage.test.mjs` stay green.
- **M5b:** a non-elevated untrusted-input `state_change` tool with a non-empty domain → **start
  refused**, and the message names the tool and says to mark it `elevated` and configure an approval
  backend (fails on `258f0e8`, where it registers); the same tool marked `elevated` with a backend →
  registers, and each call needs an approval.
- Every existing approval test (`packages/core/test/approval/`, including `redteam.test.ts` and
  `ruling.test.ts`) green, or changed only where this WO changes the rule it asserts, each change
  listed in FEEDBACK with the rule that moved.

## 4. Scope fence

Not in this WO: L8 (approver attribution on the confirm-URL), L9 (the webhook's TLS agent and
`https`-only public URL, arguments on GET), L10 (duplicate `Authorization` on the approval listener),
L11 (charging before `decideByLink`): the lows batch. Not in this WO: an enforcing OS cage in the core
(editions, P3 and P4); any change to CAP-3…CAP-7.

## 5. Adversarial pass

A fresh subagent attacks the new head: a principal cycling approve-then-redeem to grow its live set; a
grant expiring between the count and the insert; a replayed link at the instant its record is dropped;
an opt-in entry whose name is a prefix or a case variant of an admitted tool; an opt-in hash for the
right tool from an older manifest; a tool with a domain of a single entry that covers everything (say
so in FEEDBACK; it is the operator's statement, not a core check). Record every finding with its
severity, fixed or not.

## 5a. Reduction pass

Diff-sized.

## 6. Upward feedback

`FEEDBACK.md`, after promote-or-needs-none of `-2011`'s FEEDBACK (the last one on `main`). Lead with:
the two repros failing before and passing after; every existing test that changed and the rule that
moved; each edition or fixture tool §1.15 touched. Then the standard schema, gates, and *deliberately not
built*.

## 7. Flag-and-stop

- Any path where a CAP-3 or `arbitrary_exec` approval can be decided by a delegate.
- Any path where a live record is dropped or evicted to make room.
- A need to change the manifest's form, `pinning/gate.ts`, `transport/`, `auth/` or `ceiling/`.
- A change to any obligation other than CAP-2, or a CAP-2 that any path still discharges without approval.
- A real tool name, host, person or deployment identifier anywhere in the diff.

## 8. Kickoff prompt

`/goal`:
> One principal's decided or expired approvals never cause another principal's request to be refused,
> the limit a caller meets is its own live allowance, and an untrusted-input state-change approval is
> decided by a delegate only when the operator listed that exact pinned tool by its hash, each with a
> deletion row that turns the suite red. Parked as one unmerged PR from wo/CSR-WO-2001b.

Kickoff:
- **Sync:** fetch; branch `wo/CSR-WO-2001b` from live `main`; confirm this WO is in it. Cadence: build.
- **Read first:** this WO; APR-6, APR-11, APR-12 and the settings table in `approval/RULES.md`;
  `approval/book.ts` :120-180; `approval/policy.ts`; `pinning/registry.ts` :100-126.
- **State you cannot see:** PRs #99 and #101 are parked for the same red team's fixes (`-2004a`,
  `-2003a`) and are not in `main`. Do not touch `ceiling/` or `provenance/`.
- **Gates:** flag-and-stop is §7. Push at each green checkpoint.
- **Report:** the PR link, both repros before and after, the `--row` lines, every existing test that
  changed and why.
