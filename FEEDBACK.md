# FEEDBACK: CSR-WO-2015 (the structural approval view: the node states the shape of what is asked)

Branch `wo/CSR-WO-2015`, cut from `main` at `8f9c359` (#126, the WO; it holds #122 merged). Measured on Node
v24.21.0 on the build host (Linux, x86_64), 2026-12-07, and on the CI matrix (ubuntu and windows) where named.
Every commit's author and committer is the project bot's noreply address.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## 0. The shape's format, and why

### What an approver gets

Both paths that show a call's arguments now carry a `shape` beside them: the confirm-URL's `POST` with
`"decision": "show"` (APR-8), and the delegated approver's `GET`. Both are built by `ApprovalBook`'s one
`#describe`. The link's `GET` does not carry a shape. It still shows the digest and the size, and nothing more
(APR-8). The shape comes **before** `arguments` in the response, so the node's words come before the
caller's, as the `-2012` L7 node-first rule does for a window notification. For a call
`{"cmd":"ls -la","list":[1,"a"],"opts":{"force":true}}` the response reads:

```json
{"request":{"requestId":"…","tool":"deploy","requester":"alice","humanOnly":false,"expiresInSeconds":600,
 "shape":{"topLevelArguments":3,
  "note":"The shape is the call's structure, read by the node from the call the grant binds. The arguments text below it is the caller's, shown escaped. Where the two seem to differ, the shape is right.",
  "lines":["arguments: object, 3 keys",
   "arguments.1/3: string, 6 code points; key of 3 code points: cmd",
   "arguments.2/3: array, 2 elements; key of 4 code points: list",
   "arguments.2/3[1/2]: number",
   "arguments.2/3[2/2]: string, 1 code point",
   "arguments.3/3: object, 1 key; key of 4 code points: opts",
   "arguments.3/3.1/1: boolean; key of 5 code points: force"]},
 "arguments":"{\"arguments\":{\"cmd\":\"ls -la\",…}}"}}
```

(The listener sends one line. It is wrapped here to be read.)

- **`topLevelArguments`** is the number of keys in the call's `arguments`. It is the shape's first field: the
  number the approver should check first, as the WO asks.
- **`note`** is the WO §1.2 sentence. It is a constant string, written by the node.
- **`lines`** has one line for every value in the call, at every depth, depth first, with object keys in
  canonical order: sorted by UTF-16 code units, as `canonicalJson` sorts them for the digest. Each line is:
  - **a path**, made of positions only. `.i/n` is the i-th of an object's n keys, and `[i/n]` is the i-th of an
    array's n elements. So every line restates its parent's count;
  - **the value's type**: `string`, `number`, `boolean`, `null`, `object` or `array`;
  - **its length**: code points for a string, elements for an array, keys for an object. A number, a boolean
    and `null` have none;
  - **for an object member, the key's length in code points, then the key itself, through `visible()`**.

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
   two readings of one value, not of one byte string. A test (§3) shows that
   `argumentsDigest(JSON.parse(argumentsJson))` equals the bound digest, through the real gate. It covers
   every N1 case, `__proto__`, integer-like keys, the empty key and `-0`. Probed before building (the
   WO §4's first flag-and-stop): it holds, so no stop. The strict parser refuses out-of-range numbers
   and lone surrogates before a call reaches the gate, so neither can make the two readings differ.
8. **It fails loudly.** `argumentsJson` that does not parse, or that is not a call object, throws in
   `#describe`, and the listener answers `500`. A view without a shape would be the view before this WO,
   shown as if nothing were wrong. Only a direct `ApprovalBook` caller can cause it. The transport always
   writes a call object.
9. **The walk is iterative**, with no recursion, so no nesting depth can overflow the stack. Size is bounded
   by APR-17: a call over 16 KiB is never shown, so neither is its shape.
10. **No link or code can reach it** (APR-10): it is derived from the call alone.
