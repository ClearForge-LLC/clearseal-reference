# FEEDBACK: CSR-WO-2016 (check before destroy: the cage truncates only after its checks; the approved call is the executed call)

Branch `wo/CSR-WO-2016`, cut from `main` at `2ddd379` (#127 merged; the WO is on `main` from #128). Measured
on Node v24.21.0 on the build host (Linux, x86_64), 2026-12-07, and on the CI matrix (ubuntu and windows)
where named. Every commit's author and committer is the project bot's noreply address.

Entries are in the WO's shape: finding · where · type · recommendation · decision-needed.

## 0. What reaches a handler outside `arguments`

Read from `transport/dispatch.ts` at `2ddd379`. Every handler (a tool's, a resource's, a template's and a
prompt's) is called once, by `runHandlerOnce`, as `handler(args, { ...callCtx, signal, cage })`. `callCtx` is
built in `runCall` and holds nothing else. Nothing else in the request is passed: no request id, no header
(the `x-mcp-header` values are checked equal to the arguments and dropped), no other `params` member, and no
other `_meta` key (`clearseal/approval` is read by the gate and dropped). The approval gate exists only for a
tool, because every resource, template and prompt is `read_only` by construction (CSR-WO-2009 §1.11).

| Field | Where it comes from | Can it change what a handler does? | Bound by the grant at `2ddd379`? | Rule from here (§1.2 item 2) |
|---|---|---|---|---|
| `args` | `params.arguments` | yes | yes, the call's `arguments` member (APR-2) | unchanged; `-0` normalised before the digest and the handler (§1.2 item 1) |
| `inputResponses` | `params.inputResponses` (modern era) | yes | yes, its own member (review M1) | unchanged |
| `state` | `params.requestState`, opened by the node | yes | yes: the raw token is a member, and the token is sealed to the principal, method, tool and arguments digest | unchanged |
| `protocolVersion` | the `MCP-Protocol-Version` header, which on the modern era must equal `_meta["io.modelcontextprotocol/protocolVersion"]` | yes: a handler may branch on it, and the result's shape and refusal statuses differ by era | **no**: the external red team's F4 opened a request on `2025-11-25` and redeemed it on `2026-07-28` | **bound and shown**: a member of the call |
| `clientCapabilities` | `_meta["io.modelcontextprotocol/clientCapabilities"]` on the modern era, any JSON object; `{}` on the legacy era | yes: the conformance fixture's tools branch on `sampling` and `elicitation` (`test/conformance/fixture-server.ts`), and F4 delivered capabilities the attacker chose | **no** | **bound and shown**: a member of the call |
| `principal` | the verifier's verdict, passed through as the object the verifier returned | its `id`: yes, and bound. Anything else on the object: a custom verifier may put token claims there, and two tokens with one `id` would then reach the handler differently under one grant | `id` only | **withheld** beyond `id`: the handler is handed a frozen `{ id }` |
| `signal` | the node: aborted on the handler timeout or the client's disconnect | it stops work; it carries no value the caller chose | n/a | unchanged: a cancellation, not an input |
| `cage` | the node: a frozen facade over a cage built from the tool's pinned domain | not caller-chosen | n/a (pinned) | unchanged |

**The rule recommended and built: one rule for every such field.** Whatever a handler receives that the caller
can choose is a member of the call the grant binds, so the digest covers it and the approver's shape has a
member line for it; anything else the caller does not choose, or is withheld. Binding was chosen over a
by-name refusal (`wrong-era`) for three reasons:
- one mechanism covers the era and the capabilities, and any field added later, with no new code path in
  the book;
- a mismatch is refused as `wrong-arguments`, a status clients already handle, so no new status value goes on
  the wire;
- the approver is shown what the handler will receive, not only refused a redemption after the fact.

Withholding the capabilities instead was rejected: a handler that needs elicitation reads them, so an honest
call would change.
