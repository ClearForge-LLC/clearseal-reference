# FEEDBACK: CSR-WO-2019 part B (the node refuses to start on a distribution that is not the one released)

Part A merged as `cb37c24` (PR #139). This file replaces part A's FEEDBACK; part A's is in that commit.

## 0. Where in start the check runs, what has been evaluated before it, and how that is proven (written first)

**Where.** In the node's entry, `node/cli.ts` (`dist/node/cli.js` in a release), as the second step of `runNode`.
The order:
1. Refuse a module-loading flag, as today (CSR-WO-1007c). This needs no import.
2. Take one frozen copy of the environment. Every later step reads this copy, the settings snapshot included.
3. **The release check** (`release/start-check.ts`):
   - read `RELEASE_INTEGRITY` and `CLEARSEAL_RELEASE_KEYS` from that copy;
   - find the root from the entry's own location: the entry is `<root>/node_modules/@clearseal/core/dist/node/cli.js`,
     and the root resolves to the same path by the one resolver, the kernel's (`realpathSync.native`);
   - read the manifest once, with the node's manifest reader (moved to `node/manifest-file.ts`, unchanged);
   - read the key set with the same reader, and refuse it when it is inside the root;
   - list and digest the tree, then verify the `build` block (part A's `verifyBuild`).
4. Only after the check passes (or under `RELEASE_INTEGRITY=off`) does the entry `import()` `node/settings.ts` and
   `node/start.ts`. Those two pull in the rest of the core and z-schema. Then it takes the settings snapshot, prepares
   the node, imports the edition and starts, as today. `prepare` is handed the manifest bytes the check read, so the
   gate parses the bytes that were verified, with no second read.

**What has been evaluated before it: the verifier, and nothing else.** That means `cli.ts` and the static
import closure of `start-check.ts`, plus the audit store that records a refusal. All of it is first-party and
imports only `node:` built-ins: 21 modules, listed in `packages/core/test/node/entry-closure.test.ts`.
- **The check:** `release/{start-check,digest,sign,keys}.ts`, `node/{manifest-file,names}.ts`,
  `pinning/{canonical,manifest-error}.ts`, `capability/fields.ts`, `transport/{json,jsonrpc,request-state}.ts` and
  `audit/{signer,digest}.ts`.
- **The audit store:** `audit/{config,store,chain,files,policy,verify}.ts`.
- **Kept out of the closure:** `pinning/manifest.ts`, because it imports `transport/schema.ts` and so z-schema. The
  check reads `build` and `manifest_hash` with the strict JSON parser alone. The full parse, which recomputes
  `manifest_hash`, runs after the check on the same bytes, in the gate.
- **Small moves keep it closed:** `ManifestError` moves to `pinning/manifest-error.ts`; `NodeStartError`,
  `SettingsError` and the edition-name and manifest-path readers move to `node/names.ts`; the manifest reader moves
  to `node/manifest-file.ts`. Each is re-exported from where it was, so no other import changes.
- **This is the stated limit, not a gap.** These modules are the verifier. A tree-writer who changes one of them
  is the attacker who rewrites the verifier, whom only the off-box comparison answers (RULES, *The limits*).

> **Amended after the advisor's review, before building.** §0 first said a refused start's row went to stderr only.
> The audit store's static closure turned out to be first-party with no z-schema, so the store joined the verifier
> closure. A refused start now writes `release-refused` to the store, durably (RI-21), with the seam line under
> `AUDIT_STORE=seam-only`.

**How that is proven. Three proofs, each with its own deletion row:**
- **Static** (`entry-closure.test.ts`, row `release-check-before-core`): the test parses the *built* entry with the
  TypeScript parser, since `import type` is erased there, and follows every static import and re-export. The
  closure must equal the 21-module list exactly, and nothing outside the core but a `node:` built-in may appear in
  it. A static import of `start.js`, `settings.js` or z-schema fails it.
- **Behavioural, in a real release tree** (`release-start.test.ts`, same row). The tree is the recipe's: packed
  tarballs installed with `npm ci --omit=dev --no-bin-links`, signed with a test key.
  - A top-level marker write is planted in five covered modules: an edition handler, z-schema's entry,
    `dist/node/start.js`, `dist/node/settings.js` and the schema worker.
  - Started by its `cli.js` path, the node refuses by name (`digest-differs`), exits 1, and leaves no marker.
  - The same tree under `RELEASE_INTEGRITY=off` writes the handler's marker. That proves the marker would have run
    had it been loaded.
- **The refusal reaches the operator** (rows `release-refused-row-store`, `release-refused-row-seam`): a refused
  start writes `release-refused { reason }` to the audit store, and `audit verify` finds nothing.

**What runs after it, and is answered another way:** see §2, F1. The window between hashing a file and loading it
was first stated here as "milliseconds", and as closable only by a loader of the node's own. The adversarial pass
showed both halves wrong.
