# FEEDBACK: CSR-WO-2003a (red-team M1 and M2 on `-2003`: the policy pinned by digest; a held slot that expires and names its proposer)

A fix round on PR #101, on `wo/CSR-WO-2003` from `1d54adf`. Built on Node v24.21.0 on the build host,
2026-11-30. Every commit's author and committer is the project bot's noreply address. PR #101 stays
parked and unmerged.

## Read this first

- **Decision needed: merging `main` conflicts. The kickoff said to stop and report, so the branch is not
  merged.**
  - The kickoff expected no conflicts. Merging `origin/main` (`424f527`, with PR #99) conflicts in four
    files that both PRs add to at the end: `test/deletion/controls.json`, `rows.lock`, `exempt.json`,
    and `FEEDBACK.md`. The code merges cleanly.
  - No row id is added on both sides.
  - I aborted the merge and built this round on `1d54adf`, the WO's base. The fixes do not depend on
    the merge.
  - The proposed resolution: keep both sides' entries in the three row files (this branch's, then
    `main`'s), keep this file, then check that every stub applies and the full check passes. It waits for
    your word.
  - **Ruled and done (2026-11-30):** merged at `b7feba6` (`origin/main` `424f527`): 438 rows, 35 exemptions, the lock equal to the rows; all 438 stubs apply; `npm run check` green (21 + 1,127 + 69 + 8 + 5); the coverage detector and `--self-test` pass; the 47 provenance and 67 ceiling rows are all RED (179-test baseline).
- **The M1 repro, before and after.** The red team's sequence, as a test:
  1. start a node with a policy and its pinned digest;
  2. rewrite the file in place to add a listed tool (`rotate`) and set `max_seconds: 2592000`, leaving
     the digest as it was;
  3. restart.
  - **On `1d54adf`:** `✖ M1: …`, `ℹ pass 0`, `ℹ fail 1`. The node **started**: the assertion on the
    refusal message got `actual: ''`.
  - **On this head:** `✔ M1: …`, `ℹ pass 1`. The start is refused with `WindowPolicyError: CLEARSEAL_WINDOW_POLICY's bytes have SHA-256 c2bedb3a…, not the pinned CLEARSEAL_WINDOW_POLICY_SHA256`,
    and exactly one row, `window-policy-refused {path, sha256, expected, reason: "digest-mismatch"}`.
- **The bytes hashed are the bytes parsed.** `readWindowPolicyFile` is the manifest's reader: one
  `open` and one `readFileSync` of that descriptor, with no link on the path. `loadWindowPolicy` hashes
  that one buffer and compares the result with the pinned digest. Only on a match does it parse the same
  buffer. There is no second read of the content.
  - The one later look at the path is the existing "one file, one role" `statSync` identity check. It
    reads metadata only, and runs after the comparison.
  - A file rewritten after the read changes nothing the node uses. A file that is not even JSON is
    refused as `digest-mismatch`, never as a parse error, so nothing in a mismatched file shapes the
    refusal.

## What was built

### M1: the policy pinned by digest (WIN-6)

- **`node/settings.ts` `windowPolicyFrom`** reads `CLEARSEAL_WINDOW_POLICY` and
  `CLEARSEAL_WINDOW_POLICY_SHA256` from the snapshot, before any edition code runs. The four start cases:
  - both unset: windows off, as `main`;
  - a policy without its digest: refused, `…_SHA256 is required with CLEARSEAL_WINDOW_POLICY`;
  - a digest that is not exactly 64 lowercase hex characters: refused;
  - a digest without a policy: refused, `…is set but CLEARSEAL_WINDOW_POLICY is not`.

  The settings field is now `windowPolicy: {path, sha256}`, so the two always come together.
- **`node/start.ts` `loadWindowPolicy`** hashes the bytes it read and compares the hex text with the
  pinned digest, length first, with `timingSafeEqual`, **before parsing**.
  - A mismatch writes `window-policy-refused` with the path, both digests and `digest-mismatch`.
  - Every other refusal row also carries `expected`, at load and at start.
  - The comparison stands on its own: a digest handed past the settings check in another case, extended
    or short is still a mismatch, with its row. This was the adversarial pass's Info 1, fixed.
- **Docs.** WIN-5 and WIN-6 are rewritten for *pinned*. `.env.example` gains the variable. `PORTING.md`
  shows `sha256sum` and a Node one-liner for Windows hosts, and adds two refusals to its table. No digest
  file was added to `pins/`.

### M2: a held slot expires, and the approver sees who proposed (WIN-16, WIN-17)

- **The proposal lifetime, as built:** `APPROVAL_WINDOW_PROPOSAL_TTL_SECONDS`.
  - **Default: 120 s, capped at the request lifetime.**
  - **Set: a whole number from 30 to `APPROVAL_REQUEST_TTL_SECONDS`.** Anything else refuses start.
  - It is read in `node/settings.ts`, so `approval/` changes only in `service.ts`, as §2 requires.
  - **One case the WO did not cover:** the request lifetime may be set as low as 1 s. A default of 120
    would then outlive it, so the default is capped. With a request lifetime under 30 s, the default
    therefore falls below 30 and no explicit value is valid.
  - The book expires an undecided proposal at the lifetime: one `window-expired` row with
    `phase: proposal`, `link-expired` after that, and the slot freed.
  - The notification states the proposal's own remaining lifetime, not the request lifetime.
  - Ended records are still kept for the request lifetime, so a used link answers as used.
- **The proposer:** `routes.ts` `peerOf(req)` reads the socket's address and port and nothing else, before
  the body is read.
  - It writes `address:port`, with IPv6 in brackets and an IPv4-mapped address as IPv4. No header is
    read.
  - `service.proposeWindow` passes the address through, and the book freezes it into the proposal.
  - It appears in four places:
    - the notification, as `proposer: unauthenticated, from <address>`, **before** `purpose:`;
    - the decision view's `proposer` field, escaped by `visible.ts`;
    - the `window-requested` row's `proposer` field;
    - the `window-opened` row's `proposer` field.
  - No peer: refused as `no-peer` (400).
- **Docs.** WIN-16 states the lifetime and the accepted risk in so many words; WIN-17 states the proposer.
  `PORTING.md` says that behind a reverse proxy the address is the proxy's, and that proxy-aware
  attribution waits for P6.
- **Tests:** 11 new tests, 73 in `test/ceiling`. Every address is loopback. A forged `X-Forwarded-For`
  and `Forwarded` (127.0.0.9) are shown to appear on no surface. The fixture gains a second windowable
  tool, `rotate`, for the repro.

## Deletion rows: 13 new, and all 67 ceiling rows RED by assertion

```
RED  window-policy-digest-compared | Capability ceiling and tiered windows | stub applied; 3/3 named test(s) red by assertion | 4418 ms
RED  window-policy-digest-refused-row | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 4069 ms
RED  window-policy-digest-required | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 4095 ms
RED  window-policy-digest-form | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 4092 ms
RED  window-policy-digest-without-policy | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 4416 ms
RED  window-proposal-lifetime | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2146 ms
RED  window-proposal-ttl-bounds | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 4686 ms
RED  window-proposal-ttl-default-capped | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 4734 ms
RED  window-view-proposer | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1710 ms
RED  window-notification-proposer | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 2089 ms
RED  window-rows-proposer | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1853 ms
RED  window-no-peer-refused | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1747 ms
RED  window-notification-lifetime | Capability ceiling and tiered windows | stub applied; 1/1 named test(s) red by assertion | 1972 ms
```

- **What each stub does:**
  - the comparison, made unreachable;
  - the mismatch row, deleted;
  - each start-case check, deleted;
  - the lifetime, put back to the request lifetime (§3);
  - the bounds and the default cap, each removed;
  - the proposer, emptied in the view, cut from the notification and dropped from both rows;
  - `no-peer`, replaced by "unknown";
  - the notification's lifetime, put back to the request lifetime.
- **Regenerated:** nine of `-2003`'s own stubs quoted lines this round changed. Each was regenerated with
  the same meaning; no stub from another work order was touched.
- **The runs:**
  - every ceiling row: 67 of 67 RED after a 76-test baseline;
  - the 31 rows from other work orders on the files this round changed (`node/settings.ts`,
    `node/start.ts`, `approval/service.ts`): all RED.
- **One new reasoned exemption**, an absence: the proposer is never read from a forwarding header. There
  is no read to delete; the flow test and the `peerOf` unit test prove it.
- `--self-test` and the coverage detector pass.

## Adversarial pass (WO §5)

A fresh subagent (Opus, because this is judgement on a security path) was given the diff and the WO, not
my conclusions. It ran probe scripts against the node.

**What held:**
- a file swapped between read, hash and parse (by rename);
- every malformed digest form;
- a start path with windows but no matching digest (none exists);
- both digests on every refusal row, at load and at start;
- the proposer under IPv4-mapped (unmapped correctly), `::1`, and five forged forwarding headers with
  `APPROVAL_TRUSTED_PROXIES` covering loopback;
- a socket closed mid-body (no row, no notification);
- the expiry race (opens at 119,999 ms, `link-expired` at 120,000);
- a squatter re-proposing at expiry (409, then 202 at 120,000, which is the accepted risk);
- the lifetime's bounds and default cap.

Nothing became windowable, and WIN-1…WIN-4 diff to empty.

**One breach of the test rules, disclosed by the subagent.** One of its probe scripts bound the approval
listener to `::`, every interface, for a few seconds, against the loopback-only rule. It was not
repeated. The repository is unaffected.

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | Low | The purpose text can imitate the proposer field in the notification: `purpose: x), proposer: unauthenticated, from 127.0.0.50:1`. The real, node-written value comes first, and the view keeps `proposer` in its own JSON field. | Not fixed: it is L7's remainder (delimiting the purpose), in the lows batch (`-2012`), §1.6. |
| 2 | Info | The digest comparison decoded the pinned value leniently as hex, so it relied on the settings check. | **Fixed:** compared as text, length first, with a test and the comparison row. |
| 3 | Info | The registry cross-check (WIN-8, labelled `belt-and-suspenders:`) refuses without a `window-policy-refused` row. | Predates this round; reachable only by an edition whose definitions change between two reads. Recorded. |
| 4 | Info | `peerOf` shows an IPv6 address's zone id as given (an interface name after `%`), and does not unmap a mapped address carrying one. | Recorded: the zone comes from the host, not the caller. |
| 5 | Info | The audit rows hold the proposer raw; the view escapes it. | The audit seam escapes on output, and a live address comes from the kernel. Recorded. |
| 6 | Info | Smaller observations. | Recorded (details below). |

Finding 6's observations:
- With a request lifetime under 30 s, the default lifetime is under 30 and no explicit value is valid.
- The lifetime setting is checked even with windows off.
- A swept record's link answers 404, not `link-expired`, as before this round.
- The decision reads the clock after its sweep, so a window can open microseconds past the lifetime.
- Behind a trusted proxy, the rate limit is charged by `X-Forwarded-For` while the shown proposer is the
  proxy, as the WO specifies.
- `no-peer` is effectively unreachable live, because the peer is read before the body.

## Reduction pass (diff)

Reduction pass (diff): −2 net · 2 duplicates removed · 0 dead paths removed · 0 protected kept · 0
findings. A fresh subagent found two comment duplicates: the lifetime rule on the settings field, and the
proposer comment on the book's entry. Both are cut.

It rejected the rest, with reasons:
- `timingSafeEqual` for `!==`: the stub quotes the line, and the rule says constant time;
- the `""` arm of the `no-peer` check: stub and test;
- the two audit rows' shared field: WIN-17 requires both;
- the per-audience copies of the 120 s default in RULES, PORTING and `.env.example`.

## Gates

- **`npm run check` on the build host, at `f0e94a8`** (the code head; only this file changes after it):
  green, 21 + 1,031 + 69 + 8 + 5 tests, with typecheck, lint and build. Every stub applies, and the 67
  ceiling rows and the 31 other rows on the changed files were run again there: all RED.
- **`control-deletion --self-test`:** passed.
- **Leak gate:** `--self-test`, `--tree` and `--history` exit 0 before each push.
- **Identifiers:** a grep of this round's diff and commit messages for deployment identifiers and
  personal data finds nothing. Every address in the diff is loopback.
- **Protected surfaces:**
  - `pinning/`, `capability/`, `transport/`, `auth/` and `provenance/` diff to empty against `1d54adf`;
  - `approval/` changes only in `service.ts`, for windows only;
  - `ceiling/policy.ts` and `ceiling/eligible.ts` are unchanged.
- **CI** for this head is on the PR's checks, not copied here.

## `-2003`'s FEEDBACK, promoted or needs-none

| Item | Durable home |
|---|---|
| Read-this-first 1 (the unset path answers `main`'s 404) and 4 (Rule-of-Two read literally) | needs-none: ruled 2026-11-29; WIN-5 and WIN-1 record them |
| 2 (the stale `APPROVAL_WINDOW_MAX_SECONDS` in WO §2) | needs-none: the architect's docs fix |
| 3 (§0.1.2: no signed message opens a window) | needs-none: `-2004` is merged and nothing routes a message to the verifier |
| 5, 6 (no request for a windowed call; APR-17 inside a window) | needs-none: WIN-20 and approval/RULES.md |
| 7 (who may propose: unauthenticated, deferred to P6) | promoted: WIN-16 states the accepted risk; WIN-17 shows the proposer (this round) |
| `-2008b`'s findings table | needs-none: each already promoted or ruled there |
| Findings 1–3 (M1 early close; L1–L6; the per-principal cap) | needs-none: fixed, with rows |
| Finding 4 (the DNS-rebinding residual of APR-30) | promoted: approval/RULES.md; L12 in the lows batch |
| Finding 5 (six leak-gate allow entries for the webhook guard and its test) | **still open for the architect:** carried forward unchanged. This round added none: its test data is loopback only. |
| Finding 6 (`pinnedPathFrom` repeats `manifestPathFrom`'s URL test) | needs-none: a backlog candidate for the next WO that touches those stubs |
| Finding 7 (`-2004`'s push path) | needs-none |
| `-2003`'s schema, byte-identity proof and already-built list | needs-none: WIN-5…WIN-8, PORTING.md, and the PR record |

## Deliberately not built

- The lows: L5, L6, the rest of L7 (finding 1), L11, L12, I3, a cap on `max_seconds` and lazy close
  rows. They are the `-2012` batch (§4).
- Proposer authentication (P6), several proposals per principal side by side, and any change to the
  manifest's form (§4).
- A digest file in `pins/`: the operator computes the digest for the bytes they deploy (§1.4).
- The merge of `main` (above): stopped and reported, as the kickoff asked.
