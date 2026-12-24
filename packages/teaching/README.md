# @clearseal/teaching

The ClearSeal teaching edition: a notes store as the carrier (architecture §3.3). It is thin by
rule (N1): it exports tool definitions and a configuration schema, and assembles nothing. The core's
`startNode` reads the configuration and the manifest the operator names, and builds the pin gate, the
registry and the transport (CSR-WO-1007, CSR-WO-1007a); the verifier and the cage are the core's too.
The edition imports only types from the core, and holds no core value. The core's supply-boundary
test holds this package to that.

It serves four tools, one lesson each (CSR-WO-2005; architecture §10, 2026-12-06): reading, adding a
note that can be removed again, a Rule-of-Two copy that only a person approves, and an approved
overwrite. A fifth definition, `notes.exec` (`arbitrary_exec`), exists only in `test/exec-fixture.ts`,
so that the node can be shown refusing it at construction (N7). Every module names the ClearSeal clause
it serves, in its opening comment and in the table below (`test/headers.test.ts` checks both).

**The operator names the manifest.** Set `CLEARSEAL_MANIFEST` to the approved manifest, an absolute
path or a `file:` URL; for these definitions that is `pins/teaching.json` at the repository root. The
node refuses to start without it, and at start writes one `manifest-loaded` audit line with the
file's path and SHA-256, to compare with the manifest you approved. The edition cannot name its own
manifest: an edition that could would approve itself.

| Module | What it is | ClearSeal clause |
|---|---|---|
| `src/notes.ts` | `notes.read`, a `read_only` tool contained to the notes root; the two roots and a note's name, which every tool shares | N7 (capability class, containment domain); the cage is the only way out |
| `src/append.ts` | `notes.append`, an `owned_state` tool: it adds a new note and never overwrites one | CAP-4, CAP-5: its one-line recoverability basis discharges Rule-of-Two |
| `src/publish.ts` | `notes.publish`, an `elevated` `state_change` tool fed untrusted text: it copies a note to the publish root | CAP-2 (Rule-of-Two), APR-6 (a person decides), APR-2 (the grant binds the text published), WIN-1 (no window covers it) |
| `src/replace.ts` | `notes.replace`, an `elevated` `state_change` tool: it replaces an existing note whole, through the cage's `replace`, and never creates one | CAP-7, APR-2, APR-3; a delegate may decide it, and a window may cover it (WIN-3) |
| `src/write.ts` | how a tool writes: notes.append creates with `wx`; every write holds its path (`serialised`), so two writes to one path in this node run one after the other | CAP-4, CAP-5 (create-only is true of the code); N2 (F1: one writer per path) |
| `src/tools.ts` | the four tools for a pair of roots: the one list the exported definitions come from | N1, N7: one tool per rung that is served |
| `src/config.ts` | the configuration schema, read and validated by the core's `startNode` | N4: a configuration outside the schema refuses start |
| `src/index.ts` | the public entry: `definitions` and `configSchema`, each declared by kind (`package.json`, `clearseal.exports`) | N1: the supply boundary |

There is no `bin/`: the node's entry is the core's own `clearseal-node` (CSR-WO-1007b). It reads every
operator setting and the manifest **before** it imports this package, so nothing this package runs at
load time can choose what approves it.

**Installing.** A node is installed from one checked bundle, and from nothing else: the core, this
edition and every package of the core's tree as the repository's lockfile pins it, each a tarball of
the bundle, installed offline with install scripts disabled (the repository's README, *The release
recipe*; release/RULES.md RI-41 to RI-43). Install-time code runs before any node exists, so no check
at start can see it. This package brings none: it declares no script npm runs on its own and no
package but the core as its peer. The supply boundary checks the bundle as a whole before it is
installed: every package pinned, no install-time code anywhere in the tree, and no package by a name
of the core's tree that is not the core's. At start the node refuses an installed tree that is not
its bundle's, file for file, with the release check on or off, so a tree npm resolved afresh from a
registry does not start.

**Starting a node.** `CLEARSEAL_EDITION=@clearseal/teaching clearseal-node`, with the settings in
`.env.example`, `APPROVAL_BACKEND=listener` among them (see *Approval*). The edition is named, never pathed: the operator's own install decides what the name
resolves to. Start it without a module-loading flag: `clearseal-node` refuses to start when
`NODE_OPTIONS` or the command line carries `--import`, `--require`/`-r`, a loader, a config file, a
startup snapshot or a package map, because each runs code before the node reads its settings.

**The operator names the audit store too.** A node records every refusal and every call that
reaches a handler, in a hash-chained JSON-lines log with signed checkpoints to a separate anchor
file, or it does not start (CSR-WO-2002; the `AUDIT_*` settings in `.env.example`). Arguments are
never written, only keyed digests.

- **Deployed:** set `AUDIT_LOG`, `AUDIT_ANCHOR`, `AUDIT_DIGEST_KEY_FILE` and `AUDIT_DIGEST_KEY_ID`,
  and `AUDIT_SIGNING_KEY_FILE` and `AUDIT_SIGNING_KEY_ID`, with keys you made and hold. Check the
  log with `npm run audit -- verify --log … --anchor … --keys …`. It exits 0 on a log its last checkpoint
  covers, 1 on tampering, 3 on a torn final line, and 4 when rows lie past the last checkpoint: a live log is
  in that state between checkpoints, so 4 means "not yet signed", not "tampered". The library's
  `verifyAudit().ok` says the same: since CSR-WO-2017 it is `false` for such a log, so read its `findings`
  for tampering (AU-27).
- **Development:** `node scripts/audit-dev-keys.mjs <a directory outside the repository>` prints
  those settings for throwaway keys (not for production). Or set `AUDIT_STORE=seam-only`, which
  keeps the stderr line and writes a loud `audit-unanchored` row at start.

**A rate limit, and a tripwire that refuses nothing** (CSR-WO-2007). Every authenticated request
counts against its principal's budget, and a principal holds at most four requests in flight at once;
a principal over either is refused with `429` and `Retry-After`, and nobody else is. **The in-flight
default's cost:** a host that sends more than four tool calls at once as one principal gets `429` with
`Retry-After: 1` for the fifth; raise `RATE_LIMIT_MAX_IN_FLIGHT_PER_PRINCIPAL` (up to 16) for such a host
(RL-10). A principal reading `notes.read` unusually fast writes one loud
`tripwire-read-burst` audit row per burst, and every call is answered as it would be anyway. Both
are on by default, with defaults that this repository's own clients do not reach; the `RATE_LIMIT_*` and
`TRIPWIRE_*` settings in `.env.example` change them.

**Approval** (CSR-WO-2001). This edition pins two `elevated` tools, `notes.publish` and
`notes.replace`, so it needs an approval backend: set `APPROVAL_BACKEND=listener`, or the node refuses
to start (CAP-7). `elevated` promises that every call is approved first, and the core will not serve
such a tool with no gate behind it. Each call then runs only after a different principal approves that
exact call on a second listener the caller cannot reach, and a call that discharges Rule-of-Two is
approved by a person only. The `APPROVAL_*` settings are in `.env.example`.

An approver sees the whole call or decides nothing: a call whose JSON is over 16,384 bytes is refused
approval as `too-large` (APR-17). So the two elevated tools take at most **2,713 characters** of text,
the most at which every call their pinned schemas admit can be approved: a control character costs 6
bytes in the call's JSON (`\u0000`), and the longest note name with the call's keys costs 103, so
103 + 6 × 2,713 = 16,381 bytes, and one character more would be over. Measured, with the longest name and
the costliest characters, in `test/writing.test.ts`, which also derives 2,713 from the core's own limit
and fails if either moves. `notes.append` needs no approval and takes 64 KiB. A caller that adds
`inputResponses` or `requestState` to its call (modern-era fields these tools never ask for, outside
their schemas) counts them toward the 16,384 bytes too, and can make its own call too large to approve.
**The stderr notifier is for a terminal** (APR-40, CSR-WO-3000). With `APPROVAL_NOTIFIER=stderr`, the default, the
node writes each approval's link and code to standard error, and refuses to start unless standard error is an
interactive terminal. Anywhere else (a systemd service, whose standard error is the journal; a container with no TTY;
`nohup`; CI; `2>` to a file) the link and code would sit in a store something can read back, `notes.read` among them
when the file is under the notes root, and a caller could approve its own call. A deployment sets
`APPROVAL_NOTIFIER=webhook` and `APPROVAL_WEBHOOK_URL`.
The webhook URL is the operator's to choose, and the node checks only that it is `https`: it does
not refuse an IP literal, a private address or a cloud metadata address. Name the service that
delivers the notification to a person, by its host name, and nothing else.

**The four tools.**

- **`notes.read`**: `read_only`, untrusted-facing. It changes nothing, so it needs no approval, and its
  cage opens files for reading only.
- **`notes.append`**: `owned_state`, untrusted-facing. A call adds a new note and never overwrites or
  removes one, so the operator can always undo it by removing the note. That is its one-line
  recoverability basis, `create-only: a call adds a new note and never overwrites or removes one`
  (CAP-5), and the basis discharges Rule-of-Two, so it needs no approval (CAP-4). It opens with mode
  `wx` only: a name already in use, a planted link included, is refused and never opened for writing.
- **`notes.publish`**: `state_change`, untrusted-facing, `elevated`. It copies a note's untrusted bytes
  to the publish root, and may replace an earlier copy there. That is Rule-of-Two (CAP-2): every call
  is approved first, by a person only, through the link and code the notifier delivers (APR-6). The
  call gives the note's text as well as its name, and the note is published only if it holds exactly
  that text, so the grant, which binds both, covers the exact bytes published: a note changed after the
  approval is refused, and the person sees the text they approve. The
  operator may let a delegated approver decide it by listing its exact pinned hash,
  `APPROVAL_DELEGATE_CONTAINED=notes.publish@<tool_hash>`: the listing is the operator's statement that
  its cage holds it to its two roots, and any edit to the tool voids it. No ceiling window ever covers
  it (WIN-1), and pinned without `elevated` it refuses start.
- **`notes.replace`**: `state_change`, `elevated`, not untrusted-facing (its input is the caller's own
  text, and it returns no note). It overwrites an existing note, which cannot be undone, so every call
  is approved first (CAP-7), by a person or by a delegated approver (`APPROVAL_AUDIENCE`). A ceiling
  window opened for one principal may cover it for that principal only (WIN-3, WIN-19). It never
  creates a note. A grant covers that caller, that note and that exact text, once (APR-2, APR-3).
  `untrusted_input_facing` says what a tool takes in, and `notes.replace` reads no untrusted content:
  it writes the caller's own text and returns none. So the flag stays false, and every replace is still
  approved.

**How the two writing tools write over a file** (CSR-WO-2013 §1.6). `notes.replace` and
`notes.publish` write a whole file through the core's `cage.replace` (`containment/RULES.md`,
CNT-4…CNT-10): a new file in the same directory, written and synced, renamed over the old one. Nothing is
truncated or written in place, so a reader sees the old file or the new one, or is refused (never a part),
and a hard link planted in
either root keeps its other name's bytes: the rename replaces the root's name only. A symbolic link, a
FIFO and a directory are refused by the core's cage, and `notes.publish` also refuses to publish a note
that has a second link. The cage's `replace` creates a file that is not there, so `notes.replace` first
opens the note through the cage to read and refuses a missing one: its pinned description says it never
creates a note.

**One writer per path** (`serialised` in `src/write.ts`, the architect's ruling on PR 117, fix round 2).
Every write runs inside a lock for its path, held by this node, in the order the calls arrive. It was
built when the tools wrote in place, where two approved writes to one file could both truncate and then
both write, leaving the shorter text followed by the tail of the longer: a copy neither approval covered
(the red team's F1, 3 in 1,000 publishes over HTTP). Under `cage.replace` that tear cannot happen, but the
lock still does two things. `notes.publish` holds the copy's path over the read, the compare and the
write, so a publish that compared earlier never overwrites a later publish's copy. Since the architect's
ruling D4 (CSR-WO-2013a), `notes.read` and `notes.publish` also hold the note's own path, the lock
`notes.replace` holds, so in this node neither races a replace of the same note. And two
writes to one path never overlap in
the cage, whose after-the-fact check (CNT-7) would otherwise report a write whose bytes were whole as a
refusal when the other write's rename superseded it. Proven in `test/one-writer.test.ts`:
deterministically, with the cage's rename and reads held so that the two calls would interleave, and
concurrently, on a real node.

**The notes root and the publish root are part of the pinned contract.** Each tool's containment domain
names its roots, and the domain is hashed. Moving a store is a code change (the roots in
`src/notes.ts`) that changes the tools' hashes, so the node refuses to start until the operator
re-approves the committed manifest:
`npm run pin -- approve --edition <this package's directory> --manifest <file> --yes`, which loads the edition the
node's way, in the core's locked-down child (`node/RULES.md` NODE-12). The
root is not a variable, and the manifest is the operator's to name, never the edition's.

The committed manifest, `pins/teaching.json`, pins the default roots. Its drift test fails CI when
the definitions and the manifest disagree.

**Windows.** The `fs:` grammar is POSIX-only (upstream entry 13), so the root is a POSIX path. On
Windows it names a directory on the current drive; the core's in-process cage resolves links and
junctions there and compares the resolved paths (CSR-WO-1006), and an edition's OS cage is the boundary.

**Known limits, re-measured against today's core** (CSR-WO-2005 §1.6.3; architecture §5 *Containment
matching*). The core's in-process cage is not an OS boundary, and this edition ships no OS cage (P3 and
P4 editions do). Each limit names the test that measures it.

- **A hard link in the notes root, read: stays.** `notes.read` follows a hard link that someone with
  write access to the root placed there, and returns its target's text. A read-only mount or an OS cage
  closes this. Measured: `test/notes.test.ts`, "known limit (adversarial A11)".
- **A hard link in a root, written: closed** (by the core's `cage.replace`, CSR-WO-2013). The writing
  tools rename a new file over the root's name, so a planted hard link's other name is byte for byte
  unchanged, in either root (`test/writing.test.ts`, the §1.2 cases). That includes D2, the case the old
  in-place write could not see: a hard link whose name in the root is removed after the tool opened it,
  which was then written through. The tools no longer open the file they write, so there is nothing to
  write through. The proof is the planted-link cases above, which go red if an in-place write is put back
  (deletion rows `teaching-replace-through-cage-replace` and `teaching-publish-through-cage-replace`).
- **notes.replace's check, then its replace: stays.** `notes.replace` checks that the note exists, then
  replaces it, and the cage's `replace` creates a file that is not there. A note removed between the two
  by something outside the edition (the edition has no tool that removes a note) is made again, with the
  approved text. Measured in `test/writing.test.ts`, "a hard link whose name in the root is removed
  after the check": the note is made again. Doing it needs write access to the
  notes root, live, during an approved call.
- **A `notes.publish` approval covered the note's name, not its text: closed.** Found by this WO's
  adversarial pass: a note added or replaced after the approval was what got published. Since the
  architect's ruling on PR 117 the call gives the text, the grant binds it, and the handler publishes
  only the note's exact bytes for it (`test/writing.test.ts`, "notes.publish binds the text it
  publishes": an append after the approval and a replace under a window are each refused).
- **A symbolic link, on Windows: changed.** Since CSR-WO-1006 the cage resolves links and junctions on
  Windows too, and refuses a planted one (`test/notes.test.ts`, the symlink and junction cases, run on
  windows-latest). What remains is a link swapped in between the cage's check and its open, which only
  an OS cage closes.
- **A FIFO: gone.** Since CSR-WO-1006 the cage opens with `O_NONBLOCK` and refuses anything that is not
  a regular file, so a FIFO planted in a root is refused at once and holds nothing
  (`test/p1-exit.test.ts`, the containment clause; `test/writing.test.ts`, the FIFO case).
- **A torn copy: closed** (by the core's `cage.replace`, CSR-WO-2013). A crash, or a second process
  writing the same root, between the old truncate and the write could leave a short, empty or mixed
  copy. A write is now a rename of a whole, synced file, so every copy is one writer's whole bytes.
- **One writer per path: within this node only.** The lock is held in the node's own memory. A second
  process writing the same root (a second node, or anything else with write access to it) is not held
  by it: each copy is still one writer's whole bytes, but one replace may then report a refusal although
  its bytes were whole, because the other process's rename superseded it before the cage's
  after-the-fact check. Two roots that name one directory through a link would also be two keys for one
  file. Measured: the core's CNT-9, in `packages/core/test/containment/replace.test.ts`.
- **A read or a publish during a replace of the same note: held, in this node; refused, not torn, across
  processes.** Since the architect's ruling D4 (CSR-WO-2013a), `notes.read` and `notes.publish` hold the
  note's path, the lock `notes.replace` holds, so in this node a read or a publish waits for a replace of
  the same note and then reads the whole new note (`test/note-lock.test.ts`). `notes.read` is `read_only`
  but now waits behind a write to its note. The lock is this process's only. A replace by another process
  (a second node, or anything else with write access to the root) that renames a new note over one a read
  has just opened still makes the core's cage refuse the read (CNT-1): a containment refusal (a 500, with a
  `containment-refused` audit row), and a `notes.publish` grant redeemed for it is spent. Before
  CSR-WO-2013 such a read could see an empty or partial note. Measured by `-2013`'s adversarial pass at the
  handler without the note lock, with `notes.replace` running continuously: 9.5% of reads and 14.7% of
  publishes refused (20,000 each). With the lock, in one process: 0 (FEEDBACK, `-2013a`).
- **A write keeps the file's permission bits, not its owner.** The core's `cage.replace` refuses a file this
  process may not write, and copies an existing file's permission bits to the new one (CNT-10). The owner,
  ACLs and extended attributes of the old file are not kept; the new file belongs to the node's user.
- **A crash during a write: a temporary file stays.** A crash between the cage's temporary file and its
  rename leaves the old file whole and one `.clearseal-replace-*` file in the root. Nothing removes it
  automatically; the operator may. Measured: the core's CNT-9, in the same test file.
- **A directory component swapped for a symbolic link: detected, not prevented.** Someone who can rename
  entries in a root's path can swap a directory for a symbolic link between the cage's check and its
  rename, which then lands outside the root. The cage's after-the-fact check finds it and the call is
  refused, but the file has been written there. An OS cage, or a path only the operator can write,
  prevents it. Measured: the core's CNT-7 and CNT-9, in the same test file.
- **The root's parent directory: every writing tool.** Someone who can rename entries in the directory
  that holds a root (`/srv/clearseal/teaching`, the parent of both default roots) can swap the root for a
  symbolic link between the cage's checks and its open. `notes.append` opens its note with `wx`, and
  `notes.replace` and `notes.publish` open the cage's temporary file with `wx`. That creates the file
  before the cage can refuse it, so each can leave an empty file outside the root (a note name, or a
  `.clearseal-replace-*` name); nothing is written to it. This is the core's in-process cage's stated limit (a path resolved, then opened); an
  OS cage, or a parent directory only the operator can write, closes it.
- **Windows, the writing tools** (§3.6; `test/writing.test.ts` prints its WINDOWS-MEASURE and
  KNOWN-LIMIT lines on windows-latest): a hard link planted in either root is refused by
  `notes.append`, and replaced by name by `notes.replace` and `notes.publish`, its other name
  unchanged; a planted symbolic link is refused by the cage for `notes.replace` and `notes.publish`; a
  directory is refused there too, and no FIFO can be made in its file system. A rename over a file that
  another handle holds open fails there (`EPERM`, the core's CNT-9): the call fails, the old file stays
  whole and the temporary file is removed, so a reader holding a note or a copy open can make a write
  fail. The cage's own
  stated Windows race (a link swapped in between its check and its open, with no `O_NOFOLLOW`) is the
  larger one, and only an OS cage closes it.

So the notes root and the publish root, and the directory that holds them, must be writable only by the
operator who pins them.

**The failure tour: `npm run tour`** (CSR-WO-2005 §1.5). Run from the repository root after `npm ci --ignore-scripts`
(it builds the core first, so a fresh clone needs nothing else), it starts real teaching nodes on loopback, with throwaway keys, roots and manifests made at run time in
temporary directories, and walks through thirteen controls refusing: northstar §3's five steps (an edited
description, an undeclared sink, unsigned messages, a state-changing call without approval, a token for
another server), then Rule-of-Two as a person's, dropping `elevated`, `owned_state` without a basis,
the exec fixture, a window as one principal's, the rate limit and the tripwire, a truncated audit
log, and a key forged inside a string, which the node's shape of the call shows for what it is. Each step prints what was tried, the expected refusal, the core's own words, and the clause with
its rule id. The tour exits non-zero at the first control that does not refuse, naming the step and
what it saw instead, and removes everything it made, also on failure or on Ctrl-C; a second Ctrl-C
while it cleans up is ignored. On Windows a kill from another process ends it at once, with no cleanup
(Node's documented behaviour, measured in `test/tour.test.ts`).

**It is development code, not a boundary.** It lives in `test/tour/`, beside the tests: it is never
exported or published, nothing in `src/` reaches it, and a deployed edition cannot. `test/tour.test.ts`
runs it end to end in CI, and the control-deletion job names its steps, so a control that stops
refusing turns its step red.

A real authorization-code flow with PKCE and a resource indicator, against this edition's node, is in
[`dev/as-harness/WALKTHROUGH.md`](../../dev/as-harness/WALKTHROUGH.md): a development harness, labelled not a
product, that the tour does not use.
