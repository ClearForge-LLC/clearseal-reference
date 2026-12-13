# FEEDBACK: CSR-WO-2019 part B (the node refuses to start on a distribution that is not the one released)

Part A merged as `cb37c24` (PR #139). This file replaces part A's FEEDBACK; part A's is in that commit.

## Round eight: the fourth and final round (on `9b8d00e`)

What changed, and its tests. **Parked unmerged, with no open question: no flag-and-stop.** The docs text is for the
architect's review, and the PR description is in a file, outside the repository.

| Item | Change | Rule · rows |
|---|---|---|
| 1. The mount-layout rule | RULES, *The limits*: the host's mount layout belongs to the launcher and host trust anchor. No part of the root is mounted, overlaid or exposed anywhere else, and every operator file sits on a plain path outside it. The identity check catches bind mounts of the root, a directory or a file inside it, and hard links, and **does not claim overlays, FUSE or other stacked mounts**. The same text is in `SECURITY.md`. | text, for review |
| 2. The README | The deployment section states the rule next to the read-only root. The hardened-launcher list says "mounted only at its own path", and the list of start refusals gains RI-39. | text, for review |
| 3. The tripwire, Linux only | `release/mounts.ts`. `checkRelease` reads `/proc/self/mountinfo` once the root is walked and before any operator path is trusted. It refuses as `mount-inside-root`, naming each mount, when a mount shows part of the root anywhere but at its own path. That covers a mount of the root's own file system whose root field lies within the root or holds it; a source inside the root; and an overlay layer inside it (`lowerdir`'s list, `upperdir`, `workdir`, `lowerdir+`, `datadir+`). The root's own mount, as `ReadOnlyPaths=` makes it, is allowed. Escapes are decoded, and `\134:` is a colon in a name. The tripwire is skipped where there is no mountinfo. The refusal carries the root's containment, so its row follows RI-23. It is now RI-39, a diagnostic. The verifier closure is 22 modules. | RI-39 · `release-mount-tripwire-at-start`, `-root-field`, `-source`, `-overlay-layers`, `-escapes`, `-lowerdir-colon`, `-own-allowed` |
| 4. The earlier reduction proposals | Three applied, being mechanical with every row red: `whereInRoot` now requires the identities, with its dead root-only fallback removed; `runNode` passes `contains` directly, so `VerifiedRelease.contains` is now a function property; and the repeated `this.contains = undefined` is gone. One left: merging the two `file-inside-root` messages would move a message across modules, so it is not mechanical. | the rows of RI-15 and RI-23 stay red |

- **Red-proofs without privilege:** every tripwire case is fixture mountinfo text with a path predicate, so it runs
  on ubuntu and Windows alike. The end-to-end refusal goes through `checkRelease` with an injected mountinfo, and runs
  on Linux only, as the tripwire does.
- **The tripwire's cost,** measured on the build host: 0.1 to 1.1 ms over its 38 mounts, finding none. The walk's cost
  is unchanged from round seven.
- **The docs checked against the code:** a fresh read-only subagent confirmed every claim it could check from source:
  the placement, the own-mount allowance, the escapes, the skip, the RI-23 row path, the 22 modules, every quoted test
  title and every row id. It found no false positive for a container's overlay rootfs, btrfs subvolumes or systemd's
  `ReadOnlyPaths=` binds. Its three corrections are in:
  - RI-39 says "through `checkRelease`", not "end to end";
  - the cost is marked as a measurement;
  - `lowerdir+` and `datadir+` are read.
- **Rows: 748 → 755.** Seven added. Five stubs regenerated, four for moved context and one for the identity stub's
  renamed map. All 225 stubs on changed source build.
- **Reduction pass** (diff-sized, this round): nothing further to remove. `mounts.ts` holds one parser and one judge;
  the containment it uses is the check's own.
- **Gates** (on the round's code before the three corrections):
  - 111 of 111 touched rows red by assertion: every release row, and every row on a file this round changed;
  - the full suite green (114 files, 1,665 tests in the main glob, plus the coverage, spike and subset stages);
  - the tour passes (13 of 13);
  - typecheck and lint clean.

  After the three corrections, the seven mount rows are red again (7 of 7), and the full suite, the subset, the tour,
  typecheck and lint pass again, unchanged in count. A btrfs fixture's paths were then renamed for the leak gate, and
  the history rebuilt before the push. Main moved to `2f64be8` (docs and the audit exception's date) and is merged;
  the gates are rerun on the merged head.
  The first CI run on the merged head failed only because the end-to-end test was skipped on Windows, which this suite's
  runner counts as a failure (1,664 of 1,665 passed, none failed). The test now branches by platform: Linux asserts the
  refusal, and elsewhere it asserts the skip, with no mountinfo and the tree verifying.

---

## Round seven: the third fix round (on `1319925`)

What changed, and its tests; nothing else until the fix merges. The architect's review passed round six's docs text.

| Item | Change | Rule · rows |
|---|---|---|
| A. Containment by the identity of everything under the root | The listing's RI-8 walk, which already examines every entry under the root (uncovered directories included), records each directory's and file's device and inode against its listed path. `whereInRoot` finds a path, or any of its ancestors, among them, and keeps the path test. The check walks the root first, so the key set's test, RI-23's and the store files' all use it, and so do `sign`, `verify`, `payload` and `attach`. | RI-15, RI-23 · `release-identities-recorded` (new), `release-inside-by-identity` (now names the start and tool tests) |
| B. A refusal with an unknown root reads and writes nothing there | A refusal carries the containment the check knew. One made before the root is walked (`not-a-release`, a failed listing) reads no store file and writes its row to stderr. | RI-21, RI-23 · `release-refusal-unknown-root` |
| C. Windows names that collide | `caseCollisions` finds two environment names that are one name on Windows, before the frozen copy keeps one, and a verified start there refuses the pair by name. | RI-38 · `release-windows-env-collisions` |
| D. Docs matched to the code | RULES: containment by identity, with its cost; the refusal before the root is known; the host's own files (`OPENSSLDIR`'s default configuration, `/etc/ld.so.preload`); `--inspect-brk` and `--inspect-wait` as diagnostics; RI-38's named settings and Windows collisions; *No freshness* now names the off-box recomputation; the hard-link limit narrowed to a second name elsewhere outside the root. README and `SECURITY.md`: the settings RI-34 to RI-38 name, the rest the launcher's to leave unset; the host's files. | text, for review |

- **The walk's cost,** measured on the build host with a warm cache, the listing with and without identities:
  - the teaching tree: 675 identities, about 117 KB, listing 8.1 to 11.5 ms against 6.2 to 9.2 ms;
  - the large production-shaped tree: 8,763 identities, about 1.7 MB, listing 113.9 to 136.2 ms against 106.1 to
    117.0 ms.

  That is inside the start budget (250 ms and 2 s). A verified node keeps the map for its life, for RI-23's tests.
- **Red-proofs without privilege:**
  - a hard link outside the root to a file inside it is a real second name, used at start (a key set) and in every
    tool command (`sign`, `verify`, `payload` and `attach` with a key set; `sign` with a private key and with a listed
    manifest);
  - a second name for a directory, which needs a mount, is driven through the same function with an injected
    identity;
  - the unknown root: the core replaced by a link, with a corrupted signing key and a log inside the root. The row
    reaches stderr, which a read of the key would have prevented, and no log is made.
- `sign refuses a private key with a second name` now puts that second name outside the root. A second name inside
  is refused earlier, as inside the root, by identity.
- **The docs checked against the code:** a fresh read-only subagent confirmed every claim it could check from source.
  That covers the identity containment and the paths and commands that use it, the stderr-only refusal before the
  walk, the order of the store files' location, the win32-only collision refusal on a verified start, and that every
  cited row exists. Two imprecisions were corrected in RULES: which command tests which input, and where the collision
  refusal falls in the order. Node's own behaviour (`--inspect-brk` waiting, the host's files) is not checkable from
  the code and is stated as Node and the host do it.
- **Rows: 745 → 748.** Three added. 24 stubs regenerated, their context moved by the restructure. All 218 touched stubs
  build.
- **Reduction pass** (a fresh subagent; diff-sized over `1319925..`; record-only, so the parked head is the commit the
  architect spot-checks). Reduction pass (diff): −9 net (proposed, not applied) · 1 duplicate · 1 dead path · 0
  protected kept · 4 findings.
  - `whereInRoot`'s root-only fallback is dead, since every caller now passes the identities (−5).
  - The entry's and `prepare`'s `file-inside-root` messages are one text twice (−2).
  - Two closures in `runNode` only wrap `contains` (−1).
  - `ReleaseRefused`'s `this.contains = undefined` repeats its default (−1).
- **Gates:**
  - typecheck and lint clean;
  - the full suite green (113 files, 1,657 tests in the main glob, plus the coverage, spike and subset stages);
  - `npm run tour` passes (13 of 13);
  - 119 of 119 touched rows red by assertion, every release row and every regenerated non-release row.

  Main has not moved since `7734471`.

---

## Round six's flag-and-stop (resolved: the architect's review passed the docs text)

Everything round six asks of the builder is done, and the branch is parked. Two steps are not the builder's to take:
1. **The review of the docs text** for items A and C, which the fix round assigns to the architect: RULES *The limits*
   (*Two trust anchors outside the node*, *The boundary at run time*, *RELEASE_INTEGRITY=off with
   AUDIT_STORE=seam-only*, *Node's own diagnostic outputs*), `SECURITY.md`'s release-integrity bullet, and the README's
   *The launcher is the boundary for what runs before the node* and the deploy-loop paragraph of *The release recipe*.
   A fresh read-only check against the code ran first, and its four corrections are in (round six, below). It is not
   the review.
2. **The PR body.** The updated description is a file handed to the architect. The push path has no command that edits
   a pull request, so the body is the architect's to paste.

**The question:** does the text stand as written, or what should change? Any change comes back as a short round, then
the branch parks again.

---

## Round six: the second fix round after the external red team (on `a01e1d4`)

What changed, and its tests; nothing else until the fix merges. The gate confirmed section A's reading at 06:45 UTC:
whoever controls the node's environment and launch flags controls its launcher, outside what the in-process check can
promise.

| Item | Change | Rule · rows / text |
|---|---|---|
| A. The launcher is the boundary for what runs before the entry | RULES *The limits*, `SECURITY.md` and the README state the launcher (its environment, its flags, the file itself) as a trust anchor like the verifier, and the start-time refusals as diagnostics for an honest mistake. The README documents a hardened launcher with a sample systemd unit: a fixed environment, `--disable-sigusr1`, a read-only root, the unit outside the root. A verified start now also refuses `LD_PRELOAD`, `LD_AUDIT`, `LD_LIBRARY_PATH`, `DYLD_INSERT_LIBRARIES` and `DYLD_LIBRARY_PATH`, and Node's diagnostic outputs (`NODE_V8_COVERAGE`, profile, report, trace-event, heap-snapshot, diagnostic-directory and redirected-warning flags). RULES states that the root's other diagnostic outputs are the launcher's to keep out, and that `RELEASE_INTEGRITY=off` with `AUDIT_STORE=seam-only` is revealed only by `/health`. That combination is not refused: the tests and the teaching edition run that way. | RI-38 · `release-loader-environment-refused`, `release-diagnostic-outputs-refused`; the docs for review |
| B. No inspector, without a start-up window | Once the `SIGUSR1` listener is installed, an inspector already open (`inspector.url()`) refuses start. The documented launcher carries `--disable-sigusr1`. | RI-36 · `release-inspector-open-refused` (an inspector opened in-process before `runNode`, as a signal in the window would) |
| C. The deploy loop recomputes the digest off-box | RULES, README and `SECURITY.md`: the answer to a rewritten verifier is `release verify` (or `digest`) run off-box over the deployed tree. `/health`'s digest is a convenience, never evidence against the verifier. | docs, for review |
| D. Inside the root by device and inode | `whereInRoot` (`release/digest.ts`) decides every inside-root test by the resolved path and by each ancestor's device and inode: RI-15's key set, private key, payload and listed-manifest tests, the start check's key set, and RI-23. A bind mount's source is caught without privilege. | RI-15, RI-23 · `release-inside-by-identity` |
| E. Audit key files located before they are read | The entry locates the store's four files (log, anchor, both key files) right after the check, before the settings snapshot reads the keys. `recordRefusal` locates them before reading any. One inside the root is refused with its row on stderr, and nothing is read or written there. | RI-23 · `release-files-before-store` (now the entry's check; names the key-file test too), `release-refusal-record-outside-root` (names the corrupted-key test) |
| F. Windows environment names | `frozenEnv` upper-cases names on Windows, and every check, step 0's included, reads that one copy. | RI-38 · `release-windows-env-names` (the normalisation on both legs; end to end on the windows leg) |

- **A's documented launcher is proven as well as written.** A test reads the README's sample unit: its `ExecStart`
  carries `--disable-sigusr1` and the entry's absolute path, no `EnvironmentFile=` is read, and the root is
  `ReadOnlyPaths=`. It then starts a verified node with exactly the unit's flags: the node listens, and on POSIX a
  `SIGUSR1` opens no inspector. So the node's own refusals reject none of the documented path. A's other text and all
  of C are for the architect's review: RULES *The limits* (*Two trust anchors outside the node*, *RELEASE_INTEGRITY=off
  with AUDIT_STORE=seam-only*, *Node's own diagnostic outputs*), `SECURITY.md`'s release-integrity bullet, and the
  README's *The launcher is the boundary* and the deploy-loop paragraph of *The release recipe*.
- **The docs checked against the code before the architect's review.** A fresh read-only subagent checked every
  claim in A's and C's text against the source. It confirmed the refused flags and variables, the inspector behaviour,
  the Windows names, the commands and every setting in the sample unit. Four corrections followed:
  - "nothing is inherited" holds under `env -i`, not under systemd, whose manager environment is inherited; the README
    now says so and names `UnsetEnvironment=`;
  - the example of an unrefused diagnostic output is a core dump, not a crash report, which `--report*` refuses;
  - `SECURITY.md`: the check runs before any *other* covered module, the verifier's own running first;
  - "any OpenSSL setting" became the settings named in RI-34, and "every inside-root test" gained its exception, a file
    system that reports no inodes.

  The architect's review of the text is still to come.
- **D's red-proof without privilege.** Unprivileged user namespaces are off on the build host and on CI's ubuntu
  runners (AppArmor), so no test makes a real bind mount. The red-proof drives `whereInRoot` itself with two names that
  report one device and inode, which is the code path a bind mount exercises. On Windows `stat` reports the file index
  without privilege, so the test works there too. Not a flag-and-stop. A real bind mount in CI would need `sudo` in the
  test suite, which also runs on the build host, where the builder takes no `sudo`; so none is used.
- **The flag-and-stop checks:** no documented operator path uses a refused variable or flag (README, docs, the
  walkthrough). The device-and-inode test needs no privilege on Windows.
- **Test harness:** `cleanEnv` no longer passes the runner's own `LD_*`, `DYLD_*` or `NODE_V8_COVERAGE` to a test's
  node, as it already did not pass `NODE_OPTIONS`.
- **Rows: 740 → 745.** Five added. Nineteen stubs regenerated: their context moved, or their check moved into the
  entry. All 215 touched stubs build.
- **Reduction pass** (a fresh subagent; diff-sized over `a01e1d4..`; record-only, so the parked head is the one the
  architect spot-checks). Reduction pass (diff): −22 net (proposed, not applied) · 4 duplicates · 0 dead paths · 1
  protected kept · 5 findings.
  - `realFile` (`start.ts`) repeats `whereInRoot`'s resolve step; one shared helper in `digest.ts` would save about 10.
  - `insideRootRefusal`'s message is repeated by the entry's `file-inside-root` refusal; one export would save about 2.
  - `STORE_FILES` is a third copy of the store's file settings (with `audit/config.ts` and `operatorFiles`); one export
    would save about 3.
  - The "named in the environment" expression appears three times in `runNode`; one helper would save about 4.
  - Nothing is dead. The `frozenEnv` platform parameter is the Windows test seam.
- **Gates:**
  - typecheck and lint clean;
  - the full suite green (113 files, 1,652 tests in the main glob, plus the coverage, spike and subset stages);
  - `npm run tour` passes (13 of 13);
  - 116 of 116 touched rows red by assertion, every release row and every regenerated non-release row.

  Main has not moved since `7734471`.

---

## Round five: the architect's review of round four (passes, one regression fixed)

- **The regression:** round four sent every `file-inside-root` refusal to stderr only. When the log and the anchor are
  outside the root and another operator file is inside it, the refusal must be the durable row (D1, ruled).
- **The fix (RI-23):** the check is split at the store.
  - Before it opens, only `AUDIT_LOG` and `AUDIT_ANCHOR` are tested. One inside the root is refused to stderr and
    never written.
  - Once it is open, every other operator file is tested, and its refusal is the durable `release-refused` row after
    `manifest-loaded`, as before round four. AU-23 says so.
- **Red-proofs, one for each side:**
  - log outside: "a manifest inside the distribution root, with the audit log and anchor outside, refuses start with
    the durable release-refused row". The store holds `manifest-loaded` then `release-refused`, and `audit verify`
    finds nothing. Rows `release-file-inside-root-durable` (new) and `release-operator-files-outside-root` (its stub
    now deletes the after-store comparison);
  - log inside: the `AUDIT_LOG` and `AUDIT_ANCHOR` tests: no file is made, and the tree digests as signed. Row
    `release-files-before-store` (its stub now deletes the before-store check, after which the log is written before
    the refusal).
- **Rows: 739 → 740.** Seven stubs regenerated: three change their meaning with the split, as above, and four only
  moved. All 40 stubs on `start.ts` build.
- **Gates:** the full suite green (113 files, 1,645 tests in the main glob, plus the coverage and spike stages); 111 of
  111 touched rows red by assertion, every release row and every regenerated non-release row. Main has not moved since
  `7734471`.

---

## Round four: the fix round after the external red team (on `e97562d`)

What changed, and its tests. No other narrative here until the fix merges.

| Item | Change | Rule · rows |
|---|---|---|
| A refused start writes nothing into the root | The inside-root test runs on every operator path before the audit store opens, in `prepare`. The refusal of a tree that does not verify skips a log or anchor inside the root (`recordRefusal`). In both, the row is the stderr line. | RI-23 · `release-files-before-store`, `release-refusal-record-outside-root`; `release-operator-files-outside-root` names the new tests |
| No OpenSSL configuration or engine setting on a verified node | `--openssl-config`, `--openssl-shared-config` and `--openssl-legacy-provider` (command line or `NODE_OPTIONS`; `node --help`), and `OPENSSL_CONF`, `OPENSSL_MODULES` and `OPENSSL_ENGINES`, refuse start by name. Measured on Node 24.21.0: a configured provider loads while the process initialises, before the entry runs. So, like the module-loading flag refusal, this stops the node from serving on such a configuration rather than unloading code. | RI-34 · `release-openssl-refused` |
| No inspector on a verified node | Every `--inspect*` and `--debug*` flag refuses start by name. The entry installs a `SIGUSR1` listener before the check; measured on Node 24.21.0, Node then opens no inspector on the signal, so the launcher is unchanged. Windows has no `SIGUSR1`. | RI-36 · `release-inspector-refused`, `release-sigusr1-listener` |
| Workers and child processes outside the pool | Stated, with a CI tripwire, not wrapped. The tripwire records every module the node loads at start: none but the pool, the check and the worker's module names `worker_threads`, and none names `child_process`. A faithful `Worker` wrap would rewrite `workerData` and `eval` for workers no shipped code starts, and a child process cannot be held in-process. | RI-37 · `release-tripwire-worker`, `release-tripwire-child-process` (each plants one) |

- **The inspector and CSR-WO-1007c.** That work order's ruling kept `--inspect-brk` and `--inspect-wait` allowed, as the
  operator's choice. The refusal here applies to a verified node only. Under `RELEASE_INTEGRITY=off`, the development
  setting, a debugger is still allowed, and the test says so. No documented operator path is broken, so this is not a
  flag-and-stop.
- **Rows: 732 → 739.** Seven added. Ten stubs regenerated: their context moved, and their controls are unchanged.
  `entry-preloads-from-node-options` now edits the shared `flagsNamed`. All 209 touched stubs build.
- **Main** has not moved since `7734471`, which round three merged.
- **Gates:**
  - typecheck and lint clean;
  - the full suite green (113 files, 1,644 tests in the main glob, plus the coverage, spike and subset stages);
  - `npm run tour` passes (13 of 13 steps);
  - 110 of 110 touched rows red by assertion, every release row and every regenerated non-release row, and the six
    rows near the moved docblock re-run red after it.
- **Reduction pass** (a fresh subagent; diff-sized over `e97562d..`). Reduction pass (diff): −19 net (proposed) · 3
  duplicates · 0 dead paths · 0 protected kept · 3 findings.
  - **Applied, as a defect rather than a reduction:** a docblock left above the new function instead of the one it
    documents, `releaseStarted`. Moved back; comment only.
  - **Proposed, not applied:**
    - `insideRoot` repeats `start.ts`'s `realFile`. One `realFile` in `release/digest.ts` would save about −13, and
      would drop `insideRoot`'s fallback to the raw path. Every operator path is absolute, so that fallback is never
      relative.
    - Prose restating RI-23, RI-34 and RI-36 in three comments, about −6.

---

## Round three: the architect's review of round two (passes), two small steps

The gate confirmed the ruling at 02:22 UTC: seal at the loader, the read-only root as the documented boundary, and
`package.json` steering as a stated limit. No further adversarial pass from the builder: the external red team is next.
- **The offered hardening, applied (RI-33).** The resolve hook refuses a `file:` URL that carries a search or a hash,
  which Node would evaluate as another module. It is one line in `heldModules`, carried into the worker with the rest.
  The red-proof is in the resolve test, with its own row `release-resolve-no-search`. `release-resolve-listed`'s stub
  was regenerated, its context having moved. RULES drops the "evaluated again under another URL" limit.
- **Kept as a stated limit:** `node:sqlite`'s extension loader and `process.getBuiltinModule`.
- **Live main merged** (`7734471`, docs: the roadmap's P8) with a merge commit, `0984729`. It merged cleanly.
- **Gates:**
  - typecheck and lint clean;
  - the full suite green (113 files, 1,638 tests in the main glob, plus the coverage, spike and subset stages);
  - 102 of 102 touched rows red by assertion: every release row and every regenerated non-release row.
- **Rows: 731 → 732.**

---

## Round two: the architect's ruling on PR #142 (issue comment 7537650813), built

**Ruled:** options 1 and 3 together, with 1 as default-deny rather than another patch. RI-32, D1 and D2 confirmed.
`package.json` metadata accepted as a stated limit. R1 to R3 applied; R4 kept (the RI-27 re-check stays). The gate
holds the boundary question; the external red team waits for its answer.

**Built:**
| Ruling | Where | Rule · row |
|---|---|---|
| A resolve hook, default-deny, in the node and its workers: every resolution lands on a `node:` built-in or a listed `file:` URL that is not a native addon; anything else is refused by name | `release/start-check.ts` (`heldModules`: one self-contained source for both hooks, carried into the worker's bootstrap) | RI-33 · `release-resolve-listed` |
| No `.node` file in a release (any case) | `release/digest.ts` | RI-34 · `release-no-addons` |
| Workers with `--no-addons` | `release/start-check.ts` (`spawnWorker`) | RI-34 · `release-worker-no-addons` |
| `process.dlopen` replaced once the check passes | `release/start-check.ts` (`holdLoads`) | RI-34 · `release-dlopen-refused` |
| Start refused with the compile cache on (`NODE_COMPILE_CACHE`, or `getCompileCacheDir()`), named | `node/cli.ts` | RI-35 · `release-compile-cache-refused` |
| The re-test's addon demonstration as a red-proof, deterministic in a real release tree | `release-start.test.ts` | RI-33 (see below) |
| The read-only root as the boundary and the documented deployment; the remaining limits with their worst cases; the release-candidate status of `registerHooks` | RULES (*The limits*, RI-32), `SECURITY.md`, README *Deploy on a read-only root* | — |
| R1 one path-or-URL parser (`pathOrFileUrl`); R2 one `frozenEnv`; R3 the health value through the constructor | `node/names.ts`, `node/settings.ts`, `node/cli.ts`, `node/start.ts`, `release/start-check.ts` | — |

**The demonstration as a red-proof, and why it has no row of its own.** The signed edition entry moves validator's
`assertString.js` aside and plants `assertString.node`. Each schema worker's extensionless `require` then reaches
it. In the real release node:
- the resolution is refused in the worker;
- the pool's re-check finds the tree changed, writes `release-drift` and stops the node.

Traced with strace: no worker opens the `.node` file. The boundary is layered (RI-33, then `--no-addons`, then RI-27),
so no single layer's stub turns it red. Each layer has its own direct red-proof and row. My first version of the test
waited on the process's output, which `startProcess` captures only until the node listens. It now reads the drift
from the durable audit log.

**Rows: 726 → 731** (five added, each one hunk, all 201 touched stubs build). 13 stubs were regenerated: their context
moved with R1 to R3 and the hooks, and their controls are unchanged. `settings-env-is-a-copy` now deletes the copy at
`frozenEnv`'s call in `captureSettings`.

**The narrow pass, its stop rule fixed in advance by the architect:** unlisted code running flags and stops;
metadata steering between listed files is the stated limit, recorded and not patched. Result below (§5, round two).

---

## The first flag-and-stop: RI-32 did not hold every load path (ruled in issue comment 7537650813; see round two above)

**The stop rule, set before the re-test (§5):** if a fresh pass finds one more load path RI-32's hook misses, flag
and stop rather than patch a fourth round. It found two. Part A's link family is the precedent: each round in this
family finds the next path, through the window, then modules, then addons and the cache.

**What is open:**
- **A native addon bypasses the load hook.** `module.registerHooks`' load hook never runs for a `.node` file: Node
  passes it to `process.dlopen` (re-tested here with a hook that logs every load: no load call, and the addon's code
  ran). CommonJS tries `.node` after `.js` for an extensionless `require` (validator's files use them), and every
  schema worker re-reads its modules at spawn.
- **The demonstration:** an outside process that polls the node's thread count moves a listed `.js` aside, plants an
  addon, and the addon restores the tree. Run against an honest, unchanged, signed tree, it got native code into the
  verified node 3 of 3, with `/health` reporting `verified` and the tree digesting as signed afterwards.
- **The V8 compile cache** (`NODE_COMPILE_CACHE`, an operator setting, not refused at start) supplies code after the
  hook has passed the listed source. This needs write access to the cache directory, outside the root.

**The question: which boundary holds a tree-writer, given that self-attestation is in-process?**
1. **Close the paths found.**
   - Start workers with `--no-addons`; replace `process.dlopen` in the main thread once the check passes, or
     require `--no-addons` on the command line. Both refusals were measured by the re-test.
   - A resolve hook that refuses any unlisted `file:` URL: it fires for `.node`, and it would also answer the
     `package.json` question below.
   - A release holds no `.node` files (a RULES rule the digest enforces).
   - Refuse start when the compile cache is on.

   Cost: about a day. Risk: this is the fourth round in one family. Node's loader has other side doors (source maps,
   cjs-module-lexer reads; unrun), and the next pass may find one.
2. **Node's permission model** (`--permission` with `--allow-fs-read` scoped). Read-only grants do not stop a
   tree-writer's process, and the node needs its own reads, so it does not obviously help. Named for completeness.
3. **State it as a limit and lean on the deploy loop.** The off-box comparison cannot see a swap-and-restore. That
   contract would need a read-only root instead: an immutable deploy (a read-only bind mount or an image layer), so
   that a tree-writer is out of the threat model at run time.

**The builder's recommendation:** 1 and 3 together. Close the paths found, and make the read-only root the documented
deployment, with RULES saying plainly that self-attestation is a check on drift and tampering at rest, and a
read-only root is what stops a live tree-writer.

**What is parked:** everything in §1, RI-32 included (it closes the module-swap race the first pass won), with RULES
and `SECURITY.md` stating the open gap. The external red team should wait for this ruling, or be told the gap is
known.

**For the gate and the architect, first:**
1. **RI-32 was built beyond the WO's text, and is decision-needed: confirm.** The adversarial pass won the window
   between the check and the load 3 of 3, and nothing afterwards could see it: the health route, the re-check and the
   off-box comparison all saw the signed bytes again. The fix is an in-process load hook (`module.registerHooks`,
   "Stability: 1.2 - Release candidate" on the pinned Node 24). It holds every module's bytes, in both threads, to
   the listing. §2, F1.
2. **Resolution metadata is outside the hook. decision-needed** (folds into the flag-and-stop's option 1). A `package.json` swapped in the window and back
   could steer a specifier to another *listed* file (`exports`, `imports`, `main`), or change how a listed file is
   read (`type`). It cannot run unlisted bytes. The choice is to accept it as stated, or to add a resolve hook that
   re-resolves against the hashed `package.json` bytes: a second resolver beside Node's. §2, F1, and the re-test's
   evidence in §5.
3. **A refused start's row is durable** (an amendment to §0, decided before building). §0.
4. **RI-25 is read as the node's own audit signing key** (kid and key). The node holds no checkpoint allowlist; that
   is `audit verify`'s, off the node. §2, D2.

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

## 1. What was built

| Item | Where | Rules |
|---|---|---|
| The check at start, before any covered module but the verifier; the rest of the core by `import()` after it | `node/cli.ts`, `release/start-check.ts`; moves to `node/{names,manifest-file}.ts`, `pinning/manifest-error.ts` | RI-18 |
| Refusal by name, every reason; refuse, never throw; printable | `release/start-check.ts`, `release/digest.ts` (`printable`) | RI-19, RI-28 |
| `RELEASE_INTEGRITY=off` explicit; every start path holds to it | `release/start-check.ts` (`releaseSettingsFrom`), `node/start.ts` (`prepare`) | RI-20 |
| The rows: `release-verified`, `release-integrity-off`, `release-refused` (durable), `release-key-expiring`, `release-drift`; AU-26 table, AU-23 | `node/start.ts`, `node/cli.ts`, `audit/policy.ts`, `audit/RULES.md` | RI-21, RI-26, RI-27 |
| `/health`'s `release`: digest, commit, window end, ends-within-14-days at request time | `transport/server.ts` | RI-22 |
| The key set and every operator file outside the root | `release/start-check.ts`, `node/start.ts` | RI-23 |
| Kids derived from keys; `release enroll` | `release/keys.ts` | RI-24 |
| Release and audit keys apart | `node/start.ts` | RI-25 |
| The schema worker's replacement re-checks the digest; a drift stops the node, during start too | `transport/schema-pool.ts`, `node/start.ts` | RI-27 |
| The block's shape held without the schema | `release/sign.ts` | RI-29 |
| `release payload` and `release attach`: the hardware signing path | `release/cli.ts` | RI-30 |
| The rotation path | README, RULES | RI-31 |
| What loads is what was hashed: the load hook, in the node and in its workers | `release/start-check.ts` (`heldLoad`), `transport/schema-pool.ts` | RI-32 |
| Fold-ins: one resolver (`realpathSync.native`) for the root and every path; R2 (the manifest-link check, its bullet, test and row removed); the K1 red-proof asserts RI-15's refusal; R1; R3; a slot named `node_modules`; a directory the resolver places elsewhere (the volume-GUID junction) | `release/cli.ts`, `release/digest.ts` | RI-3, RI-8, RI-15 |
| The p1-exit flake: burst counts summed across rows, never one 60-second window assumed | `packages/teaching/test/p1-exit.test.ts` | — |
| Docs: README *Release and verify* (the recipe, the launcher, the hardware signing flow, the YubiKey PIV setup, which signing paths verify, the rotation runbook); architecture §5 §6 §8; `SECURITY.md`; roadmap | — | — |

## 2. Decisions and flags

- **F1 · the window between the check and the load · decision-needed: confirm RI-32, and rule on resolution.**
  - **Found:** the adversarial pass (§5) swapped a handler in after the check and back after the load, and won 3 of
    3. The gap between hashing a file and loading it was 25 to 245 ms under strace.
  - **Why it mattered:** §0 and RULES had stated this window as "milliseconds", answered by the off-box comparison.
    Both were wrong. Restoring the signed bytes hides the swap from the comparison.
  - **Built (RI-32):** a synchronous load hook, registered by the entry right after the check, in-process with no
    flag. Every module loaded from then on must be a listed path, and the bytes Node evaluates must have the listed
    SHA-256.
    - Proven before building: a hook's changed source is what runs, for an ES module, a CommonJS module imported from
      one, and a nested `require`.
    - The schema worker starts from an `eval` bootstrap carrying the hook's own source text, since synchronous hooks
      are not inherited by workers.
    - The API is "Stability: 1.2 - Release candidate" from Node 24.13.1; the pinned Node is 24.21.0.
  - **Not covered:** `package.json` resolution metadata, and the core's two `fs` data reads (RULES, *The limits*).
  - **Stop rule, set before the re-test:** one more missed load path flags and stops.
- **D1 · the durable refused row** · §0's amendment · the audit store's closure has no z-schema, so it joined the
  verifier closure and a refusal is written to the store. · decided before building; confirm.
- **D2 · RI-25's reading** · the WO says "a release kid or key that is also in the audit checkpoint allowlist". The
  node holds no allowlist, so start compares the release key set with the node's own audit signing key, by kid and
  by public key. · decision-needed: confirm, or name the allowlist the node should read.
- **D3 · `RELEASE_INTEGRITY=off` with `CLEARSEAL_RELEASE_KEYS` set refuses start**, after AU-22's precedent: a
  configured control is never silently ignored. · informational.
- **D4 · the root is the entry's own**, `<root>/node_modules/@clearseal/core/dist/node/cli.js`, by the one resolver.
  It is not an operator setting, so the check cannot be pointed at one tree while another runs. · informational.
- **D5 · operator files inside the root** (the adversarial pass) · RI-23 now refuses the manifest, window policy, audit
  log and anchor, audit keys and CA file inside the root, as well as the key set. · informational.
- **D6 · the one resolver on Windows** · the kickoff's flag-and-stop was "if Windows differs". It does not differ in
  the rule. On Windows the system resolves `..` by its spelling before the file system sees it, and
  `realpathSync.native` gives that same file. The test asks the OS which file it opens at the spelling, and holds the
  tool to it on both legs. Both legs green (§7). · not flagged.

## 3. Rows, stubs and pins

- **Rows: 696 → 726.** Removed: `release-manifest-not-link` (R2), with its stub and lock line. Added: 31
  `release-*` rows, each one hunk, generated from the committed tree in a scratch worktree, and each build-checked
  (all 196 stubs touching a changed file build).
- **Every touched row is RED on the build host:** 92 of 92, the whole release family and every regenerated
  non-release row. The last miss, `release-drift-while-starting`, is described below.
- **Part A's rows carry the start red-proofs too.** `release-digest-compared`, `release-signature-verified` and
  `release-out-of-window` also name the start tests, since their stubs let a tree through at start.
  `release-unknown-kid` and `release-empty-refused` do not: their stubs leave start refused for another reason.
- **Regenerated, the controls unchanged:** 23 stubs of other work orders whose code moved or whose context changed.
  Their `touches` follow the code: five to `node/manifest-file.ts`, two to `node/names.ts`. `entry-captures-before-
  edition` now plants its early import before the frozen copy, which is where the snapshot is taken.
- **Exemptions (four):**
  - RI-30's 64-byte check (a layer over RI-11's form);
  - RI-8's directory-resolves-here (cannot be made on a Linux runner; the windows leg proves it);
  - RI-18's not-a-release (a layer over RI-1);
  - RI-15's bounded regular-file read (no red by assertion on a read that never ends).
- **Misses found and fixed, not hidden:**
  - four stubs first broke the build: an `&& false` or `|| true` defeated TypeScript's narrowing;
  - `release-refused-row-store`'s test parsed an empty log and threw a `SyntaxError`;
  - a name collision ("a forged signature is refused" in two files);
  - `release-drift-while-starting`, twice: a started node kept the test alive until the 240 s timeout (CI shard 17),
    then an assertion whose `actual` was the transport could not be carried into the runner's report.
- **Pins unchanged; no new dependency.** `pins/` is untouched, and `package.json` and the lockfile are unchanged.

## 4. Gates

`npm run typecheck` and `npm run lint` clean; the full suite green on the build host (113 files, 1,629 tests before
RI-32; 1,632 at the parked head); `leak-gate --tree` and `--history` clean. A key-format literal in a test (an OpenSSH armour
header) tripped the history gate once. The test now has `ssh-keygen` make the key, and the unpushed branch was
squashed before its first push, so no commit carries the literal.

## 8. Found here, belonging elsewhere

- **Architecture §9's open question** (self-attestation) is answered by the gate's ruling of 2026-12-08 and is now
  stale, as are the changelog rows' "unenforced". These are the architect's documents; left as they are.
- **RI-25 covers the audit signing key only.** A provenance signing key enrolled as a release key is not caught.
  Its domain label differs, so a cross-use signature would not verify. Unverified; noted for the provenance owner.
- **The re-check reads a tree read error as drift** (RI-27, stated). A distinct `release-recheck-failed` row would
  name the cause; backlog under the scope test, since it fails closed.
- **The re-check's cost on large trees**, about 0.35 GB/s on the event loop, is stated in RI-27. Coalescing or moving
  it off the loop is backlog unless a large edition appears.

## 5. Adversarial passes (fresh subagents, read-only, loopback only)

**Round 1, at `ba0b512`: three lenses, run in parallel.** Ordering and what runs (Opus); keys and the signing tool;
configuration, audit and health.
- **Fixed:**
  - **The load window, F1 (medium):** a handler swapped in after the check and back after the load, won 3 of 3.
    Fixed by RI-32.
  - **A manifest inside the root accepted (low):** closed by RI-23's `file-inside-root`.
  - **Refusals echoed a tree-writer's file names raw (low):** a newline or an escape sequence forged a line or drove
    the terminal. Fixed by RI-28's `printable`.
  - **An audit log inside a covered package (low):** the node refused its own restart and reported a false drift.
    Fixed by RI-23.
  - **A drift found before the transport was held did not stop the node (low).** Fixed in `hold()`.
  - **The tool read `/dev/zero` until it aborted (low).** Fixed by `readInput`.
- **Stated, not fixed:**
  - the re-check's cost on large trees;
  - a tree read error counted as drift;
  - a hard-linked key set (operator-made; part A's record);
  - the provenance key against RI-25 (unverified);
  - AU-23 and RI-20 wording (both corrected).
- **What held:**
  - nothing covered is evaluated before the check (strace);
  - every file the node opens is listed (626 opens);
  - every probe path planted was refused or changed the digest;
  - no forgery, malleability or kid confusion verifies;
  - no check and read disagree;
  - no start path runs unverified without an explicit `off`;
  - `/health` carries no key and no kid.

**Re-test of RI-32, at `d0bb77e` (Opus), with the stop rule set first.** It found the addon and compile-cache paths
above, so the stop rule applies. It also measured the `package.json` limit, as evidence for the gate:
- pointing the teaching edition's or z-schema's entry at another listed file only refuses or crashes;
- a legacy `main` in safe-regex2 that escapes its package (`../validator/...`) turns z-schema's ReDoS guard off.
  Every schema is signed, so the worst it buys is a start-time denial of service;
- workers re-read several `package.json` files at every spawn, so that window reopens for the node's whole life.

**What held:** an honest signed node starts and its worker validates through the bootstrap; JSON and WASM loads reach
the hook; every worker the pool starts goes through the bootstrap.

### Round two: one fresh narrow pass (Opus) at `8913b70`, under the architect's stop rule

**UNLISTED CODE RAN: no.** No route got unlisted bytes evaluated as JS or native code, in the main thread or a
worker. The stop rule does not fire. WASM was not tested.
- **Refused, each in a signed tree with the real `holdLoads` and `spawnWorker`:**
  - changed bytes, as `load-differs`: an ES module, a CommonJS re-export's target, a nested `require`, `require()` of
    an ES module, JSON, a query URL after a rewrite, and a hard link to unlisted bytes;
  - symlinked files and directories, as `resolve-refused`;
  - `.node` and `.NODE` reached by an extensionless `require`;
  - the main thread's `dlopen`, as `native-code`; and in the worker, `ERR_DLOPEN_DISABLED`;
  - unlisted files and `data:` URLs, in the worker;
  - a start with `NODE_COMPILE_CACHE` set, by name.
- **A real signed node rewriting 134 CommonJS files, then 67 of z-schema's, after the check:** `release-drift`, the
  node stopped, and no marker ran.
- **The honest node:** listens, `/health` answers 200, and a worker validates. Under strace, after the listing, it
  opened only module files, `package.json` files and the manifest schema. There was no `execve` and no `.node` open.

**Two low findings, recorded and not patched under the ruling (no unlisted code):**
- **`node:sqlite`'s extension loader** loads native code past `dlopen` and `--no-addons`, and
  `process.getBuiltinModule` reaches built-ins without either hook. Only listed code can call it, and none imports
  sqlite. Stated in RULES, *The limits*.
- **A listed module evaluated again under a `?query` or `#fragment` URL.** These are the listed bytes, hash-checked.
  I re-ran it here: 3 evaluations. Refusing a `file:` URL with a search or hash would be a two-line hardening,
  offered for the architect, not applied. Stated in RULES.

**Metadata steering (the stated limit):** an `exports` target with `?fresh=1` yields a second copy of a listed
module. A legacy `main` crosses packages. Of the listed files steering could reach that act when imported, the worst
prints help and exits: a denial of service.

## 6. Reduction pass (a fresh subagent; diff-sized; record-only)

Reduction pass (diff): −17 net (proposed, **not applied**) · 3 duplicates · 0 dead paths · 0 protected kept · 4
findings. They are not applied because the branch is parked at a flag-and-stop, and the attacked head stays the
parked code (part A's practice).
- **R1 · one parser in three places.** The "absolute path or `file:` URL" parser is in `pinnedPathFrom` (`settings.ts`),
  `manifestPathFrom` (`names.ts`) and `releaseSettingsFrom` (`start-check.ts`): the same regex, the same `new URL`
  try/catch, the same message. One export from `names.ts`, already in the verifier closure, would serve all three.
  About −16. Checked against the code.
- **R2 · the frozen environment copy is built twice**, in `runNode` and in `captureSettings`. One `frozenEnv()`. About
  −2.
- **R3 · `#release`'s `{ integrity: "off" }` default is always overwritten** before any read. Pass the health value to
  the constructor. −1.
- **R4 · the RI-27 re-check against the RI-32 hook** (a ruling, not a cut). The hook stops drifted module code in a
  replacement worker. The re-check also catches a changed file that is not a module, names it with `release-drift`,
  and stops the node. About −45 lines if the gate rules tree-wide drift detection after start unwanted. Under the
  scope test this is backlog.
- **Kept as deliberate, unlabelled:** two derivations of the root (`releaseRoot` by the kernel's resolver, `urlRoot`
  as Node's URLs spell it), for Windows' short names; `resolvedNew` against `realFile` (one throws, one falls back).
  The owner may label them.

### Round two (a fresh subagent; diff-sized over `5ddc387..`; record-only)

Reduction pass (diff): −7 net (proposed, **not applied**: the attacked head stays the parked code) · 3 duplicates ·
0 dead paths · 0 protected kept · 3 findings.
- **In `heldModules`' resolve hook,** the `.node` test appears twice and `url.startsWith("file:")` three times.
  Hoisting them saves copies but no lines.
- **The resolve and load wrappers in `holdLoads`** are one try/catch. A `guard(reason, fn)` would save about 4 lines.
- **Prose:** the `spawnWorker` comment and `heldModules`' docblock restate RI-32 to RI-34. About −3.

**Layered, kept:** the resolve hook against `--no-addons` and the `dlopen` replacement; the digest's `.node` refusal
against the hook's (the hook's source must be self-contained); the compile-cache environment test against
`getCompileCacheDir()`. **Checked clean:** one `pathOrFileUrl` (three callers), one `frozenEnv` (two), one copy of the
hook logic, and no dead `ReleaseRefusal` member.

## 7. CI

**Green at the parked code head `6b36921`** (PR #142, run 48207367663):
- both test legs, ubuntu and Windows (`npm run check`);
- all 22 control-deletion shards, 726 of 726 rows red by assertion;
- the self-test, `release-recipe`, the leak gate, `audit`, `sbom`, the as-walkthrough and provenance.

The two "dev/as-harness: the audit did not complete" annotations also appear on `main`'s latest run, so they are
not this branch's.
- **The recipe digest is equal on both legs:** it begins `ba0321a75a0fd749`.
- **The volume-GUID junction, carried from part A:** on the windows leg, `lstat` reports a junction to
  `\\?\Volume{...}\` as *a directory*, as part A reasoned from libuv. RI-8's `lstat` refusal alone would have walked
  into it. The kernel-resolver check (RI-8) refused it.
- **The first push (`2e2227e`) had one shard red:** `release-drift-while-starting` timed out under its stub (§3).
  Fixed in `db4a495` and `48f44f4`.

Commits after `6b36921` change `FEEDBACK.md` only.

**Round two: green at the parked code head `070f547`** (PR #142, run 48213517853):
- both test legs;
- all 22 control-deletion shards, 731 of 731 rows;
- the self-test, `release-recipe`, the leak gate, `audit`, `sbom`, the as-walkthrough and provenance.

The recipe digest is equal on both legs (it begins `bee4309968ed3145`). The volume-GUID junction is again reported
as a directory by `lstat` on Windows and refused by RI-8. Commits after `070f547` change `FEEDBACK.md` only.

**Round three: green at `5d264c8`** (PR #142, run 48222667612; the head carries the merge of main, `0984729`):
- both test legs;
- all 22 control-deletion shards, 732 of 732 rows;
- the self-test, `release-recipe`, the leak gate, `audit`, `sbom` and the as-walkthrough.

The recipe digest is equal on both legs (it begins `9f30207be72bf064`). Commits after `5d264c8` change `FEEDBACK.md`
only.

**Round four: green at `0274947`** (PR #142, run 48231424959):
- both test legs;
- all 22 control-deletion shards, 739 of 739 rows;
- the self-test, `release-recipe`, the leak gate, `audit`, `sbom` and the as-walkthrough.

The recipe digest is equal on both legs (it begins `878945487b10e069`). Commits after `0274947` change `FEEDBACK.md`
only.

**Round five: green at `1ff4c99`** (PR #142, run 48239956259):
- both test legs;
- all 22 control-deletion shards, 740 of 740 rows;
- the self-test, `release-recipe`, the leak gate, `audit`, `sbom` and the as-walkthrough.

The recipe digest is equal on both legs (it begins `60ef1f304af19809`). Commits after `1ff4c99` change `FEEDBACK.md`
only.

**Round six: green at `34c7cbb`** (PR #142, run 48248495101):
- both test legs, the windows leg including F's end-to-end refusal of a lower-case `openssl_conf`;
- all 22 control-deletion shards, 745 of 745 rows;
- the self-test, `release-recipe`, the leak gate, `audit`, `sbom` and the as-walkthrough.

The recipe digest is equal on both legs (it begins `39ca8b3cf407b217`). Commits after `34c7cbb` change `FEEDBACK.md`
only.

**Round six, the parked head:** CI runs on the pushed head itself, and its result is recorded in the PR description file,
so the parked head is the commit CI checked. At `34c7cbb`, the round's code head, CI was green on both legs with 745 of
745 rows (run 48248495101). The launcher test's first push (`7396823`) failed on the windows leg: a CRLF checkout of
the README defeated the test's parse of the sample unit. The test now normalises line endings (run 48249806586 shows
the failure; every other job was green, 745 of 745 rows).
