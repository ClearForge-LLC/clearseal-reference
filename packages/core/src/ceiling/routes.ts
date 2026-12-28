// The window routes on the approval listener (CSR-WO-2003 §1.2, §1.4; ceiling/RULES.md WIN-11…WIN-18,
// WIN-23). Served only when a window policy is loaded; the main listener serves none (APR-7).
//
//   POST /approval/windows            {"principal", "tools", "purpose", "seconds"}: a proposal; opens nothing
//   GET  /approval/link/<token>       the proposal or window, for the person the notifier reached
//   POST /approval/link/<token>       {"code", "decision": "approve" | "decline" | "close"}: that person's decision
//   ... /approval/requests/<window>   a delegated decision on a window: refused by name (WIN-13)
//
// Any other path, and a link that names no window, falls through to the approval routes unchanged.

import type { IncomingMessage, ServerResponse } from "node:http";
import { isIPv4 } from "node:net";

import { readBody, send } from "../approval/listener.ts";
import type { ApprovalService } from "../approval/service.ts";
import type { RateLimiter, Take } from "../rate-limit/limiter.ts";
import { JsonParseError, parseJsonStrict } from "../transport/json.ts";
import type { ProposalRefusal, WindowBook, WindowDecision, WindowDecisionRefusal } from "./windows.ts";

export interface WindowRouteContext {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly service: ApprovalService;
  readonly windows: WindowBook;
  /** The address budget when the request arrived (APR-26). */
  readonly budget: Take;
  /** A failure: charged to the address, 429 with its budget empty (APR-26). */
  readonly fail: (status: number, body: unknown) => void;
  readonly limited: (retryAfterS: number) => void;
  /** The per-credential budgets: a live link is a credential for its own window only. */
  readonly approvers: RateLimiter;
}

const PROPOSAL_STATUS: Readonly<Record<ProposalRefusal, number>> = Object.freeze({
  malformed: 400,
  "principal-not-listed": 400,
  wildcard: 400,
  "tool-not-windowable": 400,
  "duplicate-tool": 400,
  "purpose-required": 400,
  duration: 400,
  "self-approval": 403,
  "too-many": 409,
  "window-open": 409,
  "no-peer": 400,
});

const DECISION_STATUS: Readonly<Record<WindowDecisionRefusal, number>> = Object.freeze({
  unknown: 404,
  "wrong-code": 403,
  "link-burned": 410,
  "link-used": 410,
  "link-expired": 410,
  "window-open": 409,
  decided: 409,
  "not-open": 409,
});

/** The network peer the listener accepted the request from (WIN-17), as `address:port` (`[address]:port` for
 *  IPv6; an IPv4-mapped address as IPv4). Never a forwarding header: those are the caller's own words.
 *  Undefined when the socket no longer has one. */
export function peerOf(req: IncomingMessage): string | undefined {
  const { remoteAddress, remotePort } = req.socket;
  if (remoteAddress === undefined || remotePort === undefined) return undefined;
  const mapped = remoteAddress.toLowerCase().startsWith("::ffff:") ? remoteAddress.slice(7) : undefined;
  const address = mapped !== undefined && isIPv4(mapped) ? mapped : remoteAddress;
  return `${address.includes(":") ? `[${address}]` : address}:${String(remotePort)}`;
}

/** The decision a body asks for, and its code; undefined if malformed or the code is missing. */
function parseWindowDecision(bytes: Buffer | undefined): { decision: WindowDecision; code: string } | undefined {
  if (bytes === undefined) return undefined;
  let v: unknown;
  try {
    v = parseJsonStrict(bytes.toString("utf8"), 2);
  } catch (err) {
    if (err instanceof JsonParseError) return undefined;
    throw err;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return undefined;
  const { decision, code } = v as Record<string, unknown>;
  if (decision !== "approve" && decision !== "decline" && decision !== "close") return undefined;
  if (typeof code !== "string" || code.length > 32) return undefined;
  return { decision, code };
}

/** Serves the request if it is a window route; false and nothing written if it is not. */
export async function serveWindowRoute(c: WindowRouteContext): Promise<boolean> {
  const { req, res, service, windows, fail } = c;
  const url = req.url ?? "";
  if (url === "/approval/windows") {
    // Taken before the body is read: a socket that closes while it is read has no peer to show.
    const proposer = peerOf(req);
    // WIN-13: a delegated approver neither proposes nor opens a window; a bearer here is refused by name.
    if (!c.budget.ok) {
      c.limited(c.budget.retryAfterS);
      return true;
    }
    if (req.headers.authorization !== undefined) {
      // An unverified bearer is junk to this route: counted into APR-22's burst row, refused by name.
      service.noteUnauthenticated();
      fail(403, { error: "delegated-cannot-open" });
      return true;
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      fail(405, { error: "method" });
      return true;
    }
    const r = service.proposeWindow(await readBody(req), proposer);
    // WIN-16: every proposal is charged to its address, accepted or not. L5 (CSR-WO-2012): an unauthenticated
    // proposer learns only that it was refused; the reason is the audit's (the burst row's `reasons`).
    if (r.kind === "refused") fail(PROPOSAL_STATUS[r.reason], { error: "refused" });
    else fail(202, { proposed: r.view, decide: "the operator was sent a link and a code; a window opens only when a person posts both" });
    return true;
  }
  const requests = /^\/approval\/requests\/([A-Za-z0-9_-]{1,128})$/.exec(url);
  if (requests !== null && windows.isWindow(requests[1] ?? "")) {
    if (!c.budget.ok) {
      c.limited(c.budget.retryAfterS);
      return true;
    }
    // WIN-13: a window is decided by a person through its link and code, never by a delegated approver. L6
    // (CSR-WO-2012): only a verified approver's attempt is a row of its own; anyone else is counted.
    const verdict = await service.verifyDelegated(req.headers);
    // G6 (R4): a verifier that broke its contract is counted by its reason and charged, as on the approval routes.
    if (verdict !== undefined && verdict !== "timeout" && verdict.kind === "contract") {
      service.noteUnauthenticated(verdict.reason);
      fail(500, { error: "internal" });
      return true;
    }
    if (verdict === undefined || verdict === "timeout" || verdict.kind !== "principal") {
      service.noteUnauthenticated(verdict !== undefined && verdict !== "timeout" && verdict.kind === "refused" ? verdict.reason : undefined);
      fail(401, { error: "unauthenticated" });
      return true;
    }
    service.windowRefused(requests[1] ?? "", windows.policySha256, verdict.id);
    fail(403, { error: "human-required" });
    return true;
  }
  const link = /^\/approval\/link\/([A-Za-z0-9_-]{1,128})$/.exec(url);
  const token = link?.[1] ?? "";
  if (link === null || !windows.hasLink(token)) return false;
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    fail(405, { error: "method" });
    return true;
  }
  const d = windows.describeLink(token);
  if ("kind" in d) {
    // As the approval routes do (APR-26): with the address budget empty, a spent link is counted, never a
    // row each, and answered 429.
    if (!c.budget.ok) {
      service.noteUnauthenticated();
      c.limited(c.budget.retryAfterS);
      return true;
    }
    // A used, burned or expired link replayed with a decision keeps its own row (APR-22): the book writes it.
    if (req.method === "POST") {
      const body = parseWindowDecision(await readBody(req));
      if (body !== undefined) windows.decideByLink(token, body.code, body.decision);
    }
    fail(DECISION_STATUS[d.reason], { error: d.reason });
    return true;
  }
  // A live link is a credential for its own window: charged to that window's budget (APR-26's shape).
  const own = `window:${d.window}`;
  const t = c.approvers.peek(own);
  // Reads and approvals spend the link's own budget. A close never waits on it: reads cannot hold a window
  // open, and wrong codes on a close burn the link, which closes the window (WIN-23).
  if (!t.ok && req.method === "GET") {
    c.limited(t.retryAfterS);
    return true;
  }
  if (req.method === "GET") {
    c.approvers.take(own);
    send(res, 200, { window: d, decide: 'POST this URL, Content-Type: application/json, with {"code": "<the code you were sent>", "decision": "approve" | "decline" | "close"}' });
    return true;
  }
  const body = parseWindowDecision(await readBody(req));
  if (body === undefined) {
    fail(400, { error: "a decision and the code are required" });
    return true;
  }
  // L11 (CSR-WO-2012): every decision, a close included, is charged to the link's own decision budget before
  // it is tried, and refused 429 with that budget empty, so a wrong code is never weighed for free. Reads
  // spend the read budget only, so they can never hold a window open (WIN-23).
  // As before L11, an approval or a decline still needs the read budget too; only a close is never held by it.
  if (!t.ok && body.decision !== "close") {
    c.limited(t.retryAfterS);
    return true;
  }
  const decision = c.approvers.take(`${own}:decide`);
  if (!decision.ok) {
    c.limited(decision.retryAfterS);
    return true;
  }
  const r = windows.decideByLink(token, body.code, body.decision);
  if (r.kind === "decided") send(res, 200, { decided: body.decision, state: r.state });
  else fail(DECISION_STATUS[r.reason], { error: r.reason });
  return true;
}
