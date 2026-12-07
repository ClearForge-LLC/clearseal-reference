# Approval: a grant bound to one call, redeemed once, decided on a channel the caller cannot reach (CSR-WO-2001)

A tool whose pinned tag is `elevated` runs only after a **different principal** has approved **this exact
call**: this caller, this tool, these arguments, once, before an expiry. The decision is made on a
separate listener the calling principal cannot reach, so a prompt-injected model can ask for approval but
never give it (architecture §7.1 *A prompt-injected model*). The call does not hold open: it answers
*approval pending* with a request id, and the caller re-invokes after the decision (**grant, then
reinvoke**, architecture §5 *Approval mechanism*), with an optional bounded wait.

It is not the in-call (MRTR) tier (`-2001a`, deferred) and not caller entitlement (P6). Windows (`-2003`)
are `ceiling/RULES.md`'s: when a window policy is loaded, the gate asks the window book first, and a call
no open window covers takes this file's path unchanged.

## The standard, at the pinned edition (`66b640d`), §3

| Sentence | Rules |
|---|---|
| *"Rule-of-Two: `untrusted_input_facing` AND (`state_change` \| `arbitrary_exec`) ⇒ a human-in-loop obligation, discharged by an elevated human confirmation **or** by demonstrable containment."* | APR-6: an approval that discharges CAP-2 or CAP-3 is decided only by a human, through the confirm-URL. (The architect's ruling on the WO's flag-and-stop, 2026-09-28: the standard wins; the delegated approver decides only approvals no Rule-of-Two obligation depends on.) |
| *"`elevated` is pinned because the human-confirmation gate reads it: an allowlist held outside the manifest is authority the pinning system does not know exists."* | APR-1: whether a tool needs approval is read from its pinned `elevated`, and APR-6's test from its pinned class, flag and domain; nothing outside the manifest decides it. |
| *"Human-in-loop rides standard rails. An elevated-confirmation tier for catastrophic operations targets the spec's Multi-Round-Trip Requests / Tasks extension rather than a bespoke round-trip."* | Deferred by the architect to `-2001a` (the in-call tier), with a named trigger; this WO builds the out-of-band grant the architecture ruled for `-2001`. |

## Rules

One rule per line, each with its red-proof (`test/approval/`) and a control-deletion row.

| Rule | Statement | Red-proof |
|---|---|---|
| APR-1 | A call to a tool whose pinned tag is `elevated`, with no valid grant, never enters its handler: it answers *approval pending* with a request id and a retry hint. | no grant → pending, and a handler that records every entry recorded none |
| APR-2 | A grant redeems only for the principal that requested it, the same tool and the same exact call (the canonical digest of its arguments, and on the modern era any input responses and request state: review M1), before its expiry. Each mismatch is refused by name: `wrong-principal`, `wrong-tool`, `wrong-arguments`, `expired`, `unknown`; none consumes the grant. | each mismatch refused by name, and the grant still redeems for the right call |
| APR-3 | A grant is consumed by its first redemption; a second answers `used`. | approved, re-invoked → runs once; again → `used` |
| APR-4 | A decline is terminal: a declined request can never later be approved (`-0101` B1). | declined, then approved → the approval refused; the call answers `declined` |
| APR-5 | The approver is never the requester: a decision whose approver equals the requesting principal is refused and audited (`self-approval`), on both paths (`-0101` C1). | the human approver's principal as requester, and a delegated token whose `sub` is the requester → each refused, one row each |
| APR-6 | **Deny by default** (CSR-WO-2001b, red-team M5). An approval for a tool whose pinned tag carries a Rule-of-Two obligation (CAP-2 or CAP-3), **whatever its containment domain**, is decided only through the human confirm-URL; a delegated decision on one is refused and audited (`human-required`). A delegated approver decides approvals required by CAP-7 alone, and one more case: a tool the operator lists in `APPROVAL_DELEGATE_CONTAINED` as `<name>@<tool_hash>`. At start each entry must name an admitted tool **by its exact pinned `tool_hash`** (which covers its `containment_domain`, so editing the domain or anything else voids the listing) that is `elevated`, `untrusted_input_facing`, `state_change` and pins a non-empty domain; any other entry, a duplicate or a malformed value refuses start, naming it. No entry can name a CAP-3 or `arbitrary_exec` tool (N7). **An elevated `arbitrary_exec` tool is decided by a human only, untrusted-facing or not** (the architect's ruling of 2026-11-30, amending the 2026-09-28 ruling for the exec class only, under deny by default): the most dangerous class never gets a delegated approval, even where it carries no Rule-of-Two obligation (a trusted exec tool, possible only with `EXEC_TOOLS_FORBIDDEN=false`). Each listed tool writes one `approval-delegation-contained` row at start (tool, hash, domain). **The listing is the operator's statement that the tool's cage holds it to its domain.** The core's `RecordingCage` is cooperative: it records reach, it does not prevent it. An edition with an OS-level cage must pass the reach harness (`containment/RULES.md`). The core checks that the listed tool is the pinned one; it cannot check that a domain is narrow. | a delegated approval of an untrusted `arbitrary_exec` tool → refused, one row; the same through the confirm-URL → granted; a trusted elevated `arbitrary_exec` tool → a delegate refused `human-required`, the confirm-URL decides; a contained untrusted `state_change` tool with no listing → `human-required`; listed by its hash → the delegate's decision stands; a stale hash, an unknown or case-variant name, a tool that is not elevated, not untrusted-facing, not `state_change`, uncontained, or `arbitrary_exec` → start refused, each named |
| APR-7 | The approval routes are served on the approval listener only: the main listener serves none, and the approval listener refuses to start on the main listener's address and port. | every approval path on the main listener → 404; the same address and port → start refused |
| APR-8 | Confirm-URL: the link alone does not decide, and says less (CSR-WO-2012 L9): its `GET` describes the request with the arguments' canonical digest and byte size only, and the whole call (the arguments, any input responses) comes back only to a `POST` with the link's code and `"decision": "show"`, which decides nothing and spends nothing, a wrong code counting as for a decision; a decision needs the link and the code. A wrong code is refused, and after 5 wrong codes the link is burned; a second use and an expired link are refused. | wrong code, second use, expired link, burned link → each refused |
| APR-9 | A delegated approver presents a bearer the core's verifier accepts for the approval audience, which must differ from the node's (start refused if equal); its `sub` is the approver. A token for any other audience, the node's own included, is refused. | a token for the node's audience → 401; `APPROVAL_AUDIENCE` equal to `AUTH_AUDIENCE` → start refused |
| APR-10 | The link and the code go to the notifier only: never into an audit row, never into a response to the caller, never into the listener's own responses. | a canary over every flow: no issued link token or code in any row or response |
| APR-11 | **The limit a caller meets is its own live allowance** (CSR-WO-2001b, red-team M4). A record is *live* while it is pending, or approved and not yet redeemed or expired; declined, expired and redeemed records are *finished*. A principal holds at most `maxPendingPerPrincipal` live records; one more is refused (`too-many`) and not notified. Approved-unredeemed counts; once a record finishes its place is free. A repeat of a pending request (same principal, tool and arguments) reuses it and is not notified again. | the allowance's worth notified, the next refused unnotified; approved-unredeemed counts; a redeemed one frees a place; another principal is never held by it; a repeat notifies nothing |
| APR-12 | State is bounded and expires, and **finished records never block anyone** (CSR-WO-2001b). A pending request expires after the request lifetime, a grant after the grant lifetime, and a record moves from live to finished the moment it ends (decided, redeemed or expired). Finished records are kept only so a replayed link still writes a row naming its request (APR-15), on a bound of their own: at most `maxFinished` (`APPROVAL_MAX_FINISHED`), the oldest finished dropped first, and in any case dropped once neither request nor grant can matter; a dropped one's link answers `unknown`. Only finished records are ever dropped: a live one never makes room. **The live-record bound**, `maxPending` (`APPROVAL_MAX_PENDING`, its name kept), is a memory backstop that counts live records only; reaching it is refused as `capacity`, not `too-many`, with one `approval-refused` row per burst and an `approval-capacity-burst` row with the count when a request next opens. With the defaults (3 per principal, 1,000 live) it takes 334 principals each at its full allowance at once: no single principal and no decided history can reach it. The table never holds more than `maxPending` live and `maxFinished` finished records. One principal's history can shorten another's finished retention (2,000 of its decisions can push another's declined record out, whose link then answers `unknown`); that refuses no one, since finished records block nothing (CSR-WO-2012, `-2001b` finding 3). | 1,000 decisions by one principal, each declined or expired, then another principal's request → accepted; past the finished bound the oldest goes and its link is `unknown`, a live one stays; the live bound → `capacity`, one row a burst; a pending request past its lifetime → `expired`, one row; the table never exceeds its cap |
| APR-13 | With a bounded wait set, the first call waits up to that long for a decision: approved inside it, the call runs in one round; otherwise it answers pending at the limit. The wait is capped below the handler timeout. | a decision inside the wait → one call runs; none → pending after the wait |
| APR-14 | Fail closed without a backend: the registry refuses an `elevated` tool unless an approval backend is configured in the settings snapshot; the transport refuses to start when a registered tool needs approval and it was given no backend, and takes only a genuine, frozen `ApprovalService` (review L1); dispatch refuses such a call without one. | no backend → refused at construction, as before `-2001`; a registry that says configured with no backend → start refused; an object that merely has a gate → start refused |
| APR-15 | Every step is audited: requested, notified, approved, declined, redeemed (with its approver, `-0101` B2), expired, and every refusal by kind, with the principal, the approver, the tool, the keyed argument digest and the request id; never a link, a code or an argument value. | each event written with those fields |
| APR-16 | The webhook URL is `https` (an `http` one refuses start: the check is where the URL is configured, `approvalFromEnv`; a direct caller constructing `WebhookNotifier` is trusted with its URL, review L2); the notifier verifies TLS, explicitly on the request (`rejectUnauthorized: true`, so `NODE_TLS_REJECT_UNAUTHORIZED=0` cannot turn it off; CSR-WO-2012 L9), and follows no redirect. | an `http` URL → start refused; a redirect → not followed; an unverifiable certificate → refused |
| APR-17 | An approver sees the whole call or decides nothing: a call whose serialized form exceeds 16 KiB is refused approval (`too-large`), never shown cut (review M2). | a 17 KB call → refused, nobody notified; a 15 KB call → pending |


### The red-team amendment (gate ruling 2026-09-29)

An external red team's pass over this build found three Medium, three Low and one Info. Each is fixed by
a rule below, with its red-proof and a control-deletion row. Two of them amend a rule above: APR-24
changes what APR-2's `wrong-principal` tells the caller, and APR-21 widens APR-5's comparison.

| Rule | Statement | Red-proof |
|---|---|---|
| APR-18 | The approver's view shows every invisible or control code point as a visible `\u{XXXX}` escape: C0, DEL and C1 controls, format characters (the bidi controls U+202A–202E, U+2066–2069, U+200E/F and U+061C, the zero-width U+200B–200D, U+2060 and U+FEFF, and the tag characters), line and paragraph separators, lone surrogates, and every other default-ignorable code point. Applied to the tool, the requester and the call on the approval listener. One helper, `approval/visible.ts` (red team M1). | a call carrying each class → shown escaped on the listener, none raw in the response bytes; plain text unchanged |
| APR-19 | The notifiers put every caller-influenced field (the requester and the tool) through the same helper, in the stderr line and in the webhook body, so a requester cannot forge a line with a newline, a carriage return or an escape sequence (red team M3). | a requester carrying `\n`, `\r` and ESC → one stderr line, escaped; the webhook body escaped |
| APR-20 | The bounded wait is capped: at most `maxWaitingPerPrincipal` calls per principal (default 1) and `maxWaiting` in all (default 8, a quarter of the default in-flight cap of 32) wait at once. A call over either cap answers pending at once, never `503`. The transport refuses to start with a wait set when `maxWaiting` exceeds half its in-flight cap (red team M2). | one principal fires 40 calls and many principals one each → at most one and eight wait; another principal's `read_only` call is served |
| APR-21 | APR-5's comparison is on identities, not bytes: approver and requester are compared after removing default-ignorable code points and white space, NFKC, and a Unicode case fold; equal after that is refused as `self-approval`. It only widens a refusal, so matching too much is the safe direction (red team L1). | `Dave`/`dave`, a trailing space, an inserted zero-width space, fullwidth letters → each refused, on both paths |
| APR-22 | The approval listener is rate limited per remote address, by the core's own limiter on its own settings; over the budget a request answers `429` with `Retry-After` and does no other work. Refusals that nothing is behind (a bearer the verifier rejects; a link that names no request) are audited as one `approval-unauthenticated-burst` row per 60-second window, with the count (the tripwire's shape), not one row each. A link that names a request but is used, burned or expired is a real link replayed or leaked, and keeps its own row naming the request, the tool and the kind (APR-15) (red team L2). | 10,000 junk requests → bounded rows and a bounded table; an approver from another address is served; a replayed link → its own row |
| APR-23 | APR-7's same-address check compares hosts case-insensitively and by what they resolve to: `localhost`, `127.0.0.1`, `::1` and `::ffff:127.0.0.1` are compared as addresses, and a wildcard (`0.0.0.0`, `::`) overlaps every address, so the approval listener cannot start on any address the main listener already serves on its port (red team L3). | `LOCALHOST`, `localhost`, `::ffff:127.0.0.1` and `0.0.0.0` against a main listener on `127.0.0.1`, and `127.0.0.1` against a main on `::` → each refused before binding |
| APR-24 | A request id held by another principal answers the caller `unknown`, exactly as an id that does not exist, so an id's existence is never confirmed to a principal that did not request it; the audit row keeps `wrong-principal` (red team Info; amends APR-2 for the caller only). | another principal's id → `unknown`, the row says `wrong-principal`, and the grant still redeems for its requester |

### The architect's ruling on the listener's rate limit (2026-09-30)

These rules refine APR-22 and APR-18. APR-26 replaces APR-22's "over the budget, 429 and no other
work" for a request that carries a credential.

| Rule | Statement | Red-proof |
|---|---|---|
| APR-25 | The address a request is attributed to is its socket peer, unless the operator names trusted proxies (`APPROVAL_TRUSTED_PROXIES`: exact addresses or CIDRs, default none). A peer in that list is attributed to the rightmost `X-Forwarded-For` entry that is not itself in the list. If there is no such entry, or the header is missing or malformed, the request is attributed to the peer: the shared budget, never a spoofed one. `X-Forwarded-For` from a peer not in the list is ignored entirely. The list is validated in the snapshot (R1). | a spoofed header from an untrusted peer is ignored; a trusted peer with a client chain is keyed on the right entry; client-supplied left entries are ignored; a malformed header falls back to the peer |
| APR-26 | A valid approver is never throttled by an address. The address budget is charged only for requests that do not authenticate: a rejected bearer, a link that is unknown, used, burned or expired, a wrong code, or anything else that fails. A request whose credential verifies is charged to that approver's own budget, and is served even when its address budget is empty. The delegated approver's budget is kept by its `sub`. The confirm-URL's budget is kept per request, because a live link is a credential for its own request only, so a leaked link can spend nothing but its own request's budget. So with the address budget empty, a request that presents a credential (a bearer, or a link) is still checked: valid → served; invalid → 429. A request with no credential is 429 at once. With the address budget empty, a link that was never issued is refused on a table lookup, and a spent one without a row: both are counted into APR-22's burst row (R2). | an attacker on the approver's address empties the budget; the delegated approver and a confirm-URL human then each decide; the attacker's next request is still 429; a spent link hammered with the budget empty writes no row; a leaked link's reads never stop another request's human |
| APR-27 | APR-8's cap holds under APR-26. A confirm-URL link burns after 5 wrong codes, and the burn is a terminal, audited event: an `approval-decision-refused` row with kind `link-burned` and the request id, never a code. The request stays pending until it expires, and no new link is issued: it fails closed. Because APR-26 checks a credential even with the address budget empty, this cap, not the budget, is what bounds code guessing (R3). | 5 wrong codes, the last with the address budget empty, burn the link in one row; a 6th try with the right code is refused; the request is still pending |
| APR-28 | An IPv6 address is keyed by its /64 prefix, an IPv4 address by the whole address, and an IPv4-mapped IPv6 address as IPv4. One network cannot fill the table, or escape its budget, by rotating addresses within its /64 (R4). | 10,000 addresses from one /64 share one budget and one table entry |
| APR-29 | The escape helper also shows a literal backslash as `\u{005C}`, so every `\u{` in the approver's view or a notifier line is an escape the helper produced, never text the caller supplied (R5; amends APR-18). Its look-alikes are escaped too: U+FF3C, U+FE68, U+2216, U+29F5, U+29F9 and U+2572 (CSR-WO-2013 adversarial 8). | a name containing the literal text `\u{202E}` is shown as `\u{005C}u{202E}` |

### Carried from the red team into CSR-WO-2003 (§1.6)

| Rule | Statement | Red-proof |
|---|---|---|
| APR-30 | The webhook notifier refuses a link-local, cloud-metadata, loopback, private, shared, reserved, site-local or multicast address, in every spelling (IPv4-mapped, IPv4-compatible and IPv4-translated forms; NAT64, local-use NAT64, 6to4 and Teredo prefixes), unless the operator sets `APPROVAL_WEBHOOK_ALLOW_PRIVATE=true`: with the webhook notifier configured, a URL whose host is such a literal refuses start, and a name is resolved at each delivery and refused (`private-address`) if any address it resolves to is one. A direct caller constructing `WebhookNotifier` is trusted with its URL, as APR-16 says. | each range refused, a public address not; a name resolving to the metadata address → nothing sent; a node's webhook to `localhost` → `approval-notify-failed`, `private-address` |
| APR-31 | A failed notification is tried once more after a backoff (2 s), then audited as failed and left to expire; a delivered one writes one `approval-notified` row. | one failure → notified on the retry; two → one failed row after two attempts |

### Carried from the teaching edition's red team into CSR-WO-2013 (§1.3, `-2005` F6)

| Rule | Statement | Red-proof |
|---|---|---|
| APR-32 | The approver's view also shows these as a visible `\u{XXXX}` escape, everywhere: **the blank look-alikes**, every space separator (`Zs`) except U+0020, U+2800 BRAILLE PATTERN BLANK, and U+FFFC OBJECT REPLACEMENT CHARACTER, which the common monospace face draws blank (CSR-WO-2013 §0 Q3, measured); **private-use and unassigned code points** (`Co`, `Cn`), which a font draws blank or as a box; **the compatibility forms of a letter or digit**, any `L` or `N` that NFKC normalisation changes, such as mathematical, fullwidth and letterlike letters, whose script is often Common (`-2013` adversarial 2). And **the letters a word borrows from another script**: a word is a run of letters, marks and digits with any code point this helper escapes between them, so neither a combining mark nor an invisible, blank or unassigned code point splits it. It is mixed when no one script (by `Script_Extensions`, ignoring Common and Inherited) is shared by all of its code points that have one. In a mixed word, every code point outside the word's majority script is escaped, and when two or more scripts tie, every one outside Latin is. The same helper, `approval/visible.ts`, on every path APR-18 and APR-19 name. Plain ASCII text is unchanged. **Since CSR-WO-2013a:** an ASCII digit counts as Latin in a word's tally and is never marked itself, so `1`, U+041E, `0` and U+0430, `1` mark the Cyrillic letter, and a Cyrillic word ending in a digit marks nothing (R4). Scripts are compared by UTS #39 §5.1's augmented sets (D2, ruled): Han counts with Hiragana and Katakana (Jpan), with Hangul (Kore) and with Bopomofo (Hanb), so a Japanese word that mixes Han and kana, or a Korean one that mixes Hangul and Han, is shown as written, and a Latin letter inside either is still marked. Tied scripts held by exactly the same code points (Han and its sets) count as one. **Stated limits:** a word written wholly in one non-Latin script that looks Latin (a whole-script confusable, such as Cyrillic `сер`, U+0441 U+0435 U+0440) is not marked, and neither is a single foreign letter alone in its own word (`rm -`, U+0441). UTS #39's confusable skeletons are the fuller answer, and this rule does not attempt them. **Stated cost (R4):** Han beside digits is marked when the digits outnumber it, as in a date (`2025`, U+5E74, `12`, U+6708 marks both Han letters). | each blank, private-use, unassigned and compatibility case and each mixed case escaped by the helper, including a word joined by an escaped blank; on the listener, by link and to a delegated approver, none raw; in the book's view, the stderr line and the webhook body; plain ASCII byte for byte unchanged (`test/approval/view.test.ts`) |

### The external red team's findings on PR #122, CSR-WO-2013a (R1–R3)

| Rule | Statement | Red-proof |
|---|---|---|
| APR-33 | **Nothing right-to-left is shown raw** (R1; amends APR-18). The approver's view shows every code point whose bidi class is R, AL or AN, and every code point in a block whose default bidi class is R or AL, as a visible `\u{XXXX}` escape, wherever it stands: alone, in a word, or in a field of right-to-left text only. One such code point makes the Unicode Bidirectional Algorithm (UAX #9) reorder the digits and punctuation around it (`pay`, U+05D0, `100 - 200` is drawn as `pay 200 - 100`), across field boundaries in a JSON line, and the listener's view is JSON, which no style sheet can hold. With none left raw, every code point of a line gets one level, so each path is drawn in logical order. The blocks are included because a renderer on an older Unicode draws a newly assigned code point with its block's default (U+FBC3, class ON in Unicode 17, is AL to a Unicode 16 renderer). The table is data from the Unicode Character Database 17.0.0, named in `visible.ts`. **Stated cost:** all Hebrew, Arabic and other right-to-left text is shown as escapes. | the red team's case, Arabic-Indic digits and a Hebrew word alone escaped by the helper; every code point in the ranges escaped; on the listener by link and to a delegated approver, in the stderr line (a call and a window) and in the webhook body, no right-to-left code point raw (`test/approval/view.test.ts`). Measured with GNU FriBidi 1.0.16 (FEEDBACK): every path's output in logical order |
| APR-34 | **Look-alikes of JSON's structure and of the backslash are escaped** (R2, R3; amends APR-29 and APR-32). Every code point that compatibility normalisation (NFKC) changes is escaped if it is a letter, digit, punctuation mark or symbol (`L`, `N`, `P`, `S`). So is every look-alike of `"` `:` `,` `{` `}` `[` `]` `/` and of the backslash in UTS #39 `confusables.txt` 18.0.0, a fixed list in `visible.ts` with its version named, never fetched, with U+2024, U+20E5, U+1F67C and U+1F67D, which the work order names. A punctuation mark or symbol in the list is escaped wherever it stands. A letter or mark in it is escaped unless another code point of its word shares one of its scripts, so Katakana U+30CE alone between quotes is escaped and inside a Japanese word is not. **Since CSR-WO-2013b (item 1):** every non-ASCII opening, closing and quotation mark (`Ps`, `Pe`, `Pi`, `Pf`) is escaped wherever it stands, listed or not. **Stated cost:** typographic quotes in prose (U+201C, U+201D, U+2018, U+2019), ordinary CJK brackets (U+300C, U+300D and the like) and fullwidth punctuation (U+FF0C, U+FF1A) are shown as escapes. | each look-alike the work order names, and fullwidth `!`, `+`, `$`, `@`, U+2025, U+FE52 and U+2122, escaped; a forged second key shown with every forged mark escaped; U+30CE, U+0903 and U+4E36 escaped alone and shown as written in a word of their script. Every non-ASCII `Ps`, `Pe`, `Pi` and `Pf` code point this Node knows escaped (`test/approval/view.test.ts`) |

The four checks the red team did not run are tests (`test/ceiling/hardening.test.ts`, `windows.test.ts`): a
request state swapped on a live node answers `wrong-arguments`; a wall-clock jump of a day either way, or
ten years, extends no grant and no window; 1,000 pending 16 KB requests hold about 16 MB and 10,000
refusals past the cap retain nothing. The timing of the code comparison is recorded, not tested:
`timingSafeEqual` over equal-length buffers, and a code's length is public (8). A timing test cannot tell
an 8-byte comparison's branches apart in JavaScript, so it would pass with the control deleted.

**The guard's address is the one connected to (APR-30, CSR-WO-2012 L12).** The guard resolves the name,
checks every address, and the delivery then connects to the first checked address through a fixed
`lookup`, the name kept in TLS SNI and `Host`: nothing resolves the name a second time, so a resolver that
answers differently on a second query (DNS rebinding) is never asked one.

## Choices, and why

**Pending is a tool result with `isError: true`, not a JSON-RPC error.** The model that made the call must
see it and act on it (tell the user, re-invoke later); MCP carries a tool's own failure in the result so
the model sees it, and a JSON-RPC error is a protocol failure a client may not show the model. It also
keeps one shape in both eras (the legacy era turns JSON-RPC errors into `200` anyway). The machine-readable
part is in the result's `_meta["clearseal/approval"]` (`status`, `requestId`, `retryAfterS`), so a
tool's `structuredContent` and output schema are untouched. Every approval refusal (`declined`, `used`,
`wrong-arguments` and the rest) uses the same shape, naming its kind.

**The request id travels in `_meta["clearseal/approval"]` on the re-invocation, never in the
arguments**, whose schema is pinned.

**The binding digest is the core's canonical argument digest** (`argumentsDigest`, SHA-256 of the
canonical JSON, the one MRTR's request state binds to). The audit rows carry the store's **keyed** digest
instead, as the `tool-call` row does, since an unkeyed digest of a short argument can be guessed.

**The confirm-URL's approver is an operator-configured principal** (`APPROVAL_HUMAN_APPROVER`): the
person holding the notifier's channel. APR-5 compares it with the requester, as it compares a delegated
token's `sub`.

**The operator's obligation (review L6).** APR-6 holds only if the notifier's channel reaches a person:
the link and the code decide as a human, whoever holds them. A notification says when only a human may
decide; an operator must not point the webhook at an agent, the delegated approver included.

**No console backend.** Architecture §5 as amended 2026-09-28: a service has no console. The backends
are the approval-listener backend and a deterministic test backend.

## Settings and defaults (read in the snapshot, `node/settings.ts`)

| Variable | Default | Why |
|---|---|---|
| `APPROVAL_BACKEND` | `none` | Fail closed: no `elevated` tool is served until the operator configures one (`listener`). |
| `APPROVAL_LISTENER_HOST` | `127.0.0.1` | Loopback keeps the listener off the network by default. It is not what separates the channels: the main listener defaults to loopback too, so callers may come from there. The separation is the link and code only the notifier holds, and a delegated token for an audience the node never accepts (review L4). |
| `APPROVAL_LISTENER_PORT` | `3031` | Beside the teaching edition's default (3030); any port but the main listener's. |
| `APPROVAL_PUBLIC_URL` | the listener's own `http://host:port` | The base of the link a notifier delivers; set it when the listener sits behind a proxy. |
| `APPROVAL_AUDIENCE` | unset: no delegated approvers | A delegated approver needs its own audience; without one only the confirm-URL decides. |
| `APPROVAL_HUMAN_APPROVER` | `operator` | The principal recorded for a confirm-URL decision. Left at its default, every link decision is attributed to that one fixed name, whoever held the link and code; start writes one `approval-approver-default` row saying so (CSR-WO-2012 L8). Authenticating the person on the confirm-URL is P6. |
| `APPROVAL_REQUEST_TTL_SECONDS` | 600 | Ten minutes for a person to see a notification and act; the MRTR state's lifetime. |
| `APPROVAL_GRANT_TTL_SECONDS` | 300 | Five minutes to re-invoke after an approval: a grant is not a standing permission. |
| `APPROVAL_WAIT_SECONDS` | 0 | No call holds open unless the operator asks (architecture §5); at most 25, below the 30 s handler timeout. |
| `APPROVAL_NOTIFIER` | `stderr` | Development; `webhook` for a deployment. |
| `APPROVAL_WEBHOOK_URL` | unset | Required, `https`, when the notifier is `webhook`. |
| `APPROVAL_MAX_PENDING` | 1,000 | APR-12: the live-record bound, a memory backstop on live records only, refused as `capacity`; a request is a few hundred bytes. At 3 per principal, 334 principals at their full allowance reach it. |
| `APPROVAL_MAX_PENDING_PER_PRINCIPAL` | 3 | APR-11: a principal's live allowance (pending plus approved-unredeemed), the limit a caller meets. An injected model can have three questions in front of the approver, not three hundred. |
| `APPROVAL_MAX_FINISHED` | 1,000 | APR-12: finished records kept so a replayed link still writes a row naming its request (APR-15), the oldest finished dropped first. They block no one; the bound only caps their memory (about the size of the live table at its default). 1 to 100,000. |
| `APPROVAL_DELEGATE_CONTAINED` | unset: none | APR-6: the tools, as `<name>@<tool_hash>` separated by commas, whose Rule-of-Two approvals a delegated approver may decide because the operator states their cage holds them to their pinned domain. Deny by default; each entry is checked against the admission at start. |
| `APPROVAL_MAX_WAITING_PER_PRINCIPAL` | 1 | APR-20: one principal holds at most one in-flight slot in a wait; its other calls answer pending at once. |
| `APPROVAL_MAX_WAITING` | 8 | APR-20: a quarter of the default in-flight cap (32), so waiting calls can never take the slots other calls need; at most half the cap, or start is refused. |
| `APPROVAL_LISTENER_RATE_BURST` | 60 | APR-22: a person reading and deciding makes a handful of requests; sixty at once is far more than any approver needs. |
| `APPROVAL_LISTENER_RATE_REFILL_PER_MINUTE` | 60 | APR-22: one a second, sustained. |
| `APPROVAL_LISTENER_RATE_MAX_ADDRESSES` | 10,000 | APR-22: bounds the limiter's table, as `RATE_LIMIT_MAX_PRINCIPALS` does the main listener's. |
| `APPROVAL_WEBHOOK_ALLOW_PRIVATE` | false | APR-30: a notification carries a one-time link and code; only the operator can say a private address is where its channel is. Exactly `true` allows; anything but `true` or `false` refuses start. |
| `APPROVAL_TRUSTED_PROXIES` | none | APR-25: without a proxy named, `X-Forwarded-For` is caller-supplied text; the socket peer is the only address the node can trust. A comma-separated list of addresses and CIDRs. |

## Inputs to the decision (standard §9 step 6)

| Input | Class | Control |
|---|---|---|
| Whether a tool needs approval (`elevated`) | **pinned** | the canonical hash |
| Whether it must be a human (the class, `untrusted_input_facing`, `containment_domain`) | **pinned** | the canonical hash |
| The requesting principal; a delegated approver's `sub` | out of scope, with a named control | the verifier (`auth/`), against two distinct audiences |
| The confirm-URL approver | out of scope, with a named control | the operator's configuration, and possession of the link and code, which only the notifier receives |
| The arguments | out of scope, with a named control | the canonical argument digest the grant binds to |
| The time | out of scope, with a named control | the injected monotonic clock |
| The settings | out of scope, with a named control | the snapshot (`-1007b`), validated |
