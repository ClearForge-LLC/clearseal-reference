# CSR-WO-2003a — Red-team fixes on `-2003`: the window policy pinned by digest, and a squatted slot that expires and names its proposer

> **Status: fireable.** Ruled by the gate on 2026-11-30, findings M1 and M2 of the external red team on
> PR #101 (architecture §10). This WO is a fix round **on PR #101**, not a new PR: `-2003` stays
> unmerged until this lands and is reviewed.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** `wo/CSR-WO-2003` at `1d54adf` (verify live
HEAD; `main` is `258f0e8` plus this WO's docs merge).
**Branch:** `wo/CSR-WO-2003` (the PR #101 branch; push to it).
**Author:** Claude (architect) · **Builder:** the builder coding-agent session, in its own worktree.
**Phase:** P2 · **Phase exit gate:** *"a window opened for one principal is proven not to authorise
another"*, and the §8 row *Capability ceiling and tiered windows* reads *built* with its red-proof
(`docs/roadmap.md` P2).
**Grounds:**
- `docs/northstar.md` N2 (fail closed), N5, N6 (no secret or deployment identifier in the repo).
- `docs/architecture.md` §5 *Capability ceiling and tiered windows*; §10, the 2026-11-29 row (*a window
  policy that is a second pinned artifact*) and the 2026-11-30 rulings row.
- `CSR-WO-2003` §1.5 and §1.6; `packages/core/src/ceiling/RULES.md` WIN-6, WIN-11, WIN-15, WIN-16,
  WIN-17.
- Seams: `packages/core/src/node/settings.ts` (`windowPolicyPathFrom` :114-121),
  `packages/core/src/node/start.ts` (`loadWindowPolicy` :335-354), `packages/core/src/ceiling/windows.ts`
  (`propose` :160-197, `#sweep` :121-139, `#view` :199-203), `packages/core/src/ceiling/routes.ts`
  (:78-99), `packages/core/src/approval/service.ts` (`proposeWindow` :185-210).

> **What this is:** two fixes the gate ruled merge-blocking.
>
> **M1.** `-2003` §1.5 called the policy *a second pinned artifact* and then specified only an audited
> digest. That was the WO's defect, not the build's: a digest that is logged but never compared pins
> nothing. The red team rewrote the file to add a tool and a 30-day maximum, restarted, and the tool ran
> under a 2,592,000 s window with no refusal row. **The gate's ruling:** *pin the window policy by hash
> (or signature) and fail closed on any mismatch, consistent with the pinned-window ruling.*
>
> **M2.** An unauthenticated proposer can take a principal's one pending slot (WIN-16), and the approver
> cannot tell who proposed it. **The gate's ruling:** *keep it as the accepted risk until P6 proposer
> authentication, but add now a short expiry on held slots and show the proposer's identity to the
> approver.*
>
> Not in this WO: the lows on PR #101 (L5–L7, L11, L12, I3) and the extras, which are one batch after
> the mediums (`-2012`).

**Cadence:** build. Commits on `wo/CSR-WO-2003`; PR #101 left unmerged.

## 1. Scope

### M1 — the policy pinned by an expected digest

1. **`CLEARSEAL_WINDOW_POLICY_SHA256`**: the SHA-256 of the policy file's bytes, 64 lowercase hex
   characters, read from the same settings snapshot as `CLEARSEAL_WINDOW_POLICY`, before any edition
   code runs.
   - Policy set, digest unset or empty → **start refused**, naming the missing variable.
   - Digest malformed (not exactly 64 lowercase hex) → start refused.
   - Digest set, policy unset → **start refused**: the operator meant windows on, and a node that
     silently runs without them hides a deleted or unset variable. (This closes the red team's "unsetting
     the variable turns windows off silently" for the case where the operator pinned one.)
   - Both unset → windows off, as today (WIN-5), byte for byte as `main`.
2. **Compared before parsing.** `loadWindowPolicy` hashes the bytes it read and compares them with the
   expected digest in constant time before `parseWindowPolicy`. A mismatch writes
   `window-policy-refused` with the path, the actual digest, the expected digest and
   `reason: digest-mismatch`, and refuses start. Nothing in a mismatched file is parsed, so nothing in it
   can affect what the refusal says.
3. **Why an operator-supplied digest, not a field in the manifest**, recorded so it is not relitigated:
   the manifest is the edition's artifact with a fixed canonical form (`manifest_version`; an extra
   top-level field is a migration for every port), and the window policy is the deployer's own, which
   the 2026-11-29 ruling deliberately kept out of the manifest. A signature waits for the
   release-integrity control and its key custody (architecture §8; the gate's 2026-11-30 RT-01 ruling).
   The digest gives what the ruling asks for now: a policy edited in place, without the operator also
   changing the pinned value, refuses start.
4. **Docs.** WIN-6 is rewritten to say *pinned*: the expected digest, the comparison, the four start
   cases above. `.env.example` gains the variable, blank, with a one-line comment;
   `ceiling/PORTING.md` shows how to compute the digest (`sha256sum`, and the Node one-liner for
   Windows hosts). The example policy in `pins/` gains no digest file: the operator computes it for the
   bytes they deploy.

### M2 — a held slot expires soon, and the approver sees who proposed it

5. **A short proposal lifetime.** A pending window proposal expires after
   `APPROVAL_WINDOW_PROPOSAL_TTL_SECONDS` (default **120**; minimum 30; at most
   `APPROVAL_REQUEST_TTL_SECONDS`, a larger value refusing start), not after the request lifetime
   (600 s by default). Expiry writes `window-expired` (`phase: proposal`) as today, and frees the slot.
   The link stays refused as `link-expired` afterwards, as now.
   - Reasoning: the slot is the squatter's lever, and its value is how long it is held. A person reading
     the notification decides in seconds to a couple of minutes; 120 s is enough for that and reduces a
     squat from 10 minutes per proposal to 2. It does not close M2 (the gate kept that as the accepted
     risk until P6); it bounds it.
6. **The proposer's identity, as the node knows it.** Until P6 the proposer is not authenticated, so
   its identity is the **network peer the approval listener accepted the connection from**
   (`req.socket.remoteAddress` and port), and nothing the request says about itself:
   - no `X-Forwarded-For`, `Forwarded` or any other header is read for it (all are the caller's own
     words). Behind a reverse proxy this is the proxy's address; `ceiling/PORTING.md` says so, and says
     that proxy-aware attribution waits for P6;
   - the address is frozen into the proposal when it is made (WIN-17) and shown, through `visible.ts`,
     in three places: the **notification** (a node-authored part placed *before* the proposer's purpose
     text: `proposer: unauthenticated, from <address>`), the **decision view** (`windows.ts` `#view`,
     a `proposer` field reading the same), and the `window-requested` and `window-opened` audit rows
     (`proposer` field);
   - a proposal whose peer address is unavailable (a closed socket) is refused, not shown as unknown.
   This also adds the *unauthenticated* marker the red team asked for on the decision view (part of
   L7); the rest of L7 (reordering the remaining notification parts and delimiting the purpose) stays
   in the lows batch.
7. **WIN-16 and WIN-17 rewritten** to state: one pending proposal per principal, held at most the
   proposal lifetime; the accepted risk, in so many words (*an unauthenticated peer can hold a
   principal's slot for one proposal lifetime at a time, and the approver sees its address; closed by
   P6*), and the proposer field.
8. **Test data:** every address in a test or a doc is loopback: distinct proposers are distinct
   addresses in `127.0.0.0/8` (the listener can bind them on Linux) or `::1`. The leak gate refuses
   every routable IPv4 literal, the documentation ranges included, and that is the rule to keep, not
   to allow-list around. No real address, host name or deployment identifier anywhere (N6, the
   2026-11-30 standing constraint).

## 2. Invariants

- **N2, fail closed:** every start case in §1.1–§1.2 that is not "both unset" or "both set and match"
  refuses start; a mismatched policy is never parsed.
- **N5:** each new control has a deletion row that turns the suite red (§3).
- **WIN-1…WIN-4 and the ceiling** are unchanged: no tool becomes windowable that was not before.
- **The phase-gate clause** (WIN-19) and every existing `-2003` test stay green.
- **Protected surfaces:** `pinning/`, `capability/`, `transport/`, `auth/` and `provenance/` diff to
  empty. `approval/` changes only in `service.ts` (passing the proposer through) and only for windows.

## 3. Tests / acceptance

- **The red team's M1 repro, as a test:** a node started with a policy and its digest; the file
  rewritten to add a listed tool and `max_seconds: 2592000`; restart → **start refused**,
  `window-policy-refused` with `digest-mismatch`. Fails on `1d54adf`, passes after.
- The four start cases of §1.1, each with its refusal or its success asserted.
- **M2:** a proposal not decided within the proposal lifetime expires, writes one `window-expired`
  row, and a new proposal for the same principal is then accepted; the lifetime's bounds refuse start
  outside them; the notification, the view and both audit rows carry the proposer's address, and a
  forged `X-Forwarded-For` does not change it.
- **Deletion rows** for: the digest comparison, the digest-required check, the digest-without-policy
  check, the proposal lifetime (stub it back to the request lifetime), and the proposer field in the
  view. `--self-test` and `scripts/deletion-coverage.test.mjs` stay green.
- `npm test` and lint green; every pre-existing `-2003` test green.

## 4. Scope fence

Not in this WO: L5 (one generic refusal), L6 (audit rows for unauthenticated GETs), the rest of L7,
L11 (charge before deciding), L12 (DNS pinning in the webhook guard), I3 (suspend and the monotonic
clock), a sanity cap on `max_seconds`, lazy close rows. All are the lows batch. Not in this WO:
proposer authentication (P6), letting several proposals per principal sit side by side (the red team's
proposal; the gate kept the one slot), and any change to the manifest's form.

## 5. Adversarial pass

A fresh subagent attacks the new head: a policy file swapped between the read and the hash; a digest
in upper case or with whitespace; a policy and digest that match but the policy is refused on its
contents (the refusal row must still carry both digests); a proposer address that is IPv4-mapped IPv6;
a proposal racing its own expiry; a squatter re-proposing at the instant of expiry. Record every
finding in FEEDBACK with its severity, fixed or not.

## 5a. Reduction pass

Diff-sized.

## 6. Upward feedback

Replace `FEEDBACK.md` on the branch after promote-or-needs-none of the current `-2003` FEEDBACK. Lead
with: the M1 repro failing before and refusing after; how the read-then-hash sequence keeps the bytes
hashed and the bytes parsed the same bytes. Then the standard schema, gates, and *deliberately not
built*.

## 7. Flag-and-stop

- A change that makes any tool windowable that was not before, or touches WIN-1…WIN-4.
- A need to change the manifest's form, `pinning/`, `transport/` or `auth/`.
- Any path where a policy that fails the digest is parsed, or windows run without a matching digest.
- A real address, host name, person or deployment identifier anywhere in the diff.

## 8. Kickoff prompt

`/goal`:
> On PR #101's branch, a window policy whose bytes do not match the operator's pinned digest stops the
> node from starting, a window proposal holds its principal's slot for at most a short configurable
> lifetime, and the approver sees the proposer's network address on every surface a decision is made
> from, each with a deletion row that turns the suite red. Pushed to wo/CSR-WO-2003 and left unmerged.

Kickoff:
- **Sync:** fetch; check out `wo/CSR-WO-2003` (expect `1d54adf`); confirm this WO is on `main`.
  Cadence: build, on the existing PR.
- **Read first:** this WO; `-2003` §1.5–§1.6; WIN-6 and WIN-15…WIN-17; `node/start.ts` :330-356.
- **A correction to a premise:** `-2003` §1.5 said *pinned* and specified only an audit. That was mine.
  This WO is what *pinned* should have meant.
- **What the last run got right:** keeping the policy a file of its own (it refuses to be the
  manifest, the audit log or its anchor) was better than I asked for; keep the same care with the new
  digest variable.
- **Gates:** flag-and-stop is §7. Push at each green checkpoint.
- **Report:** the commit, the M1 repro before and after, the `--row` lines, the proposal lifetime's
  default and bounds as built.
