# Contributing

> **This is a default, awaiting the project's ruling.** Whether external contributions are
> accepted beyond issues and documentation is an open question (`docs/architecture.md` §9). Until
> it is decided, the conservative policy below applies.

## What is welcome

- **Issues:** bug reports, questions, and proposals.
- **Documentation and typo fixes** as pull requests.
- **Substantive changes start as an issue**, not a pull request. The reason is the next section.

Security vulnerabilities are not issues. Report them privately, as `SECURITY.md` describes.

## How this repository is built

This repository is built by **work orders**. Each one is a numbered, scoped document under
`docs/work-orders/` that restates the invariants it touches and names the phase gate it serves.
It is proven (tests that are shown to fail, then pass) and reviewed before it merges. A change
that arrives without a work order has no phase, no gate and no restated invariant, so it can't be
reviewed on the same terms. An accepted issue becomes a work order, in the order
`docs/roadmap.md` sets.

## Versions and tags

Tags are `v0.<n>` until the first edition is proven on a host, and `v1.<n>` after. Tags are
annotated and are created by the architect at phase boundaries, never by a work order. Every tag's
`CHANGELOG.md` entry records the tagged commit beside it as
`ClearForge-LLC/clearseal-reference@<full commit SHA>`, so you can pin either the tag or the
commit. A commit cannot contain its own SHA, so that line is added in the first commit after the
tag.

## Checks every change must pass

`npm ci --ignore-scripts && npm run check` (the Node version, typecheck, lint, build, tests) and `npm run leak-gate`. CI runs every
gate as `node scripts/check.mjs`, never through npm, the development walkthrough's too (`node scripts/check.mjs
walkthrough`, which needs `dev/as-harness` installed and so runs only when named): that file starts each tool by its
own entry file with a fixed argument list and no shell, and fails on any step that does not exit 0. npm runs only the
installs, the bill of materials, the vulnerability audit and the pack, each named in a test that fails on any other
npm, npx, pnpm or yarn step in a workflow. `npm run check` calls the same file, as a local convenience; npm's own
configuration (its script shell, its workspaces setting) is outside the gate. CI also publishes a bill of materials
and a vulnerability-audit summary on every run.

The tests run through `scripts/test.mjs`, which passes a run only on plain passes. Its trust
model: it refuses a silent pass that comes from its environment, its arguments, a config file or
Node's own test controls, and it trusts what each test process reports. Test code that prints
what imitates the reporter, ends its own process early, or runs its body in a worker or child
process whose output it captures is caught by review, not by the runner. A test of one platform's behaviour is skipped
elsewhere and declared in `scripts/declared-skips.mjs`, or asserts the refusal the code defines there. It is never
returned from early: `packages/core/test/tooling/early-return.test.ts` fails when a test file or test helper, under a
test of the platform, returns before it has asserted anything. That lint is best effort and can be evaded; it catches
the honest slip. The guarantee is the declared skips plus the must-run list: the runner names every declared test that
ran and every one that skipped, and `CLEARSEAL_MUST_RUN` names files (repository paths, in any spelling the runner
resolves inside the repository; one outside it fails the run) whose declared tests must all run on a job (CI's Linux
job names the real service manager, tmpfs and write-back tests). Run it as CI does, with no `NODE_*` variable set but the one
the runner names.
