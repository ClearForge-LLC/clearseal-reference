# FEEDBACK: CSR-WO-2020 (the files npm always installs of the core and the edition are in the release digest, RI-9)

Branch `wo/CSR-WO-2020`, cut from live `main` at `7a24d4f` (#147, CSR-WO-2014 part B). Measured on Node v24.21.0 and
npm 11.19.0 (its `npm-packlist` 10.0.4) on the build host, 2026-12-14 (UTC), and on CI where named. Every commit's
author and committer is the project bot's noreply address.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

**`main`'s FEEDBACK: needs none.** It was `-2014` part B's (merged as `7a24d4f`, #147), and it stays in that commit.
Its merge and the architect's rulings on it are in architecture §10's 2026-12-14 row, added by #151 (`dda4b74`). `main`
moved twice during this build, to `dda4b74` (docs only) and then to `eaa322c` (#150, Dependabot: `@types/node`, `eslint`,
`z-schema` 12.9.0). Each was merged in with a merge commit (§4).

## 0. The choice: (a), list them

**Decision: option (a).** RI-9's listing of the core and the edition adds every top-level regular file that npm always
packs, by npm's own rule, when present. And item 2 is built with it: a top-level entry of the core or the edition that
no listing names is refused. The recipe is unchanged: it is still npm's own, and it asks the operator to delete
nothing.

**Why (a), not (b).** Under (b), the recipe would gain a step that deletes files npm installed, and RI-9 would refuse a
tree that skipped it. That is one more manual step on the operator, and one more way an honest tree can be refused.
Under (a), the digest covers what npm installs. A README changed after signing then changes the digest like any other
covered byte (`digest-differs`).

**npm's list, read from its source, is not the WO's list.** The WO names README, LICENSE/LICENCE, NOTICE and
CHANGELOG. npm 11.19.0 (`npm-packlist` 10.0.4, `lib/index.js`, `processPackage`) force-includes, at the package's top
level and case-insensitively (`ignore-walk` 8.0.0 matches with `nocase`):

```
/package.json   /readme{,.*[^~$]}   /copying{,.*[^~$]}   /license{,.*[^~$]}   /licence{,.*[^~$]}
```

So it includes COPYING, which the WO does not name. It does **not** include NOTICE or CHANGELOG: the probe (§3) packs
both and npm 11.19.0 leaves both out. The rule is built from this source, not from the WO's list. This
is a correction, not a stop. npm's list *can* be read and pinned: the parity test (§3) packs a probe package with
`npm pack --dry-run` on both CI legs, so a change in npm's list turns it red.

npm also force-includes `main`, each `bin` target and `browser`, wherever they lie. RI-9 already requires `main` and
`bin` to lie under a `files` entry. `browser` is not held, and neither package has one. One outside `files` would be
installed and unlisted, so item 2 refuses it. The adversarial pass found one more such case (§5, F1): npm matches
`files` and `package.json` case-insensitively, so it packs `Dist/` beside `dist/`, and `Package.json`. Each fails
closed, and each is recorded, not built.

**Item 2 is not wider than the finding needs.** It is what makes the fix hold. The list closes the README.
Refusing every unlisted top-level entry closes the class: a file npm installs that the list misses (a later npm, a
`browser` target) is refused instead of silently uncovered. The recipe never produces such a tree, as shown by the
recipe parity test. It changes one existing test and row: `release-root-files` used to assert that the core's files
outside `files` (src, test, a README) leave the digest unchanged. They are now refused, or, for the README, covered.
*The limits* is unchanged.

## 1. Finding · where · type · recommendation · decision-needed

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| D1 | npm's always-packed list is README, COPYING, LICENSE and LICENCE, not the WO's README, LICENSE/LICENCE, NOTICE and CHANGELOG | §0 | correction of the WO | built from npm's source, and held by the probe | no |
| D2 | Item 2 (refuse every unlisted top-level entry) is built. It reverses one existing test's assertion (`release-root-files`) | §0, §3 | scope, as the WO allowed | keep: it is what makes a miss in the list fail closed | no, unless the architect reads it as wider |
| D3 | `.gitattributes` is outside the WO's scope fence, but WO item 5 needs it. The edition's README is the first checked-in prose file in the digest, and on the Windows leg a CRLF checkout would change its bytes | `.gitattributes` | scope note | `packages/*/* text=auto eol=lf` | no |
| D4 | The existing stub `release-entry-point-inside-files` was regenerated: its trailing context is where the new refusal sits, because item 2 must refuse *after* the entry checks or it would mask them. Same deletion, new line numbers and context | `test/deletion/stubs/` | stub maintenance (the deletion README's rule) | none | no |
| D5 | The golden fixture was regenerated, as its own comment allows when the listing rule changes. `src` and `test` leave its spec, and the core's README enters its listing | `packages/core/test/fixtures/release-golden.json` | fixture | none | no |
| D6 | **Every signed release must be re-signed**: the digest of a tree now covers the edition's README. That includes the first production release, re-signed after merge | README *Release and verify*, CHANGELOG | operational | re-sign at merge | no |
| D7 | WO test 2 ("the same for the core's README if it ships one") is vacuous at start: the core ships no README, LICENSE or COPYING. The listing rule is the same for both packages, and the unit test covers a core README | §3 | note | none | no |

## 2. What was built

- **`digest.ts`** gains `NPM_ALWAYS_PACKED`, npm's rule as a regular expression, with npm's version and source named in
  its comment. In `rootPackageFiles`, after the entry checks, each top-level regular file that matches is admitted and
  listed through `take`, so RI-34's addon refusal still applies to it. Then every top-level entry not admitted (but
  `node_modules`) is refused by name. Admitting a name and hashing its file are separate statements, so each row's
  stub deletes exactly one of them.
- **RULES.md RI-9** says exactly what is listed and what is refused, and names the new red-proofs. *The limits* is
  unchanged.
- **README** (*Release and verify*) and **CHANGELOG**: re-sign every release made before this.
- **`.gitattributes`**: every top-level text file of a package is checked out with LF.
- **Tests.** `tree.ts`'s `SMALL` loses the core's `src` and `test`, which are now refused, and `teachingTree` copies the
  always-packed files too. The two entry-point tests now assert their own refusal message, not just `(RI-9)`.
  Otherwise the new refusal of the unlisted `src/` would pass them under their own stub.

## 3. Tests and rows

| Test | File | Rows (`mustFail`) |
|---|---|---|
| a top-level entry of the core or the edition in no listing is refused by name: a source directory, a test, a stray file | `test/release/digest.test.ts` | `release-root-files` (updated), `release-root-unlisted-refused` (new) |
| the files npm packs whatever files says are covered: the core's README, and a LICENSE or COPYING of the edition | `test/release/digest.test.ts` | `release-npm-always-packed` (new) |
| **a byte changed in the edition's README after signing is refused** (`digest-differs`, a real node started by the launcher) | `test/node/release-start.test.ts` | `release-npm-always-packed` |
| **the listing holds exactly the files npm pack reports of a package, and refuses each top-level name npm leaves out** (a probe of 25 names and 2 directories, packed with `npm pack --dry-run` on every runner) | `test/release/npm-parity.test.ts` (new) | `release-npm-always-packed`, `release-root-unlisted-refused` |
| **in the recipe's tree, the listing of the core and of the edition is exactly what npm pack --dry-run reports of each** | `test/node/installed.test.ts` | `release-npm-always-packed` |

The probe holds both directions. If npm starts packing a name, that file is in npm's report and so in the tree, the
rule does not admit it, and the listing refuses it. If npm stops packing one, the test adds it to the tree and expects
a refusal that does not come. On the build host npm 11.19.0 packed 14 of the probe's paths: `COPYING`,
`COPYING.LESSER`, `LICENCE.txt`, `LICENSE.MIT`, `README`, `README.md`, `README.md.orig`, `Readme.txt`, `copying.md`,
`dist/index.js`, `licence`, `package.json`, `readme.markdown` and `readme.~x`. It left out `README.md~`,
`README.md$`, `readme.a~`, `README-`, `LICENSE-MIT`, the two non-ASCII folds, `NOTICE`, `NOTICE.md`, `CHANGELOG.md`,
`HISTORY.md`, `AUTHORS`, `npm-shrinkwrap.json`, `license.d/` and `sub/`.

**Each row, run with `node scripts/control-deletion.mjs --row <id> --show` on the build host:**
`release-npm-always-packed` RED, 4 of 4 by assertion; `release-root-unlisted-refused` RED, 2 of 2;
`release-root-files` RED, 1 of 1; `release-entry-point-inside-files` (regenerated) RED, 2 of 2. All 33 stubs that patch
`digest.ts` apply to it, and each builds (applied one at a time in a scratch worktree, then
`tsc -p packages/core/tsconfig.build.json --noEmit`).

**Cross-platform digest equality.** The recipe's tree listed 625 files on Linux, up from 624: the edition's README. After
the merge of `eaa322c` it lists 627, because `z-schema` 12.9.0 ships two more files.
The `release-recipe` job's comparison of the ubuntu and Windows digests is unchanged, and §8 names its runs.

## 4. Gates (on the build host)

| Gate | Result |
|---|---|
| `npm run check` at `a42cd91` | exit 0. `npm test`: 21, **1669** (`main`: 1665), 69 and 8 tests pass; the subset 5 |
| `npm run leak-gate` (self-test, tree, history) | each exits 0 |
| The four touched rows, and the build check of every `digest.ts` stub | §3 |
| **The merge** of `main` at `dda4b74` (docs only, #151), with a merge commit (`5232a8d`) | no conflict |
| **The second merge**, of `main` at `eaa322c` (#150, Dependabot), with a merge commit (`ccf6795`), then `npm ci` (z-schema 12.9.0): `npm run check`; the four rows; `control-deletion --self-test`; `npm run leak-gate` | no conflict; exit 0 with 21, **1669**, 69 and 8 tests and the subset 5 (`NPM-PARITY` 150 and 18 files; the recipe lists 627); each row RED by assertion (4/4, 2/2, 1/1, 2/2); passed; each exits 0 |
| **At `742df81`** (after the merge, the adversarial fixes and the reduction): `npm run check`; the four rows; `npm run leak-gate`; `control-deletion --self-test` | exit 0, with 21, **1669**, 69 and 8 tests and the subset 5; each row RED by assertion (4/4, 2/2, 1/1, 2/2); each exits 0; passed |

## 5. Adversarial pass (a fresh subagent that wrote none of it, at `a42cd91`)

It ran the WO's four attacks and more, each through a real `npm pack --dry-run` or an install of a tarball, and then
`distributionListing`. **It found no way for a file npm installs under the core or the edition to escape the digest.**
Every name the listing admits is hashed whole, and every other top-level name is refused. Its findings were each
spot-checked by the builder before being acted on:

| # | Finding | Type | What was done |
|---|---|---|---|
| F1 | RI-9 said npm installs no other top-level entry. It does: npm matches `files` and `package.json` with `nocase`, so it packs `Dist/` beside `dist/`, and `Package.json` (reproduced by the builder) | doc claim; fails closed (each is refused) | **Fixed** (`59e93a4`). RULES and the code comment now say "refused whether or not npm packs it", and name these cases. The probe cannot hold them: Windows cannot hold `dist` and `Dist` side by side |
| F2 | A top-level name with `: \| < > ? \` packs on Linux. Under node-tar's Windows path handling it extracts as another name (`README.md:x` becomes `README.mdx`, with `:` remapped), or as a directory (`README.md\x`), so the same tarballs can digest differently, or be refused on one platform only | cross-platform drift; no escape | **Not built: outside this WO, and pre-existing.** Names under `dist/` and in every dependency already have it. **Recommendation:** a listing-wide rule, in RI-5 or a new rule, refusing any segment with `\ : * ? " < > \|`, a control character, or a trailing `.` or space. Backlog, for the architect |
| F3 | `README.*` matches `NPM_ALWAYS_PACKED`, but npm never packs a name with `*` (`nameIsBadForWindows`). The only disagreement in 45 near-miss names run through real `npm pack` | superset, so no escape: such a file is listed, not refused | Not built; F2's rule would close it |
| F4 | `packages/*/* text eol=lf` forced `text` on any future binary top-level file (`git check-attr`, reproduced) | latent corruption | **Fixed** (`59e93a4`): `text=auto eol=lf` |

Held, reproduced:
- every case and extension variant, including `README.`, `README..`, a trailing `~` or `$`, `LICENSE-MIT`, `UNLICENSE`,
  `LICENSES` and `README-1.md`;
- the Unicode folds `LİCENSE`, `lıcense` and `licenſe`, which neither npm nor the rule packs;
- a trailing newline, CR or space;
- glob characters in names, and the 8.3 spelling `README~1.MD`;
- directories named `README/`, `LICENSE/` and `readme.md/`, which are refused;
- `sub/LICENSE`, which is refused;
- `dist/sub/LICENSE`, listed through `dist`;
- a case collision, which RI-5 refuses;
- a root `.npmignore` or `.gitignore` naming README or LICENSE: npm's strict rules win, and the listing matches;
- bundled dependencies, listed whole;
- `LICENSE.node`, which RI-34 refuses.

Windows-only spellings were reasoned on Linux: 8.3 aliases reach a file `readdir` lists, and node-tar remaps `:`, so a
tarball cannot make an alternate data stream. A trailing dot or space is F2. The recipe test passed 5 of 5 on its run.

## 6. Reduction pass (a fresh subagent proposed; the builder applied, then re-ran)

Reduction pass (diff): −3 net (−2 in `digest.ts`, −1 in `.gitattributes`) · 1 duplicate removed · 0 dead paths removed · 0 protected kept · 3 findings below.
- **Applied** (`abdabd3`):
  - the two loops over the top-level entries are one. Each entry is skipped, refused or taken in one pass, and the
    `top` binding and a `names.add` go. The three stubs with context there were regenerated (`742df81`, the
    same deletions), re-run RED and build-checked;
  - `.gitattributes` keeps one line for packages' top-level files (`packages/*/package.json` was a copy that the
    new line covers).
- **Declined:** trimming `NPM_ALWAYS_PACKED`'s comment to point at RULES. The WO requires npm's rule and version named in
  a comment.
- **Findings, not cut:**
  - `release-root-unlisted-refused` and `release-root-files` share a named test. Their stubs differ: the older one
    disables the whole `files`-based listing, the new one only the refusal. Rows are protected.
  - The two parity tests overlap in shape: one runs on the real packages, the other on a probe.
  - The entry-point check is partly shadowed by the new refusal, but still catches `..` and `.` segments. It stays with
    its row.

## 7. Deliberately not built

- F2's portable-name rule, and F3 (§5).
- Holding `browser`, or the case variants of `files` entries and of `package.json`, as listed files. Refusing them is
  closed, and no package here has one.
- Re-signing the production release. That is the operator's, after merge (D6).

## 8. CI on the branch

PR #152.
- **The red run.** Commit `46a0f71` applied `release-npm-always-packed`'s stub to the source: the files npm always packs
  were admitted but not hashed.
  - Run 49199921794 (pull_request; the push run 49199895531 was red the same way): `test` failed on ubuntu and on
    Windows, on the same five tests. They are the row's four named tests (the README start test, the probe, the recipe
    parity test and the unit test) and the golden tree, whose fixture digest now covers the core's README.
  - Every control-deletion shard failed too, because its unpatched baseline failed. `release-recipe` was skipped.
- **The revert.** `b60fef0` reverted it. Its tree is identical to `d643022`.
- **The green run.** On `b60fef0`: run 49199971943 (pull_request) and 49199963931 (push), all 32 jobs green.
  - `release-recipe`: "equal on both legs", digest `8188f5ee25c5e298…`, 625 files in 8 packages on each.
  - The Windows `test` leg printed `NPM-PARITY win32` for both packages (150 and 18 files) and `RELEASE-START win32 the
    edition's README changed: refused, digest-differs`.
  - The 22 control-deletion shards judged **757 rows RED** (755 + 2), with no MISS.
- **The final head before the second merge**, `0ff8c74` (FEEDBACK only after `b60fef0`): run 49201150866
  (pull_request) and 49201143344 (push), all 32 jobs green.
- **After the second merge** (`ccf6795`, `main` at `eaa322c`): the commit that adds this line differs from `ccf6795`
  in `FEEDBACK.md` only. Its own run is the branch's final check.
