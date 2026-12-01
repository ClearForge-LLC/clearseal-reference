# FEEDBACK: CSR-WO-2012 (the red team's lows, one batch across provenance, the ceiling and approval)

Branch `wo/CSR-WO-2012`, cut from `main` at `0840823`, which contains PRs #99, #101 and #105. The WO was
read from the architect's branch at `2ba908a`, since it reaches `main` with docs PR #106. Built on
Node v24.21.0 on the build host, 2026-11-30. Every commit's author and committer is the project bot's
noreply address. Parked as one unmerged pull request, #107.

Every item refuses more or says less, never accepts more. Each item is its own commit. L5 and L6 share
one commit, because they share the burst row and the route file. The items reserved for the owner's
runtime review (RT-01, RT-02, RT-07, RT-08, RT-10a–c, N1) are not touched.

## Read this first: the before and after table

"Before" is the item's test run against `0840823`'s code. Every repro failed there, and every one passes
on this head.

| # | Item | File | Before (`0840823`) | After | Row |
|---|---|---|---|---|---|
| 1 | L1: key window against the held clock | `provenance/verify.ts` | a key expired by the held clock verified again after a step back (✖) | `key-window`; `notBefore` still on the raw `now` | `provenance-key-window-held-clock` |
| 2 | L2: per-sender default | `provenance/verify.ts` | with `maxNonces` 10, one sender held all 10 (✖) | the default is a tenth (min 1, max 1,000); an explicit value above `maxNonces` already threw | `provenance-per-sender-default` |
| 3 | L3: one PUBLIC KEY block | `provenance/allowlist.ts` | an empty public block then a private key, two blocks, or trailing text loaded (✖) | exactly one SPKI block, white space only around it | `provenance-allowlist-one-pem-block` |
| 4 | L4: size by bytes | `provenance/verify.ts` | a `Uint16Array` or `DataView` passed the cap by element count (✖) | the wire must be a `Uint8Array` (`TypeError`); the cap counts `byteLength` | `provenance-wire-uint8` |
| 5 | I1: validate at construction | `provenance/verify.ts` | a missing audit function or bad schema threw on the first call (✖) | thrown at construction | `provenance-audit-at-construction`, `provenance-schema-at-construction` |
| 6 | One walk at a bound | `provenance/verify.ts` | 83.5 µs per verify, two walks | 70.9 µs per verify, one walk | none: a cost, not a control (the capacity rows were rewritten for it) |
| 7 | Provenance properties; I2 | `test/provenance/properties.test.ts`, RULES | none | key order and white space never change the verdict; a Unicode or number form does (PV-11). I2 is a known limit in RULES. | none: property tests (listed in `unlisted.json`, as the pinning ones are) |
| 8 | L5: one generic refusal | `ceiling/routes.ts`, `approval/service.ts` | each reason in the body (✖) | `{"error":"refused"}` for every reason; the status stays 400, 403 or 409; the reason only in the burst row's `reasons` | `window-proposal-generic-refusal`, `window-proposal-reason-audited` |
| 9 | L6: no row for an unauthenticated read | `ceiling/routes.ts` | `window-refused` written for anyone (✖) | written only for a verified approver; anyone else counted and answered 401 | `window-requests-verified-only` |
| 10 | L7: the notification | `approval/notifier.ts`, `approval/service.ts` | the purpose sat in the middle of the node's line (✖) | node parts first (request, proposal, proposer, link and code), then `purpose: «…»`, its own `«` `»` escaped | `window-notification-purpose-delimited`, `window-notification-node-first` |
| 11 | L11: charge before deciding | `ceiling/routes.ts` | a third wrong code was weighed and wrote a row with the budget spent (✖) | every decision, a close included, is charged to the link's decision budget before it is tried; reads spend a separate budget, so a close is never held by reads (WIN-23) | `window-decision-charged-first` |
| 12 | L12: pin the checked address | `approval/notifier.ts`, `approval/webhook-guard.ts` | `fetch` resolved the name again (✖) | a fixed `lookup` connects to the checked address, the name kept in SNI and `Host` | `approval-webhook-pinned-address`, `approval-guard-passes-checked-address` |
| 13 | I3: suspend | `ceiling/windows.ts`, WIN-21, WIN-24, PORTING | no wall-clock bound (✖) | the suspend note, and a wall-clock ceiling at opened + seconds + idle_seconds, checked on honour | `window-wall-clock-ceiling` |
| 14 | The policy's sanity cap | `ceiling/policy.ts` | over a year accepted (✖) | over 31,536,000 s refuses start | `window-policy-year-cap` |
| 15 | Lazy close rows | PORTING | not stated | a restart closes every window without a row, and none exists after; no timer, no reset row | docs only |
| 16 | Narrow the leak-gate allow entries | `scripts/leak-gate.mjs`, `.leak-gate-allow`, two new files | six entries on the guard and its test | owner's option (a): tree-level entries on the two new files only; `history-until` entries for the old paths' past (below) | eight: seven `leak-gate-history-until-*` and `leak-gate-history-bound-is-commit` |
| 17 | L8: approver attribution | `node/start.ts`, settings table, PORTING | no warning (✖) | one `approval-approver-default` row at start when the human approver is left at `operator` | `approval-approver-default-row` |
| 18 | L9: the webhook's TLS | `approval/notifier.ts` | `NODE_TLS_REJECT_UNAUTHORIZED=0` let an untrusted certificate through (✖) | `node:https` with `rejectUnauthorized: true` on the request | `approval-webhook-tls-explicit` |
| 19 | L9: the public URL; the link's arguments | `approval/settings.ts`, `approval/book.ts`, `approval/listener.ts` | a non-loopback `http:` public URL started (✖); a link's GET carried the arguments (✖) | `http:` only for 127.0.0.0/8, `[::1]` or `localhost`. A link's GET shows only the arguments' canonical digest and byte size; `POST {"code", "decision": "show"}` returns the whole call, deciding nothing, a wrong code counting as for a decision | `approval-public-url-https`, `approval-link-get-brief`, `approval-link-show-needs-code` |
| 20 | L10: duplicate Authorization | `approval/listener.ts` | read the first header (✖) | 400 `duplicate-authorization`, counted | `approval-listener-one-authorization` |
| 21 | `capacity` next step | `transport/dispatch.ts` (the one line) | no sentence (✖) | "The node is at its approval capacity; try again later." | `approval-capacity-next-step` |
| 22 | Finished retention across principals | APR-12 | not stated | stated: it refuses no one | docs only |

## Item 16: built as option (a), the owner's ruling of 2026-11-30

Path-only allow entries could not narrow the six entries: `--history` needs entries for the old paths,
and `--tree` then calls those same entries stale. The ruling chose option (a), a history-bounded allow
entry in `scripts/leak-gate.mjs`: `<path> <rule> history-until:<40-hex commit> <reason>`.
- **The move:** the reserved ranges moved to `approval/reserved-ranges.ts`, and the guard's red-proof
  addresses to `test/ceiling/reserved-addresses.ts`.
- **Tree-level entries:** only those two files carry them.
- **History-level entries:** six `history-until` entries excuse the old paths' past. They are bounded at
  `de5a37a`, a commit of `main`, merged into this branch with a merge commit. Its ancestors added every
  old-path literal.
  - It replaces `78b3bfe`, the move's parent, which exists only on this branch (architect review). PRs
    merge by squash, so `78b3bfe` never reaches `main`. By condition (2) the gate would then fail closed on
    `main`: `--history` red the moment the PR lands. A scratch squash of `6aaa1f0`, the old head, onto
    `de5a37a` reproduced it: "history-until names a commit this history does not have".
  - `de5a37a` will be the squash commit's parent, or an ancestor of it.

**The bound after a squash merge, proven two ways:**
- **(a) At the branch head `084f00c`:** `leak-gate --history` is clean (166 commits).
- **(b) In a scratch clone:**
  - The branch was squashed onto `de5a37a` (`git merge --squash`, then commit): one parent, `de5a37a`,
    and the same tree as the branch head.
  - `--tree` is clean (821 files), and `--history` is clean (99 commits).
  - A further commit re-added an old-path literal from `de5a37a`'s `webhook-guard.ts` at its old path.
    Both modes refused it, at that commit: `private-ip … webhook-guard.ts:80`.
- **(b) in the self-test, offline:** in a throwaway repository with a squash merge,
  - "a bound on the branch alone is clean there and fails the gate closed once the branch is
    squash-merged" (the blocker, reproduced);
  - "a bound on the default branch keeps --tree and --history clean after a squash merge";
  - "the same literal re-added at the old path on top of the squash is caught".
  - `leak-gate.test.ts` names all three.
  - With the history check deleted (row `leak-gate-history-until-in-history`'s stub), the first case
    goes red.

**The ruling's six conditions**, each with its proof. The self-test lines are from
`node scripts/leak-gate.mjs --self-test`. The rows are proven by
`packages/core/test/tooling/leak-gate.test.ts`, which runs that self-test and names each condition.

- [x] **(1) It never suppresses a hit in the current tree, or in any commit after its bound, including
  the same literal re-added at the old path after the bound.**
  - Self-test: "a history-until allow excuses only what its commit and ancestors added: the same literal
    re-added after the bound is not excused". The planted repository adds the literal at its bound,
    removes it, then re-adds the same literal at the same path. The re-adding commit's hit is reported.
  - Self-test: "a history-until allow never excuses a hit in the tree, and --tree never calls it
    stale".
  - The match is `a.until.has(f.commit)`, where `until` is `git rev-list <bound>`: the bound and its
    ancestors only.
  - Row: `leak-gate-history-until-bounded`, RED.
- [x] **(2) The bound is a full 40-hex commit SHA in history, never a branch or tag; an unknown or
  unresolvable bound fails closed.**
  - The form is exactly `[0-9a-f]{40}`. The object must be a commit (`git cat-file -t`), never an
    annotated tag's object, which `merge-base` would peel. The history check is `git merge-base
    --is-ancestor <bound> HEAD`, which fails for an absent id.
  - Each case below is a gate problem, so the gate refuses, and the entry excuses nothing. Self-test,
    one line each: "a history-until bound that is" an abbreviated id / a tag / a branch / an id this
    history lacks / a commit outside HEAD's history / an empty bound / an annotated tag object "fails the
    gate closed".
  - Rows: `leak-gate-history-until-full-id`, `leak-gate-history-until-in-history` and
    `leak-gate-history-until-commit-object`, RED.
- [x] **(3) It names its exact old path, never a glob.**
  - An entry whose path holds `*`, `?`, `[`, `]`, `{` or `}`, or names `(message)`, `(author)` or
    `(committer)` in place of a file, is a gate problem. Self-test: "a history-until bound that is" a
    glob / a message, not a path / an identity, not a path "fails the gate closed".
  - Row: `leak-gate-history-until-exact-path`, RED.
- [x] **(4) The tree scan ignores history-bounded entries entirely and never reports them as stale.**
  - `readAllows` returns before parsing a `history-until` entry unless the mode is `history`, so the
    tree never holds one to apply or to call stale. Self-test: as in (1).
  - Row: `leak-gate-history-until-tree-ignored`, RED.
- [x] **(5) The new tree-level entries cover only the two new files.**
  - `.leak-gate-allow` names `packages/core/src/approval/reserved-ranges.ts` and
    `packages/core/test/ceiling/reserved-addresses.ts` (three rules each) at tree level. The old paths
    appear only in the six `history-until` lines.
  - The real repository's `--tree` and `--history` both exit 0.
- [x] **(6) A deletion row for the new bound check that turns the suite red, and an adversarial pass
  aimed at the gate change.**
  - Rows, all RED by assertion, eight in all: the six above, plus `leak-gate-history-until-hex-narrow`
    and `leak-gate-history-bound-is-commit` for the long-hex exemption below.
  - To allow them, `scripts/leak-gate.mjs` joins the deletion runner's named test-code controls, and
    the gate's blanket §8 exemption gives way to the rows.
  - The adversarial pass is under *Adversarial pass*.

**One change the conditions forced: the long-hex exemption.** A full 40-hex bound is otherwise a
`long-hex` finding in the allow file, which can never excuse itself. So a 40-hex id is exempt from
`long-hex` only under two conditions:
- the whole line parses as an entry with `history-until:` as its third token, so not a comment and not a
  mid-line imitation;
- the id names a commit object of `HEAD`'s history.

The self-tests check both modes:
- a fake id in a well-formed entry is flagged;
- a comment imitating an entry is flagged;
- a bound past a 600-character justification is flagged;
- a tag object's id is flagged;
- a comment carrying the real id is flagged.

**The gate's adversarial pass**, a fresh subagent working only in throwaway repositories, with no network
and no servers:

| # | Severity | Finding | Status |
|---|---|---|---|
| F1–F3 | High | The first exemption read only the 512-character look-back, so a comment mimicking an entry, a fake bound that is never a commit, or a bound past a long justification passed `long-hex` in both modes. | **Fixed:** the whole line must parse, and the id must be a commit of `HEAD`'s history. Rows `leak-gate-history-until-hex-narrow` and `leak-gate-history-bound-is-commit`. |
| F4 | Low | An annotated tag object's id was accepted as a bound, because `merge-base` peels it. | **Fixed:** the bound must be a commit object. Row `leak-gate-history-until-commit-object`. |
| F6 | Medium | A `history-until` entry could name `(message)`, `(author)` or `(committer)`, excusing commit messages or identities: a new surface. | **Fixed:** refused, as not a file path (condition 3). |
| F5 | Medium | The author chooses the bound. A PR could bound an entry at its own leaking commit, scrubbed afterwards, and both modes would pass. Nothing requires the bound to predate the branch. | **Decision needed.** One option is to require the bound to be an ancestor of the default branch (`origin/main`), which CI's checkout would need to fetch. Today, review is the defence. |
| F7 | Low | A post-bound merge with `-s ours`, or a rename after the bound, carries the literal without an added line, so the hit stays attributed to the pre-bound commit. | Recorded: the added-lines model, the same for a plain entry. A copy after the bound is caught. |
| Info | — | A path name is scanned once in history. The allow file is read from the working tree. | Recorded; both predate this change. |

**What held:**
- the same literal re-added, a revert, a cherry-pick, a side-branch merge, an evil merge and a copy after
  the bound;
- an uppercase or trailing-character bound, a blob or tree id, a second `history-until:` token;
- `./old.txt`, `OLD.txt` and `old.txt/`; regex metacharacters in an exact path (escaped);
- an entry naming the allow file itself;
- a shallow clone;
- condition (5) in the real repository: with the bound at `de5a37a`, both modes are clean, and also after
  a squash (above).

## Existing tests that changed, and the rule that moved

- **`ceiling/flow.test.ts`:** WIN-1, WIN-14, WIN-15 and WIN-16 now read a refused proposal's reason from
  the audit's burst row; the body is `{"error":"refused"}` (L5). The WIN-17 proposer test reads the
  purpose from its own field (L7).
- **`ceiling/windows.test.ts`:** WIN-24 is retitled. A backward or small forward wall-clock jump still
  changes nothing; a forward jump past the window's wall-clock ceiling now closes it and leaves the
  grant (I3).
- **`ceiling/hardening.test.ts`:** the APR-30 guard test's double records the address it is handed
  (L12).
- **`approval/flow.test.ts`** APR-2 and **`approval/redteam.test.ts`** APR-18 read the arguments with the
  link's code (`show`), not on its GET (L9).
- **`provenance/provenance.test.ts`:** the PV-6 private-key message is now "not exactly one SPKI PEM
  block" (L3).

## Stubs

Stubs from earlier work orders whose quoted lines moved were regenerated, each with the same meaning:
- **mechanically:** the autoregenerator reapplies a stub's own removed and added lines when each occurs
  exactly once;
- **by hand,** where code was restructured:
  - the four nonce-capacity stubs, for the one walk;
  - `provenance-remember-on-accept`;
  - `window-request-refusals-audited`, `window-notification-lifetime` and
    `window-close-not-rate-held`;
  - the three webhook stubs, for `node:https`.

No stub from a protected surface changed.

## Adversarial pass (WO §5)

A fresh subagent (Opus, for judgement on a security path) attacked `5588c16`, with the loopback-only
binding rule in its brief. Every server it started bound 127.0.0.1 or 127.0.0.2. It found no Critical
or High. **Two findings accepted something `main` refused, breaking this WO's own rule. Both are
fixed** (`cf12c22` and the commits before it), each with a test or a row.

| # | Severity | Finding | Status |
|---|---|---|---|
| L-1 | Low, **a regression** | The webhook's `timeout` on `node:https` bounds only an idle socket; a slow endpoint held a delivery for 8.4 s against a 1 s limit (`main`'s `AbortSignal` bounded the whole request). | **Fixed:** an overall deadline destroys the request; the body is discarded at once. |
| L-2 | Low | `http://127.0.0.1\@evil.example` passed the new loopback check (the URL parser reads 127.0.0.1; other parsers read the remote host), and a raw newline reached the stderr link. | **Fixed:** the public URL must be printable ASCII with no backslash. |
| L-3 | Low | A link's GET showed the unkeyed argument digest; a link holder (no code) recovered a 4-digit argument in 10 ms. | **Fixed:** the GET shows the keyed audit digest (APR-15's). |
| I-1 | Info, **a regression** | An approve succeeded with the link's read budget spent, where `main` refused it. | **Fixed:** approve and decline still need the read budget; only a close is exempt (WIN-23). |
| L-4 | Low | A long purpose padded with spaces can start a fake line on a wrapped terminal, and look-alike brackets (`》`) are not escaped. The real fields still come first, and the JSON body is unaffected. | **Fixed** (`f2dc697`): look-alike brackets are escaped and white-space runs collapse in the rendered purpose; rows `window-purpose-lookalikes-escaped`, `window-purpose-padding-collapsed`. |
| I-2 | Info | With a listener burst of 5 or less, two wrong codes from a link holder can delay a close until refill. The fifth wrong code burns the link, which closes the window. The default burst (60) is unaffected. | Recorded. |
| I-3 | Info | The held clock moves only on accept (PV-7), so after a refused message at a later `now`, a step back still finds the key in its window. The window is judged on `now`, not `issued_at`. | Recorded: L1 bounds it by the latest *accepted* reading, by design. |
| I-4 | Info | A pooled keep-alive socket, or an environment proxy (`NODE_USE_ENV_PROXY`), sidesteps the pin. Both reach only an address that was itself checked, or the proxy resolves the name as `main`'s did; TLS still verifies the name. | Recorded. |
| I-5 | Info | A 409 tells a prober that a listed principal has a pending proposal or an open window. | Sanctioned by §1.8 (the 409s keep their status). |

**What held:**
- **The PEM allowlist:** two blocks, PKCS8 under a PUBLIC label, mid-body padding, trailing text, NUL,
  U+2028, header lines, a blank line inside and a bare CR are all refused. 5 MB inputs finish in 14 ms,
  so there is no ReDoS.
- **TLS:** with `NODE_TLS_REJECT_UNAUTHORIZED=0`, an untrusted certificate is refused, by IP and by name.
- **The proposal route:** the same body and headers for every reason, and no timing separation over
  400 rounds.
- **L6:** a window id and an unknown id answer alike.
- **`show`:** a wrong code behaves exactly as a decision's (the sixth try is `link-burned`), and a
  delegated `show` is a 400.
- **Budgets:** reads never block a close.
- **The wall-clock ceiling:** it only ever closes a window.
- **The public URL:** look-alike and IPv6 forms are refused.

## Reduction pass (diff)

Reduction pass (diff): −5 net · 3 duplicates removed · 2 mechanisms merged · 0 protected kept · 1 finding
below. A fresh subagent ran it at `5588c16`; all six proposals were applied in `96663a6`, and their
stubs regenerated with the same meaning:
1. `WebhookNotifier` has one `notify(n, address?)`, not a wrapper around `deliver`.
2. Its doc comment is one line.
3. PORTING points at the settings table for the approver default.
4. The prose about the old two walks is cut, in RULES and in the capacity comment.
5. The schema check throws itself.
6. One delegated-verifier race, `ApprovalService.verifyDelegated`, serves the approval routes and the
   window routes.

Out of scope: `docs/roadmap.md` still lists the nonce walks, the purpose imitation and the leak-gate
narrowing as `-2012` leftovers. The first two are done here; the third is decision-needed above.

## Gates

- **`npm run check` on the build host, at `b589bca`** (the code head; only this file changes after it):
  green, 21 + 1,175 + 69 + 8 + 5 tests, no test skipped, with typecheck, lint and build.
- **Deletion rows at `b589bca`:** all 266 affected rows RED by assertion, after a 642-test baseline. That
  covers every provenance, ceiling, approval and leak-gate row and every row on a changed file, in 673 s.
  `control-deletion --self-test` passes at the same head.
- **Self-tests and coverage:** `control-deletion --self-test`, the coverage detector and
  `leak-gate --self-test` pass. The leak gate's self-test passed 25 runs in a row once its two
  count-based assertions were corrected; equal-length masks collapse, so it asserts what proves the
  rule, not a count.
- **Leak gate:** `--tree` and `--history` exit 0 on the real repository.
- **Identifiers:** a grep of the diff, the commit messages and the PR body for deployment identifiers
  and personal data finds nothing. Test data is loopback only, or the gate's own planted addresses.
- **Protected surfaces:** `pinning/`, `auth/` and `capability/` diff to empty; `transport/` changes by
  item 21's one line.
- **Beyond the WO's surfaces, by the owner's ruling:** `scripts/leak-gate.mjs` (the history-until
  entry), and `scripts/control-deletion.mjs`, one line naming the leak gate as a control rows may touch.
- **CI rounds after `1fe1ee2`.** Linux was green; four faults surfaced, each fixed at its root, none by a skip or a rerun:
  - **Windows, the self-test's hooks path.** The gate's self-test crashed at its first git call: `core.hooksPath=/dev/null` is no path on Windows. It now uses an empty hooks directory inside its own temporary root (`34270ab`). A failed git call's crash message now carries git's first stderr line, which named the next fault at once.
  - **Windows, `os.devNull` (on `main` before this PR).** Git for Windows cannot open `\\.\nul`, the value of `GIT_CONFIG_GLOBAL` and `GIT_GRAFT_FILE` (`fatal: unable to access \\.\nul: Invalid argument`). The gate's git now reads one empty file of its own for both, on every platform, made on first use and removed at exit. `GIT_CONFIG_NOSYSTEM` and `GIT_NO_REPLACE_OBJECTS` are unchanged (`e4c60e1`).
    - The global-config pin is a backup layer behind the explicit `git show` flags (`--text`, `--no-textconv`, `--no-ext-diff`, `--no-color`, `--unified=0`). With the pin removed, seven hostile global settings still left a planted address found. So it has no self-test case, which could only pass for the wrong reason.
    - Finding: label the pin `belt-and-suspenders:`, or let it go. The owner rules.
  - **Windows, a reserved file name.** The self-test wrote `nul.md`, and `NUL` is a device name on Windows (git said: `open("nul.md"): No such file or directory`). It is now `nul-byte.md`. The shallow-clone case now builds its URL with `pathToFileURL`, which is correct on both platforms (`084f00c`).
  - **Windows, the L12 test's platform skip** (architect review at `21957bf`, where the Windows job ran 1,174 tests with no failure). The test skipped off Linux because it bound `127.0.0.2`, which left L12 unproven on Windows and macOS. It now uses only addresses every OS has (`b589bca`):
    - the target listens on `127.0.0.1` and a decoy on `::1`, on the same port;
    - the delivery is handed `127.0.0.1` as the checked address;
    - any later lookup of the name (`dns.lookup`, replaced for the test only) answers with the decoy.
    - With the pin, the target is reached with the name in `Host`, three runs in three. With the pin removed (row `approval-webhook-pinned-address`'s stub), the decoy is reached and the test fails by assertion. The row is RED.
  - **The deletion runner's output on a pipe.** `process.exit` dropped output a slow reader had not taken, so `--list` (now 117 KB) lost its last rows on CI. The runner now waits for stdout and stderr to flush before it exits; the signal path still exits 130. A new test in `scripts/control-deletion.test.mjs` leaves the pipe unread for two seconds. Before the fix 26,533 bytes arrived and the last row was missing; after it, the whole list, three runs in three (`70b5d78`).
- **CI** for the pushed head is on the PR's checks; the Windows job is the one to read.

## `-2001b`'s FEEDBACK, promoted or needs-none

| Item | Durable home |
|---|---|
| The trusted elevated exec decision | needs-none: ruled 2026-11-30 and built in #105 |
| The three repros, the changed tests, M4/M5/M5b | needs-none: merged (`0840823`) with APR-6, APR-11, APR-12, CAP-2 |
| Adversarial 1, 2, 5 | needs-none: ruled or fixed in #105 |
| Adversarial 3 (finished retention across principals) | promoted: APR-12, this PR's item 22 |
| Adversarial 4 (`capacity` next step; burst count on next open) | promoted: the sentence is this PR's item 21; the burst count timing stays as recorded in APR-12 |
| Adversarial 6 (a broad domain with the opt-in) | needs-none: APR-6 states it is the operator's statement |
| Reduction finding (`present()`'s containment case) | needs-none: accepted 2026-11-30 |

## Deliberately not built

- RT-01, RT-02, RT-07, RT-08, RT-10a–c and N1: reserved for the owner's runtime review.
- The optional `windows-reset` row of item 15: no timer, and nothing to reset at start.
- Proposer and confirm-URL authentication (P6). Persistence of windows, nonces or approvals.
