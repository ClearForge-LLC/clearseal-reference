# CSR-WO-2016 — Check before destroy: the cage truncates only after its checks; the approved call is the executed call

> **Status: written 2026-12-07; fireable once PR #127 (`-2015`) merges.** One builder runs at a time.
> **Security-critical:** it changes the cage's `open` and the approval binding. The external red team tests it
> before merge, and the gate rules.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main` once #127 is merged.
**Branch:** `wo/CSR-WO-2016`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session.
**Phase:** P2, on the critical path: after `-2015`, before the full-system red team.

**Grounds:** PR #127's FEEDBACK (`-2015`):
- **D5:** on a vfat or exFAT root, `open("x (deleted).", "w")` truncates `x (deleted)` before any check;
- **§8:** a grant for `{"x":0}` redeems `{"x":-0}`, and `_meta.clientCapabilities` reach the handler outside
  the approved call.
- **The external red team on #127, F4 (2026-12-07):** confirmed both live (the handler received `-0`, and
  capabilities the attacker chose, on a grant shown as `0`). It also found that the protocol era is not bound:
  a request opened on `2025-11-25` was approved, then redeemed on `2026-07-28`.

## 0. Why

The cage checks a file after opening it. For `w` and `w+`, the kernel truncates during the `open` itself
(`O_TRUNC`), so a file the checks would refuse has already lost its contents. Each alias found so far was
closed by naming it: ` (deleted)`, its case and ignorable forms, NFKC. The trailing dot on vfat is the next
one, and there will be others. Close the class instead: destroy nothing until every check has passed.

The approval binding has the same shape. What a person approves must be exactly what the handler receives.
`-0` and `_meta` are two places where it may not be.

## 1. Scope

### 1.1 The cage: no truncation before the checks (CNT-1, CNT-2 and the post-open rules)

- For the modes that truncate (`w`, `w+`, and any other whose flags include `O_TRUNC`), `cage.open` opens
  **without** `O_TRUNC`, runs every post-open check on the descriptor, and only then truncates it with
  `ftruncate(0)`. The descriptor is the one the checks examined.
- A refusal after the open truncates nothing. Say exactly what a refusal leaves behind when the open created
  the file (`O_CREAT` on a name that did not exist), and keep CNT-8's rule: never unlink by a name that may
  resolve elsewhere.
- `wx` and `wx+` (`O_EXCL`) create a new file, so nothing is lost, but keep their path the same as the others
  if that is simpler. Say which.
- `replace` already writes a temporary file and renames it; it should not change. Check that it still holds.
- The ` (deleted)` name rules stay: they refuse before any open, which is cheaper. D5's trailing dot, and any
  other alias a file system resolves (the red team infers vfat 8.3 short names such as `X(DELE~1`), is then
  covered by the class, and the CNT-1 stated limit goes.
- **Red-proof:** a test where a post-open check refuses a `w` open of a file with content shows the content
  intact. A deletion row puts `O_TRUNC` back on the open and goes red.
- **Windows:** `ftruncate` on a handle opened without truncation works there too. Show it on the Windows
  runner.

### 1.2 The approved call is the executed call (APR-2)

1. **`-0`.** The approved arguments and the handler's arguments must not differ by a sign of zero.
   - Normalise `-0` to `0` in the parsed arguments, once, before the digest is taken and before dispatch, so
     the handler receives exactly what the digest covers.
   - **Do not change `canonicalJson`**: it is in `pinning/`, and pinned hashes must not move.
   - A test: a grant for `{"x":0}` redeems `{"x":-0}`, and the handler receives `0`, with `Object.is`
     distinguishing the two.
   - If you find a reason to bind `-0` instead (refuse the redemption), flag it with the cost.
2. **`_meta` and the era.** Find everything outside `arguments` that reaches a handler (`_meta.clientCapabilities`,
   the protocol era, and any other field), on both eras.
   - For each one, say whether it can change what a handler does.
   - Anything that can is either included in what the digest binds and the approver is shown (the shape
     gains a member line for it), or withheld from the handler.
   - The era a request was opened on binds its grant: a redemption on another era is refused by name, or the
     era is shown to the approver and bound. Say which, and why.
   - Recommend one rule for all such fields, and build it. If the choice changes a wire behaviour a client
     relies on, stop and flag it.

### 1.3 Two backlog items from `-2015` (small)

- `outsideItsScript`'s local `oneScript` shadows the module function of the same name. Rename the local.
- List U+3035 with the remainder look-alikes, with its source (`-2015` D6), only if `-2015`'s rules leave it
  raw where it forges.
- **Added at the kickoff (the external red team's spot-check of #127):** a shape key names only its letters'
  scripts, so a non-ASCII digit or dash inside a non-ASCII Latin key (`café_` with Devanagari digits, `naïve` with
  U+2212) reads plain `Latn`. The shape says when a key holds non-ASCII digits, punctuation or symbols. Add a
  deletion row.

## 2. Invariants

- No pinned hash changes; `canonicalJson` is unchanged.
- Plain ASCII is byte for byte unchanged in the approver's view.
- No new runtime dependency.
- The cage's public API is unchanged: callers still pass `w`.

## 3. Acceptance

- Each of §1.1, §1.2 item 1 and §1.2 item 2 has a deletion row, red by assertion.
- CI is green on ubuntu and Windows, with the Windows `ftruncate` path shown.
- `npm run tour` passes.
- FEEDBACK answers the `_meta` inventory first, and records an adversarial pass and a reduction pass.

## 4. Flag-and-stop

Stop when:
- any pinned hash would change;
- truncating after the checks would change the result for an honest caller (say how);
- the `_meta` rule would change a wire behaviour;
- a platform cannot truncate a descriptor it opened without `O_TRUNC`.

## 5. Kickoff prompt

`/goal`:
> The cage never truncates before its post-open checks pass: w opens without O_TRUNC, checks the descriptor, then ftruncates, so a refused open leaves the file intact on every root. The approved call is the executed call: -0 is normalised before the digest and dispatch without touching canonicalJson, the protocol era binds the grant, and every field outside arguments that can change a handler is either bound and shown in the shape or withheld. Each rule has a red deletion row, pins unchanged, plain ASCII byte-identical, CI green on ubuntu and Windows, parked as one unmerged PR from wo/CSR-WO-2016 for the external red team, or stopped at a flag-and-stop with the question in FEEDBACK.

Kickoff:
- Sync from live `main`.
- Read this WO, then `cage.ts`'s open path, CNT-1 to CNT-9, APR-2, and `dispatch.ts`.
- Write FEEDBACK §0 first: the inventory of what reaches a handler outside `arguments`.
- Build and park the PR.
- Report the PR link, the row count, the truncation red-proof on both platforms, and CI.
