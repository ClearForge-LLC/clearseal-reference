# CSR-WO-2019 — Release integrity: a node refuses to start on a distribution that is not the one released

> **Status: part A fired 2026-12-08 (PR #139; the architect's ruling on its flag-and-stop: no links in a release).
> Part B fires once part A merges; the gate's three calls of 2026-12-08 are folded in (§2.7, §5, §6).** One builder
> runs at a time.
> **A big-chunk WO**, in two parts, A then B, each parked as its own PR.
> **The gap is already public.** Architecture §6 and §8 and `SECURITY.md` document it as *critical, unenforced*,
> so this WO is public. It touches the pin gate and the node's start, not the approval gate or the cage. Under the
> red-team cadence ruling, an external red team runs only if the gate names one. The architect recommends one for
> part B (§6).

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main`.
**Branches:** `wo/CSR-WO-2019a` (part A), then `wo/CSR-WO-2019b` (part B).
**Author:** Claude (architect) · **Builder:** the builder coding-agent session.
**Phase:** *Release integrity*, placed by the gate's word of 2026-12-08 ("initiate release integrity now"):
after P2's exit, ahead of P6.

**Grounds:**
- the external red team's RT-01 (2026-11-30, rated critical);
- architecture §6 *Release integrity*, §7 (*write access to the deployed tree*), §8 (the `build` block row) and
  §9 (the self-attestation question);
- roadmap *Release integrity* and its exit gate;
- `SECURITY.md`, *Known unenforced controls*.

## 0. What is open, and the architect's recommendation

Three things are open today:
- nothing verifies the manifest's `build` signature;
- the manifest hash is unkeyed;
- no hash covers handler code.

So someone who can write the deployed tree can change what a pinned tool *does* without the pin gate noticing.
The roadmap's exit gate is: "a manifest whose `build` signature does not verify, and a distribution whose digest
differs from the manifest's, each refuse start, with deletion rows."

**§9's question:** does the node attest its own distribution at start (self-attestation with the deployer's key),
or rely on the deploy loop alone?

**The architect's recommendation (the gate may reverse it): both, with honest limits.**
- **Self-attestation at start**, built here. It catches drift, accidents and any tamper that does not also
  rewrite the verifier.
- **The deploy loop's contract**, documented, and made checkable from outside. The node reports the digest it
  verified on its health route, so an off-box verifier can compare it with the release. That is the guarantee
  against an attacker who rewrites the verifier too.
- **The limit, stated:** a process cannot prove its own integrity to itself. Self-attestation stops an attacker
  who changes a handler, not one who changes the verifier as well. The reference says this in `SECURITY.md` and
  in the new rules.

## 1. Part A — the distribution digest and its signature (`wo/CSR-WO-2019a`)

1. **What the digest covers.** One canonical digest over the node's distribution:
   - every file the running node can load: the built core, the edition's package (its handlers), and the
     production dependencies as installed under `node_modules`, resolved from the lockfile;
   - the manifest's hashed part.

   Define the file set and the canonical listing (path, mode, size, SHA-256, sorted by a stated rule) in a new
   rules file, `release/RULES.md` (RI-n). Development dependencies, tests and docs are excluded. Say why each
   exclusion cannot change what a pinned tool does. **Measure** the digest's time at start on the teaching
   edition and on a large tree; keep it within a stated budget, or flag.
2. **The signature.** The `build` block's slots are filled: `commit`, `distribution_digest`, `signature`, `kid`
   and the key validity window.
   - Ed25519 over a domain-separated canonical payload, with Node's own `crypto`. No new dependency.
   - Keys come from a key set the operator supplies, in the shape the audit checkpoint keys already use: by `kid`,
     with validity windows, the public half only on the node.
   - The private key never touches the repository or the running node.
3. **The signing tool.** `npm run release -- sign` (or equivalent) computes the digest over a built tree and
   writes the signed `build` block, given a private key path from the operator. A `verify` subcommand checks a
   tree offline, the same check the node runs at start.
4. **Tests.** The canonical listing is stable across platforms (the Windows path separator and file modes are
   stated). A changed byte in a handler, in the core, or in a production dependency changes the digest. A file
   added to or removed from the covered set does too. Add a deletion row for each.
5. **No enforcement yet.** Part A builds the digest, the signature and the tools; the node does not refuse start
   on them yet. That keeps part A reviewable on its own.

## 2. Part B — the node refuses to start (`wo/CSR-WO-2019b`)

1. **At start, before any tool registers,** the node recomputes the distribution digest and verifies the `build`
   block's signature against the operator's key set. It refuses start, naming the reason, when:
   - the signature does not verify;
   - the `kid` is unknown or outside its validity window;
   - the recomputed digest differs from the signed one;
   - the block is empty.
2. **Unsigned development.** An explicit operator setting, `RELEASE_INTEGRITY=off`, starts an unsigned tree, with
   one durable audit row and a warning on every start. It is never the default for a node started from a
   release. The teaching edition and the tests run with it; state where. The setting must not be reachable by a
   caller.
3. **The audit.** One row at start names the outcome, the digest, the `kid` and the commit. The row is in the
   audit table (AU-26).
4. **The health route** reports the verified digest and commit, so an off-box verifier can compare them with the
   release (§0). It reports no key material.
5. **Docs.**
   - Architecture §6 and §8, and `SECURITY.md`, move release integrity from *unenforced* to *enforced at start*,
     with the self-attestation limit stated.
   - The roadmap's exit-gate clauses are marked built, each with its deletion row.
   - The README gains a release-and-verify section for an operator: part A's release recipe (packed tarballs into an
     empty directory, `--omit=dev --no-bin-links`, npm's hidden lockfile removed), the launcher by its absolute
     `cli.js` path, and the signing flow of §2.7.
6. **Red-proofs**, each with a deletion row:
   - a handler byte changed after signing → refuse;
   - a production dependency changed → refuse;
   - a forged signature → refuse;
   - an expired or unknown `kid` → refuse;
   - a file added to the covered set → refuse;
   - `RELEASE_INTEGRITY=off` → start, with its row;
   - an honest signed tree → start, and health reports the digest.

7. **Signing on the operator's hardware key (the gate's call on key custody, §5).** The release key never exists
   as a file the tool reads:
   - `release payload` writes the exact domain-separated bytes to be signed, and `release attach --signature <file>`
     takes a detached signature, verifies it against the operator's key set, and only then writes the `build` block.
     The existing private-key-path signing stays for tests and development.
   - **The signature must be pure Ed25519 over those bytes (RFC 8032), 64 raw bytes.** Not every hardware key gives
     that. A FIDO2 `sk-ssh-ed25519` key signs a structure that wraps the message (application, flags, counter), and
     an OpenPGP card driven by `gpg` signs OpenPGP's hash, not our payload; neither verifies as pure Ed25519. A PIV
     token that signs raw Ed25519 (for one vendor, a recent firmware line) or another PKCS#11 token with Ed25519
     does. Name in the README which signing paths produce a verifying signature, proven by a test against a
     signature produced the documented way where one can be produced in CI, and state the rest as the operator's
     to check on their device. If no documented hardware path can produce pure Ed25519, **flag and stop**: the
     choice of algorithm or of signing path is the gate's.
   - **The `kid` is derived from the public key** (the first 16 hex characters of the SHA-256 of the raw 32-byte
     public key), so a key set entry cannot name one key with another's `kid`; the key set refuses an entry whose
     `kid` does not match its key.
8. **Carried from part A's FEEDBACK (§5, §8), each with a red-proof or a stated limit:**
   - **The check runs before any covered module is evaluated**, so the node's entry checks first and imports the
     rest after; a static import that loads a covered module first defeats it.
   - **The schema worker**, which re-reads its modules when replaced, is checked or its re-read bound to the
     verified bytes.
   - **Rollback:** an older release signed under a still-valid key verifies; say what stops it, or state it as the
     deploy loop's to catch (the off-box verifier compares the health route's digest with the release it expects).
   - **`npm start`** reads the root's `package.json` and `.npmrc`: the documented launcher does not use it; say so.
   - **Release and audit keys are kept apart:** start refuses a release `kid` or key that is also in the audit
     checkpoint allowlist.
   - **`--commit` is asserted, not checked:** the deploy loop compares it with its checkout; say so.
   - **A key's window ending stops the node** (part A's D2: checked against the time of the check). Make it visible
     ahead of time: when the signing key's window ends within 14 days, start writes a warning row and the health
     route says so, with the end date and no key material.

## 3. Invariants

- No pinned hash changes: the `build` block is outside the manifest hash, as today.
- No new runtime dependency.
- The private key is never in the repository, CI logs, the node, or any audit row.
- A caller cannot change any of this at run time.

## 4. Flag-and-stop

Stop when:
- the digest over production dependencies cannot be made stable across ubuntu and Windows;
- the start-time digest exceeds its budget;
- a covered-set rule would let a file that changes a pinned tool's behaviour escape the digest;
- signing in CI would need a secret the repository does not have. Key custody is the gate's call (§5).

## 5. The gate's decisions (ruled 2026-12-08)

- **Key custody: the operator's offline hardware key, signing at deploy.** CI produces only the digest; no release
  key, secret or signing step is in the repository or CI. Built as §2.7.
- **§0 confirmed:** self-attestation at start plus the documented deploy loop, with the limit written into the rules
  (a process cannot prove its own integrity: this catches a tree-writer who changes a handler, not one who also
  rewrites the verifier).
- **An external red team on part B before it merges** (§6).

## 6. Red team

Part B is the control the red team rated critical, and a bypass is the same class it rated: a tree-writer
changing what a pinned tool does. **The gate ruled an external red team on part B before merge**, under the cadence
ruling's exception 2 (this reason). Part A has none; its own adversarial passes ran, and its flag-and-stop on links
was ruled by the architect (no links in a release).

## 7. Kickoff prompt (part A)

`/goal`:
> Part A of CSR-WO-2019: a canonical distribution digest over the built core, the edition and the production dependencies as installed, with its file-set rules in release/RULES.md; the build block signed with Ed25519 under an operator key set by kid; a release sign and verify tool; the digest stable on ubuntu and Windows and within a measured start-time budget; each rule with a red deletion row; no enforcement at start yet; pins unchanged, no new dependency, CI green, parked as one unmerged PR from wo/CSR-WO-2019a, or stopped at a flag-and-stop with the question in FEEDBACK.

Kickoff:
- Sync from live `main`.
- Read this WO, then architecture §6 to §9, `pinning/manifest.ts` (the `BuildSlots`), the audit checkpoint key
  set (the shape to follow) and `SECURITY.md`.
- Write FEEDBACK §0 first: the covered file set and its listing rule, with the measured start-time cost.
- Build and park part A.
