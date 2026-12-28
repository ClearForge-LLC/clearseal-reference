# Changelog

All notable changes to this repository are recorded here, in the
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format. **Every work order updates this
file**, with one entry per work order, written from its pull-request title.

**Versions and tags.** Tags are `v0.<n>` until the first edition is proven on a host, and `v1.<n>`
after. Tags are annotated and created by the architect at phase boundaries, never by a work order.
Every tag's entry records the tagged commit beside it as
`ClearForge-LLC/clearseal-reference@<full commit SHA>`, in exactly that plain form and not as a
commit link, so a consumer can pin either the tag or the commit. A commit cannot contain its own
SHA, so the entry is completed in the first commit after the tag. A release carries the packed
tarballs and their signed build-provenance attestation. Verify a tarball against its tag and the
provenance workflow, not just this repository, because pull-request dry runs of that workflow
produce attestations too: `gh attestation verify <tarball> --repo
ClearForge-LLC/clearseal-reference --source-ref refs/tags/<tag> --signer-workflow
ClearForge-LLC/clearseal-reference/.github/workflows/provenance.yml`.


## Tags

The tags so far, each beside the commit it names. These lines record tags that already exist; no entry below moved.

- `v0.1`: `ClearForge-LLC/clearseal-reference@92ef214661544ed22e8e471f9feac7e8e2f1a8ce`
- `v0.2`: `ClearForge-LLC/clearseal-reference@9421cce7f076edca488bc30161d7d6b41e1a7cc0`
- `v0.3.0-rc.1`, a pre-release, frozen for an outside review: `ClearForge-LLC/clearseal-reference@26f9bfece93090bf337b9bf3a2161f509e92ce1d`
- `v0.3.0-rc.2`, a pre-release: `ClearForge-LLC/clearseal-reference@9881a282c9481948fc3ff7ac694238ea4bcbd72c`
- `v0.3.0-rc.3`, a pre-release: `ClearForge-LLC/clearseal-reference@35d061b07dfa4de6a40e9840510a5d2f2d916bd7`

## [Unreleased]

### Added

- **CSR-WO-0000:** repository skeleton: workspaces, TypeScript, lint, tests, and CI that can go red.
- **CSR-WO-0001:** the leak gate: tree, history and self-test, with a leak-gate CI job.
- **CSR-WO-0000a:** skeleton corrections: ESLint 10, suppression policy, built exports.
- **CSR-WO-0002:** governance and supply chain: `SECURITY.md`, `CODEOWNERS`, this changelog,
  `CONTRIBUTING.md`, a bill-of-materials job, a reporting vulnerability-audit job, tag-triggered
  build provenance, and dependency-update automation.
- **CSR-WO-1005:** the transport, owned: one stateless Streamable HTTP POST endpoint serving MCP
  `2026-07-28` natively and the legacy `2025-11-25` handshake as a pure function, with no session,
  every limit enforced and tested in this layer, JSON Schema 2020-12 argument validation,
  `x-mcp-header` handling, HMAC-sealed MRTR `requestState`, and a refuse-all verifier seam.
  `packages/core/src/transport/SPEC-MAP.md` maps it to the specification.

- **CSR-WO-1002:** containment.
  - `containment_domain` entries are parsed under three schemes (`fs:`, `host:`, `svc:`); a
    malformed or non-canonical entry is refused at construction, never fixed.
  - A `Cage` interface; the core's `RecordingCage` enforces the domain in-process and records every
    reach.
  - N7 at construction: `arbitrary_exec` is refused a domain, and refused outright while
    `EXEC_TOOLS_FORBIDDEN` is on, which is the default.
  - `tools/call` runs every handler inside a per-call cage and refuses an undeclared reach.
  - A reusable reach harness for editions.
- **CSR-WO-1007b:** the core owns the process entry (the H1 re-test's H-1).
  - `clearseal-node`, a core executable, is the only way a node starts. It reads every operator
    setting — `CLEARSEAL_EDITION`, `CLEARSEAL_MANIFEST`, `PIN_STRICT`, `EXEC_TOOLS_FORBIDDEN`,
    `AUTH_*`, `AUDIT_*`, the request-state key and the transport's settings — into one frozen
    snapshot, reads and hashes and parses the manifest, and opens the audit store, **before** it
    imports the edition. The edition is named by package, never by path.
  - `startNode` takes the snapshot and the edition's two values, and no core code reads
    `process.env` after the capture. A test rewrites the environment after capture and shows every
    setting, and the running node's own configuration, unchanged; an inventory names every
    `process.env` read in the core's source.
  - Editions lose `bin/`: an edition imports types from the core and holds no core value at all.
  - The supply-boundary checker reads every file an import can reach, extensions or none, and
    refuses an import into the edition's `test/` or `node_modules/`, an import to any file it did
    not read, and a package entry it did not read.
  - `manifest-loaded` is written only after the manifest parses; a manifest read but refused writes
    `manifest-refused` with the same path and hash. A manifest renamed or replaced under its path is
    refused as a file that changed, not as a symbolic link.
- **CSR-WO-1007c:** the node entry, finished (the H1 re-test #2's M-1 and its two Info items).
  - The installed `clearseal-node` command starts a node. The entry carries a `#!/usr/bin/env node`
    line, and its main-module check compares real paths on both sides, so npm's bin link, the
    Windows `.cmd` shim and `node <link>` all start one. A test packs the core and the teaching
    edition, installs them with npm into a temporary prefix, and runs the command both ways on both
    runners.
  - Before the settings snapshot, the entry refuses a process started with a module-loading flag,
    from `NODE_OPTIONS` or the command line: `--import`, `--require`/`-r`, `--loader`/
    `--experimental-loader`, `--experimental-config-file`/`--experimental-default-config-file`,
    `--snapshot-blob`, `--experimental-package-map`, `-e`/`--eval`, `-p`/`--print`, and `--test`,
    `--test-reporter` and `--test-global-setup`. The refusal names the flag and where it came from.
    Other flags are allowed.
  - The supply-boundary checker makes any syntactic diagnostic TypeScript reports for an edition
    file a finding, naming the file, the line and the diagnostic, so `import source m from "X"` no
    longer hides `X` from the import rules. A `package.json` that declares a script npm runs on
    install (`preinstall`, `install`, `postinstall`, `prepublish`, `preprepare`, `prepare`,
    `postprepare`, `dependencies`), or a `binding.gyp`, is a finding.
  - The teaching README tells operators to install editions with scripts disabled and to start
    `clearseal-node` without a module-loading flag.
- **CSR-WO-2001:** approval: a grant bound to one call, redeemed once, decided on a channel the
  caller cannot reach.
  - A tool pinned `elevated` runs only after a different principal approves that exact call. The grant
    binds the principal, the tool, the canonical argument digest and an expiry, and it is redeemed
    once. A decline is terminal, and the approver can never be the requester.
  - Without a grant the call answers *approval pending* with a request id, and its handler is never
    entered. The caller re-invokes with the id in `_meta`. An optional bounded wait lets a fast
    decision complete in one call.
  - Decisions are made on a second listener with its own address and port. A person decides through
    a one-time link plus a short code, which only the notifier (stderr or an https webhook) receives. A
    delegated approver presents the core's verifier's token for a distinct audience. An approval that
    discharges Rule-of-Two is decided by a person only (the standard §3).
  - The construction refusal of `elevated` tools lifts only when `APPROVAL_BACKEND` is configured in
    the settings snapshot. Every step is audited without a link, a code or an argument value.
  - Red-team amendment (APR-18…APR-24). The approver's view and the notifiers show every invisible
    or control code point as a visible `\u{XXXX}` escape. The bounded wait is capped per principal
    and in all, so waiting calls cannot take the slots other calls need. Self-approval is compared
    on identities (case, width, white space and invisible code points folded). The approval
    listener is rate limited per remote address, and unauthenticated refusals are audited as one
    row per window. Its same-address check compares resolved addresses and wildcards. Another
    principal's request id answers `unknown`.
  - The architect's ruling of 2026-09-30 (APR-25…APR-29). `X-Forwarded-For` is believed only from a
    trusted proxy (`APPROVAL_TRUSTED_PROXIES`). A valid approver is never throttled by its address:
    only failed requests are charged to it. The per-link wrong-code cap burns a link in its own
    audited row. An IPv6 address is keyed by its /64. The escape helper also escapes the backslash.
- **CSR-WO-2007:** tripwire and rate limit, as two controls.
  - A per-principal rate limit after authentication (`packages/core/src/rate-limit/`): a token bucket
    per verified principal. Every authenticated request takes a token before a capacity slot is taken
    or the body is read. Over budget, the principal gets `429` with `Retry-After` (whole seconds,
    rounded up) and a JSON-RPC error, and one `rate-limited` audit row is written. Every other
    principal is served.
  - A read-burst tripwire (`packages/core/src/tripwire/`): per principal, it counts `tools/call`s that
    name an admitted tool whose pinned class is `read_only`. It writes exactly one `tripwire-read-burst`
    row per burst and re-arms after a quiet period. It refuses, delays and alters nothing.
  - Both run on an injected monotonic clock and hold bounded state. At the cap, a newcomer goes
    untracked, and one `principal-state-full` row says so. Their `RATE_LIMIT_*` and `TRIPWIRE_*`
    settings are read in the settings snapshot and validated before start.
- **CSR-WO-2002:** the audit store behind the audit seam.
  - `packages/core/src/audit/`: the `AuditStore`, `AnchorSink` and `Signer` interfaces; a
    JSON-lines store whose rows (`{ seq, time, event, principal, fields, prev }`, canonical JSON)
    each hash their predecessor and carry a principal; a file anchor and an in-memory anchor.
    `RULES.md` lists each rule (AU-1 to AU-24) with its red-proof and the event/field table.
  - Arguments never enter a row. Every call that reaches a handler writes one `tool-call` row with
    `args: "hmac-sha256:<kid>:<base64url>"`, keyed by the operator's digest key over the core's
    canonical argument digest. Every field is written bare only if the event table lists it and its
    value is of the listed kind; anything else is a keyed digest, including a containment sink.
  - Signed Ed25519 checkpoints go to the anchor every N rows or T seconds (defaults 100 and 300)
    and on close. `npm run audit -- verify` names every edited, removed, reordered or inserted row,
    a non-canonical row, a truncation behind a checkpoint, a head mismatch, an unknown kid, a key
    used outside its window, a bad signature and a replayed checkpoint; a torn final line is its
    own kind (exit 3).
  - `startNode` refuses to start without the `AUDIT_*` configuration (the same file checks as the
    manifest); `AUDIT_STORE=seam-only` is the development exception and writes a loud
    `audit-unanchored` row. `manifest-loaded` is the run's first row. A development key script,
    `scripts/audit-dev-keys.mjs`, is labelled not for production.
- **CSR-WO-1007a:** the operator names the manifest (the H1 re-test's F1 and F2).
  - `startNode({ definitions, configSchema })` reads the approved manifest from `CLEARSEAL_MANIFEST`
    (required; an absolute path or `file:` URL to a regular file with no link on the way), reads it
    once, and writes one `manifest-loaded` audit line with its path and the SHA-256 of the bytes the
    gate parses. An edition that passes anything else, a manifest path above all, is refused, and an
    edition's configuration may not claim the core's variable prefixes.
  - Editions export definitions and a configuration schema only. The teaching edition's `bin/`
    imports its own package entry by name; `pins/teaching.json` is the manifest an operator points
    `CLEARSEAL_MANIFEST` at.
  - The supply-boundary checker, stated as defense in depth: `import.meta` is banned outright;
    `bin/` imports only `startNode` and the edition's own entry; the export check's child reports
    through a line authenticated by a nonce it reads on stdin before the entry loads, and anything
    short of one well-formed authenticated report is a failure.
  - The P1 evidence reproduces F1 and F2 end to end, as real nodes started by their own `bin/`, and
    shows each refused at start against the committed manifest.
- **CSR-WO-2000:** the capability obligation, enforced at registry construction (the first P2
  control).
  - `capability/ladder.ts` computes a frozen obligation from each tool's frozen tag: which
    compensating controls it requires and forbids, each with its rule. It is pure and total over the
    four rungs and three booleans, and a table test enumerates all 32 combinations.
    `capability/RULES.md` quotes the standard's sentence for every rule.
  - The pinned registry refuses construction when a tool does not meet its obligation, naming the
    tool and the rule. Rule-of-Two is refused for an untrusted-facing `state_change` tool with
    neither a non-empty containment domain nor approval, and for an untrusted-facing
    `arbitrary_exec` tool without approval. `owned_state` auto-discharges it.
  - `owned_state` must pin a one-line `recoverability_basis` of at most 120 code points: no line
    terminator, control, format, invisible or unassigned character, and at least one letter or
    digit. No other rung may carry a basis.
  - Any `elevated` tool is refused, because no approval backend exists until CSR-WO-2001.
  - Thirteen control-deletion rows, one or more per rule.
- **CSR-WO-1007:** the core owns node assembly (the P1 exit red-team's H1).
  - `startNode` is the one public path from an edition's definitions to a serving node. It reads
    the configuration through the edition's schema, reads the committed manifest file (an absolute
    path or `file:` URL to a regular file, opened once with no link anywhere on the way), builds the
    gate and the registry itself, and starts the transport.
  - The teaching edition exports `definitions`, `manifestPath` and `configSchema`; its `bin/` calls
    `startNode` with those three. The notes root and the manifest are no longer environment
    variables.
  - The supply-boundary checker's rules hold under aliasing. Editions import only types from the
    core, and `startNode` in `bin/`. No reference to `process` in any form. `import.meta` only as
    `new URL(<literal>, import.meta.url)` naming a `.json` in `pins/`. No property of a core namespace.
    No type import used as a value. The H1 plant and fourteen variants each turn it red.
  - The P1 evidence test audits each refusal and refuses a name, a link and a FIFO at the cage.
  - The key-set request states `rejectUnauthorized`, so `NODE_TLS_REJECT_UNAUTHORIZED=0` cannot turn
    off its certificate check, and an `AUTH_JWKS_URL` with a user name or password refuses start.
- **CSR-WO-2008:** the control-deletion job (N5).
  - `test/deletion/controls.json` names 45 built controls. Each row has a reviewed stub (a patch
    that deletes the control) and the specific tests that must fail. The rows cover every *built*
    §8 row and every P1 exit-gate clause.
  - `scripts/control-deletion.mjs` applies each stub to a throwaway copy of the tree, with its own
    workspace links, and requires every named test to fail by assertion. A test that stays green,
    fails some other way, or never runs, or a stub that no longer applies, fails the job and names
    its row. The unpatched copy must pass the same tests first.
  - `--self-test` proves the runner fails a no-op stub, a stale stub and a build-breaking stub.
  - The `control-deletion` CI job runs it on every push and pull request. It is not a required
    check.
- **CSR-WO-1004:** the teaching edition's skeleton, and the supply-boundary test.
  - `packages/teaching`, a thin edition that depends on `@clearseal/core` through its package entry
    only. It exports tool definitions, its manifest path, a configuration schema and a `start()`
    scaffold, each declared by kind in its `package.json`.
  - `notes.read`: `read_only`, `untrusted_input_facing`, contained to the notes root, and reading
    through its cage only. It is pinned in the committed `pins/teaching.json`, with a drift test.
  - The supply-boundary test in the core's suite holds every edition under `packages/` to the
    enumerated kinds, and reads their source for imports outside the core's entry and for controls
    built at home. Three planted editions show it red.
  - `packages/teaching/test/p1-exit.test.ts` runs every P1 exit-gate clause, each against a real
    teaching node or as the core suite that proves it.
- **CSR-WO-1003:** the resource server's token verifier, AS-agnostic.
  - `packages/core/src/auth/CHECKS.md` lists every check, from RFC 8725, RFC 6750, RFC 9728 and
    the MCP authorization page, each with its negative test.
  - `JwtVerifier` is configured by `AUTH_ISSUER`, `AUTH_JWKS_URL` and `AUTH_AUDIENCE`, and the
    node refuses to start without them. It verifies ES256, EdDSA and RS256 with `node:crypto`
    only; no JOSE library is a runtime dependency. `none` and HMAC are refused before any key is
    looked up. `aud` is one audience, string-equal. The skew is a stated constant. The principal's
    id is the token's `sub`.
  - The key-set client is HTTPS only, cached for a TTL, refetches once per window on an unknown
    `kid`, serves a valid cache when the issuer is down and refuses with a cold one. It is capped at
    64 KiB and 32 keys, with a 3 s timeout.
  - Every `401` names the RFC 9728 metadata document. A failed token adds `error=invalid_token`;
    the reason goes to the audit seam only. A token offered in the query or a form body as well is
    `400 invalid_request`. The resource URL must be configured.
  - The principal's id is on every call-scoped audit line, including a containment refusal that
    fires after the handler returned.
  - An in-process HTTPS test issuer keeps the suite off the network. A dev harness
    (`packages/core/dev/oidc`, not for deployment) runs one end-to-end call against
    node-oidc-provider, a dev dependency pinned exactly.
  - `RefuseAllVerifier` is removed.
  - From the external red team: every HTTP-level refusal the transport sends writes exactly one
    audit line with a one-word reason and the principal once known. An RSA key is used only with an
    odd exponent of at least 65537 and a 2048 to 8192 bit modulus, which closes an e = 1 forgery.
    Token and key-set bytes decode as strict UTF-8.
- **CSR-WO-1001:** the pin gate. A node serves a tool only when its hash matches the approved
  manifest.
  - The manifest format and schema carry `build` slots, present but not enforced.
  - `PinGate` admits only matching definitions; drifted, unpinned, removed, duplicated and invalid
    definitions are refused by name.
  - The registry can be built only from the gate's admission, and the transport serves only that
    registry.
  - `PIN_STRICT`, on by default, stops the node on any refusal. A missing manifest stops it
    whatever the setting.
  - The operator path is `npm run pin -- diff | approve --yes | verify`.
  - The cross-repo detector compares the standard's §3 list with `canonicalFieldSet()`.
  - `PlaceholderRegistry` is removed.
- **CSR-WO-1000:** the canonical form, specified, ratified, then implemented from the
  specification.
  - `docs/canonical-form.md` has ten rules, ratified 2026-09-26: RFC 8785 as the JSON layer,
    numbers, strings without Unicode normalization, description normalization, names, the
    ten-field hashed set, sets, absent/null/empty, both hashes, and versioning.
  - The ten rules were amended before release: A1 limits nesting to 512 levels, A2 states that a
    literal is rounded to the nearest double, and A3 and A4 check the description both as given
    and after normalization.
  - `packages/core/src/pinning/canonical.ts` owns its JCS layer, with no dependency.
  - An independent Python oracle is the only writer of the 69 vectors in
    `packages/core/test/vectors/canonical-v1.json`. CI regenerates them and fails on any
    difference.
  - Property tests cross-check both implementations.
  - `test:subset` holds every gate-read field inside the hash.

- **CSR-WO-2015:** the structural approval view: the node states the shape of what is asked
  (security-critical; parked for the external red team).
  - The confirm-URL's `show` and the delegated approver's view carry a node-written `shape` of the
    call, first: the top-level argument count, the call's members, and one line per value at every
    depth with its type and length, and each key's length and scripts before its name (APR-36). A
    call nested deeper than the shape describes is refused approval (`too-large`).
  - The ` (deleted)` leaf check folds as APR-21 does: ignorables, NFKC and case (CNT-1).
  - A look-alike's voucher must resolve to one script or augmented set (APR-34).
  - The teaching tour gains step 13: a key forged inside a string.
- **CSR-WO-2017, with CSR-WO-2017a:** every core event audited by name; one principal cannot hold the node;
  operator files outside every root.
  - The audit table lists all 60 event names the core emits, each with its principal and fields' kinds
    (AU-26); a parser-based scan fails on a name the table lacks, and an end-to-end test writes every
    event through the store. A window row nobody authenticated caused is by `unauthenticated`, `for` the
    window's principal (WIN-20).
  - One principal holds at most `RATE_LIMIT_MAX_IN_FLIGHT_PER_PRINCIPAL` in-flight requests, default 4,
    up to 16 (RL-10).
  - Start is refused when a file the node reads or keeps is inside a tool's containment root (CNT-12).
  - The confirm-URL decides only after `show` (APR-38); the approval listener refuses a foreign
    `Origin` and a non-JSON body (APR-39); `NAMED` and `INPUT_CAPABILITY` are read by own member.
  - The control-deletion baseline decides on no wall-clock verdict.
- **CSR-WO-3003:** the core seams the Linux edition needs (the gate's G1 to G3, the architect's F2, F4, F6, F7).
  - A core-owned systemd binding behind `cage.service`: `show`, `restart` and `journal` for a pinned unit only.
    Each runs a fixed, root-owned program, checked at start and before every spawn, with a fixed argument vector.
    There is no shell, the child's environment is `LANG=C` alone, and every call has a timeout and an output cap.
    Each call is a `service-call` audit row. A node with an `svc:` entry refuses to start where the binding
    cannot open. The reach harness admits the binding's own marked spawn for a declared unit and nothing else
    (SYS-1 to SYS-12).
  - The journal as the audit anchor: `AUDIT_ANCHOR_SINK=stdout-journal` writes each checkpoint to the process's
    own standard output, checked against `JOURNAL_STREAM`. `AUDIT_JOURNAL_MIRROR=on` mirrors rows best effort,
    and failures are counted in a signed `audit-mirror-failed` row. `audit verify --anchor-journal` reads the
    journal's export, and reports a dropped checkpoint as exit 4 (AU-28 to AU-32).
  - Canonical form version 3: an `svc:` entry is one systemd unit by systemd's own grammar (A14). A version-2
    manifest is refused with a re-pin message (A10-3). Every tool hash whose domain passes is unchanged, and the
    teaching pins are regenerated.
  - `Cage.list(dir)`, judged like a read-mode open, bounded at 4096 names (CNT-13 to CNT-15).
  - An edition's `definitions` may be a function of its validated settings, called once before the pin gate
    hashes; `pin approve` builds it the same way (NODE-1).
  - The supply boundary's `cage` kind is the `Cage` interface's method list, and a test fails on drift (F7).
  - Red-team fix round R1:
    - a cage, its facade and its service handles end with their call; a later use is refused as the node's
      `cage-revoked` row, and the `RecordingCage` class is frozen so its `revoke` cannot be replaced (SYS-14);
    - the child's environment and spawn options have no prototype (SYS-5);
    - the binding's path uses built-ins captured at load, and the pinned list and vector are checked again before
      the spawn (SYS-13);
    - the spawn mark is the options object's identity (SYS-11);
    - a timed-out call settles at its limit (SYS-7);
    - a restart writes a `started` row before it spawns (SYS-9);
    - domains are frozen to their leaves;
    - an `svc:` entry is one `.service` unit, amending version 3 in place (A14);
    - `list` refuses a final link written with a trailing slash (CNT-14);
    - `verify --anchor-journal` is linear in its input and reports a run's missing closing checkpoints (AU-31, AU-32);
    - under `AUDIT_ANCHOR_SINK=stdout-journal`, start refuses a standard output that is still a blocking socket or
      FIFO, and the setting is refused off Linux (AU-28);
    - a request-state key no longer crashes the settings snapshot.
  - Re-test fix round R2:
    - the binding never spawns while anything subscribes to Node's child_process diagnostics channels, which hand
      the subscriber the child itself: the call is refused as `spawn-observed`, audited, and nothing runs. Behind
      that, the spawn options are fixed fields, frozen lists, no new property, a write-once `stdio` with fixed,
      sealed entries, and a read-back of what Node spawned (SYS-5);
    - a call's limit, its race and its handler's signal, and the server's verifier deadline, use functions captured
      at load, so a handler that replaced `setTimeout`, `clearTimeout`, `Promise.race` or `AbortSignal.any` holds no
      later call (SYS-14);
    - a cage, its facade and its handles serve their own call alone: a use from another call, or from outside every
      call, is refused as the node's `cage-foreign` row (SYS-15);
    - a run that writes no row signs no checkpoint, so an empty run under the journal anchor no longer reads as a
      replay (AU-33);
    - under `stdout-journal`, standard output must be a socket (AU-28);
    - the binding's tests assert SYS-2's refusal where the binding cannot open, on Linux without systemd as off
      Linux;
    - the in-process edition class is stated by name in the containment rules' limits.
  - Re-test fix round R3:
    - a resumed run's adoption counts as recorded only once its `audit-resumed` row is written, and a row only once
      all of it is, so a run whose first write fails, or is cut short, signs nothing at close (AU-33). After a
      torn row the store writes nothing, so the torn row stays the log's final line (AU-3);
    - the verifier's answer is adopted as a native promise adopts it, then raced: a thenable or a plain verdict
      authenticates, and a verifier that throws or whose `then` throws is its own `verifier-contract` line. The
      delegated approver's verifier is adopted and bounded the same way, on the captured clock and race (auth G6);
    - a limit's timer must hold the callback and delay it was given, or the limit is reached at once: dispatch, the
      server's verifier deadline, the delegated approver and the binding (SYS-14);
    - a `replace` checks its cage again just before its rename; the facade's `reached` is bound to its call; the cage
      ends in the same step as dispatch reads its reaches, which it reads without `bind` (SYS-14, SYS-15);
    - the call token's `getStore` and `enterWith` are fixed at load (SYS-15);
    - the binding checks the child's handle between Node's constructor and the spawn, and fixes its `spawn`: a handle
      an inherited setter or an `async_hooks` hook took at construction is refused as `spawn-observed` (SYS-5). One
      replaced after the check, from Node's own `spawn`, is stated (F38, F39);
    - the output cap settles the call at once, as the timeout does (SYS-7);
    - the real-manager tests skip through the runner, which counts a skip only in a file it declares;
    - the limits name the inherited accessors Node's constructors assign through and `async_hooks` hooks; F35 is a
      stated exception to AU-32.
  - Re-test fix round R4:
    - the file anchor writes each checkpoint line whole, as the log writes its rows, and nothing after a torn line:
      the append fails, `audit verify` names the torn line (exit 3) and the next start refuses the anchor (AU-3);
    - the test runner fails a skipped suite declared nowhere, which Node's summary does not count, and refuses to run
      with a test filter in its arguments, Node's options or `NODE_OPTIONS`, or with a Node config file, which can
      carry one;
    - the binding arms and checks its limit's timer before the spawn, so a timer that does not hold refuses with
      nothing run, and kills a process group by number only while its child is unreaped (SYS-7);
    - `READ_ONLY_MODES`, a mutable set exported from `containment/cage.ts` (never from the package's entry point), is
      gone: `isReadOnlyMode()` is the one check, for the cage and the reach harness;
    - the verifier's answer is read once, by one function: an answer that is no verdict, or cannot be read, is a
      `verifier-contract` breach, never a `transport-error`; on the approval and window routes such a breach is
      counted by its reason and charged to the address, as at the transport (auth G6);
    - the rules state a restart's two steps under one limit, the refusal paths' call-time reads, a look-alike handle,
      the timer fields `timerHolds` does not check, the steered verifier deadline and the reach harness's settle.
  - Re-test fix round R5:
    - the test runner is built on three rules. It runs only with what it sets: it refuses `NODE_OPTIONS`, Node's own
      options, anything but one glob, and a Node config file, and its test processes get no `NODE_*` variable. Any
      failure Node reports fails the run. Only a plain pass passes: todo, an expected failure and an undeclared skip
      fail it, and a declared skip is matched by the declared file's own run and its exact name;
    - the principal served and audited is a frozen copy of the one checked. A refusal's `error` must be an RFC 6750
      code or the answer breaks the contract (`error-not-a-code`), an unknown `reason` is dropped, and a
      `retryAfterS` that is no number is ignored (auth G6);
    - a checkpoint line written whole counts as written though its fsync failed, and the store then writes nothing
      (AU-3, AU-24); only complete lines are decoded, so a final line cut inside a character is torn (AU-20);
    - the reach harness ends the cage its handler held, made or handed, at the handler's settle; a use after that fails
      the tool (SYS-14);
    - a limit whose timer does not hold is refused `timer-not-held`, apart from a limit reached (SYS-7);
    - the containment rules' stated limits are written at class level.
  - Re-test fix round R6:
    - the reach harness ends every handle a run's cage gave with the run, so a kept file, socket or service
      handle used after the settle is refused and fails the tool, and revokes the run's cage before its drain (SYS-14);
    - a failed fsync of the audit log stops the store: no row, flush or checkpoint after it, until the next start
      adopts the unanchored rows (AU-9);
    - the test runner refuses its own `NODE_*` variables (but `NODE_DISABLE_COMPILE_CACHE`, which CI sets, and npm's own `NODE_EXE` on Windows) and npm's
      script-shell and node-options; CI checks npm's configuration with Node directly before any npm command; the
      oracle cross-check runs only an interpreter it can identify as CPython 3;
    - a test of one platform's behaviour is skipped elsewhere and declared by name and condition, never returned from
      early; the runner states its trust model;
    - an unavailable verdict must be a plain object with a retry-after in range, else the verifier broke its contract
      (`unavailable-malformed`, auth G6);
    - verify on a journal export decodes only its anchor lines (AU-31).
  - Re-test fix round R7:
    - the reach harness's handle wrapper is removed: a run ends through the facade and cage end dispatch uses, and
      the core cage guards each file handle and socket it gives on the object itself and closes or destroys it at its
      end, so a handle reached as a receiver, a listener's `this` or a member is refused (SYS-14);
    - a failed fsync of the audit log leaves a synced marker, and the next start refuses until `npm run audit --
      recover` cuts the log to its last signed row and records the cut as an `audit-recovered` row (AU-9);
    - CI runs its gates with Node directly (`scripts/check.mjs`), never through npm; the npm configuration pre-check
      is removed, and the runner no longer passes over npm's `NODE_EXE`;
    - no test returns early on a platform, and a check keeps it so; the runner names the declared tests that ran, and
      CI's Linux job requires its real-device tests to run;
    - the oracle's interpreter must compute a digest of a fresh nonce, runs isolated with named variables only, and
      on CI is a fixed path the workflow sets up.
  - Re-test fix round R8:
    - a handler holds a frozen, prototype-less object over a file or connection the cage keeps to itself, never Node's
      handle: it cannot be cloned or posted, its methods check their arguments and the call before each single read
      or write, a file's steps run one at a time and of at most 64 KiB, and at the end the step already queued
      settles in its own file, is refused and audited, and only then is the file closed; R7's per-handle accessors are removed (SYS-14);
    - the audit store proves at start that it can make its unsynced marker, writes it beside the log, looks for it
      there and where R7 wrote it, and a marker it cannot write is named in every later error (AU-9);
    - the development walkthrough runs through `scripts/check.mjs` with Node, a test fails any other npm step in a
      workflow, and the directive check fails when it finds no file;
    - the early-return lint is stated as best effort and finds more forms; a must-run path is resolved inside the
      repository, and one outside it fails the run.
  - Re-test fix round R9:
    - an `open` that truncates checks its call again just before the truncation, and a `list` before it reads and
      before it answers, and refuses its own late failure, so neither starts that step once the call has ended (SYS-14);
      `CageRevoked` and SYS-14 say what an end refuses, the one step per file that may still land, and what is left
      for CSR-WO-3004 (F40);
    - a must-run path that names a file with no declared skip fails the run;
    - the test of a marker place the store cannot prove holds for root too.
- **CSR-WO-3004:** edition lockdown. The node refuses code from strings and freezes the language's intrinsics, the
  Node prototypes and the global bindings the core relies on, checked by `startNode` before the first edition import;
  `defaultCageFor` refuses a domain no admitted tool declares, and the package entry stops exporting it; each stated
  in-process route is closed by an edition-shaped test or restated with its reason; dispatch waits, within the call's
  limit, for the operations a call's cage still has in flight; the call's token across shared code is chosen and
  tested; one verifier helper serves the node and the delegated approver. Also: a request state's expiry must be a
  finite number; a job waits for a validation worker no longer than a fixed bound, and a pool that has lost every
  worker refuses at once; the binding's tests give honest children a limit their instrumentation meets, and CI runs a
  push only on `main`. Holding the child's process group by something that cannot be reused is built in
  `CSR-WO-3000`, by the gate's ruling. R1 closes the edition routes the adversarial pass found: memory a built-in
  reuses between calls is turned off before the freeze (NODE-4); the six timer globals are a facade
  that clears only its own handles (NODE-5); a handler's result, arguments and the client's capabilities are read once,
  inside the call, and a result that carries a `then` is refused as `handler-result` (SYS-17); a built-in module's
  export an edition is handed is frozen with its options, and the audit seam writes through a console of its own
  (NODE-6). Turning the memory reuse off makes small allocations slower (FEEDBACK F14). R1's adversarial pass found
  routes in older code, one of them Critical; they are a flag-and-stop with the gate's question (FEEDBACK F15 to F18). R2, by the gate's ruling, fixes them inside this work order: the node loads only the module kinds the supply
  boundary models, refused statically and at load (NODE-7); the process-wide timeline is out of an edition's reach, and
  the global clock holds the clock alone (NODE-8); a handler's abort signal is its own, linked to none of the core's
  (SYS-18); input responses are copied when the request is read and handed frozen (SYS-17); a last resort answers and
  records every running call, checkpoints the store and exits, and busy work is stated as the in-process limit
  (SYS-19). R2's adversarial pass found one install shape where the allowlist is still incomplete, older than R2; it is
  a flag-and-stop with the gate's question (FEEDBACK F21). R3, by the gate's ruling, closes that class by construction:
  the node loads, of an edition, exactly the files the supply boundary's walk read, with the bytes hashed at start, on
  every install shape, and refuses every other load of an edition; on a verified release the signed listing must agree
  with that list, and a setting that keeps install-link paths is refused at start (NODE-9). The boundary reads each
  `package.json` with the strict reader (F22); the last resort holds from before the edition is imported, and no call
  is served before the node has started (SYS-19, F24). R3's adversarial pass found one High at install time, older than
  R3; it is a flag-and-stop with the gate's question (FEEDBACK F29). R4, by the gate's ruling, fixes it on both sides:
  every documented install and pack command runs with scripts disabled on its own command line (RI-40), and the supply
  boundary's install-time rule holds an edition's `package.json` and the entries at its root to allowlists,
  with a name of none of the core's tree (rule (g)). Each edition declares the built-ins it imports; the boundary and
  the node's load hook each refuse any other, the node's set read at start and frozen (NODE-10, F31). R4's adversarial
  passes found three Highs in the install-time class; two are fixed in R4, and the third, the registry route, is
  stated as RI-40's limit and is a flag-and-stop with the gate's question (FEEDBACK F34). R5, by the gate's ruling, fixes
  the class by where installs come from: one checked bundle (the core, the edition, the core's tree as the repository's
  lockfile pins it, and every tarball) is the only install source, installed offline from its lockfile with scripts
  disabled (RI-41, RI-42); the supply boundary checks the bundle as a whole (rule (j)); start refuses an installed tree
  that is not its bundle's, with the release check on and off, and the repository's source tree is the one
  development tree (RI-43, RI-44). R6, by the gate's ruling on R5's stop: a development tree is held at start to the
  lockfile it carries, each pinned package to its pinned tarball's files (RI-45); and the edition must sit at its own
  name's place, with no package of the core's tree bearing or declaring its name, checked at start with the release
  check on and off and apart from rule (j) (RI-46, F43's start side). R6 stops on its adversarial pass: F42 stays open,
  and RI-45 reads fewer places than Node's resolver searches (F52). R7, by the gate's ruling on R6's stop: development
  mode (the release check off) is no boundary, so F42 and F52 are its stated limits and RI-44 to RI-46 its drift
  diagnostics; it needs `CLEARSEAL_DEVELOPMENT=unsigned-tree` beside `RELEASE_INTEGRITY=off`, which start refuses with
  the check on, with a signed manifest, and where the node is a systemd unit's main process; and every such start writes
  a `development-mode` row that a checkpoint signs at once, one stderr line, and `/health`'s `mode` (RI-47). R8, on
  the external red team's findings: the supply check is never where an edition's code runs unchecked (rule (k)): no
  edition code runs while any finding stands, and the export check runs the edition as a node would, locked down,
  through the load hook, from a scratch install outside any checkout, with an empty environment, its own working
  directory, no grant to write and a time limit; rule (c) reads every identifier as a reference but in the positions it
  lists as names, so a class's heritage clause no longer hides a forbidden global; and the lockdown deletes the network
  globals (NODE-11). R9, on the second external red team's findings: one function imports edition code (NODE-12).
  The node calls `importEdition` in its own locked-down process; the export check and pin reach it only through the
  core's child loader (`node/edition-loader.ts`), which runs locked down from a scratch install, reads only that
  install, and returns plain data (for an edition no check has read, as pin's is, that hold is open: FEEDBACK F79 and
  F80). A structural test holds the list of every load site. Rule (c) resolves every
  identifier with the TypeScript checker: a name the file does not bind must be a permitted global. Writes to a
  global, a member of one, a prototype or `__proto__` are findings, and so is a `then` export, in any form. The import
  refuses anything but a module namespace.

### Changed

- **CSR-WO-3007:** a delegated token is not its subject (C8) (with fix round R1) (#182): the verifier refuses a token
  whose payload has a top-level claim named exactly `act` (RFC 8693 §4.1), whatever it holds, with the refusal reason
  `act`, so a token minted for an acting client is never served as its subject. `may_act` is never read as a grant.
  The approval and window routes count a refused bearer by the verifier's reason, as the transport does. CHECKS.md
  states the limit: delegation an issuer leaves unrecorded, or records under another claim name, is served as the
  subject, and an embedder that injects its own verifier must apply C8 itself.
- **CSR-WO-3006:** the Lows backlog, a robust inode bound, and a check for code from outside the project (with fix
  round R1) (#180): the cage retries once, with every check run again, an open or a listing on procfs whose file moved
  between its resolve and its open (CNT-19); refuses a create on a kernel file system before the open (CNT-20); and
  refuses seven more pseudo file systems (CNT-18). `process.list` counts processes that went during the read,
  `service.restart` tells a restart systemd declined from one that ran and failed, and `network.summary` answers
  `complete: false` at its byte bound. Start refuses the standard-error notifier beside a served journal directory
  (APR-41), and one definition of the characters a reader does not see serves the approver's view and the ladder. The
  CI inode bound is judged against what CAGE-24 budgets, and the slab verdict fails a run that did not run every phase
  it asked for. A hermetic test holds the editions and `pins/` to their present set, and a pull-request job checks the
  author of each pull request into `main`, the trigger for the rest of `-3005`.
- **CSR-WO-3005a:** the cage's launcher, an argument-checking system-call filter (with fix rounds R1 to R5) (#174):
  `packages/host-linux/cage/launcher.c`, the cage unit's `ExecStart`, refuses unless NoNewPrivs is set, installs one
  fixed 86-instruction classic-BPF filter that compares arguments as the kernel reads them, and runs the program with
  an empty environment. It closes `-3002`'s three stated kernel routes and the further routes of the same classes,
  and the per-user budgets the kernel counts against the host root user. The unit gains `LimitSIGPENDING=64`,
  `LimitMSGQUEUE=0` and `LimitMEMLOCK=0`. The client gains the launcher's source digest (CAGE-20), and refuses strict
  overcommit (CAGE-22), a small root signal budget (CAGE-23), and a host too small for the uncharged kernel memory a
  run may hold (CAGE-24). Uncharged kernel memory on a shared kernel is a stated limit, bounded by measured floors that
  are not ceilings; the closure is a separate kernel, `-3005`'s. The test runner gives each run a private temporary
  directory and fails when tests leave anything in it.
- **CSR-WO-3002:** the Linux per-process cage, a socket-activated systemd fixture (#171): two shipped unit files
  (`packages/host-linux/cage/`), a client that holds no grant and refuses unless the installed units and the host
  meet the cage's requirements, and CI tests that red-prove every reach class. Three kernel routes are stated limits
  until the launcher `-3005` requires. A test fixture: no served tool uses it.
- **CSR-WO-3004a:** copies at the cage's native boundary, frozen plain data back (`-3004`'s thirteenth round as its own
  work order). Every value the cage hands a handler passes one result gate: primitives, frozen plain records the core
  built, and byte copies only; a close resolves with nothing. The lockdown deletes Node's non-copying asynchronous
  paths and fails closed on any global it cannot class, and freezes the stream-handle prototypes and those reachable
  from the permitted globals. An append on a file opened for append is one native write of at most 1 MiB, so concurrent
  appends never interleave; a short write fails the call; a close and the call's end wait for every operation in
  flight; a connection's `read` answers a `Buffer`; a result too large for its envelope is audited as
  `result-over-cap`. A shard's control-deletion baseline has its own limit. Installed edition code is trusted code:
  the lockdown is defense in depth, not a trust boundary (`SECURITY.md`).
- **CSR-WO-3000:** the Linux edition, `@clearseal/host-linux`: host status; network, disk and process summaries;
  service status, journal reads and restarts for a declared unit allowlist through the core's systemd binding; file
  read, create-only write and listing fenced to one root. No exec, and every host operation through the core's cage.
  With it, in the core:
  - the `stderr` approval notifier starts only when standard error is an interactive terminal (APR-40), and never
    beside a served entry that pins an `svc:` unit (APR-41); a service install uses the webhook notifier;
  - a node refuses to start when a pinned `svc:` unit is the unit it runs in, from its control group (SYS-23);
  - a permission error inside a domain answers as one, not as a containment refusal (CNT-16); a root whose real path
    lies in `/proc`, `/sys` or `/dev` is refused at start (CNT-17); after every open and listing, a kernel file
    system type is refused unless the root names one (CNT-18); on procfs a descriptor is judged by device and inode;
  - a restart is marked when `systemctl` is spawned, so it ends `failed` or `issued`, never `refused`, once it ran
    (SYS-24); a restart is a person's decision by default;
  - the test that calls the real `systemctl` runs in CI only.
  `process.list`'s domain is `fs:/proc`, held by its handler and a reach test to `/proc` and `/proc/<pid>/status`
  (accepted by the gate); summaries answer at most their bound and report the total (confirmed by the gate).
- **CSR-WO-3004 R12:** the static rules parse every file of an edition as a module, which is how Node runs it, so a
  file that neither imports nor exports is read as V8 reads it; a committed differential against V8 covers that
  class, and a file the parser cannot read as a module is a finding. The lockdown removes `process` from the global
  object, with the process-wide globals no edition needs (`SharedArrayBuffer`, `Atomics`, `WebAssembly`, `BroadcastChannel`,
  `navigator`, `WeakRef`, `FinalizationRegistry`), and closes the global object's symbol-keyed bindings, where Node's
  HTTP client keeps its dispatcher; its check refuses a process that still holds any of them. The core takes `process`
  from `node:process`. Node's own `fetch` no longer works once a process is locked down. With the static rules taken
  away, an edition naming `process` reaches nothing, in the node or the loader's child. The entry now checks the
  edition by the static rules as installed, ahead of the lockdown, refuses it on any finding, and holds what it imports
  to the digests they read: an edition the rules refuse no longer starts. The edition name rule moves to a module of its
  own that the bundle tool and the release check's edition walk read too (`node/RULES.md` NODE-3, NODE-11, NODE-12).
- **CSR-WO-3004 R11:** where an edition's files sit no longer decides what the core resolves. The edition loader
  installs the core and its tree in one root of its scratch directory and copies the edition into another, beside it,
  and its child resolves the edition from there; before anything is copied, it refuses an edition named as the core, a
  package of its tree (any name the tree declares, an optional dependency's included), a built-in module or a
  `node_modules` directory, or with a segment ending in a dot or holding `~`. The supply boundary's static rules refuse
  the same names on any tree they judge, bundles and releases included: such a name valid before R11 is now a
  finding. The release check's refusal of a `node_modules` package slot states its measured reason. The lockdown deletes `RegExp`'s legacy match
  statics, and refuses a process where one remains. The static rules refuse a relative import carrying a query string or
  a fragment. The write rule is stated as covering writes it can name directly, the lockdown being every other form's
  layer, with each form found so far shown refused locked down (`node/RULES.md` NODE-3, NODE-9, NODE-12).
- **CSR-WO-3004 R10:** the core's edition loader checks, then loads. It runs the supply boundary's static rules on the
  copy it would hand its child, starts no child while they find anything, and holds its child to the files those rules read,
  by digest; it refuses a link in an edition's tree as it refuses a special file. The rules move into the core
  (`node/edition-check.ts`), and with them the TypeScript parser becomes the core's second runtime dependency,
  `typescript` 6.0.3, pinned exactly: the rules read an edition's source with it, and writing a JavaScript parser of
  our own is the larger risk. Only that file imports it, and the node's own start never loads it. Pin reads an
  edition's list once, and the manifest it writes is the one its diff showed. Rule (c) permits only the globals the first-party
  editions use (22 names; how to add one is in `node/RULES.md` NODE-12), resolves a name in a parameter's default where V8
  does, outside the body's own names, and follows a write to the built-ins through `call`, `apply`, a comma, spread arguments, a readable alias, a
  prototype reached through an instance, and a built-in module's object. An edition that names a global off the list
  (`Math`, `Number`, `Set`, `URL`, `setInterval`, …) is now refused until the list adds it.
- **CSR-WO-3004 R9:** `npm run pin` takes `--edition <package dir>` in place of `--definitions <module>`, and loads the
  edition the node's way, in the core's locked-down child; `--definitions` is refused with the replacement named. The
  supply boundary refuses a name an edition does not bind unless it is a permitted global, a write to a global or a
  prototype, a `then` export, and an entry of the tree that is no file, directory or link. Output that carries an
  edition's text (pin, `npm run boundary`) escapes control and format characters.
- **CSR-WO-3004 R8:** the lockdown deletes the `fetch`, `WebSocket`, `EventSource` and `XMLHttpRequest` globals from
  the node's process (NODE-11): code that runs there after it, an edition's or an operator's, finds none of them. The supply check reads an edition's one-entry rules (`conditional-exports`, `no-entry`) statically,
  refuses a package name npm would not install, and loads an edition's entry only as JavaScript, as the node does.
- **CSR-WO-3004 R7:** `RELEASE_INTEGRITY=off` alone refuses start: add `CLEARSEAL_DEVELOPMENT=unsigned-tree` (RI-47).
  With the check off, a manifest whose build block is signed refuses start: a release starts verified. The
  `release-integrity-off` row is now `development-mode { tree, start }`, `tree` being `install`, `workspace` or
  `other`. An installed core started in-process (`startNodeFromEnv`) is refused (F47). `SYSTEMD_` joins the core's
  reserved prefixes (NODE-1).
- **CSR-WO-3004 R5:** a node is installed from a bundle (`npm run release -- bundle`, then the documented install), and
  `CLEARSEAL_BUNDLE`, the absolute path of the bundle's manifest outside the root, is required for an installed node
  with `RELEASE_INTEGRITY` on or off. An installed tree that is not its bundle's refuses start, so a tree installed by
  name, or changed after the install, no longer starts with the check off. A core outside an install and outside the
  repository's workspace refuses start. The `release-integrity-off` audit row gains a `tree` field (`bundle` or
  `development`). The supply boundary refuses a bundle whose edition is named as a package of the core's tree, or any
  of whose packages is named otherwise than the place it installs.
- **CSR-WO-3004 R6:** a node started from the repository's workspace refuses start (`dev-tree-differs`) unless what is
  installed is what the lockfile pins, file for file, read against the pinned tarballs in npm's default cache: run
  `npm ci --ignore-scripts` after any change to the install. Every start refuses an edition that is not at its own name's place, or whose
  name is borne or declared by a package of the core's tree (`edition-place`).
- **CSR-WO-3004 R4:** an edition's `package.json` must declare `clearseal.builtins`, the `node:` built-ins it imports
  (possibly none), and may declare only what rule (g)'s allowlist names; its root may hold only the entries the
  allowlist names. An edition without the declaration is refused by the boundary and at start (NODE-10).

- **CSR-WO-2020:** the release digest covers the files npm packs of the core and the edition whatever their `files`
  say: a top-level README, LICENSE, LICENCE or COPYING, by npm's own rule (RI-9). Any other top-level entry of either
  package is refused by name. **The digest of a tree changes, so every release signed before this must be re-signed.**
  An npm-parity test packs a probe package and both packages with `npm pack --dry-run` on every runner.
- **CSR-WO-2017:** `audit verify` exits **4** when nothing is wrong but rows lie past the last checkpoint, or
  no checkpoint covers any row, and the exported `verifyAudit()` report's **`ok` changed meaning**: it is now
  `false` for such a log, which every live log is between checkpoints. A caller that read `ok` as
  "untampered" reads `findings` instead (empty when nothing was tampered with) (AU-27).
- **CSR-WO-2017:** the default per-principal in-flight cap of 4 refuses the fifth concurrent request from
  one principal with `429` and `Retry-After: 1`; a host that sends more tool calls at once as one principal
  needs `RATE_LIMIT_MAX_IN_FLIGHT_PER_PRINCIPAL` raised (up to 16) (RL-10).
- **CSR-WO-2008a:** the control-deletion job runs sharded.
  - `scripts/control-deletion.mjs --shard <i>/<n>` runs shard `i` of `n`: the manifest's rows at
    index `k` with `k mod n = i - 1`, each shard with its own unpatched baseline before any of its
    stubs. A test proves the shards partition the manifest for every `n` from 1 to 8. Malformed and
    out-of-range shards are refused.
  - CI runs `CONTROL_DELETION_SHARDS` shards (4) as a matrix, the runner's self-test once, and an
    aggregate job that keeps the name `control-deletion` and succeeds only if every shard and the
    self-test succeeded. A failed, cancelled or skipped shard fails it. No row, stub or rule for what
    counts as red changed, and the job stays an optional check.
- **CSR-WO-1005b:** the HTTP status of an error is now era-dependent. On `2025-11-25`, a JSON-RPC
  error answering a well-formed request goes back at `200` with the error object unchanged, as that
  era's page and its client (the official SDK, which loses the code and `data` at any non-`2xx`)
  expect. HTTP-level refusals and the whole `2026-07-28` era are unchanged. SPEC-MAP gains the ST
  rows, an era column and LG-9.

### Fixed

- **Cage CI:** cap every slab form that runs more than one phase at four runs at once (#183): the CI slab measurement
  sized only the ordered form that way, so the all and files forms at four runs at once could stop a run before its
  last phase on a slow runner. One rule now caps every form with more than one phase, and a hermetic red-proof covers
  each. A truncated run still fails, and no bound changes.
- **CSR-WO-1006a:** two transport corrections from the `-1006` adversarial pass, before the P1
  exit red-team.
  - Dispatch calls a handler as a plain function, so its `this` is `undefined`. Before, `this` was
    the tool's frozen `RegisteredTool`, and a handler could build a cage from it that dispatch
    never saw. A reach through that cage was refused, but no audit line was written and the call
    returned `200`.
  - The running transport's config is deeply frozen, its limits and lists included, and the lists
    are copies of the caller's. Before, the code that started a node could set
    `config.limits.maxInFlight = 0` after start, and every call answered `503`.
  - From the adversarial pass: a handler's `ctx.cage` is a frozen facade over dispatch's cage, so
    `ctx.cage.constructor` builds no unaudited cage. The config is a plain-data snapshot, deep-frozen,
    and a value that is not plain data refuses the start. `SUPPORTED_VERSIONS`, `DEFAULT_LIMITS`,
    `DEFAULT_CONFIG` and the returned `RunningTransport` are frozen.
- **CSR-WO-1006:** three core corrections from the `-1004` adversarial pass.
  - Admitted tools are immutable (N2). Each tool the pinned registry holds is frozen at
    construction: the object, its definition, the schema and its parameter headers. `list()` and
    `get()` hand out those same frozen objects, and `list()`'s array is frozen too. Nothing that
    holds the registry can change what `tools/list` serves, or which handler and validator a call
    runs.
  - The cage opens regular files only, and never waits (N4). A directory, FIFO, socket or device
    inside a declared root is a recorded containment refusal naming its type. POSIX opens carry
    `O_NONBLOCK`, and the descriptor is `fstat`-ed after the open, so one swapped in after the
    check is refused too. A write open with no reader (`ENXIO`) is also a refusal. Before this, a
    FIFO held a worker and a concurrency slot past the handler timeout.
  - On Windows the cage resolves links. `resolveReal` uses `realpathSync.native`, which follows
    symlinks and junctions, and the leaf link check applies there too. A symlink or junction
    planted in a root is refused. Spellings of a root (case, drive letter, `\\?\`, 8.3 names)
    resolve to one canonical form, measured on `windows-latest`. The check-then-open race on
    Windows remains the edition OS cage's job. The reach harness uses the cage's own root
    comparison.
  - From the adversarial pass: a path whose real path cannot be resolved for any reason but absence
    (a link into a real path longer than `PATH_MAX`, a loop) matches no root. Before, a write open
    through it truncated a file outside the root before the refusal. A directory or FIFO swapped in
    and refused by the open itself (`EISDIR`, or `EEXIST` under `O_EXCL`) is a recorded refusal. On
    Windows a reserved device name in the path is refused as a device.
  - Under the architect's scope amendment: `startTransport` captures once at start the registry it
    checked, a private copy of the request-state key and a frozen copy of `serverInfo`, and the
    request path reads only those. Before, code holding the options object could swap the served
    registry, or rewrite the key's bytes and forge request state, after start. The
    `containment-refused` audit line also names the file type when the reach has one.
- **CSR-WO-1003a:** auth corrections from the `-1003` review and red-team.
  - An issuer outage (the key set unreachable, no valid cache) answers `503` with `Retry-After` and
    no challenge, not `401 invalid_token`, so a correct client keeps its token. The verdict carries
    the distinction as a field.
  - `AUTH_MAX_TOKEN_LIFETIME_S` (default 86400) bounds how far out `exp` may lie.
  - `typ` accepts `JWT`, `application/jwt`, `at+jwt` and `application/at+jwt`, case-insensitive;
    `AUTH_REQUIRE_AT_JWT=true` accepts the `at+jwt` spellings only.
  - The default audit sink escapes line-separator and bidirectional-control characters.
  - `AUTH_JWKS_CA_FILE` trusts a private-CA issuer for the key-set client only.
  - An audience that differs from the resource URL is audited at start, and each JSON-RPC error
    writes one `rpc-refused` line.
  - From the adversarial pass: an unknown `kid` whose refetch fails during an outage is also a
    `503`, and the failed refetch no longer spends the window. The sink also escapes DEL, the C1
    controls and every format character. A logged method is bounded. A CA file allows no other PEM
    armour and is read without blocking. Numeric settings are plain digits.
- **CSR-WO-1002a:** two containment corrections from the `-1002` review.
  - A symlink swapped into a file's leaf after the cage's check, which the kernel refuses under
    `O_NOFOLLOW`, is now recorded and audited as a containment refusal instead of surfacing as a
    plain handler error. That covers `ELOOP` and `EMLINK`, plus `EEXIST` under `O_EXCL` when a link
    now sits at the leaf.
  - A `read_only` tool's cage now opens files for reading only, even under a declared root. Other
    classes are unchanged.
  - The cage seam editions implement (`cageFor`, `recordingCageFactory`, the harness's `makeCage`)
    now carries a frozen `CagePolicy` with the tool's pinned class.
  - The reach harness now fails a `read_only` tool that writes, whether its cage allowed the write
    or the shim saw it directly, and it records the written path of two-path fs calls.
- **CSR-WO-1005a:** two corrections to the transport, from the `-0101` spike's findings.
  - The server now owns the validation pool and closes it on `close()`. An open pool kept the
    process alive despite `unref()`.
  - A handler's `input_required` result on a `2025-11-25` request is now refused with
    `400`/`-32601`, instead of a `500`.

### Dependencies

Every dependency is pinned exactly and named here with its reason.

- `z-schema` (**runtime**, `@clearseal/core`, CSR-WO-1005): JSON Schema 2020-12 validation of
  `tools/call` arguments before any handler runs. It was chosen by measurement over six candidates:
  the only one to pass all 1252 required draft 2020-12 tests in scope, it generates no code, has
  no install script, and fetches nothing unless a loader is installed (the transport refuses to
  run if one is). Writing a complete 2020-12 validator would be the larger risk. Its tree is 5
  packages (`punycode`, `safe-regex2`, `ret`, `validator`), plus `commander`, an optional
  dependency used only by its command line.

- `@modelcontextprotocol/sdk` (**dev only**, `@clearseal/core`, CSR-WO-1005b): the official SDK's
  client, driven against the transport by `packages/core/test/sdk-client/` to prove what a
  `2025-11-25` client receives. Pinned at 1.30.1, the version `-0100` measured. It is imported by that
  test alone; no source file imports it and no runtime dependency names it (`eras.test.ts`). The
  tree already carried it for `spikes/0100-protocol`, so the lockfile gains no package.

- `fast-check` (**dev only**, `@clearseal/core`, CSR-WO-1000): property-based tests of the
  canonicalizer, cross-checked against the Python oracle. Pinned at 4.10.2. Its tree is 2 packages
  (`fast-check`, `pure-rand`), both MIT.

- `typescript`: the compiler and type checker for the core and the root scripts. Kept on 6.0.x,
  within `typescript-eslint`'s supported range.
- `@types/node`: Node's type definitions, for the type checker.
- `eslint` and `@eslint/js`: the linter and its recommended rules.
- `typescript-eslint`: type-aware lint rules, including `no-floating-promises`.
