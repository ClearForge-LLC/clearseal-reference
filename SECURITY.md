# Security policy

## Supported versions

Only `main` is supported until the first tag. From then on, the most recent tag and `main` are
supported. Older tags receive no fixes; upgrade to the latest.

## Reporting a vulnerability

Report it privately through this repository's **private vulnerability reporting**: the
repository's *Security* tab → *Report a vulnerability*
(<https://github.com/ClearForge-LLC/clearseal-reference/security/advisories/new>).

That is the only reporting path. There is no e-mail address or chat handle, deliberately:
a public address rots, and this repository's own leak gate refuses one. Please do not open a
public issue or pull request for a vulnerability.

## What to expect

- **Acknowledgement:** we aim to acknowledge a report within 7 days.
- **Updates:** we'll keep you posted in the private advisory, and credit you in it unless you ask
  us not to.
- **Fix and disclosure:** a fix lands on `main` and in the next tag. The advisory is published
  once the fix is available.
- **No bounty:** this project does not offer one.

## Known unenforced controls

- **Release integrity: enforced at start, with a stated limit.** A node refuses to start on a tree that is not
  the one released: the distribution digest and the signed `build` block are checked before any other covered module
  runs, the verifier's own modules being the ones that run first (`packages/core/src/release/RULES.md` RI-18…RI-39). A process cannot prove its own integrity to itself.
  The check stops someone who can write the deployed tree and changes a handler, a dependency or the core. It
  does not stop one who also rewrites the verifier. What answers that attacker, and a rollback to an older signed
  release, is the deploy loop recomputing the digest off-box: `release verify` over the deployed tree, compared with
  the release it expects. The health route's digest is a convenience, never evidence against a rewritten verifier.
  **The launcher is a trust anchor too:** code that runs before the node's entry (a preload, an inspector client, an
  OpenSSL provider, a library the dynamic loader injects) can undo what the entry inspects. The node refuses at start
  the settings RI-34 to RI-38 name; those refusals are diagnostics for an honest mistake, and the variables and flags
  they do not name are the launcher's to leave unset. A hardened launcher, with a fixed environment,
  fixed flags and `--disable-sigusr1`, outside the root, is what stops someone who controls it (README). The manifest hash is still an unkeyed SHA-256, and `tool_hash` still covers a tool's definition, not its
  handler's code: the digest covers the code. See [`docs/architecture.md`](docs/architecture.md) §6 *Release
  integrity* and the §8 row *Manifest `build` block and release-integrity check*. The check was built by
  `CSR-WO-2019` part B. Once it passes, every module the node loads, in its workers too, must resolve to a listed file
  and carry the listed bytes, and no native code or compile cache runs (RI-32 to RI-35).
  **The boundary:** self-attestation checks a tree at rest and blocks swapped module code at load. A **read-only root**
  (a read-only bind mount or an image layer) is what keeps a tree-writer out while the node runs, and it is the
  documented deployment. Under a writable root, `package.json` metadata swapped and restored can still steer a
  specifier to another *listed* file. Its measured worst case is a start-time denial of service; RULES, *The limits*,
  lists each remaining item. **The host's mount layout** is part of the launcher and host trust anchor: no part of the
  release root is mounted, overlaid or exposed anywhere else, and every operator file sits on a plain path outside the
  root. The node's identity check catches a bind mount of the root, a directory or a file inside it, and a hard link;
  it does not claim overlays, FUSE or other stacked mounts, which are the host's to keep out. On Linux a tripwire over
  `/proc/self/mountinfo` refuses at start the layouts it can read (RULES RI-39), as a diagnostic.
  Reports about the limits are welcome but are not new findings.

- **Installed edition code is trusted code.** An edition, its dependencies included, runs in the node's own
  process. The supply boundary (the static rules checked before anything loads) and the lockdown (code from strings
  refused, shared built-ins frozen, what the cage hands back copied and frozen) are defense in depth against a
  hostile edition, not a trust boundary: install only editions you would run as the node's own code
  ([`docs/architecture.md`](docs/architecture.md) §4). Running each edition in a process of its own is planned work.
  Reports that need a deliberately hostile installed edition are welcome as hardening, not as vulnerabilities.

## Scope

In scope: this reference implementation, meaning the core and its editions as they appear in this
repository. Out of scope: any deployment built on them. Report those to whoever runs them.
