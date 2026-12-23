# CSR-WO-3004a — Copies at the cage's native boundary, frozen data back

> **Status: merged `ec7ec6c` (PR #168, 2026-12-23) on the gate's ruling, after three rounds, a sixth outside review and its re-check (FEEDBACK §21 to §23).** No High or Medium within reach of a remote caller or an honestly written edition was open at merge; what needs a deliberately hostile edition is a stated limit, carried to the backlog work order for editions in their own process (`CSR-WO-3005`, proposed). Started on the gate's go of 2026-12-22, after PR #167 (`CSR-WO-3004`)
> merged. It is that work order's thirteenth round, run as a work order of its own. No release until it lands. Its
> adversarial pass found that the lockdown alone did not hold the class against Node's own asynchronous work (F106);
> the gate ruled the consumers deleted and the inventory made fail-closed, which item 4 builds. A fifth outside review
> of round 1's head found a close that handed the live socket back (F114, Critical) and prototypes only the permitted
> globals' instances reach left unfrozen (F115, Low); the gate approved round 2 (item 5) with a stopping rule of its own.
> A sixth outside review found the cage's step split interleaving concurrent appends (F117, Medium, within reach of an
> honest edition), with three smaller findings and a note; the gate approved round 3 (item 6) for those alone.
>
> **Security-critical.** It changes what crosses the cage's boundary in both directions. The architect reviews it, and
> an external red team runs before merge.

**Repo:** `ClearForge-LLC/clearseal-reference` · **Base:** `main` at the squash of #167. **Branch:**
`wo/CSR-WO-3004a`. **Phase:** P3.

**Grounds:** `containment/RULES.md` SYS-13 to SYS-19; `node/RULES.md` NODE-3; FEEDBACK §17.0 (the inventory) and §20.

## Why

The outside review of R12's head found one class with two faces, both confirmed: **call-time crossing.** The core
handed objects a handler owns to Node's asynchronous native work, and handed a handler live objects of Node's and the
core's own classes.

- **In (High).** A read or a write of the cage passed the handler's own byte view to Node's thread-pool work, which
  keeps the view's address until the work runs. A handler that freed that memory in the meantime made the core read
  or write memory that belonged to something else by then.
- **Out (Medium).** `stat` answered Node's own stat object. Its prototype is the one every type check in the process
  reads through, the cage's own among them, and nothing froze it, so one call could change what every later check
  saw. The core's error classes were unfrozen too.

## What it builds

1. **Copy in, copy out (R13-1, `containment/RULES.md` SYS-20).** Every byte the cage gives native work is in a buffer
   the cage allocated and no handler holds: writes copy when called, reads read into the cage's buffer and copy out
   once settled, refusing a view that was detached or shrunk meanwhile. A type only the cage's allocation makes holds
   it at compile time; a structural test names every method and what crosses it. **Second layer (NODE-13):** the
   lockdown deletes the two `ArrayBuffer` methods that free memory at once, and its check refuses a process where one
   remains.
2. **Frozen plain data back (R13-2, SYS-21).** Every result is a frozen record, a frozen array or a byte copy; `stat`
   answers numbers and a type, never Node's object; every error is frozen, the core's own refusal classes frozen at
   load and anything else copied into a plain error. The cage's type checks read the mode's bits. **Second layer
   (NODE-3):** the lockdown freezes the stat and directory-entry prototypes and the core's handed errors.
3. **The two Lows stated or bounded** (FEEDBACK §21.1): the global object staying extensible, and the static rules'
   time at the node's start.
4. **The second layer for Node's own work (F106, the gate's ruling; NODE-13).** The lockdown deletes the globals that
   hand bytes to asynchronous native work uncopied (the compression streams), classes every global it leaves as
   copying its bytes, reading only the live view, or taking none, with a fingerprint of its members, and its check
   refuses a start holding a global it does not class. A test measures every global classed as taking bytes. **What
   edition authors lose, stated:** compression of any kind, and `ArrayBuffer`'s `transfer` and
   `transferToFixedLength`; a global a later Node adds is unavailable, and stops the start, until it is classed.
5. **One check on every value the cage hands (round 2, SYS-22; F114, F115, F109).** The core mints what it hands, and
   one check, at every path a value takes to a handler, passes a primitive or a value the core minted: a frozen record
   or array of the plain prototypes, a frozen function, or a copy of bytes the cage allocated; anything else is withheld with a frozen
   refusal and the node's row. Every close settles with nothing. **Second layers (NODE-3):** the lockdown freezes the
   stream handles' prototypes, and the prototypes the permitted globals' instances lead to, checked by a committed
   sweep. F109 is built. **What edition authors lose, stated:** a file read's `buffer` echo; a supplied service
   effect must answer a handle the core minted (F116).
6. **The step split, as an honest edition meets it (round 3, SYS-14, SYS-20; F117 to F121).** On a file opened for
   append each write is one native write, bounded before it starts (1 MiB), and a short one fails the call with its own
   row; a file's close and the call's end let every operation started before them finish; a connection's read answers
   a `Buffer`, as `readFile` does; the tool-call row is written once the reply is measured. The notes for edition
   authors (containment/RULES.md) state the limits, and that a handed error is wrapped, never mutated.

## Passes

Reproductions of both findings as committed tests, each layer proven with the other taken away; deletion rows for
every guard this changes; an adversarial pass and a reduction pass; FEEDBACK §21 as §20 is, whose first table lists, for each cage
method, what it gives Node's work and what it gives back. Round 2: the outside review's reproductions as committed
tests, a walk over every method's answer and a structural test of every path out, its rows, and FEEDBACK §22 in §21's
shape, whose first table lists every path a value takes to a handler. Round 3: a red-proof per finding, each failing on
round 2's head; its rows; FEEDBACK §23.
