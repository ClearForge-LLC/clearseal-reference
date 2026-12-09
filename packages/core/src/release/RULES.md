# Release integrity rules (CSR-WO-2019 part A)

This file is written with the module, one rule per line, and each rule names the red-proof that makes it fail.
Its grounds are:
- `docs/architecture.md` §6 *Release integrity*, §7.1 (*an attacker with write access to the deployed tree*),
  §8 (the row *Manifest `build` block and release-integrity check*) and §9 (the self-attestation question);
- the external red team's RT-01 (2026-11-30, rated critical);
- the architect's ruling on PR #139 (2026-12-08): no links in a release;
- northstar N4 and N5.

Tests are in `packages/core/test/release/`; the recipe's is in `packages/core/test/node/installed.test.ts`. Each
rule's control-deletion row is in `test/deletion/controls.json`, with the id in brackets.

**Part A builds the digest, the signature and the tools. Nothing here refuses a node's start yet** (part B).

## The release recipe, and the launcher

A release root is a production install made from packed tarballs, never a workspace:
1. Pack the core and the edition (`npm pack`).
2. Install the tarballs into an empty directory with `npm ci --omit=dev --no-bin-links` (or `npm install` of the
   tarballs with the same flags).
3. Remove `node_modules/.package-lock.json`.
4. Sign it (`npm run release -- sign`).

The node is started as `node <root>/node_modules/@clearseal/core/dist/node/cli.js`, by a command outside the root.
The root then holds no link, no `.bin` and no hidden lockfile, and the same tarballs digest the same on ubuntu and
on Windows: the recipe's test runs on both CI legs, and the `release-recipe` job requires the two digests to be
equal.

A development tree cannot be listed: a workspace is links. Part B's `RELEASE_INTEGRITY=off` is how a development
tree starts.

**Departure from the WO's wording (D1, accepted).** The WO says "production dependencies as installed under
`node_modules`, resolved from the lockfile". The covered set is instead found the way Node loads (RI-2, RI-3):
- the lockfile's non-`dev` packages are the whole monorepo's;
- Node loads a name from the first `node_modules` its walk meets, which can shadow the lockfile's copy;
- a module may require a name it never declared.

## The covered set

- **RI-1** A distribution is a root directory whose `node_modules` holds `@clearseal/core`, and an edition: the
  package name the node imports, resolved from the core's directory as `clearseal-node` resolves it. A core or an
  edition that does not resolve is refused. The edition's name is in the digested object, so one tree signed for
  one edition does not verify for another. Red-proofs: "a core or an edition that is not installed is refused"
  [release-roots-resolve]; "the edition's name is in the digest" [release-edition-bound].
- **RI-2** The `node_modules` directories searched are Node's own search path from each covered package's directory:
  `<dir>/node_modules`, then each ancestor's, skipping an ancestor itself named `node_modules`. One inside the root
  is searched; anything at that name that is not a directory is refused. One that exists above the root is refused:
  a name the walk does not find inside would load from it. Node's ES module resolver also searches
  `node_modules/node_modules`, which CommonJS skips; RI-3 covers it as a slot. Red-proofs:
  - "a package planted in a dependency's own node_modules is covered" [release-search-nested];
  - "a node_modules directory above the root is refused" [release-above-root-refused];
  - "a node_modules that is a file is refused" [release-search-path-real-dirs].
- **RI-3** Every package installed in a searched directory is covered, whatever the lockfile calls it. Node loads by
  name from the first directory its walk meets, so a shadow, an undeclared requirement or a package the lockfile
  calls a development dependency is loadable.
  - Each covered package's own top-level `node_modules` is searched in its turn, until nothing new is found.
  - A package is covered whole: every file under its directory but that `node_modules`.
  - A directory installed without a `package.json` is refused.
  - Development dependencies are therefore excluded by the install, never by the listing. A release has none
    (the recipe); where they are installed, this rule covers them.
  - An entry of a searched `node_modules`, or of a scope in one, whose name begins with `.` is refused. That
    includes npm's `.bin` and its hidden lockfile `.package-lock.json`, which the recipe leaves out.
  - Node never reads the hidden lockfile when loading:
    - it is no package's file;
    - no package name begins with `.`;
    - Node's ES module resolver throws on a bare specifier that begins with `.`;
    - a CommonJS `require` of such a name, the one way to reach it, is refused here by its presence.

  Red-proofs: "a changed byte in a production dependency changes the digest, and in its own dependency too" and "an
  installed package that no covered package declares is covered" [release-covers-installed]; "a directory in
  node_modules without a package.json is refused" [release-package-json-required]; "a dot entry in node_modules is
  refused: npm's .bin and its hidden lockfile included" [release-dot-entry-refused].

## The listing

- **RI-5** A listed path is the file's path relative to the root, with `/` between segments on every platform. Two
  listed paths that are one name in lower case, or one name in upper case, are refused. A case-insensitive file
  system holds one file for them, and NTFS compares upper case, so `ſ` and `s` are one name there. Red-proofs: "two
  paths that differ only in case are refused, where the file system can hold both" [release-case-collision]; "two
  names that are one name in upper case are refused, where the file system can hold both"
  [release-case-fold-upper]; "a listed path joins its segments with / whatever the platform's separator: a Windows
  path lists as node_modules/a/b.js" (through `path.win32`, so it is red on any runner) [release-path-separator].
- **RI-6** The listing has one entry per file, `{ path, mode: "regular", size, sha256 }` (the SHA-256 of its bytes),
  sorted by path in UTF-16 code units, the manifest's own order (A9). The digest is SHA-256, in lower-case hex, over
  the label `clearseal-distribution-v1\n` and the core's canonical JSON of `{ version: 1, edition, manifest_hash,
  files }`. Red-proofs:
  - "the golden tree lists the same paths, in UTF-16 order with /, and digests the same on every platform"
    [release-listing-sorted];
  - "every entry is a regular file with its size and SHA-256, and the digest is SHA-256 over the label and the
    canonical object" [release-domain-label];
  - "a changed byte in an edition handler changes the digest" and "a changed byte in the core changes the digest"
    [release-hashes-bytes];
  - "a file added to the covered set changes the digest, and so does one removed" [release-files-in-digest].
- **RI-7** A covered package holds only regular files and directories. A device or a pipe there is refused, not
  listed. `mode` is the one value `regular`. Permissions are not read: Windows has no execute bit, npm sets a bin's
  mode at install, and Node runs a module's bytes whatever its mode. Red-proof: "a pipe inside a package is
  refused" [release-non-regular-refused].
- **RI-8** Nothing under the distribution root is a link.
  - The root is resolved once, at entry.
  - Below it, every entry is examined with `lstat`, and any that `lstat` reports as a symbolic link is refused, named
    by its path. That includes a Windows junction, which Node's `lstat` reports as a link; the windows leg proves
    it.
  - An entry whose name is not UTF-8 is refused. Read as a string, its name would decode to another (U+FFFD), and
    `lstat` would examine that other entry. *(Found by the round-two adversarial pass.)*
  - The listing never follows, resolves or lists a link. So the paths it walks are the paths Node and the kernel
    resolve, whoever reads them and wherever the root is.

  Red-proofs, all one row, whose stub drops the refusal [release-no-links]:
  - "a file link is refused, inside a package or anywhere under the root";
  - "a directory link is refused";
  - "a junction is refused: lstat reports it as a link on Windows too";
  - "a slot link in node_modules is refused, even to a covered package";
  - "a .bin link is refused";
  - "a root-level link is refused, though nothing listed lies under it";
  - "E1 and E2, as reproduced, are refused: a launcher and a slot whose text runs through e/..";
  - "a dangling link is refused, never skipped".

  And, its own row [release-names-utf8]: "an entry whose name is not UTF-8 is refused, so no link hides behind a
  twin its name decodes to".
- **RI-9** The core and the edition are listed as npm installs them: `package.json` and the paths its `files`
  names. Without `files`, the whole directory but its own `node_modules`, as for any package.
  - A `files` entry is one path segment, a top-level file or directory, with no pattern, negation or backslash. So
    no directory lies between a listed file and its package root without being listed whole.
  - Every `main`, `bin` and `exports` target, and every relative `imports` target, must lie under a `files` entry.
  - The entry Node loads by the package's name is held to the listing, against Node's resolver:
    - `exports`, if present, is a string, a non-empty array or an object. Node then resolves through `exports`
      alone, for `import` and `require` both.
    - Without `exports`, `main` is a non-empty string. Node's legacy resolution tries, in order: `main`; `main` with
      `.js`, `.json` and `.node`; `main/index` with each. The first of these that exists must be a listed file.
    - Any other value (`null`, `false`, a number, an empty array, a `main` that is not a non-empty string, or one
      naming no listed file) is refused. Node ignores it and falls back to a root `index.js` that `files` does not
      list.
  - The core's loads that are not imports lie inside `files`: its schema, its `package.json` and the schema worker.
    The load-recording test holds every module the core and the teaching edition load to the listing.

  Red-proofs:
  - "the core's files outside files (src, test, docs) leave the digest unchanged" [release-root-files];
  - "an entry point outside files is refused" and "an imports target, or an exports wildcard, outside files is
    refused" [release-entry-point-inside-files];
  - "a files pattern is refused" [release-files-pattern-refused];
  - "a files entry deeper than one segment is refused, so no unlisted directory lies between a listed file and its
    package root" [release-files-single-segment];
  - "an entry value Node ignores and falls back from is refused: main or exports null, false, an array or a
    number" [release-entry-exports-valid], [release-entry-main-string];
  - "a core or an edition with files but neither exports nor main is refused, since Node would load its unlisted
    root index.js" [release-entry-main-string];
  - "a main that names no listed file is refused, and one Node finds by its own probing is held"
    [release-entry-main-listed].
- **RI-10** `manifest_hash` is inside the digested object, so the digest binds the tools a node may serve as well as
  the code that serves them. Red-proof: "a changed manifest_hash changes the digest" [release-manifest-hash-bound].

## The signature

- **RI-11** The `build` block's `signature` is Ed25519, through `node:crypto`, in base64url, its one 86-character
  spelling. It covers the label `clearseal-release-build-v1\n` followed by the canonical JSON of the other five
  slots: `commit`, `distribution_digest`, `kid`, `key_valid_from` and `key_valid_to`. `commit` is a full git commit
  id that the operator asserts; the tool does not check it against a repository. Red-proofs: "a forged signature is
  refused" [release-signature-verified]; "a signature over the five slots without the domain label is refused"
  [release-signature-domain]; "a commit changed after signing is refused" [release-signature-covers-commit].
- **RI-12** Keys come from an operator key set of the audit checkpoints' shape (`audit/signer.ts`,
  `parseAllowlist`): entries `{ kid, key, notBefore, notAfter }`, the raw public key only.
  - Every slot of the block is held to its one spelling, the kid to `[A-Za-z0-9._-]{1,64}`, before any is compared
    or named in a refusal. The block is outside `manifest_hash`, so a tree-writer chooses its text.
  - The block's kid must be in the set, and the block's window must equal that entry's.
  - The time of the check must lie inside the window. `verify` uses the time it runs, or `--at`, an RFC 3339 time
    with its zone (`validTime`). An invalid time is refused, never thrown.
  - There is no signed signing time (D2, ruled). A node therefore refuses to start once its key's window ends; part B
    makes that visible ahead of time.

  Red-proofs: "a kid not in its one spelling is refused as malformed, and never named in the refusal"
  [release-kid-form]; "an unknown kid is refused" [release-unknown-kid]; "a block whose window differs from the key
  set's is refused, though its signature verifies" [release-window-matches]; "a time outside the kid's window is
  refused" [release-out-of-window].
- **RI-13** The digest recomputed over the tree must equal the signed `distribution_digest`. Red-proof: "a tree whose
  digest differs from the signed one is refused" [release-digest-compared].
- **RI-14** A block whose six slots are all null was never signed, and is refused as `empty`, distinct from one that
  is incomplete (`malformed`). Red-proof: "an empty block is refused as never signed" [release-empty-refused].

## The tool

- **RI-15** `npm run release -- sign` takes the private key from a path the operator names. It reads the key once
  and never prints it. It refuses:
  - a key that lies inside the distribution root;
  - for `sign` and `verify` both, a key set (`--keys`) that lies inside the root, by realpath: it is the trust
    anchor, and a root-writer who could edit it could replace a kid's key and re-sign (K1, ruled);
  - for `sign`, a manifest path that is a link, since the rename would replace the link with a regular file and
    leave its target unsigned;
  - each of these paths is resolved once, and the resolved path is the one read and written. Node's realpath
    collapses `x/..` before it follows `x`, where the kernel follows `x` first, so checking one spelling and reading
    another could check one file and read another (found by the narrow pass on K1);
  - a key file with more than one name (a hard link), since its second name could lie inside;
  - a manifest that is a listed file, since writing its block would change the digest it signs.

  Red-proofs: "sign refuses a private key inside the distribution root" and "sign refuses a private key under a
  directory inside the root whose name begins with two dots" [release-key-outside-root]; "sign refuses a private key
  with a second name" [release-key-single-link]; "sign and verify refuse a key set inside the distribution root"
  [release-keys-outside-root]; "the key set read is the one checked: a path with .. after a link does not reach a key
  set planted inside the root" [release-read-what-is-checked]; "sign refuses a manifest named through a link, which its rename would replace and
  leave the target unsigned" [release-manifest-not-link]; "sign refuses a manifest inside the covered set"
  [release-manifest-outside-set].
- **RI-16** The tool never writes a block that cannot verify, and does not revert a manifest changed since it read it.
  - Signing refuses a private key whose public half is not the one its kid names in the key set, and a time that is
    invalid or outside that kid's window.
  - The manifest is replaced atomically. The signed text is written to a new file in the manifest's directory, then
    renamed over it. Before the rename, the manifest's bytes are compared with the bytes `sign` parsed. If they
    changed (a `pin approve` in between, say), the new file is removed, nothing is written, and the refusal names
    the cause.
  - A write that fails also removes the new file.
  - The new file is flushed before the rename, so a crash leaves the old manifest or the whole new one.
  - The compare and the rename are two steps with no lock. A `pin approve` that lands between them is still
    overwritten; the compare narrows that window and does not close it. Only the operator's own concurrent run can
    reach it, since a root-writer can write the manifest directly anyway.

  Red-proofs: "a private key that is not the kid's is refused at signing" [release-key-matches-kid]; "an invalid time
  is refused, never thrown: out-of-window at verify, and at signing" [release-sign-time-valid]; "sign refuses to
  replace a manifest whose bytes changed after it read them, and leaves nothing behind"
  [release-manifest-compare-before-rename]; "a write that fails leaves the manifest as it was and no temporary file
  behind" [release-temporary-removed].
- **RI-17** Signing writes the `build` block only. It is outside `manifest_hash`, so no pin changes, and the signed
  manifest still parses. Red-proofs: "an honest signed block verifies, and signing leaves manifest_hash and every pin
  unchanged", and "signs a teaching tree and verifies it offline; a handler byte changed after signing is refused",
  which holds the signed manifest equal to the original but for `build` [release-sign-build-only].

## The limits, stated

- **A process cannot prove its own integrity to itself.** When part B checks the digest at start, it will stop an
  attacker who changes a handler, a dependency or the core's other files. It will not stop one who also rewrites
  this verifier: what answers that attacker is a verifier outside the node, comparing the digest the node reports
  with the release's (CSR-WO-2019 §0).
- **What is outside the root is outside the digest.** That covers:
  - the command that starts the node (a service unit, a script);
  - `NODE_OPTIONS` (`--preserve-symlinks`, conditions);
  - `NODE_PATH` and Node's global folders, consulted only after the walk fails;
  - `npm start` or `npx`, which read the root's `package.json` and `.npmrc`; the recipe's launcher reads neither.

  Part B owns the node's start and decides which of these it refuses.
- **Part B must check before any covered module runs.** `node/cli.ts`'s static imports evaluate the core, and
  z-schema with it, before `runNode`'s body.
- **The digest is of the tree at the time it is computed.** A file changed after a check, and read later (the schema
  worker is re-read when a worker is replaced), is part B's question.
- **No freshness.** An older signed release still verifies while its key is valid.
- **An empty directory is not listed.** One planted on a walk can only make a load fail. It cannot change what loads.
- **On a case-insensitive macOS volume,** the key-inside-root and manifest-in-set checks compare paths
  case-sensitively. macOS is not a CI platform, and this is not tested.
