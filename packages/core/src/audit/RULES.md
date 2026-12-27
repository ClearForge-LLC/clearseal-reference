# Audit rules (CSR-WO-2002)

This file is written before the module, one rule per line, and each rule names the red-proof that makes it fail. Its grounds are:
- `docs/architecture.md` §5, rows *Audit argument digests*, *Audit store and anchoring* and *Key identity and rotation*;
- §7.1, rows *A hostile authenticated principal* and *An attacker who can truncate the audit file*;
- §8, row *Audit keyed digests, OS-log store, signed checkpoints, `audit verify`*;
- northstar N4 and N5.

Tests are in `packages/core/test/audit/` unless another file is named. Each rule's control-deletion row is in `test/deletion/controls.json`, with the id in brackets.

## The chain

- **AU-1** A row is `{ seq, time, event, principal, fields, prev }`, serialized as the core's canonical JSON (`pinning/canonical.ts`: sorted keys, no whitespace, one spelling per value), one row per line. `prev` is the SHA-256, in lower-case hex, of the previous row's exact line bytes, without the newline. The first row of a log has `prev` of sixty-four zeros. The log and the anchor are read as bytes and decoded as strict UTF-8, so the text hashed is the bytes on disk. An invalid byte sequence is a finding for `verify` and a refusal at start, never a replacement character. Red-proofs: "every row's prev is the SHA-256 of the line before it" [audit-chain-link], and in `adversarial.test.ts`, "a row's bytes altered into invalid UTF-8 are a finding, never a replacement character" [audit-utf8-strict].
- **AU-2** `seq` counts rows from 0 across the whole file, one per row, with no gaps, including across restarts: the store resumes from the last row it finds. Red-proof: "a restarted store continues seq and prev from the last row" [audit-chain-resume].
- **AU-3** Each row is written with one write of the line plus its newline, so a crash can leave at most a torn final line, never a torn row in the middle. **Since R3** a short count is written on until the row is whole, and a write that fails after part of a row was written stops the store: it writes nothing after a torn row, so a full disk too leaves the torn row as the final line, and the next start refuses the log (AU-20). **Since R4** the file anchor writes each checkpoint line the same way, by the same function (`writeWhole`): before R4 it ignored a short count, so a checkpoint the disk took only part of passed for a whole line, and the next line fused onto it (verify then reported tampering on an honest sequence, and the next start did not refuse). A write that fails after part of a line now fails the append (and so the store's), and the anchor takes nothing after the torn line: `audit verify` names it as a torn final line (exit 3 when nothing else is wrong), and the next start refuses the anchor (AU-20). The journal anchor already wrote on after a short count (`journal.ts`). **Since R5** a checkpoint line the file anchor wrote whole counts as written though its `fsync` then failed (`AnchorUnsynced`): the store counts the checkpoint, so nothing later signs its seq again, and it writes no row after it, as after a torn row. Before R5 the count stayed behind and the next checkpoint repeated the seq, which `audit verify` reads as `checkpoint-replayed` on an honest sequence. The next start reads the anchor as AU-24 says. Red-proof: covered by `audit verify` (AU-16) and the torn-tail refusal (AU-20); for the file anchor (R4), "AU-3, AU-20 (R4): a file anchor whose checkpoint line the disk takes only part of…" and, on Linux, "AU-3 (R4): under a real file-size limit (ulimit -f)…"; for a failed fsync (R5), "AU-3, AU-24 (R5): the store stops after the failed fsync and repeats no checkpoint…" (`journal.test.ts`).

## Principal and fields: keyed, never bare

- **AU-4** Every row carries `principal`. It is:
  - the caller's id, for a call-scoped row;
  - `unauthenticated`, for a row nobody verified caused. A request refused before a principal exists writes no row of its own: it is counted into one burst row per window by `unauthenticated` (rate-limit/RULES.md RL-11 on the main listener, approval/RULES.md APR-22 on the approval listener);
  - `node`, for a row the node writes about itself;
  - `unattributed`, for an event the table below does not know.

  Red-proof: "every row carries a principal" [audit-principal].
- **AU-5** Tool arguments never enter a row. A call that reaches a handler writes one `tool-call` row with the tool, the outcome, the principal and `args: "hmac-sha256:<kid>:<base64url>"`. Since CSR-WO-3004a round 3 (F120) a call answered with a result has that row written once its reply is measured, so a reply refused for its size says `result-over-cap`, never `ok`; an append a native write took short makes it `short-write`, after its `cage-short-write` row. The digest is HMAC-SHA256, under the operator's digest key, over a domain label and the core's existing canonical argument digest (`argumentsDigest` in `transport/request-state.ts`: SHA-256 of the canonical argument JSON, the form the request-state binding uses). Red-proofs: "a call that reaches its handler writes one tool-call row with a keyed digest" [audit-tool-call-row] and "equal arguments give equal digests, and the digest depends on the key" [audit-keyed-digest].
- **AU-6** Every field of every row is written bare only if the event table below lists it and the value is of the listed kind.
  - A listed field whose value is of the wrong kind keeps its name, and its value becomes a keyed digest.
  - Fields the table does not list, and every field of an unknown event, are never written under their own names, since a name could carry a value too. Together they become one field, `unlisted`, holding a keyed digest of their canonical JSON.
  - An event the table does not list is written as `unlisted`, and its name goes into that digest.
  - A member named `__proto__` is kept as data. A BigInt, NaN, the infinities, `-0` and `undefined` each digest distinctly and never throw.
  - Nothing is dropped, and nothing unlisted is bare. A symbol-keyed member is outside the seam's contract (`Record<string, …>`) and is not read.

  Red-proof, in `adversarial.test.ts`: "an event the table does not know is written as unlisted, its name only in the digest; nothing is dropped" [audit-event-unlisted].

  Red-proof: "a field outside the table, or of the wrong kind, is written as a keyed digest" [audit-field-policy].
- **AU-7** `containment-refused`'s `sink` is always a keyed digest. On a template read or a prompt get (CSR-WO-2009, A4, the owner's ruling of 2026-12-04) the row carries no `sink` at all: `sinkDigest` (the keyed digest), `sinkLength` and `variables`, the names of the variables or arguments whose values occur in the sink; `variables` is written as a keyed digest until a list-of-names kind is ruled on. A tool's row and a static resource's are unchanged. The sink is the path or host a tool tried to reach, and a tool builds it from its arguments (for example, `notes.read` builds it from the note's name). Red-proof: "a containment sink is written as a keyed digest" [audit-sink-digest].
- **AU-8** Canary: the P1 evidence suite runs against a JSON-lines store while its calls carry planted canary values in arguments, a JSON-RPC id, a forged header value and an argument that is refused. No row of the log contains any canary. Red-proof: `packages/teaching/test/p1-exit.test.ts`, "keyed, never bare: no audit row carries a planted value" [audit-canary].

### The event table

Kinds of field:
- `code`: matches `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`. Every code field is filled from the core's own constants: a refusal's reason word, a verifier reason, a reach kind, an outcome.
- `errname`: one of the platform's error names (`Error`, `TypeError`, `RangeError`, `SyntaxError`, `ReferenceError`, `EvalError`, `URIError`, `AggregateError`, `AbortError`, `TimeoutError`), or `Refusal`, `unhandled` or `unknown`. `transport-error`'s reason is an error's name, and a tool's code can name an error after its arguments, so any other name is digested. Red-proof: the same test [audit-errname].
- `int`: a safe integer.
- `tool`: a tool name as A5 allows it.
- `method`: one of the MCP methods the transport knows.
- `hex64`: a lower-case SHA-256.
- `config`: a string of at most 2048 characters with no control character. It comes from the operator's configuration, never from a request.
- `argdigest`: an `hmac-sha256:<kid>:<base64url>` string.
- `digest`: always written as a keyed digest.
- `principal`: a principal's id as the principal column allows one (at most 512 characters, no control character): an approver (CSR-WO-2001). Anything else is digested.
- `tools`: tool names as A5 allows each, comma-joined, at most the window policy's list cap (CSR-WO-2017): a window's tools, every one windowable from the pinned snapshot.
- `peer`: a socket's peer as the approval listener saw it, an IPv4 address or a bracketed IPv6 address, then `:` and the port (WIN-17). Never a forwarding header.
- `tally`: `name:count` pairs, comma-joined, each name of the form `[a-z0-9-]{1,64}`, at most 64 pairs: the burst rows (APR-22, rate-limit/RULES.md RL-11, RL-12) count the refusals by their own names.

| Event | Written by | principal | Fields (kind) |
|---|---|---|---|
| `manifest-loaded` | `node/start.ts` | node | path (config), sha256 (hex64) |
| `manifest-refused` | `node/start.ts` | node | path (config), sha256 (hex64), reason (errname) |
| `release-verified` | `node/start.ts` (CSR-WO-2019b, release/RULES.md RI-21) | node | digest (hex64), commit (code), kid (code), keyValidTo (config) |
| `development-mode` | `node/start.ts` (RI-21, RI-47) | node | tree (code), start (code) |
| `release-refused` | `node/cli.ts`, `node/start.ts` (RI-19, RI-21, RI-25) | node | reason (code) |
| `release-key-expiring` | `node/start.ts` (RI-26) | node | kid (code), keyValidTo (config), days (int) |
| `release-drift` | `node/start.ts` (RI-27) | node | digest (hex64) |
| `audit-unanchored` | `audit/config.ts` (seam-only start) | node | mode (code) |
| `pin-refused` | `transport/server.ts` | node | tool (tool) for a tool; for a resource, template or prompt instead kind (code: `resource`, `resource-template`, `prompt`) and entry (config), its pinned identity; reason (code), rule (code) |
| `pin-non-strict` | `transport/server.ts` | node | admitted (int), refused (int) |
| `auth-audience-differs` | `transport/server.ts` | node | audience (config), resource (config) |
| `verifier-timeout` | `transport/server.ts` | unauthenticated | limitMs (int) |
| `verifier-contract` | `transport/server.ts` | unauthenticated | reason (code) |
| `auth-unavailable` | `transport/server.ts` | unauthenticated | reason (code), retryAfterS (int) |
| `auth-refused` | `transport/server.ts` | unauthenticated | reason (code) |
| `http-refused` | `transport/server.ts` | caller, else unauthenticated | status (int), reason (code) |
| `rpc-refused` | `transport/server.ts` | caller | code (int), method (method) |
| `transport-error` | `transport/server.ts` | caller, else unauthenticated | reason (errname) |
| `result-over-cap` | `transport/dispatch.ts` | caller | method (method), limit (int) |
| `validation-timeout` | `transport/dispatch.ts` | caller | tool (tool), template (tool), limitMs (int) |
| `validation-worker-not-ready` | `transport/schema-pool.ts` | node | limitMs (int) |
| `validation-error` | `transport/dispatch.ts` | caller | tool (tool) |
| `containment-refused` | `transport/dispatch.ts` | caller | tool (tool), method (method), resource (config), template (tool), prompt (tool), uri (argdigest), kind (code), sink (**digest**), sinkDigest (argdigest), sinkLength (int), variables (**digest**), fileType (code) |
| `handler-timeout`, `client-disconnect` | `transport/dispatch.ts` | caller | tool (tool), method (method), resource (config), template (tool), prompt (tool), uri (argdigest), limitMs (int) |
| `handler-error` | `transport/dispatch.ts` | caller | tool (tool), method (method), resource (config), template (tool), prompt (tool), uri (argdigest) |
| `handler-result` | `transport/dispatch.ts` (CSR-WO-3004 R1, containment/RULES.md SYS-17) | caller | tool (tool), method (method), resource (config), template (tool), prompt (tool), uri (argdigest), reason (code) |
| `handler-crashed` | `transport/dispatch.ts` (CSR-WO-3004 R2, containment/RULES.md SYS-19): a call the node's last resort stopped while its handler ran | caller | tool (tool), method (method), resource (config), template (tool), prompt (tool), uri (argdigest) |
| `node-last-resort` | `node/start.ts` (CSR-WO-3004 R2, SYS-19): an uncaught failure reached the process | node | class (code), inFlight (int) |
| `legacy-input-required` | `transport/dispatch.ts` | caller | tool (tool), method (method), resource (config), template (tool), prompt (tool), uri (argdigest) |
| `request-state-unsealable` | `transport/dispatch.ts` | caller | tool (tool), method (method), resource (config), template (tool), prompt (tool), uri (argdigest) |
| `tool-call` | `transport/dispatch.ts` | caller | tool (tool), outcome (code), args (argdigest) |
| `cage-short-write` | `transport/dispatch.ts` (CSR-WO-3004a round 3, F117; containment/RULES.md SYS-14) | caller | tool (tool), method (method), resource (config), template (tool), prompt (tool), uri (argdigest), kind (code), op (code), wrote (int), asked (int) |
| `cage-retried` | `transport/dispatch.ts` (CSR-WO-3006 L1; containment/RULES.md CNT-19) | caller | tool (tool), method (method), resource (config), template (tool), prompt (tool), uri (argdigest), kind (code), count (int) |
| `resource-read`, `prompt-get` | `transport/dispatch.ts` (CSR-WO-2009 §1.11, transport/RESOURCES.md TR-9) | caller | method (method), resource (config), template (tool), prompt (tool), uri (argdigest), outcome (code), args (argdigest) |
| `template-variable-refused` | `transport/dispatch.ts` (TR-3…TR-6) | caller | template (tool), variable (varname: `[A-Za-z0-9_]{1,64}`), check (code) |
| `template-uri-refused` | `transport/dispatch.ts` (R2: a `.` or `..` path segment, refused before matching) | caller | check (code) |
| `template-ambiguous` | `transport/dispatch.ts` (TR-3) | caller | templates (int) |
| `rate-limited` | `transport/server.ts` (CSR-WO-2007, rate-limit/RULES.md RL-1, RL-10): a principal's first in a window (RL-11) | caller | retryAfterS (int), control (code: `in-flight` for RL-10's refusal; absent for the budget's) |
| `rate-limited-burst` | `transport/bursts.ts` (CSR-WO-2018, RL-11) | caller | count (int), windowS (int), reasons (tally: by control, `budget` or `in-flight`) |
| `rate-limited-overflow` | `transport/bursts.ts` (CSR-WO-2018, RL-12) | node | count (int), windowS (int), reasons (tally), cap (int) |
| `unauthenticated-burst` | `transport/bursts.ts` (CSR-WO-2018, RL-11; auth/CHECKS.md G4) | unauthenticated | count (int), windowS (int), reasons (tally: by the refusal's reason word) |
| `tripwire-read-burst` | `transport/server.ts` (CSR-WO-2007, tripwire/RULES.md TW-2) | caller | count (int), windowS (int) |
| `principal-state-full` | `transport/server.ts` (CSR-WO-2007, RL-8, TW-9) | caller | control (code), cap (int) |
| `approval-requested` | `approval/book.ts` (CSR-WO-2001, APR-15) | caller | request (code), tool (tool), args (argdigest), human (code) |
| `approval-notified` | `approval/service.ts` | caller | request (code), tool (tool) |
| `approval-notify-failed` | `approval/service.ts` | caller | request (code), tool (tool), reason (code) |
| `approval-approved`, `approval-declined` | `approval/book.ts` | caller | request (code), tool (tool), approver (principal), via (code), shown (int: on the link path, how many times the call was shown before this decision, APR-38; absent for a delegated decision) |
| `approval-redeemed` | `approval/book.ts` | caller | request (code), tool (tool), approver (principal), args (argdigest) |
| `approval-expired` | `approval/book.ts` | caller | request (code), tool (tool), phase (code) |
| `approval-refused` | `approval/book.ts`, `approval/service.ts`, `transport/dispatch.ts` | caller | request (code), tool (tool), kind (code) |
| `approval-decision-refused` | `approval/book.ts` | caller, else unauthenticated | request (code), tool (tool), kind (code), approver (principal), via (code) |
| `approval-unauthenticated-burst` | `approval/service.ts` (red-team amendment, approval/RULES.md APR-22) | unauthenticated | count (int), windowS (int), reasons (tally) |
| `audit-resumed` | `audit/store.ts` | node | fromSeq (int), unanchored (int) |
| `approval-approver-default` | `node/start.ts` (CSR-WO-2012 L8) | node | approver (principal) |
| `approval-capacity-burst` | `approval/book.ts` (APR-12) | node | refused (int) |
| `approval-delegation-contained` | `node/start.ts` (APR-6, CSR-WO-2001b) | node | tool (tool), hash (hex64: the pinned `tool_hash`), domain (config: the pinned containment domain, comma-joined) |
| `approval-window-ran` | `ceiling/windows.ts` (WIN-20) | caller | tool (tool), args (argdigest), window (code), opener (principal), purpose (argdigest: the purpose's keyed digest, WIN-20), policy (hex64) |
| `window-requested` | `ceiling/windows.ts` (WIN-11, WIN-17) | unauthenticated | for (principal: the window's principal), window (code), tools (tools), purpose (argdigest), policy (hex64), seconds (int), proposer (peer) |
| `window-opened` | `ceiling/windows.ts` (WIN-11) | the window's principal | window, tools, purpose, policy, opener (principal), proposer (peer), seconds (int), idleSeconds (int) |
| `window-closed` | `ceiling/windows.ts` (WIN-21…WIN-24) | the window's principal | window, tools, purpose, policy, reason (code), opener (principal) |
| `window-declined` | `ceiling/windows.ts` | the window's principal | window, tools, purpose, policy, approver (principal) |
| `window-expired` | `ceiling/windows.ts` (WIN-16) | unauthenticated | for (principal), window, tools, purpose, policy, phase (code) |
| `window-decision-refused` | `ceiling/windows.ts` (WIN-11, WIN-23) | unauthenticated | for (principal), window, tools, purpose, policy, kind (code), approver (principal) |
| `window-notified`, `window-notify-failed` | `approval/service.ts` | unauthenticated | for (principal), window (code), policy (hex64); reason (code) |
| `window-refused` | `approval/service.ts` (WIN-13, WIN-20) | the verified delegated approver who tried to decide it | kind (code), window (code), policy (hex64), for (principal: the window's principal) |
| `window-policy-loaded` | `node/start.ts` (WIN-6) | node | path (config), sha256 (hex64) |
| `window-policy-refused` | `node/start.ts` (WIN-6…WIN-8) | node | path (config), sha256 (hex64), expected (hex64), reason (code: `digest-mismatch`, or the refusing error's name) |
| `provenance-accepted` | `provenance/verify.ts` (PV-8) | node | sender (code), kid (code), effect (code) |
| `provenance-refused` | `provenance/verify.ts` (PV-8) | node | gate (code), check (code), sender (code), kid (code) |
| any other event | — | unattributed | written as `unlisted`: its name and fields in one keyed digest |

**Whose row** (CSR-WO-2017a, the architect's ruling D1). A row never names someone as having done what they did not
do. So a window row that nobody authenticated caused (`window-requested`, `window-notified`, `window-notify-failed`,
a proposal's `window-expired`, and `window-decision-refused`) is by `unauthenticated`, and the principal the window
would bind is the field `for`; the proposer is recorded only as `proposer`, the socket's peer (WIN-17). Once a
person decides, a window row (`window-opened`, `window-declined`, `window-closed`, `approval-window-ran`) is by the
window's principal, and who opened, declined or closed it is `opener` or `approver`. `window-refused`, a verified
delegated approver's attempt to decide a window, is by that approver, the actor that caused it, and the window's
principal is `for` (CSR-WO-2018 §1.2): the window's principal did nothing, and a refused attempt is no decision. A provenance row's principal is `node`: the verdict is the node's own, and a
refused message's sender is unverified, so it is the `sender` field and never the principal.

- **AU-26** **The table is the contract for every core event** (CSR-WO-2017 §1.1). Every event name the core
  emits is in this table with its principal and its fields' kinds, so no core event is written as `unlisted` or by
  `unattributed`. The `unlisted` path stays for an edition's own events; the core has none. Red-proofs:
  - in `emitters.test.ts`, "AU-26: every event name the core emits is in the table" [audit-table-covers-emitters]:
    the TypeScript parser reads every seam call in `packages/*/src`, and the test fails on any name the table lacks.
    It also fails on a seam under a new name, an event named by a computed value, and a literal field key the
    table does not list for its event. Planted fixtures prove each of those can fail;
  - in `end-to-end.test.ts`, through a real JSON-lines store (`shapeRow` and the log on disk) and then `audit verify`:
    "a window proposed, opened, used and closed: every row by name" [audit-window-events-named,
    audit-window-kinds], "a delegated listing at start is a row by name" [audit-delegation-event-named], and
    "a provenance accept and a refuse are rows by name" [audit-provenance-events-named]. Each asserts the event,
    the principal and every field bare, and no `unlisted` field.

No event carries a token, a header value or a JSON-RPC id. The transport never passes one to the seam, and AU-6 would digest one that it did. `principal` is the caller's id as the verifier returned it. It is the one caller-derived string written bare, because recording who acted is the row's purpose.

## Checkpoints and the anchor

- **AU-9** Every `AUDIT_CHECKPOINT_ROWS` rows (default 100) or every `AUDIT_CHECKPOINT_SECONDS` seconds (default 300), whichever comes first, and on a clean close, the store writes a checkpoint to the anchor sink. It only does so when rows were written since the last one. The log is fsync-ed first, so a checkpoint never covers a row that is not on disk. **Since R6** an fsync of the log that fails stops the store, as an anchor line written but not synced does (AU-24): a later fsync can report success for rows the kernel dropped, so after the first failure every append and flush throws it, nothing more is written, and no checkpoint is tried, by the timer or at close. Before R6 the store wrote on and signed its next checkpoint over rows that might not be on disk. **Since R7** the failure also leaves a marker for later starts. **Since R8** it is `<log>.unsynced`, beside the log whose rows it is about, whatever the anchor (R7 put it beside the anchor file, as `<anchor>.unsynced`). A start looks at both names and refuses if either holds one, and before it writes a row it shows that a marker can be made: it creates, writes, fsyncs and removes `<log>.unsynced.probe`, syncing the directory, and refuses to start (`AuditConfigError`, naming the place) if any step fails. It is created exclusively, fsync-ed with its directory, and holds the count the last checkpoint signed as far as the run knew it, the rows the log held when the run started and at the failure, and the error's code. While the marker is there, every start refuses (`AuditConfigError`) until `npm run audit -- recover` has run. That step works in this order:
  1. It checks that the log verifies clean up to the signed count; a count of 0 is clean when the anchor holds no checkpoint at all. If it does not, it changes nothing and exits 1. Under the journal anchor a run knows only the checkpoints it signed itself, so a marker whose count is below the rows the run started with is refused the same way: the run never knew the log's signed count. The operator then decides by hand with `audit verify`, and removes the marker.
  2. It cuts the log there.
  3. It appends an `audit-recovered` row (the count, the rows written and found after it, the error) and fsyncs.
  4. It removes the marker, last.

  Run again after an interruption, it reaches the same end. It cuts the rows rather than re-reading them, because Node offers no read that bypasses the page cache. Both a later read through the cache and a later fsync can report rows the disk never took. CI's Linux job measures this under a run whose device-mapper device is switched to its error table, so every request fails. A loop device over a full tmpfs, tried first, lost rows while every fsync reported success, the log's own included, and the kernel logged no I/O error. A device that loses written data and reports no failure leaves no marker: that loss is outside the store's reach. The rows after the last checkpoint are lost to the cut and counted in the recovery row. Before R7 the next start adopted those rows, fsync-ed them with success and signed them, and `verify` later found them `truncated-behind-checkpoint`. So a later start cannot miss a marker that was written, at either place. What it can miss is one that could not be written. If the marker's write fails though the start's probe succeeded, the store has still stopped, and **since R8** the error every caller then gets, the append that hit the failure, every later append and every flush, says the marker was not written, so the node should be stopped and the log recovered by hand. A start after that knows nothing of the failure and adopts the unanchored rows as before (AU-25). The marker sits beside the log, so a device that fails under the log fails it too: on CI's error table the marker is created but its fsync fails, and the error says so. A device that loses written data and afterwards accepts no write at all is outside the store's reach (F71). Red-proofs: "a checkpoint is written every N rows" [audit-checkpoint-rows], "a checkpoint is written after T" [audit-checkpoint-time] "close writes a final checkpoint" [audit-checkpoint-close], "AU-9 (R6): after the log's fsync fails…" (`journal.test.ts`) [log-unsynced-append, log-unsynced-flush, log-unsynced-latch, log-unsynced-no-sign, log-unsynced-marker, start-refuses-unsynced], the six "AU-9 (R7): …" tests (`journal.test.ts`) [log-unsynced-marker, start-refuses-unsynced, recover-verifies-first, recover-cuts, recover-marker-removed], and the four "AU-9 (R8): …" tests (`journal.test.ts`) [marker-beside-log, start-refuses-r7-marker, recover-two-markers, marker-failure-reported, marker-place-proven].
- **AU-10** A checkpoint is `{ kid, seq, head, count, time, sig }`, one canonical JSON line in the anchor file:
  - `seq` counts checkpoints from 0 with no gaps;
  - `count` is the number of rows it covers;
  - `head` is the SHA-256 of the line of row `count - 1`;
  - `sig` is Ed25519, base64url, over `clearseal-audit-checkpoint-v1\n` followed by the canonical JSON of `{ kid, seq, head, count, time }`.

  Red-proof: "a checkpoint is signed over its own canonical bytes" [audit-checkpoint-signed].
- **AU-11** The anchor is a separate, operator-named file, opened append-only. The core also ships an in-memory anchor for tests. A remote anchor fits the `AnchorSink` interface, and none is built.
- **AU-12** **The honest limit.** This rule was restated after the adversarial pass, which showed the first version claimed too little risk.
  - Rows after the last checkpoint are not protected. They can be truncated, and also rewritten or added to: the chain is a plain SHA-256 that anyone can recompute. A restart then adopts them, and the next checkpoint covers them. The adoption is recorded (AU-25), and N and T bound the window.
  - The anchor is the protection, so it must be owned by someone else: an operator-held file, a remote sink, or the OS log in P3 and P4.
  - An attacker who can truncate the anchor, not only rewrite it, reopens the rows its lost checkpoints covered. `verify` cannot know how many checkpoints there should have been.
  - An attacker with the service's own privilege can read the signing key, sign whatever they like, and so defeat the scheme too. Signed checkpoints add value only while the signing key is out of that attacker's reach, or the anchor is.
  - `audit verify` reports how many rows lie beyond the last checkpoint.

## `audit verify`

`npm run audit -- verify --log <file> --anchor <file> --keys <allowlist.json>`. The allowlist is a JSON array of `{ kid, key, notBefore, notAfter }`: the key is the raw 32-byte Ed25519 public key in base64url, and the times are RFC 3339.
- It exits 0 on a clean log, 1 on any tamper finding, 2 on a usage error, 3 when the only finding is a torn final line, and 4 when there is no finding but rows no checkpoint covers (AU-27).
- It names the first failure and lists every one.

- **AU-13** An edited row is named: the next row's `prev` does not match its bytes. An edited last row is caught by the checkpoint that covers it (AU-18). Red-proof: "verify names an edited row" [audit-verify-edit].
- **AU-14** A removed row is named: `seq` jumps. Red-proof: "verify names a removed row" [audit-verify-remove].
- **AU-15** Reordered, inserted or spliced rows are named: `seq` goes backwards or repeats. Red-proof: "verify names reordered rows" [audit-verify-reorder].
- **AU-16** A row that is not the canonical serialization of its own content is named as non-canonical, since one row can then be serialized two ways. A byte-level respelling is caught by AU-1's strict UTF-8. Red-proof: "verify names a non-canonical row" [audit-verify-canonical].
- **AU-17** A truncation behind a checkpoint is named: the checkpoint's `count` exceeds the rows in the log. Red-proof: "verify names a truncation behind a checkpoint" [audit-verify-truncation].
- **AU-18** A checkpoint whose `head` does not match the log's row at `count - 1` is named: the log was edited or re-chained behind it. Red-proof: "verify names a head mismatch" [audit-verify-head].
- **AU-19** A checkpoint is named if:
  - its kid is not in the allowlist [audit-verify-unknown-kid];
  - its time is outside its key's window [audit-verify-window];
  - its signature does not verify [audit-verify-signature];
  - its `seq` repeats or goes backwards, which is a replay [audit-verify-replay].

  Red-proofs: the four tests of the same names.

  In addition:
  - A checkpoint must have exactly its six members.
  - `count` must be at least 1.
  - Its signature must be in its one base64url spelling: 86 characters, no padding. A signature with another spelling is `malformed-checkpoint`. Red-proof: "a checkpoint's signature has one spelling, and a checkpoint covers at least one row" [audit-checkpoint-form].
  - The allowlist must be a non-empty array of entries, each with exactly `kid`, `key`, `notBefore` and `notAfter`, no member twice, the key in its one 43-character spelling, and calendar-valid times. Red-proof: "the allowlist is strict …" [audit-allowlist-strict].
  - **Limit:** the window is checked against the time the checkpoint itself signs. A retired key that leaks can backdate checkpoints into its old window. The answer is to remove its allowlist entry, and rotation should keep windows no longer than a key can be kept secret.
- **AU-27** **An unanchored log has its own exit code** (CSR-WO-2017 §1.4). A log with rows that no checkpoint
  covers, whether it has no checkpoint at all or rows past the last one, exits 4 and says `UNANCHORED`, with the
  number of such rows, and its report is not `ok`. So does an empty log with an empty anchor: a store's log always
  holds rows (a run's first is `manifest-loaded`), so two emptied files never read as clean. Precedence: tampering (1) first, then a torn final line (3),
  then unanchored rows (4). So a script that reads only the exit code cannot pass a log no key signed. A live
  log has rows past its last checkpoint between checkpoints (AU-9), so it exits 4 until the next one; a log
  closed cleanly ends on a checkpoint and exits 0. AU-12's limit stands as worded: the unanchored rows are
  unprotected, and this code only says so. Red-proofs, in `verify.test.ts`: "a log with rows and no checkpoint
  exits 4, unanchored" and "rows past the last checkpoint exit 4, unanchored" [audit-verify-unanchored].
- **AU-20** A torn final line is its own kind (`torn-final-line`), distinct from tampering: the file does not end with a newline. A crash mid-write leaves exactly that shape, and tampering in the middle of the file never does, because every earlier line ends with a newline. **Since R5** bytes after the last newline are a torn tail, valid UTF-8 or not: only complete lines are decoded, strictly (`decodeStrict`), so a full disk that cuts a row inside a multi-byte character is `torn-final-line` (exit 3), and the next start refuses it as torn, where before R5 the whole file read as invalid UTF-8 (exit 1). A torn tail that is not valid UTF-8 is never read as a row. Invalid bytes in a complete line are still tampering, and so is a torn row a checkpoint counts. Red-proof: "AU-20 (R5): a log row the disk cut inside a multi-byte character…" and, on Linux, "AU-20 (R5): under a real file-size limit (ulimit -f)…" (`journal.test.ts`); on CI's Linux runner, on a small tmpfs the test fills, "on a small tmpfs the log fills, a row the disk cuts inside a character…" (`tmpfs-real.test.ts`).
  - A final line that parses as a complete line is checked like any other, and is still reported as torn. So removing a final newline never hides a line from the checks, and never turns tampering into exit 3. Red-proof, in `adversarial.test.ts`: "a final newline removed from a complete line never hides it from the checks" [audit-torn-checked].
  - The store refuses to start on a torn log, so the operator must look at it before it grows. Red-proofs: "verify reports a torn final line as its own kind" [audit-verify-torn] and "the store refuses to start on a torn log" [audit-torn-refused].

## Start, fail-closed

- **AU-21** `startNode` refuses to start without its audit configuration. It needs:
  - `AUDIT_LOG` and `AUDIT_ANCHOR`: absolute paths, each a regular file or not yet existing, in an existing directory, with no link on the path, and not the same file;
  - `AUDIT_DIGEST_KEY_FILE` with `AUDIT_DIGEST_KEY_ID`: a regular file with no link, holding at least 32 bytes in base64url;
  - `AUDIT_SIGNING_KEY_FILE` with `AUDIT_SIGNING_KEY_ID`: a regular file with no link, holding a PKCS#8 PEM Ed25519 private key;
  - optionally, `AUDIT_CHECKPOINT_ROWS` (1 to 100000) and `AUDIT_CHECKPOINT_SECONDS` (1 to 86400).

  Each missing or invalid setting refuses start, naming it. Also refused at start:
  - the log or the anchor being the same file as either key file or the manifest;
  - the same id for both keys;
  - a patterned digest key (fewer than 8 distinct byte values);
  - more than one PEM block in the signing key file;
  - an existing log whose last line is not the row its position requires;
  - an anchor whose last line is not a checkpoint. The setting is named and the file's content is never quoted.

  Red-proofs: "start is refused for each missing or invalid AUDIT_* setting" [audit-start-fail-closed], [audit-log-not-a-key], [audit-strong-digest-key].
- **AU-22** The one exception is `AUDIT_STORE=seam-only`, for development. It keeps today's stderr line and writes an `audit-unanchored` row first. It refuses start if any store setting is also set, so a configured store is never silently ignored. Any other `AUDIT_STORE` value refuses start. Red-proof: "seam-only starts with its audit-unanchored row" [audit-seam-only].
- **AU-23** `manifest-loaded` is the first row a start writes to a new log, and it is written only after the manifest parses (CSR-WO-1007b §1.6). A manifest that is read but refused writes `manifest-refused` with the same path and hash instead, and start is refused. On a resumed log it follows `audit-resumed` (AU-25). The start's release row follows `manifest-loaded`: `release-verified`, or `development-mode`, which the store has a checkpoint sign at once (CSR-WO-2019b, release/RULES.md RI-21, RI-47). A start the release check refuses never reads the manifest into the gate, so its first row is `release-refused` instead; one refused after the gate parsed (`keys-shared`, or `file-inside-root` for a file other than the log and the anchor) writes `manifest-loaded`, then `release-refused`. A log or an anchor inside the release root is refused before the store opens, so that refusal's row is the stderr line (release/RULES.md RI-23). Red-proof: "manifest-loaded is the first row of the run" [audit-first-row].
- **AU-24** On start the store checks the anchor's last checkpoint against the log. A log shorter than that checkpoint, or one whose row at `count - 1` does not hash to its `head`, refuses start. So does a checkpoint under the store's own kid whose signature does not verify under its own key. A checkpoint under another kid, from a rotated key, is left to `audit verify` and its allowlist. **After a failed fsync (R5, stated):** the anchor's last line on disk is the last checkpoint. If the line whose fsync failed survived, the next start checks it as any other and goes on from its seq; if it was lost (a crash before the disk kept it), the line before it is the last and the store goes on from that, so its next checkpoint signs the lost line's seq again, over another count. That seq is then signed twice, though the anchor on disk holds it once: a copy of the lost line taken before the crash and the later line disagree, and `verify` reads only the anchor it is given. A log the surviving line does not match still refuses start. Red-proofs: "the store refuses to start on a log behind its last checkpoint" [audit-start-anchor-count, audit-start-anchor-head] and "the store checks its own last checkpoint's signature at start" [audit-start-anchor-signature].
- **AU-25** A store that resumes a log with rows in it writes `audit-resumed` as the run's first row. The row records `fromSeq` and `unanchored`, the number of rows after the last checkpoint that this run adopts and will cover with its next checkpoint (AU-12). Red-proof: "a resumed store records the unanchored rows it adopts" [audit-resumed].

## The journal as the anchor (CSR-WO-3003 §2, the gate's G2)

- **AU-28** **`AUDIT_ANCHOR_SINK=stdout-journal` anchors to the process's own standard output.** `file`, today's
  `AUDIT_ANCHOR`, is the default. Under `stdout-journal`:
  - Each checkpoint is one synchronous write of one line, `clearseal-anchor <checkpoint>`. No spawn and no socket.
    A write that fails throws out of `append`, as a file anchor's does.
  - At start, standard output must be the stream the service manager named in `JOURNAL_STREAM`: a socket, as the
    journal's stream is (R2, by `fstat(1)`'s file type), with the device and inode `JOURNAL_STREAM` gives. A node whose
    output was redirected refuses to start rather than anchor where no journal reads. Before R2 the device and inode
    alone were compared, which admitted a FIFO or a regular file that `JOURNAL_STREAM` was set to name.
  - **Every write is bounded (R1).** A write to a full stream is retried until its budget (5 s for a checkpoint) and
    then throws, which bounds it only on a non-blocking descriptor: a blocking one waits for the reader. At start the
    node opens `process.stdout`, which puts a socket or FIFO on fd 1 in non-blocking mode (measured, Node 24), and
    reads the flags back from `/proc/self/fdinfo/1`. A socket or FIFO still blocking refuses start. Measured: with a
    socket nobody reads, the write blocked past 25 s before; it now throws `EAGAIN` at its budget.
  - **Stated limit:** a journal anchor is never read back, so AU-24's start check is a file anchor's alone.
  - Each run's checkpoints start at `seq` 0, and the run's `audit-resumed` row reports every earlier row as
    unanchored (AU-25). Its next checkpoint covers them.
  - Red-proofs, in `journal.test.ts`:
    - "each checkpoint is one write of one prefixed line, and nothing else goes to the anchor"
    - "a write that fails throws out of append…"
    - "at start, standard output must be the stream JOURNAL_STREAM names…"
    - "a journal-anchored store opens with no anchor file…"
    - "AU-28 (R1): a journal that stops reading fails an anchor write at its budget, and the write never blocks"
    - "AU-28 (R1): at start, a socket or FIFO on standard output still blocking, or whose flags cannot be read,
      refuses…"
    - "AU-28 (R2): standard output must be a socket: a FIFO or a regular file whose device and inode JOURNAL_STREAM
      names is refused, by fstat"
- **AU-29** **The row mirror is best effort, and counted.** With `AUDIT_JOURNAL_MIRROR=on`, each row is mirrored to
  standard output as `clearseal-row <row>`, after the log write:
  - The rows one append wrote are read back from the log, so the mirror is the log's own bytes.
  - A mirror that fails never throws and never changes `append`'s outcome.
  - Failures are counted. The count is an `audit-mirror-failed {count}` row, written before the next row, at most
    once a minute while failures continue, and at close.
  - **Why a row and not the health route:** the row is chained and signed by the next checkpoint, so it is evidence
    `audit verify` reads. The route resets with the process and answers unauthenticated.
  - **Stated limit:** journald splits a line longer than its `LineMax` (48 KiB by default), so a very long row's
    mirror is split. The mirror is for reading, not evidence; the log is the evidence.
  - Red-proofs:
    - "each row is mirrored after its log write…"
    - "a failed mirror never throws and leaves append's result unchanged; the count is the next row, chained and signed"
- **AU-30** **The settings refuse rather than ignore.** Each of these refuses start:
  - `AUDIT_ANCHOR` set beside `stdout-journal`;
  - the mirror without the journal anchor;
  - either setting under `AUDIT_STORE=seam-only`;
  - any value but those named.

  Red-proofs:
  - "stdout-journal needs no AUDIT_ANCHOR, refuses one set beside it, and the mirror is on or off"
  - "the file anchor is the default and still needs AUDIT_ANCHOR…"
- **AU-31** **`audit verify --anchor-journal <export>` reads the anchor as the journal exports it:**
  `journalctl _SYSTEMD_UNIT=<unit>.service --output=cat --no-pager > anchor-export.txt`.
  - Only lines that begin with the anchor prefix are checkpoints. Mirrored rows and anything else the process
    printed are ignored. **Since R6** that holds whatever their bytes: the export is split into lines on its bytes and
    only the anchor lines are decoded, strictly, so an anchor line that is not UTF-8 is a malformed checkpoint and a
    cut last one is torn. Before R6 the export was decoded whole, so one byte that was not UTF-8 in any other line
    failed the verify (exit 1) with no checkpoint read. Red-proof: "AU-31 (R6): a line that is not UTF-8 and not an
    anchor line is ignored…".
  - The checkpoints are cut into runs of consecutive `seq`. Each run is checked by the anchor pass `verifyAudit` uses
    (form, key, window, signature, head, truncation), so journal mode adds no second copy of those checks.
  - **The work is linear in the log and the export together (R1).** The log is read and checked once
    (`checkLog`); each run's checkpoints are checked against that one reading (`checkAnchor`), at the cost of one row
    hash and one signature check per well-formed checkpoint. A junk line costs one line and is reported
    (`malformed-checkpoint`), never accepted. Before R1 each run re-read the whole log, so a line of junk cost a
    reading of the log. Measured on a 20,000-row log (checkpoints every 50 rows) on the build host: before R1, about
    120 ms per junk line (24.6 s for 200); after, about 180 ms whatever the junk (0, 200 or 2,000 lines).
  - Across the export, the signed `count` must grow strictly. A count that does not is `checkpoint-replayed`
    (tampering), so an exact duplicate of a genuine line is refused too: the node never writes one.
  - The exporting user needs no new trust. `_SYSTEMD_UNIT` is set by the journal, not by the writer, and every
    checkpoint is verified against the allowlist, as a file anchor's is.
  - Red-proofs:
    - "a clean chain over two runs verifies clean…"
    - "a truncated log is tampering…"
    - "a duplicated, a reordered and a forged checkpoint line are tampering…"
    - "npm run audit -- verify --anchor-journal reads the export…"
    - "AU-31 (R1): an export of hundreds of junk runs, at its end or between genuine checkpoints, reads and checks the
      log once, and every junk line is reported"
- **AU-32** **A dropped checkpoint widens AU-12's window, and says so.** It exits 4 when nothing else is found. It is
  `checkpoint-dropped` where:
  - a run of the export starts at a `seq` other than 0, or a `seq` skips; the report names the counts between which
    rows were anchored only by the later checkpoint;
  - **(R1)** a later run of the node begins in the log (its `audit-resumed` row) and no checkpoint in the export covers
    exactly the rows before that row. A run that closed wrote that checkpoint, so its absence means the run's closing
    checkpoints were dropped, or the whole run's were, or the node stopped without closing: a crash reads the same,
    and is reported the same. A run start past every checkpoint is not reported here: its rows are unanchored, and
    counted.

  **Stated limits:**
  - A log cut back to the end of a run, together with every checkpoint of the runs after it, reads as a node that
    never ran them. The journal is the evidence of those runs, not the log: the export is taken from the journal, which
    the log's writer cannot edit.
  - A log begun under the file anchor and continued under the journal reads its earlier runs' starts as
    `checkpoint-dropped` (exit 4): their checkpoints are in the anchor file, not the journal.
  - Code running in the node's process can write to its standard output. Lines it forges fail their signatures and
    read as tampering, and so a false alarm is possible. **Re-read for CSR-WO-3004:** still open, by design. An
    edition reaches neither `process` nor the console's streams (node/RULES.md NODE-2, NODE-3), but it may print
    through the console, which writes to standard output; the anchor's own writes go through a write read at load. A
    forged line is never an accepted checkpoint. Code the operator loads with the node could equally write to a file
    anchor.
  - **A known exception (FEEDBACK F35).** A later run's first checkpoint dropped from the export reads clean (exit 0),
    not `checkpoint-dropped`, when its checkpoint carries on without a gap from the earlier run's last. The next checkpoint covers the
    dropped one's rows, so no row goes unanchored and nothing is hidden; only the notice that AU-12's window widened
    (exit 4) is lost. Stated, not fixed: a backlog item.

  Red-proofs: "a dropped checkpoint is checkpoint-dropped, exit 4: AU-12's window widened, not tampering", "AU-32 (R1): a
  run's closing checkpoints, or a whole middle run's, missing from the export is checkpoint-dropped at the next run's
  start, exit 4; three clean runs stay exit 0".
  On the CI runner, through a real unit and the real journal: "two runs anchor to the journal; the export verifies
  clean, a dropped checkpoint is exit 4, a truncation exit 1" (`test/containment/systemd-real.test.ts`).
- **AU-33** **A run anchors only rows it has recorded adopting (R2).** A run of a store that already holds rows writes
  its `audit-resumed` row before its first row of its own (AU-25). Until then it signs no checkpoint, at close or on
  its timer. So a run that opens the store and closes before its first row signs nothing. Under the journal anchor,
  where each run starts at `seq` 0 knowing no earlier checkpoint, such a run's close would otherwise sign the last
  run's count again, and verify rightly reads that as `checkpoint-replayed` (exit 1). Under the file anchor, the
  same rule stops an empty run from signing rows that a crashed run left unanchored without first recording that it
  adopted them. Those rows stay unanchored, and are counted, until a run writes its `audit-resumed` row. A replayed
  checkpoint is still tampering. **Since R3** the adoption counts as recorded only once its row is written: a run whose
  `audit-resumed` write fails (a full disk, whether it refuses the row or takes only part of it) signs nothing either: a row counts as written only when all of it is (a short write was found by the R3 adversarial pass, also on a878f5e). A write that refused the row outright leaves the run able to try the adoption row again with its next row; one that took part of it ends the run's writing (AU-3). Before
  R3 such a run signed at close: under the journal anchor a replay, which every later `audit verify` read as tampering
  (exit 1) on an honest sequence; under the file anchor, rows of a crashed run it never recorded adopting.
  Red-proofs: "AU-33 (R2): a run that opens the store and closes before its first row signs nothing; one such run, or
  two in a row, between runs with rows verifies clean, and a replayed checkpoint is still tampering", "AU-33 (R3): a run
  whose first write fails (ENOSPC) signs nothing at close…", "AU-33, AU-3 (R3): a run whose first row the disk takes only part of (a short write, then an error) signs nothing at close, writes nothing after the torn row, and the next start refuses the log" (`test/audit/journal.test.ts`).
