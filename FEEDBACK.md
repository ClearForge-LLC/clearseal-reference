# FEEDBACK: CSR-WO-2021 (each audited lockfile is the one npm would write)

Branch `wo/CSR-WO-2021`, cut from live `main` at `6c6c11f` (#154, this WO). Measured on Node v24.21.0 and npm 11.19.0
on the build host, 2026-12-14 (UTC), and on CI where named. Every commit's author and committer is the project bot's
noreply address.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

**`main`'s FEEDBACK: needs none.** It was `-2020`'s (merged as `e366157`, #152), and it stays in that commit. Its merge
and the architect's rulings on it are in architecture §10's 2026-12-14 row, added by #153.

## 0. The choice: (a), with a registry comparison beside it (decision-needed: D1)

**The answer in one line.** (a) is built, run offline. On its own it does not meet the WO's goal: npm keeps a
hand-changed `resolved`, `integrity` or `version` as written. It also keeps a runtime edge moved onto a dev package
with `dev` set to match. So each registry entry is also compared with the registry's metadata for its exact version.
No stop applies: (a) moved no lockfile that nobody edited.

**(a) on the committed lockfiles.** In a scratch copy of each tree (its package.json files and its lockfile only),
`npm install --package-lock-only --ignore-scripts` wrote back the committed bytes, root and `dev/as-harness`. It did
so:
- online and `--offline`;
- from an empty cache (`--cache` in the scratch directory);
- with no `.npmrc`, empty user and global configuration files, and no `npm_config_*` variable.

Every regeneration of an unedited tree in this session gave the same bytes: the measurement scripts, the check's own
runs and its tests' "the committed lockfiles pass" case each time. The only network call in the online run was npm's own audit, which `--offline` drops. **(a) needs no
network for these lockfiles.**

**What (a) catches and misses, measured.** Each row is a hand edit of the committed lockfile, then a regeneration
(online and offline gave the same results):

| Hand edit | (a) regenerates |
|---|---|
| `"dev": true` on a runtime package: top-level (`@modelcontextprotocol/sdk`), nested (`body-parser/node_modules/content-type`), and in `dev/as-harness` (`oidc-provider`) | the committed file: **caught** |
| `optional`, `peer` or `devOptional` set on a runtime package; `optional` removed (`commander`); `dev` removed (`eslint`) | the committed file: **caught** |
| an entry deleted; an edge removed; a range added to an entry; a workspace link's `resolved` changed; `lockfileVersion` 2 | a different file: **caught** |
| key order in an entry; a 4-space indent; a real duplicate key (a second `resolved`) | the committed file: **caught** |
| `resolved` changed (another host, or another package's tarball) or removed | the edit, kept: **missed** |
| `integrity` changed (another package's) or removed | the edit, kept: **missed** |
| `version` changed (`accepts` 2.0.0 → 9.9.9) | the edit, kept: **missed** |
| `license` changed | the edit, kept: missed (not the WO's) |
| `@hono/node-server`'s edge moved from `@modelcontextprotocol/sdk` to `eslint` and `"dev": true` set on it, where npm writes it | the edit, kept: **missed**. npm computes flags from the edges the lockfile records |

**The registry comparison.** Every registry entry of both committed lockfiles was compared with the registry's
abbreviated metadata for its exact version: 214 root entries (195 names) and 52 harness entries (46 names). `resolved`
equals `dist.tarball` and `integrity` equals `dist.integrity` in every entry. `dependencies`, `optionalDependencies`,
`peerDependencies` and `peerDependenciesMeta` also match the registry's in every entry, compared with keys in any
order. 32 root entries differ only in key order. `license` (absent from the abbreviated metadata), `funding`, `bin`
and `engines` differ in form, and are not compared. It took about 11 s cold and 7 s for the whole check.

**(b), measured by a prototype.** A recomputation of `dev`, `optional` and `devOptional` from the lockfile's own edges
(root and workspaces down, through `dependencies`, `optionalDependencies` and `peerDependencies`, npm's lookup walking
up `node_modules`) agrees with all 214 + 52 committed entries. Its flags read the same recorded edges npm's do, so it
keeps the moved-edge edit that (a) keeps. It cannot see `resolved`, `integrity`, `version`, key order or formatting.
It is also a second implementation of npm's flag rules, which can drift from npm's own.

| | (a), as built (offline) | (b) |
|---|---|---|
| Deterministic across re-runs | yes: the same bytes on every run here. CI: the `audit` job runs on ubuntu only, once per event; the push and pull_request runs are in §8 | yes (a pure function) |
| Network | none: `--offline`, empty cache. A lockfile that would need a packument fails (`ENOTCACHED`) instead of resolving one | none |
| Registry unreachable | regeneration does not use it. The registry comparison beside it fails closed (§3) | n/a |
| Does not catch | `resolved`, `integrity`, `version`, moved edges (hence the comparison); `license`, `funding`, `bin`, `engines`, `os`, `cpu`, `hasInstallScript` | all of (a)'s gaps, plus key order and formatting; any flag rule it gets wrong |

**The age floor, by construction.** Regeneration runs `--offline` from an empty cache, so npm cannot fetch a packument
and cannot resolve any version. A lockfile that needs one fails with `ENOTCACHED` (measured: `left-pad` added to the
root's `devDependencies` with no lock entry). The registry comparison only reads, and only the metadata for versions the
lockfile already names. The committed lockfiles are never written: npm writes a copy in a scratch directory, which is
then removed.

## 1. Finding · where · type · recommendation · decision-needed

| # | Finding | Where | Type | Recommendation | Decision-needed |
|---|---|---|---|---|---|
| **F1** | **The audit lines do not audit what a workspace depends on.** `--workspaces=false` (`-2014`, added so that a `workspace` setting makes npm error) makes `npm audit` leave out advisories on the workspaces' dependencies: most of the runtime tree (`@modelcontextprotocol/sdk`, `z-schema`, `jose`, …). Measured: with `lodash` 4.17.20 (one High) added to `packages/core`'s `dependencies` and the lockfile regenerated, the root line and the `--omit=dev` line as `ci.yml` writes them list **no** `lodash`, and the gate prints "passed". Without the flag, both list it, as a runtime High. **Nothing is hidden today**: on the committed tree, the lines without the flag report the same single Low (`minimatch`, dev) and an empty runtime report. Found by the adversarial pass (B1, §5). Its figure "99 of 214 nodes audited" and its cause (npm's `excludeWorkspacesDependencySet`) are the subagent's, not re-measured | `ci.yml`, the three audit lines; `audit-summary.test.mjs` D4 | **risk, High (pre-existing)** | Replace `--workspaces=false` with `--workspaces=true --include-workspace-root=true` on the three lines, in a WO of its own (gate logic). Measured on the `lodash` tree: it reports the High under no `.npmrc` setting, under `workspace=packages/teaching` and under `workspaces=false`; the full report keeps the root's dev-only `minimatch` Low, and `--omit=dev` leaves it out. Not built: it reverses a flag `-2014` added on purpose, and this WO's goal does not need it | **yes** |
| D1 | (a) alone does not meet the WO's goal: npm keeps a hand-changed `resolved`, `integrity` or `version`, and an edge moved together with its flag (§0). Built: (a), plus a read-only comparison of each registry entry with the registry's metadata for its exact version. It is a second network step beside the audit's own | `lockfile-check.mjs` | scope | keep: without it, two of the WO's four named edits pass | **yes** (a network step the WO did not name) |
| D2 | `--package-lock=true` added to the three audit lines (§5, B2). A `package-lock=false` line in the repository's `.npmrc` made `npm audit` audit a fresh resolution instead of the lockfile: the locked `minimatch` advisory disappeared, and the total went from 224 to 223. `npm ci` installs the lockfile all the same. With the flag, `package-lock=false`, `shrinkwrap=false`, `package-lock-only=true` and `lockfile-version=1` in `.npmrc` each leave the report unchanged (measured). The D4 oracle and its flag list hold the flag | `ci.yml`; `audit-summary.test.mjs` | scope note: an additive change to `-2014`'s lines | keep | no, unless the architect reads it as wider |
| D3 | The WO's "under (a), an unreachable registry fails closed" lands on the registry comparison. Regeneration runs `--offline` and never reaches the registry; its own fail-closed cases are an npm that fails, an npm that writes nothing, and `ENOTCACHED` | §3 | note | none | no |
| D4 | `--ignore-scripts` is load-bearing. Without it, `install --package-lock-only` runs the root's `preinstall`, `install`, `postinstall` and `prepare` (measured), which could write the copy being judged | `lockfile-check.mjs` | note | none: it has a case and a stub | no |
| D5 | The repository pins Node, not npm; npm is the one Node bundles (11.19.0). The check judges against the npm that runs it, and prints its version in the summary. A lockfile written by another npm that writes differently fails the check, which is fail closed. `main`'s latest Dependabot lockfile (#150) passes | step summary | note | if a Dependabot PR fails the check, regenerate it with the pinned Node's npm | no |
| D6 | Guards without a deletion stub: `--cache=<scratch>` (on a clean runner the default cache is empty, so its deletion is not observable in CI; it keeps a local run from reading a developer's cache); the `cannot be read` failure for a missing lockfile, and `sources()`'s `has no packages` return (without either, the check throws and the step exits non-zero: the gate's type-narrowing class); the 60 s fetch and 300 s npm timeouts (without them, a hung call runs to the job's timeout, which also fails) | `lockfile-check.mjs` | N5 exemptions, stated | none | no |
| D7 | The audit job's test step now runs `.github/scripts/*.test.mjs`. A test file a PR adds there runs in the audit job, with the same trust as any code in a PR | `ci.yml` | note | none | no |

## 2. What was built

- **`.github/scripts/lockfile-check.mjs`**, run by the `audit` job as its own step, first (before the tests and the
  audit lines), over the root and `dev/as-harness`. It fails the job, naming the tree and the first differing package
  path, when:
  - **regeneration** differs from the committed lockfile by one byte. npm (`install --package-lock-only
    --ignore-scripts --offline`, an empty cache, empty user and global configuration, every `npm_config_*` variable
    removed) writes the lockfile in a scratch copy of the tree's package.json files. The copy's lockfile is written
    with a 4-space indent, which npm never writes, so an npm that writes nothing fails. The message names the entry and
    the first differing field (`node_modules/@modelcontextprotocol/sdk: dev is true in the lockfile, absent in
    npm's`), the order of an entry's fields or of the entries, the top level, or, for text with the same data, the line
    and the entry it is in;
  - **the registry comparison** finds an entry under any `node_modules/` whose `resolved`, `integrity`,
    `dependencies`, `optionalDependencies`, `peerDependencies` or `peerDependenciesMeta` is not the registry's for its
    exact version, or a version the registry does not hold; or an entry it cannot judge (an alias, a bundled entry, a
    name that is not a package name, no `resolved` or `integrity`); or an entry outside `node_modules/`, or a link
    target, that is not a workspace the root declares; or the registry could not be read;
  - an `npm-shrinkwrap.json` is present in either tree.
- **`ci.yml`**: the step, first in the job: the tests start from the committed lockfiles, so with the check after
  them a falsified lockfile failed nineteen test cases and skipped the check (the first red run, §8); the test step
  runs both test files; `--package-lock=true` on the three audit lines (D2).
- **`audit-summary.test.mjs`**: the D4 oracle carries `--package-lock=true`. A new block holds the lockfile check's step
  to its exact text, in the `audit` job, before the audit lines, with no `if:`, `continue-on-error:` or `env:` after it
  (comments skipped). It goes red on the step removed, moved after the audit lines, put in another job, given
  `|| true`, given a condition before or after it (or after a comment), or run twice.
- Nothing under `packages/`. No dependency added. Neither lockfile changed. Branch protection not touched.

## 3. Tests

`node scripts/test.mjs ".github/scripts/*.test.mjs"`, the audit job's test step: **204 pass**. The lockfile
check's file has 77 tests: 36 cases, 39 deletion stubs, the stand-in's own check and the meta-test. The gate's file has
127 (125 + 2).

- **The WO's §2:**
  - `"dev": true` hand-set on a runtime package fails, naming it: at the top, on a nested entry, and in
    `dev/as-harness`, which also names the tree. `dev` removed from a dev package fails too;
  - the same for `optional` and for `peer`;
  - a `resolved` changed by hand fails, and so does an `integrity`. Each names the package (`node_modules/accepts:
    resolved is not the registry's tarball for accepts@2.0.0`);
  - the committed lockfiles pass;
  - an unreachable registry (127.0.0.1:9) fails closed, and so does a registry answering HTTP 404 (a listener on
    127.0.0.1).
- **Besides those:**
  - a version changed;
  - the edge-and-flag edit of §0, which regeneration keeps and the comparison catches (both entries are named);
  - `optionalDependencies`, `peerDependencies` and `peerDependenciesMeta` each changed;
  - `lockfileVersion` 2; field order; a duplicate key; whitespace; the placement of three messages;
  - an entry without `integrity`; an alias; a bundled entry; a name that is not a package name (never fetched);
  - an entry under a workspace's `node_modules/`; a link to a directory that is not a workspace;
  - `npm-shrinkwrap.json` in either tree;
  - a dependency the lockfile does not hold (`ENOTCACHED`, nothing resolved);
  - an npm that fails, and an npm that writes nothing;
  - a lockfile that is not JSON;
  - hostile configuration in the environment, in a tree's `.npmrc`, in the user's and in the global configuration
    (`lockfile-version=2`, which npm honours when given it);
  - a package.json script;
  - `main`'s exit code, and the command line run as a process.
- **The deletion proof.** Each of the 39 stubs is an exact text replacement in `lockfile-check.mjs`, imported from a
  data: URL (the command-line case runs the stubbed text as a file). Each case it names must fail by assertion. Every
  case but "the committed lockfiles pass" is named by a stub. The stub that drops `--offline` may reach the
  registry; nothing else does.
- **Not stubbed:** D6.

## 4. Gates (on the build host)

| Gate | Result |
|---|---|
| `node scripts/test.mjs ".github/scripts/*.test.mjs"` (the `audit` job's test step), at `bacf936` | **204 of 204** pass (77 + 127) |
| `node .github/scripts/lockfile-check.mjs` on the repository, at `bacf936` | passed, both trees (npm 11.19.0) |
| The three audit lines as `ci.yml` writes them, under `bash -eo pipefail`, then the gate, at `2cccf86` | statuses 1, 0, 0; the gate **passed** (as before the change) |
| `npm run check`, at `bacf936` | exit 0. `npm test`: 21, 1669, 69 and 8 tests pass; the subset 5 (as on `main`) |
| `npm run leak-gate` (self-test, tree, history), at `bacf936` | exit 0 |
| `npm run typecheck`, `npm run lint` | within `npm run check` |
| After `a3a770b` (the step moved first; `ci.yml` only): the gate's tests, with the step block | **127 of 127** pass |
| The lockfile check's 77 tests on the tree of `7a24d4f` (before #150's lockfile bump, 17 lockfile lines different) | **77 of 77** pass: the tests read the committed lockfiles, and name only entries (`accepts`, `body-parser`'s nested `content-type`, `@modelcontextprotocol/sdk`, `@hono/node-server`, `eslint`, `jose`, `oidc-provider`, `z-schema`) whose versions they read from it. A bump that removes one of them would need its case moved |
| Scope fence | nothing under `packages/`; no dependency added; neither lockfile changed (`git diff 6c6c11f -- '*package-lock.json'` is empty); branch protection not touched |

## 5. Adversarial pass (a fresh subagent that wrote none of it, at `a944a85`)

It worked on a copy of the repository and ran the check against falsified trees, with the real npm and the real
registry. The four attacks the WO names were all caught at `a944a85`:
- a flag on a nested entry (`…/sdk/node_modules/ajv`, `accepts/node_modules/mime-types` in the harness);
- whitespace, CRLF, a missing final newline, a BOM, field order, entry order, a duplicate key and a duplicate entry key;
- environment and configuration: `npm_config_lockfile_version=2`, `Npm_Config_Install_Strategy=nested`,
  `NPM_CONFIG_LEGACY_PEER_DEPS=true`, a `.npmrc` in `HOME`, `PREFIX/etc/npmrc`, `NODE_ENV=production` and a tree's
  `.npmrc` each changed nothing. The same `.npmrc` given to npm directly does change its output;
- a dependency moved from `dependencies` to `devDependencies` in both workspaces and regenerated honestly passes. That
  is a real change: install and audit agree, and the published package loses the dependency.

What got through, and what was done. The builder re-measured A1, A2, A3, B1 and B2 before acting on them:

| # | Attack | Severity | Disposition |
|---|---|---|---|
| A1 | An `npm-shrinkwrap.json` beside an honest lockfile. npm reads it in place of the lockfile, for the audit as for `npm ci`; the check never read it | High | **Fixed** (`2cccf86`): its presence fails, in either tree. Re-measured: passed at `a944a85`, fails now |
| A2 | A registry entry under a workspace's `node_modules/` (`packages/core/node_modules/z-schema`) with a forged `resolved` and `integrity`: regeneration keeps it, and the comparison skipped any key not starting `node_modules/` | High | **Fixed** (`2cccf86`): every entry under any `node_modules/` is compared. Re-measured as for A1 |
| A3 | A registry dependency turned into a link to a planted `vendor/jose` directory, with its own entry: the comparison skipped links and non-`node_modules` entries | Medium (needs a planted directory, visible in review) | **Fixed** (`2cccf86`): every entry outside `node_modules/`, and every link target, must be a workspace the root declares. Re-measured as for A1 |
| B1 | `--workspaces=false` on the audit lines leaves out the workspaces' dependencies | High (pre-existing, `-2014`) | **Not fixed: F1, decision-needed** |
| B2 | `package-lock=false` in `.npmrc` makes `npm audit` read a fresh resolution, not the lockfile | High (pre-existing, `-2014`) | **Fixed** (`2cccf86`): `--package-lock=true` on each line (D2) |
| A4 | An existing older version in range, with the registry's own `resolved` and `integrity` | Medium as stated | Kept: npm's own answer. Install and audit agree, and it is visible in the diff. The age floor binds the check, which resolves nothing; a version a PR commits is review's |
| A5 | `bin`, `engines`, `license`, `hasInstallScript`, `deprecated` or `funding` changed by hand | Low | Kept: none touches the runtime/dev split or what is audited. `npm ci` honours `bin`. Backlog if wanted |
| A6 | A name added to `devDependencies` while it stays in `dependencies`: npm lets dev win, and its subtree becomes dev | Medium | Kept: npm's own answer, and the diff reads "added a devDependency". A rule that no manifest lists a name twice is a backlog candidate |
| C1 | A key with a backslash sent the metadata fetch to another host before npm's own name check failed | Medium | **Fixed** (`2cccf86`): a name must be a package name before it is fetched |
| C2 | `if (import.meta.main)` deleted left every test green | Low | **Fixed** (`2cccf86`): the command line is run as a process, with a stub |
| C3 | The step test accepted a comment followed by `continue-on-error:` | Low | **Fixed** (`2cccf86`), with that mutation |
| C4 | Three messages misplaced: "line 0" with no final newline; the previous entry named when an entry's line ends in a space; no entry named for reordered entries | cosmetic | **Fixed** (`2cccf86`), each in one case, with a stub |
| C5 | `--cache` has no stub | Low | Kept, with the reason (D6) |
| — | Edits to `ci.yml` itself: a job-level `continue-on-error` or `env:`, an earlier step writing `$GITHUB_PATH` or `$GITHUB_ENV` | as `-2014` F3 | Backlog, as ruled for `-2014` F3 |

**The subagent's disclosures.**
- It moved its own file into an existing directory under `/tmp` by mistake, and moved it straight back. That
  directory's contents were untouched; its mtime changed.
- A few of its early npm runs used the default npm cache.
- Nothing was published, no token was used, and its only listener was the test's own, on 127.0.0.1.

## 6. Reduction pass (a fresh subagent proposed; the builder applied, then re-ran)

Reduction pass (diff): −1 net · 1 duplicate removed (the lockfile read twice) · 3 dead paths removed (two unused
exports, an unused test option, a redundant clause in the step test) · 0 protected kept · 2 findings below.
- **Applied** (`bacf936`): all four proposals. After them: 204 tests pass, and every stub still turns its cases red.
- **Findings, not cut:**
  - the `cannot be read` failure has no stub (D6);
  - the step test's `job >= 0` has no mutation of its own. A renamed `audit` job fails the step test through it; only
    the mutation is missing.
- **Kept, considered:**
  - the test's own `EDGES` list: the stand-in registry stays independent of a stubbed module;
  - the registry reader's per-name cache;
  - the `optional` and `peer` cases, which take the same path but are rules the WO names.

## 7. Deliberately not built

- F1, the audit lines' `--workspaces=false`. Measured and recommended, not changed.
- A4, A5 and A6 (§5).
- `spikes/2010-interop`'s lockfile: the next item in the gate's order.
- `-2014`'s F3, the audit job's whole text.

## 8. CI on the branch

PR #155.
- **The first red run.** Commit `79c9143` hand-set `"dev": true` on `@modelcontextprotocol/sdk` in the root lockfile.
  - Run 49245654595 (pull_request; the push run 49245615736 was red the same way): `audit` is the only red job of 32.
  - It failed in its test step, which then ran before the check. The tests start from the committed lockfiles, so 19
    cases failed. Each failure carried the check's message: `root: package-lock.json is not the one npm would write:
    node_modules/@modelcontextprotocol/sdk: dev is true in the lockfile, absent in npm's`. The check step was skipped.
  - `72c9f59` reverted it. Then `a3a770b` moved the check first in the job.
- **The second red run.** `07bc8e2` is the same edit with the check first.
  - Run 49249861590 (pull_request) and 49249854068 (push): `audit` failed at `node
    .github/scripts/lockfile-check.mjs`, and the tests and the audit lines were skipped.
  - Its summary read "Lockfile check: **FAILED**", with npm 11.19.0 on the runner, and exactly one error: the message
    above.
- **The revert.** `e9424eb` reverted it. Its tree is identical to `a3a770b`.
- **The green run.** On `e9424eb`: run 49250058691 (pull_request) and 49250047683 (push), all 32 jobs green.
  - In `audit`: "Lockfile check: passed" for both trees (npm 11.19.0); the test step ran 204 of 204; "Dependency
    audit: passed. Exception entries applied: none."
  - Also green: `test` on ubuntu and on Windows, `leak-gate`, `dev-as-walkthrough`, `sbom`, `release-recipe` and the 22
    control-deletion shards.
- **`73653e9`** (FEEDBACK §8 only after `e9424eb`): run 49251967145 (pull_request) and 49251956365 (push), all green.
- **The final head.** It differs from `73653e9` in the two registry cases of `lockfile-check.test.mjs`, which now read
  `accepts`' version from the lockfile, and in `FEEDBACK.md`. Its own run is the branch's final check.
- **Not done here.** The PR description was written before the step moved first, and before the runs' numbers were
  known. The push path cannot edit a PR description; this section is the record.
