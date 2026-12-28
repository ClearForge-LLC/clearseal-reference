# FEEDBACK: CSR-WO-3007 (a delegated token is not its subject)

Branch `wo/CSR-WO-3007`, from `main` at `9881a28`. `main`'s FEEDBACK at the branch point was `-3006`'s; it stays in
`9881a28`. Every commit's author and committer is the project bot's noreply address. This work order interrupts
`CSR-WO-6000a`, which found the gap; `-6000a` resumes after it.

**Decision-needed: no.** One reading is recorded for the architect in §3.

## 1. What was built

- **C8** (`packages/core/src/auth/verifier.ts`): after C7, `Object.hasOwn(payload, "act")` refuses with the reason
  `act`, whatever `act` holds. It runs whatever the token's `typ` is, and before the only place a successful verdict
  is built. It has no setting.
- **The reason** `act` is added to `REFUSAL_REASONS` (`packages/core/src/transport/verifier.ts`), the core's one list,
  so the transport keeps it. A C8 refusal is a 401 with `error="invalid_token"` and nothing else, and the reason is
  counted in the audit row as every other claim reason is.
- **`CHECKS.md`:**
  - the C8 row, sourced to RFC 8693 §4.1 and §4.4;
  - C7's text, which now says the principal is the subject only when no other party is named as acting;
  - a paragraph saying `may_act` is not a grant;
  - the stated limit.
- **The architecture's *Token acceptance* ruling** records C8, the `may_act` rule and the same stated limit: the node
  cannot see delegation an issuer does not record, so operators turn token exchange and impersonation off at the
  issuer, or narrow them by policy, where the issuer allows it.
- **Nothing else changed:** how a principal is built, the audit row's shape and every other check are as they were.

## 2. Measured

- **Red-proofs** (`packages/core/test/auth/verifier.test.ts`, `transport.test.ts`), all signed by the test issuer the
  existing verifier tests use:
  - **Refused with `act`:** ten matrix rows. They cover an object, an empty object, `null`, a string, an array, `act`
    beside `may_act`, `typ` `JWT`, `typ` absent, strict `typ` required, and `act` spelled with a Unicode escape in its
    key.
  - **Through the transport:** a delegated token is answered 401 `invalid_token` and is not dispatched. Neither the
    reason nor a claim value reaches the client, and the window's row counts `act`.
  - **A test reads `CHECKS.md`** for the C8 row and the `may_act` paragraph.
  - **On `main`'s source**, with this branch's tests, those 13 fail: the ten rows, the transport case, the window
    row's tally, and the `CHECKS.md` test.
- **Controls, which pass on `main` by design.** They pin behaviour that must not change, so they cannot fail there:
  - C8's place: a token with `act` and no `sub` is refused `sub`; one with a wrong `aud`, a past `exp` or another key
    is refused by that check first;
  - `act` inside another claim, as the payload's `__proto__` member, or under another name (`actor`, `ACT`) is judged
    as before, and the principal is the `sub`;
  - two `act` members are refused by the strict parser (C1) before C8;
  - a token with `may_act` and no `act` is accepted exactly as before.
- **Deletion rows:**
  - **Four new rows, each red by assertion:** `auth-c8-act` (the check deleted), `auth-c8-after-c7` (moved above C7),
    `auth-c8-reason` (the reason given as `sub`) and `auth-c8-checks-row` (the `CHECKS.md` row deleted). `auth-c8-act`
    names C8 for the coverage gate.
  - **Two stubs remade:** the C6 and C7 stubs no longer applied, because their context ran through the line C8
    follows. Each was made again from the committed tree and deletes what it deleted before. Both rows are red.
  - **`rows.lock`** lists the four new ids, and the coverage gate passes.
  - **Every row over the files this branch changed** was run after the reduction cut (`b060d63`): 58 rows, each red
    by assertion. Their ids were compared, not counted.
- **Stubs typecheck:** every stub this WO added or changed (6) was applied alone in a scratch worktree, and the core
  typechecks with it. A planted type error is refused, so the check can fail.

## 3. For the architect

- **"Each fails on `main`".** The WO lists three red-proofs and says each fails on `main`. The refusal proofs do. The
  two acceptance proofs (nested `act`, and `may_act` without `act`) pass on `main` by construction, since `main`
  accepts both. They guard against a C8 that refuses too much, and they are recorded as controls in §2.
- **The approval routes refuse a delegated token too.** The delegated approver's verifier is a second instance of the
  same verifier, built from the same settings with the approval audience. So C8 also refuses a delegated token
  presented to approve. That follows from C8 having no switch. No test encoded the opposite.

## 4. Adversarial pass, change review and reduction pass

- **Adversarial pass** (a fresh subagent, in a scratch worktree, loopback only): **no bypass.**
  - **Spellings:** every key the strict parser decodes to exactly `act` is refused with `act`. That covers each
    letter escaped, all three escaped, and an escaped key with a `null` value. A duplicate, escaped or not, is
    refused by C1, and so is a lone surrogate in the key.
  - **The payload's prototype:** the payload holds own properties only. A `__proto__` member is an own property and
    never a prototype, and nothing reads `act` other than C8's own-property test.
  - **Token types:** `typ` `JWT` and `cty` `JWT` reach C8. `dpop+jwt`, `JWE`, unsigned, five-part, nested and array
    payloads are refused earlier.
  - **Other ways to a principal:** none reaches one without this verifier. The transport and the delegated approver
    both read a `JwtVerifier`'s verdict. An injected verifier is an embedding or test interface that no remote caller
    reaches.
  - **The refusal is told no differently** from any other `invalid_token` one.
  - **Two Infos, both by design:**
    - keys that are not exactly `act` (case, trailing space, a NUL, zero-width characters, a full-width form) are
      accepted, because RFC 8693 names exactly `act` and nothing in the core reads them;
    - `act` inside a `__proto__` member is nested, so C8 does not read it.
- **Change review** (a read-only reviewer with the diff and the threat model): **no findings, no hardening items.**
  - It places C8 after every signature and claim check and before the one successful verdict.
  - It found no other code that builds a successful principal, no leak in the 401 or on the approval routes, and no
    other check changed.
  - It notes that `Object.hasOwn` is an intrinsic frozen before any edition loads, as the existing H7 check relies
    on.
  - Threat-model updates it records: C8 covers the node's and the approver's verifiers alike; delegation that is not
    recorded stays a stated limit; and `may_act` grants nothing.
- **Reduction pass (diff):** −0 net · 1 duplicate removed · 0 dead paths removed · 0 protected kept · 1 finding below.
  - **Removed:** the verifier's header comment no longer repeats C8. C8 is stated at the check and in `CHECKS.md`.
  - **Finding, not taken:** one of the three `typ` rows overlaps the other two. It stays, because the WO asks for
    C8 "whatever the token's `typ`".
  - **Kept as required:** the stated limit appears in both `CHECKS.md` and the architecture, because the WO asks for
    both.

## 5. Gates

- `node scripts/check.mjs` at this commit's tree, capped. The leak gate is clean on `--tree` and `--history`. Every stub
  applies.
- Public text is class-level: no issuer or product name, no reproduction, no request parameters, claim values or
  identifiers.
- The CI run at the parked head is in the PR's description.

## 6. R1: the external red team's round

The external red team found nothing above Low and no way past C8. The architect's three items:

1. **Text.** CHECKS.md C7, C8 and the stated limit, and the architecture's line, now say:
   - C8 recognises only a top-level claim named exactly `act`, with no case folding, normalisation or near match;
   - delegation an issuer leaves unrecorded, or records under any other claim name, is served as the subject.
   The limit names a token minted for a client other than the one the subject authorised, by token exchange or
   impersonation, so it does not describe an ordinary login. The `CHECKS.md` test pins the new wording.
2. **An injected verifier.** `CHECKS.md` says an embedder that injects its own verifier into the transport, or as the
   delegated approver's verifier, must apply C8 itself.
   - The node's own start, by its entry or `startNodeFromEnv`, always uses the core's verifier for its listener and
     its delegated approver.
   - An in-process caller that builds its own settings for `PreparedNode.prepare` is an embedder, and an installed core
     starts only by its entry. The round's change review found that case; the sentence names it.
3. **The routes' audit row. Chosen: pass the reason.** The approval routes (`approval/listener.ts`) and the window
   routes (`ceiling/routes.ts`) counted a delegated approver's refused bearer with no reason. Each now passes the
   verifier's refusal reason to the row, as the transport does.
   - The row's shape is otherwise unchanged. `approval-unauthenticated-burst` already carried its `reasons` tally, for
     contract breaches and proposal refusals. APR-22 says so, so `CHECKS.md` needs no exception.
   - The reason can carry no caller text. A refusal's reason is kept only when it is one of `REFUSAL_REASONS`, and
     the tally's names are bounded by the audit policy.
   - The 401 is the same body whatever the reason.
   - **Red-proofs, with the core's verifier and the test issuer:**
     - on the approval routes, a delegated token is 401 and counted as `act`, and a wrong audience is counted as `aud`;
     - on the window routes, a delegated token deciding a window is 401 and counted as `act`.
     Without the route change, both fail.
   - **Rows:** `listener-refusal-reason` and `routes-refusal-reason`; each stub counts the refusal with no reason.

**Stubs remade.** Five existing stubs whose context ran through R1's lines were made again from the committed tree:
`approval-unauthenticated-aggregated`, `listener-contract-counted`, `routes-contract-counted`,
`window-requests-verified-only` and `auth-c8-checks-row`. Each deletes what it deleted before.
`window-requests-verified-only` also restores the counting line it narrows, so it still builds. Each of the seven
stubs this round added or changed typechecks applied alone.

**Rows.** After merging `main` (`81df71f`), every row over the files the branch changed was run: 88 rows, each red by
assertion, compared by id. The coverage gate passes.

**Passes on R1's diff:**
- **Change review: no findings, no hardening items.**
  - It confirmed the reason is bounded to the fixed list and the tally's names fit the audit policy.
  - It found the row's shape unchanged and the 401 not varying by reason.
  - It confirmed the text matches the code. Its one precision point, `PreparedNode.prepare`, is in item 2.
  - **Info, logged as backlog:** the name `malformed` is both a verifier reason and a window-proposal refusal, so one
    tally can merge a malformed bearer with a malformed proposal. That loses forensic precision only. A prefix or a
    distinct name would fix it; out of this round's scope.
- **Reduction pass (diff):** −0 net · 0 duplicates removed · 0 dead paths removed · 0 protected kept · 1 finding, not
  taken. The proposed cut was the wrong-audience case in the approval-route test. It stays, because it is the only
  proof that the route passes the verifier's reason through rather than naming `act` itself.
