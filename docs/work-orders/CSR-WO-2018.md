# CSR-WO-2018 — Refusals cannot grow the audit log without bound; pre-decision window rows never name the subject

> **Status: built and merged (`a5edfbc`, PR #136) 2026-12-08.** Held out of the repository until the fix merged, by
> the gate's ruling (fix first, then publish); published after the merge. §1.4 was changed by the architect's ruling
> on the builder's flag-and-stop (see §1.4).
> **Red team:** not by default. The red-team cadence ruling (roadmap, *Standing cadence*) keeps an external red team
> for the approval gate and the cage; this WO changes neither. The builder's adversarial and reduction passes run as
> always. The architect may name a spot-check if the passes leave a doubt.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main` (`de8e2c2`, `-2017` merged).
**Branch:** `wo/CSR-WO-2018`.
**Phase:** P3 entry hygiene: the first finding after P2's exit.

**Grounds:** the full-system red team's re-test at `11f9173`, N1 (Medium, present since before `-2017`), and its
Info items; `-2017` FEEDBACK D8 and §8.

## 0. Why

The main listener writes one durable, checkpointed audit row for every refused request, unauthenticated ones
included (`auth-refused`, `http-refused`, and `rate-limited` per call). Measured: 300 requests without a token
give 300 rows; 1,000 calls from one principal over its burst give 690 rows; about 260 KB and 13 signed, fsync-ed
checkpoints in 1.5 s. Anyone who can reach the listener can therefore grow the log without bound, and a failed
append stops the node by design, so a full disk becomes an unauthenticated denial of service. The approval
listener already aggregates exactly this class into one burst row per 60-second window (APR-22); the main listener
does not, and RL-1 requires a row per refusal.

## 1. Scope

### 1.1 N1: refusals nothing authenticated stands behind are aggregated

1. On the main listener, a refusal that no verified principal stands behind (no token, a token the verifier
   rejects, an unknown path or method before authentication, a malformed request before authentication) is counted
   into one burst row per 60-second window, with the count and a tally by reason, in APR-22's shape. Never a row per
   request.
2. `rate-limited` for a verified principal is aggregated per principal per window: the first refusal in a window
   writes its row as today; the rest are counted into one burst row for that principal when the window ends or the
   next row for it is written. A principal's refusals stay attributed to it.
3. Bound the burst rows themselves: the number of distinct keys a window tracks is capped, and past the cap the
   overflow is counted into one row (RL-8's shape).
4. Amend RL-1 (and any rule that says "a row per refusal") to say exactly what is a row and what is a count.
   Nothing an operator needs to investigate a real principal's behaviour is lost: say what an investigator still
   sees.
5. **Red-proof:** the red team's flood (300 unauthenticated, 300 unknown paths, 1,000 rate-limited calls from one
   principal) writes a bounded, small number of rows, stated in the test, and `audit verify` passes. A deletion row
   for each of 1 and 2.
6. **Measure and state** the worst growth rate of the log under an unauthenticated flood after the change (rows and
   bytes per minute), in the rate-limit RULES. If a bound in bytes per minute cannot be stated, say why.

### 1.2 Window rows before a person decides never name the subject as the actor

`window-refused` for a delegated approver's attempt on a still-pending proposal is written by the window's
principal with `approver` as a field. Before a person decides, the subject did nothing. Make it consistent with
`-2017a`'s D1: a pre-decision row is by the actor that caused it (here the verified approver, or `unauthenticated`
where none), with the subject in `for`. State it in AU-RULES' *Whose row* and WIN-20. Red-proof through the real
store; a deletion row.

### 1.3 The window purpose is a keyed digest (`-2017` D8)

WIN-20 writes the purpose as a bare SHA-256, which a dictionary reverses for short text, against the audit's own
rule of keyed digests. Change WIN-20 and the row to the audit's keyed digest for the purpose (the key the store
already uses). Say what a reader with the key can and cannot do with it. Red-proof and a deletion row.

### 1.4 Small item

The main listener gets a `maxConnections` bound derived from the in-flight cap (stated and validated in the
snapshot), so refused stalled sockets cannot pile up beyond it (`-2017` §8). Measure honest concurrency first; flag
and stop if a bound would refuse an honest client.

**As built (the architect's ruling on the builder's flag-and-stop):** no global connection bound. The builder built
one and measured it: eight token-free connections kept alive held the bound, every honest connection was then reset,
and honest overload was reset with no `503`. So a global bound adds a lever rather than removing one. Built instead:
every response no verified principal stands behind carries `Connection: close` (RL-13), a verified principal's
keep-alive unchanged, and the rate-limit RULES state the open-connection limit that remains. A share per address and
a clean close on `SIGTERM` and `SIGINT` are backlog.

## 2. Invariants

- No pinned hash changes.
- No row field carries an argument value, a link, a code or a purpose's text.
- Every event the core emits stays in the audit table (AU-26's test stays green).
- No new runtime dependency.

## 3. Acceptance

- Each item has a red-proof and a deletion row, red by assertion.
- CI green on ubuntu and Windows; `npm run tour` passes; `audit verify` passes on every log the tests write.
- FEEDBACK §0 first: every place a refusal writes a row today, with its event and whether a principal stands behind
  it. Then the adversarial and reduction passes.
- **Disclosure:** keep the PR body to what changed and its tests; no findings narrative. This WO was committed only
  after the fix merged.

## 4. Flag-and-stop

Stop when:
- aggregation would drop something an investigator needs to attribute a verified principal's actions;
- the keyed purpose digest would need a new key or change a pinned hash;
- a connection bound would refuse an honest client's normal concurrency.

## 5. Kickoff prompt

`/goal`:
> Refusals on the main listener that no verified principal stands behind are counted into one burst row per window, a verified principal's rate-limited refusals are aggregated per principal per window, the tracked keys are capped, RL-1 says what is a row and what is a count, and an unauthenticated flood writes a bounded number of rows with the growth rate stated. Pre-decision window rows are by the actor with the subject in for; the window purpose is a keyed digest; the main listener has a validated connection bound. Each rule has a red deletion row, pins unchanged, CI green on ubuntu and Windows, parked as one unmerged PR from wo/CSR-WO-2018, or stopped at a flag-and-stop with the question in FEEDBACK.

Kickoff:
- Sync from live `main`.
- The WO was not in the repo until the fix merged; the builder read it at the path the architect gave.
- Read `transport/server.ts`, the rate-limit and auth RULES, `approval/listener.ts` (APR-22's burst rows, the shape
  to follow), `audit/policy.ts` and AU-RULES, and `ceiling/windows.ts` with WIN-20.
- Write FEEDBACK §0 first.
- Build and park the PR. Report the PR link, the row count, the flood's row count before and after, and CI.
