# FEEDBACK: CSR-WO-2017 (every event audited by name; one principal cannot hold the node; operator files outside every root)

Branch `wo/CSR-WO-2017`, cut from `main` at `458a893` (#133 merged). Measured on Node v24.21.0 on the build host
(Linux, x86_64), 2026-12-08, and on the CI matrix (ubuntu and windows) where named. Every commit's author and
committer is the project bot's noreply address.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## 0. Every emitted event against the table (written first)

**How the list was made.** `packages/core/test/audit/emitters.ts` reads every `packages/*/src/**/*.ts` with the
TypeScript parser (a devDependency already) and collects the first argument of every call to a seam (`audit`,
`onEvent`, `#audit`, `#event`, and `append` on `this` or `store`). It is closed by two rules, each a finding:
every function whose first parameter is `event: string` must be a listed seam (or a listed non-seam, with its
reason), and every seam call must name its event by a literal, by a conditional of literals, by `<x>.row` where
the file declares `row` as a union of literals, or by passing through the `event` parameter of an enclosing seam.
At `458a893` it finds **60 names at 85 call sites and no finding**. A regex over the same files found 54: it
missed `audit-resumed` (`this.append`), `tool-call`, `resource-read` and `prompt-get` (`target.row`), and
`client-disconnect` and `handler-timeout` (a conditional). Those six are the scan's calibration set.

**17 names are not in the table at `458a893`** (marked ✗). Each is written today as `unlisted`, by
`unattributed`, with its name and every field in one keyed digest. They are exactly the 17 the WO lists; the scan
found no 18th.

Kinds marked * are new in this WO (§1). "base" is the window book's `#event` wrapper: `principal` (the
principal the window is for), `window` (code), `tools` (tools*), `purpose` (hex64: the purpose's SHA-256, WIN-20),
`policy` (hex64).

| Event | Sites | In table | principal | Fields (kind) |
|---|---|---|---|---|
| `approval-approved`, `approval-declined` | book.ts:314, :317 | ✓ | caller | request, tool, approver (principal), via |
| `approval-approver-default` | start.ts:416 | ✗ | node | approver (principal) |
| `approval-capacity-burst` | book.ts:223 | ✗ | node | refused (int) |
| `approval-decision-refused` | book.ts:299, :329, :401, :406, :409 | ✓ | caller, else unauthenticated | request, tool, kind, approver, via |
| `approval-delegation-contained` | start.ts:427 | ✗ | node | tool (tool), hash (hex64: the pinned tool_hash), domain (config: the pinned containment domain, comma-joined) |
| `approval-expired` | book.ts:164 | ✓ | caller | request, tool, phase |
| `approval-notified`, `approval-notify-failed` | service.ts:181, :184 | ✓ | caller | request, tool; reason |
| `approval-redeemed` | book.ts:261 | ✓ | caller | request, tool, approver, args |
| `approval-refused` | book.ts:215, :220, :242; service.ts:254; dispatch.ts:673, :692 | ✓ | caller | request, tool, kind |
| `approval-requested` | book.ts:228 | ✓ | caller | request, tool, args, human |
| `approval-unauthenticated-burst` | service.ts:143 | ✓, **but `reasons` is not** | unauthenticated | count, windowS, reasons (tally*) |
| `approval-window-ran` | windows.ts:330 | ✗ | caller | tool (tool), args (argdigest), window (code), opener (principal), purpose (hex64), policy (hex64) |
| `audit-resumed` | store.ts:200 | ✓ | node | fromSeq, unanchored |
| `audit-unanchored` | start.ts:312 | ✓ | node | mode |
| `auth-audience-differs` | server.ts:322 | ✓ | node | audience, resource |
| `auth-refused` | server.ts:365, :458 | ✓ | unauthenticated | reason |
| `auth-unavailable` | server.ts:362 | ✓ | unauthenticated | reason, retryAfterS |
| `client-disconnect`, `handler-timeout` | dispatch.ts:645 | ✓ | caller | subject, limitMs |
| `containment-refused` | dispatch.ts:533 | ✓ | caller | subject, kind, sink or sinkDigest/sinkLength/variables, fileType |
| `handler-error`, `legacy-input-required`, `request-state-unsealable` | dispatch.ts:650, :752, :771 | ✓ | caller | subject |
| `http-refused` | server.ts:375, :556 | ✓ | caller, else unauthenticated | status, reason |
| `manifest-loaded`, `manifest-refused` | start.ts:321, :318 | ✓ | node | path, sha256; reason |
| `pin-non-strict`, `pin-refused` | server.ts:306, :300 | ✓ | node | as the table |
| `principal-state-full` | server.ts:475, :529 | ✓ | caller | control, cap |
| `provenance-accepted` | verify.ts:282 | ✗ | node | sender (code), kid (code), effect (code) |
| `provenance-refused` | verify.ts:209 | ✗ | node | gate (code), check (code), sender (code), kid (code) |
| `rate-limited` | server.ts:469 | ✓ | caller | retryAfterS |
| `resource-read`, `prompt-get`, `tool-call` | dispatch.ts:595 (`target.row`) | ✓ | caller | subject, outcome, args |
| `result-over-cap` | dispatch.ts:116 | ✓ | caller | method, limit |
| `rpc-refused` | dispatch.ts:576; server.ts:550 | ✓ | caller | code, method |
| `template-ambiguous`, `template-uri-refused`, `template-variable-refused` | dispatch.ts:333, :323, :353 | ✓ | caller | as the table |
| `transport-error` | server.ts:559, :569 | ✓ | caller, else unauthenticated | reason |
| `tripwire-read-burst` | server.ts:295 | ✓ | caller | count, windowS |
| `validation-error`, `validation-timeout` | dispatch.ts:459, :372, :456 | ✓ | caller | tool, template, limitMs |
| `validation-worker-not-ready` | schema-pool.ts:143 | ✓ | node | limitMs |
| `verifier-contract` | server.ts:354 | ✓, **but its reason is not a code** | unauthenticated | reason |
| `verifier-timeout` | server.ts:348 | ✓ | unauthenticated | limitMs |
| `window-closed` | windows.ts:164 | ✗ | caller (the window's principal) | base, reason (code), opener (principal) |
| `window-decision-refused` | windows.ts:264, :268, :277 | ✗ | caller (the window's principal) | base, kind (code), approver (principal) |
| `window-declined` | windows.ts:292 | ✗ | caller (the window's principal) | base, approver (principal) |
| `window-expired` | windows.ts:146 | ✗ | caller (the window's principal) | base, phase (code) |
| `window-notified`, `window-notify-failed` | service.ts:215, :218 | ✗ | caller (the window's principal) | window (code), policy (hex64); reason (code) |
| `window-opened` | windows.ts:303 | ✗ | caller (the window's principal) | base, opener (principal), proposer (peer*), seconds (int), idleSeconds (int) |
| `window-policy-loaded` | start.ts:363 | ✗ | node | path (config), sha256 (hex64) |
| `window-policy-refused` | start.ts:344, :360, :376 | ✗ | node | path (config), sha256 (hex64), expected (hex64), reason (code) |
| `window-refused` | service.ts:235 | ✗ | unauthenticated | kind (code), window (code), policy (hex64) |
| `window-requested` | windows.ts:217 | ✗ | caller (the window's principal) | base, seconds (int), proposer (peer*) |

"subject" is dispatch's `target.subject`: method, and one of tool, resource, template (with uri as an argdigest)
or prompt, all already in the table (`PRIMITIVE_FIELDS`).

**Two listed events whose fields are not written as listed (in scope by §1.1's "written by name with its
fields"; fixed here, and flagged):**
- `approval-unauthenticated-burst` carries `reasons` (`malformed:3,too-many:1`, the proposal refusals' own names
  and counts), which the table does not list, so it goes into the `unlisted` digest. Fixed by a new kind, `tally`.
- `verifier-contract`'s reason is `ok without a principal`, which has spaces, so it is not a `code` and is
  written as a keyed digest under its name. Fixed by spelling it `ok-without-principal`.

**One value taken from the wrong place.** `window-notified` and `window-notify-failed` took `principal` from the
escaped view (`visible()` of the name), not from the proposal. For a policy's names the two are equal today, but
the row should carry the name the window binds; fixed to read `proposal.principal`.

**Not a store event:** `audit-store-failed` (start.ts:300) is written to stderr only, when the store itself could
not write a row. It never reaches the store, so it is not in the table. The scan lists `stderr` as a non-seam with
that reason.

**Spreads the scan cannot read through** (each resolved by hand, and pinned in the test so a new one is a finding):
`target.subject` (dispatch), `who` (provenance: sender, kid), `fields` (service: principal, window, policy), `r`
(store: fromSeq, unanchored), and `sinkRedacted(…)` (dispatch: sinkDigest, sinkLength, variables).

**No value the rules keep out of a row becomes a field.** Every field above is a node constant, an operator's
pinned value, a principal's id, a keyed digest, or a SHA-256 the rules name: WIN-20 puts the purpose's SHA-256 on
the row, never its text. The proposer is the socket's address and port (WIN-17), never a request header. So the
§4 flag-and-stop's first bullet does not fire.
