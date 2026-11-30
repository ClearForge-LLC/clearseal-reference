# FEEDBACK: CSR-WO-2001b (red-team M4, M5 and M5b on approval: finished requests stop counting; deny by default with a per-tool pinned opt-in; CAP-2 met only by approval)

Branch `wo/CSR-WO-2001b`, cut from `main` at `441acd9`, which contains PRs #99 and #101. Built on
Node v24.21.0 on the build host, 2026-11-30. Every commit's author and committer is the project bot's
noreply address. Parked as one unmerged pull request, #105, for review and the external red team.
M5b (§1.12–§1.15) was added mid-round, as the gate confirmed it. I read it from the WO at `ca166cd`, on
the architect's branch.

## Read this first

- **Ruled and done (2026-11-30):** an elevated `arbitrary_exec` tool is now human-only, untrusted-facing or not (`approval/policy.ts`, APR-6, its test, row `approval-exec-human-only`). Then `main` (`3c5296d`) was merged at `a3bb9f1`. At the merge head: `npm run check` green (21 + 1,141 + 69 + 8 + 5); all 457 stubs apply; the 95 approval and ladder rows are all RED (210-test baseline), the new row among them; `--self-test` and the coverage detector pass. The decision below is closed by that ruling.
- **Decision needed: an elevated `arbitrary_exec` tool that is not untrusted-facing is decided by a
  delegate.** This was the adversarial pass's finding 1, Medium, and it predates this WO.
  - It is possible only with `EXEC_TOOLS_FORBIDDEN=false`, which is off by default.
  - Such a tool carries no Rule-of-Two obligation (CAP-3 applies to untrusted-facing tools only), so
    `humanOnly` is false. The 2026-09-28 ruling ("a delegate decides what CAP-7 alone requires") allows
    it, and `main`'s `policy.ts` gives the same answer.
  - It meets §7's flag-and-stop wording ("any path where … an `arbitrary_exec` approval can be decided
    by a delegate"), and the WO's §2 N7 line reads the same way. So it is flagged, not changed: changing
    it would overturn the 2026-09-28 ruling.
  - If the gate wants it closed, the change is one line in `approval/policy.ts`: `humanOnly` also true
    for an elevated `arbitrary_exec` tag. Add a test and a row with it.
  - APR-6 now states the case exactly: no opt-in can name an `arbitrary_exec` tool, and the trusted
    elevated one is raised for this ruling. An earlier draft of APR-6 overstated it as "never
    delegable".
- **The three repros, before and after.** Each "before" ran `main`'s code (`441acd9`) with the new test
  against it.
  - **M4.** One principal makes 1,000 decisions, half declined and half expired, then another
    principal asks.
    - Before: `✖`, `another principal is refused: {"kind":"refused","reason":"too-many"}`.
    - After: `✔`.
  - **M5.** A contained, elevated, untrusted-input `state_change` tool, with no opt-in, is approved by
    a delegate on the approval listener.
    - Before: `✖`; the delegate's decision was accepted (`{"decided":"approve"}`).
    - After: `✔`, refused `human-required`, and nothing ran.
  - **M5b.** A node starts with a non-elevated untrusted-input `state_change` tool that pins a domain.
    - Before: `✖`, `Missing expected rejection`; the node started.
    - After: `✔`. Start is refused:
      `tool "queue-writer": Rule-of-Two: an untrusted-input-facing state_change tool needs approval; a containment domain alone no longer discharges it (stricter than the standard). To serve it, mark it elevated: true in its capability tag, re-pin the manifest, and configure an approval backend (APPROVAL_BACKEND=listener)`.
    - The same tool marked elevated, with a backend, registers, and its call answers `pending`.
- **Every existing test that changed, and the rule that moved:**
  - `approval/book.test.ts`, *"APR-12: requests in all are capped…"*: the fourth request is refused as
    `capacity`, not `too-many`. APR-12: the live bound has its own name.
  - `approval/redteam.test.ts`, *"at the default 1,000 pending requests…"*: the same, `capacity`
    (APR-12).
  - `approval/settings.test.ts`, *"a full set of valid values…"*: it gains `APPROVAL_MAX_FINISHED` and
    `APPROVAL_DELEGATE_CONTAINED` (APR-6, APR-12).
  - `capability/ladder.test.ts` (CAP-2, M5b):
    - the full table: CAP-2 is `approval` only;
    - construction: 20 combinations are refused with no backend, not 18, because the two non-elevated
      untrusted `state_change` ones join;
    - *"Rule-of-Two refuses an untrusted state_change tool with no containment"*: it now also refuses one
      with a domain, with the new message. It used to prove the old discharge (served with a domain).
    - *"an empty containment set does not discharge Rule-of-Two"*: deleted by the reduction pass. Since
      M5b, every domain takes the same path as the CAP-2 test.
  - **Test infrastructure, no rule:**
    - `approval/harness.ts` gains a `contain` fixture tool (elevated, untrusted, `state_change`,
      `svc:fixture-queue`) and a `delegateContained` rig option;
    - `fixtures/pin.ts` gains `pinnedHash`, and its options type admits `delegateContained`.
  - Every other existing test is unchanged.
- **§1.15, editions and fixtures that relied on containment alone: none in an edition.**
  - The teaching edition's one untrusted-facing tool is `read_only`, so no manifest under `pins/`
    changed and no vector was regenerated.
  - Only the test fixtures named above changed.
  - The architecture §10 record of this departure is the architect's docs PR (#104), not this branch.

## What was built

### M4: only live requests count (`approval/book.ts`, APR-11, APR-12)

- **Live and finished.** A record is live while pending or approved-unredeemed. It is moved to the
  finished retention the moment it is declined, redeemed or expired.
- **The allowance.** A principal holds at most `maxPendingPerPrincipal` live records (default 3);
  one more is refused `too-many` and not notified.
- **The finished bound.** `APPROVAL_MAX_FINISHED` (default 1,000, 1 to 100,000) caps the finished
  records: the oldest goes first, and its link then answers `unknown`.
  - Records still go at request + grant lifetime.
  - Only a finished record is ever dropped, whatever its id.
- **The live bound.** `APPROVAL_MAX_PENDING` counts live records only. Reaching it is refused as
  `capacity`: one `approval-refused` row per burst, then an `approval-capacity-burst {refused: n}` row
  when a request next opens.
- **What the caller sees.** `capacity` reaches the caller as the approval status `capacity`. The
  transport's next-step sentence table (`dispatch.ts`, protected) has no line for it, so the text ends
  at "Nothing has run." A hint is a one-line transport change for later.

### M5: deny by default, and the per-tool opt-in (APR-6)

- **`humanOnly(tag)`** (`approval/policy.ts`) is true for any CAP-2 or CAP-3 requirement, whatever the
  domain.
  - Since M5b this agrees with the earlier form on every tag, so the line is labelled
    `belt-and-suspenders:` and exempted.
  - Verified with its stub applied: the deny test and the M5 repro stay green.
- **The opt-in.** `APPROVAL_DELEGATE_CONTAINED` is `<name>@<64 lowercase hex>`, separated by commas,
  parsed in `approval/settings.ts`. A malformed entry or a tool named twice refuses start.
- **The start checks.** `pinning/registry.ts` checks each entry against the admission, before any tool
  is built:
  - an exact name;
  - the exact pinned `tool_hash`;
  - `state_change` (`arbitrary_exec` is named with N7);
  - `untrusted_input_facing`;
  - `elevated`;
  - a non-empty domain;
  - no repeat.

  Any failure is a `DelegationError` naming the entry. Only a listed tool's `humanOnly` is false.
- **The start row.** `node/start.ts` writes one `approval-delegation-contained {tool, hash, domain}` row
  per listed tool.
- **The listing is the operator's statement.** The adversarial pass showed `fs:/etc` and `host:com`
  accepted. APR-6 says that the core checks the tool is the pinned one, never that its domain is
  narrow, and that its cage is cooperative.

### M5b: CAP-2 met only by approval (`capability/ladder.ts`, CAP-2, CAP-8)

- **CAP-2** is `anyOf: ["approval"]`, and its reason says how to fix a refused tool. CAP-2 and CAP-8
  are rewritten in `capability/RULES.md`, which records that this is stricter than the standard and
  why.
- **A pinned domain** still builds the cage and still gates the opt-in.
- **CAP-8** (an empty set is no domain) now applies to the opt-in only.

## Deletion rows

- **New rows: 19, all RED by assertion.** (The full run's lines are under *Gates*.)
  - `approval-live-only-counted`, `approval-allowance-counts-approved`;
  - `approval-finished-bound`, `approval-finished-never-live`;
  - `approval-capacity-reason`, `approval-capacity-one-row`;
  - `approval-delegation-hash`, `-state-change`, `-untrusted`, `-elevated`, `-domain`, `-empty-domain`,
    `-exact-name`, `-once`, `-applied`, `-row`;
  - `approval-delegate-entry-form`, `approval-delegate-entry-twice`;
  - `cap2-approval-only`.
- **Retired: 1 from `main`.** `rule-of-two-empty-domain`: its stub changed how a domain discharges
  CAP-2, which nothing does now. The same rule lives on as `approval-delegation-empty-domain`.
- **Replaced by an exemption:** `approval-deny-by-default`, a row added in this round, is a labelled
  layer behind M5b. I verified this by hand: with its stub applied, its named tests stayed green.
  Exempted with that reason.
- **Regenerated: 15 stubs from earlier work orders whose quoted lines this WO changed**, each with the
  same meaning:
  - `approval-drops-records`, `approval-grant-expires`, `approval-human-only-from-tag`,
    `approval-notify-cap`, `approval-redeemed-once`, `approval-redeem-records-approver`,
    `approval-repeat-not-renotified`, `approval-request-expires`, `approval-total-cap` (its control now
    reads "live records"), `approval-wait-shorter-than-ttl`;
  - `node-backend-from-snapshot`, `startnode-committed-file`;
  - `owned-state-auto-discharge`, `rule-of-two-arbitrary-exec`, `rule-of-two-state-change` (its
    control text updated).
- **Two start tests fixed.** The first run of `cap2-approval-only` timed out: when its stub let the node
  start, the test never closed it. The two start tests now close a node that starts anyway, then fail.

## Adversarial pass (WO §5)

A fresh subagent (Opus, for judgement on a security path) was given the diff and the WO, and the
loopback-only binding rule in its brief. It reported that nothing listened.

**What held:**
- **Allowance cycling:** 2,000 approve-then-redeem cycles; three approved-unredeemed records hold the
  allowance.
- **No live record dropped:** not by the finished bound (`maxFinished` 1, 3,000 records churning), and
  not by a sweep that expires many at once.
- **No race between the count and the insert:** `open` reads the clock once and is synchronous.
- **A replay at and after the drop:** `link-used`, then `unknown`.
- **Opt-in names:** a prefix, suffix, case variant, Cyrillic lookalike, full-width letter, zero-width
  suffix, `@` or `,` in the name, an older manifest's hash, or another tool's hash. Each is refused.
- **CAP-3 untrusted exec:** stays human-only, and its listing is refused (N7).
- **A window over an opted-in tool:** refused, because `windowEligible` excludes every CAP-2 tool.
- **A getter that changes between admissions:** refused as drifted.

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | Medium, pre-existing | A delegate decides a trusted, elevated `arbitrary_exec` tool (with `EXEC_TOOLS_FORBIDDEN=false`). | **Decision needed** (above); not changed. APR-6 corrected to state it. |
| 2 | Low | "A live record is never dropped" relied on ids never repeating: the drop loop did not check `live()`. | **Fixed:** the loop drops only a finished record, with a reused-id test and row `approval-finished-never-live`. |
| 3 | Info | One principal's history can shorten another's finished retention (2,000 decisions drop another's declined record, whose link then answers `unknown`). | By design (§1.3). No one is refused. Recorded. |
| 4 | Info | The burst count is written only when a request next opens. `capacity` has no next-step sentence (`transport/`, protected). | Recorded. |
| 5 | Info | The registry built directly accepted a repeated opt-in entry (two start rows). | **Fixed:** the registry refuses it too (row `approval-delegation-once`). |
| 6 | Info | A broad one-entry domain is accepted with the opt-in (`fs:/etc`, `host:com`). | The operator's statement. APR-6 says so. |

## Reduction pass (diff)

Reduction pass (diff): −9 net · 2 duplicates removed · 1 dead test removed · 1 protected kept (the
labelled `humanOnly` layer) · 1 finding below.
- **Taken:**
  - the duplicate empty-domain test;
  - a CAP-8 bullet that repeated CAP-2;
  - a sentence about a gone problem;
  - the stale CAP-2 control text in `controls.json`.
- **Kept:** `present()`'s `containment` case is dead in production, but the `cap2-approval-only` stub
  puts containment back into CAP-2's `anyOf`, and N7's prohibition uses the same `Control` member.
  Removing it would break that stub's build, so it stays. This is the finding.

## Gates

- **`npm run check` on the build host, at `bfd1d99`** (the code head; only this file changes after
  it): green, 21 + 1,140 + 69 + 8 + 5 tests, with typecheck, lint and build.
- **Deletion rows at `bfd1d99`:** all 135 affected rows are RED by assertion, after a 312-test baseline.
  That covers every approval and ladder row and every row on a changed file, in 409 s.
  `control-deletion --self-test` and the coverage detector pass. The new rows:

```
RED  approval-live-only-counted | Approval gate; grant ≠ redemption; expiry | stub applied; 2/2 named test(s) red by assertion | 1835 ms
RED  approval-allowance-counts-approved | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 1866 ms
RED  approval-finished-bound | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 1927 ms
RED  approval-capacity-reason | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 1923 ms
RED  approval-capacity-one-row | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 1933 ms
RED  approval-delegation-hash | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 1922 ms
RED  approval-delegation-state-change | Approval gate; grant ≠ redemption; expiry | stub applied; 2/2 named test(s) red by assertion | 1920 ms
RED  approval-delegation-untrusted | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 1930 ms
RED  approval-delegation-elevated | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 1899 ms
RED  approval-delegation-domain | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 1890 ms
RED  approval-delegation-exact-name | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 1898 ms
RED  approval-delegation-applied | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 1908 ms
RED  approval-delegate-entry-form | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 1911 ms
RED  approval-delegate-entry-twice | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 1915 ms
RED  approval-delegation-row | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 2119 ms
RED  cap2-approval-only | Four-rung ladder, orthogonal untrusted flag, Rule-of-Two | stub applied; 2/2 named test(s) red by assertion | 2135 ms
RED  approval-delegation-empty-domain | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 1905 ms
RED  approval-finished-never-live | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 1860 ms
RED  approval-delegation-once | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 1809 ms
```

- **Leak gate:** `--self-test`, `--tree` and `--history` exit 0 before each push.
- **Identifiers:** a grep of the diff, the commit messages and the PR body for deployment identifiers
  and personal data finds nothing.
- **Protected surfaces:** `pinning/gate.ts`, `manifest.ts`, `canonical.ts`, `transport/`, `auth/`,
  `provenance/`, `ceiling/` and `pins/` diff to empty against `main`. `capability/ladder.ts` changes
  only CAP-2.
- **CI** for this head is on the PR's checks, not copied here.

## `main`'s FEEDBACK (`-2003a`), promoted or needs-none

The WO names `-2011`'s FEEDBACK as the last on `main`. Since it was written, PRs #99 and #101 merged,
so `main` carries `-2003a`'s.

| Item | Durable home |
|---|---|
| The merge of `main` into PR #101, the M1 repro, the proposal lifetime | needs-none: merged (`441acd9`), with WIN-6 and WIN-16 |
| Low 1 (a purpose can imitate the proposer field) | promoted: L7 in the lows batch `-2012`, by the 2026-11-30 ruling |
| Info 2 (the digest compared as text) | needs-none: fixed there |
| Info 3–6 (the WIN-8 belt with no row, zone ids, raw proposer in audit, small observations) | needs-none: recorded there; none is a control |
| The six leak-gate allow entries | promoted: accepted as built; narrowing goes to `-2012` (ruling 2026-11-30) |
| The probe binding to all interfaces | needs-none: the loopback-only rule is in every probe brief (this round's included) |

## Deliberately not built

- The approval-area lows: L8 (approver attribution on the confirm-URL), L9 (the webhook's TLS agent,
  an `https`-only public URL, arguments on GET), L10 (a duplicate `Authorization`) and L11 (charging
  before `decideByLink`). They are the `-2012` batch (§4).
- An enforcing OS cage in the core (editions, P3 and P4). Any change to CAP-3…CAP-7.
- A change to the trusted elevated `arbitrary_exec` case (finding 1): flagged for a ruling.
- A next-step sentence for `capacity` in `transport/dispatch.ts` (protected).
