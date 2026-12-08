# FEEDBACK: CSR-WO-2019 part A (a canonical distribution digest, the `build` block signed, a release sign and verify tool)

Branch `wo/CSR-WO-2019a`, cut from `main` at `472c09d` (#137 merged; #136, `-2018`, parked and not merged, not
touched). Measured on Node v24.21.0 on the build host (Linux, x86_64), 2026-12-08, and on the CI matrix (ubuntu and
windows) where named. Every commit's author and committer is the project bot's noreply address.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## 0. The covered file set, its listing rule, and its measured cost (written first)

The rules are `packages/core/src/release/RULES.md` (RI-n); the code is `packages/core/src/release/digest.ts`.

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
| `node_modules/.bin` and `node_modules/.package-lock.json` | npm's own bookkeeping. No package name begins with `.`: npm refuses one, and Node's ES module resolver throws on a bare specifier that begins with `.`. Any other dot entry in a searched `node_modules` is refused. |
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
