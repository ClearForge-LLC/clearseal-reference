# Release integrity rules (CSR-WO-2019 parts A and B)

This file is written with the module, one rule per line, and each rule names the red-proof that makes it fail.
Its grounds are:
- `docs/architecture.md` §6 *Release integrity*, §7.1 (*an attacker with write access to the deployed tree*),
  §8 (the row *Manifest `build` block and release-integrity check*) and §9 (the self-attestation question);
- the external red team's RT-01 (2026-11-30, rated critical);
- the architect's ruling on PR #139 (2026-12-08): no links in a release;
- the gate's calls of 2026-12-08 on part B: key custody on the operator's offline hardware key, self-attestation at
  start with the deploy loop's comparison, and the rotation path;
- northstar N4 and N5.

Tests are in `packages/core/test/release/`; the recipe's is in `packages/core/test/node/installed.test.ts`, and the
start's in `packages/core/test/node/release-start.test.ts`, `release-recheck.test.ts` and `entry-closure.test.ts`.
Each rule's control-deletion row is in `test/deletion/controls.json`, with the id in brackets.

Part A built the digest, the signature and the tools (RI-1…RI-17). **Part B enforces them at start** (RI-18…RI-31):
a node refuses to start on a tree that is not the one released.

## The release recipe, and the launcher

A release root is the documented install of one checked bundle, never a workspace and never an install by name
(RI-41 to RI-43):
1. Build the bundle (`npm run release -- bundle --package <edition directory> --out <bundle>`), from this repository
   at the release's commit.
2. Check it (`npm run boundary -- <bundle>`).
3. Copy the bundle's `package.json`, `package-lock.json` and `tarballs/` into an empty directory, and install there
   with `npm ci --offline --omit=dev --no-bin-links --ignore-scripts --no-update-notifier`.
4. Remove `node_modules/.package-lock.json`.
5. Sign it (`npm run release -- sign`).

The node is started as `node <root>/node_modules/@clearseal/core/dist/node/cli.js`, by a command outside the root.
The root then holds no link, no `.bin` and no hidden lockfile, and the same tarballs digest the same on ubuntu and
on Windows: the recipe's test runs on both CI legs, and the `release-recipe` job requires the two digests to be
equal.

A development tree cannot be listed: a workspace is links. `RELEASE_INTEGRITY=off` with
`CLEARSEAL_DEVELOPMENT=unsigned-tree` is how this repository's own source tree starts, in development mode (RI-20,
RI-44, RI-47); every installed tree is checked against its bundle, with the check off too (RI-43).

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
  - A package slot named `node_modules` is refused. Node's ES module resolver skips a directory of that name on its
    walk, so the package's own `node_modules` would be neither listed nor searched. npm installs no package of that
    name.
  - An entry of a searched `node_modules`, or of a scope in one, whose name begins with `.` is refused. That
    includes npm's `.bin` and its hidden lockfile `.package-lock.json`, which the recipe leaves out.
  - Node never reads the hidden lockfile when loading:
    - it is no package's file;
    - no package name begins with `.`;
    - Node's ES module resolver throws on a bare specifier that begins with `.`;
    - a CommonJS `require` of such a name, the one way to reach it, is refused here by its presence.

  Red-proofs: "a changed byte in a production dependency changes the digest, and in its own dependency too" and "an
  installed package that no covered package declares is covered" [release-covers-installed]; "a package slot named
  node_modules is refused, since Node's ES module resolver would skip its own node_modules"
  [release-slot-node-modules]; "a directory in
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
  - The root is resolved once, at entry, by the one resolver (RI-15).
  - Below it, every entry is examined with `lstat`, and any that `lstat` reports as a symbolic link is refused, named
    by its path. That includes a Windows junction, which Node's `lstat` reports as a link; the windows leg proves
    it.
  - A directory is where the kernel says it is: one that the resolver places elsewhere is refused as a link is. On
    Windows, libuv's `lstat` reports a junction whose target is a volume GUID path as a directory, since it reads only
    drive-letter junction targets as links; the resolver follows it.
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

  And, on the windows leg: "a directory that resolves elsewhere is refused whatever lstat reports: a junction to a
  volume GUID path on Windows; on every platform an honest tree's directories resolve where they are". It has no row:
  a Linux deletion runner cannot make such a directory without privilege (`test/deletion/exempt.json`).

  And, its own row [release-names-utf8]: "an entry whose name is not UTF-8 is refused, so no link hides behind a
  twin its name decodes to".
- **RI-9** The core and the edition are listed as npm installs them. That is `package.json`, the paths its `files`
  names, and each top-level regular file that npm packs whatever `files` says. Without `files`, the whole directory
  but its own `node_modules`, as for any package.
  - npm's rule (npm 11.19.0, `npm-packlist` 10.0.4) packs a `readme`, `copying`, `license` or `licence`, either alone
    or followed by `.` and a suffix whose last character is not `~` or `$`. It matches in any ASCII case, with no
    Unicode folding. It packs no NOTICE or CHANGELOG, and no directory by these names.
  - Any other top-level entry of the core or the edition but its own `node_modules` is refused by name, whether or not
    npm packs it. So a file npm installs that this rule misses is refused, never silently uncovered. npm also packs a
    `browser` target outside `files`, and a case variant of a `files` entry or of `package.json` (`Dist/`,
    `Package.json`).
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
  - "a top-level entry of the core or the edition in no listing is refused by name: a source directory, a test, a
    stray file" [release-root-files], [release-root-unlisted-refused];
  - "the files npm packs whatever files says are covered: the core's README, and a LICENSE or COPYING of the
    edition" [release-npm-always-packed], and, at start, "a byte changed in the edition's README after signing is
    refused" [release-npm-always-packed];
  - npm parity, on both CI legs: "the listing holds exactly the files npm pack reports of a package, and refuses
    each top-level name npm leaves out" (a probe package) [release-npm-always-packed], [release-root-unlisted-refused];
    and "in the recipe's tree, the listing of the core and of the edition is exactly what npm pack --dry-run reports
    of each" [release-npm-always-packed];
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
  - for every command that reads one, a key set (`--keys`) that lies inside the root: it is the trust anchor, and a
    root-writer who could edit it could replace a kid's key and re-sign (K1, ruled);
  - a key file with more than one name (a hard link), since its second name could lie inside;
  - a manifest that is a listed file, since writing its block would change the digest it signs;
  - an input file that is not a regular file of at most 16 MiB, by name, so a device or a pipe named by mistake is
    never read without end. That check has no row: without it the read still fails or never returns, and a test
    cannot go red by assertion on a read that does not end (`test/deletion/exempt.json`).

  **One resolver, the kernel's.** The root and every path the operator names (`--manifest`, `--keys`, `--key`,
  `--signature`, `--out`, `--public`) are resolved once, by `realpathSync.native`, and the resolved path is the one
  checked, read and written. Node's own `realpathSync` collapses `x/..` before it follows `x`, where a POSIX kernel
  follows `x` first, so checking one resolution and reading another could check one file and read another (found by
  the narrow pass on K1). On Windows the system resolves `..` in a path by its spelling before the file system sees
  it, so the two meet there; the test asks the OS which file it opens at the spelling and holds the tool to it, on
  both legs. The manifest is written to its resolved path, so a manifest named through a link has its target signed
  and the link left in place (the architect's R2, from the record-only check of 202aa32).

  **Inside the root, by path and by identity.** Every inside-root test (`whereInRoot`, `release/digest.ts`) compares
  the resolved path with the root's, and compares the path and each of its ancestors with the identity (device and
  inode) of every directory and file under the root. The listing's walk records those identities: it already examines
  every entry under the root (RI-8), uncovered directories included. So a second name for anything inside the root is
  caught without privilege: a bind mount of the root, of a directory inside it or of a file inside it, a hard link, or
  a path a junction reaches on Windows, where `stat` reports the file index without privilege.
  - The cost, measured on the build host with a warm cache: on the teaching tree, 675 identities, about 117 KB, and
    about 2 ms more per listing; on the large production-shaped tree, 8,763 identities, about 1.7 MB, and 8 to 19 ms
    more. That is inside the start budget.
  - The red-proofs use a real hard link for a file. A directory's second name, which needs a mount and so privilege CI
    does not take, is driven through the same function with an injected identity.
  - On a file system that reports no inode, the path test stands alone.

  Red-proofs: "sign refuses a private key inside the distribution root" and "sign refuses a private key under a
  directory inside the root whose name begins with two dots" [release-key-outside-root]; "inside the root is decided
  by identity too: a second name for the root, for a directory inside it or for a file inside it lies inside, by its
  listed path" [release-inside-by-identity, release-identities-recorded]; "a key set, a private key or a listed
  manifest named by a hard link outside the root is refused by sign, verify, payload and attach"
  [release-inside-by-identity]. By input, the commands test: the key set in `sign`, `verify`, `payload` and `attach`;
  the private key in `sign`; the manifest against the listed files in every command, `digest` included; the payload's
  file in `payload`; "sign refuses a private key
  with a second name" [release-key-single-link]; "sign and verify refuse a key set inside the distribution root"
  [release-keys-outside-root]; "inside the root is decided by identity too: a path whose ancestor is the root's device
  and inode, as a bind mount's source is, lies inside" [release-inside-by-identity]; "the key set read is the one checked: a path with .. after a link that reaches a key
  set planted inside the root is refused as inside it" [release-read-what-is-checked]; "the manifest signed is the
  file the OS opens at the operator's spelling, a link followed by .. included" [release-one-resolver]; "sign refuses a
  manifest inside the covered set" [release-manifest-outside-set].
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

## The check at start (part B)

- **RI-18** **The node checks its release before any covered module but the verifier is evaluated.** The entry
  (`node/cli.ts`) runs the check (`release/start-check.ts`) after its module-loading flag refusal, and imports the rest
  of the core by `import()` only once the check passes.
  - Its static closure is the verifier: the check, the listing, the signature, the key set, the manifest reader, and
    the audit store that records a refusal, and the mount tripwire (RI-39). That is 26 first-party modules, with only node built-ins from outside the
    core. z-schema and the manifest's schema validator are not among them: the check reads `build` and
    `manifest_hash` with the strict JSON parser, and the gate parses the manifest in full after the check.
  - The root is the entry's own: `<root>/node_modules/@clearseal/core/dist/node/cli.js`, by the one resolver (RI-15).
    An entry anywhere else is refused as `not-a-release`.
  - The manifest is read once, by the node's manifest reader (`node/manifest-file.ts`, unchanged), and those bytes
    are the ones the gate parses. There is no second read.

  Red-proofs, one row [release-check-before-core]: "the built entry's static import closure is the verifier's list,
  and nothing outside the core but node built-ins"; "a changed core module, schema worker, dependency or handler is
  refused before its code runs; under RELEASE_INTEGRITY=off the handler's code does run". The second plants a marker
  write in five covered modules of a real release tree, and no marker is written.
- **RI-19** **A tree that does not verify refuses start, by name.** The reasons are RI-12…RI-14's: `empty`,
  `malformed`, `unknown-kid`, `window-differs`, `out-of-window`, `bad-signature` and `digest-differs`. A failed step
  before them also has a name: `not-a-release`, `manifest`, `keys`, `keys-inside-root`, `listing`, `mount-inside-root`
  (RI-39). The refusal is a
  `ReleaseRefused` whose message names the reason and the detail (paths and rules, never key material), and the node
  exits 1. Red-proofs in a real release tree, through RI-12…RI-14's rows: "a handler byte changed after signing is
  refused", "a production dependency changed after signing is refused" and "a file added to the covered set after
  signing is refused" [release-digest-compared]; "a forged signature is refused at start"
  [release-signature-verified]; "an unknown kid is refused, and so is an expired one" [release-out-of-window].
- **RI-20** **`RELEASE_INTEGRITY=off` is explicit.**
  - Unset, the check runs, and `CLEARSEAL_RELEASE_KEYS` and `CLEARSEAL_BUNDLE` are required.
  - `off` starts an unsigned tree, in development mode, and only with `CLEARSEAL_DEVELOPMENT=unsigned-tree` as well
    (RI-47): an installed tree still checked against its bundle (RI-43), or this repository's source tree, which is
    links and cannot be listed (RI-44). The teaching edition's tests, the core's node tests and the as-harness
    walkthrough set both (`packages/core/test/node/process.ts`, `packages/teaching/test/node.ts`,
    `dev/as-harness/walkthrough.ts`).
  - `off` with `CLEARSEAL_RELEASE_KEYS` set refuses start, so a configured check is never silently skipped. Any
    other value refuses start.
  - It is an environment setting, read into the frozen copy before anything else of the core runs. No MCP caller
    can reach it. An in-process caller of `startNodeFromEnv` passes its own environment: that is code already inside
    the node (architecture §4, not a sandbox).
  - Every path that starts a node holds to it: `PreparedNode.prepare` refuses a start that ran no check unless the
    setting is `off`, so `startNodeFromEnv` and a start through `prepare` cannot skip the check silently. A caller
    that builds its own settings or prepared node is code already inside the node, as above (RI-47; FEEDBACK F61).

  Red-proofs: "the check is on unless RELEASE_INTEGRITY=off: unset, a release without its key set refuses start; any
  other value refuses" [release-integrity-default-on, release-off-keys-refused, release-integrity-values]; "a start
  path that ran no release check refuses unless RELEASE_INTEGRITY=off, and the entry run from a source tree refuses
  as not a release" [release-prepare-requires-verdict].
- **RI-21** **Every start writes its release row** (audit/RULES.md AU-23, AU-26).
  - A verified start writes `release-verified { digest, commit, kid, keyValidTo }` after `manifest-loaded`: after
    the gate has recomputed `manifest_hash` over the verified bytes, never before.
  - Development mode writes `development-mode { tree, start }`, signed by a checkpoint at once, and one warning line
    on stderr, at every start (RI-47).
  - A refused start writes `release-refused { reason }`, through the audit store's own code. That code is part of the
    verifier's closure (RI-18), so nothing the check refused is loaded to write it. Under `AUDIT_STORE=seam-only` the
    row is the stderr line. Its detail stays on stderr: a tree-writer chooses the file names in it (RI-28).
  - A setting the snapshot refuses (`RELEASE_INTEGRITY` other than `off`, a missing `CLEARSEAL_RELEASE_KEYS`, a
    development setting refused by RI-47) is a
    `SettingsError` like any other setting's, on stderr with no row: the audit settings are read in the same snapshot.

  Red-proofs: "an honest signed tree starts: its release-verified row and /health name the digest and the commit, and
  no key" [release-verified-row]; RI-47's for development mode [development-mode-row]; "with the audit store configured, a refused start writes
  release-refused to the log, and audit verify finds nothing" [release-refused-row-store]; "a handler byte changed
  after signing is refused" and "an unsigned tree is refused as never signed", each with its seam line
  [release-refused-row-seam].
- **RI-22** **The health route reports what was verified:** `release: { integrity: "verified", digest, commit,
  keyWindowEnds, keyWindowEndsSoon }`, or `{ integrity: "off" }`. An off-box verifier compares the digest and the
  commit with the release it expects (the deploy loop's contract, *The limits*). It carries no key and no kid.
  Red-proofs: the three tests above that read `/health` [release-health].
- **RI-23** **The node's trust anchor, and every other file the operator names, are outside the tree it judges.**
  - `CLEARSEAL_RELEASE_KEYS` is an absolute path or a `file:` URL, read by the manifest reader (a regular file, no
    link on the path, one read). A key set inside the root, by the one resolver, refuses start as `keys-inside-root`
    (K1's rule for `sign` and `verify`, for the node).
  - The manifest, the window policy, the audit log and anchor, the audit keys and the issuer's CA file inside the root
    refuse start as `file-inside-root`. A tree-writer could read a key or rewrite the log there. And the node's own
    writes to a log inside a covered package would change the digest, so the next start, or the next re-check
    (RI-27), would refuse a tree no one else changed. *(Found by the adversarial pass.)*
  - **A refused start never writes into the root, and is otherwise durable (D1).**
    - The store's four files (the log, the anchor and the two key files) are located by the entry, right after the
      check and before the settings snapshot reads the keys. One inside the root is refused with its row on stderr,
      and nothing is read or written there. A key a tree-writer corrupted inside the root therefore cannot suppress
      the row.
    - Every other operator file is tested once the store is open. Its refusal is the durable `release-refused` row,
      after `manifest-loaded`.
    - The refusal of a tree that does not verify does the same: it locates the four files before the store's
      configuration reads a key, and when one lies inside the root the row goes to stderr.
    - A refusal made before the root has been walked (`not-a-release`, or a listing that fails) cannot locate them.
      It reads no store file, and its row goes to stderr.

    The tree therefore digests as signed after any refusal, and a corrected start verifies.

  Red-proofs: "a key set inside the distribution root is refused" [release-keys-inside-root-at-start]; "an audit log
  inside the distribution root refuses start, before the node writes a row there that would change the digest"
  [release-operator-files-outside-root]; "AUDIT_LOG inside the distribution root refuses start before the store
  opens: no file is made and the tree digests as signed", and the same for AUDIT_ANCHOR [release-files-before-store];
  "a tampered tree whose audit log is configured inside the root records its refusal on stderr, never in the root"
  [release-refusal-record-outside-root]; "an audit key file inside the distribution root is located before it is read:
  the start is refused, and no store file is made" [release-files-before-store]; "a tampered tree whose audit
  signing key lies inside the root, corrupted, still records its refusal, on stderr"
  [release-refusal-record-outside-root]; "a manifest inside the distribution root, with the audit log and anchor
  outside, refuses start with the durable release-refused row" [release-operator-files-outside-root,
  release-file-inside-root-durable].
- **RI-24** **A release kid is derived from its key:** the first 16 hex characters of the SHA-256 of the raw 32-byte
  public key. A release key set refuses an entry whose kid is not its key's, so no entry names one key with another's
  kid. `npm run release -- enroll --public <pem> --not-before <t> --not-after <t>` prints an entry. The audit
  allowlist keeps its own kids. Red-proof: "a key set entry whose kid is not its key's is refused, and enroll prints
  the derived one" [release-kid-derived].
- **RI-25** **Release and audit keys are kept apart.** Start refuses a release key set that holds the audit signing
  key's kid (`AUDIT_SIGNING_KEY_ID`) or its public key. That key is the one the node holds; the checkpoint allowlist is
  `audit verify`'s, off the node. The refusal is `keys-shared`, with its row. Red-proof: "a release key set that holds
  the audit signing key, by key or by kid, refuses start with its row in the store" [release-keys-apart].
- **RI-26** **A key's window ending is visible ahead of time.** A start whose signing key's window ends within 14
  days writes `release-key-expiring { kid, keyValidTo, days }` and warns on stderr. The health route works out
  `keyWindowEndsSoon` at the time of each request, so a node started earlier says so once the end is 14 days away.
  After the end, the next start is refused `out-of-window` (D2): re-sign under a key enrolled past it before then.
  Red-proof: "a signing key whose window ends within 14 days starts with release-key-expiring, and /health says so
  with the end date" [release-key-expiring].
- **RI-27** **A schema worker is never replaced from a tree that drifted.** A replacement worker re-reads
  `schema-worker.js` and z-schema from disk, so the pool asks first. The node's answer recomputes the digest over the
  same root, edition and `manifest_hash`, with no key set and no clock. A tree that drifted writes `release-drift {
  digest }`, stops the node, and no worker is spawned. The cost is one digest per replacement, on the event loop:
  9 to 18 ms on the teaching edition (part A's measure). A replacement follows a validation that overran its deadline,
  so it is paced by the deadline and the caller's rate limit. The cost grows with the tree, at about 0.35 GB/s measured
  here: a tree of 100 MB would block the event loop for some 300 ms per replacement. A re-check that cannot read the
  tree (a file made unreadable) is treated as drift and stops the node: it fails closed, and the row says drift.
  A drift found while the node is still starting, before its transport is held, refuses the start. *(Both found by the
  adversarial pass.)* Under `RELEASE_INTEGRITY=off` the worker is replaced unchecked. Red-proofs: "a replacement the hook refuses is never spawned; one it allows is" [release-pool-asks]; "the
  re-check that fails writes release-drift with the verified digest, closes the node, and spawns no worker; one that
  holds replaces the worker" [release-recheck-wired, release-drift-stops]; "recheck holds on the verified tree, and
  fails once a covered file changes" [release-recheck-compares]; "a re-check that fails before the transport is held
  refuses the start, and the node serves nothing" [release-drift-while-starting].
- **RI-28** **Refuse, never throw, and say it printably.** Every error of the check, whatever threw it, is a
  `ReleaseRefused` naming the step that failed, with the error's message as its detail. A raw `ENOTDIR` (a scope that is
  a file on the edition's resolve path) refuses start as `listing`. Every refusal's message, the tool's and the node's,
  carries each control and format character as a `\uXXXX` escape: a refusal names paths whose file names a tree-writer
  chose, and a name holding a newline or an escape sequence would forge a line, or drive the operator's terminal, on
  stderr. *(Found by the adversarial pass.)* Red-proofs: "a scope that is a file on the edition's resolve path (a raw
  ENOTDIR) refuses start by name" [release-refuse-never-throw]; "a release error's message carries every control and
  format character escaped, and a tree's link with a forged line in its name is refused printably"
  [release-messages-printable]; "a start refusal's detail is printable, the raw error of a failed step included"
  [release-refusal-printable].
- **RI-29** **The block is held to its shape before it is read.** At start the manifest is not yet parsed by its
  schema, so `verifyBuild` refuses a block that is not an object of exactly its six slots, each a string or null, as
  `malformed`; it never throws. Red-proof: "a missing block, or a slot that is not a string or null, is refused as
  malformed, never thrown" [release-block-shape].
- **RI-30** **The hardware signing path: `release payload` and `release attach`.**
  - `payload` writes the exact bytes a build signature covers (RI-11) for this tree, commit and kid, to a new file
    outside the root.
  - The key signs them wherever it is plugged in. The signature must be pure Ed25519 (RFC 8032) over those bytes: 64
    raw bytes.
  - `attach` takes the detached signature, rebuilds the payload from its own arguments, refuses any file that is not
    64 bytes, verifies it by the check a node runs, and only then writes the block (RI-16's atomic replace).
  - Nothing in the digest, the payload, `attach` or `verify` depends on which device signed. `sign` with a private key
    file stays, for tests and development.
  - Which signers produce a verifying signature: OpenSSL's `pkeyutl -sign -rawin`, proven in CI; a YubiKey PIV slot
    (firmware 5.7.4 or later, Ed25519) through `yubico-piv-tool -a sign -A ED25519`, which by its source signs the raw
    file with no hash or wrapping. That one is the operator's to confirm on the device, and `attach` is the
    confirmation. A FIDO2 `sk-ssh-ed25519` key and an OpenPGP card under `gpg` sign a structure that wraps the message,
    and never verify. The README has the setup.

  Red-proofs: "a signature made the documented way, openssl pkeyutl -sign -rawin over the payload, attaches and
  verifies" (no row: it is the honest case); "a signature by a key the kid does not name is refused, and nothing is
  written", "a wrapped signature is refused though it is 64 bytes by the same key: OpenSSH's SSHSIG signs its own
  structure, not the payload" and "a tree changed after the payload was written does not take the signature"
  [release-attach-verifies]; "the payload is written outside the root only, and never over an existing file"
  [release-payload-outside-root]. The length check is a layer over RI-11's signature form, and has no row
  (`test/deletion/exempt.json`).
- **RI-31** **Losing the signing key: the rotation path** (the gate's ruling of 2026-12-08).
  - The order is: enroll the new key's kid; re-sign the current release under it; deploy the new key set and the
    re-signed block; only then remove the lost kid. Removing it first makes every node that restarts refuse start
    until the re-signed release arrives.
  - A key stolen with its PIN: remove its kid at once. Nodes that restart refuse start until the re-signed release
    arrives. That is the safe failure.
  - A key-set change never stops a running node: the check runs at start only.
  - A backup signer is a later enrollment of one more public key, with no code change. A FIDO2-only device cannot be
    one.

  Red-proof: "a release signed under a removed kid refuses start; re-signed under the new kid it starts; a key set
  holding both accepts a block signed by either". It has no row of its own: its refusal is RI-12's unknown kid, whose
  row's stub falls back to another key, and the start is then refused by that key's window or signature.

- **RI-32** **What loads is what was hashed.** *(Found by the adversarial pass: the window between hashing a file and
  loading it is the whole of `prepare` and the edition's import, 25 to 245 ms under strace. A tree-writer swapped a
  handler in after the check and back after the load, 3 of 3. The health route, the re-check and the off-box
  comparison all then saw the signed bytes.)* So, once the check passes, the entry registers a synchronous load hook
  (`module.registerHooks`, in-process, no flag; "Stability: 1.2 - Release candidate" since Node 24.13.1).
  - Every `file:` module Node loads from then on must be a listed path under the root, spelled as Node's own module
    URLs spell it.
  - The bytes Node hands its evaluator must have the listed SHA-256. A load hook's source is what runs (measured: a
    hook's changed source runs for an ES module, a CommonJS module imported from one, and a nested `require`).
  - Anything else refuses start as `load-differs`, with its row: an unlisted path, one outside the root, a load
    without source, other bytes.
  - Synchronous hooks are not inherited by worker threads. So the schema worker is started from a bootstrap that
    registers the same hook, carried as the hook's own source text, before it imports its module. A worker module
    changed after the check fails to load, and RI-27's re-check then stops the node.
  - The edition's files are also held to the list the boundary's walk makes at start (node/RULES.md NODE-9). Before the
    edition is imported, every file of that list must be in this listing with the same bytes, or the start is refused
    as `edition-unlisted`, with its row (CSR-WO-3004 R3): the check and the walk read the tree at two moments.

  Red-proofs: "a module changed after the check and then imported is refused, and its code never runs"
  [release-loads-held, release-load-compares]; "a schema worker module changed after the check never runs in a
  worker" [release-worker-loads-held]; "a worker started from the verified tree answers; one whose module changed after
  the check never runs it" [release-load-compares]. Each signs a tree whose own entry rewrites a module after the check,
  deterministically, with no race to win. A load refused while the entry imports the rest of the core is recorded the
  same way. It has no deterministic red-proof: nothing runs between the check and that import but the verifier.

  **The re-test of RI-32 found two paths no load hook sees:** a native addon, which Node hands to `process.dlopen`,
  and the V8 compile cache. An outside racer got an addon into a verified node at a worker's spawn, 3 of 3. The
  architect's ruling on PR #142 closed the class at the loader's two doors, RI-33 to RI-35, rather than path by path.

- **RI-33** **Nothing outside the listing resolves: default-deny.** Beside RI-32's load hook, in the node and in its
  workers, a resolve hook refuses every resolution that does not land on a `node:` built-in or on a listed `file:`
  URL that is not a native addon. The refused cases are an unlisted file, a file outside the root, a `.node` file, any
  other scheme (`data:`, `http:`), and a listed file's URL with a search or a hash, which Node would evaluate as
  another module (found by the narrow pass; the architect's review of round two). A refusal is `resolve-refused`, with its row. Red-proofs: "a resolution is
  refused unless it lands on a node built-in or a listed file that is not a native addon" [release-resolve-listed,
  release-resolve-no-search];
  "a listed module moved aside for an addon of the same name, after the check, is never loaded: the worker's
  resolution is refused, and the drift stops the node".
  - That second red-proof is the re-test's demonstration, made deterministic in a real release tree. Its boundary is
    layered (RI-33, then RI-34's `--no-addons`, then RI-27's re-check), so no single layer's stub turns it red. Each
    layer has its own direct red-proof and row.
- **RI-34** **No native code.**
  - A release holds no `.node` file, in any case of the extension: the listing refuses one.
  - The schema workers run with `--no-addons`.
  - In the node's own thread, once the check passes, `process.dlopen` is replaced by a refusal (`native-code`).
  - **No OpenSSL configuration or engine setting** on a verified node: start refuses, by name, `--openssl-config`,
    `--openssl-shared-config` and `--openssl-legacy-provider` (on the command line or in `NODE_OPTIONS`; `node --help`
    on Node 24), and `OPENSSL_CONF`, `OPENSSL_MODULES` and `OPENSSL_ENGINES` in the environment. A provider an
    OpenSSL configuration names is loaded while the process initialises, before the entry runs (measured on Node
    24.21.0), so the refusal stops the node from serving on such a configuration. It does not unload code that has
    already run, like the module-loading flag refusal. The configuration is the operator's, outside the root.
  - **The host's own files.** Node and the dynamic loader also read system files before the entry on every start: the
    default OpenSSL configuration under `OPENSSLDIR`, and `/etc/ld.so.preload`. They are the host's, outside the
    release's reach and any refusal's, and kept by the host's own integrity.

  Red-proofs: "a native addon in a covered package is refused, in any case of its extension" [release-no-addons];
  "a schema worker runs with addons disabled: its dlopen refuses before it reads a file" [release-worker-no-addons];
  "once the check passes, the node's own dlopen refuses a native addon by name" [release-dlopen-refused]; "each
  OpenSSL setting Node honours refuses start by name, on the command line, in NODE_OPTIONS and in the environment"
  [release-openssl-refused].
- **RI-35** **No compile cache.** Start refuses, by name, when `NODE_COMPILE_CACHE` is set or the cache is enabled any
  other way (`module.getCompileCacheDir()`), alongside the module-loading flag refusal. A cached compilation would run
  in place of the source the hooks hold. Red-proof: "a start with the V8 compile cache on is refused by name, before
  the release check" [release-compile-cache-refused].

- **RI-36** **No inspector on a verified node.** An inspector on loopback lets any local process drive the node, not
  only the node's own user.
  - Start refuses every `--inspect*` and `--debug*` flag, on the command line or in `NODE_OPTIONS`, by name. For
    `--inspect-brk` and `--inspect-wait`, Node waits for a client before any refusal can run, so the refusal is a
    diagnostic for them too: the launcher is the boundary.
  - Before the check, the entry installs a `SIGUSR1` listener. Node then opens no inspector on the signal (measured on
    Node 24.21.0).
  - A signal in the moment before that listener is installed would still open one. So once the listener is in place,
    start refuses when an inspector is already open (`inspector.url()`), and the documented launcher carries
    `--disable-sigusr1`, which closes that moment.
  - Windows has no `SIGUSR1`. There an inspector can be opened only through the process-level debug API, by a process
    with rights over the node's own process, which is outside the threat model.
  - Under `RELEASE_INTEGRITY=off` a debugger stays the operator's choice, as CSR-WO-1007c ruled for development.

  Red-proofs: "every inspector flag refuses a verified start by name; under RELEASE_INTEGRITY=off the debugger stays
  the operator's choice" [release-inspector-refused]; "SIGUSR1 opens no inspector on a verified node"
  [release-sigusr1-listener]; "an inspector opened before the entry ran, as a SIGUSR1 in the start-up window would,
  refuses start by name" [release-inspector-open-refused].
- **RI-37** **Workers and child processes outside the pool: stated, with a tripwire.** A `Worker` started by listed
  code other than the pool would get none of the hooks and no `--no-addons`, and a child process gets no hook at all.
  - No shipped module does it. That is held by a CI tripwire over the modules the node loads at start: none but the
    pool, the check and the worker's own module names `worker_threads`, and none names `child_process` but the
    systemd binding (CSR-WO-3003 §1, the gate's G1), which spawns only `/usr/bin/systemctl` and `/usr/bin/journalctl`,
    checked root-owned at start and before every spawn (containment/RULES.md SYS-3): never node, so no hook is missed.
    The node's lockdown (`node/lockdown.ts`, CSR-WO-3004, node/RULES.md NODE-3) names both modules too, to freeze the
    `Worker` and `ChildProcess` prototypes; it starts neither, and the tripwire lists it beside them.
  - Wrapping `worker_threads.Worker` instead was not built. A faithful wrap would have to rewrite `workerData` and
    `eval` for workers that no shipped code starts, and a child process cannot be held in-process at all.

  Red-proof: "no module the node loads at start but the pool, the check and the worker's own module names
  worker_threads, and none names child_process", and its rows plant each [release-tripwire-worker,
  release-tripwire-child-process].

- **RI-38** **The launcher's diagnostics** (the limits: the launcher is the boundary). A verified start also refuses, by
  name:
  - the dynamic loader's variables `LD_PRELOAD`, `LD_AUDIT`, `LD_LIBRARY_PATH`, `DYLD_INSERT_LIBRARIES` and
    `DYLD_LIBRARY_PATH`;
  - Node's diagnostic outputs: `NODE_V8_COVERAGE`, and the flags for CPU and heap profiles, `--prof`, reports, trace
    events, heap snapshots, `--diagnostic-dir` and `--redirect-warnings`.

  Every check reads one frozen copy of the environment. On Windows, whose environment names are case-insensitive, that
  copy upper-cases every name, so `node_options` or `openssl_conf` is read as what it is. An environment block can
  hold two names that are one name on Windows, and the copy would keep one where Node keeps the other, so a verified
  start there refuses the pair, naming both. That refusal comes after the module-loading, compile-cache, inspector and
  OpenSSL checks, which read the copy as it is; a start with a collision is refused either way. Each of these catches an honest mistake in a launcher. None defends
  against whoever controls it, and the variables and flags not named here are the launcher's to leave unset.

  Red-proofs: "each dynamic-loader variable refuses a verified start by name" [release-loader-environment-refused];
  "each diagnostic output refuses a verified start by name: coverage, profiles, reports, trace events, heap snapshots,
  redirected warnings" [release-diagnostic-outputs-refused]; "the frozen copy upper-cases every name on Windows, so a
  check reads node_options as NODE_OPTIONS; elsewhere names keep their case" [release-windows-env-names]; "two names
  that differ only in case are found on Windows, never elsewhere, and refuse a verified start there by name"
  [release-windows-env-collisions].
- **RI-39** **The mount-layout tripwire** (the limits: the host's mount layout). Linux only. At start, once the root is
  walked and before any operator path is trusted (the key set, the store's files), the node reads `/proc/self/mountinfo`
  and refuses as `mount-inside-root`, naming each mount, when one shows part of the release root anywhere but at its
  own path:
  - a mount of the root's own file system whose root field lies within the root, or holds it, and does not show it at
    the root's own path: a bind of the root, or of a directory or file inside it, elsewhere, or a second mount of the
    root's file system;
  - a mount whose source lies inside the root, such as a loop image;
  - an overlay whose lower, upper or work directory lies inside the root: each of `lowerdir`'s colon-separated list,
    and each `lowerdir+` and `datadir+` layer.

  The root's own mount, a read-only bind at its own path as the sample unit's `ReadOnlyPaths=` makes it, is allowed, and
  so is a bind of a directory inside it at its own path. Sources and overlay layers are tested by the check's own
  containment, by path and by identity (RI-15). Escapes (`\040` and the rest) are decoded. In `lowerdir`, a `\:`
  (printed `\134:`) is a colon in a name. Where there is no `/proc/self/mountinfo` (Windows, macOS), the tripwire is
  skipped. The refusal carries the root's containment, so its row follows RI-23's `recordRefusal`: durable when the
  store's files lie outside the root (and the store is not seam-only), on stderr otherwise. The tripwire is a diagnostic
  for an honest mistake in the host's layout, not a defence against whoever controls the host. It reads the mounts
  once, at start. Measured on the build host, over its 38 mounts, it took 0.1 to 1.1 ms.

  Red-proofs, each over fixture mountinfo text: "a bind of a directory inside the root, or of the root itself,
  elsewhere is found by the mount's root field" and "a second mount of the root's own file system shows the root again,
  and is found" [release-mount-root-field]; "a mount whose source lies inside the root is found" [release-mount-source];
  "an overlay whose lower directories, upper directory or work directory lie inside the root is found, each layer
  named" [release-mount-overlay-layers]; "escaped characters are decoded, in the mount's fields and in an overlay's
  layers" [release-mount-escapes]; "a colon escaped in a lower directory's name is part of the name, not a separator"
  [release-mount-lowerdir-colon]; "the root's own mount is allowed, as the sample unit's read-only path makes it, and so
  is every mount that reaches nothing inside the root" [release-mount-own-allowed]; and, through `checkRelease` with an
  injected mountinfo, "a start whose mountinfo shows the root mounted again is refused by name, knowing the root, and is skipped
  where there is no mountinfo" [release-mount-tripwire-at-start].

- **RI-40** **Installing runs no install-time code** (CSR-WO-3004 R4; FEEDBACK F29). Every install and pack command
  the repository documents (the recipe above, CI's, the contributor's, the development harness's, the editions') carries
  `--ignore-scripts` on its own command line, so a copy keeps it whatever the directory's `.npmrc` or the environment
  says: a command-line setting wins over both (measured, npm 11.19.0). The repository's `.npmrc` sets it as well.
  Nothing the node needs runs at install: no package of the repository's installed trees, the core's and the teaching
  edition's dependencies among them, declares an install script or ships a native build file (measured: none of 243
  packages, and none of the development harness's 61), and the suite and the recipe's node start run on trees installed
  with scripts disabled, on both CI legs. The supply boundary refuses an edition that would bring install-time code
  or take the place of a package of the core's tree (its rule (g), allowlists over an edition's `package.json` and the
  entries at its root), so an operator who installs an edition's checked tarball by a command of their
  own is told before installing it. The boundary reads the package it is given; installed by name from a registry,
  npm would follow the registry's copy of the package's fields, which the boundary never reads (FEEDBACK F34). R5 closes
  that by where installs come from, not by another rule over package fields: RI-41 to RI-43.
  - Red-proofs (`test/boundary/install-time.test.ts`): "every install and pack command the repository documents carries
    --ignore-scripts on its own command line"; "installed by the README's own install command, none of what it brings
    runs"; "red-proof: installed by the same command with scripts left on, every route runs, so the boundary's refusal
    is needed"; "the supply boundary refuses the edition before it is installed, naming each field that brings a
    package"; "every install the repository documents is the repository's own toolchain install or the bundle's
    documented install: none installs a node any other way (RI-42)".

- **RI-41** **One checked bundle is the only install source** (CSR-WO-3004 R5; FEEDBACK F34, F39). A bundle is a
  directory: `package.json`, whose dependencies are exactly the core and the edition, each a tarball of the bundle;
  `package-lock.json`, which pins every package of the tree by version and integrity, each `resolved` to its tarball in
  `tarballs/`; the tarballs; and `clearseal-bundle.json`, its manifest. The manifest names the edition, hashes the
  `package.json` and the lockfile, lists each package (path, name, version, integrity, tarball), and lists the
  documented install file by file (path, size, SHA-256, as RI-1 to RI-9 list a tree).
  - **Built** by `npm run release -- bundle`, from this repository: it packs the core and the edition with scripts
    disabled, takes each package of the core's tree as this repository's lockfile pins it (refusing a tarball whose
    SHA-512 is not the pin, and an edition by a name of that tree), installs the result as documented in scratch, and
    refuses unless that install holds exactly the packages it pins.
  - **Checked** by the supply boundary as a whole (`npm run boundary -- <bundle>`, rule (j)). It refuses:
    - a package the repository's lockfile does not pin, at any lockfile path, nested or not; a pin moved or missing;
    - a tarball whose bytes are not its integrity; an entry of the directory that is not a bundle's;
    - a lockfile entry's field outside an allowlist (version, resolved, integrity, license, the dependency maps,
      engines, bin), so no entry links, chooses by platform, or marks install scripts;
    - a `package.json` that names anything but the core and the edition, or a manifest that does not hash its files;
    - a core that is not this repository's, as packed here;
    - an edition named as a package of the core's tree, whose place it would take.

    Then it installs the bundle as documented, in scratch, and refuses unless the install's listing is the manifest's,
    the edition passes its rules (a) to (i), no package of the tree declares install-time code (rule (g)'s
    allowlist, now over every package), and every package's `package.json` names the package its path installs (npm
    installs a tarball at the path its lockfile names, whatever name the tarball gives itself).

    **The check runs no code it has not cleared** (rule (k); CSR-WO-3004 R8-1, R8-3). The core's bytes are judged
    first, and no code of the edition runs while any finding stands, of any rule. Only then does the export check run
    the edition, from that scratch install and never from the repository, as a node would: in a child that locks
    itself down and imports it through the core's one import (node/RULES.md NODE-9, NODE-10), with none of the
    operator's variables, an empty working directory of its own outside any checkout, no grant to write (Node's
    permission model), and a time limit, at which an edition still running is refused. Before R8 the export check ran
    an edition with a finding, unlocked, as the operator, in the repository. Since R9 that child is the core's one
    loader for every purpose but the node's own (`node/edition-loader.ts`, node/RULES.md NODE-12), and pin goes
    through it too. Since R10 that loader runs rules (a) to (i) itself, on the copy it will load, and holds its child
    to the files they read, by digest: the export check is the loader, and no caller can run the child on an edition
    the rules refuse.
    - Red-proofs (`test/boundary/supply-boundary.test.ts`): "red-proof R8-1: an edition that writes a file at import is
      refused by its static findings, and none of its code runs"; "red-proof R10 (F79): the export check alone is the core's
      loader, which checks first: the same edition is refused by its static findings, and none of its code runs"; "R8-1: an edition with only an export-level finding runs in the child locked down: it is refused for its
      export, and its import saw frozen built-ins"; "R8-1: the child holds none of the caller's variables, runs in its
      own empty working directory outside any checkout, and cannot write; a report that says otherwise is refused";
      "R8-1: the export check runs in no checkout: a temporary directory inside one is refused, and the check runs
      nothing there"; "red-proof R8-3: an edition that keeps a timer running from its import is refused at the time limit,
      not waited on"; (`test/node/network-globals.test.ts`) "the boundary names each network global in the heritage
      clause, and the bundle's check refuses the bundle without running any of its code".
    - **Limits.** On Windows the platform's process launcher adds the few variables a Windows process needs (its
      system and user directories, `PATH`, `TEMP`) to the child's empty environment; those names, and only those, are
      allowed there. Since R9 (FEEDBACK RT8-3) the child's read grant is its scratch install alone: the core, its tree,
      the edition and itself, so it reads no other process's state (`/proc/<parent>/environ`) or any file outside, except
      through a link the edition ships, which the permission model follows (FEEDBACK F79, open; this check's edition has
      passed the static rules first).
      Node 24's permission model does not limit the network (node/RULES.md NODE-12's limits). The copy is taken after the
      static rules read the edition's directory; a process of the operator's own that rewrites that directory between
      the two is outside what the check defends against.
  - Red-proofs (`test/boundary/bundle.test.ts`): "the teaching edition's bundle passes"; "a package the repository's
    lockfile does not pin is refused, wherever it installs, and so is one that declares an install script"; "a pin
    moved or missing is refused"; "a tarball whose bytes are not its integrity, and an entry of the directory that is
    not the bundle's, are refused"; "a lockfile entry's field by which npm would link, choose by platform or run
    install scripts is refused"; "a manifest whose listing is not the documented install's is refused"; "package.json
    naming a third package, and a manifest that does not hash its files, are refused"; "a core that is not this
    repository's, as packed here, is refused"; "an edition named as a package of the core's tree is refused by the
    bundle tool"; "a hand-written bundle whose edition takes the place of a package of the core's tree, its tarball
    named otherwise, is refused by both of its names (RI-41)"; "the bundle tool refuses a tarball of the core's tree whose bytes are not the repository lockfile's
    pin"; "npm's clean install of the teaching bundle with scripts left on runs none; a bundle that marks an install
    script runs it (the red-proof)".

- **RI-42** **The documented install is offline, from the lockfile, with scripts disabled.** Copy the bundle's
  `package.json`, `package-lock.json` and `tarballs/` into an empty directory and run
  `npm ci --offline --omit=dev --no-bin-links --ignore-scripts --no-update-notifier` there, then remove
  `node_modules/.package-lock.json`. Nothing is resolved: every lockfile entry is a tarball of the bundle with its
  integrity, and npm refuses one of other bytes (measured: `EINTEGRITY`). Nothing asks the network: measured with
  every connect and lookup of npm's process refused and logged, and a registry named by the root's `.npmrc` and by the
  environment, which saw no request. `--no-update-notifier` is needed: npm's check for a newer npm asks the registry
  even offline (measured, npm 11.19.0). Every flag is on the command line, which wins over the same setting in any
  `.npmrc` and the environment. A setting the command line does not give can still change what npm installs (one
  that omits a kind of package, measured); start then refuses the tree as `bundle-differs` (FEEDBACK F48). CI runs it
  on Linux in a network namespace with no route out.
  - Red-proofs (`test/node/bundle.test.ts`): "with the network off for npm and a registry named in the root's .npmrc,
    it installs and starts, the check off and on; an install by name in the same setup asks the network at once (its
    red-proof)"; "an edition in a folder of its own, or behind a link, is bundled from there, installed as documented
    with the network off, and starts; linked into an install, it is refused, the check off and on".

- **RI-43** **Start checks the installed tree against its bundle, with the release check on and off.**
  `CLEARSEAL_BUNDLE` names the bundle's manifest: an absolute path outside the root, read as a regular file with no
  link on its path. It is required for an installed core (`<root>/node_modules/@clearseal/core`), whatever
  `RELEASE_INTEGRITY` says. Before the lockdown, the tree as Node loads it (RI-1 to RI-9) must be the manifest's: the
  same edition, the same packages, and the same files with the same bytes. Otherwise start is refused
  (`bundle-differs`), naming up to five differences: a package or file missing, extra, or of other bytes.
  - With the check on, this runs after the signature, so a tampered release is refused as `digest-differs` first.
  - With it off, the load hook then holds every later load to the listing (RI-32), as on a release.
  - The anchor is a file npm never writes. An install by name rewrites the root's `package.json` and lockfile, never
    the operator's manifest outside the root.
  - Red-proofs (`test/node/bundle.test.ts`): "F34: a registry whose copy of the edition's fields brings another
    package; the bundle's package.json and lockfile put back in the root after"; "F39: an honest registry where an
    in-range release of a package of the core's tree brings another"; "after the documented install, a package
    swapped, added or removed is refused at start"; "an installed core with no bundle named refuses start"; "the
    bundle's manifest inside the root, or not a bundle's, refuses start". Also (`test/node/release-start.test.ts`):
    "with the release check off, a module changed after the bundle's check and then imported is refused, and its code
    never runs (RI-43)".

- **RI-44** **The source tree is the one development tree.** A core that runs from this repository's own workspace
  (`<repository>/packages/core`, no `node_modules` on its path, under the workspace root's `package.json`) has no
  install and so no bundle. With the check off it starts in development mode, and its row is
  `development-mode {"tree":"workspace","start":"entry"}` (RI-47).
  A bundle named for it refuses start. A core anywhere else outside `<root>/node_modules/@clearseal/core` is refused as
  `not-a-release`, with the check off too: linked from a folder, copied out of a workspace, or the repository installed
  as a package. The workspace is recognised by its root's `package.json` (its name and its `workspaces`), which any
  copy of the whole workspace carries too: such a copy is a development tree, held to the lockfile it carries
  (RI-45), which its own writer wrote. A copy started with the check off is therefore not held to the repository: a
  stated limit of development mode (RI-47; FEEDBACK F42).
  - Red-proofs (`test/node/bundle.test.ts`): "the source tree is a development tree: it starts with no bundle, and its
    row says so; a bundle named for it refuses start"; "a core outside an install and outside the repository's
    workspace is no development tree: linked from a folder, copied elsewhere, or the repository installed as a
    package, each refuses start with the check off, an unchecked package beside it".

- **RI-45** **A development tree is its lockfile's.** When the core runs from the workspace (RI-44), start holds what
  is installed there to the repository's `package-lock.json` before anything of the core's tree loads. A development
  tree starts only with the check off, so this runs with it off:
  - each pinned package sits at its path, at its version, with exactly the regular files of its pinned tarball and
    their bytes; an optional package may be absent;
  - every workspace link (`link: true`) leads to its workspace;
  - no package the lockfile does not pin sits in a workspace's or a pinned package's `node_modules`, or at the top
    under a name a lockfile entry declares. A package at the top by a name nothing declares (an edition being
    developed, a test's fixture) is no pinned package's dependency: the top is read by the declared names only.

  Otherwise start is refused as `dev-tree-differs`, naming up to five differences.
  - The pinned tarball is read from npm's default cache, where the repository's install (`npm ci --ignore-scripts`)
    left it, by its integrity, and used only once its SHA-512 is the pin: the cache is trusted for nothing. A cache
    that lacks it refuses start, and the message names the fix (that install).
  - It is a drift diagnostic of development mode, not a boundary (RI-47), with these limits stated:
    - The lockfile RI-45 reads is the started tree's own, so it holds the install to the tree's own lockfile: a
      package swapped, added, removed or drifted after that install. It does not anchor the lockfile: a copy of the
      workspace carries its own, and its writer also writes the core's source there (FEEDBACK F42).
    - RI-45 reads the places this section names. Node's resolver searches more places than those, and code
      installed there runs unchecked with the check off (FEEDBACK F52).
    - No load hook holds a development tree's later loads: its source is not listed, and the check is at start only,
      so a schema worker replaced after start loads the tree again unchecked (FEEDBACK F54).
  - Measured on this repository (219 pinned packages, 13 MB of tarballs): about a quarter of a second per start, warm.
    No result is cached: a cache key the tree's writer could not forge would cost the same reads.
  - Red-proofs (`test/release/tree-check.test.ts`): "a pinned package's file of other bytes, a file the tarball does
    not hold, or one missing, is refused"; "a pinned package of another version, or not installed, is refused; an
    optional one may be absent"; "a workspace link that does not lead to its workspace is refused"; "a package the
    lockfile does not pin, nested in a pinned package or a workspace, or at the top by a name a pinned package
    declares, is refused"; "a pinned tarball npm's cache does not hold, or holds with other bytes, refuses the tree and
    names the fix". Through the entry (`test/node/bundle.test.ts`): "F42: a workspace copy with a package unlike its
    lockfile's is refused at start, and its code never runs; the honest copy starts as a development tree".

- **RI-46** **The edition sits at its own name's place, and no package of the core's tree is it.** Before the edition
  is admitted, and before the core's tree is loaded, with the release check on and off, in an install and in a
  development tree:
  - the edition resolves from the core to `<root>/node_modules/<name>`, and that directory's `package.json` names it;
  - the edition's name is neither borne nor declared by any package of the core's tree. The tree is the core and every
    package its `dependencies`, `optionalDependencies` and `peerDependencies` lead to, as Node resolves each from the
    package that declares it.

  It is read from the installed `package.json` files, apart from the supply boundary's rule (j). In a development tree
  it is a drift diagnostic, with RI-45's model of where Node resolves and its limits (RI-47; FEEDBACK F52). It holds
  the edition's place and name, not the bytes of the core's tree: an installed tree is held to the operator's manifest, which carries
  no mark that rule (j) passed it (the limits; FEEDBACK F50). Otherwise start is refused as `edition-place`.
  - Red-proofs (`test/release/tree-check.test.ts`): "an edition that resolves from the core to another place than its
    own name's is refused"; "an edition whose package.json names another package than its place installs is
    refused"; "a package of the core's tree that declares the edition's name is refused"; "a package of the core's tree
    that bears the edition's name is refused"; "an edition that is the core, or a package of its tree, is refused".
    Through the entry (`test/node/bundle.test.ts`): "F43: a hand-written bundle whose edition takes the place of a
    package of the core's tree is refused at start, the check off and on, by its name and by the package that depends
    on it; the edition's code never runs"; "in the source tree too, an edition named as a package of the core's tree
    is refused at start, and an edition that is the core".

- **RI-47** **Development mode is explicit and loud, and it is no boundary** (CSR-WO-3004 R7; FEEDBACK F42, F47,
  F52). Development mode is any start with the release check off.
  - **It takes two settings.** `RELEASE_INTEGRITY=off` and `CLEARSEAL_DEVELOPMENT=unsigned-tree`, read by the one
    reader (RI-20) into the frozen copy, for the entry and for a start in this process through `captureSettings`. The check off without
    the setting refuses start, naming the setting and the release recipe; the setting with the check on refuses
    start; any other value of it refuses start. The name carries the core's own prefix, which no other tool sets, and
    the value names what it admits, so `NODE_ENV=development`, or a word such as `1` or `true` in a template, never
    turns it on. The repository's scripts and tests that start a node set both by name; none relies on a default.
  - **The documented release setup refuses it.** Neither the release recipe nor the sample unit, nor the start line
    they document, sets it; start refuses it:
    - with the check on, which the sample unit's key set and bundle mean;
    - with a key set named (RI-20);
    - when the manifest's `build` block carries a signature: a signed manifest is a release's, which starts verified
      (the repository's own manifest has an empty block);
    - on Linux, when the node is a systemd unit's main process (`SYSTEMD_EXEC_PID`, set by systemd 248 and later, is
      its own process id), as the sample unit's `ExecStart` runs it.

    Each is a diagnostic of an honest mistake, as RI-34 to RI-39 are, not a defence against the launcher. What
    cannot be told apart is a launcher that drops the key set, names an unsigned manifest and sets both settings, and
    then runs node under a process of its own, or overrides or unsets the marker in the unit's own environment, or
    runs under a systemd older than 248, which sets no marker (FEEDBACK F63). `INVOCATION_ID` and `JOURNAL_STREAM` are no marker: measured on the build
    host, an ordinary shell under a user session carries both, so they would refuse this repository's own runs.
  - **Every channel says so, at every start, before the first call.**
    - The row `development-mode { tree, start }`: `tree` is where the core lies (`install`, `workspace` or `other`),
      `start` how it was started (`entry`, or `in-process` for `startNodeFromEnv` and a hand-built start); never a
      path. With an audit store, a checkpoint signs it at once, so it cannot be cut from the log unnoticed (AU-12).
      Under `AUDIT_STORE=seam-only` it is a stderr line.
    - One plain line on stderr: `clearseal-node: DEVELOPMENT MODE: the release check is off ...`.
    - `/health`'s `mode`: `development`, or `release` on a verified node. A monitor alerts on any `mode` but
      `release`, its absence included, and on a start whose log has no `release-verified` row.
    - These hold for the entry and for a start through `prepare`. A caller in the node's own process that builds its
      own settings, or hands `startNode` an object `prepare` did not make, is code already inside the node (RI-20): it
      can skip or forge the row, the line and the health field (FEEDBACK F61, F62). The line names the two settings
      as fixed text.
  - **A start in this process runs no tree check.** Its row says `in-process`, with the place of the core it runs; an
    installed core started that way is refused, since only the entry holds an install to its bundle (RI-43; FEEDBACK
    F47). Both are what `prepare`'s caller declares: a caller that passes the entry's own label is code inside the
    node (RI-20), so on that path the label and the refusal are diagnostics (FEEDBACK F60).
  - **It is no security boundary.** With the check off, the tree has no anchor of its own: a writer of its packages
    also writes its lockfile and each file a check there reads, and only the release signature lies past that
    writer's reach, which this mode turns off. In this mode the trust anchor is whoever launches the node and writes
    its tree (the gate's ruling of 2026-12-09, applied by its ruling on R6). RI-44 to RI-46 are drift diagnostics of
    the mode, and their limits are stated, not open: a workspace copy is held to its own lockfile (F42); Node resolves
    from places RI-45 and RI-46 do not read (F52); a replaced schema worker is unchecked (F54).

  Red-proofs (`test/node/release-start.test.ts`): "RELEASE_INTEGRITY=off without CLEARSEAL_DEVELOPMENT=unsigned-tree
  refuses start, naming the setting and the release recipe; any other value refuses" [development-flag-required,
  development-flag-value]; "the development setting is refused with the release check on, where the node is a
  systemd unit's main process, and with a signed manifest" [development-flag-on-refused,
  development-flag-unit-refused, development-flag-signed-refused]; "RELEASE_INTEGRITY=off starts an unsigned tree in
  development mode: its row, signed by a checkpoint before the first call, one warning line on stderr, and /health's
  mode says development (RI-47)" [development-mode-row, development-mode-checkpoint, development-mode-warning,
  development-mode-health]; "an honest signed tree starts: its release-verified row and /health name the digest and
  the commit, and no key", whose mode is `release` [development-mode-health]; "F47: a start in this process names
  where its core lies, and an installed core starts only by its entry" [development-mode-in-process,
  development-installed-in-process].

## The limits, stated

- **Two trust anchors outside the node.** No in-process check can attest to code that ran before it, or to a verifier
  that was rewritten. Two things outside the node answer those, and the reference documents both.
  - **The launcher is the boundary for what runs before the entry** (the gate's ruling of 2026-12-09: whoever controls
    the node's environment and launch flags controls its launcher, outside what the in-process check can promise). The node's environment, its launch flags and the unit or script that starts it are a trust anchor,
    like the verifier itself. Code that runs before the entry can undo what the entry inspects:
    - a preload in `NODE_OPTIONS`;
    - an inspector client;
    - an OpenSSL provider;
    - a library the dynamic loader injects.

    So the start-time refusals of module-loading flags (CSR-WO-1007c), OpenSSL settings (RI-34), inspector flags
    (RI-36), the compile cache (RI-35), the loader's variables and diagnostic outputs (RI-38) and the mount-layout
    tripwire (RI-39) are **diagnostics that
    catch an honest mistake**. They are not a guarantee against whoever controls the environment. What stops that
    person is a hardened launcher: a fixed environment, fixed flags, `--disable-sigusr1`, the launcher file outside the
    root and writable only by the operator (README, *Deploy on a read-only root*).
  - **The deploy loop recomputes the digest off-box.** A rewritten verifier reports whatever digest it likes on
    `/health`, whether the root is read-only or not. The only answer to it is `npm run release -- verify` (or `digest`)
    run off-box by the deploy loop, over the deployed tree, and compared with the release. `/health`'s digest is a
    convenience for spotting drift, never evidence against the verifier.
- **The boundary at run time: a read-only root.** Self-attestation checks a tree at rest, at start, and holds every
  module the node loads to the bytes it hashed (RI-32 to RI-35). It does not keep a tree-writer out while the node runs.
  A read-only root does: a read-only bind mount, or an image layer. It is the documented deployment. A bind mount of the
  root, of a directory inside it or of a file inside it gives a second name for it, and every inside-root test
  recognises it by identity, except on a file system that reports no inodes (RI-15, RI-23).
- **The host's mount layout belongs to the launcher and host trust anchor** (the gate's ruling of 2026-12-09). No part
  of the release root may be mounted, overlaid or exposed anywhere else, and every operator file sits on a plain path
  outside the root. The node's identity check catches a bind mount of the root, of a directory or of a file inside it,
  and a hard link. **It does not claim overlays, FUSE or other stacked mounts:** they are the host's to keep out, like
  the launcher's environment. On Linux the RI-39 tripwire refuses at start the layouts it can read in
  `/proc/self/mountinfo`. It is a diagnostic: a mount made after start, one in another mount namespace, or a FUSE file
  system that serves the root's files under another source is outside it.
- **Development mode with `AUDIT_STORE=seam-only`** leaves its rows on stderr only, so only `/health`'s `mode`
  reveals such a start durably (RI-47). The combination is not refused: it is how the tests and the
  teaching edition run a development tree.
- **Node's own diagnostic outputs** write where the launcher points them, including its working directory. A verified
  start refuses the ones named in RI-38. "A refused start never writes into the root" (RI-23) covers the audit store's
  files; keeping every other output, a core dump say, out of the root is the launcher's (its working directory
  outside the root).
- **Still open under a writable root, each with its worst case** (accepted as stated limits by the architect's ruling on
  PR #142):
  - **Resolution metadata.** A `package.json` swapped in the window and back can steer a specifier to another *listed*
    file (`exports`, `imports`, `main`), or change how a listed file is read (`type`). Unlisted code never runs
    (RI-33). Worst case, measured by the re-test: a legacy `main` in safe-regex2 that points into validator turns
    z-schema's ReDoS guard off. Every schema is signed, so the worst it buys is a start-time denial of service.
  - **The core's two `fs` data reads:** the manifest's schema and the core's own `package.json` (its version). The
    manifest they judge is the operator's, already verified by its signature. Worst case: a manifest check skipped on
    a signed manifest, or a wrong version on the health route.
  - **`node:sqlite`'s extension loader** loads native code past `dlopen` and `--no-addons`, and
    `process.getBuiltinModule` reaches built-ins without either hook. Only listed code can make that call, and none
    imports `node:sqlite`. A dependency that did would reopen RI-34, so the digest's review of a new dependency
    includes it. *(Found by the narrow pass.)*
  - **A worker re-reading metadata at spawn.** Each schema worker re-reads the `package.json` files on its graph, so
    the metadata window reopens at every replacement, under RI-27's re-check. Worst case: as for resolution metadata.
- **What is outside the root is outside the digest.** That covers:
  - the command that starts the node (a service unit, a script);
  - `NODE_OPTIONS` and the command line: module-loading flags are refused at start (CSR-WO-1007c), and the rest
    (`--conditions`) cannot reach outside the listing, since a release holds no link and every
    `exports` target is listed (RI-8, RI-9); links preserved are refused at start on every node (node/RULES.md NODE-9);
  - `NODE_PATH` and Node's global folders, consulted only after the walk fails;
  - `npm start` and `npx`, which read the root's `package.json` and `.npmrc`. The documented launcher is
    `node <root>/node_modules/@clearseal/core/dist/node/cli.js`, by its absolute path, which reads neither.
- **A substituted core is not caught by the core.** Every start check runs in the core's own code, so a core
  replaced at install runs the replacement's entry, which checks nothing. Two things outside the node answer it: the
  documented install, offline from a checked bundle (npm refuses a tarball of other bytes, RI-42), and the deploy
  loop's off-box digest (above).
- **The bundle's manifest is not signed whole.** On a release its file listing is signed by agreement: start refuses a
  tree whose signed listing is not the bundle's (RI-43). Its tarball pins are checked by the supply boundary, against
  the repository's lockfile at the release's commit (RI-41), not by the release signature.
- **Start holds the tree to the bundle, not to the boundary's verdict.** Start compares the installed tree with the
  operator's manifest, which carries no mark that rule (j) passed it; a bundle the boundary never checked, or one
  written by hand, starts if the tree is its own. Running the boundary on a bundle before installing it is the
  operator's step (the recipe's step 2), as RI-23 makes the manifest's place the operator's (FEEDBACK F50).
- **Verify as the node's own user.** RI-7 reads no permissions, so a verifier more privileged than the node could read a
  copy the node cannot. The check runs in the node's process, as its user, so the files it hashes are the ones the
  node can load.
- **No freshness: rollback is the deploy loop's.** An older release signed under a still-valid key verifies. What
  catches it is the deploy loop recomputing the digest off-box over the deployed tree and comparing it with the
  release it expects.
- **A key set with a second name outside the root.** `sign` refuses a private key with more than one name. A key set
  hard-linked inside the root is refused by identity (RI-15). One with a second name elsewhere outside the root is not
  refused: making that link needs write access to the key set, which already lets a writer edit it.
- **`--commit` is asserted, not checked.** The deploy loop compares the commit on the health route with its checkout.
- **An empty directory is not listed.** One planted on a walk can only make a load fail. It cannot change what loads.
- **On a case-insensitive macOS volume,** the key-inside-root and manifest-in-set checks compare paths
  case-sensitively. macOS is not a CI platform, and this is not tested.
