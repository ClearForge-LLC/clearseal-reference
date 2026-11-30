# FEEDBACK: CSR-WO-2003 (the capability ceiling and tiered windows)

Branch `wo/CSR-WO-2003`, cut from `main` at `90484f5`, the docs PR (#100) that ruled calls 2 and 3 and
made this WO fireable. `main` contains `-2008b`'s merge (`81a7d5d`). Built on Node v24.21.0 on the build host,
2026-11-29. Every commit's author and committer is the project bot's noreply address. Parked as one
unmerged pull request for the architect's line-by-line review and the external red team. PR #99
(`wo/CSR-WO-2004`) was not touched.

## Read this first: what §0.1 and the WO's text could not have exactly as written

1. **§1.5 against §2 and the goal, on the unset path.** §1.5 says that with no policy "every open-window
   request is refused with that reason"; §2, §7 and the `/goal` say the node "behaves byte for byte as on
   `main`". Those conflict for the one new route. **Built: byte identity.** With no policy, `POST
   /approval/windows` answers `main`'s own `404 {"error":"not-found"}` and writes no row
   (`flow.test.ts` WIN-5, `node.test.ts` WIN-5). The reason is in `.env.example` and `PORTING.md`
   instead. **Ruled by the architect (PR #101 review, 2026-11-29): accepted.**
2. **§2 still names `APPROVAL_WINDOW_MAX_SECONDS`**, the October setting. §1.5 replaced it with
   `CLEARSEAL_WINDOW_POLICY`. The invariant is built as §1.5 says: unset policy means `main`'s behaviour.
   The architect fixes the WO text; no action here.
3. **§0.1.2, "no signed message can open a window".** Message provenance (`-2004`) is not on `main`. On
   `wo/CSR-WO-2004` its effects are alert severities (`info` … `confirmed_attack`), with no
   maintenance-window effect. So the property holds **by absence**: no code path leads from any message
   or call to a window's state. `flow.test.ts` WIN-12 sends forged window and provenance `_meta` and
   nothing opens. When `-2004` merges, no above-floor effect should ever map to opening a window.
   *decision-needed: no.*
4. **§1.1, "not Rule-of-Two obligated (per `obligationOf`)"** is read literally. An untrusted-facing
   `state_change` tool whose containment already discharges Rule-of-Two still carries CAP-2 in its
   obligation, so **it is not windowable**. That is stricter than `humanOnly` (APR-6), which a contained
   tool does not trip. The fixture `contained` proves it. **Ruled by the architect (PR #101 review,
   2026-11-29): accepted.**
5. **§1.3, "the approval it stood in for".** No request is opened for a windowed call, so there is no
   request id. The `approval-window-ran` row records the call as `-2001`'s request row would: principal,
   tool and the keyed argument digest. It adds the window, the opener, the purpose's SHA-256 and the
   policy's SHA-256. *decision-needed: no.*
6. **APR-17 still applies inside a window.** A call over 16 KiB is refused approval before the gate, so
   a window cannot run it either. Stricter, and `transport/**` is protected. *decision-needed: no.*

7. **Who may propose a window. Ruled by the architect (PR #101 review, 2026-11-29): unauthenticated
   proposals stay.** The person holding the link and code is the gate, and a principal asking for a window
   over itself is the intended use. **Proposal authentication is deferred to P6**, where caller identity
   reaches the approval listener (`ceiling/RULES.md` *Known limits*, `PORTING.md`). The cap changed with
   the ruling: see finding 3.

## -2008b's findings: promote or needs-none

| -2008b finding | Where it went |
|---|---|
| 0: the replacement worker's start-up counted against the deadline | promoted: `-1005c` (`97c66c5`, the ready-worker rule) |
| 1: the close-in-flight test does not discriminate the deadline | needs-none (ruled no decision) |
| 2: the heap test could not see the planted retention | promoted: `-2008d` §1.1 (`eab5890`, the slope measure) |
| 3: the costly-schema canary fails most runs on the build host ("rule on the margin with `-2003`") | promoted: `-2008d` §1.2 (`eab5890`, 50,000 items). It passed every run of the full suite here. |
| 4: `reach.test.ts` failed once under heavy load | needs-none (has not recurred on CI) |
| 5: `ci.yml`'s stale shard comment | promoted: fixed on `main` (`ci.yml:50`, "316 rows and 22 shards", `-2008d`) |
| 6: `main` rewritten for the leak gate's email rule | needs-none here: `forge`'s git config now carries the bot's noreply identity |

## What was built

1. **The ceiling (§1.1, `ceiling/eligible.ts`).** `windowEligible(tag)`: `elevated`, not `arbitrary_exec`,
   and no CAP-2 or CAP-3 in `obligationOf(tag)`. It reads `CEILING_READ_FIELDS` (capability class,
   `untrusted_input_facing`, `privacy_sensitive`, `elevated`). `test:subset` now asserts that list sits
   inside `GATE_READ_FIELDS` and the canonical field set. 10 of the 32 tags are eligible.
2. **The window policy (§1.5, `ceiling/policy.ts`, `node/start.ts`), a second pinned artifact.** Its exact
   schema is below. It is read by the manifest's own reader, after `manifest-loaded` and before the edition
   is imported. It writes `window-policy-loaded {path, sha256}`. Every window row carries the digest.
3. **The window book (§1.2–§1.4, `ceiling/windows.ts`).** Proposals and windows live in memory, on the
   injected monotonic clock: one pending proposal and one open window per named principal. The
   principal match is byte-exact. Opening is through the link and code only. Expiry and idle are
   compared as elapsed time against seconds, so a 30-day or larger window has no overflow.
4. **The routes (`ceiling/routes.ts`), approval listener only.** `POST /approval/windows` proposes. `GET`
   and `POST /approval/link/<token>` read, approve, decline or close. A delegated decision on a window id
   is refused. `approval/listener.ts` gained one line that reaches them, and only when a policy is loaded.
5. **The honour step (`approval/service.ts` `gate`).** It is consulted after the request-id branch and
   before `-2001`'s request opens. The fences put it there: `transport/**` and `pinning/**` are
   protected, so dispatch is unchanged. It refuses a human-only call, a tool outside the windowable set
   and a tool the window does not list. A call that carries a request id takes the redeem path unchanged.
6. **The start-time checks.** Every listed tool must be pinned (when the policy is read), then admitted
   and eligible from the gate's admission (at start). It is then checked a second time against the
   registry's own record. A definition whose getter changes between the two admissions refuses start
   (`node.test.ts`).
7. **§1.6.** APR-30 (the webhook address guard) and APR-31 (one retry after 2 s). The four checks are
   tests; the code-comparison timing is recorded rather than tested (*Exemptions*).
8. **`RULES.md`, `PORTING.md`, `.env.example`, `pins/window-policy.example.json`** (3600 s, 900 s idle; its
   principal is `example-agent-sub-NOT-REAL`).

## The window policy's exact schema, and its load-time refusals

`CLEARSEAL_WINDOW_POLICY`: an absolute path or a `file:` URL. It needs `APPROVAL_BACKEND=listener`.

```json
{ "v": 1, "max_seconds": 3600, "idle_seconds": 900, "principals": ["<sub>", "..."], "tools": ["<pinned tool>", "..."] }
```

| key | rule |
|---|---|
| (the object) | strict JSON (a duplicate key refused), depth ≤ 4; exactly these five keys |
| `v` | `1` |
| `max_seconds` | a safe integer ≥ 1; no upper bound (call 2) |
| `idle_seconds` | a safe integer ≥ 1, ≤ `max_seconds` |
| `principals` | 1 to 1,000 strings, each 1–256 characters with no control character or space; no `*`; no duplicate compared as identities (APR-21) |
| `tools` | 1 to 1,000 strings, each 1–128 characters; no `*`; no duplicate; each pinned, admitted and `windowEligible` |

Every refusal below was measured on a real node (`node.test.ts`). Each is a `WindowPolicyError` naming
the key or the tool, and each writes `window-policy-refused`:

```
a symbolic link       → CLEARSEAL_WINDOW_POLICY: the window policy cannot be read (ELOOP): a node without a window policy does not start
a relative path       → CLEARSEAL_WINDOW_POLICY: the window policy path must be absolute, or a file: URL
a directory           → CLEARSEAL_WINDOW_POLICY: the window policy is not a regular file: a node reads its window policy from a regular file
the manifest itself   → CLEARSEAL_WINDOW_POLICY names the manifest, the audit log or its anchor: the window policy is a file of its own
unknown key           → the window policy has keys it may not: "extend"; it holds exactly v, max_seconds, idle_seconds, principals, tools
v 2                   → the window policy's v must be 1
zero max_seconds      → the window policy's max_seconds must be a whole number of seconds, at least 1
fractional idle       → the window policy's idle_seconds must be a whole number of seconds, at least 1
idle over max         → the window policy's idle_seconds must be at most its max_seconds
empty principals      → the window policy's principals must be a non-empty list
wildcard principal    → the window policy's principals lists "*": no wildcard; a window names exactly who and what it covers
unknown tool          → the window policy lists "nope", which the approved manifest does not pin
duplicate tool        → the window policy's tools lists "deploy" twice
a Rule-of-Two tool    → the window policy lists "publish", which no window may cover: only an elevated tool with no Rule-of-Two obligation, and never arbitrary_exec, may be windowed (ceiling/RULES.md WIN-1…WIN-3)
a read_only tool      → the window policy lists "read", which no window may cover: …
duplicate JSON key    → the window policy is not strict JSON (duplicate-key)
not admitted          → the window policy lists "deploy", which the pin gate did not admit
changed between admissions → the window policy lists "deploy", which the registry does not serve as an elevated tool below the ceiling
no listener backend   → SettingsError: CLEARSEAL_WINDOW_POLICY needs APPROVAL_BACKEND=listener: …
```

A 30-day `max_seconds` is accepted, since the core sets no cap.

## The unset-policy byte-identity proof

- **Every existing test file is unchanged against `main`** except `pinning/subset.test.ts`, which gained one
  `it` (the WO's §1.1 extension) and one name in its import. `git diff --stat origin/main --
  packages/core/test packages/teaching/test spikes`, `test/ceiling/` excluded, shows that file only.
- **The full suite passes on the branch with no policy set.** That includes all of `-2001`'s 8 approval
  files (97 tests) and the 66 existing deletion rows whose stubs touch a file this WO changed. All 318 of
  `main`'s stubs still apply unedited; none was regenerated.
- **With no policy, no window code is reached:** `service.windows` is undefined; the listener's one new
  line is skipped; `gate()`'s honour step is `undefined?.honour`, which does nothing; `prepare` reads no
  policy file and writes no row. The window path answers `main`'s bytes (WIN-5).
- **Protected surfaces diff to empty against `origin/main`:** the four steering documents,
  `transport/**`, `pinning/**`, `auth/**` and `containment/**`. `provenance/**` does not exist on
  `main`. The existing rows and stubs in `test/deletion/` are unedited; `controls.json`, `exempt.json`
  and `rows.lock` only gained lines (numstat `919 0`, `36 0`, `60 0`).
- **The deliberate, always-on differences**, both ordered by §1.6:
  - APR-30: a `webhook` notifier whose URL is a private literal refuses start, and a name is resolved
    and refused at delivery. A new variable, `APPROVAL_WEBHOOK_ALLOW_PRIVATE`, refuses start on any
    value but `true` or `false`.
  - APR-31: a failed notification is tried once more, 2 s later.
  - Nothing else differs.

## Already built elsewhere (§0.1, §1.6)

| Item | Where |
|---|---|
| §0.1.1 Rule-of-Two decided by a human only | `approval/policy.ts` `humanOnly`, APR-6 (`-2001`); the window book refuses any `humanOnly` call |
| §0.1.2 the provenance floor | `provenance/` on `wo/CSR-WO-2004` only (PR #99, unmerged); no window effect exists there |
| §0.1.3 the gate reads only hashed fields | `capability/fields.ts` `GATE_READ_FIELDS` and `test:subset` (`-1000`) |
| §0.1.4 decisions on a separate listener | `approval/listener.ts` (APR-7, `-2001`) |
| §1.6.1 the webhook guard; §1.6.2 the retry | not built anywhere (searched `main` and `wo/CSR-WO-2004`) |
| §1.6.3 requestState bound into the grant | `-2001` review M1 (`dispatch.ts` binds `requestState` into the digest). Tested only with `inputResponses` until now; `hardening.test.ts` swaps `requestState` on a live node |
| §1.6.3 the monotonic clock | the book used only the injected clock (`-2001`); no wall-clock test existed |
| §1.6.3 constant-time code comparison | `book.ts` `same()` → `timingSafeEqual` (`-2001`); never tested |
| §1.6.3 the pending cap | the count only (`book.test.ts` APR-12, cap 3); never measured for memory |

## Findings

Schema: *finding · where · type · recommendation · decision-needed*.

1. **The adversarial pass's Medium (M1), fixed: the only early close could be lost while the window stayed
   open.** · `ceiling/windows.ts` `decideByLink` · defect ·
   - Wrong codes counted across `approve` and `close`. Four typos while approving, then one while
     closing, burned the link, and the close answered `link-burned` with the window still open.
   - A link holder without the code could do the same, or drain the link's read budget so that a close
     answered 429.
   - Fixed: the wrong code that burns an open window's link closes the window (`link-burned`), and a
     close is never held by the link's read budget. Rows `window-burn-closes` and
     `window-close-not-rate-held`, each red.
   - *decision-needed: no.*
2. **Low L1–L3, L5, L6, fixed** (adversarial pass, below). · *decision-needed: no.*
3. **L4, fixed by the architect's ruling (PR #101 review, 2026-11-29): one pending proposal per named
   principal, in place of the global cap of 3.** · `windows.ts` `propose` · availability ·
   - Before: junk proposals, three of them, held a global cap for a request lifetime, blocking every
     principal's real proposal.
   - Now: a second proposal for a principal with one pending is refused (`too-many`) for that principal
     only. The policy's `principals` list bounds the total, and the per-address budget is kept.
   - Junk naming agent-a holds only agent-a's slot. `flow.test.ts` *WIN-16 (architect ruling)*: agent-a
     twice → 409 `too-many`, while agent-b, agent-c and agent-d → 202. Row
     `window-one-proposal-per-principal`, RED.
   - Retired with the global cap:
     - `window-proposals-capped` (its control is gone);
     - `window-one-per-principal-at-decision`. The decision-time re-check can no longer be reached, since
       a principal never has a second proposal while one is pending or open. It is now labelled
       `belt-and-suspenders:` and exempt, and its stub was applied by hand with the ceiling suite staying
       green (62 of 62).
   - Removing two rows takes two visible edits (`controls.json`, `rows.lock`), both in
     `bcce3fd`.
   - *decision-needed: no.*
4. **The DNS-rebinding residual of APR-30.** · `approval/webhook-guard.ts` · limit ·
   - The name is resolved for the check, then again by `fetch`.
   - Pinning the connection needs an undici dispatcher, which the runtime does not expose without a
     dependency.
   - The webhook's name is the operator's own configuration.
   - Recorded in `approval/RULES.md`. · *decision-needed: no.*
5. **Leak-gate allow entries added.** · `.leak-gate-allow` · gate config ·
   - Six lines, three rules (`private-ip`, `ipv4`, `private-ipv6`), each scoped to one file:
     `approval/webhook-guard.ts`, whose range table is the standard reserved ranges, and
     `test/ceiling/hardening.test.ts`, which holds one address from each range.
   - Writing the ranges another way to slip past the gate would have defeated the gate.
   - They also exempt any real address someone later puts in those two files.
   - *decision-needed: yes (the architect accepts or narrows them).*
6. **`node/settings.ts` `pinnedPathFrom` repeats `manifestPathFrom`'s URL test.** · reduction ·
   `manifestPathFrom` sits inside two stubs' context (`startnode-operator-manifest-required`, and
   `entry-edition-is-a-name` beside it), so folding the two would regenerate protected stubs. Left as a
   duplicate. *decision-needed: no (a candidate for the next WO that touches those stubs).*
7. **WO §8 names `-2004`'s "commit identity and push path".** On the build host that is the push path with a
   short-lived per-use token, one per push, revoked after its last use. The two checkpoint tokens were revoked
   (HTTP 204). *decision-needed: no.*

## Stubs

60 new rows, each a one-line edit of the control on its row, generated from the committed tree with `git
diff` (one hunk each) and run with the runner: **60 of 60 RED by assertion**, after a green baseline (6
files, 68 tests). 9 exemptions in `exempt.json` were already there; 10 are added, each an absence or a
layer with its reason:

- WIN-4: the ceiling reads nothing else.
- WIN-5: the unset path.
- WIN-12: no call opens a window.
- the in-memory restart.
- WIN-24: no wall-clock read.
- the proposal's wildcard naming.
- the proposal tool cap.
- the honour step's windowable check: labelled `belt-and-suspenders:`; its stub was run, and its test
  stayed green.
- the open step's one-window re-check (since the per-principal ruling): labelled `belt-and-suspenders:`;
  its stub was applied by hand, and the ceiling suite stayed green.
- the code-comparison timing: recorded, since a JavaScript timing test cannot see an 8-byte compare.

The `--row` lines:

```
RED  window-ceiling-rule-of-two | Capability ceiling and tiered windows | stub applied; 2/2 named test(s) red by assertion | 1734 ms
RED  window-ceiling-arbitrary-exec | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1684 ms
RED  window-eligible-only-elevated | Capability ceiling and tiered windows | stub applied; 2/2 named test(s) red by assertion | 4058 ms
RED  window-honour-not-human-only | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1881 ms
RED  window-honours-listed-tools-only | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1947 ms
RED  window-binds-principal | Capability ceiling and tiered windows | stub applied; 2/2 named test(s) red by assertion | 2169 ms
RED  window-ran-audited | Capability ceiling and tiered windows | stub applied; 2/2 named test(s) red by assertion | 2006 ms
RED  window-expires | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1702 ms
RED  window-idle-closes | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1675 ms
RED  window-closes-early | Capability ceiling and tiered windows | stub applied; 2/2 named test(s) red by assertion | 1941 ms
RED  window-opens-only-by-code | Capability ceiling and tiered windows | stub applied; 2/2 named test(s) red by assertion | 1949 ms
RED  window-link-burns | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1678 ms
RED  window-proposal-expires | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1670 ms
RED  window-opener-not-principal | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1984 ms
RED  window-request-principal-listed | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2192 ms
RED  window-request-tools-windowable | Capability ceiling and tiered windows | stub applied; 2/2 named test(s) red by assertion | 2212 ms
RED  window-request-purpose-required | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1999 ms
RED  window-request-duration-max | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1950 ms
RED  window-one-per-principal | Capability ceiling and tiered windows | stub applied; 2/2 named test(s) red by assertion | 1994 ms
RED  window-view-escaped | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2099 ms
RED  window-secrets-never-described | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2062 ms
RED  window-delegated-refused | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1947 ms
RED  window-delegated-decision-refused | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2009 ms
RED  window-policy-read-as-manifest | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 4256 ms
RED  window-policy-not-another-file | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 4332 ms
RED  window-policy-loaded-row | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 4239 ms
RED  window-policy-refused-row | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 4240 ms
RED  window-policy-exact-keys | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1849 ms
RED  window-policy-version | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1876 ms
RED  window-policy-lengths | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1916 ms
RED  window-policy-idle-within-max | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2033 ms
RED  window-policy-names | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2020 ms
RED  window-policy-no-wildcard | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1869 ms
RED  window-policy-no-duplicates | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1806 ms
RED  window-policy-tool-pinned | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1754 ms
RED  window-policy-tool-eligible | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1847 ms
RED  window-policy-tool-admitted | Capability ceiling and tiered windows | stub applied; 2/2 named test(s) red by assertion | 4148 ms
RED  window-policy-registry-checked | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 4036 ms
RED  window-policy-needs-listener | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 4370 ms
RED  webhook-refuses-private-address | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 2455 ms
RED  webhook-guard-embedded-ipv4 | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 2519 ms
RED  webhook-literal-refuses-start | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 2525 ms
RED  webhook-guard-wired | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 4079 ms
RED  notify-retries-once | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 2253 ms
RED  window-policy-required-keys | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1882 ms
RED  window-policy-name-format | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1967 ms
RED  window-policy-list-cap | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2024 ms
RED  window-request-exact-keys | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2148 ms
RED  window-request-no-duplicate-tool | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2054 ms
RED  window-request-refusals-audited | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1945 ms
RED  window-delegated-refused-audited | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2020 ms
RED  window-opened-audited | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2080 ms
RED  window-closed-audited | Capability ceiling and tiered windows | stub applied; 3/3 named test(s) red by assertion | 1784 ms
RED  window-burn-closes | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1677 ms
RED  window-close-not-rate-held | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2037 ms
RED  window-replayed-link-row | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2257 ms
RED  window-bearer-counted | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2255 ms
RED  webhook-guard-nat64-local | Approval gate; grant ≠ redemption; expiry | stub applied; 1/1 named test(s) red by assertion | 2491 ms
RED  window-replayed-link-counted | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2015 ms
RED  window-one-proposal-per-principal | Capability ceiling and tiered windows | stub applied; 2/2 named test(s) red by assertion | 2101 ms
```

## Adversarial pass (WO §5)

A fresh subagent (Opus, for the judgement), read-only, with probes in its own scratch directory. It
found **no §7 stop**:

- no window authorised another principal: `Agent-A`, a zero-width space, fullwidth letters, a trailing
  space and a Cyrillic `а` were each pending, and the handler never ran;
- none covered a tool it did not list, or a Rule-of-Two or contained tool;
- none opened without the link and the code;
- no secret leaked: 16 tokens and codes against every row and response.

It also confirmed:

- the registry cross-check catches a definition that changes between admissions;
- expiry falls exactly at `seconds`;
- `MAX_SAFE_INTEGER` seconds stay correct.

Its findings and what was done:

| # | Finding | Done |
|---|---|---|
| M1 | the only early close could be burned or rate-held, and the window then stayed open | fixed (finding 1) |
| L1 | unverified bearers and refused proposals wrote a row each (APR-22 says a burst row) | fixed: counted into `approval-unauthenticated-burst`; a delegated decision on a real window id keeps its row. Row `window-bearer-counted`; `window-request-refusals-audited` re-pointed |
| L2 | a replayed used, burned or expired window link left no row | fixed: the decision is passed to the book, which writes `window-decision-refused`. Row `window-replayed-link-row`. The architect's pre-push review saw that this fix brought back L1 for a hammered link, so with the address budget empty a spent link is counted into the burst row and answered 429, as the call routes do (APR-26). Row `window-replayed-link-counted`; 200 replays write at most 60 rows |
| L3 | the notification named the unauthenticated proposer as the principal | fixed: "an unauthenticated window proposal asks to run a window for agent-a over …" |
| L4 | three junk proposals hold the global cap | fixed by the architect's ruling: one pending proposal per principal (finding 3) |
| L5 | the webhook guard refused a private webhook URL no notifier used | fixed: checked only with `APPROVAL_NOTIFIER=webhook` on the listener backend |
| L6 | local-use NAT64, 6to4, IPv4-translated, site-local and Teredo addresses passed the guard | fixed: added to the table. Row `webhook-guard-nat64-local` |
| Info | a prototype patch by edition code would defeat the honour step | fenced (§4: frozen built-ins are the P2 hardening WO) |

## Gates

- `npm run check` on Node v24.21.0, on the build host: green. That covers lint, typecheck, build, the coverage
  detector (21), core and teaching (1,020 tests in 71 files; the six `test/ceiling` files hold 62), spike 0102 (69), spike 0101 (8), and `test:subset` (5, one new).
- `control-deletion --self-test`: passed (the no-op, stale and build-breaking red-proofs each fail the job).
- New rows: **60 of 60 RED by assertion** (the lines above), after a green baseline (re-run after the
  per-principal ruling).
- Existing rows whose stubs touch a file this WO changed: **66 of 66 RED** at the post-adversarial head,
  and the 26 that touch the files the reduction changed RED again after it (86 in that final run,
  228-test baseline). The full sweep of every row is CI's `control-deletion` job; at 378 rows (318 + 60) it has 22
  shards, about 17 rows each. The new rows run 2–4 s apiece locally, so no shard should move much.
  §3.8's "every shard under five minutes" is to be read on this PR's CI run.
- **CI on `ed80a50`** (PR #101): every job green in both runs, push (46322897497) and pull request
  (46322901431). `release` is skipped, as on every untagged run.

  | job | push run | PR run |
  |---|---|---|
  | `test (ubuntu-latest)` | 176 s | 179 s |
  | `test (windows-latest)` | 263 s | 215 s |
  | `control-deletion-self-test` | 37 s | 40 s |
  | `control-deletion` shards (22, 379 rows) | 111–213 s, slowest 18/22 | 106–211 s, slowest 10/22 |
  | `leak-gate`, `audit`, `sbom` | 13 s, 12 s, 12 s | 17 s, 11 s, 14 s |

  §3.8: **every shard is under five minutes** (the slowest is 213 s). The shard count (22) did not need
  raising.
- **After the architect's first review** (the per-principal cap, `0f6c393`…): `npm run check` green on
  the build host again; the 60 new rows RED. CI for that head is on the PR's checks and not copied here, so this
  file does not claim a run it has not seen.
- Leak gate: `--self-test`, `--tree` and `--history` exited 0, with the exit code checked, before each of
  the four pushes (`5368c92`, `b5464fd`, `ed80a50`, and this record). The first try at the second push was
  refused (the test file's addresses) and fixed by finding 5 before anything was pushed. One short-lived
  per-use token per push window, each revoked after its last use (HTTP 204); the third served the final push, the
  PR and this record.
- Reduction pass (subsystem), through a fresh subagent; applied as `b323b52`, measured: −7 net (12 added, 19
  removed) · 2 duplicates removed (the principal
  pattern, the 1,000 list cap) · 2 dead paths removed (`WindowBook.size`; `windowRefused`'s one-value
  `kind` and its unreachable ternary) · 2 protected kept (the honour step's windowable check; the
  registry cross-check, now labelled) · 3 findings.
  - Finding 6 is the forced `pinnedPathFrom` duplicate.
  - The subagent's `Notification.kind` was not dead: the webhook body carries it, for a consumer to route
    window proposals. Kept.
  - Its `proposeWindow` guard is the type narrowing. Kept.
- Suites under the cap: every heavy run (the full suite, the row runs) ran in `systemd-run --user --scope
  -p MemoryMax=32G -p MemorySwapMax=0`.

## Deliberately not built

- The in-call (MRTR) tier (`-2001a`); caller entitlement and per-caller tool sets (P6; `PORTING.md` names
  the seam).
- Any eleventh pinned field or canonical-form change; any window that survives a restart or covers two
  principals; any mint, merge, exec or general-purpose tool, as code or fixture.
- A named refusal for window routes with no policy (finding *Read this first* 1).
- A credential for proposers (finding 3), and a connection pinned to the checked webhook address
  (finding 4).
- Architecture §8's row status: the steering documents are protected, so *built* is the architect's to
  write at merge.
