# FEEDBACK: CSR-WO-2019 part A (a canonical distribution digest, the `build` block signed, a release sign and verify tool)

Branch `wo/CSR-WO-2019a`, cut from `main` at `472c09d` (#137 merged; #136, `-2018`, parked and not merged, not
touched). Measured on Node v24.21.0 on the build host (Linux, x86_64), 2026-12-08, and on the CI matrix (ubuntu and
windows) where named. Every commit's author and committer is the project bot's noreply address.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## Flag-and-stop: §4 condition 3, links in the tree — **ruled: option 1, no links in a release** (§9)

**The question.** Links in a release tree have now produced three rounds of escapes, in one rule family. Each round
was demonstrated and each fix held against its own round, but a third independent attack (at `e531602`) found two
more. That is non-convergence, so the builder stopped patching. **Should a release tree hold links at all, and if
it may, which resolution rule does the architect want?**

**What was measured** (reproduced by the builder from the subagent's script, Node v24.21.0, Linux):
- **E1, the launcher.**
  - Setup: npm's own link `.bin/clearseal-node -> ../@clearseal/core/dist/node/cli.js`.
  - Attack: rewrite its text to `../../e/../node_modules/@clearseal/core/dist/node/cli.js`, with `e -> a/b` an
    unlisted link at the root, and a script at the unlisted `a/node_modules/@clearseal/core/dist/node/cli.js`.
  - Result: the digest is identical (`33d21de98b36cad9…`), and exec'ing the launcher ran the attacker's script.
  - Why: Node's `fs.realpathSync`, which the lister uses, collapses `e/..` lexically. The kernel follows `e`
    first. The via-walk reads the same collapsed path, so it never meets `e`.
  - `node <launcher>` still ran the clean file, because Node uses its own realpath for the main module.
- **E2, a slot link** (subagent's run, same root cause): `node_modules/alias` with the text
  `../e/../node_modules/dep` lists exactly like `-> dep`. Node reads the package's `package.json` through the
  physical path and loaded an unlisted `a/evil.js`.
- **A gap in RI-9's new entry rule** (low): `main: null`, `false` or an array, or `exports: null`, pass the check.
  Node ignores them and falls back to the root `index.js`. This matters only for a signed tree that already fails to
  load.

**The three rounds** (§5): `.bin` and slot links not listed (F1, F2); a link skipped by `existsSync` and resolvable
by working directory (the re-test); now a lexical and physical mismatch in a link's own text.

**Options**, none built at the head:
1. **No links in a release (recommended).**
   - A release is a production install with `npm ci --omit=dev --no-bin-links`. Registry packages carry no links,
     so the tree then holds none.
   - The listing refuses any link anywhere under the root.
   - The node is started as `node <root>/node_modules/@clearseal/core/dist/node/cli.js`, by the operator's unit,
     outside the tree.
   - It also settles D7: with no `.bin`, the only per-platform difference left is npm's hidden lockfile, which the
     same recipe removes or the rule refuses.
   - Cost: workspace (development) trees cannot be listed, only production installs; the large-tree budget is then
     measured on a copied production tree.
2. **Physical resolution.**
   - Refuse a link text with `..` after any non-`..` segment.
   - Require `realpathSync.native` to equal `realpathSync` for every link.
   - Keep the via-walk.
   - Narrower, but it is the fourth rule in the same family, built after three rounds, with no proof that a fourth
     round would not find another resolution quirk (Windows junction text forms were reasoned about, not run).
3. **List each link's text as well as its target.** Simple, but a correct text-plus-target can still name a
   physical path that differs from the lexical one, unless 2 is also applied.

The architect's call, with the WO's §5 key-custody and §0 questions. Until it is ruled, everything else in part A is
built and green (§7). The rows for links (RI-8) test the three rounds' cases and not E1 and E2.

## 0. The covered file set, its listing rule, and its measured cost (written first)

The rules are `packages/core/src/release/RULES.md` (RI-n); the code is `packages/core/src/release/digest.ts`.

> **Amended after the adversarial pass (§5), at `63534ee`.** This section was written first and is kept as written;
> four rules in it changed, because the covered-set pass ran other code under an unchanged digest twice:
> - **npm's own entries are covered, not excluded** (RI-8). The excluded row for `.bin` and `.package-lock.json`
>   below no longer holds. `.bin/clearseal-node` is how the node is started, and a launcher repointed at a shadow
>   copy elsewhere in the root ran it (F1).
> - **Links in a searched `node_modules` are listed with their targets** (RI-8). A slot pointed at another covered
>   package added nothing to the listing, and disabled z-schema's ReDoS guard (F2). A link whose target is outside
>   the root, or is not a covered package or a listed file, is refused.
> - **A `files` entry is one segment**, and `imports` targets are checked with the rest (RI-9; F3, F4).
> - **The edition's name is in the digested object** (RI-1), and the case fold is upper as well as lower (RI-5).
>
> The digested object is now `{ version: 1, edition, manifest_hash, files }`, and an entry is
> `{ path, mode: "regular", size, sha256 }` or `{ path, mode: "link", target }`.

**What is covered.** The distribution root is the directory whose `node_modules` holds `@clearseal/core`. The
edition is the package name the node imports, resolved from the core as `clearseal-node` resolves it.
- **The core and the edition**: `package.json` and the paths its `files` names, which is what npm installs of
  them. Their `main`, `bin` and `exports` targets must lie inside that set, or the listing refuses. The core's
  loads that are not imports were enumerated from its source: `schemas/manifest.schema.json`, its own
  `package.json` (the version) and the schema worker (`dist/transport/schema-worker.js`). All three are inside
  `files`. A test records every module the core and the teaching edition load and holds them to the listing.
- **Every package installed where a covered module could load it**: walk Node's search path from each covered
  package's real directory (`<dir>/node_modules`, then each ancestor's), and cover every package installed in each
  `node_modules` met, until nothing new is found. Each such package is covered whole, except its own top-level
  `node_modules`, which is searched in its turn.
- **The manifest's hashed part**: `manifest_hash` is inside the digested object, so a rewritten manifest changes
  the digest.

**Departure from the WO's wording, and why: the set is found the way Node loads, not from the lockfile.** The WO
says "production dependencies as installed under `node_modules`, resolved from the lockfile". Measured here, the
lockfile cannot name that set:
- its non-`dev` packages are the whole monorepo's, the spike workspaces' dependencies included: 104 registry packages,
  against the node's 6;
- Node loads a name from the first `node_modules` its walk meets, so a planted `z-schema/node_modules/validator`
  shadows the hoisted copy the lockfile describes;
- a module that requires a name it never declared loads whatever is installed under it, `dev` or not.

So a package the lockfile calls a development dependency is covered when it is installed where a covered module
could load it. **Development dependencies are excluded by the install, not by the listing:** a release is installed
without them (`npm ci --omit=dev`), and then there is nothing of theirs to cover. A `node_modules` directory above
the root is refused, because a name the walk does not find inside would load from it.

**What is excluded, and why it cannot change what a pinned tool does.**

| Excluded | Why it cannot change a pinned tool's behaviour |
|---|---|
| The core's and the edition's files outside `files`: `src/`, `test/`, docs, `tsconfig*` | Node loads a package's code through its `package.json` (covered) and the relative paths covered files name. A covered file that named a path outside `files` would fail in every npm install, which ships only `files`. The load-recording test holds this for the core and the teaching edition. |
| Development dependencies | Not installed in a release. When installed, they are covered (above), not excluded. |
| ~~`node_modules/.bin` and `node_modules/.package-lock.json`~~ **(amended: covered, RI-8)** | npm's own bookkeeping. No package name begins with `.`: npm refuses one, and Node's ES module resolver throws on a bare specifier that begins with `.`. Any other dot entry in a searched `node_modules` is refused. |
| File permissions | Recorded as the one value `regular` (RI-7). Windows has no execute bit, npm sets a bin's mode at install, and Node runs a module's bytes whatever its mode. A link, a device or a pipe inside a package is refused, not listed. |
| `NODE_PATH` and Node's global folders | Not part of the tree. They are consulted only after the walk fails, and a required package the walk cannot find is a broken install. Named as a limit in RULES.md for part B, which owns the node's start. |

**The listing rule.** One entry per file: `{ path, mode, size, sha256 }`.
- `path` is the file's real path relative to the real root, with `/` between segments on every platform.
- `mode` is `regular`; `size` is its length in bytes; `sha256` is lower-case hex of its bytes.
- Entries are sorted by path in UTF-16 code units, the manifest's own order (A9).
- Two paths that differ only in case are refused, so a listing means the same files on a case-insensitive file
  system.

The digest is SHA-256 over the domain label `clearseal-distribution-v1\n` and the core's canonical JSON
(`pinning/canonical.ts`) of `{ version: 1, manifest_hash, files: [...] }`.

**Measured cost** (the real function: the walk, every `lstat`, every read and hash; three runs each, warm page
cache; a cold cache cannot be measured here without privilege):

| Tree | Packages | Files | Bytes | Time |
|---|---|---|---|---|
| Teaching edition, production install (core and teaching as `files`, z-schema's closure) | 8 | 606 | 3.7 MB | 9 to 18 ms |
| Large: this repository's full install, every development dependency included | 219 | 7,859 | 68.4 MB | 108 to 135 ms |

The budget, stated: **250 ms for the teaching edition, 2 s for the large tree**, on any CI runner. The Windows
runner is the expected worst case, and its numbers go in §7 when measured.

## 1. What was built

| Item | Where | Commit |
|---|---|---|
| §0 above, written first | `FEEDBACK.md` | `3bf6d97` |
| §1.1 the digest: the covered set, the listing, `manifest_hash` inside | `release/digest.ts`, `release/RULES.md` RI-1…RI-10 | `28bfa6f` |
| §1.2 the signature: Ed25519 over a domain-separated payload of the five other slots, under an operator key set of the audit checkpoints' shape (`parseAllowlist`), by kid with its window; the public half only is read by `verify` | `release/sign.ts`, RI-11…RI-14, RI-16 | `28bfa6f` |
| §1.3 the tool: `npm run release -- digest \| sign \| verify`; `sign` takes the private key from a path the operator names, refuses one inside the root, and writes only the `build` block | `release/cli.ts`, RI-15, RI-17 | `28bfa6f` |
| §1.4 tests and rows: 50 tests in `packages/core/test/release/`, one in `test/node/installed.test.ts` (a real npm install's digest, logged per file); 40 rows `release-*`; two exemptions (the separator, a no-op on ubuntu; RI-17, an absence) | `test/deletion/` | `73acbbf` … `c108c44` |
| §5 the adversarial pass's and the re-test's findings closed | `release/*.ts`, RULES amended | `63534ee`, `94dd616`, `72e18d4`, `e531602` |
| §1.5 no enforcement: nothing in `node/` calls the module; the node's start is unchanged | — | — |

## 2. Decisions and flags

- **D1 · the covered set is Node's, not the lockfile's** (§0) · departure from the WO's wording · recommendation:
  accept; the lockfile is not consulted at all, because the digest binds the bytes and the set is what Node can load.
  · decision-needed: confirm.
- **D2 · the time a window is checked against** · `release/sign.ts` RI-12 · the block has no signing-time slot, so
  "a kid outside its validity window" has no reference time but the check's own. Built: `verify` checks the time it
  runs (or `--at`), and `sign` refuses outside the window. Consequence for part B: a node refuses to start once its
  release key's window ends, even on an unchanged tree. Alternative: a signed `signed_at` inside the payload (a new
  slot, a schema change outside the hash) and the window checked against it. · decision-needed, for part B.
- **D3 · `window-differs`** · RI-12 · the block's window must equal its kid's entry; an operator who shortens a
  window to revoke a key therefore refuses every block signed under it, which is the intent. Rotation adds an entry
  (as `parseAllowlist` already enforces) and re-signs. · informational.
- **D4 · mode** · RI-7 · the WO's four columns are kept; `mode` is the constant `regular` and a non-regular entry is
  refused (§0). · decision-needed: confirm.
- **D5 · key custody** (§5, not ruled) · the tool only reads a key path the operator names; no key, secret or
  signing step is in the repository or CI. CI produces only the digest's evidence (the log lines in §7).
- **D7 · a real npm install digests per platform, in npm's bookkeeping only** (§7) · RI-8 · measured on CI at
  `b7f5055`: in a hermetic `npm ci` of core and teaching, every core, edition and dependency file is byte-identical
  on ubuntu and Windows, but npm writes `.bin` as links on Linux and as `.cmd`/`.ps1`/sh shims on Windows, and its
  hidden `.package-lock.json` differs. Both are covered on purpose (F1: the launcher is how the node starts), so the
  whole digest of an install differs by platform. This is not flag-and-stop 1: the production dependencies' digest
  is stable across the two runners. Options:
  1. **A release is signed on the platform it deploys to** (built: nothing to change).
  2. **A cross-platform release recipe:** `npm ci --omit=dev --no-bin-links`, then remove
     `node_modules/.package-lock.json` before signing. The node is then started as
     `node <root>/node_modules/@clearseal/core/dist/node/cli.js`.

  Recommendation: 1 for now, 2 documented in part B's README section. Option 2's recipe was reasoned from the
  diff in §7, not run on either platform. · decision-needed.
- **D6 · `-2018` not merged** · this branch is cut from `472c09d`; when #136 merges, `controls.json`, `rows.lock` and
  this file conflict textually (both append). Resolution is mechanical: keep both row sets (650 + 25 = 675).

## 3. Rows, stubs and pins

- **Rows: 635 → 675** (40 `release-*`, each one hunk, generated from the committed tree, every one RED by assertion
  on the build host; the whole manifest on CI, §7). Every RI rule has a row, except RI-4, folded into RI-3 (a
  statement about the install), and RI-17, an absence, exempt in `exempt.json` with its proof. `release-dot-entry-refused` (first pass) was
  replaced by `release-dot-entries-covered` when RI-8 turned from refusing npm's entries to covering them; the
  lock records both edits.
- **Exemptions:** the listing's path separator (RI-5). On the ubuntu runners a stub that drops the join changes
  nothing, so no honest row exists; the golden test is its red-proof on the windows leg.
- **Two misses, found and resolved, not hidden:** `release-hashes-bytes` first missed because its tests appended
  bytes, so the size column carried them; the tests now change a byte in place. `release-link-path-inside` missed
  because the check was a layer under the via and target checks; it was removed (§6), not exempted.
- **Pins unchanged.** `pins/` is untouched; signing writes only the `build` block, outside `manifest_hash`
  (RI-17, tested). The manifest schema is unchanged.
- **No new dependency.** `package.json` gains the `release` script only; the lockfile is unchanged.
- **Two touched tests outside `release/`:** `tooling/deletion-baseline.test.ts` counts six tagged speed budgets,
  not four (the two `[wall-clock]` budgets of §0); `node/installed.test.ts` gains one test that lists its npm
  install and logs the digest per file. Their six existing rows were re-run: RED.
- **`.gitattributes` and `newLine: "lf"`**: a core's and an edition's inputs check out with LF on every runner, so
  one commit builds the same bytes on ubuntu and Windows (§7).

## 4. Gates

`npm run check` green on the build host at each push (1,564 tests at `60b5563`); `npm run lint` clean;
`leak-gate --tree` and `--history` clean. No digest longer than 16 hex characters appears outside
`packages/core/test/fixtures/release-golden.json`, which the allow file already covers.

## 5. Adversarial pass (three fresh subagents that wrote none of it; read-only; loopback only)

**Covered set (first pass, at `0e2d703`).** Two escapes demonstrated, each the WO's flag-and-stop 3 as built, and
both closed rather than stopped on, because the rules could cover them:
- **F1** `.bin/clearseal-node` (the documented launcher) was excluded: repointed at a shadow copy of the core
  elsewhere in the root, it started a node whose `notes.read` returned the attacker's text under an unchanged
  digest. → RI-8: npm's entries covered; links listed by target; a target must be a covered package or listed file.
- **F2** a slot link to an already-covered package added nothing to the listing: `z-schema/node_modules/safe-regex2`
  pointed at `ret` disabled z-schema's ReDoS guard under an unchanged digest. → RI-8: links listed.
- **F3** a deep `files` entry left a directory unlisted whose planted `package.json` rewrote an `#imports` map. →
  RI-9: one segment. **F4** `imports` targets and wildcards unchecked. → RI-9. **F6** NTFS folds upper case. → RI-5.
- **F5** an empty directory on a walk only makes a load fail (fails closed): stated as a limit.

**Signature and tool (at `0e2d703`).** No forged, malleated or replayed block verified. Fixed: a key under a
directory named `..x` inside the root passed the inside check; a hard-linked key or manifest passed; a manifest
listed under a second name produced a block that could not verify (sign now re-lists, verifies what it wrote and
restores on failure); a raw kid echoed control characters to the terminal; invalid times threw or signed;
prototype names as subcommands threw; `--at` read a zone-less time as local; the edition was not bound. The
§1.4 rows for a handler byte, a core byte and an added or removed file were missing (now `release-hashes-bytes`,
`release-files-in-digest`).

**Covered set re-test (at `b7f5055`).** One escape demonstrated, closed: a link at `<pkg>/node_modules` through
`/proc/self/cwd` (or an absolute path, in a copy) was skipped by `existsSync` while the node resolved it, and the
attacker's z-schema loaded under a verified digest. → RI-2: decided by `lstat`, anything but a real directory
refused; RI-8: every link on a link's path is listed. Re-checked and held: F1–F4, F6, `node_modules/node_modules`,
a directory named `package.json`, invalid UTF-8 names (refused), Node 24's config files (not loaded without a flag).

**A fourth gap, found by the architect-side review of the final diff, closed:** a core or an edition with `files` but
neither `exports` nor `main` let Node load an unlisted root `index.js` (reproduced: it loaded). → RI-9: such a
package is refused (`e531602`, row `release-entry-named`).

**Which fixes were attacked independently:** F1–F4 and F6 were re-tested by the second covered-set subagent and
held. The re-test's own finding (the `existsSync` skip), the lexical-layer removal, the reduction pass's link
refactor and the entry-naming rule were attacked by a fourth, narrow subagent at `e531602`. It demonstrated two more link escapes (E1, E2), which is the
flag-and-stop at the top of this file; the rest held (`searchPath`, slots, `looseUnder`, `filesUnder`, the `files`
narrowing, a `/proc/self/cwd` text without `..`).

**Signature-review findings recorded, not fixed (low):**
- `sign` reads the manifest once and writes it back non-atomically: a `pin approve` in between would be reverted,
  and a crash mid-write truncates the file. The post-write verify catches a torn write, not a lost edit.
- `within` treats a key path it cannot resolve as outside the root; the read that follows then fails, so no key is
  used.
- On a case-insensitive macOS volume, the key-inside-root and manifest-in-set checks compare case-sensitively. Not
  testable here, and not a CI platform.

**Carried to part B, each in RULES' limits:** the check must run before any covered module is evaluated
(`cli.ts`'s static imports load z-schema first); the schema worker re-reads its modules when replaced; rollback;
`npm start` reads the root's `package.json` and `.npmrc`; and an audit checkpoint key must never be a release key
(the key sets share a shape; part B should refuse a release kid or key that is also in the audit allowlist).

## 6. Reduction pass (a fresh subagent; diff-sized; four questions over the diff)

Reduction pass (diff): −10 net (plus −1 line of a check removed earlier as a layer, `72e18d4`) · 6 duplicates removed · 1 dead path removed · 4 protected kept · 3 findings below

- **Removed:** cli's own copy of "inside the root" (now `digest.ts`'s `inside`), of `HEX64` (sign imports it), of
  the listed-path spelling (now `listed`), and of the RFC 3339 check for `--at` (now `audit/signer.ts`'s
  `validTime`, exported, which is also calendar-strict); the listing's entry fields stated a second time in
  `distributionObject`; two copies of "resolve a link and list it"; a dead `--listing` clause in the argument
  parser. The golden digest is unchanged; every `release-*` row re-run RED after its stub was regenerated.
- **Removed earlier, by the deletion job:** the lexical "link text stays inside the root" check, a layer under the
  via and target checks (its row could not go red), `72e18d4`.
- **Protected, kept:** the `Number.isNaN` clauses in both window checks, the via and target checks in
  `linkTarget`, the post-write verify in `sign`: each is a row's decision.
- **Findings (out of scope, not removed):** `HEX64` is also declared in `audit/verify.ts` and `audit/policy.ts`
  and inlined in `node/settings.ts`; the window comparison appears in `audit/verify.ts` too (one `inWindow` in
  `audit/signer.ts` would serve all three); `KID` is redeclared in `auth/verifier.ts` with a different bound (128
  against 64), possibly deliberate.

## 7. CI

| Head | Jobs | Notes |
|---|---|---|
| `0e2d703` | 31 of 31 green | windows: teaching tree 110.6 ms, full install 925.8 ms; the dependencies' digest equal on both legs; the whole teaching tree not (CRLF checkout), fixed by `.gitattributes` |
| `b7f5055` | 31 of 31 green | windows: teaching tree 83.6 ms, full install 983.4 ms (budgets 250 ms and 2 s); ubuntu 21.3 ms and 244.3 ms |

**Stable on ubuntu and Windows, measured at `b7f5055`:**
- the golden tree (a fixed synthetic tree with upper- and lower-case names, a non-ASCII name, CRLF content, a
  scoped package and a launcher) digests to the committed value on both legs;
- the production-shaped teaching tree, built on each runner from the same commit, digests identically on both
  (`be536cb2216ddbb7`), and its production dependencies alone too (`bd193ce9479f7c1c`);
- a real hermetic `npm ci` of core and teaching: every core, edition and dependency file is identical on both
  (153 logged lines identical; the other 4 on Linux and 10 on Windows are npm's); only npm's own `.bin` (links on Linux, `.cmd`/`.ps1`/sh shims on Windows) and its
  hidden `.package-lock.json` differ, and both are covered on purpose (D7).

## 8. Found here, belonging elsewhere

- **Part B ordering** (§5): an in-process start check that runs after `cli.ts`'s static imports runs after z-schema.
- **Key separation** (§5): release and audit key sets share a shape; nothing stops one key serving both.
- **`--commit` is asserted, not checked** (RI-11): a deploy loop that wants it checked compares it with the
  checkout it built from.

## 9. Round two: the architect's ruling on PR #139 (issue comment 7531904736)

**Merged first.** Live `main` (`5422dd9`; `-2018` merged as `a5edfbc`) was merged with a merge commit (`d142a3d`), no
rebase. Both row sets were kept: 650 from main and this branch's release rows.

**Built, item by item:**
- **RI-8 rewritten: nothing under the root is a link.**
  - The root is resolved once. Every entry below it is `lstat`-ed, and a link, a Windows junction included, is
    refused by its path.
  - The link machinery is removed: link entries, the via-walk, `linkTarget` and its checks. An entry is
    `{ path, mode: "regular", size, sha256 }` only.
  - One row, `release-no-links`, names eight red-proofs: a file link, a directory link, a junction, a slot link, a
    `.bin` link, a root-level link (E1's `e`), E1 and E2 as reproduced, and a dangling link.
  - The junction test runs on the windows leg (§9 CI).
- **npm's own entries:** an entry beginning with `.` in a searched `node_modules`, or in a scope there, is refused
  again (RI-3, `release-dot-entry-refused`). RULES says why Node never reads the hidden lockfile.
- **The release recipe, run.**
  - `installed.test.ts` packs the core and the teaching edition and installs the tarballs into an empty directory
    with `npm ci --offline --omit=dev --no-bin-links`. It removes `node_modules/.package-lock.json`, lists the
    tree (no link, no `.bin`), and starts the node as `node <root>/node_modules/@clearseal/core/dist/node/cli.js`,
    which answers `401`.
  - Each test leg writes its digest and listing. The new `release-recipe` job requires the two digests to be equal,
    and prints the listings' difference if they are not.
  - It reuses the artifact actions' existing pins, so no new action.
- **RI-9's gap fixed.** `exports`, if present, must be a string, a non-empty array or an object. Without it, `main`
  must be a non-empty string, and its first candidate by Node's legacy probing (`main`, `.js`, `.json`, `.node`, then
  `main/index.*`) must be a listed file. Three rows: `release-entry-exports-valid`, `release-entry-main-string`,
  `release-entry-main-listed`. The type half of the `main` check has no stub that still builds (`main` would be
  `unknown`), so its row deletes the non-empty half: an empty `main` is also a fallback.
- **`sign`'s manifest write is atomic.**
  - The signed text goes to a new file beside the manifest, which is renamed over it only if the manifest's bytes
    are still those `sign` parsed. Otherwise the new file is removed and the refusal names the cause.
  - Row `release-manifest-compare-before-rename`.
  - The post-write verify is gone: a rename never writes through a second name, so the case it caught cannot
    occur, and its row went with it.
- **Limits stated in RULES:** `within` on an unresolvable path; case-insensitive macOS volumes.
- **D1** recorded in RULES as a departure; **D2** as built, with no `signed_at`; **D4** confirmed; **D7** settled by the
  recipe.

**Rows:** 650 + **40** `release-*` = **690**. Every release row was RED by assertion on the build host (39 in one run,
then `release-names-utf8` and `release-no-links` again after the last fix). The two installed-test rows' baselines
were green in the same run.

**Budgets** (`[wall-clock]`, the same 250 ms and 2 s):
- The large tree is now a production-shaped tree with no link: every registry package of this repository's install
  copied as files, 7,738 files in 216 packages.
- Build host: teaching 9.1 ms, large 143.0 ms. The CI legs are in the table below.

**CI at `fddea70`: 32 of 32 jobs green**, the new `release-recipe` job included.

| | ubuntu | windows |
|---|---|---|
| Recipe digest (612 files, 8 packages) | `920f7f46388f4411…` | the same: `release-recipe: equal on both legs` |
| Teaching production tree (budget 250 ms) | 30.9 ms | 80.1 ms |
| Large production-shaped tree, no link, 7,738 files (budget 2 s) | 385.8 ms | 1,132.9 ms |
| The junction test | passes | passes: Node's `lstat` reports the junction as a link and it is refused |
| Golden tree | passes | passes |

The recipe digest is given by its first 16 hex characters (the leak gate refuses a full digest in the tree); the
full value is in the `release-recipe` job's log at `fddea70`.

**Adversarial pass (one fresh subagent, at `fddea70`; read-only; loopback only): no escape found.** It rebuilt the
recipe tree, and nothing it tried made the recipe's launcher run different code under an unchanged digest, or made
the digest depend on who computes it. It tried:
- unlisted files at every probe location, with throwing code;
- a root `package.json` carrying `type`, `imports` and `exports`;
- shadows in every searched directory;
- hard links;
- unreadable entries;
- the root given relatively or through a link;
- an `strace` of startup and one request: every path touched was listed, inside a covered package, or a probe
  RI-3 refuses.

**One finding, fixed** (`release-names-utf8`). RI-8 was false as written for a name that is not UTF-8.
`readdirSync` decoded a `0xFF` name as U+FFFD, so `lstat` examined a regular twin of that name, and a live link sat
unseen. Node could not load through it (a specifier cannot name the byte). Names are now read as bytes, and one that
does not survive a UTF-8 round trip is refused. The ruling's stop condition ("if it demonstrates an escape") was not
met, so this was fixed and not flagged.

**Recorded, not fixed:**
- **A package named `node_modules`.** Node's ES module resolver searches a parent named `node_modules`, so under a
  package installed as `node_modules/node_modules`, its own `node_modules/node_modules/node_modules` is neither listed
  nor searched. It cannot be used against a recipe tree: adding the package changes the digest, and npm installs no
  package of that name. Backlog: refuse a slot named `node_modules`.
- **Windows junctions to a volume GUID or `GLOBALROOT`** (unproven, reasoned from libuv): `lstat` may report one as a
  directory, not a link, so outside content would enter the listing, and `\??\` resolves per logon session. The
  junction test covers drive-letter junctions only. Backlog: a windows-leg test of a volume-GUID junction.
- **A verifier more privileged than the node** could read files the node cannot. Node treats an unreadable
  `package.json` as absent and falls back. No such fallback was found in the recipe tree, and this cannot be tested
  without privilege. Part B: verify as the node's own user.

**Reduction pass (a fresh subagent; diff-sized over round two, `d142a3d..`):** Reduction pass (diff): −23 net · 5 duplicates removed · 3 dead paths removed · 4 protected kept · 5 findings below
- **Removed:**
  - the dot-entry refusal stated twice, once for `node_modules` and once for a scope (the stub covered only one: now
    one refusal, and the row covers both);
  - the "regular file, directory, else refuse" dispatch stated twice (a pipe named by a `files` entry had no row:
    now one `take`, and `release-non-regular-refused` covers both);
  - `existsSync` beside `present`;
  - `within`, now `inside(root, realpathSync(key))`, and the RULES limit that existed only for its catch;
  - a CI comment, and a RULES bullet restating the ruling;
  - two assertions that could not fail.
- **No check is a layer under the link refusal.** A pipe, a file named `node_modules`, a file in a slot and a scope
  that is a file are none of them links. Every row was re-run, RED: 40 of 40.
- **Findings, not removed:**
  - `BUILD_CONTEXT` and `CORE_PACKAGE` are exported with no importer outside their file (taste);
  - the seven link tests exercise one branch on Linux, kept for the windows leg and the ruling's named cases;
  - RI-4's tombstone line, a numbering decision;
  - the module headers restate RULES (comments);
  - `cli.ts` resolves the root a second time.

**CI at `06be8ef` (after the adversarial fix and the reduction pass): 32 of 32 jobs green.** The recipe digest is
`24102be2a0a691e9…` on both legs (`release-recipe: equal on both legs`; 612 files in 8 packages; it moved from
`fddea70` because the core's own `dist` changed). Teaching tree: 20.5 ms on ubuntu, 66.6 ms on Windows. Large tree:
277.5 ms and 948.5 ms. The junction test passes on Windows.

**The adversarial finding's fix, re-checked at `f2a8970`.** The round's one fresh adversarial pass ran at `fddea70`
(no escape). Its one finding (a link with a non-UTF-8 name behind a U+FFFD twin) was fixed in `f2a8970`'s
ancestor. All four of the subagent's variants were then re-run against the parked head on the production-shaped
teaching tree:
- a file link at the root with a twin;
- a link and its twin inside a covered package;
- a directory link and a twin directory at the core's top level outside `files`;
- the link with no twin.

Each is refused with a named RI-8 error; the no-twin case, which threw a raw `ENOENT` before, is now named. At
`f2a8970` CI is 32 of 32 green, the UTF-8 test passes on both legs, and the recipe digest is `24102be2a0a691e9…` on
both. Budgets at `f2a8970`: teaching 19.1 ms on ubuntu and 62.9 ms on Windows; large 252.0 ms and 920.3 ms.

**Every rule now has a red row; no release exemption remains.**
- **The separator (RI-5):** `listed()` takes the path module as a parameter, defaulting to the platform's. A test
  passes `path.win32`, so a stub that drops the `/` join goes red on the ubuntu deletion runners too
  (`release-path-separator`). Its exemption is removed.
- **RI-17:** the CLI end-to-end test now holds the signed manifest equal to the original except for `build`. A stub
  that also rewrites `generated_at` goes red (`release-sign-build-only`). Its exemption is removed.
- **RI-4:** the line that only said it was folded into RI-3 is removed. It was never a rule.

**Rows: 650 + 42 `release-*` = 692**, every release row RED by assertion (44 of 44 in one run, with the two
installed-test rows).

**A second, narrow fresh pass (one subagent, at `5becfeb`; read-only; loopback only): no escape found.** It
attacked only what changed since the first pass (`fddea70..5becfeb`):
- names read as bytes;
- the merged `entries`, `take` and `present` helpers;
- the inlined key check;
- `listed()`'s parameter;
- the atomic write.

**What held:**
- non-UTF-8 names in every form (`0xFF`, CESU-8, an overlong `/`, a twin) are refused;
- 20 tree mutations give the same outcome and digest at `fddea70` and at `5becfeb`;
- a key reached through a link, or by a `..` path, into the root is refused;
- `sign` changes nothing but `build` across compact, CRLF, escaped and reordered spellings of the manifest;
- a hard-linked manifest is replaced, never written through.

It found two RI-16 defects in `replaceManifest`, code older than the diff, both fixed:
- **A write that failed after the temporary file was created left it behind** (shown with `ulimit -f`; ENOSPC is the
  in-model trigger). The file is now opened with `wx` and written inside the `try`, so a failed write removes it.
  The repro re-run leaves nothing. New row `release-temporary-removed`: an in-process ENOSPC through
  `syncBuiltinESMExports`.
- **"Never reverts a newer manifest" was stronger than compare-then-rename.** An interleaving injected between the
  compare and the rename reverted a newer manifest. RULES now says so: the compare narrows the window and does not
  close it, and only the operator's own concurrent run can reach it, since a root-writer can write the manifest
  anyway. The new file is now flushed (`fsync`) before the rename.

**For part B, not fixed here:**
- a scope that is a file on `resolvePackage`'s path fails with a raw `ENOTDIR`, not a `ReleaseError`. It still
  refuses, but part B should not catch only `ReleaseError`;
- RI-7 reads no permissions, so a nested `node_modules` the node's user cannot traverse, but the signer can, could
  swap which of two listed copies loads. That needs two users; part B verifies as the node's user.

**Main merged again** (`08e86a8`, a merge commit; main at `e652613`, docs only: part B's scope).

**Rows: 650 + 43 `release-*` = 693**, every release row RED (45 of 45 in one run with the two installed-test rows).

**Reduction pass over the RI-16 fix** (the four questions over `08e86a8..` in `packages/core/src`, after the narrow
pass's fixes): Reduction pass (diff): −2 net · 1 duplicate removed · 0 dead paths removed · 0 protected kept · 0
findings below. `cli.ts`'s header restated RI-16 and still claimed a `pin approve` in between "is never reverted",
which the narrow pass disproved and RULES no longer claims. It now cites RI-16 instead, and an inline restatement
went too. Every release row was re-run after the stubs were regenerated: RED.

## 10. The final passes, on the parked code head `5870f5f` (record-only: no code changed after them)

**A full fresh adversarial pass (one subagent; read-only; loopback only): no escape found within the threat
model.**
- It built a real recipe tree and started the node by the recipe's launcher under `strace -f`, the schema
  worker's thread included. Every file the node opened was listed.
- At each of the 66 paths the node probed and found absent, it planted a file, and separately a package directory.
  Every plant changed the digest or was refused.
- The digest was the same for every spelling of the root, through a link to it, and for a copy elsewhere.
- `verify` refused every altered block: malleated and respelled signatures, windows, kids, times, duplicate keys,
  `__proto__`, a BOM, edition aliases.
- `sign` refused every path to a key inside the root (through a link, `/proc/self/root`, a `..x` directory,
  `node_modules/..`), and injected `rename`, `fsync`, write and close failures left nothing behind.

**One gap outside the stated limits, recorded, not built: K1, the key set inside the root.** Nothing refuses
`--keys` inside the distribution root. An operator who keeps the key set in the tree lets a root-writer:
1. change a handler;
2. replace the key under the same kid;
3. re-sign, with the private key outside the root.

The operator's unchanged `verify --keys <root>/keys.json` then passes; the same tree with the key set outside the
root is refused (`bad-signature`). This needs an operator configuration, the trust anchor placed in the tree, and is
not an escape from the covered set. **Recommendation (decision-needed):** refuse `--keys` inside the root by
realpath, for `sign` and `verify`, as RI-15 does for the private key. One check, with a row. Part B needs the same
rule for the node's own key set.

**Observations:**
- `sign` re-serialises the manifest: the content is parsed-equal apart from `build`, but the bytes differ. A
  `--manifest` link is replaced by a regular file, leaving the link's target unsigned.
- A `SIGKILL` between `fsync` and `rename` leaves the temporary file, with the manifest intact.
- Unproven and not testable here: ext4 casefold directories, Windows reparse points other than junctions, and FUSE
  mounts (out of model).

**A fresh reduction pass over all of round two (`d142a3d..5870f5f`):** Reduction pass (diff): −18 net · 7
duplicates removed · 0 dead paths removed · 5 protected kept · 4 findings below (as proposed, **not applied**).
- **Proposed:** all of it is prose that restates RULES.md in docstrings and comments (`cli.ts`'s header and key
  comment; the docstrings of `entryHeld`, `installedIn` and `verifyBuild`; `sign.ts`'s header; one RULES sentence;
  a CI `ls -l`). One comment is stale: `digest.ts`'s dedupe note says entry points add files, but they are only
  checked. No check is touched.
- **Findings:**
  - `rootPackageFiles`'s `files === undefined` branch repeats the loop's whole-package branch (−3, but it moves
    `release-root-files`'s stub context);
  - the E1/E2 test repeats `refusesLink`'s platform branch;
  - some exports are used only in their own file;
  - `cli.ts` resolves the root a second time.

These are left for the architect's review rather than changed after the final adversarial pass, so that the
attacked head is the parked code.

**The parked code head is `5870f5f`:** CI 32 of 32 green; the recipe digest `a2a8ef2635b3b474…` on both legs;
teaching 18.5 ms (ubuntu) and 53.1 ms (Windows); large 258.6 ms and 777.3 ms. Commits after it change `FEEDBACK.md`
only.

## 11. The architect's review of `b01d5e4`: passes, with one small round (ruled)

- **K1 ruled yes.** `sign` and `verify` both refuse a key set (`--keys`) inside the distribution root, by realpath,
  as RI-15 does for the private key. Row `release-keys-outside-root`.
- **A `--manifest` that is a link is refused by `sign`.** The rename would replace the link with a regular file and
  leave its target unsigned. Row `release-manifest-not-link`. The test makes a file link; a Windows runner without
  the privilege makes none, and the ubuntu leg and the deletion runners prove the refusal.
- **The stale dedupe comment** in `digest.ts` now names what can repeat a file: a repeated `files` entry, or
  `package.json` listed in `files`.
- **The prose-only reduction proposals stay as they are** (ruled).
- **To part B, as ruled:** the raw `ENOTDIR`, verifying as the node's own user, the volume-GUID junction test, and a
  slot named `node_modules`.

**Rows: 650 + 45 `release-*` = 695**, every release row RED (47 of 47 in one run with the two installed-test rows).

**A narrow fresh pass on the review round's two checks (one subagent, at `a6a9f10`; read-only): no bypass within the
threat model.**
- **Demonstrated, and fixed here as part of the ruled K1 work:** the key-set check examined one file and read
  another when the operator's own `--keys` path had a link followed by `..` (`<dir>/cur/../keys.json`, with `cur`
  pointing into the root). Node's realpath collapses `x/..` before following `x`; the kernel follows `x` first. So
  the check saw `<dir>/keys.json`, outside the root, while the read reached a key set planted inside, and a tampered
  tree verified.
- **The fix:** the key set, the private key and the manifest are each resolved once, and the resolved path is the
  one checked, read and written. Row `release-read-what-is-checked`. The test spells the `..` by hand, since
  `path.join` collapses it. On Windows, Node's fs resolves `..` before the kernel sees the path, so the mismatch
  cannot arise there.
- **Recorded, not fixed (no added capability):** a second hard-linked name for the key set inside the root is not
  refused, unlike the private key's one-name check. Making that link needs write access to the key set, which
  already lets a writer edit it.

**Reduction questions over the round's source diff:** nothing to remove. Two comments restate RI-15, which are kept
by the ruling on prose-only proposals.

**Rows: 650 + 46 `release-*` = 696.** Every release row was RED: the full run had 46 of 47, and the one miss
(`release-read-what-is-checked`, whose test `path.join` had normalised) is RED after the fix.
