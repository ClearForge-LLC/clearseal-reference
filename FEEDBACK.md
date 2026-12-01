# FEEDBACK: CSR-WO-2012a (the deletion runner's pipe test: an intermittent failure, its cause and fix)

Branch `wo/CSR-WO-2012a`, cut from `main` at `dad91ac`. Asked by the architect after the test failed once
on docs PR #108 (0 bytes arrived, in 41 ms) and passed on `main` and on the re-run. Built on Node v24.21.0
on the build host, 2026-12-01. Every commit's author and committer is the project bot's noreply address.
One pull request, left unmerged.

## The cause: the test, not the runner

The test at `scripts/control-deletion.test.mjs` paused the runner's stdout, waited for the child's `exit`,
and only then attached its `data` listener. When a child process exits, Node resumes every stdio stream of
it that has no `readable` listener (`flushStdio`, scheduled on the next tick after `exit`, so before the
test's awaiting code runs). With no `data` listener yet, everything the reader's stream had already
buffered was emitted to no one. Only what was still in the kernel pipe arrived: 0 bytes when the stream
had taken all of it, as on CI.

How it was found:
- **Capture.** The test now carries the child's exit and stderr into every assertion message. A first
  local failure (1 in 30) read `25368 bytes arrived; exit {"code":0,"signal":null}, stderr: ""`. So the
  runner was not crashing.
- **Instrumentation.** A scratch copy of the runner reported its queued stdout just before it exits, over
  120 runs 8 at a time. Every short read had the last row and lost the head. The runner had exited cleanly
  in about 30 ms with nothing queued: it had written all 117 KB.
- **The runner was never held.** The reader's stream buffer plus the pipe hold about 128 KB, more than the
  real 117 KB list. So the old test could not tell a runner that waits for its output from one that does
  not.

Both of the architect's guesses were in it: the listeners came after the exit, and the "slow" reader was
not slow.

**A correction to `-2012`'s FEEDBACK.** Its before-and-after for the runner's flush ("before the fix 26,533
bytes arrived") came from this same test, so that "before" figure was this race, not proof that the runner
lost output. The runner's flush is now proven directly; see below.

## The fix

All in the test; the runner is unchanged.
- **Listener from the start.** A `readable` listener is attached at spawn, so stdout stays paused and Node
  never resumes it into nothing. The output is read with async iteration after the wait.
- **A child that is really held.** A synthetic 3,000-row manifest (`--manifest`, copied from the real
  first row) makes `--list` about 1.4 MB, far beyond the pipe and the stream buffer together. The runner
  is held by the full pipe until the reader reads.
- **Assertions:**
  - the runner is still running after a second unread (held by the pipe);
  - it exits 0;
  - the list is over 64 KB, and its last row arrives (both checks kept as they were).
- **Messages.** Every assertion message carries the child's exit and its stderr, read from the start.

## Proof

| Run | Result |
|---|---|
| `main`'s test, 50 runs 8 at a time | 4 failures: 0, 17,287, 25,150 and 26,588 bytes arrived |
| The new test against the runner with its flush removed (a bare `process.exit`) | fails: "the runner was still running after a second unread", the runner having exited 0 |
| The new test against the runner as it is, 50 runs in a loop | 50 pass, all 18 of the file's tests each time |
| The same, 50 more runs 8 at a time | 50 pass |

The runner's flush, measured on its own on the 1.4 MB list (20 runs each):
- a bare `process.exit` lost the end of the list 20 times in 20, keeping about 115 KB;
- the flush as built (an empty write's callback, then exit) lost nothing;
- `process.exitCode` with no exit also lost nothing.

## Gates

- `npm run check` at `611cb65` (the code head; only this file changes after it): green, 21 + 1,175 + 69 +
  8 + 5 tests, with typecheck, lint and build.
- Lint and typecheck green. `scripts/control-deletion.test.mjs` passes, run 100 times as above.
- No deletion row names this file, so no row changes. `control-deletion --self-test` passes.
- The leak gate passes in all three modes. No deployment identifiers in the diff or the commit messages.
- **Reduction pass (diff):** +29 net (52 added, 23 removed, one file), all of it the synthetic manifest, the
  held-runner assertion and the failure messages. 0 duplicates removed, 0 dead paths removed, 0 protected
  kept, nothing to remove: the old wait and listeners were replaced, not kept beside the new ones.

## Deliberately not built

- No change to the runner. Its flush is shown to hold.
- No retry or longer timeout in the test. The failure was a race in how the test read, not a slow machine.
