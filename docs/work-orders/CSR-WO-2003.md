# CSR-WO-2003 — The capability ceiling and tiered windows: planned work without forty pings, and a line no window lifts

> **Status: fireable.** All three owner calls in §0.3 are ruled by the gate: call 1 on 2026-11-28 (shape
> C), calls 2 and 3 on 2026-11-29 (the window's length is the deployer's; no tool-specific rule in the
> core). §1 is written to the rulings; §0.4 records the principle the gate stated with them.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** `main` at kickoff (verify live HEAD; it must
contain `-2008b`'s merge).
**Branch:** `wo/CSR-WO-2003`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session, in its own worktree.
**Phase:** P2 · **Phase exit gate:** *"a window opened for one principal is proven not to authorise
another"*, and the §8 row *Capability ceiling and tiered windows* reads *built* with its red-proof
(`docs/roadmap.md` P2).
**Grounds:**
- `docs/northstar.md` N1, N2, N5, N7.
- `docs/architecture.md`: §5 *Capability ceiling and tiered windows*, *Approval mechanism*, *Message
  provenance*; §7.1 *A prompt-injected model*; §8 rows *Capability ceiling and tiered windows* and
  *Approval gate*.
- The standard at the pinned edition `66b640d`: §3 (Rule-of-Two, elevated, provenance floor) and §8
  #11 and #12.
- The source of this WO's design: the architect's proposal in the gate's 2026-10-07 session, kept
  verbatim on the operator's machine and summarised in §0.
- Seams: `packages/core/src/approval/` (`listener.ts`, `policy.ts`, `service.ts`, `settings.ts`,
  `notifier.ts`, `RULES.md`), `packages/core/src/capability/` (`fields.ts`, `ladder.ts`,
  `RULES.md`), `test/deletion/controls.json`.

> **What this is:** approval as built (`-2001`) is one decision per call. That is right for a one-off
> dangerous action, and it wears an operator out during planned work. Forty config changes in an hour
> mean forty approvals, and the predictable response is to switch the control off, which is the
> failure the standard warns about most.
>
> A **window** is "for the next hour, principal X may use tools A and B, for this purpose". The
> **ceiling** is the line no window can lift. In kitchen terms: a window is "you're on sauté tonight,
> you don't need to ask before every pan"; the ceiling is "nobody touches the walk-in compressor
> wiring, whatever the shift".
>
> This WO builds both in the core, defaulted-safe, as an **operator option**. The ceiling is the
> standard's and fixed; everything below it is the deploying developer's to choose, in a pinned
> **window policy** the core verifies at load. It is NOT the in-call approval tier (`-2001a`), NOT
> caller entitlement (P6), NOT an eleventh pinned field, and NOT any general-purpose tool.

**Cadence:** build. One PR, left unmerged for review. Security-critical, so the architect reviews it
line by line, an external red-team runs before merge (roadmap *Standing cadence*), and it is not
batched with anything.

## 0. What is fixed before the build

### 0.1 What the standard constrains (pinned edition `66b640d`)

1. **§3 Rule-of-Two.** A Rule-of-Two obligation is discharged "by an elevated human confirmation
   **or** by demonstrable containment". A window is neither: it is an earlier, broader yes, not the
   confirmation of a call. **A window can never cover a Rule-of-Two approval.** This is APR-6's
   lesson applied before building.
2. **§3, the provenance floor.** "An effect above the floor (escalate, grant, **open a maintenance
   window**, lower a guard) is refused regardless of a valid signature." So **no message and no tool
   call can open a window.** A window opens only on the approval listener, which the caller cannot
   reach.
3. **§8 #11, unpinned authority.** A gate whose decision depends on something the manifest does not
   hash can be escaped without anyone noticing. A window is runtime state by nature, so the danger is
   a window that becomes an allowlist the pinning system does not know exists. **A window may only
   choose from tools the pinned data already makes eligible. It never makes a tool eligible.**
4. **§8 #12, the unspoken capability.** Decide who may open a window before shipping the code that
   honours one. Here: a human on the approval listener, and nobody else.

### 0.2 Ratified by the gate

- **2026-11-27: windows are an operator option, and the reference ships purpose-built tools only.**
  The reference may describe and implement a window. It ships no `run_command`, no general shell and
  no general-purpose tool in any edition (N7 and the northstar's non-goals; recorded in
  architecture §10).
  - What it means here: windows are **off unless the operator configures them**. With no window
    setting, the core behaves exactly as `-2001` does today, byte for byte.
  - `arbitrary_exec` stays refused by construction. A window never reaches it, and this WO never adds
    one.

### 0.3 Owner calls — the gate's (all three RULED: call 1 on 2026-11-28, calls 2 and 3 on 2026-11-29)

**Call 1 — the shape. RULED 2026-11-28 by the gate: C (tiered).** The options are kept below as the record.
- **A. The window replaces approval.** Inside the window, eligible calls run with no per-call
  approval. Most autonomy. But an injected model running as that principal gets free use of the
  tools for the whole window, and the shape breaks the standard wherever it touches Rule-of-Two.
- **B. The window is an extra gate.** Elevated tools are refused outside a window and still need a
  per-call approval inside one. Safest, since an elevated tool is exposed only while a window is
  open. But it adds friction and does nothing for the problem windows exist to solve.
- **C. Tiered (the October recommendation).**
  - *Below the window line:* a tool that needs approval only because it is pinned `elevated` runs
    inside a window without a per-call approval. That means it is not Rule-of-Two obligated and not
    `arbitrary_exec`. Every such call is audited as "ran under window W".
  - *Above the ceiling, never lifted:* every Rule-of-Two approval, and `arbitrary_exec`. These always
    need a per-call human approval, window or not.
- **Architect's recommendation: C.** It is the only shape that solves the problem without breaching
  §0.1.1.

**Call 2 — the duration cap. RULED 2026-11-29 by the gate: no core cap; the length is the deployer's.**
- The gate's words: *"since this is a general purpose reference server, we don't have to even set a
  window to extend out to 8 hours. That is up to the deploying developer as to how long and interval
  length"*; and *"Safer to always have this tools time out and lock out when not in active use."*
- **As built:** the core imposes no maximum. The deployer's window policy (§1.5) must state a maximum
  window length and an idle timeout, both finite; a window must state its duration when it opens, at
  or below the maximum; a window with no expiry cannot exist. No window survives a restart. The
  example policy the reference ships uses 1 hour and 15 minutes idle, as a starting point, not a rule.
- The October proposal (1 hour default, 8 hours refused) is kept here only as the record.

**Call 3 — Tools that must never be windowed. RULED 2026-11-29 by the gate: no tool-specific rule in the
core; which tools a window may cover is the deployer's choice, below the fixed ceiling.**
- The gate's words: *"The ClearKey GH token minting mechanism and PR merging tools are specific to our
  use case. And not necessarily how or why a user of the reference server might build out their own
  toolset."*
- **As built, the architect's implementation of the ruling:** option (d) is **not** built: it would
  have the reference decide, for every deployer, that no `state_change` tool is ever windowable. The
  ceiling stays the standard's and is fixed in code (Rule-of-Two obligations and `arbitrary_exec`,
  §0.1). Below it, a tool is windowable **only if the deployer names it** in the window policy, an
  **opt-in** list: a tool not named is never windowed. The policy is a **second pinned artifact**,
  the same shape architecture §5 *Caller entitlement* already rules for the entitlement map (decision
  #15): read once at start, its SHA-256 audited, every window row carrying that digest. That answers
  (b)'s weakness: an opt-in list fails closed when deleted, and a change to it is a visible re-approval
  and a restart, never a silent edit.
- The October options and (d) are kept below as the record.
- The reference ships no mint or merge tool (§0.2). But a port inherits this ceiling, so the rule has
  to exist in the core.
- Under C, a trusted-facing `elevated` `state_change` tool would be windowable unless something says
  otherwise. The October options:
  - **(a)** Accept it, and rely on the operator pinning such tools `untrusted_input_facing`, which
    puts them above the ceiling through Rule-of-Two.
  - **(b)** Add a narrowing-only operator setting, "never windowed: these tools". It can only
    tighten, but it is a small list outside the manifest, which brushes against §8 #11.
  - **(c)** Propose an eleventh pinned field upstream.
  - October leaned **(b) now plus (c) proposed**.
- **New option (d), the architect's recommendation: let the rung decide.**
  - A tool is window-eligible only if it is pinned `elevated` **and** its `capability_class` is
    `owned_state`.
  - `owned_state` already requires a pinned, hashed, reviewed one-line `recoverability_basis` (CAP-5).
    So "a window may skip the per-call approval" becomes "this effect is recoverable, and the pinned
    record says how".
  - `state_change` tools (mint, merge, anything whose effect the node cannot undo) are never
    windowed, by pinned data, with no new field and no list outside the manifest.
  - **The cost:** an operator who wants a window over a `state_change` tool must first argue it down
    to `owned_state` with a basis a reviewer accepts, and that argument is the point.
  - (d) sits between B and C. It also leaves (c) unnecessary unless a port shows an irreversible
    `owned_state` tool, which would be a mis-pinned tool rather than a missing field.

### 0.4 The principle the gate stated with the rulings (2026-11-29)

*"Let's build out the reference server according to reality."* The reference is a general-purpose,
quickly deployable, hardened MCP `2026-07-28` + OAuth 2.1 + ClearSeal shell that a developer loads with
the tools they choose. Consequences for this WO:
- **Mechanism in the core, policy with the deployer.** The core fixes only what the standard fixes (the
  ceiling, §0.1). Lengths, idle timeouts, which principals and which tools a window may name: the
  deployer's, in the pinned window policy.
- **The fleet's own setups are examples, not rules.** A node that windows its own shell, token-minting
  and merge tools is a port's design (§4). This WO documents the seam such a port plugs into (§1.10);
  it builds none of those tools.
- **Per-caller tool sets** (some callers see every tool, some a curated few) are caller entitlement:
  P6, whose trigger this statement meets (roadmap, 2026-11-29). Not built here; §1.10 names the seam.

## 1. Scope — numbered, specific (written to calls 1–3 as ruled)

1. **The ceiling, pure, from pinned fields only.**
   - `windowEligible(tag)` is true iff `elevated`, **not** Rule-of-Two obligated (per `obligationOf`:
     no CAP-2 or CAP-3 requirement), and **not** `arbitrary_exec`. Nothing else: no rung or class rule
     beyond the standard's (call 3).
   - It reads nothing outside the canonical field set. Extend `GATE_READ_FIELDS ⊆ canonicalFieldSet()`
     (the `test:subset` invariant) to cover it.
   - A tool is **windowable** iff it is `windowEligible` **and** named in the loaded window policy
     (§1.5). Both, always; the policy can never lift a tool over the ceiling.
2. **Opening a window: the approval listener only, a human only.**
   - A window binds: one named principal, the authenticated `sub` (architecture §5 *Token
     acceptance*), which the policy lists (no wildcard); a list of tool names, each windowable over the
     **pinned** set (no wildcard, and a name that is not windowable refuses the whole request rather
     than being dropped silently); a required purpose text, escaped the same way the approver's view is
     (`visible.ts`); a required duration ≤ the policy's maximum; and an opener who is a human through
     the confirm-URL path.
   - The opener is never the window's principal. The delegated approver cannot open a window (APR-6
     reasoning: a window is broader than one approval).
   - Nothing on the main listener, no tool call and no signed message opens, extends or widens a
     window (§0.1.2).
3. **Honouring a window.**
   - An eligible call from the window's principal, inside its lifetime, to a listed tool runs without
     a per-call grant.
   - The audit row records `window` with the window's id, its opener, its purpose digest and the
     approval it stood in for.
   - Every other call takes `-2001`'s path unchanged.
4. **Closing.** The operator closes a window early on the approval listener. Expiry and the idle
   timeout are checked per call against a monotonic clock: a window with no honoured call for the
   policy's idle timeout is closed, and the next call takes `-2001`'s path. A restart closes every
   window: windows are in memory only, by construction, so none survives a crash.
5. **The window policy, a second pinned artifact.** `CLEARSEAL_WINDOW_POLICY` names it, by the same
   rules as `CLEARSEAL_MANIFEST` (an absolute path or a `file:` URL, a regular file, no link on the
   path, read once before the edition is imported).
   - **Unset: windows are off**, every open-window request is refused with that reason, and the node
     behaves byte for byte as on `main`.
   - **Contents, exact keys, nothing else** (an unknown key refuses start): `v` (must be 1);
     `max_seconds` and `idle_seconds` (positive safe integers, `idle_seconds ≤ max_seconds`; no core
     cap, call 2); `principals` (a non-empty list of `sub` values a window may name, no wildcard);
     `tools` (a non-empty list of tool names).
   - **At load, fail closed:** every listed tool must be in the approved manifest and
     `windowEligible`, or the node refuses to start, naming the tool; a duplicate entry refuses start.
     Nothing is dropped silently.
   - **Audit:** one `window-policy-loaded` line with the path and SHA-256, as the manifest has; every
     window-open, window-close and ran-under-window row carries that digest.
   - **Ship:** `.env.example` documents the variable; `pins/` gains an example policy with 3600 and
     900 (JSON has no comments: `PORTING.md` explains each key), its `sub` values fake and looking
     fake (N6).
6. **The approval-subsystem items carried from `-2001`'s red team** (they live on the same listener):
   1. The webhook notifier refuses link-local, cloud-metadata and private addresses unless the
      operator explicitly allows them (a guarded default for Grok's info item).
   2. One retry with backoff on a failed notification, before the request is left to expire.
   3. Four checks the red team did not run, each becoming a test: swapping `requestState` on a live
      node; the timing of the code comparison; clock manipulation (wall-clock jumps must not extend a
      grant or a window); and memory at the 1,000-pending cap.
7. **Rules.** A `packages/core/src/ceiling/RULES.md` written before the code, one rule per sentence
   of §0.1, each with its red-proof and its control-deletion row. **One row per control in the same
   PR** (`test/deletion/README.md`).
8. **§8 row and teaching.** The architecture's §8 row's red-proofs become tests. The teaching edition
   gains nothing executable here (`-2005` owns the tour), but `RULES.md` is written to be read.
9. **`FEEDBACK.md`** per §6.
10. **The deployer's guide to windows**, in `ceiling/RULES.md`'s companion `ceiling/PORTING.md`, written
    for a developer who has not read this WO:
    - how to write and approve a window policy, and what the core refuses and why;
    - the ceiling, stated as the standard states it, and why no policy lifts it;
    - **seams, documented and not built:** per-caller tool sets (P6: where the principal is available
      and where an entitlement map would plug in); a port's own tools under a window, worked through
      generically — a tool that mints a short-lived credential, a tool that merges a change — as
      `elevated`, trusted-facing `state_change` tools a deployer may choose to list;
    - **what stays outside:** a general shell or `run_command` is `arbitrary_exec`, refused at
      construction in the reference (N7, ruled 2026-11-27). A fork that adds one leaves the reference's
      guarantees, and the guide says so plainly rather than showing how.

## 2. Invariants

- **N1.** Every tool still passes the core's gate; a window never serves a tool the registry did not
  admit.
- **N2.** No unpinned authority: eligibility is derived from pinned fields, and the subset invariant
  is extended to prove it.
- **N5.** Every new control has a row whose stub makes the suite fail by assertion.
- **N6.** The leak gate runs before every push.
- **N7.** No `arbitrary_exec`, no general shell and no general-purpose tool. The ceiling makes
  `arbitrary_exec` unwindowable even in a port.
- **Additive when unwired.** With `APPROVAL_WINDOW_MAX_SECONDS` unset, every existing test passes
  unchanged and approval behaves byte for byte as on `main`.
- **Fail closed.** A malformed window policy refuses start; a listed tool that is not in the manifest
  or not `windowEligible` refuses start; an unknown window id refuses the call; a tool that is not
  windowable in an open request refuses the whole request.

**Protected surfaces, which must diff to empty:** the four steering documents; `pinning/**` and the
canonical form (no new pinned field: call 3); `transport/**`; `auth/**`; `provenance/**`;
`containment/**`; existing rows and stubs in `test/deletion/`, which may be added to but not edited.
`approval/**` and `capability/**` change only as §1 names.

## 3. Tests / acceptance — proven, not asserted

1. **A window for one principal does not authorise another.** It is refused, audited, and the
   handler-entry counter reads 0. This is the phase gate's clause.
2. **Above the ceiling, refused under a window, whatever the policy says:**
   - an untrusted-facing `state_change` tool (Rule-of-Two) inside an open window still answers
     *approval pending*;
   - a policy that lists a Rule-of-Two tool refuses start, naming it;
   - an `arbitrary_exec` fixture is refused at construction as today, and never appears in any
     window's eligible set.
2a. **Below the ceiling, the deployer decides:** a trusted `elevated` `state_change` tool the policy
   lists runs under an open window without a per-call grant, audited as ran under window W with the
   policy digest; the same tool **not** listed still answers *approval pending* inside the window.
3. **A window cannot be opened** from the main listener, by a tool call, by a signed message, by the
   delegated approver, or by its own principal. Each attempt is refused by name.
4. **Wildcard principal, wildcard tools, an unpinned tool name, a missing purpose, and a duration
   over the maximum** are each refused.
5. **Restart closes windows**, early close works, and expiry and the idle timeout hold against a
   wall-clock jump forward and backward.
5a. **The policy:** unset → windows off; each malformed policy (unknown key, `v` ≠ 1, zero or
   non-integer lengths, `idle_seconds > max_seconds`, empty or wildcard `principals`, an unknown or
   duplicate tool) refuses start by name; a long `max_seconds` (30 days) is accepted, since the core
   sets no cap; a principal not in `principals` cannot be named by a window.
6. **Unset setting means byte-identical behaviour:** the full `-2001` suite on `main` passes on the
   branch with the setting unset.
7. **§1.6's four checks and two hardenings** each have a test that fails without the change.
8. **Every new row is red by assertion**, `--self-test` passes, and every shard is under five minutes.

## 4. Scope fence — NOT in this work order

- The in-call (MRTR) tier (`-2001a`); caller entitlement and per-caller tool sets (P6; §1.10
  documents the seam only).
- An eleventh pinned field or any canonical-form change. The window policy is a separate pinned
  artifact precisely so the canonical form does not change.
- Any window that persists across a restart; any window over more than one principal.
- Any general-purpose tool, mint tool, merge tool, or exec tool, including as a fixture beyond the
  existing construction-refused exec fixture.
- The P2 hardening list (frozen built-ins, C7, H7, SIGINT, versions): its own WO.
- The S25 node's own window mechanism. It is that node's design and out of this repository.

## 5. Adversarial pass

A fresh subagent, then the external red team before merge. Attack:
- **Widening.** Try every way to make a window authorise more than it names: principal aliasing
  (case, Unicode, the token's `sub` versus `azp`); a tool renamed between the opening and the call;
  a manifest reload while a window is open; two windows whose union reaches a tool neither lists.
- **Opening.** Reach the approval listener from the main listener's principal, by any route: a
  proxy header, `127.0.0.1` versus `::1`, a redirect from the notifier.
- **Time.** A wall-clock jump; a window opened at the exact maximum; a call already in flight when
  the window expires.
- **Unpinned authority.** Hunt for any input to `windowEligible` or to the honour path that the
  manifest does not hash.
- **The unwired path.** With the setting unset, look for any byte-level difference from `main`.

Fix the reversible findings; record all of them.

## 5a. Reduction pass

Subsystem-sized (this WO is the last control before P2's exit gate).

## 6. Upward feedback

`FEEDBACK.md`:
- promote-or-needs-none for `-2008b`'s findings first;
- the standard schema per finding;
- a gates line;
- *deliberately not built*.
- Lead with anything in §0.1 the code could not honour exactly as written.

## 7. Flag-and-stop

- Any eligibility input outside the canonical field set. That is unpinned authority: stop.
- Any path that opens, extends or widens a window without a human on the approval listener.
- A Rule-of-Two approval that a window would discharge.
- Any need to change the canonical form, `pinning/**` or `transport/**`.
- Behaviour with the setting unset that differs from `main` in any test.
- A secret or a deployment identifier anywhere in the diff.

## 8. Kickoff prompt

`/goal`:
> A human on the approval listener can open a window that lets one named principal call deployer-listed
> elevated tools without a per-call approval, for a finite time, from a pinned window policy verified at
> load; no window ever covers a Rule-of-Two approval or arbitrary_exec, authorises anyone or anything it
> does not name, or opens by any other route; with no policy the node behaves exactly as main. Parked as
> one unmerged PR from wo/CSR-WO-2003 for review and the external red team; recorded exemptions are
> acceptable with their reasons.

Kickoff:
- **Sync:** sync from `main` and confirm the docs PR that made this WO fireable is in it. Cadence: build,
  security-critical.
- **Read first:** this WO (§0.3 and §0.4 are the rulings); architecture §5 *Capability ceiling and
  tiered windows*, *Approval mechanism*, *Caller entitlement* and *Token acceptance*;
  `capability/RULES.md`, `approval/RULES.md`; how `node/settings.ts` reads and audits the manifest,
  which the window policy copies.
- **Commit identity and push path:** as on `-2004`.
- **Gates:** flag-and-stop is WO §7.
- **Check in at each green checkpoint:** push working state, since a usage limit can land mid-build.
- **Report:** the PR link; the `--row` lines; the window policy's exact schema and its load-time
  refusals; the unset-policy byte-identity proof; anything in §0.1 or §1.6 already built elsewhere,
  with where.
