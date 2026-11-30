# CSR-WO-2012 — The red team's lows: one batch across provenance, the ceiling and approval

> **Status: fireable.** The gate ruled on 2026-11-30 that the lows go as one batch after the mediums.
> The mediums are closed: `-2004a` (`424f527`), `-2003a` (`441acd9`) and `-2001b` (`0840823`). This WO
> is built against that code.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** `main` (currently `0840823` plus this WO's
docs merge; verify live HEAD).
**Branch:** `wo/CSR-WO-2012`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session, in its own worktree.
**Phase:** P2 · **Phase exit gate:** the rows *Message provenance*, *Capability ceiling and tiered
windows* and *Approval gate* in `architecture.md` §8 stay *built*, with their red-proofs.
**Grounds:**
- `docs/northstar.md` N2, N5, N6.
- `docs/architecture.md` §10: the 2026-11-30 rulings rows.
- The external red team's report of 2026-11-30, as the architect verified it against the code. The item
  numbers below (L1–L12, I1–I3) are the report's own.
- `provenance/RULES.md`, `ceiling/RULES.md` and `approval/RULES.md`.

> **What this is:** the low and info findings, each small, each its own commit with its own test and,
> where it adds a control, its own deletion row. The rule for every item is the same: refuse more, or
> say less, never accept more. It is **not** the static-only items (RT-01, RT-02, RT-07, RT-08,
> RT-10a–c and N1). Those are reserved for the owner's runtime review and are not touched here.

**Cadence:** build. One PR, left unmerged for review.

## 1. Scope

### Provenance (`provenance/`)

1. **L1: check the key window against the held clock.** `verify.ts` checks `notBefore`/`notAfter`
   against raw `now`, so after a step back an expired key is accepted again. Check against
   `t = max(heldClock, now)` for `notAfter` (a key that has expired by the held clock stays expired),
   and keep raw `now` for `notBefore` (a key not yet valid stays not yet valid). Test both edges.
2. **L2: the per-sender default.** When `maxNonces` is 1,000 or less, the per-sender bound equals the
   global one, so one sender can fill the memory for everyone. Default per-sender to
   `max(1, floor(maxNonces / 10))`, never above `DEFAULT_MAX_NONCES_PER_SENDER`. An explicit
   `maxNoncesPerSender` above `maxNonces` is a construction error.
3. **L3: exactly one PUBLIC KEY block.** `allowlist.ts` only checks the prefix. Parse the PEM text:
   exactly one `-----BEGIN PUBLIC KEY-----` … `-----END PUBLIC KEY-----` block, with nothing but
   whitespace around it, then `createPublicKey`. An empty block followed by a private key, two public
   blocks, or trailing text is refused.
4. **L4: size by bytes.** `verify.ts` checks `wire.length`. Require a `Uint8Array` (refuse other views,
   a `Buffer` being a `Uint8Array`) and check `byteLength`.
5. **I1: validate at construction.** A verifier built without an audit function, or with a malformed
   channel or allowlist, throws when constructed, not on every call.
6. **Repeated walks at a bound (`-2004a` finding 1).** One walk counts both bounds' live entries when
   both are reached, not two. Measure before and after, and record both in FEEDBACK.
7. **The property tests `architecture.md` §8 lists for `provenance`.** Add them, in the style of
   `test/pinning/properties.test.ts`: the canonical bytes are stable under key reordering of the parsed
   envelope, and a Unicode or number form that changes the bytes changes the verdict.
   - I2 (refusal names distinguish key ids): no change, since no ingress returns reasons to senders.
     Record that in RULES as a known limit.

### Ceiling (`ceiling/`, and `node/start.ts` for I3)

8. **L5: one generic refusal for an unauthenticated proposer.** The proposal route answers every
   validation refusal with one `400 {"error": "refused"}`. The specific reason goes to the audit row
   only. `self-approval` and the two `409`s keep their status, but carry the same generic body.
9. **L6: no audit row for an unauthenticated read of a window id.** `routes.ts` writes `window-refused`
   only for a verified bearer. An unauthenticated request is counted into APR-22's burst row instead.
10. **L7's remainder: the notification.** Node-authored parts come first (request id, proposer, link
    and code instruction), then the proposer's text, delimited as `purpose: «…»` after `visible.ts`.
    A purpose cannot imitate a node-authored field (`-2003a` finding 1): test the red team's example.
11. **L11: charge before deciding.** A wrong code on a window link with its own budget empty is
    refused `429` before `decideByLink` runs, for `close` as well. A close with budget left still never
    waits on the read budget (WIN-23).
12. **L12: pin the checked address.** `webhook-guard.ts` resolves the host, checks it, then fetch
    resolves it again. Connect to the checked address, with the host in TLS SNI and `Host`. If the
    platform's `fetch` cannot do this without a custom agent, use `node:https` with a fixed `lookup`.
13. **I3: suspend.** `PORTING.md` and WIN-21 state that the monotonic clock does not advance during
    suspend on Linux, so a window's lifetime excludes suspended time. Also bound each window by the
    wall clock at `opened + seconds + idle_seconds` as a ceiling, checked on honour.
14. **The policy's sanity cap.** `max_seconds` and `idle_seconds` above 31,536,000 (one year) refuse
    start. The gate's "no core cap" ruling (2026-11-29) is about the deployer's choice of window; a
    window longer than a year is a typo, not a choice. Record it in §10 as the architect's reading.
15. **Lazy close rows.** At start, before windows are served, no window exists (they are in memory).
    Document that a restart closes every window without a row. Optionally write one
    `windows-reset {count: 0}` row at start. No timer is added.
16. **Narrow the leak-gate allow entries.** Move the webhook guard's range table into
    `approval/reserved-ranges.ts` and the hardening test's addresses into
    `packages/core/test/ceiling/reserved-addresses.ts`. Scope the six `.leak-gate-allow` entries to those two files
    only.

### Approval (`approval/`, and `transport/dispatch.ts` for item 21 only)

17. **L8: approver attribution.** When `APPROVAL_HUMAN_APPROVER` is left at its default value, start
    writes one `approval-approver-default` warning row, and `PORTING.md` says that every link decision
    is then attributed to that fixed name. No authentication on the confirm-URL (P6).
18. **L9: the webhook's TLS.** `WebhookNotifier` passes an explicit dispatcher with
    `rejectUnauthorized: true`, so `NODE_TLS_REJECT_UNAUTHORIZED` cannot turn verification off. Fix the
    comment at its head to say so.
19. **L9: the public URL.** `APPROVAL_PUBLIC_URL` with `http:` is accepted only for a loopback host;
    otherwise start is refused. A `GET` on a live link shows the arguments' digest and size, not the
    arguments; the full arguments come only with a correct code. Update the APR rules to match.
20. **L10: a duplicate `Authorization` header on the approval listener** is a `400`, as the main
    listener answers.
21. **The `capacity` next-step sentence.** One line in `transport/dispatch.ts`'s next-step table for
    the `capacity` approval status: the node is at its approval capacity, try again later. This is the
    only change allowed in `transport/`.
22. **Finished retention across principals (`-2001b` finding 3).** Document in APR-12 that one
    principal's history can shorten another's finished retention, and that this refuses no one.

## 2. Invariants

- **N2:** every change refuses more or says less. None accepts an input that was refused before.
- **N5:** every new control has a deletion row. A documentation-only item has none, and says so.
- **N6:** test data is loopback only, or the documentation fixtures the leak gate already allows. No
  real address, name or deployment identifier.
- **Protected surfaces:** `pinning/`, `auth/`, `capability/` and the transport, except item 21's one
  line, all diff to empty. The red-team static-only items are untouched.

## 3. Tests / acceptance

- Each item's red team repro (L1, L2, L3, L4, L5, L6, L7, L11, L12), or its new behaviour, as a test
  that fails on `0840823` and passes after. List each with its before and after in FEEDBACK.
- A deletion row for each new control. `--self-test` and the coverage detector stay green.
- `npm test`, lint and the leak gate are green. Every existing test is green, or changed only where an
  item changes the rule it asserts, listed in FEEDBACK.

## 4. Scope fence

Not in this WO:
- RT-01 (release integrity, on the roadmap), RT-02, RT-07, RT-08, RT-10a–c and N1: all reserved for the
  owner's runtime review.
- Proposer authentication and confirm-URL authentication: P6.
- Any change to a bound's value other than item 2's default.
- Persistence of windows, nonces or approvals.

## 5. Adversarial pass

A fresh subagent attacks the head with every probe bound to loopback. It tries to:
- make an expired key verify through any clock sequence;
- get a second PEM block, or a private key, past the allowlist;
- tell refusal reasons apart through the proposal route's status, body or timing;
- forge a node-authored field through a purpose;
- rebind the webhook host between the check and the connection;
- reach a non-loopback `http:` public URL.

Record every finding with its severity, fixed or not.

## 5a. Reduction pass

Diff-sized.

## 6. Upward feedback

Write `FEEDBACK.md` after the promote-or-needs-none pass on `-2001b`'s FEEDBACK. Lead with a table:
item, file, before, after, and its row or "docs only". Then the standard schema, gates, and
*deliberately not built*.

## 7. Flag-and-stop

- Any item that would accept something refused before.
- A need to touch `pinning/`, `auth/` or `capability/`, or `transport/` beyond item 21.
- An item whose fix needs a ruling the WO does not give. Build the rest, and record that item in
  FEEDBACK as decision-needed.
- A real address, host, person or deployment identifier anywhere in the diff.

## 8. Kickoff prompt

`/goal`:
> Every low and info finding of the Nov 30 red team that this WO lists is fixed or documented, each fix
> refusing more or saying less, with its own test and, for each new control, a deletion row that turns
> the suite red; nothing reserved for the owner's runtime review is touched. Parked as one unmerged PR
> from wo/CSR-WO-2012.

Kickoff:
- **Sync:** fetch; branch `wo/CSR-WO-2012` from live `main`; confirm this WO is on `main`. Cadence:
  build.
- **Read first:** this WO; the three RULES files; your own FEEDBACK from `-2004a`, `-2003a` and
  `-2001b`, whose leftovers are items 6, 10, 16, 21 and 22.
- **Gates:** flag-and-stop is §7. Commit each item on its own. Push at each green checkpoint.
- **Report:** the PR link and the before/after table.
