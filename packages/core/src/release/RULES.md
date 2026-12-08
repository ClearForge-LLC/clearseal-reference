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

**Amended after the adversarial pass** (FEEDBACK §5). RI-5, RI-6, RI-8, RI-9, RI-12, RI-15 and RI-16 changed:
- npm's own entries and links in a searched `node_modules` are now covered, not excluded or followed unseen;
- the edition's name is digested;
- `files` entries are one segment;
- the case fold is both ways;
- the tool checks what it writes.

## The covered set

- **RI-1** A distribution is a root directory whose `node_modules` holds `@clearseal/core`, and an edition: the
  package name the node imports, resolved from the core's real directory as `clearseal-node` resolves it. A core
  or an edition that does not resolve is refused. The edition's name is in the digested object, so one tree
  signed for one edition does not verify for another. Red-proofs: "a core or an edition that is not installed is
  refused" [release-roots-resolve]; "the edition's name is in the digest" [release-edition-bound].
- **RI-2** The `node_modules` directories searched are Node's own search path from each covered package's real
  directory: `<dir>/node_modules`, then each ancestor's, skipping an ancestor itself named `node_modules`. One
  inside the root is searched. One that exists above the root is refused: a name the walk does not find inside
  would load from it. Whether a `node_modules` is there is decided without following a link: anything at that
  name that is not a real directory, a link included (dangling or not), is refused, never skipped. A link the lister
  cannot resolve may resolve for the node, from another working directory or at another path. Node's ES module
  resolver also searches `node_modules/node_modules`, which CommonJS skips; RI-3 covers it as a slot. Red-proofs:
  - "a package planted in a dependency's own node_modules is covered" [release-search-nested];
  - "a node_modules directory above the root is refused" [release-above-root-refused];
  - "a link at a package's node_modules that does not resolve is refused, never skipped"
    [release-search-path-real-dirs].
- **RI-3** Every package installed in a searched directory is covered, whatever the lockfile calls it. Node loads
  by name from the first directory its walk meets, so a shadow, an undeclared requirement or a package the
  lockfile calls a development dependency is loadable. Each covered package's own top-level `node_modules` is
  searched in its turn, until nothing new is found. A package is covered whole, every file under its directory but
  that `node_modules`. A directory installed without a `package.json` is refused. Development dependencies are
  therefore excluded by the install, never by the listing: a release is installed without them
  (`npm ci --omit=dev`), and where they are installed this rule covers them. Red-proofs: "a changed byte in a
  production dependency changes the digest, and in its own dependency too" and "an installed package that no
  covered package declares is covered" [release-covers-installed]; "a directory in node_modules without a
  package.json is refused" [release-package-json-required].
- **RI-4** Folded into RI-3 after the adversarial pass: it was a statement about the install, not a rule, and RI-3
  is its code.

## The listing

- **RI-5** A listed path is the entry's real path relative to the real root, with `/` between segments on every
  platform. Two listed paths that are one name in lower case, or one name in upper case, are refused. A
  case-insensitive file system holds one file for them, and NTFS compares upper case, so `ſ` and `s` are one name
  there. Red-proofs: "two paths that differ only in case are refused, where the file system can hold both"
  [release-case-collision]; "two names that are one name in upper case are refused, where the file system can hold
  both" [release-case-fold-upper]. The separator has no row: on the ubuntu runner, where the job runs, the
  separator is already `/` and a stub cannot change the outcome (`test/deletion/exempt.json`). Its red-proof is the
  golden test on the windows leg of the `test` job.
- **RI-6** The listing has one entry per path, sorted by path in UTF-16 code units, the manifest's own order (A9).
  - A regular file is `{ path, mode: "regular", size, sha256 }`, its SHA-256 over its bytes.
  - A link is `{ path, mode: "link", target }` (RI-8).

  The digest is SHA-256, in lower-case hex, over the label `clearseal-distribution-v1\n` and the core's canonical
  JSON of `{ version: 1, edition, manifest_hash, files }`. Red-proofs:
  - "the golden tree lists the same paths, in UTF-16 order with /, and digests the same on every platform"
    [release-listing-sorted];
  - "every entry is a regular file with its size and SHA-256, and the digest is SHA-256 over the label and the
    canonical object" [release-domain-label];
  - "a changed byte in an edition handler changes the digest" and "a changed byte in the core changes the
    digest" [release-hashes-bytes];
  - "a file added to the covered set changes the digest, and so does one removed" [release-files-in-digest].
- **RI-7** Inside a covered package there are only regular files and directories. A link, a device or a pipe there
  is refused, not listed. A regular file's `mode` is the one value `regular`. Permissions are not read: Windows has
  no execute bit, npm sets a bin's mode at install, and Node runs a module's bytes whatever its mode. Red-proof: "a
  link inside a package is refused" [release-links-refused].
- **RI-8** Everything in a searched `node_modules` is listed.
  - An entry whose name begins with `.` is walked, every regular file and link under it listed. That covers npm's
    `.bin`, the launcher an operator starts the node by, and its hidden lockfile.
  - A link, whether in a package's slot or under a `.` entry, is listed with its real target, relative to the root.
    So a slot pointed at another package, or a launcher pointed elsewhere, changes the digest.
  - A link's target must lie inside the root, and must be a covered package or a listed file. A link to bytes the
    listing does not hold is refused.
  - Every link met on a link's own path, read from the link's directory without following anything, must itself
    be listed. With the target's check above, a link resolves the same whoever reads it. A text through
    `/proc/self/cwd` meets `/proc/self`, which no listing holds. A text that names the root's absolute path is
    refused in a copy elsewhere, never followed silently. *(Amended after the re-test, §5.)*

  Red-proofs:
  - "dot entries in node_modules are covered: a changed .bin launcher or .package-lock.json changes the digest"
    [release-dot-entries-covered];
  - "a link in node_modules is listed with its target: a package slot pointed at another covered package changes
    the digest" [release-links-listed];
  - "a link in node_modules whose target is outside the root is refused" [release-link-target-inside];
  - "a link in node_modules to something the listing does not cover is refused: a launcher pointed at a shadow
    copy" [release-link-target-covered];
  - "a link whose path passes through a link the listing does not hold is refused, so no link resolves by where it
    is read from" [release-link-via-listed].
- **RI-9** The core and the edition are listed as npm installs them: `package.json` and the paths its `files`
  names. Without `files`, the whole directory but its own `node_modules`, as for any package.
  - A `files` entry is one path segment, a top-level file or directory, with no pattern, negation or backslash. So
    no directory lies between a listed file and its package root without being listed whole, and an unlisted
    `package.json` cannot change a listed file's package scope (`type`, `imports`, self-reference).
  - Every `main`, `bin` and `exports` target, and every relative `imports` target, must lie under a `files`
    entry. A wildcard is never a `files` entry, so a wildcard in a target's first segment is refused.
  - A core or an edition with `files` declares `exports` or `main`. Without either, Node loads its root
    `index.js`, which `files` does not list.
  - The core's loads that are not imports lie inside `files`: its schema, its `package.json` and the schema worker.
  - The load-recording test holds every module the core and the teaching edition load to the listing.

  Red-proofs:
  - "the core's files outside files (src, test, docs) leave the digest unchanged" [release-root-files];
  - "an entry point outside files is refused" and "an imports target, or an exports wildcard, outside files is
    refused" [release-entry-point-inside-files];
  - "a files pattern is refused" [release-files-pattern-refused];
  - "a files entry deeper than one segment is refused, so no unlisted directory lies between a listed file and its
    package root" [release-files-single-segment];
  - "a core or an edition with files but neither exports nor main is refused, since Node would load its unlisted
    root index.js" [release-entry-named].
- **RI-10** `manifest_hash` is inside the digested object, so the digest binds the tools a node may serve as well
  as the code that serves them. Red-proof: "a changed manifest_hash changes the digest"
  [release-manifest-hash-bound].

## The signature

- **RI-11** The `build` block's `signature` is Ed25519, through `node:crypto`, in base64url, its one 86-character
  spelling. It covers the label `clearseal-release-build-v1\n` followed by the canonical JSON of the other five
  slots: `commit`, `distribution_digest`, `kid`, `key_valid_from` and `key_valid_to`. `commit` is a full git
  commit id that the operator asserts; the tool does not check it against a repository. Red-proofs: "a forged
  signature is refused" [release-signature-verified]; "a signature over the five slots without the domain label is
  refused" [release-signature-domain]; "a commit changed after signing is refused"
  [release-signature-covers-commit].
- **RI-12** Keys come from an operator key set of the audit checkpoints' shape (`audit/signer.ts`,
  `parseAllowlist`): entries `{ kid, key, notBefore, notAfter }`, the raw public key only.
  - Every slot of the block is held to its one spelling, the kid to `[A-Za-z0-9._-]{1,64}`, before any is compared
    or named in a refusal. The block is outside `manifest_hash`, so a tree-writer chooses its text.
  - The block's kid must be in the set, and the block's window must equal that entry's.
  - The time of the check must lie inside the window: `verify` uses the time it runs, or `--at`, an RFC 3339 time
    with its zone. An invalid time is refused, never thrown.

  Red-proofs: "a kid not in its one spelling is refused as malformed, and never named in the refusal"
  [release-kid-form]; "an unknown kid is refused" [release-unknown-kid]; "a block whose window differs from the key
  set's is refused, though its signature verifies" [release-window-matches]; "a time outside the kid's window is
  refused" [release-out-of-window].
- **RI-13** The digest recomputed over the tree must equal the signed `distribution_digest`. Red-proof: "a tree
  whose digest differs from the signed one is refused" [release-digest-compared].
- **RI-14** A block whose six slots are all null was never signed, and is refused as `empty`, distinct from one
  that is incomplete (`malformed`). Red-proof: "an empty block is refused as never signed" [release-empty-refused].

## The tool

- **RI-15** `npm run release -- sign` takes the private key from a path the operator names. It reads the key once
  and never prints it. It refuses:
  - a key that lies inside the distribution root;
  - a key file with more than one name (a hard link), since its second name could lie inside;
  - a manifest that is a listed file, since writing its block would change the digest it signs.

  Red-proofs: "sign refuses a private key inside the distribution root" and "sign refuses a private key under a
  directory inside the root whose name begins with two dots" [release-key-outside-root]; "sign refuses a private
  key with a second name" [release-key-single-link]; "sign refuses a manifest inside the covered set"
  [release-manifest-outside-set].
- **RI-16** The tool never leaves a block that cannot verify.
  - Signing refuses a private key whose public half is not the one its kid names in the key set, and a time that
    is invalid or outside that kid's window.
  - After writing, it re-lists the tree and checks the block as `verify` would. On failure it restores the
    manifest's bytes and fails.

  Red-proofs: "a private key that is not the kid's is refused at signing" [release-key-matches-kid]; "an invalid
  time is refused, never thrown: out-of-window at verify, and at signing" [release-sign-time-valid]; "sign takes
  back a block that would not verify: a manifest that is a second name for a listed file"
  [release-sign-verifies-written].
- **RI-17** Signing writes the `build` block only. It is outside `manifest_hash`, so no pin changes, and the signed
  manifest still parses. Red-proof: "an honest signed block verifies, and signing leaves manifest_hash and every
  pin unchanged". No row: an absence. No stub can make the block enter the hash without editing the pinned
  canonical form; the exemption is in `test/deletion/exempt.json`.

## The limits, stated

- **A process cannot prove its own integrity to itself.** When part B checks the digest at start, it will stop an
  attacker who changes a handler, a dependency, a launcher or the core's other files. It will not stop one who also
  rewrites this verifier: what answers that attacker is a verifier outside the node, comparing the digest the node
  reports with the release's (CSR-WO-2019 §0).
- **What is outside the tree is outside the digest.** That covers:
  - the command that starts the node (a service unit, a script);
  - `NODE_OPTIONS` (`--preserve-symlinks`, conditions);
  - `NODE_PATH` and Node's global folders, consulted only after the walk fails.

  - `npm start` or `npx`, which read the root's `package.json` and `.npmrc` (its `node-options`); the
    documented launcher, `.bin/clearseal-node`, reads neither.

  Part B owns the node's start and decides which of these it refuses.
- **Part B must check before any covered module runs.** `node/cli.ts`'s static imports evaluate the core, and
  z-schema with it, before `runNode`'s body. A changed dependency that runs first can patch `fs` or `crypto` so an
  in-process check sees the signed digest. Part B's check belongs in an entry that imports only built-ins and this
  module, and loads the rest after it passes.
- **The digest is of the tree at the time it is computed.** A file changed after a check, and read later (the
  schema worker is re-read when a worker is replaced), is part B's question.
- **No freshness.** An older signed release still verifies while its key is valid (FEEDBACK §2 D2).
- **An empty directory is not listed.** One planted on a walk can only make a load fail. It cannot change what
  loads.
