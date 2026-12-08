# Release integrity rules (CSR-WO-2019 part A)

This file is written with the module, one rule per line, and each rule names the red-proof that makes it fail.
Its grounds are:
- `docs/architecture.md` §6 *Release integrity*, §7.1 (*an attacker with write access to the deployed tree*),
  §8 (the row *Manifest `build` block and release-integrity check*) and §9 (the self-attestation question);
- the external red team's RT-01 (2026-11-30, rated critical);
- northstar N4 and N5.

Tests are in `packages/core/test/release/`. Each rule's control-deletion row is in `test/deletion/controls.json`,
with the id in brackets.

**Part A builds the digest, the signature and the tools. Nothing here refuses a node's start yet** (part B).

## The covered set

- **RI-1** A distribution is a root directory whose `node_modules` holds `@clearseal/core`, and an edition: the
  package name the node imports, resolved from the core's real directory as `clearseal-node` resolves it. A
  core or an edition that does not resolve is refused. Red-proof: "a core or an edition that is not installed
  is refused" [release-roots-resolve].
- **RI-2** The `node_modules` directories searched are Node's own search path from each covered package's real
  directory: `<dir>/node_modules`, then each ancestor's, skipping an ancestor itself named `node_modules`. One
  inside the root is searched. One that exists above the root is refused: a name the walk does not find inside
  would load from it. A package that resolves outside the root is refused. Red-proofs: "a package planted in a
  dependency's own node_modules is covered" [release-search-nested]; "a node_modules directory above the root is
  refused" [release-above-root-refused].
- **RI-3** Every package installed in a searched directory is covered, whatever the lockfile calls it. Node loads
  by name from the first directory its walk meets, so a shadow, an undeclared requirement or a package the
  lockfile calls a development dependency is loadable. Each covered package's own top-level `node_modules` is
  searched in its turn, until nothing new is found. A directory installed without a `package.json` is refused.
  Red-proofs: "a changed byte in a production dependency changes the digest, and in its own dependency too" and
  "an installed package that no covered package declares is covered" [release-covers-installed]; "a directory in
  node_modules without a package.json is refused" [release-package-json-required].
- **RI-4** Development dependencies are excluded by the install, never by the listing. A release is installed
  without them (`npm ci --omit=dev`), so there is nothing of theirs to cover. Where they are installed, RI-3
  covers them. No row: this is a statement about the install, and RI-3 is its code.

## The listing

- **RI-5** A listed path is the file's real path relative to the real root, with `/` between segments on every
  platform. Two listed paths that differ only in case are refused, because on a case-insensitive file system
  they name one file. Red-proof: "two paths that differ only in case are refused, where the file system can hold
  both" [release-case-collision]. The separator has no row: on the ubuntu runner, where the job runs, the
  separator is already `/` and a stub cannot change the outcome (`test/deletion/exempt.json`). Its red-proof is the
  golden test on the windows leg of the `test` job.
- **RI-6** The listing is one entry per file, `{ path, mode, size, sha256 }`, sorted by path in UTF-16 code units,
  the manifest's own order (A9). The digest is SHA-256, in lower-case hex, over the label
  `clearseal-distribution-v1\n` and the core's canonical JSON of `{ version: 1, manifest_hash, files }`.
  Red-proofs: "the golden tree lists the same paths, in UTF-16 order with /, and digests the same on every
  platform" [release-listing-sorted]; "every entry is a regular file with its size and SHA-256, and the digest is
  SHA-256 over the label and the canonical object" [release-domain-label].
- **RI-7** A covered package holds only regular files and directories. A link, a device or a pipe inside one is
  refused, not listed. `mode` is the one value `regular`. Permissions are not read: Windows has no execute bit,
  npm sets a bin's mode at install, and Node runs a module's bytes whatever its mode. Red-proof: "a link inside a
  package is refused" [release-links-refused].
- **RI-8** In a searched `node_modules`, `.bin` and `.package-lock.json` are npm's bookkeeping and are not listed.
  Any other entry beginning with `.` is refused. No package name begins with `.`: npm refuses one, and Node's ES
  module resolver throws on such a bare specifier. Red-proof: "a dot entry in node_modules other than npm's
  bookkeeping is refused, and npm's is not listed" [release-dot-entry-refused].
- **RI-9** The core and the edition are listed as npm installs them: `package.json` and the paths its `files`
  names. Without `files`, the whole directory but its own `node_modules`, as for any package.
  - A `files` entry is a plain relative path: a pattern, a negation, a backslash or a dot segment is refused.
  - Every `main`, `bin` and `exports` target must lie inside the listed set, or the listing is refused.
  - A covered file that named a path outside `files` would fail in every npm install, which ships only `files`.
  - The core's loads that are not imports are inside `files`: its schema, its `package.json` and the schema
    worker.
  - The load-recording test holds every module the core and the teaching edition load to the listing.

  Red-proofs: "the core's files outside files (src, test, docs) leave the digest unchanged" [release-root-files];
  "an entry point outside files is refused" [release-entry-point-inside-files]; "a files pattern is refused"
  [release-files-pattern-refused].
- **RI-10** `manifest_hash` is inside the digested object, so the digest binds the tools a node may serve as well
  as the code that serves them. Red-proof: "a changed manifest_hash changes the digest"
  [release-manifest-hash-bound].

## The signature

- **RI-11** The `build` block's `signature` is Ed25519, through `node:crypto`, in base64url, its one 86-character
  spelling. It covers the label `clearseal-release-build-v1\n` followed by the canonical JSON of the other five
  slots: `commit`, `distribution_digest`, `kid`, `key_valid_from` and `key_valid_to`. `commit` is a full git
  commit id. Red-proofs: "a forged signature is refused" [release-signature-verified]; "a signature over the five
  slots without the domain label is refused" [release-signature-domain]; "a commit changed after signing is
  refused" [release-signature-covers-commit].
- **RI-12** Keys come from an operator key set of the audit checkpoints' shape (`audit/signer.ts`,
  `parseAllowlist`): entries `{ kid, key, notBefore, notAfter }`, the raw public key only. The block's kid must be
  in the set, and the block's window must equal that entry's. The time of the check must lie inside the window:
  `verify` uses the time it runs, or `--at`. Red-proofs: "an unknown kid is refused" [release-unknown-kid]; "a
  block whose window differs from the key set's is refused, though its signature verifies"
  [release-window-matches]; "a time outside the kid's window is refused" [release-out-of-window].
- **RI-13** The digest recomputed over the tree must equal the signed `distribution_digest`. Red-proof: "a tree
  whose digest differs from the signed one is refused" [release-digest-compared].
- **RI-14** A block whose six slots are all null was never signed, and is refused as `empty`, distinct from one
  that is incomplete (`malformed`). Red-proof: "an empty block is refused as never signed" [release-empty-refused].

## The tool

- **RI-15** `npm run release -- sign` takes the private key from a path the operator names. It reads the key once
  and never prints it. It refuses a key that lies inside the distribution root, and a manifest that is a listed
  file, since writing its block would change the digest it signs. Red-proofs: "sign refuses a private key inside
  the distribution root" [release-key-outside-root]; "sign refuses a manifest inside the covered set"
  [release-manifest-outside-set].
- **RI-16** Signing refuses a private key whose public half is not the one its kid names in the key set, and a
  time outside that kid's window, so the tool never writes a block that cannot verify. Red-proof: "a private key
  that is not the kid's is refused at signing" [release-key-matches-kid].
- **RI-17** Signing writes the `build` block only. It is outside `manifest_hash`, so no pin changes, and the signed
  manifest still parses. Red-proof: "an honest signed block verifies, and signing leaves manifest_hash and every
  pin unchanged". No row: no stub can make the block enter the hash without editing the pinned canonical form.

## The limits, stated

- **A process cannot prove its own integrity to itself.** When part B checks the digest at start, it will stop an
  attacker who changes a handler, a dependency or the core's other files. It will not stop one who also rewrites
  this verifier: what answers that attacker is a verifier outside the node, comparing the digest the node reports
  with the release's (CSR-WO-2019 §0).
- **`NODE_PATH` and Node's global folders** are consulted only after the walk fails. They are not part of the
  tree. A required package the walk cannot find is a broken install. Whether the node refuses to start with
  `NODE_PATH` set is part B's question, since it owns the node's start.
- **A CommonJS `require` of a name beginning with `.` that is not a relative path** would reach
  `node_modules/.bin`. No covered module of the teaching edition does this (the load-recording test), and a
  covered module that did so is itself covered, so the decision to do it is in the reviewed bytes.
