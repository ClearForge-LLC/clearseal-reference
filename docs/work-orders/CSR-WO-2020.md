# CSR-WO-2020 — The edition's npm-included files are in the digest (RI-9)

> **Status: built, merged `e366157` (PR #152) on 2026-12-14, and published after the merge (the gate's rule for
> findings: fix first, then publish).** Scheduled by the gate on 2026-12-14 as the next reference-server work order, after
> `CSR-WO-2014` part B. The builder chose option (a); its FEEDBACK corrected the list below from npm's own source
> (README, COPYING, LICENSE and LICENCE; npm packs no NOTICE or CHANGELOG).

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** live `main`. **Branch:** `wo/CSR-WO-2020`.
**Classed:** a release-integrity change (`release/`), so the architect reviews; no external red team unless the
architect names one (cadence ruling, exception 2).

## Finding (Info), from the first signed production release, 2026-12-14
The installed tree holds 627 files; `release digest` lists 624. Two are the root's own `package.json` and
`package-lock.json` (outside the digest by design, RULES *The limits*). The third is
`node_modules/@clearseal/teaching/README.md`: RI-9 lists the core and the edition "as npm installs them" as
`package.json` plus the `files` entries, but npm also installs a package's README (and LICENSE/LICENCE, NOTICE and
CHANGELOG variants, by its own always-include list) whatever `files` says. So a file npm installed is under a
covered package and outside the digest. Not loadable as code (the default-deny resolve hook loads listed files
only) and the root is read-only, but RI-9 overstates what is covered, and a reader can be shown a README changed
after signing.

## Build
1. **Decide in FEEDBACK §0, then build one of:**
   - (a) **List them:** RI-9's listing adds, for the core and the edition, every file at the package's top level that
     npm always includes (its list, by case-insensitive basename), when present. Name npm's rule and version in a
     comment, and test it against `npm pack --dry-run` of both packages so a change in npm's list turns a test red.
   - (b) **Strip them:** the recipe removes them from the core and the edition after install, and RI-9 refuses a
     tree that still has one (by the same list).
   The architect's lean: (a). It keeps the recipe npm's own, and it covers what npm installs rather than asking the
   operator to delete files.
2. **A file under a covered package that is in no listing is refused** for the core and the edition, as RI-3
   already does for other packages ("covered whole"), unless it is the root's own `package.json`/`package-lock.json`.
   If this is wider than the finding needs, say so in FEEDBACK and stop for the architect's ruling.
3. **RULES:** RI-9's text says what is listed, exactly; *The limits* is unchanged unless (2) changes it.
4. **Tests (each a deletion row with a stub that turns it red):**
   - a byte changed in the edition's `README.md` after signing refuses start (`digest-differs`);
   - the same for the core's README if it ships one;
   - under (a), the listing holds every file `npm pack --dry-run` reports for both packages; under (b), a tree that
     still holds one is refused by name.
5. The recipe test's cross-platform digest equality (ubuntu and Windows legs) still holds.

## Scope fence
- Only `packages/core/src/release/` (digest and RULES), its tests and the recipe helper. No change to signing, the key
  set, the start check's order or the launcher.
- The digest of a tree changes (it now covers more), so every signed release must be re-signed: say so in FEEDBACK
  and in the README's release section. The first production release is re-signed after merge.

## Flag-and-stop
- npm's always-include list cannot be read or pinned reliably;
- the change would refuse a tree the recipe produces;
- anything would put a real key, host name or fleet name in the repository.

## Adversarial and reduction passes
A fresh subagent tries: a README spelled with another case or extension; a LICENSE in a subdirectory; a file npm
includes that the list misses; a Windows-only spelling. Then a reduction pass. Both in FEEDBACK.
