# clearseal-reference — Roadmap

**What this is:** the order the build runs in, and how each phase is known to be finished.
**Date:** 2026-09-24 · **Author:** Claude (architect) · **Gate:** the repository owner · **Builder:** a separate
coding-agent session, one work order per branch.
**Supersedes:** nothing — first roadmap for this repo. **Read first:** `northstar.md` (invariants,
cited here by number), `architecture.md` (shape and rulings, cited by section).

## How this document works

- **Phases are dependency-ordered, not calendar-ordered. No dates are assigned**, because a build
  done in whatever hours are available should be measured by gate completion, not by a schedule
  that will be wrong.
- Every phase carries a **goal**, **depends on**, **work orders**, and an **exit gate**. A gate is
  something a person who was not in the room can run and get an unambiguous yes or no.
- **"What do I build next" is answered from this document** — the first work order in the earliest
  phase whose dependencies are met and whose exit gate has not passed. Never from a parallel list,
  tracker, or state file.
- Invariants are **not** introduced here. They live in `northstar.md` and are cited as `N<n>`.
- Only phases whose shape is known are scoped to work-order level. Later phases state their intent
  and name the spike that will shape them.

## Work-order numbering

**PREFIX: `CSR`.** The scheme `<PREFIX>-WO-PSNN[a]` is defined in the `repo-genesis` skill (§6) and
is not restated here. Work orders live in `docs/work-orders/`.

**Subsection allocation within phase 0.** Subsection `0` is the skeleton and gates
(`CSR-WO-00NN`); subsection `1` is the spikes (`CSR-WO-01NN`). Phases 1 and up use subsection `0`
unless a phase grows a second concern, in which case the next subsection is allocated and recorded
in the reconciliation table.

**No legacy ids exist.** The steering documents themselves landed by pull request without a work
order number, deliberately: genesis precedes the first work order. This is the only unnumbered
change the repository will ever carry; everything after it is `CSR-WO-PSNN`.

---

## Critical path

```
P0 skeleton + gates ──► P1 pinning · reach · auth ──► P2 the rest of the core ──► P3 Linux edition ──┐
        │                                                    │                                      ├─► P5 upstream + templates
        └── spikes (protocol · approval · envelope) ─────────┘                    P4 Windows edition ┘
                                                                                                    P6 entitlement (trigger-gated)
                                                                                                    P7 conformance suite (intent)
                                                                                                    P8 mobile edition (intent)
```

**Where risk concentrates: P1, and the seam it creates.** Everything in P0 fails loudly — a
repository that will not build is obvious. P1 is where a defect produces a **confident wrong
answer**: a pin gate that registers every tool and then logs drift passes every test, reports green,
and leaves N2 false; a canonicalizer that is deterministic only over the inputs on hand passes every
test and leaves N3 false. P1 gets line-by-line review and its own adversarial pass and is not batched
with anything. The second concentration is the **core ↔ edition supply boundary** (`architecture.md`
§4): the moment an edition can serve a tool without the core's gate, N1 is false and the suite is
silent. The test that guards that boundary is a P1 deliverable, before any edition has a second tool.

**What runs in parallel.** The approval-transport and envelope spikes (`CSR-WO-0101`, `-0102`)
depend on nothing in P1 and can run alongside it; their findings are consumed in P2. P3 and P4
depend on P2 and not on each other. P5's canonical-form amendment can begin as soon as P1's
specification is ratified.

**Human-track work — not code, and the most likely thing to block delivery while everyone stares
at code.**

| Item | Who | Blocks |
|---|---|---|
| Merge of every pull request — delegated to the architect on a passing review, held by the gate | The gate | Every phase |
| Ratifying the canonical-form specification once proposed | The gate | P1's exit; every manifest thereafter |
| Ruling on the approval-transport and envelope spikes | The gate | P2 (their modules only) |
| Authorization-server configuration values for any test against the real hosted client — held outside this repository (N8) | The gate | Spike `CSR-WO-0101`; the local test issuer needs none |
| A disposable Linux host or container for P3 acceptance (the fleet's production nodes are not proving grounds) | The gate | P3's exit gate |
| Which authorization server a deployment uses, from the recipes `-6000` measures: the hosted issuer that works today, or the self-hosted path | The gate, at `-3001` | `-3001`'s issuer recipe |
| Operator presence at the Windows proving ground for P4 acceptance | The gate | P4's exit gate |
| The client half of `-0101` (**deferred with `-2001a`, 2026-09-28**): expose the harness by a means never written here, run `OPERATOR-PROTOCOL.md` against the hosted client, fill the table, tear it down | The gate | `-2001`'s ruling on the transport tier |
| Carrying the canonical-form amendment to the reference node's repository and proposing it for the standard's next version | The gate ratifies; the architect authors | P5's exit gate |

---

## Phase map

### P0 · Skeleton, gates, and spikes
**Goal:** a repository that builds, tests, and refuses a leak — with the three unmeasured facts the
design depends on measured and recorded.
**Depends on:** the steering documents merged (this pull request).
**Invariants in play:** N5, N6, N8.
**Work orders:**
- `CSR-WO-0000` — repository skeleton: workspaces, TypeScript configuration, test runner, lint,
  Node pinned to the version in `architecture.md` §2.1, an empty `packages/core` that builds, CI
  running the suite on every push and pull request.
- `CSR-WO-0000a` — skeleton corrections from review: supported lint major; inline suppressions
  forbidden in control source and reviewable by config elsewhere; `dist/` build with exports from
  it, tests still on source (`architecture.md` §5 *How fleet ports consume this*, §10).
- `CSR-WO-0001` — the leak gate: a script with the sanitisation rules the fleet's public
  failure-notes repository already uses (owned domains, tunnel and tenant hostnames, device and
  operator paths, addresses, identifiers, token and key shapes), run over the working tree **and**
  over the additions in reachable history, with a `--self-test` that plants each shape and proves
  the gate exits non-zero. Then the required status check is set on `main`.
- `CSR-WO-0002` — governance and supply chain: `SECURITY.md` (platform private vulnerability
  reporting, no address), `CODEOWNERS`, `CHANGELOG.md`, `CONTRIBUTING.md` with a conservative
  default, the tagging convention; CI gains a bill-of-materials artifact on every run, signed build
  provenance on tags, a reporting vulnerability audit, and automated dependency updates that keep
  action pins as commit digests (`architecture.md` §5, rows *Supply chain in CI* and *Governance*).
- `CSR-WO-0002a` — corrections from review: the leak gate admits the platform bot's `Signed-off-by`
  trailer and full SHAs inside platform compare/commit URLs (public references by construction),
  with self-test cases; an explicit Node check joins `npm run check` (`.npmrc` stays — measured:
  the bot regenerates the lockfile under the exact pin).
- `CSR-WO-0002b` — maintenance: the dependency bot's npm backlog (#81's ten bumps) landed from a
  branch of our own, with the lint fix the bot's supersession dropped and the validation-deadline
  test's fixture re-measured under the new validator; the bot's own branch is never pushed to.
- `CSR-WO-0100` — spike: install the official SDK at a pinned version, start a stateless server,
  probe the negotiated protocol revision and whether `server/discover` is reachable; record the
  result in `architecture.md` §2.3. STOP.
- `CSR-WO-0101` — spike: whether the hosted client honours multi-round-trip requests for an
  in-flight approval. **Resequenced after `-1005`** and rewritten: MRTR-carried elicitation, the
  Tasks extension if implementable from its text, and the out-of-band grant, on the core's own
  transport. STOP.
- `CSR-WO-0102` — spike: the class-5 envelope options in `architecture.md` §5, tested against the
  fleet's existing verifier contract for interoperability. STOP.
**Exit gate:** CI is green on a pull request that changes a source file; the leak gate's self-test
exits non-zero on every planted shape and zero on the tree; `grep` across the tree for a
query-string token path returns nothing; the §2.3 rows for `-0100` and `-0102` are replaced with measured values (`-0101` was
resequenced into P1 after `-1005`; its row stays blocked until it runs); every CI run publishes a bill-of-materials artifact and a tag publishes a
provenance attestation; the dependency-update configuration exists and has opened at least one
pull request; `main` shows the `test` and `leak-gate` checks as required in its protection.

### P1 · Pinning, reach, and auth — *the controls that are the project*
**Status:** **exited 2026-09-27 at `9421cce`** — the H1 re-test #2 and its gap pass came back with no High (`architecture.md` §10).
**Goal:** the load-bearing controls exist, are proven able to refuse, and serve one tool in the
teaching edition through the only registration path there will ever be.
**Depends on:** P0.
**Invariants in play:** N1, N2, N3, N4, N7.
**Order within the phase:** `-1005` (the transport) first — it is the substrate every other P1
control is proven on, and after `-0100` it is a build rather than a configuration.
**Work orders:**
- `CSR-WO-1000` — the canonical form (WO written 2026-09-26; two stages, ratification between):
  a written specification (key ordering at every level, number
  serialization, the exact character set description normalization strips, whether Unicode
  normalization is applied, sorting of the containment set), the core canonicalizer implemented
  from it, and committed test vectors generated by an **independent implementation in a second
  language whose generator is also committed** — never by the core itself. Subset invariant test
  wired. **Property-based tests** over key order, Unicode normalization forms, surrogates,
  byte-order marks and the non-breaking space. Spike-first on the specification, STOP for
  ratification, then build.
- `CSR-WO-1001` — (WO written 2026-09-26) the pin gate: manifest format, verify-before-register, drift and unpinned refused,
  the approve/diff operator path, strict default, the cross-repo enumeration detector against the
  pinned public standard; `manifest_version` and the unenforced `build` block present from the
  first manifest (`architecture.md` §5, *Manifest schema*).
- `CSR-WO-1002` — (built, merged `e95048f` 2026-09-26) containment: `containment_domain` as a sink set or null, `arbitrary_exec` refused
  a domain at construction, the reach harness that records every declared sink a tool touches.
- `CSR-WO-1002a` — (built, merged `809a6b9` 2026-09-26) containment corrections from the `-1002` review: a symlink leaf the kernel refuses
  under `O_NOFOLLOW` (`ELOOP`) is recorded and audited as a containment refusal rather than surfacing
  as a plain handler error; a `read_only` tool's cage admits read modes only (the class and the cage
  agree), each with its red-proof (`architecture.md` §5, *Containment matching*).
- `CSR-WO-1003` — (built, merged `c4ee2f0` 2026-09-26; external red-team: nothing critical or high) auth: `401` with resource metadata, JWKS verification, audience equality, issuer
  check, the principal handed downstream and carried on every audit row; an in-process test issuer;
  key-set caching, one refetch on an unknown key id, fail-closed on fetch failure, and a stated
  clock-skew constant, each with its negative test (`architecture.md` §5, *Key-set fetching*).
- `CSR-WO-1003a` — (built, merged `fcb415f` 2026-09-26) auth corrections from the `-1003` review and red-team: an
  issuer outage answers `503` with `Retry-After`; a token lifetime horizon; `typ` spellings and an
  optional strict mode; audit-line escaping of line separators and bidirectional controls; scoped
  private-CA trust; an audit line when audience and resource URL differ; JSON-RPC errors audited
  (`architecture.md` §5, *Token acceptance*).
- `CSR-WO-1004` — (built, merged `bfeb418` 2026-09-26; owns the supply-boundary and P1 evidence clauses) the teaching edition's skeleton and its first tool (`read_only`), its manifest, and
  the supply-boundary test that fails if an edition exports anything other than tool definitions, a
  manifest, a deploy scaffold, or a registered implementation of a core interface.
- `CSR-WO-1006` — (built, merged `4182858` 2026-09-26) core corrections from the `-1004`
  adversarial pass: admitted tools deeply frozen so nothing in the process changes what `tools/list`
  serves (N2); the cage opens without blocking and admits regular files only; the Windows cage
  resolves symlinks and junctions, measured on `windows-latest`.
- `CSR-WO-1007c` — (built, merged `a2c6b9f` 2026-09-28; after the exit, not an exit clause) from the re-test #2 report: the installed
  `clearseal-node` runs (a `#!` line and a main-module check that holds through the npm bin symlink);
  start refused when `NODE_OPTIONS` or the process's own flags preload a module (`--import`, `--require`,
  `--loader`); the checker treats any parse error as a finding (M-1, `import source`); an edition that
  ships an install-time lifecycle script is a finding.
- `CSR-WO-1007b` — (built, merged `9421cce` 2026-09-27; **P1 exited** on its clean H1 re-test #2) the core owns
  the process entry: `clearseal-node` reads every operator setting and the manifest into a frozen
  snapshot before it imports the edition named by `CLEARSEAL_EDITION`; editions have no `bin/`. From
  the re-test's H-1 against `31a2bf3`: `startNode` read the environment after edition code had run.
- `CSR-WO-1007a` — (built, merged `31a2bf3` 2026-09-27; the re-test's third pass found H-1 → `-1007b`) the operator
  names the manifest: `startNode` reads `CLEARSEAL_MANIFEST` from configuration and audits its hash;
  editions stop exporting a manifest path. From the H1 re-test (F1, F2): `-1007` still let the edition
  name the manifest that approves it — the architect's design defect, twice in one phase.
- `CSR-WO-1007` — (built, merged `cc9cd0b` 2026-09-26) the core
  owns node assembly: `startNode` reads the committed manifest file and builds gate, registry and
  transport; editions import only types from the core (and `startNode` in `bin/`); the boundary
  checker's rules hold under aliasing; the P1 evidence test gains containment and audit clauses.
  From the P1 exit red-team's H1 — a planted edition built its own gate — whose root was the
  architect's `-1004` WO putting assembly in the edition.
- `CSR-WO-1006a` — (built, merged `b5e1f92` 2026-09-26) two transport corrections from `-1006` FEEDBACK before the
  P1 exit red-team: a handler is called with no `this` (A5: an unaudited cage); the running config is
  deeply frozen (A7).
- `CSR-WO-1005b` — era-dependent status mapping: legacy-era JSON-RPC errors at `200` with the
  error object (measured: the official SDK client drops the body at `400`); HTTP-level refusals
  and the modern era untouched; the official SDK returns only as a test-only dev dependency to
  keep that measurement as a regression test.
- `CSR-WO-1005a` — transport corrections from the `-0101` spike: the validation pool closes with
  the server (a handle-count test), and an `input_required` result under the legacy era is a
  proper JSON-RPC error, never a `500`; the Tasks extension's three required core changes listed.
- `CSR-WO-1005` — **the transport, owned:** a stateless Streamable HTTP layer written against the
  `2026-07-28` specification — POST-only JSON-RPC, `_meta` carrying protocol version and client
  identity on every request, `server/discover`, `resultType`, the routing headers, list TTLs — with
  the legacy `2025-11-25` `initialize` served on the same endpoint as a pure function for one
  deprecation window; the official SDK out of the runtime path. Hardening in the same layer:
  `Origin` and `Host` checks, body cap, per-call timeout, concurrency cap, batch refusal, no
  session, no server-initiated request; every call validated against its pinned schema with
  `additionalProperties: false` by default; result size capped. Each limit asserted by its own
  test; the served revision probed and recorded, never assumed. Spec-first: the WO cites the
  specification sections it implements.
**Exit gate:** each of N2, N3, and N4's falsification rows runs as a test and is proven able to fail
by deleting the control it guards; a hand-edited description leaves that tool absent from
`tools/list` on restart; `curl -i` unauthenticated returns `401` with a `WWW-Authenticate` header
carrying `resource_metadata`, and a token with a different audience also returns `401`; the
enumeration detector goes red when a local copy of the standard's field list is edited; every
committed cross-language vector hashes identically in the core; the supply-boundary test exists and goes red on each planted edition-side control in its corpus, including the P1 exit red-team's (static reading is best-effort against a hostile author — `architecture.md` §4; the guarantee is that the node serves only tools whose definitions hash to the manifest the operator configured — `-1007a`, and every setting that decides it is read before any edition code runs — `-1007b`); a forged `Origin` and an extra request property are each
refused before any handler runs.

### P2 · The rest of the core, and a teaching edition a reader can hold
**Goal:** every control in `architecture.md` §8 through the provenance row is built with its
red-proof, and the teaching edition demonstrates every rung except exec.
**Depends on:** P1; the P0 spikes for the two modules they gate.
**Invariants in play:** N1, N5, N7.
**Work orders:**
- `CSR-WO-2000` — (built, merged `4478a35` 2026-09-27; elevated refused at construction until `-2001` lands) capability: the four-rung ladder, the orthogonal untrusted flag, Rule-of-Two
  computed as an obligation, `owned_state` with a pinned one-line recoverability basis.
- `CSR-WO-2001a` — (deferred; trigger: a client this reference must serve honours in-call approval, and a tool class
  whose claim is "a human is present") the in-call (MRTR) approval tier for contained `state_change`.
- `CSR-WO-2001` — (built, merged `336a65e` 2026-09-30, with the Grok red-team amendment and the 2026-09-30 ruling; grant then reinvoke, separate approval listener, human or delegated approver, never the requester; Rule-of-Two approvals human-only) approval: the `ApprovalBackend` interface; grants bound to (principal, tool,
  argument digest, nonce, expiry) with the approver recorded, single-use, redemption a separate
  audited event; MRTR `requestState` consumed on first use and a decline terminal (`-0101` B1);
  a grant redeemable only by its requesting principal (`-0101` B2); the tier per capability class
  ruled from the operator's client-half findings; a deterministic test backend, a console backend, and the confirm-URL backend with
  a pluggable notifier; the approval route unreachable by the tool-calling principal, proven by a
  test; the transport the spike ruled.
- `CSR-WO-2002` — (built, merged PR #59 2026-09-27; fail-closed start, `seam-only` dev mode; limits stated in §5) audit: the `AuditStore` interface with a JSON-lines backend; argument values
  replaced by keyed digests with a key-id prefix; hash-chained rows; signed checkpoints to an
  anchor sink; the `audit verify` command. The OS-log backends land with their editions (P3, P4).
- `CSR-WO-2007` — (built, merged `bfccccf` 2026-09-28) tripwire and rate limit, as two controls: a read-burst tripwire that emits one
  loud audit event and refuses nothing; a per-principal rate limit that answers `429` with
  `Retry-After` and leaves other principals untouched.
- `CSR-WO-2008a` — (built, merged `712d832` 2026-09-28; 14½ → about 4¾ minutes at 145 rows, 4 shards) the control-deletion job sharded: `--shard i/n` with a proven
  partition, a CI matrix sized by one number, and an aggregate job that keeps the name
  `control-deletion`. Ruled by the gate: the job stays an optional check until the gate decides it
  should gate merges; designed now to scale, engaged as needed.
- `CSR-WO-2008b` — (built, merged `81a7d5d` 2026-11-27) the validation deadline gets its control-deletion row, F2 bounds the call near
  `validationTimeoutMs`, the heap-growth measurement stops reading unswept heap, and the shard count
  is re-sized to the five-minute rule; from `-0002b`'s FEEDBACK.
- `CSR-WO-2008c` — (built, merged `f6080e9` 2026-11-28) every built §8 control fails its own row: the two missing red-proofs (the 408
  request timeout, the approval listener's receive timeout), rows for the controls `-2008b`'s sweep
  found without one (including each `CHECKS.md` check), every test file in some row's baseline, and a
  detector that fails CI when a control or a test file drops out of the job.
- `CSR-WO-1005c` — (built, merged `97c66c5` 2026-11-28) the validation pool never times a job against a worker that is not ready (`-2008b`'s
  test-side workaround reverted), and the receive timeouts fire at their setting (`-2008c`).
- `CSR-WO-2008d` — (built, merged `eab5890` 2026-11-28) the heap test sees about 1 KiB retained per request
  (it saw 16 KiB) and catches a retained dispatch context; an argument-only leak stays inside CI's honest
  noise, recorded as ruled. The deadline fixture keeps its margin on a loaded builder; 22 shards.
- `CSR-WO-2008f` — (intent) the statelessness red-proof by retained-object count (a heap snapshot), so
  that a leak of the arguments alone turns it red on CI; `-2008d` finding 1. Not on P2's critical path.
- `CSR-WO-2008e` — (intent) a Windows control-deletion shard, for the controls only a Windows runner can
  turn red (`adversary-windows.test.ts`); after `-2008d`.
- `CSR-WO-2010` — (built, merged `e2bf41a` 2026-11-28) spike, then STOP: interop against the official `2026-07-28` implementations — the
  SDK v2 client and the conformance alpha agree with ours on every probe that ran; no security-relevant
  disagreement; one wire-form defect ruled (D10 → `-2011`).
- `CSR-WO-2011` — (built, merged `f01801c` 2026-11-28) a call whose arguments fail the pinned schema is refused before the handler and answered
  as a tool execution error (`isError: true`), as the tools page prescribes, with the audit and rate
  accounting unchanged and no argument value echoed (`-2010` D10).
- `CSR-WO-2008` — (built, merged `290077a` 2026-09-26: 45 controls; pulled forward during the P1 exit red-team, rows for every control built so far) the control-deletion job: each control stubbed out in turn, the suite required to
  fail for each; wired into CI as its own job.
- `CSR-WO-2009` — (built, merged `89b66ac` 2026-12-04 after an external red team and three fix rounds; canonical form version 2; R3, the shared ReDoS guard, is backlog with A3) the *resources* and *prompts* primitives (`resources/list`, `resources/read`,
  `prompts/list`, `prompts/get`, their list TTLs and `Mcp-Name` mirroring), pinned and validated
  like tools, so the official conformance suite's remaining scored scenarios pass; SSE progress and
  `completion` stay out until a tool needs them. Ruled under the completeness bar.
- `CSR-WO-2003` — (built, merged `441acd9` 2026-11-30 with `-2003a`, after the external red team) the capability ceiling and tiered windows, defaulted-safe.
- `CSR-WO-2004` — (built, merged `424f527` 2026-11-30 with `-2004a`, after the external red team) message provenance: the envelope the spike ruled, signing by a small isolated
  signer interface, verification through three fail-closed gates.
- `CSR-WO-2004a` — (built, in `424f527`) red-team fix on PR #99 (M3): nonces expire only against the latest accepted
  reading, so a refused message never forgets a live nonce; a full memory refuses. Lands in PR #99.
- `CSR-WO-2003a` — (built, in `441acd9`) red-team fixes on PR #101: the window policy pinned by an operator-supplied
  digest, start refused on mismatch (M1); a short proposal lifetime and the proposer's address shown
  to the approver (M2). Lands in PR #101.
- `CSR-WO-2001b` — (built, merged `0840823` 2026-11-30) red-team fixes on `main`'s approval (M4, M5): only live requests count and the
  limit a caller meets is its own; containment lets a delegated approver decide only for a tool the
  operator lists by name and exact hash; and (M5b, stricter than the standard) an untrusted-input state-change tool always needs approval, containment alone no longer registers it.
- `CSR-WO-2012` — (built, merged `94d97a4` 2026-12-01; written 2026-11-30 after `-2001b`, `-2003a` and `-2004a` merged) the red team's lows and infos as one
  batch: L1–L12, I1–I3, the window policy's sanity cap, lazy window rows, the property tests §8 lists
  for provenance, and the fix rounds' leftovers: repeated nonce-memory walks at a bound, the purpose text imitating the proposer field, a next-step sentence for the `capacity` refusal, and narrowing the webhook guard's leak-gate allow entries to dedicated data files. Written once the mediums are merged, so it is
  built against their code.
- `CSR-WO-2012a` — (built, merged `d76afdc` 2026-12-01) the deletion runner's pipe test, intermittent on docs PR #108: the cause was the test's listener order, not the runner; the test now holds the runner on a full pipe and names the child's exit and stderr on failure. Test only.
- `CSR-WO-2005` — (built, merged `37eaa75` 2026-12-06 after an independent red team and two fix rounds; tools ruled in architecture §10 that day; `npm run tour` is the walkthrough clause as a command) the teaching edition completes: four tools, the construction-refused exec fixture
  in the test suite, every module annotated with its ClearSeal clause, and the guided failure tour
  (`npm run tour`) that runs each red-proof live and prints what refused and why.
- `CSR-WO-2006` — (built, merged `3712fbf` 2026-12-06; not security-critical: the core diff is empty) the development authorization-server harness under `dev/`, labelled not-a-product,
  with a written walkthrough of the flow completing locally (`npm --prefix dev/as-harness run walkthrough`, ten steps, three negatives).
- `CSR-WO-2013` — (built; red-teamed 2026-12-06; fix rounds `-2013a`, `-2013b` and `-2013c`; re-tested and spot-checked; merged `a4f4164` 2026-12-07 on the gate's ruling) five core follow-ups,
  from `-2005`'s FEEDBACK and red team and from PR #118's CI: (1) a cage `replace(path, bytes)`, a temp file
  in the same directory and a rename, closing the hard link removed after the open (D2), the torn copy and
  the second writer, which the teaching edition then writes through; (2) the post-open check refusing a
  ` (deleted)` descriptor target and a dev/ino mismatch; (3) the approval view escaping blank look-alikes
  (U+00A0, U+2800, U+3000 and the rest of `Zs`) and marking mixed-script words (F6); (4) deletion rows for
  the provenance verifier's `unsigned` and `unknown-key` checks; (5) every test file owning its `/tmp`
  fixtures, after a shared one let the `cage-undeclared-reach` row stay green under its stub once.
  After `-2006`, before the full-system red team.
- `CSR-WO-2015` — (built; red-teamed; fix round `-2015a`; merged `2ddd379` 2026-12-07 on the gate's ruling) the structural approval view: the node states, in fields only it
  writes, each top-level argument's name and each value's type and length, so a key forged inside a string cannot
  pass for a field whatever a font draws; with two Lows from the external red team's spot-check at `f9f3d65` (the
  ` (deleted)` check and default-ignorables; a voucher spanning several scripts). After #122 merges, before the
  full-system red team.
- `CSR-WO-2016` — (built; red-teamed; fix round `-2016a`; merged `5ab4a22` 2026-12-08 on the gate's ruling) check before destroy: the cage's
  `w` truncates only after its post-open checks pass, closing `-2015` D5's trailing-dot alias and every alias like it;
  and the approved call is the executed call (`-0`; fields outside `arguments` that reach a handler). After `-2015`,
  before the full-system red team.
- `CSR-WO-2017` — (built; merged `de8e2c2` 2026-12-08 after the full-system red team's re-test; held out of the
  repository until then, by the gate's ruling) the P2 exit fix round: every core event audited by name, a
  per-principal in-flight cap, operator files outside every root, an unanchored log told apart, decide only after
  show, cross-origin refused on the approval listener, and a deletion baseline that does not decide on wall-clock time.
- `CSR-WO-2018` — (built; merged `a5edfbc` 2026-12-08; held out of the repository until then, by the gate's ruling)
  refusals no verified principal stands behind are counted per window rather than written a row each, a principal's
  repeated `rate-limited` refusals aggregated, the tracked principals capped; pre-decision window rows by the actor;
  the window purpose a keyed digest; and, by the architect's ruling in place of a connection bound, `Connection: close`
  on every response no verified principal stands behind.
- `CSR-WO-2014` — (built: part A merged `ea0895a` 2026-12-07, part B merged `7a24d4f` 2026-12-14, before the exception's expiry; the gate's rulings of 2026-12-06 and 2026-12-08) part A: the dependency audit fails the build on
  High and Critical in the root and `dev/as-harness` lockfiles, fails closed when it cannot complete, and allows one
  written exception: the three Windows-only `cross-spawn` advisories, one Critical and two High (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh,
  GHSA-w3gc-668g-rf8f), each with its reason, expiring 2026-12-13, after which the entry fails the build. Fireable once
  `-2013` parks for its red team. Part B, on or after 2026-12-12: re-lock `cross-spawn` to 7.1.1 or later in both
  lockfiles and remove the entries, and add a test that `ci.yml` keeps the audit flags (D4). With the gate's ruling of
  2026-12-08 (B.1): runtime dependencies fail on High or Critical, dev dependencies on Critical only, dated
  exceptions with a scope, and `audit` added as a required check after merge. Rescheduled by the gate on
  2026-12-09: it starts after work resumes at 2026-12-13 23:00 UTC and must land by the end of 2026-12-16 UTC, the
  exception's expiry moved to match; only the gate extends the expiry. Off the critical path. Part B landed with the
  exception file empty; `audit` becomes a required check by the gate in Settings.
- `CSR-WO-2021` — (built, merged `a1bec93` 2026-12-14) each audited lockfile is the one npm would write: the root and
  `dev/as-harness` lockfiles are regenerated offline and compared byte for byte, and each registry entry is compared
  with the registry's metadata for its exact version, so a hand-set flag, `resolved`, `integrity` or `version` fails.
- `CSR-WO-2022` — (built, merged `51bba58` 2026-12-16 on the gate's ruling; published after the merge) the audit covers
  what the workspaces depend on: the root's audit lines select every workspace (`'--workspace=**'`) from the checkout
  itself (`--prefix .`), and the lockfile check refuses a workspace the selection or npm would miss (rule W).
- `CSR-WO-2023` — (built, merged `2160d99` 2026-12-16) the two test flakes, each fixed at its measured cause in the test (the one-writer test's
  Windows timing, the approval listener's `EADDRINUSE` baseline, the schema pool's readiness baseline), the interop spike's lockfile re-locked, and §8's
  *No URL credential path* row given its own deletion row, then marked *built*.
**Exit gate:** every row of `architecture.md` §8 through *rate limit* reads *built* with its
red-proof named; the control-deletion job is green, meaning every stub made the suite fail; the northstar §3 walkthrough reproduces step for step on a fresh clone; an
unapproved `elevated` call is proven not to execute; a window opened for one principal is proven not
to authorise another; an unsigned message and a signed-but-unlisted-author message are both rejected;
the local walkthrough completes against the harness with an audience-bound token; a grant redeemed
twice is refused the second time; `audit verify` reports a deliberately truncated chain. **And a full-system red
team has passed over the whole core as it stands at the gate** (ruled 2026-12-04): an external,
Mythos- or Fable-class reviewer that built none of it, given the code rather than the architect's
conclusions, across every P2 control together (approval, provenance, ceiling, tripwire, rate limit,
resources and prompts), with no High open. The per-PR red teams on security-critical work orders do
not stand in for it: they look at one diff, and this one looks at how the controls compose.
**Exit record** (2026-12-16, at `main` `51bba58`), clause by clause, for the gate's declaration. A fresh clone means a
clone of the repository at that commit and `npm ci`, nothing else.

| Clause | Evidence | Holds |
|---|---|---|
| §8 through *rate limit* reads *built* with its red-proof | Every P2 control in the span reads *built*. Two rows do not: *No URL credential path* reads *planned* although both its proofs are built (the leak gate's `url-token` rule, `-0001`; the transport's refusal of a query-string token, `-1003`, whose deletion row sits under the `401` row). It turns *built* once it has a deletion row of its own, which the coverage detector requires (`-2023` item 4); *Linux per-process cage* reads *planned — P3* and sits inside the span by table order only. P3's own exit gate names it | yes for every P2 control; **the gate's reading asked for the cage row** |
| The control-deletion job is green | `control-deletion` succeeded on `51bba58`: 757 of 757 rows, each stub failing its named tests by assertion, in 22 shards | yes |
| The northstar §3 walkthrough reproduces on a fresh clone | `npm run tour`: exit 0, 13 of 13 steps refused as expected, no leftovers: an edited description (drift), an undeclared sink (reach names it), an unsigned message and an unlisted author, a call without approval (not run, the file unchanged), a wrong-audience token (`401`). The suite (`npm run check`) is green on both CI legs; on the measuring sandbox it passed 1667 of 1669, the two failures being the sandbox's (no IPv6 loopback; no `ssh-keygen`) | yes; the suite on CI |
| An unapproved `elevated` call does not execute | `test/approval/flow.test.ts` APR-1; the teaching edition's `writing.test.ts`; row `approval-gate-before-handler` | yes |
| A window for one principal does not authorise another | `test/ceiling/flow.test.ts` WIN-19; row `window-binds-principal` | yes |
| An unsigned message and an unlisted author are rejected | `test/provenance/provenance.test.ts` (`unsigned`, `unknown-key`, `not-listed`); rows `provenance-unsigned`, `provenance-unknown-key`, `provenance-author-listed` | yes |
| The harness walkthrough completes with an audience-bound token | `dev-as-walkthrough` succeeded on `51bba58`, and re-run on a fresh clone: 11 of 11 steps, including the token's audience and the refusal of a token for another resource. The job is an optional check | yes |
| A grant redeemed twice is refused the second time | `test/approval/flow.test.ts` APR-3; row `approval-redeemed-once` | yes |
| `audit verify` reports a truncated chain | `test/audit/verify.test.ts`; tour step 12 (`truncated-behind-checkpoint`); row `audit-verify-truncation` | yes |
| The full-system red team, no High open | The re-test at `11f9173` found no High open; `-2017` (`de8e2c2`) and `-2018` (`a5edfbc`) merged (Amendments, 2026-12-08; `architecture.md` §10) | yes, on the record |

Notes for the gate, none of them a failing clause: running `npm test` before anything is built cancels the tests that
need a built edition, which say so (`npm run check` builds first, as `CONTRIBUTING.md` says); and the harness
walkthrough's job is optional, so it does not block a merge.

### P3 · Linux host edition
**Goal:** a generic Linux host server that a person, or an agent working for one, can pull, deploy and extend
in minutes, with the cage a port would need proven as a fixture.
**Depends on:** P2; `-3001` also on release integrity (built) and P6's `-6001` (the entitlement map's file).
**Order** (the gate, 2026-12-16; `-3000` first by the gate's word of 2026-12-17; `-3003` inserted 2026-12-17 from `-3000`'s
stop; `-3004` inserted 2026-12-18; `-3004a` split from it 2026-12-22; `-3007` inserted 2026-12-28 from `-6000a`'s stop):
`-3003` → `-3004` → `-3004a` → `-3000` (amended) → `-6000` → `-6001` → `-3002` → `-3005a` → `-3006` → `-3007` → `-3001`, with the rest of `-3005` (proposed) after `-3005a`, its place the gate's call. `-6000`
goes as soon as its inputs are in place. Between `-3003` and `-3004`, `main` is frozen and tagged `v0.3.0-rc.1` for an
outside review (the gate, 2026-12-20).
**Invariants in play:** N1, N6, N7, N8.
**Work orders:**
- `CSR-WO-3003` — (built, merged `c0fdd7c` 2026-12-20, PR #163, after an external red team and ten fix rounds) core seams the edition needs,
  from `-3000`'s stop (PR #161): a core-owned systemd binding behind `cage.service` (show, restart, journal for a pinned
  unit; fixed programs and argument vectors; G1), the journal as the audit anchor with a best-effort row mirror (G2),
  the `svc:` grammar widened as canonical form version 3 (G3), `Cage.list`, an edition's definitions built from its
  validated settings before pinning, and the supply-boundary `cage` kind matched to the interface.
- `CSR-WO-3004` — (built, merged `2030f22` 2026-12-22, PR #167, after outside reviews and twelve rounds) edition lockdown: no code from strings, frozen intrinsics and the prototypes and globals the core
  reads before the first edition import, the stated in-process limits re-read and closed or restated,
  `defaultCageFor` restricted, a cage's work in flight at its call's end (F40), the call token across shared code
  (F33), one verifier helper, and a process left in the child's group held by something that cannot be reused.
- `CSR-WO-3004a` — (built, merged `ec7ec6c` 2026-12-23, PR #168, after three rounds and a sixth outside review) `-3004`'s
  thirteenth round as its own work order: copies at the cage's native boundary, one gate on every value the cage hands
  a handler (primitives, frozen plain records, byte copies), the lockdown's deletions of Node's non-copying
  asynchronous paths with a fail-closed global inventory, and an append written as one write. Its stated limit:
  installed edition code is trusted code (`SECURITY.md`, `architecture.md` §4).
- `CSR-WO-3000` — (built, merged `9ca0e3e` 2026-12-24, PR #161, after an external red team, two fix rounds and two
  re-tests; written 2026-12-16; stopped 2026-12-17 at its flag-and-stop; amended the same day and again 2026-12-23;
  built on
  `-3003`) the tool set: status, journal, processes, disk and network summaries, file
  operations fenced to a configured root (real-path resolution, beneath-only, no final symlink
  follow — a symlink escape is a required negative test), service restarts bounded to a declared
  allowlist; each tagged, each with its containment domain; the edition's manifest; the system-journal
  `AuditStore` backend. Tools are fine-grained (one action each, never a mode argument that widens a tool), so that
  P6's map can grant a caller one action without another.
- `CSR-WO-3001` — the deploy scaffold: the service unit template, the dedicated non-root user, the idempotent
  install script, `.env.example`. **Amended 2026-12-16:**
  - the unit template is release integrity's hardened launcher (`architecture.md` §6; RI-34…RI-39): fixed
    environment lines in the unit, no environment file the service reads at start, the signal that opens the
    inspector disabled, and a read-only root. This replaces the `0600` environment file; secrets stay in operator
    files outside every root, as `-2017` placed them;
  - the install deploys a signed release: it installs the release tree, enrolls the operator's public key, and
    refuses to finish unless the release verifies (`release verify`), so the first start already runs under
    refuse-start;
  - a slot for P6's entitlement map: an operator file outside every root, named by a fixed setting and pinned by
    digest like the window policy, with an example that grants nothing;
  - authorization-server recipes, documentation only (the node stays issuer-agnostic, N8): the hosted issuer that
    works today, and the self-hosted path the gate named (below, P6), each with the one-audience-per-node rule: every
    node has its own audience, and accepts no token minted for another node. **The issuer a deployment uses is the
    gate's call at `-3001`.**
  The install script installs from the lockfile only, refuses on an extraneous or missing package,
  and prints the installed bill-of-materials digest; `/health` reports it (`architecture.md` §5,
  *Dependencies*).
  **Amended 2026-12-30 (the gate): easy to deploy and to extend, for a person and for an agent.** Many people who find
  the repository will hand it to an agent. The scaffold is built for both, on one path, in three parts:
  - **`-3001a`, the deploy path:**
    - one entry point, `npm run deploy -- <plan|apply|verify>`, the same for a person and an agent;
    - every input comes from one operator settings file, validated against a published schema with an example. There
      are no prompts, no secret on the command line, and no environment file the service reads;
    - `plan` is read-only. It checks the host and lists every step `apply` would take. Each step says whether it needs
      root, and whether it **needs a person** (below);
    - `apply` is idempotent and does only what `plan` listed. Its root steps are a separate list a person can run
      themselves;
    - `verify` checks what P3's exit gate asks: `release verify`, a `401` with resource metadata, `/health` from off
      the host, and the journal anchor;
    - with `--json`, each subcommand writes one versioned, documented record per step, with stable exit codes, so a
      program can drive it and stop where it is told to;
    - the script has **no flag that skips, weakens or turns off a control or a check**. A failed check stops it;
    - CI runs `plan --json` against the schema, and `apply` then `verify` on the runner.
  - **`-3001b`, the agent contract and the extension path:**
    - **`AGENTS.md` at the root.** It covers:
      - what an agent may do: read, build, test, run `plan`, and run `apply` with the privileges its person gave it;
      - what it must never do: turn off or weaken a check or a control, skip a test, hold or ask for the release
        signing key or any issuer secret, answer an approval, widen the entitlement map, or deploy a release that does
        not verify;
      - where it stops for a person: every step `plan` marks so, which are enrolling the operator's public key,
        choosing the issuer and registering the node with it, writing the entitlement map's grants, and every
        approval.
    - **A quickstart** in `README.md` for the person, on the same path. The long operator recipe stays as the
      reference.
    - **The issuer recipes** carry `-6000`'s rules for operators, and its neutral self-check that readers run against
      their own provider.
    - **A worked example of adding your own tool,** kept as tested code, so it cannot rot. It goes from a fine-grained
      tool with its tag, containment domain, manifest entry and red-proof test, through building and signing a release
      with your own key, to enrolling that key and deploying it with `-3001a`'s path.
  - **The cold test, a clause of P3's exit gate:**
    - on a disposable host, a fresh agent session given only the repository, and separately a person given only the
      repository, each reach a green `verify`, with no help beyond what the repository says;
    - the agent's stops for a person are the ones `plan` marked, and no others;
    - what either got stuck on is fixed in the repository, and the test is run again;
    - who acts as the person is the gate's call.
- `CSR-WO-3002` — built, merged `9c9d44c` 2026-12-25 (PR #171): the per-process cage fixture, a socket-activated
  systemd template installed at deploy (the gate's ruling on part A's measurements), with its two unit files shipped as
  the fixture's and every reach class red-proofed on CI's runner.
- `CSR-WO-3005a` — built, merged `f0af91c` 2026-12-27 (PR #174): the cage's launcher, an argument-checking
  system-call filter that closes `-3002`'s three stated kernel routes, with the host refusals CAGE-20 to CAGE-24.
  Uncharged kernel memory on a shared kernel is a stated limit (the gate, 2026-12-26), bounded by measured floors and
  CAGE-24's refusal of a host too small for them; on CI's 16 GiB runner that refusal needs about 15.6 GiB, accepted
  for now.
- `CSR-WO-3006` — built, merged `9881a28` 2026-12-27 (PR #180): the Lows and Infos the external re-tests of `-3000`
  and `-3005a` left, a CI inode bound judged against what CAGE-24 budgets, and the trigger for the rest of `-3005`:
  a hermetic test on the set of editions and a pull-request job on the author. Its external red team found nothing
  above Low; fix round R1 fixed the six Lows. The gate's steps for the author job, done 2026-12-27: the
  repository's Actions policy allowing only `pull_request_target` for `.github/workflows/author.yml` is active; the
  job's first run passed on PR #181; and `pull-request author` is required on `main`, pinned to the GitHub Actions
  app, with runs from all outside contributors held for approval.
- `CSR-WO-3007` — built, merged `6298282` 2026-12-28 (PR #182): a delegated token is not its subject. A token
  naming an acting party (a top-level `act`, RFC 8693) is refused (C8), found by `-6000a`'s measurement of an issuer
  that permits token exchange, which it interrupted. Its external red team found nothing above Low and no way past C8;
  fix round R1 stated what C8 recognises and its limit, and counts a refused bearer on the approval and window routes
  by the verifier's reason.
- `CSR-WO-3005` — (proposed 2026-12-23; placement the gate's call) editions in their own process: each edition runs in
  a long-lived child built on the loader's locked-down child and on `-3002`'s measured sandbox, and the node talks to
  it with serialized data only, so what `-3004` and `-3004a` state as limits against a hostile edition becomes a
  process boundary. Linux first; Windows a stated limit. One spike and two build work orders. **Required first** (the
  gate, 2026-12-25): a launcher with an argument-checking system-call filter, closing `-3002`'s three stated kernel
  routes (the lock commands and `flock`; the socket-filter options; `socketpair` for any family but `AF_UNIX`),
  before any hostile child runs in the cage; built as `-3005a`. A long-lived child also needs its own lifetime bound
  and a uid of its own, which `-3002`'s fixture does not give. **The gate, 2026-12-26:** a truly hostile long-lived
  program runs in its own small virtual machine, since a shared kernel cannot bound the kernel memory it holds
  uncharged. Also for `-3005`: bind only the files Node needs rather than all of `/usr`, which shrinks CAGE-24's
  inode and dentry terms, and whether `INODE_PIN` allows for a slow walk. **Held by the gate (2026-12-27):** every edition today is
  written and reviewed inside the project, so the in-process lockdown and the cage's stated limits cover the risk
  there. The rest of `-3005` comes back before any edition from outside that circle runs: a third party's, a
  client's, or one an agent wrote that nobody reviewed.
**Exit gate:** on a disposable host with nothing pre-installed, the install script completes without
manual steps; an unauthenticated request returns `401` with resource metadata and `/health` returns
`200` from off the host; the service is answering again after a reboot without intervention; the
fixture tool's egress attempt from inside the cage is blocked and the block is asserted by a test;
the edition's manifest contains no `arbitrary_exec` entry; a symlink planted inside the fenced root
that points outside it is refused; the audit's checkpoints are present in the system journal after the reboot,
and `audit verify` passes on the exported anchor (amended 2026-12-17 from "audit rows are present in the system
journal", by the gate's ruling G2: the journal never acknowledges a row, so it anchors the log and does not hold it). **Added
2026-12-30 (the gate):** the cold test (`-3001`): a fresh agent session and, separately, a person, each given only the
repository, deploy to a green `verify` on a disposable host, and the agent stops for a person only where `plan` said it
would.

### P4 · Windows host edition
**Goal:** the same categories on Windows, proven on the proving ground and not only in CI.
**Depends on:** P2. Independent of P3.
**Invariants in play:** N1, N6, N7, N8.
**Work orders:**
- `CSR-WO-4000` — the tool set, PowerShell-backed, tagged and pinned.
- `CSR-WO-4001` — spike, then build: service registration (wrapper or scheduled task) under a virtual
  service account, never LocalSystem; the install script; a lint that rejects non-ASCII bytes, a
  byte-order mark, or shell chaining in any script the edition ships; the Event Log `AuditStore`
  backend.
  The install script has the same lockfile-only, refuse-on-drift, print-the-digest behaviour as
  the Linux one.
- `CSR-WO-4002` — acceptance on the proving ground, operator present.
**Exit gate:** CI runs the edition's suite on a Windows runner; on the proving ground the install
script completes, the `401`/`200` probes pass from another machine, and the service answers again
after a restart; the script lint goes red on a planted non-ASCII byte; the service runs as the
virtual account and not as LocalSystem, shown by the service's own identity query.

### P5 · Upstream feedback and the template upgrade
**Goal:** what this build proved reaches the standard and its templates, so the next node ports
instead of re-inventing.
**Depends on:** P2 for the template upgrade; P1 for the canonical-form amendment.
**Invariants in play:** N3.
**Work orders:**
- `CSR-WO-5000` — the canonical-form amendment: the specification from `-1000`, packaged for the
  reference node's Python side and proposed as an amendment for the standard's next version. Lands
  in other repositories; tracked here because it is this project's finding.
- `CSR-WO-5001` — the template upgrade in the fleet build-standard skill: either upgrade both
  canonicalizers to ten fields with `containment_domain`, exec refusal, the reach test, and
  provenance — or replace the templates with a pointer to this core. The gate rules which
  (`architecture.md` §9).
**Exit gate:** a server scaffolded from the upgraded templates (or from the pointer) passes the same
conformance checks the teaching edition passes; the standard's next version carries the
canonicalization amendment, or this table records the reason it does not.

### P6 · Caller entitlement — *trigger-gated*
**Goal:** a principal → allowed-tools map, enforced at the gate, pinned as a second artifact.
**Depends on:** P2. **Trigger:** any consumer needs a second principal with a different tool set.
**Met 2026-11-29** by the gate's statement that the reference serves per-caller curated tool sets
(*"Some users can get the full suite of tools, some may only be allowed a certain set of tools"*):
sequenced after P2's exit; its spike comes first.
**Placed** (the gate, 2026-12-16) inside P3's order: `-6000` first, `-6001` after `-3000`, so the map is built
against real fine-grained tools and the deploy scaffold (`-3001`) ships its file.
**The rule that does not move:** what a caller may call lives in the node's pinned map, never in the authorization
server. Scopes and roles an issuer puts in a token may be logged; they are never obeyed. Measured in an earlier spike
on two issuers: a hosted issuer dropped a custom scope from user tokens without an error (machine tokens kept it), and
a self-hosted one carried roles, not scopes; neither bound the token's audience to the server it was requested for.
Both carried a stable subject and a client identifier.
**Work orders:**
- `CSR-WO-6000` — (written; fireable once the gate's inputs are in place: a spike-only environment of the hosted
  issuer, and the self-hosted issuer run on the build host or the disposable P3 host) spike, then STOP: the map's key and the issuers it runs against. Starting point: the key is
  (subject, client), both read from the verified token. The issuers: the hosted one that works today, and the
  self-hosted one the gate named as the planned path if and when the reference leaves a third-party issuer, provided
  it fits without anyone building or maintaining a provider. An OIDC provider library is the fallback only if neither
  fits. Any other serious issuer can be documented through standard OIDC; the test is the least work for the
  highest return. Each identity is tested with a fresh login. What it measures, in order:
  - **T1, client registration:** does a stock MCP client connect without a hand-made client (dynamic client
    registration, client metadata documents), and what does each issuer publish in discovery;
  - **T2, audience binding:** a token requested for a registered resource carries that server as its audience; an
    unregistered resource is refused; a refresh keeps the binding and cannot move it to another resource; the same
    holds for machine tokens; the node refuses a token bound to a sibling node. Verified live, not assumed from an
    issuer's documentation. The one-audience-per-node rule stands whatever T2 finds;
  - **T3, agent identity:** one machine client per agent, each with its own subject and client;
  - **T4, claim stability:** subject and client unchanged across refresh and a new login;
  - **T5, token exchange** (RFC 8693), where an agent acts for a user;
  - **T6, lifetime and revocation:** how long a token lives, and whether the node can learn of a revocation;
  - **T7, end to end:** the node's `401` and resource metadata lead a client through each issuer, and a signing-key
    rotation is survived.
- `CSR-WO-6001` — the build: the map as a second pinned artifact, checked at load (drift refuses start, as the window
  policy's digest does), enforced at the gate before approval and windows, refusing a tool outside the caller's map
  with its own audited event and a deletion row.
**Exit gate:** a principal calling a tool outside its map is refused; editing the map without
re-approval is reported as drift at load.

### Release integrity — *built (CSR-WO-2019 parts A and B)*
**Goal:** a node refuses to start on a distribution whose digest or signature does not match what
was released: the manifest's `build` block verified with a custody-ruled key, and handler code covered
by a digest, so that write access to the deployed tree cannot change what a pinned tool does.
**Why it is here:** the external red team rated its absence critical (RT-01, 2026-11-30); the gate kept
it unenforced by design for now and put it on the roadmap. Its state, and the limit of self-attestation, are
in `architecture.md` §6 and §8 and in `SECURITY.md`.
**Placement:** placed by the gate on 2026-12-08 ("initiate release integrity now"): after P2's exit, ahead of
P6, as `CSR-WO-2019` (part A: the digest and its signature; part B: refuse start), part A fired 2026-12-08, once `-2018` was ready to merge.
**Depends on:** P2. **Shape:** settled by the gate on 2026-12-08: self-attestation at start plus the off-box deploy loop, with the
limit stated (`architecture.md` §9, §10).
**Exit gate:** a manifest whose `build` signature does not verify, and a distribution whose digest
differs from the manifest's, each refuse start, with deletion rows.
**Status:** both clauses built, each proven at start in `packages/core/test/node/release-start.test.ts`: a
signature that does not verify refuses start (deletion row `release-signature-verified`), and a distribution whose
digest differs from the manifest's refuses start (`release-digest-compared`). Part B (`-2019b`, rules RI-18…RI-39)
had an external red team before merge (the gate's ruling of 2026-12-08). Part B merged `06ec248` on 2026-12-13, on the gate's
review; its red team's fix rounds are published in `docs/work-orders/CSR-WO-2019b-red-team.md`. `CSR-WO-2020` (merged
`e366157` 2026-12-14) adds to the digest the files npm packs whatever `files` says; every release signed before it is
re-signed.

### P7 · Conformance suite for third parties — *intent*
**Goal:** black-box checks anyone can point at their own server to see how far it conforms.
**Depends on:** P2; P3 or P4 as a second server to run it against.
**Shape:** intent only. The spike that shapes it: which controls are observable from outside a
server (auth, `401` shape, audience rejection, rate behaviour) and which need a documented hook
(pin drift, reach).
**Exit gate:** the suite run against the teaching edition reports every externally observable control
as conformant, and run against a deliberately broken copy reports the break.

### P8 · Mobile edition — *intent*
**Goal:** a phone-hosted edition of the reference, published here beside the PC editions as the mobile design: the
same controls (pinning, reach, approval, audit, release integrity) around a tool set a phone can serve.
**Placed by the gate (2026-12-09):** after release integrity's part B (`CSR-WO-2019`) and the phase gate then
current. No work order and no builder time until then.
**Depends on:** P2; release integrity, since the edition ships under the same refuse-start rule.
**Shape:** intent only. The source is the operator's own private phone node, ported, not linked:
- **A fresh copy with no history.** Every infrastructure name and all personal data are stripped, and a scrub review
  passes before anything is published. The edition takes a new name.
- **Operator-only tools are dropped** (credential minting, merging pull requests).
- **Device-reach tools** (calls, messages, contacts, location) either ship off by default behind the approval
  screen, or are left out of the first version. The first work order decides which, by the reach test.
- **Its own toolchain:** the edition is a Python package, so it gets its own build, its own dependency audit (the
  same thresholds by what ships), and its own release integrity.
- **End state:** the operator's phone node runs the public mobile package with a private layer on top: one codebase,
  no drift between the public edition and the node that uses it.
**Exit gate:** the published edition passes the scrub review and the leak gate over its whole tree; every tool it
serves is pinned and tagged; each device-reach tool is either absent or off by default and refused without
approval, shown by a test; its dependency audit and release check run in CI; and the operator's node runs it with
only a private layer added.

### Apple platforms (macOS, iOS) — *out of scope, not planned*
Held off entirely by the gate's word of 2026-12-09. No edition, spike or port for macOS or iOS is planned; this entry
records the decision so that its absence is not read as an oversight.

### Downstream — not phases of this roadmap
The fleet's node upgrades consume this repository from their own private repositories, pinning a
commit and adding node-specific tools. Their order is theirs to sequence; the expectation recorded
here is Linux nodes first, then the Windows node, each inheriting the core defaulted-safe and
deciding exec case by case (N7's reason).

---

## Standing cadence

- One work order per branch; one pull request per work order; **the builder never self-merges.**
  Merges are performed by the architect only on a passing review and only under the gate's standing
  delegation, which the gate can withdraw at any time.
- Every work order ends with an adversarial pass by a fresh session and a reduction pass, then a
  `FEEDBACK.md`, then a parked pull request. These two passes are the builder's own, and they run on every
  work order, whether or not an external red team follows.
- Security-critical work orders — the canonical form, the pin gate, auth, provenance — get
  line-by-line review and are never batched.
- **External review points: the red-team cadence (the gate's ruling, 2026-12-08).** The outside
  red team (the Adversary) runs **at phase gates, not on every work order.** Between gates it runs
  before merge only on:
  1. **a work order that changes the approval gate itself or the cage around it.** That covers how a
     call is gated, bound, shown to the approver or redeemed, and what the cage admits, opens or
     destroys. It also covers auth (`-1003`), the approval gate (`-2001`), provenance (`-2004`) and
     any successor to those;
  2. **a work order where the gate or the architect judges that a specific change warrants one.**
     The reason is written in the work order or its FEEDBACK before the red team runs.

  Usage stays conservative: no red team is stacked onto an ordinary slice. A fix round inside a
  red-teamed pull request gets a spot-check of its own items, not a second full red team. A
  second-model code review (the free Copilot tier) is used on large control diffs. Findings are triaged by the architect, reproduced
  before they are ruled, fixed in the same pull request or deferred to a named work order, and
  recorded in FEEDBACK and `architecture.md` §10 under the app identity — never posted from the
  reviewer's own account.
- **At every phase boundary**, run the wider audit: does the code still match `architecture.md`,
  did any finding change an invariant, is the README's status line still true, has anything fallen
  through the numbering, and does every "these two must agree" sentence in the standard have a
  detector.
- **Maintenance is a cadence, not a hope.** The dependency-update automation's pull requests are
  reviewed like any other; the served protocol revision is re-probed whenever the SDK moves and the
  §2.3 row updated; the pinned Node version is bumped by a commit that also bumps the proving
  ground.
- The leak gate is not advisory. A pull request it rejects is not merged with an override; the
  identifier is removed and, if it reached history, the history is rewritten before anything else
  happens.

## Reconciliation

Divergence between what was planned and what was built. **History is left as written.**

| Number as built | What it actually was | What was planned |
|---|---|---|
| *(genesis pull request, unnumbered)* | The four steering documents | — (precedes the first work order, deliberately; recorded so the absence of a number is not read as an omission) |
| `CSR-WO-0000a` | Skeleton corrections from the `-0000` review: supported lint major, suppression policy, built `dist/` exports | Not planned; inserted as a refinement under `-0000` because all three are corrections to the skeleton the review exposed, and a port must never consume raw source (`architecture.md` §10) |
| `CSR-WO-1005b` | Era-dependent HTTP status for JSON-RPC errors | Not planned; inserted after `-1005a` measured that a legacy client loses the error body at `400` |
| `CSR-WO-1005a` | Transport corrections the `-0101` spike measured: an unclosed worker pool and a `500` for MRTR under the legacy era | Not planned; inserted because a spike on the substrate found two defects the substrate's own tests could not see from inside |
| `CSR-WO-0002a` | Corrections from the `-0002` review: the gate admits the platform bot's commit shapes; engine strictness moves from `.npmrc` to an explicit check | Not planned; inserted because the bot's commits would fail the gate and its lockfile regeneration would fail the exact engine pin — both discovered by the builder before the first bot run |
| `CSR-WO-0002b` | (built, merged `c17e696` 2026-11-27) The bot's npm group (#81) landed from `wo/CSR-WO-0002b`: lint fix re-applied, shard-2 baseline failure measured and fixed | Not planned; inserted 2026-11-27 because a fix pushed onto the bot's branch (`4d84f80a`, 2026-10-07) was lost when the bot superseded its PR, and eight weekly group PRs failed while the build was paused |
| `CSR-WO-1005c` | The validation pool's start-up race, found by `-2008b`'s CI and adversarial pass | Not planned; inserted under `-1005` because the defect is in that WO's pool (P1's transport hardening), built during P2 |
| `CSR-WO-2008c`, `-2008d` | The deletion job's coverage gaps and two coarse measurements, from `-2008b`'s sweep | Not planned; inserted under `-2008` as refinements of the control-deletion job |
| `CSR-WO-2008f` | `-2008d` finding 1: heap size cannot separate an argument-only leak from CI's honest noise | Not planned; recorded as intent under `-2008` |
| `CSR-WO-2011` | `-2010` D10: schema refusals answered as protocol errors where the text prefers tool execution errors | Not planned; inserted after `-2010` as the interop spike's one defect |
| `CSR-WO-2004a`, `-2003a` | Red-team fix rounds landing in PRs #99 and #101 before their merge | Not planned; inserted 2026-11-30 from the external red team's mediums, as the gate ruled them |
| `CSR-WO-2001b` | Red-team fixes to `-2001`'s approval book and policy (M4, M5) | Not planned; `-2001a` is already the deferred in-call tier, so the refinement takes the next letter |
| `CSR-WO-2013` | Core follow-ups from `-2005`: the cage's atomic replace, the ` (deleted)` post-open check, the approval view's invisible characters, provenance deletion rows, and test fixtures each file owns | Not planned; added 2026-12-06 because an edition cannot change the core, and each was found by building or attacking the teaching edition |
| `CSR-WO-2013a` | The fix round on PR #122 from its external red team (R1–R9) and the rulings on D1, D2 and D4 | Not planned; a red-team fix round in the same PR, as `-2004a` and `-2003a` were |
| `CSR-WO-2013b` | The quote and bracket net, named quotes, marks with no base and `EPERM` as a refusal, then the ruling on its stop (what "closed" means for the view) | Not planned; a second fix round in PR #122, from `-2013a`'s adversarial pass |
| `CSR-WO-2015` | The structural approval view: the node states each argument's name, type and length | Not planned; added 2026-12-07 because code-point lists cannot close forgeries that depend on a font |
| `CSR-WO-2016` | Check before destroy (truncate after the cage's checks) and the approved call as the executed call | Not planned; added 2026-12-07 from `-2015`'s FEEDBACK D5 and §8 |
| `CSR-WO-2017` | The P2 exit fix round from the full-system red team | Not planned; added 2026-12-08 when the gate's red team found one High (audit) where controls compose |
| `CSR-WO-2020` | The files npm always packs of the core and the edition are in the release digest (RI-9) | Not planned; added 2026-12-14 when the first signed production release showed the edition's README installed by npm but outside the digest |
| `CSR-WO-2021` | Each audited lockfile is the one npm would write | Not planned; added 2026-12-14 from `-2014` part B's FEEDBACK F2 (a hand-set `dev` flag can make a runtime advisory read as dev); first of the backlog in the gate's order of 2026-12-14 |
| `CSR-WO-2018` | Refusals counted per window, so a flood cannot grow the audit log without bound | Not planned; added 2026-12-08 from the full-system red team's re-test (N1, Medium) |
| `CSR-WO-2014` | The audit gate (fails on High and Critical, one expiring exception) and the `cross-spawn` re-lock | Not planned; added 2026-12-06 when `-2006`'s audit surfaced Critical advisories the root lockfile already carried, behind an audit job that reports and never fails |
| `CSR-WO-2012` | The red team's lows across `-2001`, `-2003` and `-2004`, as one batch | Not planned; one number for one batch, by the gate's ruling |
| `CSR-WO-2022` | The audit covers what the workspaces depend on | Not planned; added 2026-12-14 from `-2021`'s FEEDBACK F1 (every audit line carried `--workspaces=false`); put first in the backlog by the gate on 2026-12-16 |
| `CSR-WO-2023` | The two test flakes and the interop spike's lockfile | Not planned; the gate's backlog of 2026-12-14, two of its items in one work order |
| `CSR-WO-3003` | Core seams for the Linux edition: the systemd binding, the journal anchor, the `svc:` grammar, `Cage.list`, settings-built definitions | Not planned; added 2026-12-17 when `-3000` stopped because the core could not express six of its ten tools |
| `CSR-WO-3004` | Edition lockdown: code from strings refused, shared built-ins frozen before any edition loads, and the deferred in-process and in-flight limits | Not planned; added 2026-12-18 when `-3003`'s red team showed that edition code in the node's process could reach past the core's own checks |
| `CSR-WO-3004a` | `-3004`'s thirteenth round as its own work order: copies at the cage's boundary, frozen plain data back | Not planned; split from `-3004` on 2026-12-22 when the gate merged that work order and ruled its next round a PR of its own |
| `CSR-WO-3005` | Editions in their own process | Not planned; proposed 2026-12-23 when the gate ruled that findings needing a hostile installed edition are stated limits, recorded for a work order of their own |
| `CSR-WO-3005a` | The cage's launcher, the first part of `-3005` | Not planned; split from `-3005` on 2026-12-25 when the gate required an argument-checking launcher before a hostile child runs in the cage |
| `CSR-WO-3006` | The Lows backlog, a robust inode bound, and a trigger for code from outside the project | Not planned; written 2026-12-27 from the Lows and Infos of `-3000`'s and `-3005a`'s re-tests, one fragile CI figure, and the gate's hold on the rest of `-3005` until code from outside the project runs |
| `CSR-WO-6000`, `-6001` | P6's spike and build, placed inside P3's order | Planned as intent at genesis; numbered 2026-12-16 when the gate placed them |

## Amendments

| Date | Change | Rationale |
|---|---|---|
| 2026-09-24 | Created. P0–P4 scoped to work-order level; P5 scoped; P6 and P7 stated as intent with their spikes named. | First roadmap for this repository, from the same-day planning session. P6 is trigger-gated rather than sequenced because its only justification is a second principal, which no consumer has yet. |
| 2026-09-24 | Maturity review folded in: `CSR-WO-0002` (governance and supply chain) added to P0; `-1005` (transport hardening and runtime validation) added to P1; `-2002` narrowed to audit, `-2007` (tripwire and rate limit as two controls) and `-2008` (control-deletion job) added to P2; acceptance lines added to `-1000`, `-1001`, `-1003`, `-1004`, `-2001`, `-2005`, `-3000`, `-4001`; P0, P1, P2, P3 and P4 exit gates extended; a maintenance cadence added. | Same review as the architecture's second amendment: what changes a schema or an interface is decided before P1; the rest becomes acceptance lines while the work orders are still unwritten. |
| 2026-09-25 | P1 reordered: `-1005` first and redefined as the core's own `2026-07-28` transport (the official SDK measured unable to serve it, no 2.x published); `-0101` resequenced after `-1005` and re-aimed at MRTR, since the revision deprecates elicitation. | The gate's direction that the reference serves the current stateless revision, after the `-0100` spike; see `architecture.md` §10. |
| 2026-09-25 | P0 exit gate amended: `-0101` is no longer a P0 clause; `v0.1` is cut at P0 exit per the gate's ruling on first tags. | The gate's rulings on the open choices, same day. |
| 2026-09-25 | `-2009` (resources and prompts primitives) added to P2 under the completeness bar, after `-1005`'s conformance run showed every remaining failure was an unimplemented primitive. | The gate's ruling; sequenced after the controls so the primitives inherit pinning and validation rather than predating them. |
| 2026-09-25 | `-1005a` inserted before `-1000`; `-2001` gains three acceptance lines from `-0101`; the client half of `-0101` added to the human track. | Same day; the spike's findings. |
| 2026-09-26 | P1 exit gate clause on the supply-boundary test reworded to claim what it proves: red on each planted control in its corpus, best-effort against a hostile author, with the committed-manifest assembly path (`-1007`) as the guarantee. | The P1 exit red-team planted an edition whose aliasing passed the checker; a clause that says "a planted control" without a corpus claims more than static reading of JavaScript can deliver. |
| 2026-11-27 | `-2008b` and `-2010` added to P2. P2's remaining order, ruled by the architect under the gate's standing delegation: `-2008b` → `-2010` → `-2003` → `-2004` → `-2009` → `-2005` → `-2006`. The list's previous order put `-2009` first although its own amendment sequences it after the controls; the amendment governs. Two facts in the 2026-09-25 rows are corrected in `architecture.md` §2.2 rather than here: SDK v2 *was* published (2026-07-27, new package names), and `2026-07-28` does not deprecate elicitation. Those rows are left as written. | `-0002b`'s FEEDBACK (an N5 gap: no deletion row for the validation deadline) and the same-day ground-truth measurement. `-2010` comes before the next control so an independent implementation checks the transport every later control sits on. |
| 2026-11-27 | `-2008c`, `-1005c` and `-2008d` added from `-2008b`'s FEEDBACK. P2's remaining order, by the architect under the gate's standing delegation: `-2008c` → `-1005c` → `-2008d` → `-2010` → `-2003` (once the gate rules its three calls) → `-2004` → `-2009` → `-2005` → `-2006`. | The exit gate's "every stub made the suite fail" covers fewer controls than §8 claims until `-2008c` lands; the next control should not be built on a job that cannot yet see all of the last ones. |
| 2026-11-28 | `-2008c` built; `-1005c` widened to the receive-timeout fix; `-2008e` added as intent. Order unchanged: `-1005c` → `-2008d` → `-2010` → `-2003` (once ruled) → `-2004` → `-2009` → `-2005` → `-2006`, with `-2008e` after `-2008d`. | `-2008c`'s FEEDBACK. |
| 2026-11-28 | `-2008d` built; `-2008f` added as intent. Order unchanged: `-2010` → `-2003` (once ruled) → `-2004` → `-2009` → `-2005` → `-2006`, with `-2008e` and `-2008f` off the critical path. | `-2008d`'s FEEDBACK; the operator's rulings on its §7 stop. |
| 2026-11-28 | `-2010` built; `-2011` added. P2's remaining order: `-2011` → `-2003` (once the gate rules its three calls) → `-2004` → `-2009` → `-2005` → `-2006`, with `-2008e` and `-2008f` off the critical path. | `-2010`'s FEEDBACK. `-2011` goes first because it changes a wire behaviour every fork inherits, and `-2003` waits on the gate. |
| 2026-11-28 | `-2011` built. P2's remaining order: `-2004` → `-2003` (once the gate rules calls 2 and 3) → `-2009` → `-2005` → `-2006`, with `-2008e` and `-2008f` off the critical path. | `-2011`'s FEEDBACK. `-2004` moves ahead of `-2003` only because `-2003` still waits on the gate. |
| 2026-11-29 | `-2003` made fireable: calls 2 and 3 ruled by the gate (architecture §10). P2's remaining order: `-2004` (built, parked for the external red team, PR #99) and `-2003` in parallel → `-2009` → `-2005` → `-2006`, with `-2008e` and `-2008f` off the critical path. P6's trigger is met; P6 follows P2's exit, spike first. | The gate's 2026-11-29 rulings and principle. `-2003` builds while `-2004` waits on its red team, since the two touch disjoint modules. |
| 2026-11-30 | The external red team's findings ruled by the gate (architecture §10). Added: `-2004a` and `-2003a` (fix rounds in PRs #99 and #101), `-2001b` (approval, on `main`), `-2012` (the lows, one batch, intent), and *Release integrity* as an unplaced, critical, unenforced item. P2's remaining order: `-2004a` → `-2003a` → `-2001b` (each reviewed, then #99 and #101 merge after their round) → `-2012` → `-2009` → `-2005` → `-2006`, with `-2008e` and `-2008f` off the critical path. | The gate's 2026-11-30 rulings. `-2004a` first because it is the smallest and its PR has waited longest; `-2001b` is independent of both PRs and could run beside them, but one builder runs one WO at a time. |
| 2026-12-01 | `-2001b` and `-2012` built: every finding of the 2026-11-30 external red team is closed except the six static-only items reserved for the gate's runtime review (RT-01, RT-02, RT-07, RT-08, RT-10a–c, N1). P2's remaining order resumes: `-2009` → `-2005` → `-2006`, with `-2008e` and `-2008f` off the critical path, and *Release integrity* unplaced (the gate's open call against P6). | The fix rounds' merges (`424f527`, `441acd9`, `0840823`, `94d97a4`). |
| 2026-12-06 | `-2005` built (`37eaa75`); `-2013` added as intent. P2's remaining order, by the architect under the gate's standing delegation: `-2006` → `-2013` → the full-system red team, with `-2008e` and `-2008f` off the critical path and *Release integrity* unplaced. | `-2005`'s FEEDBACK and its red team: four findings only the core can close, three of them in controls the full-system red team will look at, so they land first. |
| 2026-12-06 | `-2006` built (`3712fbf`); `-2013` written with a fifth item (test fixtures each file owns); `-2014` added as intent, date-gated. P2's remaining order: `-2013` → the full-system red team, with `-2008e`, `-2008f` and `-2014` off the critical path and *Release integrity* unplaced. | `-2006`'s FEEDBACK (its §0 stop on `cross-spawn`, ruled by the architect) and the PR #118 control-deletion miss, root-caused that day. |
| 2026-12-06 | The gate ruled that the dependency audit fails the build on High and Critical, with one written exception for the three `cross-spawn` advisories that expires 2026-12-13 (architecture §10). `-2014` written: part A (the gate) builds while `-2013` waits on its red team; part B (the re-lock) on or after 2026-12-12. P2's critical path is unchanged: `-2013` → the full-system red team. | The gate's ruling; `-2006`'s FEEDBACK D1. |
| 2026-12-06 | `-2013` built and parked (PR #122); the external red team found no root escape, and its approval-view findings plus three cage edges go to fix round `-2013a` in the same PR. D1, D2 and D4 are ruled by the architect. `-2014` part A is building meanwhile. Order: `-2014` part A → `-2013a` → the red team's re-test → the gate's ruling on #122 → the full-system red team. | The red team's report; PR #122's FEEDBACK. |
| 2026-12-07 | `-2014` part A built (`ea0895a`). `-2013a` and `-2013b` built in PR #122, and ruled by the architect (architecture §10); `-2015` (the structural approval view) added as intent. Order, by the architect under the gate's standing delegation: the external red team's re-test of #122 → the gate's ruling on #122 → `-2015` → the full-system red team. `-2014` part B goes on or after 2026-12-12, landing by the end of 2026-12-13 UTC; `-2008e`, `-2008f` and *Release integrity* stay as they were. | `-2013b`'s stop showed that code-point lists cannot converge on glyphs, and the full-system red team would re-find the font-dependent residual that `-2015` closes by structure. |
| 2026-12-07 | `-2013` merged (`a4f4164`) on the gate's ruling; `-2015` built and parked (PR #127); `-2016` written. Order, by the architect under the gate's standing delegation: the external red team on #127 → the gate's ruling → `-2016` → the full-system red team. `-2014` part B on or after 2026-12-12, landing by the end of 2026-12-13 UTC. | The gate ruled `-2015` right after `-2013`; `-2016` closes a class `-2015` found, and the full-system red team should meet the cage and the binding as they will stand. |
| 2026-12-07 | `-2015` merged (`2ddd379`) on the gate's ruling; `-2016` fired. Order: `-2016` → its external red team → the gate → the full-system red team. `-2014` part B on or after 2026-12-12, landing by the end of 2026-12-13 UTC. | The gate's ruling of 2026-12-07. |
| 2026-12-08 | The red-team cadence, ruled by the gate: the external red team runs at phase gates, and between them only on a work order that changes the approval gate or the cage around it, or one the gate or the architect names with a written reason. The builder's adversarial and reduction passes still run on every work order. `-2016` (PR #130) keeps its red team under the first exception, because it changes how the approval path parses and binds a call. | The gate, 2026-12-08: a gate people pay for on every slice gets skipped; one that runs where the risk is stays affordable. |
| 2026-12-08 | `-2016` merged (`5ab4a22`) on the gate's ruling. Next on P2's critical path: the full-system red team, with F4 (an admitted write through a hard link) among its named targets. It is parked until the gate confirms who runs it. Backlog: F2, F4, handler-input hardening, and `-2016` D8 option 3. `-2014` part B (with B.1) goes on or after 2026-12-12, landing by the end of 2026-12-13 UTC. | The gate's ruling of 2026-12-08. |
| 2026-12-08 | The full-system red team's clause of P2's exit gate holds: its re-test at `11f9173` found no High open, and `-2017` merged (`de8e2c2`) on the gate's ruling. One further finding from the re-test, present before `-2017`, goes to a follow-up work order, published after its fix. `-2014` part B on or after 2026-12-12, landing by the end of 2026-12-13 UTC. | The gate's rulings of 2026-12-08 (merge; fix first, then publish). |
| 2026-12-08 | *Release integrity* placed by the gate: after P2's exit, ahead of P6, as `CSR-WO-2019` in two parts (the signed distribution digest, then refuse start). The architect recommends self-attestation at start plus the documented deploy loop, with the limit stated, and an external red team on part B under the cadence ruling's exception 2; both are the gate's to confirm. | The gate's word of 2026-12-08; RT-01 rated it critical. |
| 2026-12-08 | `-2018` merged (`a5edfbc`): the re-test's further finding (N1, Medium: one durable audit row per refused request, so an unauthenticated flood could fill the disk and stop the node) is fixed and published. `-2019` part A fired. |
| 2026-12-09 | P8, a mobile edition, added as intent by the gate: a phone-hosted edition ported from the operator's private node with no history, every infrastructure name and all personal data stripped behind a scrub review, operator-only tools dropped, device-reach tools off by default or left out, and its own toolchain, audit and release integrity. Placed after release integrity's part B and the phase gate then current. Apple platforms (macOS, iOS) recorded as out of scope, not planned. | The gate's word of 2026-12-09, relayed with its Allow |
| 2026-12-09 | The gate's schedule: work on this repository pauses once `-2019` part B (PR #142) is parked for the gate's review, and resumes after 2026-12-13 23:00 UTC. `-2014` part B then starts, and must land by 2026-12-16; the `cross-spawn` exception's expiry moved from 2026-12-13 to 2026-12-16 to match, so `audit` does not fail on an expired entry in between. | The gate, 2026-12-09, relayed with its Allow |
| 2026-12-13 | `-2019` part B merged (`06ec248`, PR #142) on the gate's review, after its external red team's four fix rounds, now published. *Release integrity* is built. `-2014` part B started at 04:15 UTC, landing by the end of 2026-12-16 UTC. A correction to the 2026-12-09 row: the weekly reset was Saturday 2026-12-12 at 23:00 UTC (6 PM Eastern), not 2026-12-13; work resumed on the gate's word once it had passed. | The gate's review, 2026-12-13, relayed with its Allow |
| 2026-12-14 | `-2014` part B merged (`7a24d4f`, PR #147): `cross-spawn` re-locked, the exception file empty, and the audit's thresholds by what ships. Dependabot proposes no version under the 14-day floor (`b69bce0`, PR #149). The next work order fired to the builder. Backlog from part B: a check that each lockfile is the one npm would write, the interop spike's lockfile, and holding the whole `audit` job's text in a test. | `-2014` part B's FEEDBACK; the gate's rulings of 2026-12-13 |
| 2026-12-14 | `-2020` merged (`e366157`, PR #152) and published: the release digest covers the files npm packs of the core and the edition whatever their `files` say (README, LICENSE, LICENCE, COPYING), and any other top-level entry of either is refused. Every release signed before it is re-signed. Backlog: a portable-name rule for the listing, and a Windows timing flake in the one-writer test. | `-2020`'s FEEDBACK; the gate's ruling of 2026-12-14 ("Next work order") |
| 2026-12-14 | The gate's order for the backlog: `-2021` (each audited lockfile is the one npm would write), then the test flakes (the Windows validation timing in `one-writer.test.ts`, the approval listener's `EADDRINUSE` baseline), then a portable-name rule for the release listing, then the interop spike's lockfile. One builder, one at a time. `-2021` fired. | The gate, 2026-12-14, relayed with its Allow |
| 2026-12-16 | `-2021` merged (`a1bec93`, PR #155). `-2022` (the audit covers the workspaces' dependencies) put first by the gate, built under two architect rulings, merged (`51bba58`, PR #156) on the gate's ruling, and published. P2's exit recorded clause by clause (below the exit gate), for the gate's declaration; one reading asked of the gate (the cage row inside §8's span); §8's *No URL credential path* row gets its own deletion row in `-2023`. | `-2021`'s FEEDBACK F1; the gate, 2026-12-16, relayed with its Allow |
| 2026-12-16 | The order from here, by the gate: `-2023` (the two flakes and the interop spike's lockfile) → `-6000` (entitlement spike) → `-3000` → `-6001` (entitlement build) → `-3002` → `-3001` (amended). The portable-name rule for the release listing moves to P4. `-3001` is amended: the hardened launcher, a signed release at install, a slot for the entitlement map's file, and issuer recipes with one audience per node; the issuer a deployment uses is the gate's call at `-3001`. Installing the finished server on an operator's own machine is a deployment, tracked outside this repository, not a phase of it. | The gate, 2026-12-16, relayed with its Allow |
| 2026-12-16 | `-2023` merged (`2160d99`, PR #158): three test flakes fixed at their measured causes in the tests, the interop spike re-locked (one Critical cleared), and §8's *No URL credential path* built with its own deletion row. `-6000` written; it waits on the gate's inputs. Backlog from `-2023`: a 40 ms deadline test that load on Windows breaks (F7), a baseline flake in `p1-exit.test.ts` (F8), two development harnesses that hand on a released port (F4), and three test-strength items (F9–F11). For the gate: audit the spike lockfiles in the `audit` job as dev scope, or delete a spike's lockfile once its record is final (F6). | `-2023`'s FEEDBACK |
| 2026-12-17 | `-3000` fired first (the gate's word), and stopped at its flag-and-stop (PR #161): six of its ten tools need the core to run a fixed program, list a directory or take settings into its definitions, and the journal cannot be the row store. The gate's rulings: a core-owned systemd binding (G1), the journal as the anchor with §5 and P3's exit clause amended (G2), the `svc:` grammar widened (G3). `-3003` added before `-3000`, which is amended. | The gate, 2026-12-17, relayed with its Allow; `-3000`'s FEEDBACK |
| 2026-12-20 | `-3003` merged (`c0fdd7c`, PR #163) after an external red team and ten fix rounds. The gate's rulings in that span: the in-process edition class goes to `-3004`, inserted before `-3000`; limits text names a class, never an exploit recipe; a security-critical PR merges once its re-test finds no High or Medium, its Lows going to the next work order; a handle a call opened ends with that call; `main` is frozen and tagged `v0.3.0-rc.1` for an outside review before `-3004` starts. | The gate, 2026-12-18 to 2026-12-20, relayed with its Allow; `-3003`'s FEEDBACK |
| 2026-12-23 | `-3004` merged (`2030f22`, PR #167, 2026-12-22) and `-3004a` merged (`ec7ec6c`, PR #168) on the gate's rulings. In that span the gate narrowed the stopping rule for the edition class: a High or Medium within reach of a remote caller or an honestly written edition blocks; a finding that needs a deliberately hostile installed edition is a stated limit. `SECURITY.md` states that installed edition code is trusted code. `-3000` amended a second time and next; `-3005` (editions in their own process) proposed after `-3002`. | The gate's rulings of 2026-12-22 and 2026-12-23. |
| 2026-12-24 | `-3000` merged (`9ca0e3e`, PR #161) on the gate's ruling, after an external red team (one High, two Mediums), fix round R1, a re-test (two Mediums), fix round R2 and a second re-test (no Critical, High or Medium). The gate accepted `process.list`'s `fs:/proc` domain with its reach test (a narrower per-process-status domain is backlog) and confirmed bounded summaries that report their total. `-3000`'s Lows are backlog. The order from here: the gate's next pick between `-6000` (waits on its inputs) and `-3002` (written 2026-12-25). | The gate's rulings of 2026-12-24. |
| 2026-12-25 | `-3002` merged (`9c9d44c`, PR #171) on the gate's ruling, after part A's measurements, the gate's choice of a socket-activated systemd template (with the scope fence amended so part B ships its unit files), an external red team (one High, six Mediums), three fix rounds and two re-tests. The gate made three kernel routes stated limits, with an argument-checking launcher required before `-3005` runs a hostile child, and confirmed the architect's three host refusals. |
| 2026-12-27 | `-3005a` merged (`f0af91c`, PR #174) on the gate's ruling, after an external red team, five fix rounds and four re-tests, the last two with no Critical or High. The gate ruled uncharged kernel memory on a shared kernel a stated limit, bounded by measured floors and CAGE-24's host refusal, and accepted for now the higher host memory that refusal needs; truly hostile long-lived programs, the rest of `-3005`, run in their own small virtual machine; no fifth re-test. It kept the deny of a program's own seccomp filters, CAGE-21 as a lock check with a lower bound, and ordinary signals as a stated limit with CAGE-23's refusal. | The gate's rulings of 2026-12-26 and 2026-12-27. |
| 2026-12-27 | `-3006` merged (`9881a28`, PR #180), after an external red team that found nothing above Low, fix round R1 for its six Lows and the text its Infos name, and the gate's option (b) for the pull-request job on the author. `main` at `9881a28` is tagged `v0.3.0-rc.2`, a pre-release. The gate's steps for the author job, done the same day: the repository's Actions policy allowing only `pull_request_target` for `.github/workflows/author.yml` is active; the job's first run passed on PR #181; and `pull-request author` is required on `main`, pinned to the GitHub Actions app, with runs from all outside contributors held for approval. | The gate's rulings of 2026-12-27. |
| 2026-12-30 | `-3001` amended by the gate: the deploy scaffold is built for a person and an agent on one path, in parts `-3001a` (one entry point with read-only `plan`, idempotent `apply` and `verify`, one validated settings file, machine-readable output, steps marked as needing root or a person, and no flag that skips a check) and `-3001b` (`AGENTS.md`: what an agent may do, must never do, and where it stops for a person; a quickstart; the issuer recipes with `-6000`'s rules; a tested worked example of adding your own tool, through signing your own release). A cold test, a fresh agent and a person each deploying from the repository alone, joins P3's exit gate. P3's goal is restated to match. | The gate, 2026-12-30: people who find the repository should be able to pull, deploy and customize it as easily as possible, and many will use an agent. The shape and order are the architect's. |

## Provenance

Written by Claude (architect) on 2026-09-24, in the co-architect planning session that opened this
repository, at the gate's direction. Rests on `northstar.md` and `architecture.md`; on the phase
shape the gate confirmed for phase 1 in that session (pin manifest and reach test as the load-bearing
pieces, one `read_only` tool, negative tests wired from the first commit); and on the reference
node's roadmap, whose stage order this follows where the controls are the same and departs from
where this repository has no live server to protect.
