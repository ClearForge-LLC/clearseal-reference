// Notifiers (CSR-WO-2001 §1.4; approval/RULES.md APR-10, APR-16). A notifier is the only place the
// confirm-URL's link and code go: never the audit store, never a response to the caller.

import { visible } from "./visible.ts";

/** What an approver is told. */
export interface Notification {
  readonly requestId: string;
  /** CSR-WO-2003: "window" for a window proposal (its `tool` is the proposal, as one line); absent: a call. */
  readonly kind?: "window";
  readonly tool: string;
  readonly requester: string;
  /** The one-time link: the approval listener's base URL and the link token. */
  readonly link: string;
  readonly code: string;
  /** Whether only a human may decide it (APR-6). */
  readonly humanOnly: boolean;
  readonly expiresInSeconds: number;
  /** CSR-WO-2012 L7: a window proposal's purpose, the proposer's own words, written last and delimited so
   *  it can never pass for a field the node wrote. Absent for a call. */
  readonly purpose?: string;
}

/**
 * APR-19: the notification as it is written out, every caller-influenced field (the requester and the
 * tool) through the approver's-view escape, so a requester cannot write a line of its own or a
 * terminal control. The request id, link and code are the node's own.
 */
export function shown(n: Notification): Notification {
  return { ...n, requester: visible(n.requester), tool: visible(n.tool), ...(n.purpose === undefined ? {} : { purpose: delimited(n.purpose) }) };
}

/** The proposer's text inside « », escaped, its own « and » escaped too so it cannot close the delimiter. */
function delimited(text: string): string {
  return `«${visible(text).replace(/[«»]/gu, (c) => `\\u{${(c.codePointAt(0) ?? 0).toString(16).toUpperCase()}}`)}»`;
}

export interface Notifier {
  /** Delivers one notification; rejects when it could not. */
  notify(n: Notification): Promise<void>;
}

/** Development: one line on stderr. The operator's terminal is the out-of-band channel. */
export class StderrNotifier implements Notifier {
  notify(notification: Notification): Promise<void> {
    const n = shown(notification);
    // L7: for a window, the node's own parts first (the request, what it would open, who proposed it, how to
    // decide), the proposer's words last.
    if (n.kind === "window") {
      process.stderr.write(`[approval] window proposal ${n.requestId}: ${n.tool}; open ${n.link} and enter the code ${n.code} within ${String(n.expiresInSeconds)} s; purpose: ${n.purpose ?? "«»"}\n`);
      return Promise.resolve();
    }
    process.stderr.write(`[approval] ${n.requester} asks to run ${n.tool} (request ${n.requestId}${n.humanOnly ? ", a human must decide" : ""}); open ${n.link} and enter the code ${n.code} within ${String(n.expiresInSeconds)} s\n`);
    return Promise.resolve();
  }
}

/** Keeps what it was given (the test backend). */
export class MemoryNotifier implements Notifier {
  readonly sent: Notification[] = [];
  notify(n: Notification): Promise<void> {
    this.sent.push(n);
    return Promise.resolve();
  }
}

/** A notifier that could not deliver: the reason, for the audit. */
export class NotifyError extends Error {
  override name = "NotifyError";
}

/**
 * POSTs the notification as JSON to an operator URL (APR-16): `https` only (checked at start), TLS
 * verified (fetch's default; nothing here turns it off), and no redirect followed, since a redirect
 * could carry the link and code somewhere the operator never named.
 */
export class WebhookNotifier implements Notifier {
  readonly #url: string;
  readonly #timeoutMs: number;
  constructor(url: string, timeoutMs = 5_000) {
    this.#url = url;
    this.#timeoutMs = timeoutMs;
  }
  async notify(n: Notification): Promise<void> {
    let res: Response;
    try {
      res = await fetch(this.#url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(shown(n)), redirect: "manual", signal: AbortSignal.timeout(this.#timeoutMs) });
    } catch (err) {
      throw new NotifyError(err instanceof Error && err.name === "TimeoutError" ? "timeout" : "unreachable");
    }
    await res.body?.cancel();
    if (res.status >= 300 && res.status < 400) throw new NotifyError("redirect");
    if (!res.ok) throw new NotifyError(`status-${String(res.status)}`);
  }
}
