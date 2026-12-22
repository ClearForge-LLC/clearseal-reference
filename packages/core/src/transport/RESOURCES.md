# Resources, resource templates and prompts: the rules (CSR-WO-2009)

The server's three remaining primitives, served so that no new way in is weaker than `tools/call`.
A resource read, a template read and a prompt get each work like a read-only tool call:
- a pinned descriptor with a capability tag;
- arguments checked before the handler;
- a fresh cage from the pinned domain;
- one audit row;
- the same rate limit, tripwire, in-flight slot and timeout as `tools/call`.

Template variables are the one new kind of argument. They come out of a URI, so each one is held to
a pinned pattern, and to a fixed list no pattern can loosen, before any handler sees it.

No `pinning/RULES.md` or `transport/RULES.md` exists, so the rules live here, numbered **TR-n**:
- the hashed field sets are `docs/canonical-form.md` A11–A13, and the manifest is A9 and A10;
- the protocol lines are `SPEC-MAP.md` RS-*, PR-* and the updated CA, MR, SH and LG rows;
- what a port must keep is in `PORTING.md` beside this file.

Each rule names its test and its deletion row, and every row is in `test/deletion/controls.json`.
- **RP** is `packages/core/test/transport/resources-prompts.test.ts`.
- **PP** is `packages/core/test/pinning/primitives.test.ts`.

## Pinning and construction

- **Pinned like tools.** A resource, template or prompt is admitted only when its hash matches its
  manifest entry: unpinned, drifted, invalid, duplicate and removed mean what they mean for a tool.
  A refused entry is never listed and never served, and strict mode refuses the start naming it.
  Its refusal carries its kind, so it is never named as a refused tool on `tools/call`, and its
  `pin-refused` row names it by a kind token (`resource`, `resource-template`, `prompt`) and its
  pinned identity (`entry`), so the store names it bare (R4).

  A definition is read once, into its canonical snapshot. Its identity, and the count of duplicates,
  come from that snapshot, never from a second read of the definition: a getter cannot hash as one
  identity and count as another (R6). A definition the canonical form refuses is named by the one
  read of its identity, cut to 256 characters with a marker (N4): the inputs read the tag, and a
  template's variables, before the identity.
  - Proof: PP, the unpinned, drift, removed and strict tests, and the round-2 and round-3 tests.
  - Rows: `unpinned-refused`, `drift-refused`, `pin-refused-tool-namespace`, `pin-refused-entry`,
    `admit-identity-from-snapshot`, `admit-refusal-name-once`.
- **`read_only`, checked, never assumed.** A class other than `read_only`, or `elevated: true`,
  refuses the node when it is built, naming the entry. The ceiling and approval do not apply to
  these primitives, so nothing that would need either may register. The capability obligations
  and the domain are a tool's own (`capability/RULES.md`, `containment/`).
  - Rows: `primitive-read-only`, `primitive-elevated-refused`.

## Templates: the one new parsing surface

- **TR-1, RFC 6570 level 1 only.** A template is literals and `{name}` expressions:
  - a name is 1–64 of `A–Z a–z 0–9 _`;
  - an operator (`+ # . / ; ? &`), a modifier (`:n`, `*`), a list (`{a,b}`), an unclosed or stray
    brace, or two variables with no literal between them refuses the template at build.

  The parser refuses an operator on its own, not only through A12's variable-name rule. A template
  whose literals hold a `.` or `..` path segment is refused too (N3): no URI could ever reach it,
  since such a URI is refused before matching.
  - Rows: `template-operator-refused`, `template-adjacent-refused`, `template-literal-dot-segment`.
- **TR-2, the variables are exactly the pinned ones.** A template uses each pinned variable exactly
  once and no other, and has at least one (a template with none is a resource).
  - Row: `template-declared-variables`.

  Two templates with the same literal skeleton (the same literals in the same order) refuse the node
  at build. They could match the same URIs, and which one a URI reached would depend on their order,
  or on one being dropped by its length bound (R7).
  - Row: `template-skeleton-unique`.
- **TR-3, matching.** A requested URI is matched in this order:
  1. as an exact string against the pinned resources;
  2. failing that, it is refused if its path (after the scheme, before any `?` or `#`) has a segment
     that is exactly `.` or `..`. The refusal is the same `Resource not found`, audited as
     `template-uri-refused` with `check: "dot-segment"` (R2). **Defence in depth, not the guarantee:**
     a handler composes from its variables, not from the URI's path, so empty values beside literal
     dots composed `..` through other separators (`:`, `-`), a query or a fragment (R2-prime). The
     guarantee is TR-5's empty-value rule;
     - Row: `template-uri-dot-segment`.
  3. then, by shape against every pinned template. The literal parts must match exactly. Each
     variable takes the shortest span up to the next literal; a last variable with no literal after
     it takes the rest. The URI must end where the template ends.

  Exactly one template may have the URI's shape. If two do, the read is refused and audited
  (`template-ambiguous`), never first-wins.
  - Row: `template-single-match`.
- **TR-4, one decoding, one spelling.** Each span is percent-decoded once, as UTF-8, and refused when:
  - an escape is malformed;
  - a character falls outside ASCII;
  - the bytes are not UTF-8, overlong forms included;
  - it is not the one RFC 6570 expansion of its value: no lower-case escape, no escaped unreserved
    character, no reserved character left raw.

  So a value has exactly one accepted spelling, and re-expanding the decoded values reproduces the
  URI (the property test).
  - Row: `template-canonical-spelling`.
- **TR-5, the fixed refusal list.** A decoded value is refused, whatever its pinned pattern says,
  when it contains any of:
  - nothing at all: the empty value (check `empty`, R2-prime);
  - `/` or `\`;
  - a dot segment: it is `.` or contains `..`;
  - `%`: an encoding inside the value, which is a double encoding;
  - NUL or any other control character (C0, DEL, C1), a format character (bidi overrides,
    zero-width marks), or U+2028 or U+2029.

  **Why the empty value, and why it closes dot segments.** A value that is not empty, is not `.`, and
  holds no `..` always contains a character that is not a dot. Wherever values are concatenated with
  literal dots, by any separator, in a path, a query or a fragment, every run of dots between two
  separators is then either a literal run the template itself holds, or broken by such a character. A
  template whose literals hold a `.` or `..` segment is refused at build (N3). So no handler that
  composes from its variables and its literals can form a `.` or `..` segment.

  An operator cannot loosen this list, and a port must not (`PORTING.md`). It is proven against a
  template whose pinned pattern is `.*`, so the list refuses and the pattern does not.
  - Rows: `template-fixed-refusal`, `template-double-encoding`, `template-empty-refused`.
- **TR-6, the pinned length, then the pinned pattern.** A decoded value is checked in two steps:
  1. against its pinned `max_length`, in code points;
  2. against its pinned pattern. The pattern is anchored whole-value as `^(?:p)$`, so an alternation
     stays inside the anchors. It is compiled once, at build, by the core's schema validator: its
     ReDoS guard applies, and a pattern it refuses refuses the node. It runs in the validation pool
     under the validation timeout.
  - Rows: `template-max-length`, `template-pattern-checked`, `template-pattern-anchored`.

**The one answer.** Every TR-3 to TR-6 refusal gives the same answer before any handler:
- `400` with JSON-RPC `-32602` `Resource not found`, with no `data.uri` (ruled 2026-12-03);
- one audit row, `template-variable-refused`, naming the template, the pinned variable and which
  check refused, never the value.

A URI that matches nothing gets the same answer and no row beyond the transport's `rpc-refused`.
An empty `contents` is never returned for it.

## Prompts

- **TR-7, arguments.** `prompts/get` checks its arguments against the prompt's pinned declarations
  before the handler. They must be an object of strings:
  - a key the prompt does not declare is refused;
  - a missing `required` one is refused;
  - each value is at most `maxPromptArgumentBytes` UTF-8 bytes (default 4,096).

  A refusal is `-32602`. It names the pinned key, never a value and never an undeclared key, which
  is a caller value. An unknown prompt name is `-32602` `Unknown prompt`, with no echo.
  - Rows: `prompt-undeclared-argument`, `prompt-required-argument`, `prompt-argument-string`,
    `prompt-argument-bytes`.
- **TR-8, the static prompt helper.** `staticPrompt` fills `{{name}}` in the text parts of its
  pinned messages, literally and in one pass. A value is never scanned again, so `{{other}}` in a
  value stays as written, and `$&` is text. An embedded resource is content the handler returns,
  never a second read through the resource path.
  - Row: `prompt-substitute-one-pass`.

**Names that are not prototypes.** A variable or argument named `__proto__` is an ordinary name. It
is pinned, checked and passed as an own member: every object keyed by a defined or caller name is
built by `Object.fromEntries`. This was found by the oracle cross-check and is pinned by vectors
A12-11 and A13-8.

## TR-9: one pipeline

`resources/read` and `prompts/get` run through `runCall` in `dispatch.ts`, the same function that
runs `tools/call`'s handler. A second copy would be a second place a step could go missing.

- **Rate limit:** each request takes a token before anything else, as every authenticated request
  does.
  - Row: `rate-limit-refuses`.
- **Tripwire:** a named resource, a template whose shape matched, and a named prompt each count as a
  `read_only` call, before their variables or arguments are checked.
  - Row: `tripwire-counts-primitives`.
- **In-flight slot and handler timeout:** shared with tools, and proven by RP's slot test.
- **Cage:** a fresh one per handler run, from the pinned domain, with a `containment-refused` row
  that names the method and the identity.
  - Row: `cage-undeclared-reach`.
- **The refused sink, never in the clear (A4, the owner's ruling of 2026-12-04).** On a template read
  or a prompt get, a handler can build the path or host it reaches from a caller's value. So the
  `containment-refused` row carries no `sink`; it carries:
  - `sinkDigest`: the keyed digest of the sink, the same digest the row already uses for a URI;
  - `sinkLength`: its length in characters (code points);
  - `variables`: the sorted names of the variables or arguments whose non-empty checked values occur
    in the sink; names only, never values, and `[]` when none.

  `kind` and `fileType` are kept.

  **Every** `resources/read` and `prompts/get` row has this form, a static resource read included. Fix
  round 1 assumed a static read carries no caller value; that is false on the modern era, where MRTR
  input responses carry caller values into any handler (the external red team's R1). So each string
  in the request's input responses counts as a value too, named only `inputResponses` (their keys are
  the caller's). A static read with none has `variables: []`. A tool's row is unchanged (`-2002`,
  outside this WO). In the audit store, `sink` and `variables` are always keyed digests
  (`audit/RULES.md` AU-7).

  Dispatch copies the input responses when it reads the request, ahead of the gate and the handler;
  the copy is the core's, and the handler gets it frozen (N1; CSR-WO-3004 R2-4, `containment/RULES.md` SYS-17): what the core reads of them
  after the handler is what the caller sent, whatever the handler does to what it holds. For a
  resource read or a prompt get, the matcher walks that copy once, when the request is read, and each
  refused reach is checked against the walked set at a cost of at most min(leaves, sink length ×
  distinct leaf lengths), never a fresh walk (N2). For `tools/call` there is no matcher. **Limits
  kept:** the copy and the walk are each one pass over the input responses, which the body cap bounds;
  since R2 they are taken for every request that carries input responses, where before R2 the walk
  waited for a refused reach.
  - Rows: `template-sink-digested`, `prompt-sink-digested`, `resource-sink-digested`,
    `responses-read-once`, `responses-matched-once`.
- **Every row reaches the audit store as itself.** The store's event table (`audit/policy.ts`,
  `audit/RULES.md`) lists `resource-read`, `prompt-get`, `template-variable-refused` and
  `template-ambiguous`, and the primitives' subject fields on the shared events, so none is written
  as `unlisted`.
  - Row: `audit-primitive-events`.
- **Audit:** one row per handler run, `resource-read` or `prompt-get`. Each row carries:
  - the method;
  - the pinned identity: the resource URI, the template name or the prompt name;
  - the outcome;
  - a keyed digest of the variables or arguments, never their values.

  A template read's concrete URI appears only as a keyed digest.
  - Rows: `audit-tool-call-row`, `template-read-uri-digested`.
- **MRTR (modern era only):** request state is bound to:
  - the principal;
  - the method;
  - the identity: the exact URI read, or the prompt name;
  - the digest of the variables or arguments.

  A state is refused on any other method, identity or argument set.
  - Row: `prompt-state-binds-identity`.
- **Mirrored names:** `Mcp-Name` must equal `params.uri` on `resources/read` and `params.name` on
  `prompts/get` (SH-24).
  - Row: `mcp-name-resources-prompts`.
- **Declared only when served:**
  - `resources: {}` is declared when the node serves a resource or a template, and `prompts: {}`
    when it serves a prompt;
  - `subscribe` and `listChanged` are never declared;
  - a node with none of a kind answers that kind's methods `-32601`, as before.
  - Rows: `primitive-methods-gated`, `primitive-capabilities-declared`.
- **Caching:**
  - the three lists and `resources/read` carry `resultType: "complete"`, `ttlMs` and
    `cacheScope: "private"` on the modern era, with four TTL settings validated as
    `toolsListTtlMs` is;
  - `prompts/get` carries none: the caching page does not list it;
  - a `cursor` is refused, since nothing is paginated.
- **Both eras:** the legacy era serves the six methods in its shapes, with no `resultType`, `ttlMs`
  or MRTR. An input request on the legacy era is refused (LG-8).
