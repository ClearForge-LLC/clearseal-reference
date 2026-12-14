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
