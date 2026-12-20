# The node's start rules

Rules for `startNode` that no other subsystem owns. The release check's are in `release/RULES.md` (RI-*); the
operator's files are containment's CNT-12.

- **NODE-1** **Definitions built from settings, once, before the gate** (CSR-WO-3003 §5, the architect's F4).
  - An edition's `definitions` may be a function of its settings. `startNode` calls it once, after the edition's
    schema has validated its variables and before the pin gate hashes anything.
  - It is passed only the edition's own variables (its prefix), frozen. The core's settings stay the core's capture.
    So an edition's prefix may be none of the core's: every prefix of a variable the core reads or inspects is
    reserved (`CORE_PREFIXES`: `CLEARSEAL_`, `AUTH_`, `PIN_`, `EXEC_`, `AUDIT_`, `APPROVAL_`, `JOURNAL_`, `RATE_`,
    `RELEASE_`, `TRIPWIRE_`, `NODE_`, `LD_`, `DYLD_`, `OPENSSL_`), and start is refused when the schema claims one.
    Before NODE-1 only the first four were reserved, which was enough while an edition received no variable at all.
    The change review found the gap (FEEDBACK §5).
  - What it returns must be a list. The list is copied and frozen, and every later read (the window book, the
    admission) reads that one list.
  - A static list still works. It is copied and frozen the same way, so a getter can no longer answer twice.
  - So the pinned definition is the one the settings built. A settings change that changes a definition is drift,
    and is refused under `PIN_STRICT`.
  - `npm run pin -- approve` builds the list the same way, from the environment it is run in. An operator pins with
    the node's environment.
  - The supply boundary checks the list the function builds with no variable set. A build under other settings is
    judged at start by the pin gate and the registry's exec refusal (N7).
  - Red-proofs (`test/node/start.test.ts`):
    - "called once, with the edition's own variables after its schema validated them, frozen; the node serves what it built"
    - "a settings change that changes a definition is drift: refused under the strict default"
    - "settings outside the schema refuse start before definitions is called; a build that is no list refuses start"
    - "pin approve builds the same list from the same environment, so the manifest it writes is the one the node admits"
    - "an edition's schema may not claim the core's own variables' prefix" and "CSR-WO-3003: the reserved prefixes cover
      every upper-case variable name the core's source quotes"
