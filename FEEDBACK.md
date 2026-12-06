# FEEDBACK: CSR-WO-2014 part A (the dependency audit fails the build, with one written, expiring exception)

Branch `wo/CSR-WO-2014`, cut from `main` at `14b8ffe` (the WO's docs merge). Measured on Node v24.21.0 and npm
11.19.0 on the build host, 2026-12-06. Every commit's author and committer is the project bot's noreply address.
Part A only; part B (the re-lock) waits for 2026-12-12.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## 0. Promote-or-needs-none on `-2006`'s FEEDBACK: needs none

Its findings and the gate's rulings on them are in architecture §10 (the 2026-12-06 rows for `-2006` and for the
gate's ruling), recorded by docs PR #121 (`14b8ffe`).

## 1. §A.0 answers

### Q1. What `npm audit --json` reports today

Run at `14b8ffe`, in a full checkout and again in a `git archive` copy with no `node_modules` (the audit job runs
no `npm ci`). Both runs gave the same result. Advisories are read per advisory, from each finding's `via` objects,
not from the package-level `severity` (that is the maximum over a package's advisories).

| Tree | Package | Advisory | Severity | Affected range |
|---|---|---|---|---|
| root | `cross-spawn` | GHSA-ghv9-86vm-4v8m | **critical** | `>=7.0.0 <7.1.0` |
| root | `cross-spawn` | GHSA-m6qr-m48x-3xhh | **high** | `>=7.0.4 <7.1.0` |
| root | `cross-spawn` | GHSA-w3gc-668g-rf8f | **high** | `>=7.0.0 <7.1.1` |
| root | `minimatch` | GHSA-3924-r96c-gp9w | low | `>=11.0.6 <=11.0.9` |
| `dev/as-harness` | `cross-spawn` | GHSA-ghv9-86vm-4v8m | **critical** | `>=7.0.0 <7.1.0` |
| `dev/as-harness` | `cross-spawn` | GHSA-m6qr-m48x-3xhh | **high** | `>=7.0.4 <7.1.0` |
| `dev/as-harness` | `cross-spawn` | GHSA-w3gc-668g-rf8f | **high** | `>=7.0.0 <7.1.1` |

Package-level counts: root `critical 1, low 1` (2 packages); harness `critical 1` (1 package).

- **No flag-and-stop.** Neither tree reports a High or Critical other than the three named.
- **The severities are not three Criticals.** Architecture §10's `-2006` row calls the three advisories "Critical".
  npm reports one Critical and two High. Each exception entry carries the severity npm reports for its advisory,
  because the gate fails an entry whose severity differs from its finding (§A.2). · architecture §10 · record ·
  none needed for the gate; the §10 wording could be corrected at the next docs pass · no decision needed.
- **`minimatch` (low)** is below the gate's level and is neither gated nor excepted.
- **When the registry cannot be reached**, `npm audit --json` (measured against a closed loopback port) exits 1, the
  same code it uses for "findings present". It writes `{"message": "...", "error": {...}}` with no `metadata`. The
  exit code therefore cannot tell findings from failure, so the gate judges the report itself.

### Q2. Does the control-deletion harness reach a script under `.github/scripts`? **No.**

- A stub may change only a package's source (`packages/*/src/**`) or one of three named test-code controls
  (`TEST_CODE_CONTROLS`, `scripts/control-deletion.mjs:133`: the two supply-boundary files and
  `scripts/leak-gate.mjs`, the last added by an owner's ruling in `-2012` §1.16).
- A named test counts as red only when its assertion is thrown from a file under `packages/*/test/`
  (`scripts/control-deletion.mjs:418`).
- A deletion row for the gate would therefore need a test file under `packages/`, which the scope fence forbids.
  It would also need an edit to the runner's control list, and new rows in `controls.json` and `rows.lock`.
  Those rows would collide with PR 122 (`-2013`), which adds rows.

**The equivalent, held to N5 the same way:** a stub runner of the gate's own.

- `.github/scripts/audit-summary.deletions.test.mjs` holds one reviewed stub per guard, as an exact text
  replacement in `audit-summary.mjs`.
- For each stub, it applies the stub to the committed source and imports the stubbed module (from a `data:` URL;
  nothing is written to disk). It then runs the named test case against the stubbed module and requires the case
  to fail **by assertion** (`ERR_ASSERTION`).
- **A stub fails the run** when its old text does not occur exactly once (stale), when the named case stays
  green, or when the case fails by some other error.
- **A guard without a stub fails the run.** The gate exports its list of rule ids, and every rule must have a stub.
- **Every case must pass on the real module** in the same run.
- It runs in the `audit` job, ahead of the audit itself, on Linux, with no network.
