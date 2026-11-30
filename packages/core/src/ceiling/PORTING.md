# Windows: the deployer's guide (CSR-WO-2003)

For a developer loading their own tools into the reference node who has not read the work order. The
rules themselves, each with its proof, are in `RULES.md` beside this file.

## What a window is for

By default every call to an `elevated` tool waits for a person to approve that exact call. That is right
for a one-off, and wrong for planned work: forty changes in an hour should not mean forty approvals. A
**window** lets a person say once: *"for the next hour, this caller may use these tools, for this
purpose"*. Calls inside it run without a per-call approval, and each is audited as run under that window.

Windows are **off** unless you load a window policy. Without one, nothing here runs.

## The ceiling: what no policy can lift

The ClearSeal standard (§3) says a Rule-of-Two obligation (an `untrusted_input_facing` tool that is
`state_change` or `arbitrary_exec`) is discharged "by an elevated human confirmation or by demonstrable
containment". A window is neither: it is an earlier, broader yes, not the confirmation of a call. So:

- **No window covers a Rule-of-Two tool.** That includes one whose containment already discharges it: the
  core reads the obligation, not what discharges it.
- **No window covers an `arbitrary_exec` tool**, trusted-facing or not.
- **Only an `elevated` tool** can be windowed; any other has no approval for a window to stand in for.

This is code, not configuration. A policy that names such a tool refuses to start, and names it.

## Writing a window policy

A JSON file with exactly these keys (JSON has no comments, so they are explained here):

```json
{
  "v": 1,
  "max_seconds": 3600,
  "idle_seconds": 900,
  "principals": ["example-agent-sub-NOT-REAL"],
  "tools": ["example_deploy_release", "example_rotate_cache"]
}
```

- `v`: the policy format, 1.
- `max_seconds`: the longest window a person may open. The core sets no upper bound; you choose. Start
  short.
- `idle_seconds`: a window with no call for this long closes. At most `max_seconds`.
- `principals`: the callers a window may name, as their tokens' `sub`, exactly. A window names one of
  these; nothing else can be named. No `*`.
- `tools`: the tools a window may cover. **Opt-in**: a tool you do not list is never windowed. Each must
  be pinned in your approved manifest, admitted at start, and below the ceiling. No `*`.

`pins/window-policy.example.json` is this example. Its names are fake on purpose.

Then set `CLEARSEAL_WINDOW_POLICY` to its absolute path (or a `file:` URL), with
`APPROVAL_BACKEND=listener`, and **pin it**: set `CLEARSEAL_WINDOW_POLICY_SHA256` to the SHA-256 of the
exact bytes you deploy, 64 lowercase hex characters.

```sh
sha256sum /etc/clearseal/window-policy.json        # Linux; the first field is the digest
node -e "process.stdout.write(require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(process.argv[1])).digest('hex'))" C:\clearseal\window-policy.json
```

The node reads the policy once at start, the way it reads the manifest: a regular file, no symbolic link
on the path, never the manifest or the audit log. It hashes the bytes and compares them with the pinned
digest **before parsing anything**: a file changed without its digest refuses start, with a
`window-policy-refused` line naming both digests. A policy without its digest, a malformed digest, or a
digest without a policy also refuses start. Once it matches, the node writes one `window-policy-loaded`
line with the digest, and every window row carries it.

**Approving a policy is like approving a manifest.** Review the diff, commit it, compute and set its new
digest, restart. A changed policy is a new pinned digest, never a silent edit. A deleted policy with its
digest still set refuses start; unset both to turn windows off.

### What the core refuses at start, and why

| Refused | Why |
|---|---|
| a key other than the five, or one missing | a policy says exactly what it allows |
| `v` other than 1 | an unknown format is not guessed at |
| a length that is not a whole number of seconds from 1; `idle_seconds` over `max_seconds` | a window always ends |
| an empty list, a `*`, a duplicate (principals compared case- and width-insensitively) | a window names exactly who and what |
| a tool the manifest does not pin, or the pin gate did not admit | a window never makes a tool exist |
| a tool above the ceiling, or not `elevated` | the ceiling is the standard's |
| a policy without the listener backend | only a person on the approval listener opens a window |
| a duplicate JSON key | the bytes hashed are the bytes meant |
| bytes whose SHA-256 is not `CLEARSEAL_WINDOW_POLICY_SHA256` | pinned means compared; nothing in the file is read |
| a policy without its digest, a malformed digest, a digest without a policy | an operator who pinned one meant windows on |

## Opening, using and closing a window

1. **Propose** on the approval listener (never the main listener):
   `POST /approval/windows` with `{"principal", "tools", "purpose", "seconds"}`. A proposal opens
   nothing. A proposal is refused whole, by name, if any part is wrong. A named principal has at most one
   pending proposal and one open window; a proposal naming one principal never blocks another. A pending
   proposal holds its principal's slot for at most `APPROVAL_WINDOW_PROPOSAL_TTL_SECONDS` (default 120 s),
   then expires.
   The proposer is not authenticated: the person holding the link and code is the gate, and a principal
   asking for a window over itself is the intended use. Authenticating proposals waits for P6, where caller
   identity reaches the approval listener. Until then the approver sees where a proposal came from: the
   network address the approval listener accepted it from, never a forwarding header. **Behind a reverse
   proxy that is the proxy's address**; attribution through a proxy waits for P6 too.
2. **The operator's notifier** receives a one-time link and code, as for a call's approval, with
   `proposer: unauthenticated, from <address>` before the purpose. The link shows the proposal, the same
   proposer line included, with every invisible character escaped.
3. **Approve**: `POST` the link with `{"code", "decision": "approve"}`. Every link decision is recorded
   under `APPROVAL_HUMAN_APPROVER`. Left at its default (`operator`), that is one fixed name for whoever
   held the link and code, and start writes an `approval-approver-default` row to say so; name your
   approver. Only the link and the code
   together open a window. A delegated approver's bearer is refused, and the approver can never open a
   window for itself.
4. **Suspend**: a window's seconds run on the monotonic clock, which does not advance while a Linux host
   is suspended, so suspended time does not count. Each window is also bounded on the wall clock, at
   its opening plus `seconds` plus `idle_seconds`, so a long suspend never stretches it past that.
5. **Use**: the named principal's calls to the listed tools run without a per-call approval until the
   window expires, idles out, or is closed. Every such call writes `approval-window-ran`: the window,
   who opened it, the purpose's digest, the policy's digest, and the call's keyed digest.
6. **Close early**: `POST` the same link with `{"code", "decision": "close"}`. A restart closes every
   window: windows live in memory only, so after a restart none exists, and no row is written for the
   ones that ended (there is no timer to write it; CSR-WO-2012 §1.15).

## Seams: documented, not built

- **Per-caller tool sets** (some callers see every tool, some a curated few) are *caller entitlement*
  (roadmap P6), not windows. The verified principal reaches the gate as `ctx.principal.id` and every audit
  row carries it. An entitlement map is planned as a second pinned artifact read the way this policy is,
  and checked before the approval gate. A window never widens what a principal may call at all.
- **A port's own tools under a window.** Say a port adds a tool that mints a short-lived credential, or
  one that merges a change. Pin each `elevated`, trusted-facing (`untrusted_input_facing: false`),
  `state_change`. It is then below the ceiling, and the deployer may choose to list it. Whether to is your
  call: listing a tool says that during a window, this caller's say-so is enough for it. If a tool's input
  can carry text from outside (an issue body, a web page), pin it `untrusted_input_facing: true`. That puts
  it above the ceiling, where every call needs a person.

## What stays outside

A general shell, `run_command`, or any tool that runs what it is given is `arbitrary_exec`. The reference
refuses it at construction (`EXEC_TOOLS_FORBIDDEN`, N7, ruled 2026-11-27), and no window ever covers one.
A fork that adds such a tool leaves the reference's guarantees behind. This guide does not show how.
