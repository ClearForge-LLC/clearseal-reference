# CSR-WO-2017 — P2 exit fix round: every event audited by name, one principal cannot hold the node, operator files outside every root

> **Status: built and merged (`de8e2c2`, PR #134) 2026-12-08, with fix round `-2017a`.** Held out of the
> repository until the fix merged, by the gate's ruling (fix first, then publish); published after the merge.
> **Security-critical:** it changes the audit control and the approval listener. The external red team re-tests
> it, as the P2 exit gate's full-system red team, before merge; then the gate rules.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main`.
**Branch:** `wo/CSR-WO-2017`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session.
**Phase:** P2, the exit gate.

**Grounds:** the full-system red team of 2026-12-08 at `5ab4a22` (architecture §10). It found no authorization
bypass, but one High against the audit control and five lesser findings. The P2 exit gate requires that no High
be open.

## 0. Why

Each control is green alone. The red team found where they meet:
- windows, provenance and delegation each emit their audit events;
- the durable store knows none of those events by name, so it writes them as `unlisted`, by `unattributed`;
- the tests assert at the audit seam, before the store shapes the row, so they never saw it.

An elevated tool run under a window therefore leaves no durable record of who opened that window, for whom, or
when it closed.

## 1. Scope

### 1.1 F1 (High): every event the core emits is audited by name

The store's event table (`audit/policy.ts`) lists none of these 17 events:
- `approval-window-ran`, `approval-delegation-contained`, `approval-approver-default`, `approval-capacity-burst`;
- `window-opened`, `window-requested`, `window-closed`, `window-declined`, `window-expired`,
  `window-decision-refused`, `window-notified`, `window-notify-failed`, `window-refused`, `window-policy-loaded`,
  `window-policy-refused`;
- `provenance-accepted`, `provenance-refused`.

1. Add every one of them, and any other emitted event the table lacks, with its principal rule and its fields'
   kinds, as the rules that define each event name them (WIN-6, WIN-20, PV-8, APR-6 and the rest). No value the
   rules keep out of a row (an argument value, a link, a code, a purpose's text) may become a field.
2. **One test makes the class impossible to repeat.** Every event name emitted anywhere in `packages/*/src` must
   be in the table:
   - collect the names from the emitters, by a registry or by a static scan you justify in FEEDBACK;
   - the test fails on any name that is missing;
   - the `unlisted` path stays for an edition's own events, but the core has none.
3. **End-to-end red-proofs through the real store (`shapeRow` and the JSON-lines log), not the seam.**
   - A window is proposed, opened, used for an elevated call, and closed: each row names its event, principal and
     fields, and `audit verify` passes.
   - A delegated listing at start.
   - A provenance accept and a refuse.
   - Add deletion rows.
4. **State it.** AU-rules say that the table is the contract for every core event.

### 1.2 F2 (Medium): one principal cannot hold every in-flight slot

The capacity slot is taken before the body is read, and there is no cap per principal. So one authenticated
caller stalling 32 bodies holds the node at `503` for everyone, while spending too few tokens for the rate
limit to fire.
- Add a per-principal in-flight cap (default small, such as 4; validated in the snapshot; at most half the global
  cap), checked when the slot is taken. Over it, that principal is answered as the rate limit answers, and
  other principals are served.
- Say whether a body-read deadline shorter than the request timeout is also needed, and measure it.
- Red-proof: the red team's stalled-body flood, with another principal still served. Add a deletion row.
- State it in `rate-limit/RULES.md`.

### 1.3 F3 (Medium, needs an operator's misconfiguration): operator files are never inside a tool's root

At start, refuse, naming both paths, when any of these resolves inside any pinned tool's containment root:
- `AUDIT_LOG`, `AUDIT_ANCHOR`;
- the audit digest or signing key files;
- the manifest;
- the approval or window policy files;
- any other file the node reads as configuration or writes as its own state.

Resolve through links. Add a red-proof (the red team's: the audit key read through `notes.read`) and a deletion
row.

### 1.4 F4 (Low): `audit verify` tells "unanchored" apart

A log whose rows no checkpoint covers exits with its own non-zero code and says so. That covers both cases:
rows present with zero checkpoints, and rows past the last checkpoint. A script that reads only the exit code
cannot then pass a log no key signed. Keep AU-12's stated limit and its wording.

### 1.5 F5 (Low): the confirm-URL decides only after the call was shown

On the link path, a decision (`approve` or `decline`) is refused until that link's `show` has been served, so
APR-17's "sees the whole call or decides nothing" is true of what happened:
- the refusal is by name;
- it spends nothing;
- it does not count as a wrong code;
- the audit row for a decision records that the show preceded it.

The delegated approver's view already carries the call, so it is unaffected.

### 1.6 F6 (Low): the approval listener refuses cross-origin browser requests

As the main listener does, the approval listener refuses a request whose `Origin` is present and not its own,
and a body whose `Content-Type` is not `application/json`. Red-proof: the red team's `text/plain` window proposal
with a foreign `Origin` is refused.

### 1.7 Small items

- **I1:** look up `NAMED` with `Object.hasOwn`, so `constructor` and `__proto__` answer `-32601`.
- **CI flake:** the control-deletion job's baseline failed twice on the wall-clock test "the worst 16 KiB call's
  view … under 200 ms" (204.6 ms and 219 ms on loaded shared runners), on trees that pass everywhere else.
  - Keep the budget in the `test` jobs.
  - Make the deletion job's baseline not decide on wall-clock time: exclude timing tests from that job's baseline
    by a named tag, or give that job its own stated budget.
  - Say which, and why the control-deletion rows lose nothing by it.

## 2. Invariants

- No pinned hash changes.
- Plain ASCII in the approver's view is unchanged.
- No new runtime dependency.
- No row field ever carries an argument value, a link, a code or a purpose's text.

## 3. Acceptance

- Each of §1.1 to §1.6 has its red-proof and a deletion row, red by assertion.
- CI is green on ubuntu and Windows.
- `npm run tour` passes.
- FEEDBACK lists every event added to the table with its fields, and records an adversarial pass and a reduction
  pass.

## 4. Flag-and-stop

Stop when:
- an event's fields would need a value the rules keep out of a row;
- the per-principal cap would refuse an honest single caller's normal concurrency (say what that is);
- the origin check would break an approver path the README documents.

## 5. Kickoff prompt

`/goal`:
> Every event the core emits is in the audit event table and written by name with its principal and fields, proven end to end through the real store for windows, delegation and provenance, with a test that fails on any emitted name the table lacks. One principal cannot hold every in-flight slot; operator files inside a tool's root refuse start; audit verify tells an unanchored log apart; the confirm-URL decides only after show; the approval listener refuses cross-origin browser requests; NAMED uses hasOwn; the deletion baseline no longer decides on wall-clock time. Each rule has a red deletion row, pins unchanged, CI green on ubuntu and Windows, parked as one unmerged PR from wo/CSR-WO-2017 for the external red team, or stopped at a flag-and-stop with the question in FEEDBACK.

Kickoff:
- Sync from live `main`.
- Read this WO, then `audit/policy.ts` and the AU rules, `ceiling/windows.ts` and its RULES, `provenance/verify.ts`,
  `node/start.ts`, `transport/server.ts` and the rate-limit rules, and `approval/listener.ts`.
- Write FEEDBACK §0 first: the full list of emitted events against the table.
- Build and park the PR.
- Report the PR link, the row count, the window end-to-end audit rows, and CI.
