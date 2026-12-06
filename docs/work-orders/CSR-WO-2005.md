# CSR-WO-2005 — The teaching edition completes: four tools, the exec fixture, clause annotations, and the failure tour

> **Status: fireable.** The gate gave the go on 2026-12-06. One builder runs at a time.
>
> The tool set is ruled by the architect under the gate's standing delegation. It follows from a
> ruling the gate already made: CSR-WO-2001b M5b (2026-11-30). See architecture §10, in the 2026-12-06
> row this WO's docs PR adds.
>
> This PR is **not** classed security-critical. The core's diff is to be empty (§2). If the build
> needs a core change, the class changes: stop (§7), and the PR then waits for the external red team
> and the gate's ruling.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** `main` (currently `a046c00` plus this WO's
docs merge; verify live HEAD).
**Branch:** `wo/CSR-WO-2005`.
**Author:** Claude (architect) · **Builder:** the builder coding-agent session, in its own worktree.
**Phase:** P2.
**Phase exit gate:** "the northstar §3 walkthrough reproduces step for step on a fresh clone". After
this WO, that clause is a command: `npm run tour`. The rest of the gate is unchanged (roadmap P2).

**Grounds:**
- `docs/northstar.md`:
  - §3, the concrete walkthrough, whose five steps the tour runs;
  - §6, the failure "the teaching edition turns into a starter kit";
  - N1 (supply boundary), N2 (fail closed), N5 (every control proven by its deletion), N6 (no secret
    or deployment identifier), N7 (the four rungs; exec refused a domain).
- `docs/architecture.md`:
  - §3.3, *Teaching*;
  - §4, the seam *Teaching edition ↔ dev authorization-server harness* (not a boundary);
  - §8, the rows whose red-proofs the tour runs;
  - §10, the 2026-11-30 M5b ruling and the 2026-12-06 row.
- `packages/core/src/capability/RULES.md`, CAP-2 to CAP-7. `packages/core/src/approval/RULES.md`,
  APR-6. `packages/core/src/ceiling/RULES.md`, WIN-1 to WIN-3.
- Seams:
  - `packages/teaching/src/notes.ts`: `toolsFor` and `notesRead`, the pattern the new tools follow;
  - `packages/core/src/containment/cage.ts`: `open` and `flagsFor`, the only way an edition touches a
    file;
  - `packages/teaching/test/node.ts` and `p1-exit.test.ts`, the real-node harness;
  - `packages/core/test/approval/live-and-delegation.test.ts`, which shows how a test drives the
    approval listener;
  - `pins/teaching.json` and its drift test;
  - `.env.example`, which holds the `APPROVAL_*` and `CLEARSEAL_WINDOW_*` settings.

> **What this is:** the teaching edition becomes what northstar §3 says a reader holds in one sitting.
> It has four tools, one per lesson, and a fifth definition that exists only to be refused. Every
> module names the ClearSeal clause it serves. `npm run tour` starts a real node and walks the reader
> through each control refusing, printing what was tried, what refused it and the refusal's own words.
>
> **What it is not:** a starter kit (northstar §6), a new control, or a change to the core. It uses the
> controls P1 and P2 built; it does not add to them.
>
> **Why now:** every P2 control the tour shows is merged (`-2009`, `89b66ac`). `-2006` and the P2 exit
> gate's full-system red team come after this.

**Cadence:** build. One PR, left unmerged for review.

## 1. Scope

### 1.1 The four tools (ruled; architecture §10, 2026-12-06)

Architecture §3.3 was written before M5b. Since M5b, an untrusted-facing `state_change` tool needs
approval whatever its domain (CAP-2). So the third tool is `elevated` as well. The two `elevated` tools
then teach different things:
- the third tool teaches Rule-of-Two. It is decided by a person only, unless the operator opts that
  exact tool in to a delegate, which a containment domain makes possible (APR-6).
- the fourth teaches plain `elevated`. A delegate may decide it, and a ceiling window may cover it
  (WIN-3).

| # | Tool | Rung | `untrusted_input_facing` | `elevated` | Domain | What it teaches |
|---|---|---|---|---|---|---|
| 1 | `notes.read` | `read_only` | true | false | `fs:<notes root>` | Unchanged. The cage opens files for reading only. |
| 2 | `notes.append` | `owned_state` | true | false | `fs:<notes root>` | CAP-4 and CAP-5. It creates a new note and never overwrites or removes one, so its one-line basis is the structural proof, and Rule-of-Two is discharged without approval. |
| 3 | `notes.publish` | `state_change` | true | true | `fs:<notes root>`, `fs:<publish root>` | CAP-2 (M5b). It copies a note's untrusted text to a declared sink and may replace what is there. Approval is human-only by default; `APPROVAL_DELEGATE_CONTAINED` may name its exact hash (APR-6). |
| 4 | `notes.replace` | `state_change` | false | true | `fs:<notes root>` | CAP-7. It overwrites an existing note with the caller's text, which cannot be undone. A delegate may approve it, and a window may cover it. |

1. **`notes.append`:**
   - **Input:** `name` (the existing `NOTE_NAME` pattern) and `text` (a string, at most 64 KiB in UTF-8,
     enforced by the pinned schema's `maxLength` and again in the handler on bytes).
   - **Open:** creates the note with mode `wx`. If the note exists, the call answers `isError` naming
     it. It never opens an existing file for writing.
   - **Basis:** one line, at most 120 code points, stating the structural fact. Suggested wording:
     `"create-only: a call adds a new note and never overwrites or removes one"`. The builder may
     choose better words.
2. **`notes.publish`:**
   - **Input:** `name`.
   - **What it does:** reads the note from the notes root and writes its bytes to the same name under
     the publish root.
   - **The publish root:** a new constant, `DEFAULT_PUBLISH_ROOT`. It is part of the pinned contract
     in the same way as the notes root.
   - **Writing:** by §1.2.
3. **`notes.replace`:**
   - **Input:** `name` and `text` (the same limits as `notes.append`).
   - **What it does:** replaces an existing note's content. A missing note answers `isError`. It never
     creates one.
   - **Writing:** by §1.2.
4. **Descriptions:**
   - Each description says, in one or two sentences, what the tool does and which part of its input
     or output is untrusted.
   - The descriptions are hashed, so word them for the reader, once.

### 1.2 How a tool writes over an existing file (ruled)

A note's root is writable only by its operator (README). But a write tool raises the stakes of a
planted hard link. Mode `w` truncates the link's target before any check could run. So a tool that
overwrites follows this discipline, written once as a helper in the edition (`src/write.ts` or
similar) and used by both tools:
- **A file that does not exist** is created with `wx`.
- **A file that exists** is opened with `r+`, which neither creates nor truncates. Then, on the opened
  handle (`handle.stat()`), the tool refuses unless:
  - the file is a regular file;
  - `nlink === 1`.
  Only after both checks does it truncate (`handle.truncate(0)`) and write.
- **Refusals** answer `isError` naming the note. They never name the link's target.

Why this and not `w`: `w` destroys the target before the tool can know it was a link. The cage's
`O_NOFOLLOW` covers a symlink in the last component, but not a hard link, which is not a link to
follow.

The Windows limits stay as README states them. Measure them on `windows-latest` for the two writing
tools, and state what you measure (§3, item 6).

### 1.3 The exec fixture (architecture §3.3: "a fifth definition exists only in the test suite")

1. Add `packages/teaching/test/exec-fixture.test.ts`. It defines `notes.exec`: `arbitrary_exec`,
   `untrusted_input_facing: true`, and a containment domain claimed over the notes root. The fixture
   is never in `src/`, never in `definitions` and never in a manifest.
2. Prove construction refuses it twice over:
   - with `EXEC_TOOLS_FORBIDDEN` on (the default);
   - with the flag off, because exec is refused a domain (N7).
   Each test asserts that the refusal names the tool and the rule.
3. A comment at the top names architecture §3.3 and N7, so a reader who finds the file knows why it
   exists.

### 1.4 Every module names its ClearSeal clause

1. **Headers.** Each file in `packages/teaching/src/` opens with a header in the shape `notes.ts`
   already has: `ClearSeal clauses it serves:`, then one line per clause, naming the clause and the
   invariant or rule (N1–N7, CAP-n, APR-n, WIN-n, §-numbers).
2. **The check.** A test in `packages/teaching/test/` reads every `src/*.ts` file and fails on a file
   without that header, naming the file. This is how "every module" stays true when someone adds one.
   Give it a deletion row (§1.6).
3. **The README.** The README's module table lists every module, and the test checks that too.

### 1.5 The failure tour: `npm run tour`

**Where it lives:** `packages/teaching/tour/`, with a root script `"tour"` in `package.json`.

**What it is not:** it is not exported, not in the package's published `files`, and not reachable from
`src/`. It is development code, like the tests. It is labelled as such at the top of the script and in
the README, the same way architecture §4 labels the dev harness: not a boundary, never reachable from
a deployed edition.

1. **Nothing to set up.** The tour needs no setup beyond `npm ci`. Inside a temporary directory it
   makes:
   - throwaway keys;
   - a notes root and a publish root;
   - a manifest pinning the four tools for those roots;
   - the core's in-process test issuer, the pattern `test/node.ts` uses.

   It starts a real teaching node through the core's `startNode` on loopback, with an approval
   listener. It removes everything it made when it finishes or fails.
2. **The steps, in order.** Steps 1–5 are northstar §3's walkthrough, step for step. Steps 6 onward
   are the P2 controls a reader cannot see from the walkthrough alone.
   1. **An edited description.**
      - **Tried:** one tool's description is edited and the node restarted.
      - **Refused:** that tool is refused registration, and the log line names it.
   2. **An undeclared sink.**
      - **Tried:** a demo tool reaches a sink outside its declared domain.
      - **Refused:** the reach harness reports it and names the sink.
   3. **Unsigned messages.**
      - **Tried:** a message without a signature, and a message signed by an unlisted author.
      - **Refused:** the provenance gates reject both.
      - Use the provenance module's public API. It is not an ingress (provenance RULES.md), so the
        tour says that and calls the verifier directly.
   4. **A state-changing call without approval.**
      - **Tried:** `notes.replace` called with no approval.
      - **Refused:** the call does not execute, and the tour shows the file is byte for byte unchanged.
      - **Then:** approved by a different principal on the approval listener, the same call executes
        once, and redeeming the same grant a second time is refused.
   5. **A token minted for a different server.**
      - **Refused:** `401`, with the `WWW-Authenticate` resource metadata.
   6. **Rule-of-Two is a person's.**
      - **Tried:** `notes.publish`'s approval decided by a delegate.
      - **Refused:** the decision is refused.
      - **Then:** with the operator's `APPROVAL_DELEGATE_CONTAINED` naming its exact hash, a delegate
        may decide it. With the hash changed by one character, a delegate is refused again.
   7. **Rule-of-Two cannot be bypassed by dropping `elevated`.**
      - **Tried:** a copy of `notes.publish` with `elevated: false`, pinned.
      - **Refused:** the node refuses to start, naming the tool and the fix (CAP-2, M5b).
   8. **`owned_state` without a basis.**
      - **Tried:** `notes.append` with its basis removed, or made two lines.
      - **Refused:** construction refuses it (CAP-5).
   9. **The exec fixture.** Refused at construction (§1.3), with the refusal printed.
   10. **A window is one principal's.**
       - **Tried:** a ceiling window opened for one principal over `notes.replace`.
       - **Refused:** it does not authorise another principal.
       - **Also refused:** a window policy that lists `notes.publish` (Rule-of-Two, WIN-3).
   11. **Rate limit and tripwire.**
       - **Rate limit:** a principal over its budget gets `429` with `Retry-After`, and another
         principal is unaffected.
       - **Tripwire:** a burst of `notes.read` calls writes exactly one `tripwire-read-burst` row and
         refuses nothing.
   12. **The audit chain.**
       - **Tried:** the tour's own audit log, truncated.
       - **Refused:** `audit verify` reports it.
3. **What each step prints**, in plain words:
   - the step's title;
   - what was tried;
   - the expected refusal;
   - the observed refusal, quoting the core's own text, with no paraphrase that could drift from it;
   - the ClearSeal clause and the `RULES.md` or `CHECKS.md` id.

   No colour is required. Keep the output readable in a plain terminal and in a CI log.
4. **The tour is a test.**
   - **It fails loudly.** It exits non-zero on the first step whose control did not refuse as
     expected, and the message says which step and what it saw instead. A step that succeeds when it
     should refuse is the failure the tour exists to make visible.
   - **CI runs it.** A test in the teaching package runs the tour end to end, so it cannot rot.
   - **The deletion job covers it.** The control-deletion job must still turn red when any one control
     the tour shows is stubbed. Show that the tour's test is in the rows for the controls it covers
     (`scripts/deletion-coverage.mjs` decides), or state why a row stays as it is.
5. **Speed.** It finishes in under 60 s on a CI runner. Measure it and report the time. Do not shorten
   a control's real timing to get there. Use the settings the node already exposes, such as a small
   rate-limit budget or a short tripwire window. If one cannot be set small enough, report it and do
   not add a setting to the core.

### 1.6 What changes around the tools

1. **Manifest.** Regenerate `pins/teaching.json` for the four tools with `npm run pin -- approve`,
   leaving the drift test green. `notes.read`'s `tool_hash` must be unchanged. Report it before and
   after.
2. **Starting the node.** The edition now pins `elevated` tools, so it needs `APPROVAL_BACKEND=listener`
   to start (CAP-7).
   - **Harness and tests:** update `test/node.ts` and `p1-exit.test.ts` to configure it, the way the
     core's approval tests do. Every existing teaching test stays green.
   - **README:** the approval section now says that this edition needs a backend, and why.
3. **README.**
   - The module table, and a short section per new tool covering:
     - its rung and why;
     - what approval it needs and who may decide it;
     - for the two writing tools, the §1.2 discipline in two sentences.
   - **Known limits.** Re-measure each one against today's core. The FIFO paragraph calls the FIFO a
     core defect "reported for a follow-up". `-1006` added `O_NONBLOCK` and file-type checks, so the
     paragraph may now be false. Each limit stays, changes or goes by what its test measures now, and
     the test is named beside it.
   - **The tour:** say how to run it, what it shows, and that it is development code (§1.5).
4. **Deletion rows.** Add rows for:
   - the §1.2 discipline (truncating before the checks must turn a test red);
   - the header check (§1.4);
   - the tour's own refusals, where they are not already covered (§1.5 item 4).
   Run `scripts/deletion-coverage.mjs` and keep `rows.lock` current.

## 2. Invariants

- **N1, the supply boundary.**
  - The edition exports `definitions` and `configSchema` and nothing more.
  - It imports only types from the core.
  - The tour and the tests may import test helpers. `src/` may not.
  - The supply-boundary test stays green and unloosened. If it would have to be loosened, stop (§7).
- **N2, fail closed.** Each new tool refuses on anything its pinned schema or the §1.2 checks do not
  admit. No new tool has a path that writes outside its domain on POSIX.
- **N5.** Every new control or check has a red-proof and a deletion row. The control-deletion job is
  green: every stub fails the suite.
- **N6.** No fleet name, host name, address, key or personal detail goes in a fixture, a tour string or
  a README example. The tour's keys are made at run time and never written into the repository. The
  leak gate is green over the tree.
- **N7.** Exec appears only as the §1.3 fixture, refused.
- **The core is a protected surface.** `git diff a046c00 -- packages/core` must be empty, tests
  included. The tour reads the core's test helpers; it does not change them. If a helper must change,
  stop (§7).
- **Every tool hash except the three new ones is unchanged.** That is `notes.read`'s.

## 3. Tests / acceptance

1. **Each tool's success and refusals over a real node:**
   - `notes.append`: creates; refuses an existing name; refuses text over 64 KiB.
   - `notes.publish`:
     - without approval, does not execute;
     - with a person's approval, publishes the exact bytes;
     - with a delegate, refused unless opted in by exact hash.
   - `notes.replace`:
     - without approval, does not execute;
     - with approval, replaces;
     - a missing note is refused;
     - a second redemption is refused.
2. **The §1.2 discipline, each case red-proved:**
   - a hard link into the notes root and into the publish root: the tool refuses, and the link's
     target is byte for byte unchanged;
   - a symlink as the last component: refused;
   - a FIFO: refused without blocking;
   - a directory: refused.
3. **The exec fixture:** both refusals (§1.3).
4. **The header check:** red when a header is removed from any `src/` module.
5. **The tour:**
   - exits 0 on the branch;
   - each step, made to pass when it should refuse, makes the tour exit non-zero and name the step.
     Show this for at least steps 1, 4, 5 and 6, by hand or by a test, and paste the output.
6. **Windows** (`windows-latest`, which CI runs): measure a planted symlink and a hard link against
   both writing tools, and state the result in README's known limits with the test that measures it.
   A Windows write outside the root through a planted link is a known limit to state, not a core
   change to make.
7. **Gates, as checkable facts:** `npm run check`, `npm run leak-gate`, `npm run control-deletion` (row
   count before and after), and `git diff a046c00 -- packages/core` (empty).

## 4. Scope fence: not in this WO

- **No change to the core.** That includes:
  - a cage `unlink` or `rename`, which a delete tool would need, and is why the fourth tool replaces
    rather than deletes;
  - a new setting, for the tour or anything else;
  - any change to an approval, ceiling or provenance rule.
- **The dev authorization-server harness** is `-2006`. The tour uses the core's test issuer, as the P1
  evidence test does. `-2006` may later point the tour at its harness. Do not build it here.
- **No provenance ingress.** The tour calls the verifier directly (§1.5, step 3).
- **No new edition, and no reuse ergonomics:** no plugin loader, no generator, no "add your own tool"
  scaffold. The edition stays readable in one sitting (northstar §6).
- **No OS cage for the teaching edition.** That is P3 and P4.
- **Release integrity, the entitlement map, and the full-system red team** are the gate's, and later.

## 5. Adversarial pass

Hand the attack to a fresh subagent that did not write the code. If none is available, do it yourself,
framed as an attack on the finished branch. Probe:
1. **Writing outside the root.** Can either writing tool write, truncate or create outside its domain
   by any path the tests do not cover? Try:
   - `..`;
   - an absolute name;
   - Unicode look-alikes of `/` and `.`;
   - a name that is valid per `NOTE_NAME` but resolves elsewhere;
   - a hard link made between the tool's `stat` and its `truncate` (the interruption window: the
     handle is already open, so say why it is or is not safe);
   - a publish root that is itself a symlink.
2. **Approval binding.** Can a grant for `notes.replace` be redeemed for `notes.publish`, for another
   note, or for other text? The grant binds the argument digest, so prove it with these tools.
3. **Making `notes.append` overwrite.** Is there any input with which `notes.append` overwrites or
   truncates an existing note? If there is, its basis is false and the rung is wrong.
4. **Making the tour lie.** Can the tour print a refusal that did not happen? For example:
   - it matches on a substring that also appears in a success message;
   - it reads a stale log line from an earlier step;
   - a step passes because the node was never started.

   Each step must observe the refusal from the same call it made.
5. **The tour's leftovers.** Does it leave a listener, a temporary directory or a key behind when a
   step fails midway? Kill it at each step and check.

Fix what is reversible and strictly better. Record every finding, fixed or not, with its severity, in
FEEDBACK.

## 5a. Reduction pass

Diff-sized:
- Can §1.2's helper be shorter?
- Do the two writing tools share more than they should, or less?
- Is any tour step a copy of a test that the tour could simply call?

Report the one-line result in FEEDBACK's gates.

## 6. Upward feedback

Write `FEEDBACK.md` at the branch root, parked with the work. Give each entry in this shape:
`finding · where (file:line) · type (note | risk | scope-question | bug) · recommendation ·
decision-needed (yes/no)`.

Include:
- **The gates line:** the counts, the deletion rows before and after, the core diff (empty), and the
  tour's time.
- **Hashes:** `notes.read`'s hash before and after, and the three new hashes.
- **The Windows measurements** (§3, item 6).
- **The adversarial findings.**
- **What did not work, and why.**
- **What was deliberately not built.**
- **The README's re-measured known limits,** with what changed.

Before overwriting the current `FEEDBACK.md`: it is `-2009`'s, and its findings were promoted in docs
PR #114 (architecture §10, 2026-12-04, and the roadmap). Record **needs-none** for it in the new file's
first section, citing that row.

## 7. Flag-and-stop

Stop and say so, leaving the branch parked, when:
- the build needs any change under `packages/core`, tests or helpers included;
- the supply-boundary test would have to be loosened, or `src/` would have to import a core value;
- a writing tool cannot be made to refuse a hard link before truncating, using only the cage's `open`
  and the handle;
- any tool's tag would have to differ from §1.1's table (a different rung, flag or domain);
- the tour cannot show a step without a new core setting or a weaker control;
- anything would put a real key, host name or fleet name in the repository;
- the control-deletion job cannot be shown green.

## 8. Kickoff prompt

`/goal`:
> The teaching edition serves four pinned tools whose rungs and approvals match CSR-WO-2005 section 1.1. No writing tool can truncate or write through a hard link. The exec fixture is refused at construction. Every src module names its clause. npm run tour runs on a real node and fails if any control did not refuse. The core diff is empty. Parked as one unmerged PR from wo/CSR-WO-2005.

Kickoff:
- **Sync:** fetch; branch `wo/CSR-WO-2005` from live `main`; confirm this WO is on `main`. Cadence:
  build.
- **Read first:**
  - this WO;
  - architecture §3.3 and the §10 row for 2026-12-06;
  - `capability/RULES.md` CAP-2 to CAP-7;
  - `approval/RULES.md` APR-6;
  - `packages/teaching/` whole;
  - `cage.ts` `open`.
- **Ruled:** the tool table (§1.1) and the write discipline (§1.2). Object in FEEDBACK if you see
  better; build these.
- **Gates:** flag-and-stop is §7. Commit each numbered item, or each tight group of items, on its own.
  Push at each green checkpoint.
- **Report:**
  - the PR link;
  - the tour's output from a clean run;
  - the hash table;
  - the deletion-row count before and after.
