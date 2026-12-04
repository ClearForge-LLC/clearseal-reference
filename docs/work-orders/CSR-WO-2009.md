# CSR-WO-2009 — Resources and prompts: pinned, validated and caged like tools

> **Status: fireable.** The gate ruled the primitives in under the completeness bar (architecture §9,
> 2026-09-25). On 2026-12-03 he ruled two more points:
> - pinning is **canonical form version 2**: one manifest pins tools, resources, resource templates and
>   prompts;
> - this PR is **security-critical**: it is parked for the external red team and his ruling, and is
>   not merged on the architect's review alone.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** `main` (currently `39498f1` plus this WO's
docs merge; verify live HEAD).
**Branch:** `wo/CSR-WO-2009`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session, in its own worktree.
**Phase:** P2.
**Phase exit gate:** the conformance suite's scored failures are only the ones `-2010` classed (c).
Every new ingress has its red-proofs and deletion rows.

**Grounds:**
- `docs/northstar.md` N2 (fail closed), N5 (every control proven by its deletion), N6 (no secret or
  deployment identifier).
- `docs/architecture.md`:
  - §9, the resources/prompts row;
  - §5, *Completeness bar*, *Containment matching* and *Canonical form*;
  - §10, the 2026-12-03 row this WO's docs PR adds.
- `docs/canonical-form.md`: A6 (the hashed field set), A7, A8, A9 and A10 (*any change to the hashed
  field set makes a new version*).
- `CSR-WO-2010` FEEDBACK (in `e2bf41a`), findings D1–D5. These are the scenarios this WO turns green,
  and the text each one rests on.
- `transport/SPEC-MAP.md`: SH-24 (`Mcp-Name` for `resources/read` and `prompts/get`) and MR-1
  (`InputRequiredResult` on `tools/call`, `resources/read` and `prompts/get`).
- Seams:
  - `transport/dispatch.ts`: `route` (:205–250), `callTool` (:260–318), `NAMED` (:41),
    `checkNoCursor`;
  - `transport/config.ts` (`toolsListTtlMs` :80, :94, :116);
  - `pinning/manifest.ts`, `pinning/canonical.ts`, `pinning/gate.ts` and `pinning/registry.ts`;
  - `packages/core/schemas/manifest.schema.json`;
  - `packages/core/test/conformance/fixture-server.ts`;
  - `pins/teaching.json`.

> **What this is:** the server's three remaining primitives, built so that no new way in is weaker
> than `tools/call`.
>
> **A resource read, a template read and a prompt get each work like a read-only tool call.** Each
> has:
> - a pinned descriptor with a capability tag;
> - arguments validated before the handler;
> - a fresh cage from its pinned domain;
> - one audit row;
> - the same rate limit, tripwire, in-flight slot and timeout as `tools/call`.
>
> **Template variables are the one new kind of argument.** They come out of a URI, so each one is held
> to a pinned pattern before any handler sees it.
>
> **Not in this WO:** subscriptions, `completion`, SSE progress, the Tasks extension, icons and
> annotations, and pagination. All are in §4.

**Cadence:** build. One PR, parked: it waits for the external red team and the gate's ruling (status
above).

## 1. Scope

### Pinning: canonical form version 2

1. **The hashed field sets.** `canonical-form.md` gains A11 (resource), A12 (resource template) and
   A13 (prompt). Each is built by A6's generating rule (a field the node serves or decides on is
   hashed) and uses A1–A5, A7 and A8 unchanged.
   - **Resource:** `uri`, `name`, `description`, `mime_type`, plus the seven capability-tag fields.
   - **Resource template:**
     - `uri_template`, `name`, `description` and `mime_type`;
     - `variables`: an object mapping each template variable to `{ "pattern": <string>, "max_length":
       <integer> }`;
     - the seven capability-tag fields.
   - **Prompt:**
     - `name` and `description`;
     - `arguments`: a set of `{name, description, required}`, sorted by name under A7;
     - the seven capability-tag fields.
   - **What is served is exactly what is hashed.** No `title`, `annotations`, `icons` or `size` is
     served, as for tools (`PinnableTool` carries no `title`).
   - **The capability tag:** for all three, `capability_class` must be `read_only`. Anything else is
     refused when the node is built, naming the entry.
   - **`containment_domain`** follows *Containment matching* exactly as for tools.
2. **The manifest, version 2.**
   - `manifest_version: 2`, `canonical_form_version: 2`. Four arrays: `tools`, `resources` (entries
     `{uri, resource_hash}`, sorted by `uri`), `resource_templates` (`{name, template_hash}`) and
     `prompts` (`{name, prompt_hash}`).
   - `manifest_hash` covers `{canonical_form_version, tools, resources, resource_templates, prompts}`.
     An empty array is present, never omitted (A8).
   - Identities are unique within each array: a URI, a template name, a prompt name. A duplicate is a
     `ManifestError`.
   - A version-1 manifest is refused by A10-1, with a message that names `pins regenerate`.
   - `manifest.schema.json` is updated, and `pinning/cli.ts` writes version 2.
3. **Tool hashes do not move.**
   - A test computes every A1–A9 tool vector under version 2 and asserts its `tool_hash` byte for byte
     against version 1.
   - Only manifest-level vectors change (the version is inside the hash, A10-2). FEEDBACK lists every
     vector that changed and why.
   - `pins/teaching.json` is regenerated (empty arrays for the new primitives; the teaching edition
     gains none here, see `-2005`).
4. **Drift.** The pin gate treats the new entries as it treats tools:
   - a descriptor whose hash is not pinned is refused at registration, and the start-up log names it;
   - a pinned entry with no registration is reported as the tools' missing-entry case is;
   - a refused entry is never listed and never served.

### Serving

5. **Declared capabilities.** `server/discover` (and the legacy `initialize`) declare `resources: {}`
   and `prompts: {}` only when at least one of that kind is registered.
   - `subscribe` and `listChanged` are never declared (§4).
   - A node with none of a kind answers that kind's methods `-32601` as today, so `main`'s behaviour
     for such a node is unchanged.
6. **The list methods.**
   - `resources/list`, `resources/templates/list` and `prompts/list` return the pinned, registered
     entries, in manifest order.
   - Each carries `resultType: "complete"`, `ttlMs` and `cacheScope: "private"`, as `tools/list`
     does. That closes D3.
   - Their TTLs are three new config settings, validated as `toolsListTtlMs` is (:116), with the same
     default.
   - A `cursor` is refused as `tools/list` refuses one (`checkNoCursor`).
7. **`resources/read`.**
   - The URI is matched first against the pinned resources' URIs, as exact strings.
   - If none matches, it is matched against each pinned template; the rules are in item 9.
   - **No match:** `400` with JSON-RPC `-32602` `Resource not found`, before any handler. There is no
     `data.uri`, since the server echoes no caller value: this is ruled, and D5's SHOULD is the
     suite's, not the text's.
   - An empty `contents` is never returned for a URI that matched nothing.
   - **A match** goes through §1.11's pipeline with the resource's handler. Its result is the spec's
     `ReadResourceResult`: `contents` of text or base64 `blob`, each carrying the requested `uri` and
     the pinned `mime_type`, and bounded by the existing response limit.
8. **`prompts/get`.**
   - The name is matched exactly against the pinned prompts. An unknown name gets `-32602` with no
     echo.
   - **Arguments:**
     - `arguments` must be an object of strings;
     - a key not declared is refused;
     - a declared `required` argument that is missing is refused;
     - each value is bounded by a new setting, default 4,096 bytes;
     - a refusal is `-32602`, naming the argument key (pinned, so not a caller value) and never the
       value.
   - The result is `GetPromptResult`.
   - **A static prompt helper.** It substitutes `{{name}}` placeholders in the pinned handler's text
     parts with the argument values, literally and in one pass: a value containing `{{other}}` is not
     expanded again. It is tested.
   - Content may be text, image or an embedded resource, as the conformance fixtures need. An embedded
     resource is content the prompt's handler returns. It is never a second read through the
     resource path.
9. **Templates: the one new parsing surface.**
   - **Only RFC 6570 level 1 is supported:** `{var}`, simple string expansion. Any other operator
     (`+`, `#`, `.`, `/`, `;`, `?`, `&`), a modifier (`:n`, `*`) or a malformed brace refuses the
     template when the node is built.
   - **Matching is literal.** The literal parts of the template must match the URI exactly, and each
     variable takes the shortest span up to its next literal. Two adjacent variables with no literal
     between them refuse the template when the node is built.
   - **Each extracted value is percent-decoded once**, then checked:
     - against its pinned `max_length`;
     - against its pinned `pattern`, compiled once by the core's schema validator, so its ReDoS
       bounds apply, and anchored whole-value;
     - before any handler sees it.
   - **A value that contains `/`, `\` or `..` anywhere, a `%` after decoding (double encoding), NUL,
     or a control, format, line-separator or paragraph-separator character is refused whatever the
     pattern says.** Each value must also be spelled canonically: unreserved characters raw, every
     other byte as uppercase `%XX` of its UTF-8. That is a fixed rule, not a pattern the operator can
     loosen. A URI that matches a template's shape but fails a variable gets `-32602`
     `Resource not found`, the same answer as no match.
     *(Amended 2026-12-04 to match the build. The first wording named `..` only as a decoded value and
     said nothing of format characters, double encoding or spelling; the build refuses all of these,
     and the gate kept the wider list.)*
   - **The handler receives the decoded variables as its arguments object.** It runs inside its cage,
     so a value that passed every check still cannot reach outside the pinned domain.
10. **Mirrored names (SH-24).**
    - The existing check covers both methods: on the modern era, `Mcp-Name` must equal `params.uri`
      for `resources/read` and `params.name` for `prompts/get`.
    - Absent or mismatched gets `400`/`-32020`. Legacy validates when present.
    - Tests prove each, now that the methods are served.
11. **One pipeline.** `resources/read` (resource and template) and `prompts/get` reuse `callTool`'s
    controls through a shared path, not a copy:
    - the rate limit and tripwire, under the same per-principal accounting;
    - the in-flight slot and the handler timeout;
    - a fresh cage from the pinned domain, with `containment-refused` rows;
    - **one audit row per handler run**: `resource-read`, `prompt-get`. Each carries the method, the
      pinned identity (the resource URI, template name or prompt name) and a keyed digest of the
      arguments or variables, never their values. A template read's concrete URI is digested, not
      logged.
    - The ceiling and approval do not apply: everything here is `read_only`. A test proves a
      registration with any other class is refused, so that `read_only` stays true rather than assumed.
12. **MRTR (MR-1, D4).** `resources/read` and `prompts/get` may return `InputRequiredResult` on the
    modern era.
    - Request state is bound to `{principal, method, identity, argument digest}`.
    - A `requestState` minted for one method, identity or argument set is refused on any other: a
      `tools/call` state replayed on `prompts/get`, and the reverse, are both tested.
    - Never on the legacy era (LG-8).
    - The fixture server gets the prompt the suite's `input-required-result-non-tool-request` scenario
      calls.
13. **Both eras.** The six methods are served on the legacy era in its shapes, without `resultType`,
    `ttlMs` or MRTR, as the legacy tools path is. A test for each method on each era.

### Fixtures and docs

14. **The conformance fixture server** registers the resources, templates and prompts that the suite's
    D1–D5 scenarios call, under the suite's names, pinned like everything else. Test data stays
    generic: the suite's own `test://` URIs, nothing resembling a real path, host or person (N6).
15. **Docs.**
    - `canonical-form.md`: A11–A13 with vectors, and A10 rewritten for version 2.
    - `SPEC-MAP.md`: every resources and prompts row moves to **impl** or a stated refusal, with its
      reason.
    - Rules files: `pinning/` and `transport/` gain the rules this WO adds, each numbered. A
      `RESOURCES.md` is created only if no existing RULES file fits.
    - `PORTING.md`: the template rules and the fixed refusal list, so a port does not loosen them.

## 2. Invariants

- **N2, fail closed:**
  - a URI or prompt that is unpinned, unregistered or unmatched never reaches a handler;
  - a template variable is checked before its handler sees it;
  - a version-1 manifest is refused.
- **N5:** every new control has a deletion row (§3).
- **No new ingress is weaker than `tools/call`:** every control in §1.11 applies, each proven by a
  test against the new method.
- **Tool hashes are unchanged** (§1.3). Only manifest-level vectors move.
- **Protected surfaces:** `auth/`, `provenance/`, `approval/`, `ceiling/` and `capability/` diff to
  empty, except that `capability/` may export the `read_only` check it already has. `pinning/` and
  `transport/` change only as §1 says.

## 3. Tests / acceptance

- **Conformance.** The suite pinned in `-2010` (`0.2.0-alpha.12`, `--requirements 2026-07-28`),
  against the fixture server:
  - every D1–D5 check passes, or is a warning FEEDBACK justifies by quoting the text (D5's
    `data.uri`);
  - the only scored failures left are D6 and D7;
  - before and after counts in FEEDBACK, each run three times.
- **Red-proofs, each failing on `39498f1`'s behaviour or on a stub:**
  - an unpinned resource, template or prompt refused at registration;
  - a pinned entry's descriptor edited and refused as drift;
  - a non-`read_only` tag refused;
  - for each of the encoded forms of `/`, `\`, `..`, NUL and a control character (raw,
    percent-encoded, double-encoded), a template read refused, before the handler (the handler records
    whether it ran);
  - a value over `max_length` or off-pattern refused;
  - a template with an unsupported operator refused when the node is built;
  - an undeclared prompt argument and a missing required one refused;
  - a literal `{{x}}` in a value not expanded;
  - `Mcp-Name` mismatch and absence on both methods;
  - a cross-method `requestState` refused;
  - a template handler reaching outside its domain refused by the cage, with a row;
  - each method counted by the rate limit (`429` at the limit) and by the tripwire;
  - no audit row carrying an argument or variable value (the canary pattern `-2002` uses).
- **Deletion rows** for each control above. `--self-test` and the coverage detector stay green, and
  the shard count is re-sized by the five-minute rule if the job grows.
- **Property tests,** in the style of `test/pinning/properties.test.ts`:
  - each new hashed object's canonical bytes are stable under key reordering;
  - a change to any hashed field changes the hash;
  - template matching never accepts a URI whose re-expansion from the extracted values differs from
    the input.
- `npm run check`, lint, the leak gate (all three modes) and every existing test are green. A changed
  test is listed in FEEDBACK with the item that changed its rule.

## 4. Scope fence

Not in this WO:
- `resources/subscribe`, `listChanged` notifications and `subscriptions/listen`;
- `completion/complete` (D6) and SSE progress (D7);
- the Tasks extension (D9, `-0101`);
- pagination;
- RFC 6570 levels 2–4;
- `title`, `annotations` and `icons`;
- the teaching edition's own resources or prompts (`-2005`);
- signing the manifest (release integrity, unplaced);
- scopes (D11).

Dual support for manifest version 1 is also out: version 1 is refused.

## 5. Adversarial pass

A fresh subagent attacks the head, with every probe on loopback. It tries to:
- reach a handler with an unpinned or drifted entry;
- smuggle a path separator, dot segment, NUL or control character through a template variable by any
  encoding, including overlong UTF-8 and mixed-case percent escapes;
- make the matcher pick a different template or a different split of the same URI;
- get a prompt argument value expanded or interpreted;
- replay request state across methods or identities;
- get a caller value echoed in an error;
- tell an unpinned URI from a pinned one by status, body or timing;
- exhaust the server through list or read methods past the rate limit.

Record every finding with its severity, fixed or not.

## 5a. Reduction pass

Diff-sized. The shared pipeline of §1.11 must replace duplication, not add a second copy of
`callTool`'s steps.

## 6. Upward feedback

Write `FEEDBACK.md` after a promote-or-needs-none pass on `-2012a`'s FEEDBACK. Lead with:
- the conformance before and after;
- the table of changed vectors;
- how §1.11's pipeline is shared;
- the template matcher's grammar as built.

Then the standard schema, gates, and *deliberately not built*. Mark the PR's body **parked for the
external red team**.

## 7. Flag-and-stop

- Any tool hash that changes.
- A need to touch `auth/`, `provenance/`, `approval/` or `ceiling/`.
- A conformance scenario that can pass only by serving something unpinned, echoing a caller value, or
  accepting a non-`read_only` class.
- A template feature the conformance suite needs beyond RFC 6570 level 1.
- Any path where a handler runs before its arguments or variables are checked.
- A real address, host, path, person or deployment identifier anywhere in the diff.

## 8. Kickoff prompt

`/goal`:
> Resources, resource templates and prompts are served under canonical form version 2. Each is pinned,
> read_only, validated before its handler, caged and audited like a tool call. Template variables are
> held to pinned patterns and a fixed refusal list. Every tool hash is unchanged. The conformance
> suite's resources and prompts scenarios pass, and each new control has a deletion row that turns the
> suite red. Parked as one unmerged PR from wo/CSR-WO-2009 for the external red team.

Kickoff:
- **Sync:** fetch; branch `wo/CSR-WO-2009` from live `main`; confirm this WO is on `main`. Cadence:
  build.
- **Read first:**
  - this WO;
  - `canonical-form.md` A6–A10;
  - `pinning/manifest.ts` and `pinning/gate.ts`;
  - `dispatch.ts` :205–318;
  - `-2010`'s FEEDBACK D1–D5 (`git show e2bf41a:FEEDBACK.md`);
  - the `2026-07-28` resources, prompts and caching pages.
- **Gates:** flag-and-stop is §7. Commit each numbered item, or each tight group of items, on its
  own. Push at each green checkpoint.
- **Report:** the PR link, the conformance before and after, and the changed-vector table.
