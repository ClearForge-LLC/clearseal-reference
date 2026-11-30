# FEEDBACK: CSR-WO-2004a (red-team M3 on `-2004`: nonce memory forgets only what can never pass again)

A fix round on PR #99, on `wo/CSR-WO-2004` from `0f2c7dd`, with no rebase. Built on Node v24.21.0 on the
build host, 2026-11-30. Every commit's author and committer is the project bot's noreply address. PR #99
stays parked and unmerged.

## Read this first

- **The replay test, before and after.** These are the red team's sequence, on each bound: accept A at
  `T`, fill the store to its bound, send a validly signed message B above the floor at `T + 301`, then
  replay A at `T`.
  - On `0f2c7dd`'s `verify.ts`, both tests fail: `expected a refusal by signature/replay, got acceptance`.
    - global bound: `✖ replay after a clock step back, global bound: …`
    - sender bound: `✖ replay after a clock step back, sender bound: …`
    - `ℹ pass 0`, `ℹ fail 2`.
  - On this head, both pass: `✔ replay after a clock step back, global bound: …`,
    `✔ … sender bound: …`, `ℹ pass 2`, `ℹ fail 0`.
- **Other callers of `#forgetExpired`.** There is exactly one, `advance` (`verify.ts:72`). Before this
  round it had two, `senderFull` and `full`, both on gate 1's path, where a message can still be refused.
- **Decision needed: yes. The mechanism deviates from WO §1.1, because §1.1 as written locks a full store
  for good.** I found this by working through the counts, as the kickoff asked, and then confirmed it by
  running the code.
  - **§1.1 as written** keeps the prune in `senderFull` and `full` and runs it against the held clock.
    With that built, the full provenance suite had four failures, two of them pre-existing tests:
    - `nonce-cache-full: at capacity a new message is refused, never evicted for; room returns as nonces expire`
      failed with `refused by signature/nonce-cache-full`;
    - `nonce-sender-full: one author at its own bound is refused while another author is still accepted, before the global bound`
      failed the same way.
  - **The lockout, in three steps:**
    1. A store fills at its bound.
    2. Time passes, so every nonce held is past its window by the real clock. The held clock does not
       move, because it moves only on an accept.
    3. Each new message is checked, the prune runs against the held clock, finds nothing behind it, and
       the message is refused as full. No message is ever accepted, so the held clock never moves.
       A single author at its own bound is refused for good, until a restart.
  - That breaks §3 ("every pre-existing test stays green"). It also contradicts §1.4, whose message B is
    "refused at gate 3", not at gate 1 as full.
  - **What I built instead.** The capacity checks count the nonces still live at `t` and delete nothing.
    Only an accept forgets, inside `advance`, and only nonces whose `until` is before the held clock it
    has just moved to.
    - This is the "count live entries without deleting" alternative that §1.1 records as rejected,
      because "it leaves dead entries holding capacity until the next accept". It does not: a nonce dead
      at `t` is not counted against capacity at `t`.
    - The kickoff's sentence holds: entries are pruned only when `until` is below the held clock, on
      every path that prunes.
    - §1.3's sentence becomes literally true: a refused message neither adds, removes nor replaces a
      nonce, and does not move the clock. §1.1 as written would have pruned on refused paths.
    - `verify()` is byte-identical to `0f2c7dd`, so no existing stub changed.
  - **If you rule for §1.1 as written**, the two pre-existing tests above must change, and a full store
    then needs another way to drain.

## What was built

- **`provenance/verify.ts`** (only `NonceMemory`, the header comment, and a read-only accessor):
  - **Capacity checks:** `senderFull(sender, t)` and `full(t)` keep their fast paths. At a bound they
    count, through `#liveAt(t)`, the nonces still live at `t`, and delete nothing.
  - **The prune:** `advance(now)` moves the held clock, then `#forgetExpired(heldClock)` runs. It walks
    only when the earliest `until` held is before the held clock.
  - **The accessor:** `nonceState()` returns the held clock, each nonce with its `until` and sender in
    insertion order, and each sender's count. It is for the snapshot tests, after the core's existing
    "for tests and health" accessors.
  - **The arithmetic** (the R4 check, redone for this round). Gate 1 admits only when the live-at-`t`
    count is under the bound. The accept moves the held clock to `t` and forgets everything dead at
    `t`, so after the insert the physical count is at most the bound. A key re-used after its window is
    replaced, not counted again (R4), and the key includes the sender, so a replace never changes owner.
- **`provenance/RULES.md` PV-7** now carries §1.3's sentence exactly, plus the mechanism and the new
  red-proofs.
  - The limits table states the measured walk cost.
  - The table no longer claims that a sender at its bound never makes a message walk.
- **38 tests** in `test/provenance/provenance.test.ts`, 96 in the file:
  - the replay sequence on each bound;
  - the integer edge: `until` equal to the held clock is kept, its replay is refused, and one second
    later it is stale and forgotten;
  - a full store refusing on both bounds while a nonce is live, then admitting once none can pass;
  - after every accept, nothing held is behind the held clock and neither bound is exceeded;
  - **the snapshot test**, 35 cases, one per refusal reason at every gate (every check in PV-3, PV-4
    and PV-5), each asserting its exact gate and check and that `JSON.stringify(nonceState())` is
    byte-identical before and after:
    - structure, all 23: `too-large`, `malformed`, `duplicate-key`, `depth`, `lone-surrogate`,
      `negative-zero`, `non-shortest-number`, `integer-range`, `unknown-field`, `unsigned`,
      `missing-field`, `version`, `sender-id`, `key-id`, `origin-class`, `issued-at`, `nonce`,
      `alert-shape`, `alert-unknown-field`, `alert-missing-field`, `alert-severity`, `alert-text`,
      `signature-encoding`;
    - signature: `unknown-key`, `key-window`, `bad-signature`, `stale`, `future`, `replay`,
      `nonce-sender-full`, `nonce-cache-full`;
    - author: `not-listed`, `key-not-authors`;
    - effect: `unknown-effect`, `above-floor`.
    - Where the reason allows it, the refusal comes at a `now` past the held nonces' window, which is
      the M3 shape. The two full reasons need their nonces live.

## Deletion rows: 3 new, and all 47 provenance rows RED by assertion

```
RED  provenance-capacity-global-deletes-nothing | Message provenance, three gates | stub applied; 1/1 named test(s) red by assertion | 1722 ms
RED  provenance-capacity-sender-deletes-nothing | Message provenance, three gates | stub applied; 1/1 named test(s) red by assertion | 1733 ms
RED  provenance-accept-forgets-expired | Message provenance, three gates | stub applied; 1/1 named test(s) red by assertion | 1784 ms
```

- **The capacity rows** restore the old prune against `t` in `full` or `senderFull`, which is the
  red-team regression (§1.5). Each turns its bound's replay test red.
- **The accept row** makes `advance` forget nothing, which turns the bounds test red.
- **The run:** a green baseline of 86 tests, then all 47 provenance rows (44 existing and 3 new), 89.0 s:
  "every stub made its named tests fail by assertion".
- **Unchanged:** all 44 existing provenance stubs apply as they are. `--self-test` passes, the coverage
  detector passes, and the ids are in `rows.lock`. No new exemptions.

## Adversarial pass (WO §5)

A fresh subagent (Opus, because this is judgement on a security path) was given the code and the
finding, not my conclusion. It built a differential fuzzer that compares the verifier with a reference
model that never prunes and counts what is live at `t`. Each step moves the clock forward, back, equal
to the held clock, far ahead, or to 0, and weights the edges `t-300`, `t-301`, `now+60` and `now+61`.
At every step it asserts the exact verdict; that every refusal leaves `nonceState()` unchanged; and
that after every accept the held set, counts, clock and bounds are exact.
- **Against `0f2c7dd`,** the fuzzer finds the M3 replay at step 16.
- **On this head,** 11 seeds of 150 × 500 steps (about 45,000 accepts, about 600 through the R4
  replace path) found no failure.
- **I spot-checked its M3 script:** the new head prints `ACCEPT effect/above-floor signature/replay`,
  where the old code printed `ACCEPT effect/above-floor ACCEPT`.

**Findings:**

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | Low | **Repeated walks at a bound.** Refusals no longer prune. So while the store is physically at a bound and a held nonce is dead at the message's `t`, every message that reaches the capacity checks walks the memory, two walks when both bounds are reached, until the next accept clears it. Measured at 10 × 1,000 held: 78 µs per verify, against 54 µs on the old code and an empty store. Measured here: 93 µs against 59 µs. A replayed wire that fails at gate 2 or 3 can repeat it without holding a key. This is a constant factor on top of the signature check, which already dominates. | Not fixed. Recorded in RULES' limits row. It belongs with the lows batch (`-2012`) if you want it cut, for example with one walk that counts both bounds. |
| 2 | Info | Near 2^53−1, `issued_at + 300` rounds down by 1. Harmless: `now` is at most `MAX_TIME`, which is always below `until`. | Not fixed; not reachable. |
| 3 | Info | An audit callback that throws on accept leaves the nonce remembered and the clock moved, so a retry is refused as a replay. This fails closed and is the same in `0f2c7dd`. | Not fixed; predates this round. |
| 4 | Info | The nonce checks use the claimed sender before gate 2. A holder of key A claiming sender B gets `replay` or `nonce-sender-full`, not `key-not-authors`, which tells it whether B used a nonce. That follows from the fixed gate order (PV-9), and it no longer changes state. | Not fixed; it follows from the gate order. |

**Held:** a double accept under any interleaving; a refusal moving the clock or any nonce, at every
gate including structure, `unknown-key` and `bad-signature`; eviction or overflow on either bound;
`#soonest` going stale (it only ever goes low, which forces a walk); R4 count drift; and a lockout
(every `until` is at most the held clock + 360, so the count at `t` reaches zero as time passes).

## Reduction pass (diff)

Reduction pass (diff): −2 net · 0 duplicates removed · 0 dead paths removed · 0 protected kept · 2
findings below. A fresh subagent made four proposals; I took two:
- the prune's comment, cut to the rule (−2 lines);
- RULES' stale "a full prune took 1.7 ms" clause, dropped (that cost is now the accept's, stated once).

Declined:
- dropping "health" from the accessor's comment, which is the wording the other accessors use;
- a shared helper for the two replay tests, each of which reads as the red team's sequence.

It also rejected, with reasons: dropping `#forgetExpired`'s parameter (one caller, but its call line
is the new stub's context); the `#soonest` fast path; and merging the per-sender pre-check.

## Gates

- **`npm run check`, green on the build host at `20f37f1`:** 21 + 1,027 + 69 + 8 + 4 tests, with
  typecheck, lint and build. The later commits change comments only. At the head, the provenance file is
  79 of 79, the touched file is lint-clean, and every provenance stub applies.
- **`control-deletion --self-test`:** passed.
- **Leak gate:** `--self-test`, `--tree` and `--history` exit 0 before each push.
- **Identifiers:** a grep of this round's diff and commit messages for deployment identifiers and
  personal data finds nothing.
- **Protected surfaces:**
  - `canonical_bytes`, `CONTEXT`, the field order, the wire and the gate order diff to empty;
  - `verify()` is byte-identical to `0f2c7dd`;
  - only the paths §2 allows changed: `provenance/`, `test/provenance/`, `test/deletion/` and this
    file.
- **CI** for this head is on the PR's checks, not copied here.

## `-2004`'s FEEDBACK, promoted or needs-none

| Item | Durable home |
|---|---|
| The size cap and the bounds, with their measurements | needs-none: RULES.md *Limits* (the nonce rows updated by this round) |
| What did not carry over from the spike (1–6) | needs-none: ruled in the PR review; each change has its row |
| Architect review R1, R2, R4 (fixed, with rows); R3 (nit, no row) | needs-none: ruled and fixed in this PR |
| The three limit rulings (restart replay, channel binding, a forward clock jump on accept) | promoted: RULES.md *Known limits* |
| `-2011`'s findings | needs-none: recorded in architecture §10 |
| Adversarial pass 1–6 (fixed, with rows) and its recorded limits | needs-none for the fixes; the limits are in RULES.md *Known limits* |
| R2's note that a sender at its bound never makes a message walk | superseded: corrected in RULES' limits row (finding 1 above) |
| 44 rows and 15 exemptions | needs-none: `controls.json`, `exempt.json`, `rows.lock` |

## Deliberately not built

- The lows: L1 (key window against the held clock), L2 (per-sender default), L3 (one PEM block),
  L4 (`byteLength`), I1 and I2. They are the `-2012` batch (§4).
- Any change to the bounds' values, or persistence of the nonce store (§4).
- A cut to the repeated walks (finding 1): a further round on a safeguard that already works.
- A transport route or any ingress; key custody and any non-test signer (as in `-2004`).
