# CSR-WO-2004a — Red-team fix on `-2004`: nonce memory forgets only what can never pass again

> **Status: fireable.** Ruled by the gate on 2026-11-30, finding M3 of the external red team on PR #99
> (architecture §10). This WO is a fix round **on PR #99**, not a new PR: `-2004` stays unmerged until
> this lands and is reviewed.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** `wo/CSR-WO-2004` at `0f2c7dd` (verify live
HEAD; `main` is `258f0e8` plus this WO's docs merge, and the branch needs no rebase for this round).
**Branch:** `wo/CSR-WO-2004` (the PR #99 branch; push to it).
**Author:** Claude (architect) · **Builder:** the builder coding-agent session, in its own worktree.
**Phase:** P2 · **Phase exit gate:** *"an unsigned message and a signed-but-unlisted-author message are
both rejected"*, and the §8 row *Message provenance* reads *built* with its red-proof
(`docs/roadmap.md` P2). This round is what stands between PR #99 and that row.
**Grounds:**
- `docs/northstar.md` N2 (fail closed), N5 (every control proven by its deletion).
- `docs/architecture.md` §5 *Message provenance*; §10, the 2026-11-30 rulings row.
- `packages/core/src/provenance/RULES.md` PV-7 (*a refused message moves nothing*).
- Seams: `packages/core/src/provenance/verify.ts` — `NonceMemory` (`clock` :61-63, `advance` :64-66,
  `#forgetExpired` :71-84, `senderFull` :86-90, `full` :92-96, `remember` :97ff) and `verify`'s gate 1
  (:214-220) and accept path (:232-233).

> **What this is:** the red team (finding M3) showed that a **refused** message can delete an
> **accepted** nonce. `senderFull` and `full` prune against `t = max(highWater, now)`, which includes the
> raw wall clock, but `highWater` advances only on accept. A validly signed message refused at gate 3
> (above the floor) with `now` ahead of `highWater` deletes an earlier nonce whose `until` lies between
> the two. After the clock steps back, `t` falls to `highWater`, that nonce's message is fresh again,
> and it replays. That breaks PV-7 and the replay guarantee. **The gate's ruling:** *when nonce memory
> is full, refuse new requests or expire nonces by time; never silently evict.* This WO makes "expire by
> time" mean "expire by the held clock", so a nonce is forgotten only when its message can never again
> pass the freshness check under any clock. It is not a redesign of the nonce store, and it does not
> touch the lows (L1–L4, I1–I2), which are queued as one batch after the mediums.

**Cadence:** build. Commits on `wo/CSR-WO-2004`; PR #99 left unmerged.

## 1. Scope

1. **Prune against the held clock, never the raw one.** `#forgetExpired` deletes an entry only when
   `held.until < highWater`. Since gate 1's stale check uses `t = max(highWater, now) ≥ highWater`, an
   entry with `until < highWater` can never pass again, so forgetting it is unobservable. `senderFull`
   and `full` call the prune with `highWater`, not `t`. `seen(key, t)` is unchanged.
   - Reasoning, recorded so it is not relitigated: the alternatives were to count live entries without
     deleting on a refused path (correct, but it leaves dead entries holding capacity until the next
     accept) or to prune only on accept (the same). Pruning against `highWater` is correct on both
     paths, since what it removes is dead under every clock, and it keeps capacity honest.
2. **Full means refuse.** When the store is still full after that prune, the message is refused with
   the existing `nonce-sender-full` or `nonce-cache-full` reason, as today. Nothing is evicted to make
   room: no LRU, no oldest-first, no random drop.
3. **PV-7 made exact, and proven rather than asserted.** PV-7 already says a refused message moves
   nothing and that a full memory refuses rather than evicts; its word *expired* was the gap. It gains:
   *a nonce is expired only when its `issued_at + 300` is before the latest accepted reading; a refused
   message neither adds, removes nor replaces a nonce, and does not move that reading.*
4. **The repro becomes a test.** The red team's sequence, as a test in `packages/core/test/provenance/provenance.test.ts`:
   accept message A at `now = T` (nonce N, `until = T + PAST_WINDOW_S`); fill the store to its bound;
   present a validly signed message B refused at gate 3 with `now = T + PAST_WINDOW_S + 1`; step the
   clock back to `T`; present A again → **refused `replay`**. Fails on `0f2c7dd`, passes after.
   Plus a store-snapshot test: for each refusal reason reachable after gate 1's signature check
   (`stale`, `future`, `replay`, both `full`s, `not-listed`, `key-not-authors`, `unknown-effect`,
   `above-floor`), the nonce set and `highWater` are byte-identical before and after.
5. **Deletion row.** A `test/deletion/controls.json` row whose stub restores the prune to `t` (or to
   `now`); the suite must fail on it. Wire it the way `-2008c`'s coverage detector expects.

## 2. Invariants (from the northstar and the PR's own rules)

- **N2, fail closed:** a full store refuses; it never makes room by forgetting something still live.
- **N5:** the new behaviour has a deletion row that turns the suite red.
- **PV-7:** a refused message moves nothing (§1.3's sentence).
- **Protected surfaces:** `canonical_bytes`, `CONTEXT`, the field order, the wire and the three gates'
  order diff to empty. Nothing outside `provenance/`, `packages/core/test/provenance/`, `test/deletion/` and this
  PR's `FEEDBACK.md` changes.

## 3. Tests / acceptance

- §1.4's replay test fails on `0f2c7dd` (show the failing run) and passes on the new head.
- §1.4's snapshot test passes for every listed reason.
- The new deletion row fails the suite (`node scripts/control-deletion.mjs --row <id>`), and
  `--self-test` and `scripts/deletion-coverage.test.mjs` stay green.
- Every pre-existing `-2004` test, including R1–R4's, stays green; `npm test` and lint are green.

## 4. Scope fence

Not in this WO: L1 (key window against the held clock), L2 (per-sender default), L3 (one PEM block),
L4 (`byteLength`), I1, I2. They are the lows batch (`-2012`, after the mediums). Not in this WO: any
change to the bounds' values (1,000 per sender, 10,000 in all) or to persistence of the store.

## 5. Adversarial pass

Before calling it done, have a fresh subagent attack the new head: any interleaving of accepts,
refusals and clock steps (forward, back, equal) that makes an accepted nonce pass twice; a refusal
that changes `highWater`; a full store that admits; integer edges at `until == highWater`. Record every
finding in FEEDBACK with its severity, fixed or not.

## 5a. Reduction pass

Diff-sized.

## 6. Upward feedback

Replace `FEEDBACK.md` on the branch after promote-or-needs-none of the current `-2004` FEEDBACK's
items (most are already ruled in the PR review; record that). Lead with: the before/after run of the
replay test, and whether any other caller of `#forgetExpired` exists. Then the standard schema, gates,
and *deliberately not built*.

## 7. Flag-and-stop

- Any change to the wire, `canonical_bytes`, `CONTEXT` or the gate order.
- A fix that needs eviction of a live nonce to keep the bound.
- A need to touch any `src/**` outside `provenance/`.
- A real key, a real `sender_id`, or any deployment identifier in the diff.

## 8. Kickoff prompt

`/goal`:
> On PR #99's branch, a message refused at any gate leaves the nonce store and held clock exactly as
> they were, the red team's replay-after-clock-step sequence is refused as a replay, a full store
> refuses rather than evicts, and the new prune has a deletion row that turns the suite red. Pushed to
> wo/CSR-WO-2004 and left unmerged.

Kickoff:
- **Sync:** fetch; check out `wo/CSR-WO-2004` (expect `0f2c7dd`); confirm this WO is on `main`.
  Cadence: build, on the existing PR.
- **Read first:** this WO; `provenance/verify.ts` :55-110 and :207-236; PV-7 in `provenance/RULES.md`.
- **What the last run got right:** the R4 fix (no recount when the key is already held) was found by
  reasoning about counts rather than by a test; do the same here for the prune.
- **Gates:** flag-and-stop is §7. Push at each green checkpoint.
- **Report:** the commit, the replay test failing before and passing after, the `--row` line, the
  snapshot test's reasons.
