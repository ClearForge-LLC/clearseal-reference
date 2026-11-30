// Notifiers (CSR-WO-2001 §1.4; approval/RULES.md APR-10, APR-16). A notifier is the only place the
// confirm-URL's link and code go: never the audit store, never a response to the caller.

import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { LookupAddress } from "node:dns";
import { isIP, type LookupFunction } from "node:net";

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

/** The proposer's text inside « », escaped: its own « and », and every bracket that looks like them, so it
 *  cannot seem to close the delimiter, and every run of white space as one space, so padding cannot push a
 *  fake line onto a wrapped terminal's next row (CSR-WO-2012 adversarial L-4). */
function delimited(text: string): string {
  return `«${visible(text)
    .replace(/[«»‹›《》〈〉⟨⟩❮❯]/gu, (c) => `\\u{${(c.codePointAt(0) ?? 0).toString(16).toUpperCase()}}`)
    .replace(/ {2,}/gu, " ")}»`;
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
 * POSTs the notification as JSON to an operator URL (APR-16): `https` only (checked at start), and no
 * redirect followed, since a redirect could carry the link and code somewhere the operator never named.
 * TLS is verified by an explicit `rejectUnauthorized: true` on the request itself (CSR-WO-2012 L9), so
 * `NODE_TLS_REJECT_UNAUTHORIZED=0` in the process environment cannot turn verification off.
 */
export class WebhookNotifier implements Notifier {
  readonly #url: URL;
  readonly #timeoutMs: number;
  constructor(url: string, timeoutMs = 5_000) {
    this.#url = new URL(url);
    this.#timeoutMs = timeoutMs;
  }
  notify(n: Notification): Promise<void> {
    return this.deliver(n);
  }
  /**
   * Delivers to the URL. With `address`, the connection goes to that address only, and the host stays in
   * TLS SNI and `Host`: the guard passes the address it checked, so nothing resolves the name a second
   * time between the check and the connection (CSR-WO-2012 L12).
   */
  deliver(n: Notification, address?: string): Promise<void> {
    const body = JSON.stringify(shown(n));
    const host = this.#url.hostname.replace(/^\[|\]$/g, "");
    const pinned: LookupFunction | undefined =
      address === undefined
        ? undefined
        : (_name, options, callback) => {
            const family = isIP(address);
            if (options.all === true) (callback as (err: null, addresses: LookupAddress[]) => void)(null, [{ address, family }]);
            else (callback as (err: null, address: string, family: number) => void)(null, address, family);
          };
    const send = this.#url.protocol === "https:" ? httpsRequest : httpRequest;
    return new Promise((resolve, reject) => {
      // The whole delivery is bounded, not only an idle socket: a slow endpoint cannot hold it open.
      const deadline = setTimeout(() => req.destroy(new NotifyError("timeout")), this.#timeoutMs);
      const settle = (err?: NotifyError): void => {
        clearTimeout(deadline);
        if (err === undefined) resolve();
        else reject(err);
      };
      const req = send(
        {
          hostname: host,
          port: this.#url.port === "" ? undefined : Number(this.#url.port),
          path: `${this.#url.pathname}${this.#url.search}`,
          method: "POST",
          headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
          timeout: this.#timeoutMs,
          rejectUnauthorized: true,
          ...(isIP(host) === 0 ? { servername: host } : {}),
          ...(pinned === undefined ? {} : { lookup: pinned }),
        },
        (res) => {
          res.destroy();
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400) settle(new NotifyError("redirect"));
          else if (status < 200 || status >= 300) settle(new NotifyError(`status-${String(status)}`));
          else settle();
        },
      );
      req.on("timeout", () => req.destroy(new NotifyError("timeout")));
      req.on("error", (err) => settle(err instanceof NotifyError ? err : new NotifyError("unreachable")));
      req.end(body);
    });
  }
}
