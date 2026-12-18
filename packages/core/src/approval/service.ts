// The approval backend (CSR-WO-2001 §1.2, §1.5; approval/RULES.md). The call side (`gate`, used by
// dispatch) and the decision side (the approval listener, `listen`) over one book. Two backends: the
// listener backend a node runs, and a deterministic test backend with no listener, decided in-process.

import { ApprovalBook, type Call, type CallRefusal, type Secret } from "./book.ts";
import { MemoryNotifier, type Notification, type Notifier, NotifyError } from "./notifier.ts";
import type { ApprovalSettings } from "./settings.ts";
import type { IncomingHttpHeaders } from "node:http";

import { type ReadVerdict, readVerdict, type Verifier } from "../transport/verifier.ts";
import { BURST_WINDOW_SECONDS } from "../transport/bursts.ts";
import { clearTimeoutOwn, PromiseOwn, raceOwn, setTimeoutOwn, timerHolds } from "../containment/own.ts";
import { byProposer, type ProposalRefusal, type WindowBook, type WindowView } from "../ceiling/windows.ts";

/** What a call's approval came to (APR-1…APR-3, APR-13). */
export type GateOutcome = { kind: "granted"; requestId: string; approver: string } | { kind: "pending"; requestId: string; retryAfterSeconds: number } | { kind: "refused"; reason: CallRefusal; requestId?: string };

/** The retry hint on a pending answer, in seconds. */
export const RETRY_HINT_SECONDS = 5;

/** A request id as the book issues one: what the gate accepts from a caller's `_meta`. */
const REQUEST_ID = /^[A-Za-z0-9-]{1,64}$/;
/** The delegated verifier's deadline's own answer (R4): no verifier can return it. */
const TIMED_OUT: unique symbol = Symbol("verifier-timeout");

export interface ApprovalServiceOptions {
  readonly settings: Readonly<ApprovalSettings>;
  readonly notifier: Notifier;
  /** A monotonic clock in milliseconds. */
  readonly clock: () => number;
  /** The node's audit seam. */
  readonly audit: (event: string, fields: Record<string, string | number>) => void;
  /** The delegated approvers' verifier, for the approval audience; absent: no delegated approvers. */
  readonly delegatedVerifier?: Verifier;
  /** Deterministic secrets (the test backend). */
  readonly secrets?: ConstructorParameters<typeof ApprovalBook>[0]["secrets"];
  /** False for the test backend: decisions are made in-process, never on a listener. */
  readonly listens: boolean;
  /** CSR-WO-2003: the window book, when the operator loaded a window policy; absent: windows are off. */
  readonly windows?: WindowBook;
  /** The wait before the one retry of a failed notification (§1.6.2), in milliseconds. */
  readonly notifyRetryMs?: number;
}

/** The default wait before a failed notification's one retry. */
export const NOTIFY_RETRY_MS = 2_000;

export class ApprovalService {
  readonly book: ApprovalBook;
  readonly settings: Readonly<ApprovalSettings>;
  readonly delegatedVerifier: Verifier | undefined;
  readonly listens: boolean;
  /** CSR-WO-2003 (ceiling/RULES.md): the windows, when a window policy is loaded; undefined: off. */
  readonly windows: WindowBook | undefined;
  /** The monotonic clock the book runs on; the listener's rate limit runs on it too (APR-22). */
  readonly clock: () => number;
  readonly #notifier: Notifier;
  readonly #audit: ApprovalServiceOptions["audit"];
  readonly #notifyRetryMs: number;
  /** The base of every link, fixed once the listener is bound (or the configured public URL). */
  #base: string;
  /** APR-20: calls waiting now, by principal, and in all. */
  readonly #waiting = new Map<string, number>();
  #waitingTotal = 0;
  /** APR-22: unauthenticated refusals in the open window, and the timer that writes their row. */
  #unauthenticated = 0;
  /** The reasons counted in the open window, by name: the audit's only record of why (CSR-WO-2012 L5). */
  readonly #unauthenticatedReasons = new Map<string, number>();
  #unauthenticatedTimer: NodeJS.Timeout | undefined;

  /** True only for an instance this class constructed (review L1): the transport serves an elevated tool
   *  only behind a genuine service, whose gate and book are the core's own and frozen. */
  static isGenuine(value: unknown): value is ApprovalService {
    return typeof value === "object" && value !== null && #notifier in value && Object.getPrototypeOf(value) === ApprovalService.prototype;
  }

  constructor(o: ApprovalServiceOptions) {
    this.settings = o.settings;
    this.#notifier = o.notifier;
    this.#audit = o.audit;
    this.delegatedVerifier = o.delegatedVerifier;
    this.listens = o.listens;
    this.clock = o.clock;
    this.windows = o.windows;
    this.#notifyRetryMs = o.notifyRetryMs ?? NOTIFY_RETRY_MS;
    this.#base = o.settings.publicUrl !== "" ? o.settings.publicUrl : "http://approval.invalid";
    this.book = new ApprovalBook({
      requestTtlMs: o.settings.requestTtlSeconds * 1000,
      grantTtlMs: o.settings.grantTtlSeconds * 1000,
      maxPending: o.settings.maxPending,
      maxPendingPerPrincipal: o.settings.maxPendingPerPrincipal,
      maxFinished: o.settings.maxFinished,
      clock: o.clock,
      onEvent: o.audit,
      ...(o.secrets === undefined ? {} : { secrets: o.secrets }),
    });
    Object.freeze(this.book);
    Object.freeze(this);
  }

  /** Calls waiting now (APR-20; for tests and health). */
  get waiting(): number {
    return this.#waitingTotal;
  }

  /** APR-20: takes a waiting place for `principal`, or refuses when either cap is reached. */
  #enterWait(principal: string): boolean {
    const mine = this.#waiting.get(principal) ?? 0;
    if (mine >= this.settings.maxWaitingPerPrincipal || this.#waitingTotal >= this.settings.maxWaiting) return false;
    this.#waiting.set(principal, mine + 1);
    this.#waitingTotal++;
    return true;
  }

  #leaveWait(principal: string): void {
    const mine = (this.#waiting.get(principal) ?? 1) - 1;
    if (mine <= 0) this.#waiting.delete(principal);
    else this.#waiting.set(principal, mine);
    this.#waitingTotal--;
  }

  /**
   * APR-22: a refusal on the approval listener that no authenticated approver is behind. Counted, not
   * written: the first opens a window, and when it closes one `approval-unauthenticated-burst` row
   * carries the count, so junk requests cannot fill the audit store a row each.
   */
  noteUnauthenticated(reason?: string): void {
    this.#unauthenticated++;
    if (reason !== undefined) this.#unauthenticatedReasons.set(reason, (this.#unauthenticatedReasons.get(reason) ?? 0) + 1);
    if (this.#unauthenticatedTimer !== undefined) return;
    this.#unauthenticatedTimer = setTimeout(() => this.flushUnauthenticated(), BURST_WINDOW_SECONDS * 1000);
    this.#unauthenticatedTimer.unref();
  }

  /** Writes the open window's row now (the timer, and the listener's close). */
  flushUnauthenticated(): void {
    clearTimeout(this.#unauthenticatedTimer);
    this.#unauthenticatedTimer = undefined;
    if (this.#unauthenticated === 0) return;
    const count = this.#unauthenticated;
    this.#unauthenticated = 0;
    const reasons = [...this.#unauthenticatedReasons].sort(([a], [b]) => (a < b ? -1 : 1)).map(([r, n]) => `${r}:${String(n)}`).join(",");
    this.#unauthenticatedReasons.clear();
    this.#audit("approval-unauthenticated-burst", { principal: "unauthenticated", count, windowS: BURST_WINDOW_SECONDS, ...(reasons === "" ? {} : { reasons }) });
  }

  /** Set by the listener once bound, when no public URL is configured. */
  setBase(base: string): void {
    if (this.settings.publicUrl === "") this.#base = base;
  }

  /** The link a notifier delivers. */
  linkFor(secret: Secret): string {
    return `${this.#base}/approval/link/${secret.linkToken}`;
  }

  /**
   * APR-10: the link and the code go to the notifier, and nowhere else; delivery is not awaited. A failed
   * delivery is tried once more after a backoff (CSR-WO-2003 §1.6.2, APR-31), then audited and left to
   * expire.
   */
  #deliver(n: Notification, delivered: () => void, failed: (reason: string) => void): void {
    const attempt = (): Promise<void> => {
      try {
        return this.#notifier.notify(n);
      } catch (err) {
        return Promise.reject(err instanceof Error ? err : new Error("notify"));
      }
    };
    attempt()
      .catch(() => new Promise<void>((resolve) => setTimeout(resolve, this.#notifyRetryMs).unref()).then(attempt))
      .then(delivered, (err: unknown) => {
        failed(err instanceof NotifyError ? err.message : "error");
      });
  }

  #notify(id: string, call: Call, secret: Secret): void {
    const n = { requestId: id, tool: call.tool, requester: call.principal, link: this.linkFor(secret), code: secret.code, humanOnly: call.humanOnly, expiresInSeconds: this.settings.requestTtlSeconds };
    this.#deliver(
      n,
      () => {
        this.#audit("approval-notified", { principal: call.principal, request: id, tool: call.tool });
      },
      (reason) => {
        this.#audit("approval-notify-failed", { principal: call.principal, request: id, tool: call.tool, reason });
      },
    );
  }

  /**
   * CSR-WO-2003 (ceiling/RULES.md WIN-11): a window proposal from the approval listener. It opens nothing:
   * the operator is notified with a one-time link and code, and only a decision through both opens it.
   */
  proposeWindow(body: Buffer | undefined, proposer: string | undefined): { kind: "proposed"; view: WindowView } | { kind: "refused"; reason: ProposalRefusal } {
    if (this.windows === undefined) return { kind: "refused", reason: "malformed" };
    const r = this.windows.propose(body, proposer);
    // APR-22's shape: a refused proposal is unauthenticated junk until a person decides otherwise, so it is
    // counted into one burst row, never a row each.
    if (r.kind === "refused") {
      this.noteUnauthenticated(r.reason);
      return r;
    }
    const v = r.view;
    // CSR-WO-2013c item 1: the notification is built from the proposal as made, never from the escaped view,
    // so the notifier escapes each field exactly once (APR-19). The rows carry the principal as the window binds it.
    const p = r.proposal;
    const fields = { ...byProposer(p), window: r.id, policy: v.policy };
    // The tool field carries the whole proposal as one line; the notifier escapes it (APR-19).
    // The proposer is not authenticated (anyone who reaches the approval listener can propose), so the
    // notification never presents the principal as the one asking. Its address, node-authored, comes before
    // the purpose, the proposer's own words (WIN-17); the link lives as long as the proposal (WIN-16).
    const n: Notification = { requestId: r.id, kind: "window", tool: `a window for ${p.principal} over ${p.tools.join(", ")} for ${String(v.seconds)} s (idle ${String(v.idleSeconds)} s), proposer: unauthenticated, from ${p.proposer}`, requester: "an unauthenticated window proposal", link: this.linkFor(r.secret), code: r.secret.code, humanOnly: true, expiresInSeconds: v.expiresInSeconds, purpose: p.purpose };
    this.#deliver(
      n,
      () => {
        this.#audit("window-notified", fields);
      },
      (reason) => {
        this.#audit("window-notify-failed", { ...fields, reason });
      },
    );
    return { kind: "proposed", view: v };
  }

  /** A delegated approver's verdict on these headers, bounded at 5 s (APR-9), read once (readVerdict, R4); undefined
   *  with no approvers configured. A verifier that throws or rejects is `contract` (`verifier-threw`), as are the
   *  answers readVerdict refuses: the routes count each by its reason and charge its address, as the transport does
   *  (G6). The approval routes and the window routes both ask here. */
  async verifyDelegated(headers: IncomingHttpHeaders): Promise<ReadVerdict | "timeout" | undefined> {
    const verifier = this.delegatedVerifier;
    if (verifier === undefined) return undefined;
    // R3: the answer is adopted first, as the node's own verifier's is (transport/server.ts), so a thenable or a plain
    // verdict is taken; the clock and the race are captured at load, so a handler that replaced setTimeout or
    // Promise.race cannot hold an approver's request.
    let timer: NodeJS.Timeout | undefined;
    const answer = new PromiseOwn<unknown>((resolve) => {
      resolve(verifier.verify(headers));
    });
    const deadline = new PromiseOwn<typeof TIMED_OUT>((resolve) => {
      const atLimit = (): void => {
        resolve(TIMED_OUT);
      };
      timer = setTimeoutOwn(atLimit, 5_000);
      // R3: a timer an inherited setter steered (timerHolds) holds no limit: the limit is reached now.
      if (!timerHolds(timer, atLimit, 5_000)) atLimit();
    });
    let answered: unknown;
    try {
      answered = await raceOwn<unknown>(answer, deadline);
    } catch {
      return { kind: "contract", reason: "verifier-threw" };
    } finally {
      clearTimeoutOwn(timer);
    }
    return answered === TIMED_OUT ? "timeout" : readVerdict(answered);
  }

  /** WIN-13: a delegated decision on a window's id, one row (the id names a real window). WIN-20 (CSR-WO-2018 §1.2):
   *  the row is by the verified approver who tried, the actor that caused it, and the window's principal is `for`. */
  windowRefused(window: string, policy: string, approver: string): void {
    const subject = this.windows?.principalOf(window);
    this.#audit("window-refused", { principal: approver, kind: "human-required", window, policy, ...(subject === undefined ? {} : { for: subject }) });
  }

  /**
   * The call side (APR-1…APR-3, APR-11, APR-13). With a request id, redeem it; without, open (or find)
   * the request, notify, and wait up to the bounded wait for a decision.
   */
  async gate(call: Call, requestId: string | undefined, signal?: AbortSignal): Promise<GateOutcome> {
    if (requestId !== undefined) {
      const r = this.book.redeem(REQUEST_ID.test(requestId) ? requestId : "", call);
      return r.kind === "granted" ? { kind: "granted", requestId, approver: r.approver } : { kind: "refused", reason: r.reason, requestId };
    }
    // CSR-WO-2003 (ceiling/RULES.md WIN-19, WIN-20): inside an open window that covers this call, it runs
    // without a per-call grant, audited as ran under that window; anything else takes -2001's path.
    const honoured = this.windows?.honour(call);
    if (honoured !== undefined) return { kind: "granted", requestId: honoured.window, approver: honoured.opener };
    const o = this.book.open(call);
    if (o.kind === "refused") return { kind: "refused", reason: o.reason };
    if (o.secret !== undefined) this.#notify(o.id, call, o.secret);
    else this.#audit("approval-refused", { principal: call.principal, request: o.id, tool: call.tool, kind: "pending" });
    const waitMs = this.settings.waitSeconds * 1000;
    // APR-20: a call over either waiting cap answers pending at once; it never holds a slot to wait.
    if (waitMs > 0 && this.book.stateOf(o.id) === "pending" && this.#enterWait(call.principal)) {
      try {
        await this.book.waitFor(o.id, waitMs, signal);
      } finally {
        this.#leaveWait(call.principal);
      }
      if (this.book.stateOf(o.id) === "approved" && signal?.aborted !== true) {
        const r = this.book.redeem(o.id, call);
        if (r.kind === "granted") return { kind: "granted", requestId: o.id, approver: r.approver };
        return { kind: "refused", reason: r.reason, requestId: o.id };
      }
      const state = this.book.stateOf(o.id);
      if (state === "declined") return { kind: "refused", reason: "declined", requestId: o.id };
      // Review L5: a request that expired during the wait says so.
      if (state === "expired" || state === undefined) return { kind: "refused", reason: "expired", requestId: o.id };
    }
    return { kind: "pending", requestId: o.id, retryAfterSeconds: RETRY_HINT_SECONDS };
  }
}

// A patched prototype could turn every service's gate into a yes.
Object.freeze(ApprovalService.prototype);
Object.freeze(ApprovalBook.prototype);

/**
 * The deterministic test backend (§1.5): request ids `req-1`, `req-2`…, link tokens `link-1`…, codes
 * `CODE0001`…, a memory notifier, and no listener: tests decide through the book.
 */
export function testApprovalBackend(settings: Readonly<ApprovalSettings>, clock: () => number, audit: ApprovalServiceOptions["audit"], delegatedVerifier?: Verifier): { service: ApprovalService; notifier: MemoryNotifier } {
  let n = 0;
  let l = 0;
  let c = 0;
  const notifier = new MemoryNotifier();
  const service = new ApprovalService({
    settings,
    notifier,
    clock,
    audit,
    listens: false,
    ...(delegatedVerifier === undefined ? {} : { delegatedVerifier }),
    secrets: { id: () => `req-${String(++n)}`, linkToken: () => `link-${String(++l)}`, code: () => `CODE${String(++c).padStart(4, "0")}` },
  });
  return { service, notifier };
}
