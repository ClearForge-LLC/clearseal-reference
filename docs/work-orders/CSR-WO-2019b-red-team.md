# CSR-WO-2019 part B — the external red team's fix rounds (PR #142)

> **Status: published 2026-12-13, after the fix merged (`06ec248`).** These four fix rounds went to the builder
> privately while PR #142 was open, under the gate's rule for red-team findings: fix first, then publish. They are
> published as written, with only each round's status line replaced. The findings, the fixes and the gate's rulings
> are summarised in `docs/architecture.md` §10 (2026-12-13).

The rounds, in order: the verification passes at `e97562d` (round 1); two attack-style passes at `a01e1d4` (round 2);
a narrow re-test at `1319925` (round 3); a small check of round 3's fixes at `9b8d00e`, and the gate's ruling on
stacked mounts (round 4). The final head was `001611a`.

---

## Round 1: The external red team's fix round

> Written 2026-12-09, private until the fix merged; published 2026-12-13. Built on top of `e97562d`.


**Branch:** `wo/CSR-WO-2019b` (PR #142), on top of `e97562d`. **Grounds:** the external red team at `e97562d`, two
verification passes against real signed recipe trees. Nothing Critical, High or Medium; the control's guarantees held.
These are the Low findings and one hardening item, each fixed with a red row or stated as a limit.

### 1. Fixes

1. **T1 (Low): a refused start never writes into the root.** With `AUDIT_LOG` or `AUDIT_ANCHOR` inside the release root,
   start is refused by name, but `prepare` opens the store and appends `manifest-loaded` and `release-refused` (or a
   checkpoint) into the root first, so the digest changes and the next, corrected start refuses `digest-differs` until
   the file is removed by hand. `recordRefusal` does the same for a tampered tree whose log is configured inside the
   root. Run the inside-root test on every configured operator path **before** the store is opened, in `prepare` and in
   `recordRefusal`; when a path is inside, the refusal goes to stderr (and the seam line), never to that path. Red-proof:
   a refused start with each of `AUDIT_LOG` and `AUDIT_ANCHOR` inside the root leaves the tree's digest unchanged and
   creates no file; a deletion row. Reword RI-23 to match.
2. **L1 (Low): no native code through an OpenSSL config.** `--openssl-config=<cnf>`, `OPENSSL_CONF=<cnf>` and
   `NODE_OPTIONS=--openssl-config=<cnf>` with a provider section naming a shared object outside the root started a
   verified node with native code loaded. Refuse at start, with the other flags and by name: `--openssl-config`,
   `OPENSSL_CONF`, `--openssl-shared-config`, and any other OpenSSL configuration or engine setting Node honours (list
   them in RULES from Node 24's documentation). Red-proof for each spelling; a deletion row. RI-34 and *The limits* then
   read true as written.
3. **L3 (hardening): no inspector on a verified node.** `SIGUSR1` opened the inspector on `127.0.0.1:9229` on a
   verified node, and `--inspect` started without refusal. An inspector port on loopback is reachable by any local
   process, not only the node's user. Refuse at start every `--inspect*` and `--debug*` flag and `NODE_OPTIONS`
   spelling. For `SIGUSR1`: measure whether installing a listener in the entry, before the check, keeps Node from
   opening the inspector on Node 24; if it does, install it (and say so in RULES); if not, make `--disable-sigusr1`
   part of the documented launcher in the README and refuse start when it is absent from `process.execArgv`. Red-proofs
   and rows.
4. **L2 (Low, latent): workers and child processes outside the pool.** A `Worker` or child process started by listed
   code other than the pool gets no hooks (and a main-thread `Worker` gets no `--no-addons`). Today no shipped listed
   code does it. Either route every `Worker` constructed after the check through `spawnWorker` (wrap
   `worker_threads.Worker`), or state it in *The limits* with a CI tripwire: a test over the recipe tree that fails if
   any covered file other than the two known ones constructs a `Worker`, or imports `node:child_process` from the node's
   start path. Say which you built and why; the wrap is preferred if it is small and both threads keep their hooks.

### 2. Acceptance

- Each item has its red-proof and a deletion row, red by assertion; CI green on ubuntu and Windows; `npm run tour`
  passes; main merged with a merge commit if it has moved.
- FEEDBACK gets a section for this round (no findings narrative beyond what the fix needs to say), the reduction pass,
  and the updated PR description in a file for the architect.
- No new adversarial pass of your own: the architect runs a spot-check of these four items after you park.

### 3. Flag-and-stop

Stop if refusing an inspector or OpenSSL setting would break a documented operator path, or if the `Worker` wrap would
change what the pool's workers load.

---

## Round 2: The second external red team's fix round

> Written 2026-12-09, private until the fix merged; published 2026-12-13. Built on top of `a01e1d4`.


**Branch:** `wo/CSR-WO-2019b` (PR #142), on top of `a01e1d4`. **Grounds:** two attack-style passes (what runs; trust and
refusal) at `a01e1d4` against real signed recipe trees. One High, four Medium, several Low/Info.

### 1. Fixes

#### A. The launcher is the boundary for what runs before the entry (High, Medium; docs first)
Code that runs before the entry can erase what the entry inspects: a `NODE_OPTIONS` preload, an `--inspect-brk` client,
an OpenSSL provider or an `LD_PRELOAD` library each disabled the hooks or loaded native code, scrubbed the evidence, and
the node reported `verified` on an unchanged tree. No in-process check can attest to code that ran before it.
1. **RULES *The limits*, `SECURITY.md`, README:** state plainly that the node's environment, its launch flags and its
   launcher are a trust anchor like the verifier itself; the start-time refusals of flags and environment
   (module-loading flags, OpenSSL settings, inspector flags, the compile cache) are **diagnostics that catch an honest
   mistake**, not a guarantee against an attacker who controls the environment. Say what does stop that attacker.
2. **A documented, hardened launcher** in the README (and a sample unit file under `docs/` or the README, not shipped as
   code): a fixed environment (systemd `Environment=` lines, no `EnvironmentFile=`, or `env -i` with an explicit list),
   fixed flags, `node --disable-sigusr1 <root>/node_modules/@clearseal/core/dist/node/cli.js`, the read-only root, and the
   unit file itself outside the root and writable only by the operator.
3. **Tripwires, named as diagnostics:** refuse at start, by name, `LD_PRELOAD`, `LD_AUDIT`, `LD_LIBRARY_PATH` (and
   `DYLD_INSERT_LIBRARIES`, `DYLD_LIBRARY_PATH`), with the others. Red-proof each; rows.
4. **Diagnostic output into the root:** state in RULES that "a refused start never writes into the root" covers the
   store's files; Node's own diagnostic outputs (`NODE_V8_COVERAGE`, trace events, reports, CPU profiles) are the
   launcher's to keep out. Refuse `NODE_V8_COVERAGE` and the report/trace/profile directory flags and variables at start
   if that is a small, clear list; otherwise state it.
5. **`RELEASE_INTEGRITY=off` with `AUDIT_STORE=seam-only`:** state that only `/health` reveals such a start. Do not refuse
   the combination unless the tests and the teaching edition can live without it; say which.

#### B. No inspector, without a start-up window (Medium)
A `SIGUSR1` sent in the ~50 ms before the entry's listener opened an inspector on a node that then verified.
- The documented launcher carries `--disable-sigusr1` (A.2).
- After installing the listener, refuse start when `require("node:inspector").url()` is defined. Red-proof with a
  signal in the window (deterministic, e.g. a preloaded delay in the test harness only); a row.

#### C. The deploy loop recomputes the digest off-box (Medium, docs)
A rewritten verifier reports whatever digest it likes on `/health`, read-only root or not. Correct RULES *The limits*,
README and `SECURITY.md`: the only answer to a rewritten verifier is an off-box `release verify` (or `digest`) recomputed
over the deployed tree by the deploy loop; `/health`'s digest is a convenience, never evidence against the verifier.

#### D. "Inside the root" by device and inode, so a bind mount cannot hide it (Medium)
On a read-only bind mount, the documented deployment, a key set or manifest named through the bind **source** passed every
realpath-based inside-root check; a tree-writer swapped the key, re-signed and started a tampered handler under their own
kid. A refused start also wrote the audit log into the root through the source path.
- Every inside-root test (RI-15, RI-23, the store-file split, `sign`/`verify`/`attach`/`payload`) decides containment by
  walking the candidate's ancestors and comparing each `(st_dev, st_ino)` with the root's, as well as by path.
- A bind source and its mount share a device and inode, so this catches it without privilege. Red-proof: where CI cannot
  mount, a test with two paths to one directory inode is enough only if it exercises the same code; prefer a real bind
  mount under `unshare -rm` on the ubuntu leg if available, and state what Windows does. Rows.

#### E. Audit key files are located before they are read (Low)
`AUDIT_DIGEST_KEY_FILE` and `AUDIT_SIGNING_KEY_FILE` are read before the inside-root test, so a tree-writer who corrupts
an in-root key file suppresses the durable row. Test both files' location before reading them; one inside the root is
handled like the log (refused, row on stderr, nothing read or written there). Red-proof; row.

#### F. Environment names on Windows (Low)
`frozenEnv` is case-sensitive; Windows environment names are not, so `node_options` or `openssl_conf` evaded the
RI-34 and RI-36 checks. On win32, look these names up case-insensitively (or read every check from one normalised
copy). Red-proof on the windows leg; row.

### 2. Acceptance and flag-and-stop
- Each item has its red-proof and a deletion row (docs items: the text, reviewed by the architect); CI green on ubuntu and
  Windows; main merged if moved; the PR description file updated. No adversarial pass of your own.
- Stop if the device-and-inode test cannot be made to work on Windows without privilege (state what Windows does
  instead), or if refusing a diagnostic variable would break a documented operator path.

---

## Round 3: The third fix round, from the narrow re-test

> Written 2026-12-09, private until the fix merged; published 2026-12-13. Built on top of `1319925`.


**Branch:** `wo/CSR-WO-2019b`, on top of `1319925`. **Grounds:** a narrow attack-style re-test of round six's fixes. The
documented launcher held; containment did not, in one case.

### 1. Fixes
1. **A (High): containment sees every second name for anything inside the root.** `whereInRoot` compares each ancestor
   only with the root's own device and inode, so a bind mount of a *subdirectory* or a *file* inside the root (for
   example `<root>/config`, which is not in the digest, mounted at an outside path) is never matched. A tree-writer then
   edits the key set through the in-root name, re-signs, and a changed handler starts verified. The same gap is in
   `sign --key`, `payload --out` and every other inside-root test.
   - Collect the device-and-inode identity of every directory and file under the root (one walk; the listing already
     walks the covered packages, but this must cover the whole root, uncovered directories included), and refuse an
     operator file when it, or any ancestor of it, has one of those identities. Keep the path test too.
   - State the cost (time and memory on the large production-shaped tree) and keep it inside the start budget, or flag.
   - Red-proofs, without privilege as before: a second name for a subdirectory inside the root, and for a file inside it,
     each refused, at start and in each tool command; rows.
2. **B (Low): a refusal with an unknown root writes nothing.** When the check refuses before it knows the resolved root
   (`not-a-release`), `recordRefusal` locates no store file and may read an in-root key or write an in-root log. When
   the root is unknown, derive it from the launcher's own spelling of the entry's path, or send the row to stderr only
   and read no key file. Red-proof (the core replaced by a link, a log and a key file inside the root): nothing in the
   root is opened or written; a row.
3. **Windows names that collide.** An environment block can hold two names that differ only in case; `frozenEnv` keeps
   the last, Node the first. Refuse start when two names collide case-insensitively on win32, naming them. Row.
4. **Docs, to match the code:**
   - *The limits*: a bind mount of the root, of a directory inside it, or of a file inside it is caught by identity,
     except on a file system that reports no inodes; drop "every inside-root test sees through it" unless it is then true.
   - RI-23: "a refused start never writes into the root" stays only if B makes it true; otherwise state the exception.
   - RI-34 and the README checklist: name the system files Node and the loader read before the entry on every start
     (the default OpenSSL configuration under `OPENSSLDIR`, `/etc/ld.so.preload`) as the host's, outside the release's
     reach, kept by the host's own integrity.
   - README and `SECURITY.md`: "the settings RI-38 names", not all loader variables and diagnostic outputs; say the
     rest are the launcher's to leave unset.
   - RI-36: `--inspect-brk` and `--inspect-wait` wait for a client before any refusal can run, so the refusal is a
     diagnostic for them too (the launcher boundary).

### 2. Acceptance
Each code item with its red-proof and a deletion row; the docs text for the architect's review; CI green on ubuntu and
Windows; main merged if moved; the PR description in a file; parked.

---

## Round 4: The fourth and final round

> Written 2026-12-09, private until the fix merged; published 2026-12-13. Built on top of `9b8d00e`.


**Branch:** `wo/CSR-WO-2019b`, on top of `9b8d00e`. **The gate's ruling (2026-12-09):** the host's mount layout belongs
to the launcher and host trust anchor, with a tripwire as belt and braces.

1. **The rule, in RULES (*The limits*) and `SECURITY.md`:** no part of the release root may be mounted, overlaid or
   exposed anywhere else; every operator file sits on a plain path outside the root. The node's identity check catches a
   bind mount (of the root, a directory or a file inside it) and a hard link; overlays, FUSE and other stacked mounts are
   the host's to keep out, like the launcher's environment. Say plainly that the identity check does not claim them.
2. **The README** says the same, next to the read-only root in the deployment section and the sample unit.
3. **The tripwire, Linux only:** at start, before the check trusts any operator path, read `/proc/self/mountinfo` and
   refuse, by name and with its audit row (durable when the store files are outside the root, stderr otherwise, as RI-23
   already does), when any mount's root field, source, or overlay layer (`lowerdir`, `upperdir`, `workdir`, each of the
   colon-separated lower dirs) resolves inside the release root, other than the root's own read-only mount. Name it as
   a diagnostic in RULES (the launcher boundary). Handle escaped characters in mountinfo (`\040` and the rest). Where
   `/proc/self/mountinfo` is absent (Windows, macOS), skip it and say so. Red-proofs without privilege: a parser test
   over fixture mountinfo text for each case (bind root field, overlay lowerdir list, upperdir, workdir, escaped
   spaces, the root's own mount allowed) and one end-to-end refusal through an injected mountinfo; rows.
4. Apply the earlier reduction proposals only if they are mechanical and keep every row red; otherwise leave them.

**Acceptance:** each code item with its red-proof and a deletion row; the text for the architect's review; CI green on
ubuntu and Windows; main merged if moved; the PR description in a file; parked unmerged; report head, rows, CI.
