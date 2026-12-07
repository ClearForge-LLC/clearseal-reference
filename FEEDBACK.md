# FEEDBACK: CSR-WO-2015 (the structural approval view: the node states the shape of what is asked)

Branch `wo/CSR-WO-2015`, cut from `main` at `8f9c359` (#126, the WO; it holds #122 merged). Measured on Node
v24.21.0 on the build host (Linux, x86_64), 2026-12-07, and on the CI matrix (ubuntu and windows) where named.
Every commit's author and committer is the project bot's noreply address.

**Built, and parked unmerged for the external red team and the gate** (the WO classes this PR
security-critical). No flag-and-stop fired. Each was probed before building: the shape is computed from the
call the digest binds, no pin changes, plain ASCII is unchanged, and U+30FC still vouches inside `ノー`.
- **§1.1, §1.2:** both listener paths carry the node's shape of the call, first in the request (APR-36). Every
  N1 case, and a key forged nested in an object or an array, is shown as one string of its length on both
  paths. The tour gains step 13.
- **§1.3:**
  - the ` (deleted)` check folds as APR-21 does: ignorables, NFKC and case (CNT-1);
  - a voucher resolves to one script or augmented set (APR-34), at a measured cost of 18 letters.
- **§1.4:** the delimiter's dead bracket list is removed (D1).
- **Adversarial pass:** five findings fixed in code, each with a row (§5); a sixth is a sentence in APR-36. One Low from before this WO is flagged for
  the gate, D5: trailing-dot aliases on vfat.
- **Rows:** 592 → 599, every one red by assertion. Pins are unchanged. **CSR-WO-2015a** (§9): 599 → 601.
- **Decisions for the gate:** D5, and D1 (a reading of §1.4 to confirm).

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## 0. The shape's format, and why

### What an approver gets

Both paths that show a call's arguments now carry a `shape` beside them: the confirm-URL's `POST` with
`"decision": "show"` (APR-8), and the delegated approver's `GET`. Both are built by `ApprovalBook`'s one
`#describe`. The link's `GET` does not carry a shape. It still shows the digest and the size, and nothing more
(APR-8). The shape comes **first** in the request, before the requester and `arguments`, so the node's words
come before any the caller influenced, as the `-2012` L7 node-first rule does for a window notification.

This section was written before building (commit `9986f36`). The adversarial pass (§5) added three things:
the shape moved ahead of the requester, it gained `members`, and a key that is not ASCII now names its
scripts. The text below is the format as built. For a call
`{"cmd":"ls -la","list":[1,"a"],"opts":{"force":true}}` the response reads:

```json
{"request":{"shape":{"topLevelArguments":3,"members":["arguments"],
  "note":"The shape is the call's structure, read by the node from the call the grant binds. The arguments text below it is the caller's, shown escaped. Where the two seem to differ, the shape is right.",
  "lines":["arguments: object, 3 keys",
   "arguments.1/3: string, 6 code points; key of 3 code points: cmd",
   "arguments.2/3: array, 2 elements; key of 4 code points: list",
   "arguments.2/3[1/2]: number",
   "arguments.2/3[2/2]: string, 1 code point",
   "arguments.3/3: object, 1 key; key of 4 code points: opts",
   "arguments.3/3.1/1: boolean; key of 5 code points: force"]},
 "requestId":"…","tool":"deploy","requester":"alice","humanOnly":false,"expiresInSeconds":600,
 "arguments":"{\"arguments\":{\"cmd\":\"ls -la\",…}}"}}
```

(The listener sends one line. It is wrapped here to be read.)

- **`topLevelArguments`** is the number of keys in the call's `arguments`. It is the shape's first field: the
  number the approver should check first, as the WO asks.
- **`members`** lists the call's own members, by the names the transport writes. A key that imitates a member
  line (`requestState: string, 3 code points`) is told apart by it.
- **`note`** is the WO §1.2 sentence. It is a constant string, written by the node.
- **`lines`** has one line for every value in the call, at every depth, depth first, with object keys in
  canonical order: sorted by UTF-16 code units, as `canonicalJson` sorts them for the digest. Each line is:
  - **a path**, made of positions only. `.i/n` is the i-th of an object's n keys, and `[i/n]` is the i-th of an
    array's n elements. So every line restates its parent's count;
  - **the value's type**: `string`, `number`, `boolean`, `null`, `object` or `array`;
  - **its length**: code points for a string, elements for an array, keys for an object. A number, a boolean
    and `null` have none;
  - **for an object member, the key's length in code points**. If the key is not ASCII, `not ASCII` and the
    scripts of its letters follow: one shared script, as in `key of 4 code points, not ASCII (Cyrl): ехес`,
    or `mixed:` with the list (CSR-WO-2015a item 1). **Then the key itself, through `visible()`, last.**
    Its padding spaces (leading, trailing, and runs of two or more) are shown as `\u{0020}`
    (CSR-WO-2015a item 2).

  The call's own members (`arguments`, and on the modern era `inputResponses` and `requestState`) are named
  by label. The transport writes those names (`dispatch.ts`), not the caller.

### Why this format

1. **Every fact the node vouches for is a number or a word the node wrote, and it stands before any text the
   caller wrote.** The caller's text in a line is one key name, and it is always last. Nothing the caller
   wrote can come before a count, a type or a length in its own line. So a forged key in a key name cannot
   change what the line it sits in says.
2. **A key name can still imitate a whole line.** ASCII `"` and `,` are legal in a key, and `visible()` leaves
   them raw. Three node-written numbers catch the imitation:
   - the key's own length (a key that holds a fake line is dozens of code points long);
   - the `i/n` on every line of that object (the fake line repeats or skips a position);
   - the parent's key count.
   A test builds exactly that key and checks all three (§3).
3. **Lines, not a JSON object keyed by the caller's key names.** An object keyed by key names would put the
   caller's text in the structural position itself. It would also lose `__proto__` (an assignment, not a
   key), and reorder integer-like keys (`"10"` before `"2"` is not canonical order). An array of strings
   keeps the order the node chose, and every key, whatever its name.
4. **Positions, not names, in the path.** A path of names (`arguments.opts.force`) is caller text joined by a
   separator the caller can also write. `3/3.1/1` is written by the node only.
5. **Types and lengths only, never a value.** A value in the shape would be a second copy of the caller's text,
   with all its forgeries. The approver reads values in `arguments`, and the shape says what each one is: a
   string of 40 code points where `arguments` seems to show a nested object is the forgery, visible.
6. **Readable as it arrives.** The listener answers in one line of JSON, and the shape is short sentences in
   an array: `curl … | jq .request.shape` prints one line per value. Without `jq` the lines still read in
   order. `send` is not changed to pretty-print. That would change every listener response, and is not
   needed.
7. **Computed from the bytes the grant binds.** The book parses `argumentsJson`, the exact text it holds for
   the approver, and never `visible()`'s output. The grant binds `argumentsDigest(call)`, the SHA-256 of
   `canonicalJson(call)`, and `argumentsJson` is `JSON.stringify(call)`. So the shape and the digest are
   two readings of one value, not of one byte string. A test (§4) shows that
   `argumentsDigest(JSON.parse(argumentsJson))` equals `argumentsDigest(call)` for the transport's own
   construction (strict parse, then `JSON.stringify`). It covers every N1 case, `__proto__`, integer-like
   keys, the empty key and `-0`. It is a unit check: the book is frozen, so the bound digest cannot be read
   from outside. Through the real gate, two cases show that the delegated view's text is exactly
   `JSON.stringify(call)`, and that its approval redeems. Probed before building (the
   WO §4's first flag-and-stop): it holds, so no stop. The strict parser refuses out-of-range numbers
   and lone surrogates before a call reaches the gate, so neither can make the two readings differ.
8. **It fails loudly.** `argumentsJson` that does not parse, or that is not a call object, throws in
   `#describe`, and the listener answers `500`. A view without a shape would be the view before this WO,
   shown as if nothing were wrong. Only a direct `ApprovalBook` caller can cause it. The transport always
   writes a call object.
9. **The walk is iterative**, with no recursion, so no nesting depth can overflow the stack. Size is bounded
   by APR-17: a call over 16 KiB is never shown, so neither is its shape. Each line names its whole path, so
   a deep call's view grows with depth times values, and **the bound scales with the operator's
   `maxJsonDepth`**. The transport admits depth 64 by default, and the gate refuses a call nested past the
   shape's 128 (`too-large`). *Corrected by CSR-WO-2015a item 4:* this item said "built in about 3 ms",
   which is the shape alone, while D7 gave 34–48 ms for the whole view over HTTP. Both were right about
   different things. The worst call under 16 KiB, measured on the build host, three runs each in a fresh
   process:

   | Depth | Call | Lines | Shape alone | The book's whole view | One delegated `GET` over HTTP | View size |
   |---|---|---|---|---|---|---|
   | 64 (default) | 16,383 B | 8,183 | 3.3–3.5 ms | 12–17 ms | 15–34 ms | 2.79 MB |
   | 128 (the most an operator can allow) | 16,371 B | 8,177 | 3.0–3.2 ms | 13–15 ms | 31–51 ms | 5.37 MB |

   The external red team measured 5.1 MB in 113 ms at depth 128 on its own host.
10. **No link or code can reach it** (APR-10): it is derived from the call alone.

## 1. What was built

One commit per WO section, after this file's §0 (`9986f36`):

- **§1.1, §1.2: the shape (APR-36).** `approval/shape.ts` (new) and `book.ts`'s `#describe`. Both listener paths
  carry it, before `arguments`. The note is node-written. APR-32, APR-34 and APR-35 now say N1, N3 and the
  font residual are **closed by the shape for argument structure**, and each stays a **stated limit for free
  text** (a string's own words, a window's purpose, a tool name, a requester). The teaching tour gains step
  13: a pair look-alike forges a key inside `notes.replace`'s text. The person is shown
  `topLevelArguments: 2` and the text as a string of 53 code points.
- **§1.3 item 1: the ` (deleted)` check (CNT-1).** `cage.ts`'s `deletedSuffix` judges the leaf after removing
  default-ignorable code points and applying a case fold (upper then lower case), as APR-21 judges
  identities. `x (del`U+200D`eted)`, `x (DEL`U+00AD`ETED)`, `x `U+034F`(Deleted)`, `x (deleted)`U+FE0F and
  `x`U+200B` (deleted`U+2060`)` are refused before any open, and nothing is truncated. `x`U+200B`(deleted)`
  and `x (deletedx)` are admitted. As first built, NFKC was left out, because Linux's casefold (`utf8` with
  `nfdicf`) applies no compatibility mappings. The adversarial pass (§5, rules 2) named a normalising file
  system (OpenZFS `normalization=formKC`) that does apply them. APR-21's identity fold includes NFKC, so the
  check now applies it too: `x （deleted）`, `x `U+FE59`deleted`U+FE5A, fullwidth letters, `x`U+00A0`(deleted)`
  and `x`U+3000`(DELETED)` are refused. White space is kept, since the suffix has one. It only widens a
  refusal.
- **§1.3 item 2: the voucher (APR-34).** A letter vouches only if its scripts (D2's groups aside) are one, or
  all lie in one augmented set. What it vouches for is still matched by plain `Script_Extensions`. U+30FC
  still vouches inside `ノー`, so **the WO §4 stop does not fire**. That was probed before building, and is now
  a test. `"`U+02BC U+0903`"` escapes the visarga.
- **§1.4: the reduction.** `delimited`'s bracket list is removed (see D1).

## 2. Decisions and flags

### D1 · §1.4 removed the list rather than keeping it · `approval/notifier.ts` · reduction · decision-needed: yes (confirm the reading; the other restores one line)
The WO says to remove the duplicate "if the L-4 row stays red by its own control". Measured: with **only**
the notifier's list deleted, all 9 tests of `test/ceiling/lows.test.ts` still pass. `visible()`'s quote and
bracket net (`-2013b` item 1) escapes every one of those brackets before the list runs, so the list was
dead code no test could see. It is removed. The L-4 row stays red, now through its one remaining control: its stub
deletes that net. That stub is the same edit as `approval-visible-quote-bracket`'s, and the row's control
line says so. The row is kept because it proves the control on the window purpose's path (`lows.test.ts`),
which the other row does not name. On the stricter reading (the row must have a control of its own in
`notifier.ts`), the list returns with a one-line comment, and the row's old two-file stub with it.

### D2 · The case-folding measurement could not run here · `containment/cage.ts` · measurement · decision-needed: no
The WO asks to measure on a case-folding tmpfs or ext4 if the host allows it. It does not. There is no
root, and unprivileged user namespaces are blocked (`kernel.apparmor_restrict_unprivileged_userns = 1`;
`unshare -Urm` → `write failed /proc/self/uid_map: Operation not permitted`), so no casefold mount can be
made. The rule is tested at the string level, on every platform. Whether a given kernel's casefold
ignores U+200D is therefore not measured. Recent Linux (6.14 and later) no longer special-cases ignorable
code points in casefold names, as far as is known here. That is unverified on this host, and the rule
refuses either way.

### D3 · A script listed under two names · `approval/visible.ts` · defect, fixed · decision-needed: no
Sweeping §1.3 item 2's cost found `SCRIPTS` listing both `Plrd` and `Miao`, its long name. A Pollard letter
then had two scripts, and under the new rule would not have vouched: 89 of the first sweep's 107 letters.
`Miao` is removed. A test now holds no two listed names to one set of code points. Nothing else changes:
the mixed-word tally already treated tied scripts held by the same code points as one.

### D4 · Ten existing stubs regenerated, with the same edits · `test/deletion/stubs/` · process · decision-needed: no
Item 1's refactor of `#describe` (a `#header` shared with the link's `GET`) moved three `book.ts` stubs:
`approval-link-get-brief`, `approval-secrets-never-described` and `approval-view-escaped`. Each makes the
same deletion. `approval-link-get-brief` adds only the arguments to the `GET` (before, it spread the whole
description). Items §1.3 and §1.4 moved `cage-deleted-leaf-admit`, `approval-visible-quote-bracket`,
`approval-visible-raw-voucher`, `window-notification-purpose-delimited`, `window-purpose-padding-collapsed`
and `window-purpose-lookalikes-escaped`, each regenerated with its edit unchanged. Two exceptions:
- `approval-visible-raw-voucher` keeps the new one-script condition, so it still deletes N4 alone;
- `window-purpose-lookalikes-escaped` lost its `notifier.ts` hunk (D1).
`cage-deleted-leaf-admit` also names the new §1.3 item 1 test. Each regenerated row is red (§3).

### D5 · Trailing-dot aliases get past the ` (deleted)` check (from before this WO) · `containment/cage.ts` · security, Low · decision-needed: yes
The code-point rules' adversarial pass (§5, rules 1) measured this on the host's read-only vfat mount. vfat
drops trailing dots on lookup: `grub.cfg.`, `grub.cfg...` and `GRUB.CFG` are one inode, and the cage opens
`…/grub.cfg.`. So on a vfat or exFAT root, `open("x (deleted).", "w")` would truncate `x (deleted)` before
any check. It is inferred, not measured, since no writable vfat is available here. If the kernel's name
then keeps the dot, CNT-1 after the open does not fire either. The check at `8f9c359` admits it too. It
is not a case fold or a normalisation, so it is outside §1.3 item 1, and it is now a stated limit in
CNT-1. **Recommendation:** close the class rather than add aliases one at a time. Open without `O_TRUNC`,
run the post-open checks, then `ftruncate` the descriptor. That is a change to `cage.open`'s semantics, so
it belongs to a work order of its own.

### D6 · Two backlog candidates from the voucher sweep · `approval/visible.ts` · design · decision-needed: no
The rules agent swept every letter against the 28 listed look-alikes in both orders: 8,154,720 cases, with
0 violations of the new rule. Raw by the rule, as at `8f9c359`:
- U+3035 (not listed, drawn much like a backslash) vouches for U+3033 (`/`). No escape could be forged with
  it, since `\u{` never forms. **Candidate:** list U+3035.
- A whole key of Canadian Syllabics letters that look Latin, with U+1426 quotes, is the Lisu class in
  another script. The shape catches it, as a string of its length.

### D7 · The shape of a deep call is large · `approval/shape.ts` · cost · decision-needed: no
Each line names its whole path. So the worst call under 16 KiB at the default depth (61 nesting arrays,
8,121 zeros) has a 2.79 MB view, about 170 times the call, with 8,183 lines. *Corrected by CSR-WO-2015a
item 4,* with the measured numbers of §0.9:
- the shape alone is built in 3.3–3.5 ms, and the book's whole view in 12–17 ms;
- one delegated `GET` takes 15–34 ms over HTTP on the build host. The adversarial pass measured 34–48 ms;
- at depth 128, which an operator can allow, the view is 5.37 MB in 31–51 ms. The external red team
  measured 5.1 MB in 113 ms.

The bound scales with `maxJsonDepth`. The gate ruled the size accepted.
Only a link-and-code holder or a delegated bearer can read it, and both are rate limited. No person reads
8,000 lines, but the count on line 1 and each line's `i/n` are what an approver checks. Paths relative to
the parent would cut the size about five times, but each line would then lean on the lines before it for
its context. Left as is.

## 3. Rows, stubs and pins

- **Rows: 592 → 599**, each red by assertion:
  - **`approval-view-shape` (§1.1):** the stub gives every view the shape of an empty call. Four tests go red:
    the N1 cases on both paths, the nested and array forgeries, the gate-bound text, and tour step 13.
  - **`cage-deleted-leaf-folded` (§1.3 item 1 and adversarial rules 2):** the stub judges the raw name in
    ASCII case only, as before.
  - **`approval-visible-one-script-voucher` (§1.3 item 2):** the stub lets a letter of any number of scripts
    vouch.
  - **`approval-refuses-too-deep` (adversarial shape 2):** the stub drops the gate's depth clause.
  - **`approval-view-key-scripts` (adversarial shape 1):** the stub never marks a key that is not ASCII.
  - **`approval-view-shape-first` (adversarial shape 3):** the stub puts the request's header first.
  - **`approval-view-shape-members` (adversarial shape 5):** the stub lists every member the transport can
    write, present or not.
- **Ten existing stubs were regenerated** (D4), each with the same deletion. In addition to D4's list:
  - `approval-refuses-too-large` keeps the new depth clause, so it still deletes the size check alone;
  - `cage-deleted-leaf-admit` was regenerated again after the NFKC change.
- **Pins: unchanged.** No manifest or pinned definition is in the diff.
- **Plain ASCII: byte for byte unchanged.** The existing test passes. Measured besides: 56,100 ASCII strings
  through `visible()` at `8f9c359` and at this branch, every printable pair with a third character and 20,000
  random 40-character strings, 0 differ.
- **The link's `GET`: unchanged.** Same keys, same order, tested.

## 4. Gates and acceptance

**The red team's N1 cases, each on both listener paths** (`test/approval/shape.test.ts`). Each call has one
key, `target`, whose string forges a second and a third key. On both paths, the confirm-URL's
show and the delegated approver's view, each answered `200` with:
- `topLevelArguments: 1`;
- the lines `arguments: object, 1 key` and `arguments.1/1: string, <n> code points; key of 6 code points: target`.

| Case | Forged inside the value | Shape on the confirm-URL's show | Shape to the delegated approver |
|---|---|---|---|
| U+2032 doubled | `x′′, ′′force′′: true, ′′dry_run′′: ′′no` | 1 key, `target`, a string | the same |
| U+02BC doubled | the same, with U+02BC U+02BC | 1 key, `target`, a string | the same |
| U+02C8 doubled | the same, with U+02C8 U+02C8 | 1 key, `target`, a string | the same |
| ASCII `''` | the same, with `''` | 1 key, `target`, a string | the same |
| the Lisu whole key | FORCE in Lisu letters, Lisu `,` and `:`, `''` quotes | 1 key, `target`, a string | the same |
| a forged nested key | `opts.mode`, with U+02BC pairs; and in an array element, `steps[1]` (`''`) and `steps[2].note` (U+2032) | 3 keys: `opts`, `steps`, `target`; the forgeries are strings | the same |
| a real key in another script (adversarial) | `ехес` beside `exec`; `keep_` then Cyrillic `сору`; FORCE as a Lisu key | each named `not ASCII (Cyrl)`, `(Cyrl, Latn)` or `(Lisu)` | the same |

- **The shape's keys equal the parsed call's at every depth**, checked by an independent recursive walk over
  every case above. It also covers `__proto__`, integer-like and empty keys, emoji and Cyrillic keys,
  `inputResponses` and `requestState`, and depth 128.
- **Bound to the grant.** For every case, `argumentsDigest(JSON.parse(argumentsJson))` equals the transport's
  `argumentsDigest(call)`. That is a unit check of the transport's construction; the frozen book does not
  expose the bound digest. Through the gate, the delegated view's text is exactly `JSON.stringify(call)`,
  and its approval redeems: the handler runs.
- **Timing:** the worst 16 KiB call's view, shape included, takes 35.7 to 37.8 ms cold (under 200). The cases are
  1,600 distinct CJK keys, 8,000 values, 7,900 values at depth 64, and one key of 5,400 distinct code points. `visible()`'s own worst stays 17.9 ms.
- **The tour:** `npm run tour` passes 13 of 13. Step 13 shows a U+2032 pair forging a `name` key inside
  `notes.replace`'s text, beside `topLevelArguments: 2`.
- **`npm run check`:** green on the build host (typecheck, lint, build, 1,446 tests in 93 files, and the
  subsets).
- **APR-10:** neither view's response text, shape included, carries the link token or the code. This is
  asserted on both paths for every case.
- **Invariants:**
  - pins unchanged;
  - `visible()` is still one function, and plain ASCII is byte for byte unchanged (§3; the rules agent
    re-checked 1,173,887 cases);
  - the digest and the grant's binding are unchanged;
  - the link's `GET` is unchanged;
  - no link or code reaches the shape;
  - no new dependency.

## 5. Adversarial pass (two fresh subagents that wrote none of it; loopback only; the tree not touched)

**The shape** (`approval/shape.ts`, `book.ts`, `listener.ts`). The forgery the WO targets, a key faked inside a
string value, is closed. Line-imitating keys were caught by the node's counts. Findings 1, 2, 3 and 5
are fixed in `766aa99`, each with a row (5's was added after the pass). Rules finding 2 is fixed in
`675f6d9`, extending `cage-deleted-leaf-folded`. That is five fixed in code; shape 6 is a sentence:
1. **Medium, fixed.** A *real* key in look-alike letters of another script matched the honest key's every
   number. Run: `{"exec": "rm -rf /srv", "ехес": "ls -la /srv"}` gave two lines alike but for the drawn
   key. `keep_сору` drew as `keep_copy`, and the handler's `keep_copy` was undefined. A key that is not
   ASCII now says so, with its scripts. RULES APR-36 had claimed more than the shape gave. It is narrowed:
   a whole-script key is still shown as written, marked, and the approver must read the mark.
2. **Low, fixed.** With the transport's `maxJsonDepth` above 129 (it has no upper bound), a call could be
   approved that no view could show (`500` on both paths). The gate now refuses a call nested past the
   shape's 128 as `too-large`.
3. **Low, fixed.** The requester (a `sub` of up to 256 units) came before the shape and could draw a forged
   one ahead of it. The shape is now first.
4. **Low / Info, kept:** size (D7).
5. **Info, fixed.** Member lines carried no count, so a key could imitate one (`requestState: …`). The shape
   now lists `members`.
6. **Info, stated.** Shape order is canonical; the text's is not (integer-like keys first). Now said in APR-36.
7. **Info, from before this WO:** see §8.

Held, as reported:
- duplicate raw keys refused (`400`);
- lone surrogates and non-finite numbers refused at parse;
- `1e-400` and 2^53+1 bound and delivered unchanged;
- `__proto__` an own property everywhere;
- `inputResponses` shaped and bound;
- no `visible()` collision between keys;
- the link's `GET` keys exact;
- no link or code in the shape;
- the notifier reduction equal on every bracket.

**The code-point rules** (`cage.ts`, `visible.ts`, `notifier.ts`). No way past either rule as written:
1. **Low, from before this WO:** trailing-dot aliases on vfat and exFAT (D5). Flagged, with a stated limit
   in CNT-1.
2. **Low, fixed** in `675f6d9`: compatibility forms a normalising file system resolves (`x （deleted）`,
   `x`U+00A0`(deleted)`). NFKC is now in the fold, as APR-21.
3. **Info.** Linux `nfdicf`, computed over every non-ASCII code point (not mounted, D2): nothing but ASCII
   case and the ignorables can make the suffix, and both are covered.
4. **Info.** A leaf made only of ignorables, inside a directory named `x (deleted)`, is now refused. It only
   widens a refusal.
5. **Info, D6:** U+3035, and the Canadian Syllabics whole key.

Held, as reported:
- the voucher rule over 8,154,720 cases, with 0 violations;
- old against new differs only on the 18 letters named;
- every four-letter script code compiled: none missing, none invalid;
- `Miao` and `Plrd` equal on every code point;
- U+30FC raw in `ノー`, `"ノー"` and `ノート`;
- plain ASCII over 1,173,887 cases;
- `delimited` before and after the reduction, over 14,456,988 comparisons, with 0 differences.

## 6. Reduction pass (a fresh subagent; diff-sized; four questions over the diff)

Reduction pass (diff): +3 net lines (comments), with −1 code line · 4 duplicates removed · 1 dead path
removed · 3 protected kept · 2 findings below.

What was cut:
- **Dead path (§1.4, `3cc3b48`):** `delimited`'s bracket list. Its code line is gone; the comment saying why
  is longer.
- **Duplicates (`ea5972d`):**
  - the plain-scripts filter, now one `plainScripts`;
  - `GROUPS`, now derived from `AUGMENTED`;
  - the code-point phrase, now written once;
  - the call's members, now filtered once.
- **A stale comment:** the cage's ASCII-case line.

The two shared helpers carry doc comments, so lines are +3 net while the copies fell by four. After the
cuts, the approval, ceiling and containment suites pass (337 tests). Every stub that moved was regenerated
and its row is red, along with the two rows nearest `plainScripts`: `-augmented-sets` and `-mixed-script`.

Protected, reported rather than cut:
- **`deletedSuffix` and `identityOf` run one fold chain.** They differ on purpose over white space. Sharing
  it would put a helper between `containment/` and `approval/`, which share none today. That is the
  architect's call.
- **`shape.ts`'s `MEMBERS` against `dispatch.ts`'s call.** The `stray` check keeps them in step.
- **The gate's depth refusal and the shape's own depth throw.** Each covers a hole the other leaves.

Findings outside the diff:
- `outsideItsScript`'s local `oneScript` shadows the new module function of that name. That is a trap for a
  reader, not a bug.
- The post-open check states the ` (deleted)` suffix a third time (`endsWith`). That is correct: the kernel
  writes it literally.

## 7. CI

**Green on `b46bcc1`, the last code commit, on both `push` and `pull_request` (31 jobs each).** The jobs:
- `test` on ubuntu-latest and windows-latest: 1,448 tests in 93 files each, and the subsets;
- `leak-gate`, `audit`, `sbom`, `dev-as-walkthrough` and the control-deletion self-test;
- all 22 control-deletion shards: **599 rows, each RED by assertion** (summed over the shards' logs, 0
  MISS outside the self-test's red-proofs).

`provenance` passed; its `release` job is skipped on a pull request. The commit before it, `90bc3eb` (598
rows), was also green on both platforms and every shard. This section's own commit changes only this
file.

## 8. Found here, belonging elsewhere

- **`-0`.** The shape adversary measured a grant for `{"x":0}` redeeming `{"x":-0}`: `canonicalJson` goes
  through `JSON.stringify`, and the handler receives `-0`. This predates this WO and is not a shape
  mismatch: the view, the shape and the digest all say `0`. **Recommendation:** decide whether
  `canonicalJson` should tell `-0` from `0`, or the transport should normalise it.
- **`_meta.clientCapabilities`** reach the handler and are not in the approved call. From code reading only.
  **Recommendation:** confirm they cannot change what a handler does.


## 9. CSR-WO-2015a: the architect's review and the external red team's F1–F6

The architect ruled on PR #127 (comment `issuecomment-7474589151`):
- D1: accepted. D7: the size is accepted.
- D5, D6 (U+3035) and §8: to CSR-WO-2016.
- The two fold helpers stay separate.

The external red team (a fresh session, Linux, loopback only) found that the shape holds for its headline
goal, and that the cage, the vouching rule, the list removal and all seven new rows hold. Its six
findings became five items, one commit each, on `wo/CSR-WO-2015`. There was no new adversarial round.

| Item | Finding | Commit | What changed |
|---|---|---|---|
| 1 | F1 (Low; Medium where a tool's real keys are not ASCII) | `4e83e5b`, `757ac83` | A shape key is marked by the scripts of its **letters** only: digits, marks, punctuation and symbols add none. Letters all in one script are named by it; letters spanning more than one are `mixed:` with the list. Red-proofs: `exe`U+0301`c` is `(Latn)`; `ехе́с` and `ехес1` are `(Cyrl)`; `keep_сору` is `(mixed: Cyrl, Latn)`. Row `approval-view-key-letter-scripts`. |
| 2 | F2 (Low) | `60939ab` | A shape key's leading and trailing spaces, and every space in a run of two or more, are `\u{0020}`; a single space between words stays. Red-proofs: the 120-space key that drew a fake line, and `"path "` against `"path"`. Row `approval-view-key-spaces`. Only the shape's rendering of keys changed: `visible()` and the `arguments` text did not. |
| 3 | F3 (Low/Info) | `53ba57f` | APR-36 states that an all-ASCII look-alike key (`Id`/`ld`, `O0`/`00`) is not marked. The guard is the tool's pinned schema, and `additionalProperties: true` weakens it. |
| 4 | F5 (Info) | `0f48583` | §0.9 and D7 now give the measured numbers. The two figures that seemed to conflict measured different things: "about 3 ms" is the shape alone, and 34–48 ms is the whole view over HTTP. APR-36 says the bound scales with `maxJsonDepth`. |
| 5 | F6 (Info) | `84c3628` | APR-34 no longer says U+30CE is shown as written in every Japanese word: Han never vouches for Katakana, so `丸ノ内` escapes it. A test holds that, beside `ノー` and `アノ` shown as written. |

F4 (the protocol era is not bound to the grant; `-0`; `clientCapabilities`) went to CSR-WO-2016 by ruling.
It is not built here.

**Item 1, as written.** A key whose letters all belong to one script (by plain `Script_Extensions`) is
marked with that script, and a key whose letters span more than one is `mixed:` with the list. `ノー` is
`(Kana)`, since U+30FC is both Hiragana and Katakana. A Japanese key of Han and kana is mixed: `丸ノ内` is
`(mixed: Hani, Kana)`. The mark is information for the approver, not a refusal. The first build of this
item (`4e83e5b`) judged sharing by D2's augmented sets, which made `丸ノ内` `(Jpan)`. That went beyond
the ruling. `757ac83` builds it as written, and the row's stub was regenerated with it.

**Rows: 599 → 601**, both red by assertion:
- `approval-view-key-letter-scripts`: the stub counts every code point's scripts;
- `approval-view-key-spaces`: the stub shows the spaces raw.

`approval-view-key-scripts` was regenerated twice, each time making the same deletion (it never marks a
key).

**Gates:**
- pins unchanged;
- plain ASCII byte for byte unchanged (`visible()` is not touched by item 2; 56,100 cases against `8f9c359`, 0 differ);
- the worst cold 16 KiB view under 200 ms at the default depth;
- **CI: green on `d0a2028`** (items 1–5 and this section's first text), on both `push` and `pull_request` (31
  jobs each). The tests run on ubuntu-latest and windows-latest: 1,451 tests in 93 files each.
  The leak gate and all 22 control-deletion shards pass: **601 rows, each RED by assertion**. Provenance
  passed; its `release` job is skipped on a pull request. This line's own commit changes only this file.
- **CI on `cbfcb6d`** (item 1 as written, `757ac83`, and its FEEDBACK):
  - **`push` run `47772980495`: green**, 31 jobs. Tests passed on ubuntu and windows (1,451 each), and all
    22 shards passed: **601 rows, each RED by assertion**.
  - **`pull_request` run `47772990371`: an infrastructure failure, not a test failure.** Its
    `control-deletion shard 10/22` ran 46 minutes (07:35–08:21 UTC) and ended with the annotation "The
    hosted runner lost communication with the server". It produced no test output.
  - The same shard on the same commit passed in 2.5 minutes in the `push` run. Every other job of the
    `pull_request` run passed.
  - By the architect's ruling it was not re-run. The merge of `main` that follows gets a fresh CI.
