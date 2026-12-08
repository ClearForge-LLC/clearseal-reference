# FEEDBACK: CSR-WO-2019 part A (a canonical distribution digest, the `build` block signed, a release sign and verify tool)

Branch `wo/CSR-WO-2019a`, cut from `main` at `472c09d` (#137 merged; #136, `-2018`, parked and not merged, not
touched). Measured on Node v24.21.0 on the build host (Linux, x86_64), 2026-12-08, and on the CI matrix (ubuntu and
windows) where named. Every commit's author and committer is the project bot's noreply address.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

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
| §1.4 tests and rows: 35 tests in `packages/core/test/release/`; 25 rows `release-*`; one exemption (the separator, a no-op on ubuntu) | `test/deletion/` | `73acbbf`, `0e2d703` |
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

  Recommendation: 1 for now, 2 documented in part B's README section. · decision-needed.
- **D6 · `-2018` not merged** · this branch is cut from `472c09d`; when #136 merges, `controls.json`, `rows.lock` and
  this file conflict textually (both append). Resolution is mechanical: keep both row sets (650 + 25 = 675).
