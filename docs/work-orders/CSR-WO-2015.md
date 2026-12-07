# CSR-WO-2015 — The structural approval view: the node states the shape of what is asked

> **Status: written 2026-12-07; fireable once PR #122 (`-2013`) merges.** One builder runs at a time.
> **Security-critical:** it changes what an approver reads before deciding. The external red team tests it
> before merge, and the gate rules.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main` once #122 is merged.
**Branch:** `wo/CSR-WO-2015`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session.
**Phase:** P2, on the critical path: after #122, before the full-system red team.

**Grounds:**
- `docs/architecture.md` §10, the 2026-12-07 rows (the `-2013a` and `-2013b` rulings; `-2015` recorded as
  intent).
- `packages/core/src/approval/RULES.md`, APR-32 (what "closed" means, and the residual), APR-34 (N3) and
  APR-35.
- PR #122's FEEDBACK §10–§12. The external red team's reports of 2026-12-07: N1 (Medium), and the two Lows of
  its spot-check at `f9f3d65`.

## 0. Why

`visible()` decides code points, and it cannot decide glyphs. Two raw code points side by side can draw one
`"` (N1: U+2032 twice, U+02BC twice, ASCII `''`). A word of Lisu letters can draw a whole key. Siblings of
every listed look-alike are raw (N3). So an approver who reads JSON structure from glyphs can be shown a field
that is not there. The fix is structural: the node parses the call and says, in fields only it writes, what
the arguments are. Then a key forged inside a string value cannot pass for a field, whatever any font draws.

## 1. Scope

### 1.1 The shape

On every path where an approver sees a call's arguments, the view gains a node-written `shape`. Those paths are
the confirm-URL's `POST` with `"decision": "show"` (APR-8), and the delegated approver's view. The shape is:
- computed by parsing the same `argumentsJson` whose canonical digest the grant binds (APR-2), never from
  `visible()`'s output;
- for each object, at every depth: its key count, and each key in canonical order with its value's type
  (`string`, `number`, `boolean`, `null`, `object`, `array`), and for a string its length in code points, for an
  array its length, for an object its key count;
- each key name shown through `visible()`. Key names are the caller's text; the structure around them is the
  node's.

APR-17 bounds its size: a call over 16 KiB is never shown. Choose the format, and justify it in FEEDBACK §0.
It must be readable by a person on the listener response, and it must say plainly, near its top, how many
top-level arguments the call has.

### 1.2 What the approver is told

- The listener's view says, node-written: the shape is the call's structure; the `arguments` text is the
  caller's, shown escaped; where they seem to differ, the shape is right.
- The teaching edition's tour gains one step that shows a forged key: a pair look-alike inside a string. The
  shape shows the true argument count beside it.
- APR-32, APR-34 and APR-35 then say that N1, N3 and the font residual are **closed by the shape** for
  argument structure. Each stays a stated limit for free text that has no structure (a window's purpose, a
  tool name).

### 1.3 Two Lows from the spot-check at `f9f3d65`

1. **The ` (deleted)` check and ignorable code points (cage, CNT-1).** `x (del`U+200D`eted)` is admitted. On a
   case-folding directory the kernel may ignore that code point and name `x (deleted)`, and `open(w)` would
   truncate before the post-open refusal (untested). Compare the leaf's suffix after removing
   default-ignorable code points and applying a Unicode case fold, as APR-21 does for identities. It only
   widens a refusal. Measure on a case-folding tmpfs or ext4 if the host allows it, and say if it does not.
2. **U+02BC vouches alone (APR-34).** A letter whose `Script_Extensions` spans several scripts vouches for a
   look-alike by itself (`"`U+02BC U+0903`"` is raw). A voucher must resolve to one script, or to one of D2's
   augmented sets. Measure the cost: U+30FC (Hiragana and Katakana, one set: Jpan) must still vouch inside
   `ノー`. If it would not, flag and stop.

### 1.4 Reduction

`notifier.ts`'s `delimited` keeps a bracket list that item 1 of `-2013b` duplicates (`-2012` L-4's row now
deletes both). Remove the duplicate if the L-4 row stays red by its own control. Otherwise keep it, with a
one-line comment saying why.

## 2. Invariants

- No pinned hash changes.
- `visible()` stays one function, and plain ASCII is byte for byte unchanged.
- The canonical digest and the grant's binding are unchanged: the shape is derived from the call, and is never
  part of what is approved.
- The confirm-URL's `GET` shows no more than today (APR-8: digest and size only).
- No link or code reaches the shape or any new field (APR-10).
- No new runtime dependency.

## 3. Acceptance

- **The red team's N1 cases:**
  - U+2032 doubled, U+02BC doubled and U+02C8 doubled;
  - ASCII `''`;
  - the Lisu whole key;
  - a forged nested key inside an object value.

  Each is shown on both listener paths with a `shape` that gives the true key count and names. A test asserts
  that the shape's keys equal the parsed call's keys at every depth.
- A deletion row for the shape, red by assertion. The test is: remove the shape, and the forged-key test fails.
  The same for each of §1.3's two rules.
- The worst 16 KiB call's view, shape included, stays under 200 ms cold.
- `npm run tour` passes, with the new step.
- CI is green on ubuntu and Windows.
- FEEDBACK answers §0 first, and records an adversarial pass and a reduction pass.

## 4. Flag-and-stop

Stop when:
- the shape cannot be computed from the same bytes the digest binds;
- any pinned hash would change;
- plain ASCII output would change;
- U+30FC would stop vouching inside `ノー` under §1.3 item 2.

## 5. Kickoff prompt

`/goal`:
> The approver's view carries a node-written shape of the call (every key at every depth, with its type and length, and the top-level count), computed from the bytes the grant binds, on the confirm-URL show and the delegated view; a forged key inside a string, by a pair look-alike, ASCII quotes or Lisu letters, cannot pass for a field. The deleted-suffix check ignores default-ignorables and case, and a voucher resolves to one script or augmented set. Each rule has a red deletion row, pins unchanged, plain ASCII byte-identical, CI green, parked as one unmerged PR from wo/CSR-WO-2015 for the external red team, or stopped at a flag-and-stop with the question in FEEDBACK.

Kickoff:
- Sync from live `main`.
- Read this WO, then APR-8, APR-17, APR-32 to APR-35, `book.ts`'s views and `listener.ts`.
- Write FEEDBACK §0 first: the shape's format and why.
- Build and park the PR.
- Report the PR link, the row count, the N1 cases on each path, and CI.
