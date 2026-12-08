# FEEDBACK: CSR-WO-2016 (check before destroy: the cage truncates only after its checks; the approved call is the executed call)

Branch `wo/CSR-WO-2016`, cut from `main` at `2ddd379` (#127 merged; the WO is on `main` from #128). Measured
on Node v24.21.0 on the build host (Linux, x86_64), 2026-12-07, and on the CI matrix (ubuntu and windows)
where named. Every commit's author and committer is the project bot's noreply address.

**Stopped at the WO's §4 flag-and-stop (second bullet), and ruled.** The cage's adversarial pass found that
truncating after the checks changes the result for an honest caller on overlayfs, the file system a container
image's root is (D8). The builder stopped there, and the architect ruled under the gate's standing delegation
(the gate may reverse any ruling before merge):
- **D8: option 1.** CNT-11 stays as built, since the destructive-before-check class is the security property.
  CNT-11 now states the overlay cost as measured, and points an operator to `replace` for whole files and to a
  volume for a writable root. Option 3 is recorded in §8 as a candidate WO and not built.
- **D9: accepted.** The old `EPERM` came from the open mode, not a control. It is stated in CNT-11. The test
  asserts the Windows runner's measured outcome: `EPERM` through Node's own open, opened and emptied through the
  cage.
- **D1, D5 and D10: accepted as built.**

The open path did not change under the rulings, so the reduction pass (§6) stands.

What is built (each with its rows, all red by assertion):
- **§1.1:** the cage opens a truncating mode without `O_TRUNC`, checks the descriptor, then truncates it
  (CNT-11). A refused open destroys nothing, on any root and whatever alias brought it there. A vfat alias is not
  necessarily refused, though: stated in CNT-1 (the adversarial pass, 3).
- **§1.2 item 1:** `-0` is `0` from the body parse on, before validation, the digest and any handler.
  `canonicalJson` is untouched. **From the adversarial pass, F1:** so is key order: a request body's objects are
  built in canonical key order (D10, decision-needed).
- **§1.2 item 2:** one rule, APR-37 (§0). The era and the client's capabilities are members of the call the
  grant binds, shown in the shape. The principal reaches a handler as a frozen `{ id }`.
- **§1.3:** the backlog rename; U+3035 measured and not listed (D3); and the kickoff's item 3: a shape key
  says when it holds non-ASCII digits, punctuation or symbols.
- **Rows:** 601 → 609, each red by assertion; eight existing stubs regenerated with the same edits (D4), and one
  row's tests strengthened (D7). Pins are unchanged. Plain ASCII is unchanged in `visible()`, and an ASCII key's
  shape line is unchanged (D2).
- **Rulings:** D8 (the stop), D1 (APR-17's measure split, the capabilities' 4 KiB bound), D5 (the principal
  withheld beyond its id) and D10 (canonical key order for every handler), each recorded under its entry in §2.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## 0. What reaches a handler outside `arguments`

Read from `transport/dispatch.ts` at `2ddd379`. Every handler (a tool's, a resource's, a template's and a
prompt's) is called once, by `runHandlerOnce`, as `handler(args, { ...callCtx, signal, cage })`. `callCtx` is
built in `runCall` and holds nothing else. Nothing else in the request is passed: no request id, no header
(the `x-mcp-header` values are checked equal to the arguments and dropped), no other `params` member, and no
other `_meta` key (`clearseal/approval` is read by the gate and dropped). The approval gate exists only for a
tool, because every resource, template and prompt is `read_only` by construction (CSR-WO-2009 §1.11).

| Field | Where it comes from | Can it change what a handler does? | Bound by the grant at `2ddd379`? | Rule from here (§1.2 item 2) |
|---|---|---|---|---|
| `args` | `params.arguments` | yes | yes, the call's `arguments` member (APR-2) | unchanged; `-0` normalised before the digest and the handler (§1.2 item 1) |
| `inputResponses` | `params.inputResponses` (modern era) | yes | yes, its own member (review M1) | unchanged |
| `state` | `params.requestState`, opened by the node | yes | yes: the raw token is a member, and the token is sealed to the principal, method, tool and arguments digest | unchanged |
| `protocolVersion` | the `MCP-Protocol-Version` header, which on the modern era must equal `_meta["io.modelcontextprotocol/protocolVersion"]` | yes: a handler may branch on it, and the result's shape and refusal statuses differ by era | **no**: the external red team's F4 opened a request on `2025-11-25` and redeemed it on `2026-07-28` | **bound and shown**: a member of the call |
| `clientCapabilities` | `_meta["io.modelcontextprotocol/clientCapabilities"]` on the modern era, any JSON object; `{}` on the legacy era | yes: the conformance fixture's tools branch on `sampling` and `elicitation` (`test/conformance/fixture-server.ts`), and F4 delivered capabilities the attacker chose | **no** | **bound and shown**: a member of the call |
| `principal` | the verifier's verdict, passed through as the object the verifier returned | its `id`: yes, and bound. Anything else on the object: a custom verifier may put token claims there, and two tokens with one `id` would then reach the handler differently under one grant | `id` only | **withheld** beyond `id`: the handler is handed a frozen `{ id }` |
| `signal` | the node: aborted on the handler timeout or the client's disconnect | it stops work; it carries no value the caller chose | n/a | unchanged: a cancellation, not an input |
| `cage` | the node: a frozen facade over a cage built from the tool's pinned domain | not caller-chosen | n/a (pinned) | unchanged |

**The rule recommended and built: one rule for every such field.** Whatever a handler receives that the caller
can choose is a member of the call the grant binds, so the digest covers it and the approver's shape has a
member line for it; anything else the caller does not choose, or is withheld. Binding was chosen over a
by-name refusal (`wrong-era`) for three reasons:
- one mechanism covers the era and the capabilities, and any field added later, with no new code path in
  the book;
- a mismatch is refused as `wrong-arguments`, a status clients already handle, so no new status value goes on
  the wire;
- the approver is shown what the handler will receive, not only refused a redemption after the fact.

Withholding the capabilities instead was rejected: a handler that needs elicitation reads them, so an honest
call would change.

**Does an honest client redeem on another era, or with other capabilities?** Not in either served revision's
flow. A client re-invokes a pending call to redeem it (APR-1), on the same connection's era: the legacy era is
negotiated once by `initialize`, and on the modern era the era is per request, but a client's SDK sends one
version for a session. Capabilities are what the client implements, sent on every modern request and the same
on each. A client that upgrades between asking and redeeming gets `wrong-arguments` and asks again, as for any
other changed call: no wire behaviour changes for a client that repeats its call, which is what APR-1 tells it
to do. So the rule does not change a wire behaviour (§4's third flag), and none was stopped on.

## 1. What was built

| Commit | Item | Rule | Rows |
|---|---|---|---|
| `17f01d4` | FEEDBACK §0, first | — | — |
| `dd6c8e9` | §1.1: no truncation before the checks | CNT-11, CNT-1 amended | `cage-truncate-after-checks` |
| `db84032` | §1.2 item 1: `-0` is `0` | APR-2 amended | `approval-negative-zero` |
| `50b3e1e` | §1.2 item 2: the era and the capabilities bound and shown, the principal withheld | APR-37; APR-2, APR-17, APR-36 amended | `approval-era-bound`, `approval-capabilities-bound`, `approval-capabilities-size`, `approval-principal-withheld` |
| `9557d73` | §1.3: the shape key's non-ASCII kinds; the rename; U+3035 | APR-36 amended | `approval-shape-key-kinds` |
| `aa286dd` | §1.1 follow-up: the `O_NOFOLLOW` row's tests (D7) | — | `cage-o-nofollow`, strengthened |
| `e34f597` | adversarial pass F1: canonical key order (D10) | APR-2 amended | `approval-canonical-key-order` |
| `c3dc65c` | adversarial pass 2 and 3: `wx` not truncated; CNT-1's vfat limit | CNT-1, CNT-11 amended | — |

**§1.1, how.** `cage.open` computes whether the mode's flags carry `O_TRUNC`, opens with them cleared, and after
the regular-file check and (Linux) `#heldInside` calls `FileHandle.truncate(0)` on the same descriptor. A truncate
that fails closes the descriptor and passes its error through. `wx` and `wx+` are opened without `O_TRUNC` too, and
not truncated: the file is new and empty (first built with the no-op truncate, which could leave `replace`'s
temporary file behind if it failed: the adversarial pass, 2). `replace` is unchanged; it never opens its target. `CageEffects.open` is documented
never to receive `O_TRUNC`; every effects in the tree returns a real `FileHandle`, so each supports `truncate`.
**What a refusal leaves:** an existing file whole; a file the open created, empty where it was created. Without
`O_EXCL` the cage cannot know it created the file, so it unlinks nothing, by CNT-8's rule (asserted).

**§1.2 item 1, how.** `parseJsonStrict` gains an option, off by default, under which a number that parses to `-0`
is returned as `0`. Only `server.ts`'s `parseBody` sets it, and `dispatch` has no other caller, so every request
body is normalised once, before anything reads it: arguments, input responses, capabilities and every other
member. The canonical form and the other parsers (manifest, key sets, provenance) still see `-0`, so the canonical
form still refuses it (A2) and no pinned hash moves. Normalised by value, not by text: `-0.0`, `-0e5`, `-0E-0` and
`-1e-400` all reach a handler as `0` (tested). `-0` is the only number two spellings of which a handler can tell
apart after parsing (`Object.is`); every other pair of spellings parses to one double, which `JSON.stringify`
writes one way. Binding `-0` instead (refusing the redemption) was not chosen: the approver is shown `0` either way,
so a refusal would only make an honest client that writes `-0` fail.

**§1.2 item 2, how.** `gateApproval` takes the handler's own context object and builds the bound call from it, so
what is bound is what the handler gets: `{arguments, clientCapabilities, inputResponses?, protocolVersion,
requestState?}`, in canonical order. `shape.ts`'s member list gains the two names, so the shape has a line for each.
The principal in that context is `Object.freeze({ id })`. A test lists every key of a handler's context and fails on
one that is neither a shown member nor the node's own, so a field added later is red until classified.

## 2. Decisions and flags

### D1 · The WO's mechanism, built as written, broke the teaching edition's pinned guarantee · `transport/dispatch.ts` · design · ruled: accepted as built
Built literally, the era and the capabilities joined the call APR-17 measures against 16 KiB. The teaching
edition's two elevated tools cap `text` at 2,713 code points (`APPROVABLE_TEXT`, in their pinned schema), measured
so that the costliest schema-valid call is 16,381 bytes of `{arguments}`, 3 under the limit. With
`"clientCapabilities":{}` and `"protocolVersion":"2026-07-28"` added it is about 16,436 bytes, and such a call
answered `too-large` instead of `pending`. That run failed `writing.test.ts`'s D6 cases (measured, after a rebuild of
`dist`). Keeping the guarantee by lowering 2,713 would move a pinned hash (§4, first flag); keeping 2,713 changes an
honest call's answer (§4, second flag in spirit). **Built instead:** APR-17's 16 KiB stays the caller's text
(`arguments`, input responses, request state), measured exactly as before; the capabilities are measured apart
against a new 4 KiB bound (`MAX_APPROVAL_CAPABILITIES_BYTES`), over which the call is `too-large` with nobody
notified; the era, one of two ten-character versions the node checked, is not measured. `writing.test.ts` passes
unmodified, and a 16,384-byte text with every capability the client schema names (295 bytes) is `pending`.
**The 4 KiB is chosen, not derived:** the client schema's capabilities are an open set (`experimental` and
`extensions` are records of any objects), so no largest object exists. 4 KiB is about 14 times every named
capability with every member, plus one extension. **Cost:** a client whose capabilities exceed 4 KiB cannot have
an elevated call approved; before this WO it could (its capabilities were not shown). The approver's view grows by
at most 4 KiB and 31 bytes. **Alternative for the gate:** one budget, a lower teaching limit, and the teaching pin
moves.
**Ruling (architect, under the gate's delegation):** accepted as built: the 4 KiB capabilities budget, the era
unmeasured, the teaching pin unchanged.

### D2 · "Plain ASCII byte-identical": how it was read · `approval/` · interpretation · decision-needed: no
`visible()` is unchanged except a local's name, so every ASCII text is shown byte for byte as before, and an ASCII
key's shape line is unchanged (§1.3 item 3 adds only to non-ASCII keys). The view of a call is not unchanged: it
gains the two member lines and their values in the call's text, which §1.2 item 2 asks for ("the shape gains a
member line for it"), and its text is serialised in canonical key order (D10). Tests that pinned a view's exact text
follow both: the shape tests' oracle and their gate case, tour step 13.

### D3 · U+3035 is not listed · `approval/visible.ts` · measurement · decision-needed: no
The WO lists it only if `-2015`'s rules leave it raw where it forges. Measured over 2,080 contexts (U+3035 after
0 to 12 of seven kana or Han letters or none, after a space, `"`, `/` or nothing, before `u{0022}`, `u{22}`,
`u{0041}x`, `u` and `u{`): raw in 1,680, and **never directly before a raw `u{`**. In a word with `u` the Latin
letters outnumber or the `u` is escaped as the minority, so a look-alike `\u{…}` never forms. Not listed.

### D4 · Eight existing stubs regenerated, with the same edits · `test/deletion/stubs/` · process · decision-needed: no
Their context moved: `approval-binds-whole-call`, `approval-gate-before-handler`, `approval-refuses-too-deep`,
`approval-refuses-too-large` (each the same one-line disabling edit on the new line), `approval-gate-last` (the gate
moved before the input responses and request state are checked, as before; it now follows the context's creation,
since the gate reads it), and `approval-view-key-scripts`; and two of this WO's own after later commits moved their context,
`approval-negative-zero` and `cage-truncate-after-checks`. Each is red on its own named tests.

### D5 · The principal is withheld beyond its id · `transport/dispatch.ts` · design · ruled: accepted
The core's verifier returns `{ id }` only, and `Principal` declares only `id`. A custom verifier could return
more (a token's claims), and the transport passed that object through, so two tokens with one id could reach a
handler differently under one grant. Built: a handler gets `Object.freeze({ id })`. **Cost:** an edition whose
verifier puts claims on the principal for its handlers loses them. None in this tree does. **Alternative:** bind
the whole principal object into the call and show it.
**Ruling:** accepted: a handler gets only the frozen principal id the grant binds.

### D6 · `wrong-arguments` now also names another era or other capabilities · `transport/dispatch.ts` · wording · decision-needed: no
The status is unchanged, so no client sees a new value. Its text still says "It was requested for other
arguments". Left as it is: changing it is a wire text change for no new safety. A candidate for a later wording pass.

### D7 · CNT-11 made the `O_NOFOLLOW` row's tests stop discriminating; strengthened · `test/containment/` · finding, fixed · decision-needed: no
The affected-row run (192 rows) found `cage-o-nofollow` MISS: with `O_NOFOLLOW` deleted, a `w` or `a` open of a leaf
swapped for a link to an existing outside file followed it, and before CNT-11 truncated it; now nothing is
truncated and the post-open check refuses the descriptor (Linux), so the victim stayed whole and two named tests
stayed green. Not a weaker control: CNT-11 now also covers what those tests saw. What `O_NOFOLLOW` still does alone
on Linux is refuse a leaf link to a name outside that does **not** exist, which `O_CREAT` would otherwise create
before any check. Both tests gain that case, asserting nothing is created outside; the row is 3/3 red again. On
other POSIX systems (neither measured nor claimed) it is still the only layer for the leaf race.

### D8 · THE STOP: on overlayfs, CNT-11's open copies the whole file up · `containment/cage.ts` · §4 flag-and-stop · ruled: option 1
Found by the cage's adversarial pass and **reproduced by the builder against this branch's HEAD**, in a rootless
container with a memory cap and no network, overlay mounted inside it. The lower layer is a tmpfs with two 64 MiB
files, the upper (writable) layer a 16 MiB tmpfs:

| Probe | Before CNT-11 (`O_TRUNC` in the open) | CNT-11 (open, checks, `ftruncate`) |
|---|---|---|
| the cage's flags at the kernel (`sysopen`, no Node), 64 MiB file, 16 MiB upper | ok, size 0 | `ENOSPC` |
| the same, 512 MiB file, 1,200 MiB upper | 2 ms | 163 ms |
| end to end, `RecordingCage` over `fs:/m`, `open(file, "w")`, write, close | ok, 1.5 ms | `ENOSPC` |

**Why.** Overlay copies a lower-layer file up into the writable layer when it is first opened for writing. With
`O_TRUNC` in the open it copies the metadata only, since the data is about to be discarded; without it, every
byte, before the open returns. CNT-11 needs the open without `O_TRUNC`, so on overlay the cost is unavoidable in
this mechanism: the copy-up happens inside the open, before any check and before the truncate.

**Who it reaches.** An honest tool writing `w` to a file that came with a container image (the image's layer is
the lower layer). A file the container created itself, or any file on a volume, is already in the upper layer or
not on overlay: no copy-up.

**The gate's options:**
1. **Accept and state it in CNT-11.** A refused open never destroys; an honest `w` open of an image-baked file on
   overlay costs a full copy-up first, and fails `ENOSPC` when the writable layer is smaller than the file. An
   operator avoids it by keeping a writable root on a volume (not the image's layer), which is the usual
   deployment of a writable root anyway.
2. **On overlay only, keep `O_TRUNC` in the open.** Overlay is detected by `statfs` (Node has `fs.statfs`; magic
   `0x794c7630`) on the path's directory before the open. It reopens D5's class there: an open the checks refuse
   has already truncated. Not recommended.
3. **A different mechanism, in its own WO.** For example, open read-only to run the checks, then reopen the
   checked descriptor through `/proc/self/fd/N` with `O_TRUNC` (no name lookup, so no swap between the checks and
   the truncate; Linux only). It changes the first open's permission needs (a write-only file cannot be opened
   for reading), so it has an honest-caller cost of its own, and is not built here.

**Recommendation:** 1, with the cost stated in CNT-11, because the destructive-before-check class is the
security property and the cost falls only on a deployment shape the operator controls. But the WO named this
exact case as a stop, so it is the gate's ruling, not the builder's.

**Ruling (architect, under the gate's delegation):** option 1. CNT-11 is kept as built, and states the cost as
measured: a full copy-up of an image-baked file before the open returns; `ENOSPC` when the writable layer is
smaller; 2 ms to 163 ms at 512 MiB. It points an operator to `replace` for writing whole files and to a volume for
a writable root. Option 3 is recorded in §8 as a candidate WO, not built. The open path is unchanged, so the
reduction pass (§6) stands.

### D9 · Windows: a hidden or system file now opens for `w` where it failed · `containment/cage.ts` · §4 · ruled: accepted
libuv maps `O_CREAT|O_TRUNC` to `CREATE_ALWAYS`, which the Win32 documentation says fails with access denied on
an existing hidden or system file; without `O_TRUNC` it is `OPEN_ALWAYS`, which succeeds, and the truncate then
empties the file and keeps its attributes. So a `w` open that answered `EPERM` now succeeds. **Measured** on
the Windows runner (CI run 47977513095, at `7ad02bf`), a 58-byte file with `attrib +h`: Node's own `open(w)`
answered `EPERM` and left 58 bytes, and the cage's `open(w)` opened it and left 0 bytes. The test
(`truncate.test.ts`, "CNT-11 on Windows (D9…)") first printed this as a `TRUNCATE-MEASURE` line, and now asserts
it. A success where there was an error, on a file the domain admits, is the opposite direction from D8.
**Ruling:** accepted. The old `EPERM` came from the open mode, not from a control, since the cage admits that
file; stated in CNT-11. The test asserts the measured outcome (above).

### D10 · Canonical key order for every request body, not only approved calls · `transport/server.ts`, `json.ts` · design · ruled: accepted
The approval adversary's F1 (Medium, from before this WO, the same class as `-0`): the digest sorts keys, so a
grant for `{"steps":{"backup":…,"wipe":…}}` redeemed `{"steps":{"wipe":…,"backup":…}}` and the handler iterated
wipe first (measured: output `rm db -> cp db db.bak`). Fixed at the one parse of a request body, so every
handler, gated or not, now receives objects in canonical key order (integer-like keys first, as JavaScript
iterates any object), and the approver's text is serialised in that order. Not a wire stop: JSON gives an object's
member order no meaning, so no client may rely on it, and nothing a client sends is echoed back in order. **Cost:**
a handler that read meaning into a client's key order loses it; none in this tree does. **Alternative:** apply the
order only to a call that needs approval, or revert `e34f597` to the backlog.
**Ruling:** accepted: canonical key order for every request body; it closes a real Medium.

## 3. Rows, stubs and pins

601 → 609 rows, `rows.lock` in step. Each new row was run alone and is red by assertion:

| Row | Stub | Red |
|---|---|---|
| `cage-truncate-after-checks` | puts `O_TRUNC` back on the open | 4/4 |
| `approval-negative-zero` | parses the body without `unsignedZero` | 2/2 |
| `approval-era-bound` | leaves the era out of the call | 2/2 |
| `approval-capabilities-bound` | leaves the capabilities out of the call | 2/2 |
| `approval-capabilities-size` | drops the capabilities' bound | 1/1 |
| `approval-principal-withheld` | passes the verifier's object | 1/1 |
| `approval-shape-key-kinds` | names the scripts alone | 2/2 |
| `approval-canonical-key-order` | parses the body without `sortedKeys` | 1/1 |

Pins: no file under `pins/` and nothing under `pinning/` changed; `canonicalJson` is untouched.

## 4. Gates

On the build host, at `c3dc65c` with this FEEDBACK's RULES text: `npm run check` (typecheck, lint, build, every
suite): 1,469 of 1,470 tests passed. The one failure, the supply-boundary test inside the P1 exit gate ("the
export check did not complete"), was the builder's own `npm run tour` rebuilding `dist` under it; both files
pass alone (67 and 15 tests). `test:subset` passed (5); `npm run tour` passed, 13 of 13 steps; the leak gate's
self-test, tree and history passed; the control-deletion self-test passed. **Control deletion:** the 192 rows
whose stubs or tests this WO touches were run together (190 red; the two misses are D7, fixed, and a stub
regenerated mid-run, red alone), and every row this WO added or regenerated was run alone after its last change,
each red by assertion. **The full run, every row, on the build host at `e1e2aff` (the reduction pass's commit, the last code change):
609 of 609 red by assertion, 0 MISS, in 1,846 s.** CI's sharded run: 609 of 609 (§7).

## 5. Adversarial pass (two fresh subagents that wrote none of it; loopback only; the tree not touched)

**The cage (CNT-11).** It could not make a refused open destroy contents: every error path (`EEXIST`, `ELOOP`,
`ENXIO`, `EISDIR`), a refusal after the open and `#heldInside` throwing each return or throw before any truncate,
and no refusal is thrown after it. Extra mutants (truncate before the checks, no `close()` on a failed truncate,
no truncate) each went red. Timestamps: on an existing file, empty or not, `open(O_TRUNC)` and open-then-ftruncate
both update mtime and ctime (tmpfs, ext4); a refused open now leaves them, and setuid and setgid bits, untouched.
A 1 GiB sparse file truncates to 0 size and 0 blocks either way. Findings:

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | overlayfs: the open without `O_TRUNC` copies the file up (`ENOSPC`, 3 → 173 ms) | Medium, §4 | **the stop**, D8 |
| 2 | a failing truncate inside `replace`'s `wx` open left its temporary file (CNT-8) | Low | fixed, `c3dc65c`: `O_EXCL` opens are not truncated |
| 3 | CNT-1's amended text claimed a vfat alias is refused; vfat keeps the looked-up name, so it may open (inferred from the vfat source) | Medium as a claim | fixed, `c3dc65c`: a stated limit again |
| 4 | the Windows hidden-file test asserts nothing | Low | D9: waits on the first CI run |
| 5 | CNT-11 stopped `cage-o-nofollow` discriminating | Medium | found independently by the affected-row run; fixed, `aa286dd` (D7) |

Not measured there: append-only and immutable files (root needed; `may_open` refuses both before any truncate, from
the kernel source), vfat and exFAT (no mount privilege), Windows, FUSE and NFS.

**The approval binding.** No break in the `-0`, era or capability binding. Held, measured: `-0` in arguments, an
array under key `"-0"`, capabilities, input responses and other `_meta` keys reached the handler as `+0`;
`1e400` is a parse error; duplicate keys anywhere are refused; `__proto__` is an own key the shape shows; a legacy
call's `_meta` capabilities, input responses and request state reach the handler as `{}`, absent and absent;
capabilities nested 130 deep are `too-large` with nobody notified; argument keys named `clientCapabilities` or
`protocolVersion` leave `members` unchanged. The handler's context held exactly the fields §0 lists. All six
rows red. Findings:

| # | Finding | Severity | Disposition |
|---|---|---|---|
| F1 | the handler saw the redeemer's key order, not the approved one | Medium, from before this WO | fixed, `e34f597`, row `approval-canonical-key-order` (D10) |
| F2 | the kinds marker misses look-alike modifier letters and marks (`rmǃ` U+01C3, `donʼt` U+02BC, `path̸` U+0338): `visible()` leaves 430 such code points raw in a Latin word, and the key reads plain `Latn` | Low | stated here; backlog (§8). The kickoff named digits, punctuation and symbols. A key that is only letters and marks of one script is honest `café` too, so a mark kind would mark every accented key |
| F3 | a handler that mutates its arguments or capabilities changes the audit row's digest (taken after the handler) and the BI-9 capability check | Low, from before this WO | §8: the node's own handler code; a frozen copy is the fix |
| F4 | APR-36's worst-view figures predate the capabilities | Info | re-measured: 3.44 MB at depth 64 and 6.65 MB at 128, each under 15 ms; APR-36 amended |
| F5 | `wrong-arguments`' text for an era or capability mismatch; the classification test sends no request state | Info | D6; the request-state member is covered by `flow.test.ts`'s M1 case |

## 6. Reduction pass (a fresh subagent; diff-sized; four questions over the diff)

**Reduction pass (diff): −4 net · 1 dead path removed · 2 duplicates removed · 2 protected kept · 2 not taken.**
- Dead: `O_TRUNC` on the `wx` and `wx+` rows of the mode table (an `O_EXCL` open truncates nothing), so the
  `O_EXCL` clause that kept them from the truncate goes with it: one test of the flags, not two.
- Duplicates: the `wx` reasoning's inline comment (CNT-11 and `open`'s comment state it), and CNT-1's restatement
  of CNT-11.
- Protected: the shape tests' oracles written apart from `shape.ts` (`assertShapeIs`, `kindsOf`), and the two
  parser options, `unsignedZero` and `sortedKeys`: two rules with a row each, and both off by default so the
  canonical form still refuses `-0`.
- Not taken: two comments that restate a rule (`server.ts`'s on the parse options, `gateApproval`'s on the size
  bounds), 2 lines each, since each lies in a stub's context and trimming them means regenerating two stubs.
Proof: the containment and teaching suites green after a rebuild; every one of the 27 rows touching `cage.ts`
red by assertion, `cage-truncate-after-checks` regenerated with the same edit. **If the ruling on D8 changes the
open path, this pass runs again over that change.**

## 7. CI

**Run 47977513095, at `7ad02bf`** (the rulings commit), on push. Both `test` jobs passed, ubuntu-latest and
windows-latest. Every CNT-11 test passed on both, including the red-proof that the same refusal with `O_TRUNC`
put back on the open destroys the contents. On Windows the hidden-file measurement printed
`node open=EPERM (left 58 bytes), cage open=opened (left 0 bytes)`, and the next commit asserts it (D9).
All 31 jobs passed. The control deletion, in 22 shards, ran 609 of 609 rows red by assertion; the audit, sbom,
leak-gate and walkthrough jobs passed too. The run on the assertion commit is in the PR's checks.

## 8. Found here, belonging elsewhere

- **Candidate WO: remove CNT-11's overlay cost (D8, option 3; ruled: record, do not build).** Open the target
  without write access (`O_PATH` on Linux) to run every check on that descriptor, then reopen the checked
  descriptor through `/proc/self/fd/N` with `O_TRUNC`. There is no name lookup between the checks and the
  truncate, so no swap fits there, and overlay copies up metadata only. Linux only. The reopen goes through the
  magic link, so the WO must show that the second descriptor is the first's file (dev/ino) and that the reopen's
  permission check matches an ordinary open's. Its own honest-caller cost is to be measured there.
- **F3, handlers holding live objects.** The tool-call audit row's digest of the arguments is taken after the
  handler returns, so a handler that mutates its arguments is recorded with what it left; and `shapeResult`'s
  BI-9 check reads the capabilities object the handler was handed, so a handler that adds `sampling` to it has an
  input request sent that the client never declared (measured by the approval adversary). **Recommendation:** hand
  a handler frozen copies, and take the row's digest before the handler runs.
- **F2, the shape's kinds.** A kind for modifier letters (`Lm`, and `Lo` clicks such as U+01C0–U+01C3), judged
  for a later WO against the cost of marking honest keys.
- **`docs/architecture.md` §5, Containment matching,** still describes the write-mode open as the place a swapped
  file "truncated a file outside the root" (R-1, history); CNT-11 is the current answer. The architect's text.

## 9. CSR-WO-2016a (the architect's review and the external red team on #130)

The architect's comment on #130 rules F1 and F3 fix-now, F4 a sentence in CNT-11, and F2 and F5 backlog. There was no
new adversarial round. One commit each, on `wo/CSR-WO-2016`, after `2c505b4`; CI at `2c505b4` was green on
ubuntu and Windows (push run 47978503267, and the pull-request run), the Windows job running the D9 assertion.

| Commit | Item | Rule | Row |
|---|---|---|---|
| `a35ee5f` | 2 (F3): the classification test covers three calls | APR-37's red-proof | — |
| `631aed2` | 1 (F1): the shape lists keys in the handler's order | APR-36 amended | `approval-shape-handler-order` |
| `1133fea` | 3 (F4): CNT-11's hard-link limit stated | CNT-11 amended | — |

**Item 1, how.** `shape.ts`'s `keysOf` was `Object.keys(o).sort()`, code-unit order, so `10` came before `2`. A
handler iterates the body the transport parses, which is built in code-unit order (APR-2). JavaScript iterates any
object's array-index keys first, numerically, then the rest in creation order. So `keysOf` now sorts by code unit
and lets the engine order the result, as it orders the handler's object: `Object.keys(Object.fromEntries(sorted))`.
The shape then matches the handler even for a text not in canonical order, which only a direct `ApprovalBook` caller
could hand over. The shape tests' oracle states the rule apart from the engine (`handlerOrder`: array index below
2^32 − 1, no leading zero, then code units).

- **Red-proof:** through the gate, `{"b","10","2","a"}`, at the top level and nested, gives `2`, `10`, `a`, `b` in
  the shape, in the approver's text and in the handler's `Object.keys`.
- **The digest is unchanged:** it is `canonicalJson`'s, which sorts every key by code unit, and no pin moved.
- **Plain ASCII:** `visible()` and each key's line are unchanged. Only the position of an array-index key's line
  moves. This is the change the ruling asks for, and it reaches ASCII keys only when an object holds array-index
  keys.
- **Row:** `approval-shape-handler-order`; its stub restores the code-unit sort. It is red on the binding red-proof
  and on the shape tests' oracle case.
- **Stubs:** `approval-view-key-scripts` and `approval-shape-key-kinds` were regenerated with the same edits. Only
  their hunk header moved, by the three comment lines added above.
- **Kept on purpose:** the oracle test's name still says "in canonical order", since a row's `mustFail` names it.
  Renaming it would touch an existing row for a word.

**Item 2, how.** The test now asks, approves and redeems three calls of an elevated fixture:
- a legacy-era call;
- a modern call with `inputResponses`;
- a modern call carrying `requestState`. Its fixture first asks for input, so the node seals `{ step: 1 }`, and the
  retry carries the sealed token.

The test classifies every key of each handler context. A key fails unless it is a shown member with a line in that
call's shape, or one of the node's own. The node's own fields are listed with why the caller does not choose them:

| Field | Why |
|---|---|
| `cage` | the pinned domain |
| `principal` | the verifier's verdict, frozen to the id the grant is issued to |
| `signal` | the node's timeout and disconnect |

The rig gains an optional request-state key, so the state round-trips. The test is red under two mutations:
- dropping `requestState` from the bound call fails with "state has a member line";
- adding an unclassified `requestId` to the handler's context fails with "the handler's requestId is classified".

**Item 3.** CNT-11 now says it covers a refused open, not an admitted write through a hard link. A file in a root
hard-linked to one outside has its real path inside the root, so a `w` open is admitted and empties the shared
file, as before CNT-11. Stated as a limit.

**Backlog, as ruled:**
- **F4:** a hard-link rule for the write modes. It is possible now that the truncate follows the checks; for
  example, refuse an admitted truncating open of a file with more than one link.
- **F2:** marks and punctuation-drawing letters get no kind. This is the builder's own F2, in §8.
- **F5:** a `__proto__` argument pollutes a handler that copies with `Object.assign`. It joins §8's F3 (frozen,
  null-prototype copies, and the audit digest taken before the handler runs).

**Gates:**
- **Build host, at `1133fea`.**
  - `npm run check` passed: every suite, 1,471 core tests.
  - `npm run tour`: 13 of 13 steps.
  - The leak gate's and the control deletion's self-tests passed.
- **Control deletion:** the 122 rows whose tests are in `test/approval/` or that touch `shape.ts` were all red by
  assertion, 0 MISS, among them the new row (2 of 2) and the two regenerated stubs. Rows now number 610, and
  `rows.lock` is in step.
- **Pins:** nothing under `pins/` or `pinning/` changed, and `canonicalJson` is untouched.
- **CI at `fc54b4a`** (push run 47981328802): all 31 jobs passed, `test (ubuntu-latest)` and
  `test (windows-latest)` among them. The control deletion ran 610 of 610 rows red by assertion in 22 shards. The
  pull-request `ci` and `provenance` runs passed too.
