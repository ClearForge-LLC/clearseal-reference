// The approval book (CSR-WO-2001 §1.1, §1.6; approval/RULES.md APR-2…APR-6, APR-8, APR-11, APR-12,
// APR-15). Every request, decision, grant and redemption lives here, on an injected monotonic clock,
// in a bounded table. It knows nothing of HTTP: the gate (the call side) and the listener (the
// decision side) both go through it, and it writes every step to the audit through `onEvent`.

import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";

import { type Shape, shapeOf } from "./shape.ts";
import { visible } from "./visible.ts";

/** Why a call's approval did not grant (APR-2…APR-4, APR-11, APR-12). */
export type CallRefusal = "pending" | "declined" | "expired" | "used" | "wrong-principal" | "wrong-tool" | "wrong-arguments" | "unknown" | "too-many" | "capacity" | "too-large";

/** Why a decision was refused (APR-4…APR-6, APR-8). */
export type DecisionRefusal = "unknown" | "expired" | "declined" | "decided" | "self-approval" | "human-required" | "wrong-code" | "link-used" | "link-expired" | "link-burned" | "not-shown";

export type Decision = "approve" | "decline";

/** A call, as the book binds it (APR-2). */
export interface Call {
  readonly principal: string;
  readonly tool: string;
  /** The canonical argument digest the grant binds to. */
  readonly digest: string;
  /** The keyed digest the audit carries instead (APR-15). */
  readonly auditDigest: string;
  /** True when the approval discharges Rule-of-Two, so only a human may decide it (APR-6). */
  readonly humanOnly: boolean;
  /** The whole call (its arguments, and on the modern era any input responses and request state), for
   *  the approver to read on the approval listener only. Never cut: see MAX_APPROVAL_CALL_BYTES. */
  readonly argumentsJson: string;
}

/** What only the notifier receives (APR-10). */
export interface Secret {
  readonly linkToken: string;
  readonly code: string;
}

/** A request as an approver sees it on the approval listener. Never carries the link or the code. */
export interface Described {
  readonly requestId: string;
  readonly tool: string;
  readonly requester: string;
  readonly arguments: string;
  readonly humanOnly: boolean;
  readonly expiresInSeconds: number;
  /** CSR-WO-2015 (APR-36): the call's structure, node-written, before the caller's text. */
  readonly shape: Shape;
}

/** What a link's GET shows (L9, CSR-WO-2012): the request without its arguments, only their digest and
 *  size; the arguments themselves come only with the link's code (`showByLink`). */
export type Briefed = Omit<Described, "arguments" | "shape"> & { readonly argumentsDigest: string; readonly argumentsBytes: number };

type State = "pending" | "approved" | "declined" | "redeemed" | "expired";

interface Entry {
  readonly id: string;
  readonly call: Call;
  readonly secret: Secret;
  readonly createdAt: number;
  state: State;
  /** When the current phase ends: the request's lifetime while pending, the grant's once approved. */
  deadline: number;
  approver?: string;
  wrongCodes: number;
  linkUsed: boolean;
  /** How many times the link's `show` was served with its code (APR-38): a link decision needs at least one. */
  shown: number;
}

export interface BookOptions {
  readonly requestTtlMs: number;
  readonly grantTtlMs: number;
  /** The live-record bound (APR-12): a memory backstop on live records only, refused as `capacity`. */
  readonly maxPending: number;
  /** A principal's live allowance (APR-11): its pending and approved-unredeemed records. */
  readonly maxPendingPerPrincipal: number;
  /** Finished records kept for a replayed link's row (APR-12, APR-15); default DEFAULT_MAX_FINISHED. */
  readonly maxFinished?: number;
  /** A monotonic clock in milliseconds. */
  readonly clock: () => number;
  /** Every step, for the audit. `principal` is the requester's when known. */
  readonly onEvent: (event: string, fields: Record<string, string | number>) => void;
  /** Ids, link tokens and codes; random by default, deterministic for the test backend. */
  readonly secrets?: { id(): string; linkToken(): string; code(): string };
}

/** Finished records kept at most by default (APR-12, CSR-WO-2001b): the oldest finished one goes first. */
export const DEFAULT_MAX_FINISHED = 1_000;

/** Live: still able to grant, so it counts against its principal's allowance and the live bound
 *  (APR-11, APR-12). Declined, expired and redeemed records are finished: they block no one. */
function live(e: Entry): boolean {
  return e.state === "pending" || e.state === "approved";
}

/** Wrong codes a link survives (APR-8); the next burns it. */
export const MAX_WRONG_CODES = 5;

/** The code's alphabet: no 0/O or 1/I/L to confuse a person reading it off a phone. */
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LENGTH = 8;

export const RANDOM_SECRETS = {
  id: (): string => randomBytes(12).toString("hex"),
  linkToken: (): string => randomBytes(32).toString("base64url"),
  code: (): string => Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)] ?? "2").join(""),
};

/** Equal, compared in constant time for equal lengths. */
export function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const IGNORABLE = /[\p{Default_Ignorable_Code_Point}\p{White_Space}]/gu;

/**
 * A principal as an identity, for APR-5 (APR-21): default-ignorable code points and white space
 * removed, NFKC, and a Unicode case fold (upper then lower case, so `ß` and `SS` meet), then the
 * removal again for anything NFKC produced. Two names equal after this are one person for the
 * self-approval refusal; it only ever widens that refusal.
 */
export function identityOf(principal: string): string {
  return principal.replace(IGNORABLE, "").normalize("NFKC").toUpperCase().toLowerCase().normalize("NFKC").replace(IGNORABLE, "");
}


export class ApprovalBook {
  readonly #o: BookOptions;
  readonly #secrets: NonNullable<BookOptions["secrets"]>;
  readonly #entries = new Map<string, Entry>();
  readonly #byLink = new Map<string, string>();
  readonly #waiters = new Map<string, Set<() => void>>();
  /** Finished records' ids, oldest finished first (APR-12): the bounded retention for replayed links. */
  readonly #finished = new Set<string>();
  readonly #maxFinished: number;
  /** Refusals at the live bound since the last request opened: one row per burst (APR-12). */
  #capacityRefused = 0;

  constructor(options: BookOptions) {
    this.#o = options;
    this.#secrets = options.secrets ?? RANDOM_SECRETS;
    this.#maxFinished = options.maxFinished ?? DEFAULT_MAX_FINISHED;
  }

  /** Records held now (for tests and health). */
  get size(): number {
    return this.#entries.size;
  }

  #event(event: string, e: Entry, fields: Record<string, string | number> = {}): void {
    this.#o.onEvent(event, { principal: e.call.principal, request: e.id, tool: e.call.tool, ...fields });
  }

  /** APR-12: phases end on time; an ended record is finished at once, and goes once neither its request
   *  nor its grant can matter. */
  #sweep(now: number): void {
    for (const [id, e] of this.#entries) {
      if (live(e) && now >= e.deadline) {
        const phase = e.state === "pending" ? "request" : "grant";
        e.state = "expired";
        this.#event("approval-expired", e, { phase });
        this.#wake(id);
        this.#finish(e);
      }
      if (!live(e) && now >= e.createdAt + this.#o.requestTtlMs + this.#o.grantTtlMs) this.#drop(e);
    }
  }

  /** A record that can no longer grant joins the finished retention; past its bound, the oldest finished
   *  record is dropped (APR-12). Only finished records are ever dropped: a live one never makes room. */
  #finish(e: Entry): void {
    this.#finished.add(e.id);
    for (const id of this.#finished) {
      if (this.#finished.size <= this.#maxFinished) break;
      const oldest = this.#entries.get(id);
      // Only a finished record is ever dropped, whatever the id: a live one is never made room for.
      if (oldest === undefined || live(oldest)) this.#finished.delete(id);
      else this.#drop(oldest);
    }
  }

  #drop(e: Entry): void {
    this.#entries.delete(e.id);
    this.#byLink.delete(e.secret.linkToken);
    this.#finished.delete(e.id);
  }

  #wake(id: string): void {
    for (const w of this.#waiters.get(id) ?? []) w();
    this.#waiters.delete(id);
  }

  /**
   * Opens (or finds) the request for a call with no request id (APR-1, APR-11). A new request comes back
   * with its secret, for the notifier; a repeat of a pending one comes back without, and notifies nothing.
   */
  open(call: Call): { kind: "pending"; id: string; secret?: Secret } | { kind: "refused"; reason: "too-many" | "capacity" } {
    const now = this.#o.clock();
    this.#sweep(now);
    // APR-11, APR-12 (CSR-WO-2001b): only live records count. Finished ones block no one.
    let mine = 0;
    let all = 0;
    for (const e of this.#entries.values()) {
      if (!live(e)) continue;
      all++;
      if (e.call.principal !== call.principal) continue;
      if (e.state === "pending" && e.call.tool === call.tool && e.call.digest === call.digest) return { kind: "pending", id: e.id };
      mine++;
    }
    // APR-11: the limit a caller meets is its own live allowance; the refusal notifies nobody.
    if (mine >= this.#o.maxPendingPerPrincipal) {
      this.#o.onEvent("approval-refused", { principal: call.principal, tool: call.tool, kind: "too-many" });
      return { kind: "refused", reason: "too-many" };
    }
    // APR-12: the live-record bound, a memory backstop, refused by its own name and audited once a burst.
    if (all >= this.#o.maxPending) {
      if (this.#capacityRefused++ === 0) this.#o.onEvent("approval-refused", { principal: call.principal, tool: call.tool, kind: "capacity" });
      return { kind: "refused", reason: "capacity" };
    }
    if (this.#capacityRefused > 1) this.#o.onEvent("approval-capacity-burst", { refused: this.#capacityRefused });
    this.#capacityRefused = 0;
    const e: Entry = { id: this.#secrets.id(), call, secret: { linkToken: this.#secrets.linkToken(), code: this.#secrets.code() }, createdAt: now, state: "pending", deadline: now + this.#o.requestTtlMs, wrongCodes: 0, linkUsed: false, shown: 0 };
    this.#entries.set(e.id, e);
    this.#byLink.set(e.secret.linkToken, e.id);
    this.#event("approval-requested", e, { args: call.auditDigest, human: call.humanOnly ? "required" : "any" });
    return { kind: "pending", id: e.id, secret: e.secret };
  }

  /**
   * Redeems a grant for a call that carries its request id (APR-2, APR-3). Only the requesting
   * principal, the same tool and the same arguments redeem it, once, before it expires; nothing that
   * refuses consumes it.
   */
  redeem(id: string, call: Call): { kind: "granted"; approver: string } | { kind: "refused"; reason: CallRefusal } {
    const now = this.#o.clock();
    this.#sweep(now);
    const e = this.#entries.get(id);
    const refuse = (reason: CallRefusal): { kind: "refused"; reason: CallRefusal } => {
      this.#o.onEvent("approval-refused", { principal: call.principal, tool: call.tool, kind: reason, ...(e === undefined ? {} : { request: e.id }) });
      return { kind: "refused", reason };
    };
    if (e === undefined) return refuse("unknown");
    // APR-24: another principal's request is, to this caller, no request at all; the row says why.
    if (!same(e.call.principal, call.principal)) {
      refuse("wrong-principal");
      return { kind: "refused", reason: "unknown" };
    }
    if (e.call.tool !== call.tool) return refuse("wrong-tool");
    if (!same(e.call.digest, call.digest)) return refuse("wrong-arguments");
    if (e.state === "expired") return refuse("expired");
    if (e.state === "pending") return refuse("pending");
    if (e.state === "declined") return refuse("declined");
    if (e.state === "redeemed") return refuse("used");
    e.state = "redeemed";
    this.#finish(e);
    const approver = e.approver ?? "";
    // B2: the approver is recorded on every redemption.
    this.#event("approval-redeemed", e, { approver, args: call.auditDigest });
    return { kind: "granted", approver };
  }

  /** The request's state, for the bounded wait. */
  stateOf(id: string): State | undefined {
    this.#sweep(this.#o.clock());
    return this.#entries.get(id)?.state;
  }

  /** Resolves when the request is decided or expires, or after `ms`, or when `signal` aborts. */
  waitFor(id: string, ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal?.aborted === true) {
        resolve();
        return;
      }
      let set = this.#waiters.get(id);
      if (set === undefined) {
        set = new Set();
        this.#waiters.set(id, set);
      }
      const done = (): void => {
        clearTimeout(timer);
        this.#waiters.get(id)?.delete(done);
        signal?.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      timer.unref();
      set.add(done);
      signal?.addEventListener("abort", done, { once: true });
    });
  }

  /** A decision on `e` by `approver` (APR-4…APR-6). */
  #decide(e: Entry, approver: string, decision: Decision, via: "human" | "delegated", recorded: Record<string, number> = {}): { kind: "decided" } | { kind: "refused"; reason: DecisionRefusal } {
    const refuse = (reason: DecisionRefusal): { kind: "refused"; reason: DecisionRefusal } => {
      this.#event("approval-decision-refused", e, { kind: reason, approver, via });
      return { kind: "refused", reason };
    };
    if (e.state === "expired") return refuse("expired");
    // C1: the approver is never the requester, compared as identities (APR-21).
    if (same(identityOf(approver), identityOf(e.call.principal))) return refuse("self-approval");
    // The architect's ruling on the standard §3: Rule-of-Two is discharged by a human only.
    if (via === "delegated" && e.call.humanOnly) return refuse("human-required");
    // B1: a decline is terminal.
    if (e.state === "declined") return refuse("declined");
    if (e.state !== "pending") return refuse("decided");
    e.approver = approver;
    if (decision === "approve") {
      e.state = "approved";
      e.deadline = this.#o.clock() + this.#o.grantTtlMs;
      this.#event("approval-approved", e, { approver, via, ...recorded });
    } else {
      e.state = "declined";
      this.#event("approval-declined", e, { approver, via, ...recorded });
      this.#finish(e);
    }
    this.#wake(e.id);
    return { kind: "decided" };
  }

  /** A delegated approver's decision (APR-5, APR-6, APR-9: `approver` is its verified `sub`). */
  decideDelegated(id: string, approver: string, decision: Decision): { kind: "decided" } | { kind: "refused"; reason: DecisionRefusal } {
    this.#sweep(this.#o.clock());
    const e = this.#entries.get(id);
    if (e === undefined) {
      this.#o.onEvent("approval-decision-refused", { principal: "unauthenticated", kind: "unknown", approver, via: "delegated" });
      return { kind: "refused", reason: "unknown" };
    }
    return this.#decide(e, approver, decision, "delegated");
  }

  /** Whether a link token was ever issued and is still held: a table lookup, with no sweep (APR-26). */
  hasLink(linkToken: string): boolean {
    return this.#byLink.has(linkToken);
  }

  /** The request behind a link, for an approver to read (APR-8: reading does not decide). */
  describeLink(linkToken: string): Briefed | { kind: "refused"; reason: DecisionRefusal } {
    const e = this.#linkEntry(linkToken);
    if ("kind" in e) return e;
    return Object.freeze({ ...this.#header(e), argumentsDigest: e.call.auditDigest, argumentsBytes: Buffer.byteLength(e.call.argumentsJson) });
  }

  /** The request behind a link with its full arguments, for the holder of the link and its code (L9). Reading
   *  decides nothing; a wrong code counts toward burning the link exactly as a decision's does. */
  showByLink(linkToken: string, code: string, humanApprover: string): Described | { kind: "refused"; reason: DecisionRefusal } {
    const e = this.#linkEntry(linkToken);
    if ("kind" in e) return e;
    if (!same(code.toUpperCase(), e.secret.code)) {
      // A wrong code never decides: decideByLink counts it, writes its row, and burns the link at the last.
      const r = this.decideByLink(linkToken, code, "decline", humanApprover);
      return r.kind === "refused" ? r : { kind: "refused", reason: "wrong-code" };
    }
    // Counted once the view is built: a view that cannot be built was never shown.
    const view = this.#describe(e);
    e.shown++;
    return view;
  }

  /** The request behind an id, for a delegated approver to read. */
  describe(id: string): Described | undefined {
    this.#sweep(this.#o.clock());
    const e = this.#entries.get(id);
    return e === undefined ? undefined : this.#describe(e);
  }

  /** The request without its call. APR-18: what the approver reads shows every invisible or control code point. */
  #header(e: Entry): Omit<Described, "arguments" | "shape"> {
    return { requestId: e.id, tool: visible(e.call.tool), requester: visible(e.call.principal), humanOnly: e.call.humanOnly, expiresInSeconds: Math.max(0, Math.ceil((e.deadline - this.#o.clock()) / 1000)) };
  }

  /** The whole request. CSR-WO-2015 (APR-36): the node's shape of the call comes first, before any caller's text (the
   *  requester's too: adversarial pass, 3), and is parsed from the same `argumentsJson`; one that is not a call
   *  throws, so no view goes out without it. */
  #describe(e: Entry): Described {
    return Object.freeze({ shape: shapeOf(e.call.argumentsJson), ...this.#header(e), arguments: visible(e.call.argumentsJson) });
  }

  #linkEntry(linkToken: string): Entry | { kind: "refused"; reason: DecisionRefusal } {
    this.#sweep(this.#o.clock());
    const id = this.#byLink.get(linkToken);
    const e = id === undefined ? undefined : this.#entries.get(id);
    if (e === undefined) return { kind: "refused", reason: "unknown" };
    if (e.wrongCodes >= MAX_WRONG_CODES) return { kind: "refused", reason: "link-burned" };
    if (e.linkUsed || (e.state !== "pending" && e.state !== "expired")) return { kind: "refused", reason: "link-used" };
    if (e.state === "expired") return { kind: "refused", reason: "link-expired" };
    return e;
  }

  /**
   * A human's decision through the confirm-URL (APR-5, APR-8): the link and the code, both. A link that
   * names no request (`unknown`) writes no row here: nothing is behind it, and the listener counts it
   * into one row per burst (APR-22). A link that names a request but is used, burned or expired is a
   * real link replayed or leaked: its row names the request, the tool and the kind (APR-15).
   */
  decideByLink(linkToken: string, code: string, decision: Decision, humanApprover: string): { kind: "decided" } | { kind: "refused"; reason: DecisionRefusal } {
    const e = this.#linkEntry(linkToken);
    if ("kind" in e) {
      const id = this.#byLink.get(linkToken);
      const known = id === undefined ? undefined : this.#entries.get(id);
      if (known !== undefined) this.#event("approval-decision-refused", known, { kind: e.reason, approver: humanApprover, via: "human" });
      return e;
    }
    if (!same(code.toUpperCase(), e.secret.code)) {
      e.wrongCodes++;
      this.#event("approval-decision-refused", e, { kind: "wrong-code", approver: humanApprover, via: "human" });
      // APR-27: the last wrong code burns the link, as its own terminal row: the request stays pending
      // until it expires, and no new link is issued.
      if (e.wrongCodes >= MAX_WRONG_CODES) this.#event("approval-decision-refused", e, { kind: "link-burned", approver: humanApprover, via: "human" });
      return { kind: "refused", reason: "wrong-code" };
    }
    // APR-38 (CSR-WO-2017 §1.5): the link decides only after its show was served, so APR-17's "sees the whole call
    // or decides nothing" is true of what happened. Checked after the code, so a wrong code still counts and
    // burns; this refusal spends nothing (the link stays live) and is not a wrong code.
    if (e.shown === 0) {
      this.#event("approval-decision-refused", e, { kind: "not-shown", approver: humanApprover, via: "human" });
      return { kind: "refused", reason: "not-shown" };
    }
    const result = this.#decide(e, humanApprover, decision, "human", { shown: e.shown });
    // The link is spent by a decision, and by nothing else: a refused decision (self-approval) spends it
    // too, so a link is never tried twice.
    e.linkUsed = true;
    return result;
  }
}
