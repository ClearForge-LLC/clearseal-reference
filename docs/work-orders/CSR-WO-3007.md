# CSR-WO-3007 — A delegated token is not its subject

> **Status: merged `6298282` (PR #182, 2026-12-28).** Its external red team found nothing above Low and no way past
> C8; fix round R1 stated in CHECKS.md what C8 recognises, its limit and the embedder's duty, and counts a refused
> bearer on the approval and window routes by the verifier's reason (FEEDBACK §6). Earlier status, kept for the record:
> written 2026-12-28. A security fix found by `CSR-WO-6000a`'s measurement, which it interrupts.
> `-6000a` resumes after it.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main`. **Branch:** `wo/CSR-WO-3007`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session. **Phase:** P3 (core auth).

## The gap

The node's verifier takes a token's `sub` as the whole principal (C7). A token can say that someone other than its
subject is acting: an `act` claim (RFC 8693 §4.1). The verifier never reads it. So a delegated token, minted for an
acting client on a subject's behalf, is served as if the subject had called. The node's audit row and any later
entitlement decision then name the wrong caller.

The audience check (C3) is correct as written, but this defeats its purpose. An issuer that lets a client exchange a
user's token for a token bound to another node turns a token the user meant for one node into that user at another,
with no user interaction.

## Build

1. **A new check, C8: a token that carries `act` is refused.**
   - `act` is refused whatever its value or type, and wherever it appears at the top level of the payload: an object,
     an empty object, `null`, a string or an array.
   - The refusal reason is `act`. It sits beside the other claim reasons and is reported the same way: a 401, an audit
     row, no detail to the caller.
   - The check runs after C7. It runs whatever the token's `typ` is.
   - Delegation is not accepted in any form until `-6001`'s entitlement map can name the pair of subject and acting
     client. That is the later work order's to design, not this one's.
2. **`may_act` is not a grant.** A token that carries `may_act` without `act` is judged as before: the node never
   reads `may_act`. State this in CHECKS.md, so no later change takes it as permission.
3. **CHECKS.md:**
   - Add the C8 row, with its source, RFC 8693 §4.1 and §4.4.
   - Change C7's text to say that the principal is the subject only when no other party is named as acting (C8).
4. **Stated limit (CHECKS.md and the architecture's auth section), class-level:**
   - The node cannot see delegation that an issuer does not record. An issuer that mints a token for a client on a
     subject's behalf without an `act` claim makes it indistinguishable from the subject's own.
   - Operators turn token exchange and impersonation off at the issuer, or narrow them by policy, where the issuer
     allows it.
5. **No other change.**
   - Nothing changes about how a principal is built, the audit row's shape, or any other check.
   - No new setting: C8 has no switch to turn it off.

## Proof

- **Red-proofs, hermetic, with tokens signed by the test key set the existing verifier tests use.** Each fails on
  `main`:
  - every shape of `act` listed above is refused with reason `act`;
  - a token whose `act` is nested inside another claim is not refused by C8, and is judged as before (C8 reads the
    top level only, as RFC 8693 defines it);
  - a token with `may_act` and no `act` is accepted exactly as before.
- **Deletion rows**, red by assertion, for:
  - the check itself;
  - its place after C7;
  - its reason;
  - the CHECKS.md row.
- **The existing verifier tests and the whole suite still pass.**
- **Public text stays class-level:**
  - no issuer or product name;
  - no reproduction, request parameters, claim values or identifiers;
  - no internal names.
  This file, the PR body, the commits and FEEDBACK say "a delegated token" and "an issuer that permits exchange",
  nothing more.

## Flag-and-stop

Stop and report when:
- refusing `act` would break a test that encodes a deliberate acceptance of delegation;
- C8 cannot be placed so that every token reaching a handler has passed it;
- any other check would have to change.

## Passes

A change review, a fresh adversarial subagent and a reduction pass, all on the diff. The adversarial pass looks for
any way past C8:
- `act` under another spelling the JSON parser accepts: duplicate keys, Unicode escapes in the key, a key on the
  prototype;
- any path that builds a principal without the verifier;
- any token type that skips the check.

Report all three passes in FEEDBACK. No model names.

## Kickoff prompt

`/goal`:
> CSR-WO-3007: the verifier refuses a token that names an acting party (C8), with red-proofs, the CHECKS.md row and
> the stated limit, parked as one unmerged PR with every CI job green

Kickoff:
- Sync from live `main` and branch `wo/CSR-WO-3007`. Commit this WO as the first commit.
- Read this WO, `auth/CHECKS.md`, `auth/verifier.ts`, its tests and the architecture's auth section.
- Build C8, the text, the red-proofs and the rows.
- Run the three passes and report them in FEEDBACK.
- Park with every CI job green, the author check included. Report the PR and the head. Do not merge.
