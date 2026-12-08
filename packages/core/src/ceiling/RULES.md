# The capability ceiling and tiered windows (CSR-WO-2003)

Approval as built (`-2001`) is one decision per call. That is right for a one-off dangerous action, and it
wears an operator out during planned work: forty changes in an hour mean forty approvals, and the
predictable response is to switch the control off. A **window** is "for the next hour, principal X may
use tools A and B, for this purpose", opened by a person. The **ceiling** is the line no window lifts.

In kitchen terms: a window is "you're on sauté tonight, you don't need to ask before every pan"; the
ceiling is "nobody touches the walk-in compressor wiring, whatever the shift".

- **The ceiling is the standard's and fixed in code** (WIN-1…WIN-4). No window ever covers a Rule-of-Two
  approval or an `arbitrary_exec` tool.
- **Below it, the deployer chooses** (WIN-5…WIN-10): which tools a window may cover, which principals it
  may name, the longest window and the idle timeout. That choice lives in a **window policy**, a second
  pinned artifact the node reads once at start, verifies against the manifest, and audits by SHA-256.
- **Only a person opens a window** (WIN-11…WIN-18), on the approval listener, with the one-time link and
  code the notifier delivered. Nothing on the main listener, no tool call and no signed message opens,
  extends or widens one.
- **Off unless configured.** With no `CLEARSEAL_WINDOW_POLICY`, the node behaves as on `main`.

This is not the in-call approval tier (`-2001a`), not caller entitlement (P6), not an eleventh pinned
field, and not a general-purpose tool. `PORTING.md` beside this file is the deployer's guide.

## The standard, at the pinned edition (`66b640d`)

| Sentence | Rules |
|---|---|
| §3: *"Rule-of-Two: `untrusted_input_facing` AND (`state_change` \| `arbitrary_exec`) ⇒ a human-in-loop obligation, discharged by an elevated human confirmation **or** by demonstrable containment."* A window is neither: it is an earlier, broader yes, not the confirmation of a call. | WIN-1, WIN-2 |
| §3: *"An effect above the floor (escalate, grant, **open a maintenance window**, lower a guard) is refused regardless of a valid signature."* So no message and no tool call can open a window. | WIN-11, WIN-12, WIN-13 |
| §8 #11: a gate whose decision depends on something the manifest does not hash can be escaped without anyone noticing. A window may only choose from tools the pinned data already makes eligible; it never makes a tool eligible. | WIN-4, WIN-8, WIN-10 |
| §8 #12: decide who may open a window before shipping the code that honours one. Here: a person on the approval listener, and nobody else. | WIN-11, WIN-14 |

## Rules

One rule per line. The red-proofs are in `packages/core/test/ceiling/`; each control's deletion row is in
`test/deletion/controls.json`, under the id named.

### The ceiling (fixed: the standard's)

| Rule | Statement | Red-proof | Row |
|---|---|---|---|
| WIN-1 | A window never covers a Rule-of-Two approval. `windowEligible(tag)` is false for any tag whose obligation (`obligationOf`) carries a CAP-2 or CAP-3 requirement, **even when containment discharges it** (§1.1 reads the obligation, not what discharges it). The honour step also refuses any call whose approval is human-only (APR-6), whatever its window lists. | all 32 tags enumerated; an untrusted-facing `state_change` tool inside an open window → *approval pending*; a policy that lists one → start refused, naming it; a window book driven directly with a human-only call → not honoured | `window-ceiling-rule-of-two`, `window-honour-not-human-only` |
| WIN-2 | `arbitrary_exec` is never window-eligible, on either value of `untrusted_input_facing`. (It is refused at construction while `EXEC_TOOLS_FORBIDDEN` is on, N7; this holds in a port that turns that off.) | the trusted, elevated `arbitrary_exec` tag → not eligible; the construction-refused exec fixture is refused as before | `window-ceiling-arbitrary-exec` |
| WIN-3 | Only an `elevated` tool is window-eligible: a tool that needs no approval has nothing for a window to lift, and a policy listing one is a mistake, refused at start. | every non-elevated tag → not eligible; a policy listing the `read_only` fixture → start refused | `window-eligible-only-elevated` |
| WIN-4 | Eligibility reads the pinned tag's `capability_class`, `untrusted_input_facing`, `privacy_sensitive` and `elevated`, and nothing else (`CEILING_READ_FIELDS`, which `test:subset` holds inside `GATE_READ_FIELDS` and the canonical field set). | a tag whose every read is recorded → only those four fields read; the subset test | exempt: an absence (see *Exemptions*) |

### The window policy (the deployer's: a second pinned artifact)

| Rule | Statement | Red-proof | Row |
|---|---|---|---|
| WIN-5 | Windows are off unless `CLEARSEAL_WINDOW_POLICY` names a policy (with its pinned digest, WIN-6). Without one there is no window route, no window row and no window state: the approval listener answers a window path as `main` does (404 `not-found`), and every `-2001` test passes unchanged. | no policy → `POST /approval/windows` answers main's bytes; no window row | exempt: an absence (see *Exemptions*) |
| WIN-6 | **Pinned** (CSR-WO-2003a, red-team M1). The policy is named as the manifest is (an absolute path or a `file:` URL) and pinned by `CLEARSEAL_WINDOW_POLICY_SHA256`, the SHA-256 of its bytes as 64 lowercase hex characters, both read from the settings snapshot before any edition code runs. The four start cases: both unset, windows are off (WIN-5); a policy without its digest, a malformed digest, or a digest without a policy, start refused, each naming the variable; both set, the policy is read once by the manifest's own reader (a regular file, no link anywhere on the path) and its bytes hashed and compared with the pinned digest in constant time **before they are parsed**. A mismatch writes `window-policy-refused` with the path, both digests and `reason: digest-mismatch`, and start is refused: nothing in a mismatched file is parsed, so nothing in it shapes the refusal. The bytes hashed are the bytes parsed (one buffer, one read). A policy that matches is parsed and audited: one `window-policy-loaded` row with the path and SHA-256; one refused on its contents writes `window-policy-refused` with both digests and the reason. | the red team's edit (a tool added and `max_seconds` 2,592,000 under the old digest) → start refused, `digest-mismatch`; a mismatched non-JSON file → `digest-mismatch`, never a parse error; each start case by name; a policy behind a symbolic link → start refused; a refused policy → one refused row | `window-policy-digest-compared`, `window-policy-digest-required`, `window-policy-digest-form`, `window-policy-digest-without-policy`, `window-policy-read-as-manifest`, `window-policy-not-another-file`, `window-policy-loaded-row`, `window-policy-refused-row` |
| WIN-7 | The policy is exactly `{"v", "max_seconds", "idle_seconds", "principals", "tools"}`, strict JSON (a duplicate key refused): `v` is 1; `max_seconds` and `idle_seconds` are positive safe integers with `idle_seconds ≤ max_seconds`, and the core sets no upper bound (call 2); `principals` and `tools` are non-empty lists of names, no `*` anywhere, no duplicate (principals compared as identities, APR-21). Each refusal names the key. | each malformed policy → start refused by name; 30 days accepted | `window-policy-exact-keys`, `window-policy-required-keys`, `window-policy-version`, `window-policy-lengths`, `window-policy-idle-within-max`, `window-policy-names`, `window-policy-name-format`, `window-policy-list-cap`, `window-policy-no-wildcard`, `window-policy-no-duplicates` |
| WIN-8 | Every listed tool is pinned in the approved manifest (checked when the policy is read), admitted, and `windowEligible` from the gate's frozen, hashed snapshot (checked at start), or the node refuses to start, naming the tool. Nothing is dropped silently. | an unpinned name, an ineligible tool, a pinned tool the gate refused → each refuses start | `window-policy-tool-pinned`, `window-policy-tool-eligible`, `window-policy-tool-admitted`, `window-policy-registry-checked` |
| WIN-9 | A policy needs the listener backend: `CLEARSEAL_WINDOW_POLICY` with `APPROVAL_BACKEND` other than `listener` refuses start. | policy with no backend → start refused | `window-policy-needs-listener` |
| WIN-10 | Opt-in: a tool the policy does not list is never windowed, and a window names only listed, eligible tools. An elevated tool the policy does not list, called inside an open window, takes `-2001`'s path. | the unlisted elevated tool inside an open window → *approval pending* | `window-request-tools-windowable`, `window-honours-listed-tools-only`; the honour step's windowable check is a labelled layer (*Exemptions*) |

### Opening (a person, on the approval listener, and nobody else)

| Rule | Statement | Red-proof | Row |
|---|---|---|---|
| WIN-11 | A window opens only on a person's decision through the confirm-URL: a proposal (`POST /approval/windows` on the approval listener) opens nothing, and notifies the operator with a one-time link and code; the window opens when the link is posted with that code and `approve`. A wrong code is refused, five burn the link (APR-8's shape), and a proposal expires after the request lifetime. The proposer is not authenticated (anyone who reaches the approval listener can propose), so the notification names it as an unauthenticated proposal, never as the principal asking. A used, burned or expired link replayed with a decision keeps its own row (APR-22). | proposal → no window honoured; wrong code → refused; the right code → open; burned and expired links → refused; a replay → its own row | `window-opens-only-by-code`, `window-link-burns`, `window-proposal-expires`, `window-opened-audited`, `window-replayed-link-row` |
| WIN-12 | The main listener serves no window route (APR-7), and nothing a caller sends to it — a tool call with any `_meta`, a signed message — opens, extends or widens a window: the core has no code path from a call to a window's state. | every window path on the main listener → 404; a call carrying forged window `_meta` → no window | exempt: an absence (see *Exemptions*) |
| WIN-13 | A delegated approver can neither propose nor decide a window: a bearer on the proposal route is refused by name (`delegated-cannot-open`, 403) and, being unverified, counted into APR-22's burst row; a delegated decision on a window's id is refused (`human-required`, 403) with one row, since the id names a real window. A window is broader than one approval (APR-6). | each → refused; the bearer counted, the decision one row | `window-delegated-refused`, `window-delegated-decision-refused`, `window-bearer-counted`, `window-delegated-refused-audited` |
| WIN-14 | The opener is never the window's principal: the human approver and the principal are compared as identities (APR-21), when the window is proposed, and a match is refused (`self-approval`); both are fixed from then on, so the decision cannot change them. | the approver's own name, and a case or zero-width alias of it → refused | `window-opener-not-principal` |
| WIN-15 | A proposal names one principal the policy lists (byte-exact), a non-empty list of distinct tools each windowable (no `*`), a purpose (1 to 500 code points, at least one letter or digit), and a whole number of seconds from 1 to `max_seconds`. Anything else refuses the whole proposal by name (400), never dropping a part. A refused proposal is counted into APR-22's burst row, not a row each: anyone who reaches the listener can send one. | a wildcard principal or tool, an unlisted principal, an unpinned or ineligible tool, a missing purpose, a duration over the maximum → each refused by name | `window-request-principal-listed`, `window-request-tools-windowable`, `window-request-purpose-required`, `window-request-duration-max`, `window-request-exact-keys`, `window-request-no-duplicate-tool`, `window-request-refusals-audited` |
| WIN-16 | Bounded per principal (architect ruling 2026-11-29): at most one pending proposal and one open window per named principal, and a pending proposal holds its principal's slot for at most the **proposal lifetime** (CSR-WO-2003a): `APPROVAL_WINDOW_PROPOSAL_TTL_SECONDS`, default 120 capped at the request lifetime, set from 30 to `APPROVAL_REQUEST_TTL_SECONDS` (anything else refuses start). An undecided proposal then expires (`window-expired`, `phase: proposal`), its link answers `link-expired`, and the slot is free. A second proposal for a principal with one pending is refused (`too-many`), and one for a principal with an open window is refused (`window-open`). Neither notifies anyone, and each is charged to its address's budget (APR-26). The policy's `principals` list bounds the total, so a proposal naming one principal never blocks another. **The accepted risk** (gate ruling 2026-11-30): an unauthenticated peer can hold a principal's slot for one proposal lifetime at a time, and the approver sees its address (WIN-17); closed by P6's proposer authentication. | a second proposal for agent-a → `too-many` while agent-b's, agent-c's and agent-d's are accepted; agent-a with a window open → `window-open`; held 119.999 s → `too-many`, at 120 s → free; the lifetime's bounds | `window-one-proposal-per-principal`, `window-one-per-principal`, `window-proposal-lifetime`; the decision-time re-check is a labelled layer (*Exemptions*) |
| WIN-17 | The person sees the proposal as it will bind: the principal, the tools and the purpose through `visible.ts` (APR-18), the duration, the policy digest, and **who proposed it** (CSR-WO-2003a): until P6 the proposer is unauthenticated, so its identity is the network peer the approval listener accepted the connection from (the socket's address and port; an IPv4-mapped address shown as IPv4), never a forwarding header or anything else the request says. It is shown as `proposer: unauthenticated, from <address>` in the notification, before the purpose (the proposer's own words), and in the decision view, and recorded on `window-requested` and `window-opened` as `proposer`. A proposal with no peer address is refused (`no-peer`). Everything is frozen when the proposal is made, so what is confirmed is what was shown. | a purpose carrying bidi and zero-width characters → shown escaped; the notification, the view and both rows carry the socket's address while a forged `X-Forwarded-For` and `Forwarded` appear nowhere; no peer → `no-peer` | `window-view-escaped`, `window-view-proposer`, `window-notification-proposer` |
| WIN-18 | The link and the code reach the notifier only: never an audit row, a listener response, or a caller's response (APR-10). | the canary over every window flow | `window-secrets-never-described` |

### Honouring, and time

| Rule | Statement | Red-proof | Row |
|---|---|---|---|
| WIN-19 | **A window opened for one principal does not authorise another** (the phase gate's clause). Honouring compares the caller's verified `sub` with the window's principal byte for byte: no case fold, no normalization, so an alias is another principal. | a window for `agent-a`: `agent-b`, `Agent-A` and `agent-a​` each answer *approval pending*, a `-2001` row each, and the handler's entry counter reads 0 | `window-binds-principal` |
| WIN-20 | A call honoured under a window writes one `approval-window-ran` row before its handler runs: the principal, the tool, the keyed argument digest (the approval it stood in for), the window id, the opener, the purpose's keyed digest and the policy's SHA-256. A call that carries a request id takes `-2001`'s redemption path unchanged. **The purpose is a keyed digest** (CSR-WO-2018 §1.3), on every row that carries one (`approval-window-ran`, `window-requested`, `window-opened`, `window-closed`, `window-declined`, `window-expired`, `window-decision-refused`): the audit's own HMAC-SHA256 under the store's digest key (`AUDIT_DIGEST_KEY_FILE`), labelled `window.purpose`, written `hmac-sha256:<kid>:<base64url>`, never the text and never a bare hash (AU-5, AU-6). Anyone who reads the log can see that two rows share a purpose, since equal purposes give equal digests. Only a reader with the key can test a candidate text against a digest, so a short or common purpose can be found by such a reader by trying candidates; nobody can read a purpose from the log any other way. The text is in the notification the person read (APR-10). A node with a store uses that store's key; without one (`AUDIT_STORE=seam-only`, or a book built without a digester) the key is made for the process and never stored (kid `ephemeral`), as for arguments. No new key. Rows written before this change keep the form they were written in. **Whose row** (CSR-WO-2017a, ruling D1): a row nobody authenticated caused (`window-requested`, `window-notified`, `window-notify-failed`, a proposal's `window-expired`, `window-decision-refused`) is by `unauthenticated`, for the window's principal (the field `for`), so no row names that principal as having done what it did not do; once a person decides, rows (`window-opened`, `window-declined`, `window-closed`, `approval-window-ran`) are by the window's principal, with `opener` or `approver` (audit/RULES.md, *Whose row*). A verified delegated approver's refused attempt to decide a window (`window-refused`, WIN-13) is by that approver, for the window's principal (CSR-WO-2018 §1.2): the attempt is the approver's own act, in whatever state the window is. | the row's fields; a request id inside an open window → redeemed or refused as on `main`; a proposal for `user-42`, a wrong code, its expiry and a replay → by `unauthenticated`, `for: user-42`, and after a person opens and closes the window → by `user-42` (`test/audit/end-to-end.test.ts`); a delegated approver `bob` tries to decide a pending proposal for `agent-a` → `window-refused` by `bob`, for `agent-a`, and no row by `agent-a` (`test/audit/end-to-end.test.ts`, `test/ceiling/flow.test.ts`); a node's window rows carry the purpose digested under its store's key (`test/audit/end-to-end.test.ts`); equal under one key, different under another (`test/ceiling/windows.test.ts`) | `window-ran-audited`, `window-proposer-rows-unauthenticated`, `window-refused-by-approver`, `window-purpose-keyed` |
| WIN-21 | A window lasts the seconds it was opened for, on the monotonic clock, from the moment it is approved; at or past that, it closes (`window-closed`, `expired`) and the next call takes `-2001`'s path. Expiry is decided at the gate: a call honoured before expiry runs to completion. | one second past → pending; just before → runs | `window-expires` |
| WIN-22 | A window with no honoured call for the policy's `idle_seconds` closes (`window-closed`, `idle`). Only an honoured call refreshes it, and never past its expiry. | idle one second past → pending; a call within it keeps the window open | `window-idle-closes` |
| WIN-23 | The person closes a window early with the same link and code (`{"code", "decision": "close"}`): one `window-closed` row, `operator`. A close is never held by the link's own read budget, and the wrong code that burns an open window's link closes the window (`link-burned`): the only early close can never be lost while the window stays open (adversarial M1). Windows live in memory only, so a restart closes every window. | close → the next call pending; four typos then a fifth on close → closed; 70 reads then a close → closed; a new service → no window | `window-closes-early`, `window-burn-closes`, `window-close-not-rate-held`, `window-closed-audited` |
| WIN-24 | Time is the injected monotonic clock, and a wall-clock jump never extends a window, a proposal or a grant (§1.6.3). The one wall-clock read is I3's ceiling (CSR-WO-2012): the monotonic clock does not advance while a Linux host is suspended, so a window's lifetime excludes suspended time, and each window is also bounded at opened + `seconds` + `idle_seconds` on the wall clock, checked on honour. A forward jump past that only closes it (`window-closed`, `expired`); a backward jump changes nothing. | `Date.now` jumped back a day, back ten years, or forward 30 s mid-window → no change; forward a day → the window closes, the grant is unchanged; with the monotonic clock stopped, the wall clock past the ceiling → closed on honour | `window-wall-clock-ceiling` |

## Exemptions, with their reasons

- **WIN-4** is an absence: `windowEligible` reads four fields, and the proof is that it reads no others. A
  stub cannot delete "reads nothing else". The read-recording test and `test:subset` are its proof.
- **WIN-5** is an absence: with no policy, `service.windows` is undefined and the one line that would serve
  a window route is not taken. Its proof is the unchanged `-2001` suite, and a test that every window path
  answers `main`'s bytes without a policy.
- **WIN-12** is an absence: the main listener's router is `transport/**`, unchanged by this WO, and no code
  path leads from a call to a window's state. Its proof is the 404 test and the forged-`_meta` test.
- **WIN-23's restart** is an absence: windows are fields of an in-memory object, and no code persists them.
- **WIN-24** is an absence of wall-clock reads; the test fails if one is introduced on the decision path.
- **WIN-10's honour-time windowable check** is a layer, labelled `belt-and-suspenders:`: a proposal names only
  windowable tools and the set is fixed at start, so no window can list one outside it. Its stub was run and
  its test stayed green.
- **WIN-16's decision-time re-check** is a layer, labelled `belt-and-suspenders:`: a principal never has a
  second proposal while one is pending or open, so the open step's own check cannot be reached.
- **WIN-15's wildcard check and tool cap** are layers: deleted, the same proposal is refused by another name.

## Inputs to the decision (standard §9 step 6)

| Input | Class | Control |
|---|---|---|
| Whether a tool is window-eligible (`elevated`, the class, `untrusted_input_facing`) | **pinned** | the canonical hash, through the gate's admission |
| Which tools a window may cover, which principals, how long | **pinned** (a second artifact) | read once, SHA-256 audited at load and on every window row; a change is a re-approval and a restart |
| Who opened it | out of scope, with a named control | possession of the link and code, which only the notifier receives; the operator's `APPROVAL_HUMAN_APPROVER` |
| The calling principal | out of scope, with a named control | the verifier (`auth/`): the token's `sub`, compared byte for byte |
| The time | out of scope, with a named control | the injected monotonic clock |

## Known limits, for the red team

- **The proposer is not authenticated, by ruling (2026-11-29).** Anyone who reaches the approval listener
  can propose a window naming a listed principal; a principal asking for a window over itself is the
  intended use. The person holding the notifier's link and code is the gate, and the notification says the
  proposal is unauthenticated. Junk naming one principal holds only that principal's one pending slot for a
  request lifetime (WIN-16). Authenticating proposals is deferred to P6, where caller identity reaches the
  approval listener.
- **The purpose is free text.** It is escaped, never checked: a proposal can say anything to the person
  deciding it, as a call's arguments can.

## What this does not do

- **No window over a Rule-of-Two tool or an exec tool**, whatever a policy says. Autonomy for an
  untrusted-facing state change comes from containment, which the standard allows.
- **No window that survives a restart**, and no window over more than one principal.
- **No list outside the pinned artifacts.** The policy is opt-in, so a deleted or missing policy fails
  closed: no window at all.
- **No per-caller tool sets.** Which tools a principal may call at all is caller entitlement (P6);
  `PORTING.md` names the seam.
