# FEEDBACK: CSR-WO-2020 (the files npm always installs of the core and the edition are in the release digest, RI-9)

Branch `wo/CSR-WO-2020`, cut from live `main` at `7a24d4f` (#147, CSR-WO-2014 part B). Measured on Node v24.21.0 and
npm 11.19.0 (its `npm-packlist` 10.0.4) on the build host, 2026-12-14 (UTC), and on CI where named. Every commit's
author and committer is the project bot's noreply address.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

**`main`'s FEEDBACK** was `-2014` part B's (merged as `7a24d4f`, #147); it stays in that commit. Architecture §10 has no
row for #147 yet, so its open items are not yet recorded there: its §7 (making `audit` a required check; the two stale
"reports" sentences in `docs/architecture.md` and `docs/roadmap.md`) and its §8 (the PR description's counts, which
predate its merges). **Promote**: those are the architect's at the §10 row.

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

So it includes COPYING, which the WO does not name. It does **not** include NOTICE or CHANGELOG. Older npm versions
did, which is likely where the WO's list came from. The rule is built from this source, not from the WO's list. This
is a correction, not a stop. npm's list *can* be read and pinned: the parity test (§3) packs a probe package with
`npm pack --dry-run` on both CI legs, so a change in npm's list turns it red.

npm also force-includes `main`, each `bin` target and `browser`, wherever they lie. RI-9 already requires `main` and
`bin` to lie under a `files` entry. `browser` is not held, and neither package has one. One outside `files` would be
installed and unlisted, so item 2 refuses it. That fails closed, and it is recorded, not built.

**Item 2 is not wider than the finding needs.** It is what makes the fix hold. The list closes the README.
Refusing every unlisted top-level entry closes the class: a file npm installs that the list misses (a later npm, a
`browser` target) is refused instead of silently uncovered. The recipe never produces such a tree, as shown by the
recipe parity test. It changes one existing test and row: `release-root-files` used to assert that the core's files
outside `files` (src, test, a README) leave the digest unchanged. They are now refused, or, for the README, covered.
*The limits* is unchanged.
