// The window book (CSR-WO-2003 §1.2–§1.4; ceiling/RULES.md WIN-11…WIN-24). Every proposal, window and
// honoured call lives here, in memory only, on the injected monotonic clock, in bounded tables. It knows
// nothing of HTTP: the approval listener's window routes (ceiling/routes.ts) and the approval gate
// (approval/service.ts) both go through it, and it writes every step to the audit through `onEvent`.
//
// A window's life: a proposal (opens nothing, notifies the operator with a link and code) → a person
// approves it through the link and the code → open, for its seconds, until idle, or until the person
// closes it with the same link and code. A restart forgets every window: nothing here is persisted.


import { type Call, identityOf, MAX_WRONG_CODES, RANDOM_SECRETS, same, type Secret } from "../approval/book.ts";
import { visible } from "../approval/visible.ts";
import { ephemeralDigester } from "../audit/digest.ts";
import { JsonParseError, parseJsonStrict } from "../transport/json.ts";
import { MAX_ENTRIES, type WindowPolicy } from "./policy.ts";

/** Why a proposal was refused (WIN-13…WIN-16): each answers by name. */
export type ProposalRefusal = "malformed" | "principal-not-listed" | "wildcard" | "tool-not-windowable" | "duplicate-tool" | "purpose-required" | "duration" | "self-approval" | "too-many" | "window-open" | "no-peer";

/** Why a decision on a window's link was refused (WIN-11, WIN-14, WIN-16, WIN-23). */
export type WindowDecisionRefusal = "unknown" | "wrong-code" | "link-burned" | "link-used" | "link-expired" | "window-open" | "decided" | "not-open";

export type WindowDecision = "approve" | "decline" | "close";

/** WIN-20 (CSR-WO-2017a): who a row is by when nobody authenticated caused it: a proposal, its notification, a
 *  proposal's expiry, a refused decision. It is by `unauthenticated`, for the principal the window would bind, so
 *  no row names that principal as having done what it did not do. Once a person decides, rows are by the principal. */
export const byProposer = (e: { readonly principal: string }): { principal: string; for: string } => ({ principal: "unauthenticated", for: e.principal });

/** The longest purpose, in code points (WIN-15): one line a person reads in a notification. */
export const MAX_PURPOSE = 500;


const LEGIBLE = /[\p{L}\p{N}]/u;
const PROPOSAL_KEYS: readonly string[] = ["principal", "tools", "purpose", "seconds"];

/** A proposal as it was made, not yet escaped: for the notifier, which escapes each field once (APR-19,
 *  CSR-WO-2013c item 1). The view is escaped already, and escaping it again shows `\u{202E}` as
 *  `\u{005C}u{202E}`, which APR-29 tells the approver to read as a backslash the proposer typed. */
export interface Proposal {
  readonly principal: string;
  readonly tools: readonly string[];
  readonly purpose: string;
  /** The proposer's network address, as the listener saw it. */
  readonly proposer: string;
}

type State = "pending" | "open" | "declined" | "closed" | "expired";

interface Entry {
  readonly id: string;
  readonly principal: string;
  readonly proposer: string;
  readonly tools: readonly string[];
  readonly purpose: string;
  readonly purposeDigest: string;
  readonly seconds: number;
  readonly secret: Secret;
  readonly createdAt: number;
  state: State;
  wrongCodes: number;
  opener?: string;
  openedAt?: number;
  /** The wall clock when it opened (I3): the ceiling `seconds + idle_seconds` past it, checked on honour. */
  openedWall?: number;
  lastHonouredAt?: number;
  endedAt?: number;
}

/** A proposal or window as a person reads it on the approval listener. Never the link or the code. */
export interface WindowView {
  readonly window: string;
  readonly state: State;
  readonly principal: string;
  /** "unauthenticated, from <address>" (WIN-17): who asked, as far as the node knows. */
  readonly proposer: string;
  readonly tools: readonly string[];
  readonly purpose: string;
  readonly seconds: number;
  readonly idleSeconds: number;
  readonly policy: string;
  readonly expiresInSeconds: number;
}

/** A call a window stood in for: the window and who opened it (WIN-20). */
export interface Honoured {
  readonly window: string;
  readonly opener: string;
}

export interface WindowBookOptions {
  readonly policy: Readonly<WindowPolicy>;
  /** The SHA-256 of the policy's bytes, as its load row has it; on every window row (WIN-6). */
  readonly policySha256: string;
  /** Listed AND eligible from the pinned snapshot (WIN-8); fixed at start. */
  readonly windowable: ReadonlySet<string>;
  /** How long an ended record is kept, so its link answers as used or expired: the request lifetime. */
  readonly requestTtlMs: number;
  /** How long a proposal holds its principal's slot waiting for a person (WIN-16, CSR-WO-2003a). */
  readonly proposalTtlMs: number;
  /** The principal a confirm-URL decision is recorded as (APPROVAL_HUMAN_APPROVER). */
  readonly humanApprover: string;
  /** A monotonic clock in milliseconds. */
  readonly clock: () => number;
  /** The wall clock in milliseconds (I3): default Date.now. The monotonic clock stops during suspend. */
  readonly wallClock?: () => number;
  readonly onEvent: (event: string, fields: Record<string, string | number>) => void;
  /** The keyed digest of a purpose for the window rows (WIN-20, CSR-WO-2018 §1.3): the audit store's own digester,
   *  under its digest key, with the label PURPOSE_LABEL. Default: a key made for this process and never stored. */
  readonly purposeDigest?: (purpose: string) => string;
  /** Deterministic secrets for tests; random by default. */
  readonly secrets?: { id(): string; linkToken(): string; code(): string };
}

/** The label a purpose is digested under (WIN-20): `digester.value(PURPOSE_LABEL, purpose)`. */
export const PURPOSE_LABEL = "window.purpose";

export class WindowBook {
  readonly #o: WindowBookOptions;
  readonly #secrets: NonNullable<WindowBookOptions["secrets"]>;
  readonly #entries = new Map<string, Entry>();
  readonly #byLink = new Map<string, string>();
  readonly #purposeDigest: (purpose: string) => string;

  constructor(options: WindowBookOptions) {
    this.#o = options;
    this.#purposeDigest = options.purposeDigest ?? ((digester) => (purpose: string) => digester.value(PURPOSE_LABEL, purpose))(ephemeralDigester());
    this.#secrets = options.secrets ?? { ...RANDOM_SECRETS, id: () => `w${RANDOM_SECRETS.id()}` };
    Object.freeze(this);
  }

  /** The policy's SHA-256 (WIN-6). */
  get policySha256(): string {
    return this.#o.policySha256;
  }

  /** Windows open now. */
  get openCount(): number {
    this.#sweep(this.#o.clock());
    let n = 0;
    for (const e of this.#entries.values()) if (e.state === "open") n++;
    return n;
  }

  #event(event: string, e: Entry, fields: Record<string, string | number> = {}): void {
    this.#o.onEvent(event, { principal: e.principal, window: e.id, tools: e.tools.join(","), purpose: e.purposeDigest, policy: this.#o.policySha256, ...fields });
  }

  /** WIN-21, WIN-22: windows and proposals end on time; a record goes once its link cannot matter. */
  #sweep(now: number): void {
    for (const [id, e] of this.#entries) {
      if (e.state === "pending" && now - e.createdAt >= this.#o.proposalTtlMs) {
        e.state = "expired";
        e.endedAt = now;
        this.#event("window-expired", e, { ...byProposer(e), phase: "proposal" });
      } else if (e.state === "open") {
        const opened = e.openedAt ?? now;
        // Elapsed time against seconds, never seconds * 1000: the core sets no cap, so the product could
        // leave the safe integers (call 2).
        if ((now - opened) / 1000 >= e.seconds) this.#close(e, now, "expired");
        else if ((now - (e.lastHonouredAt ?? opened)) / 1000 >= this.#o.policy.idleSeconds) this.#close(e, now, "idle");
      }
      if (e.endedAt !== undefined && now - e.endedAt >= this.#o.requestTtlMs) {
        this.#entries.delete(id);
        this.#byLink.delete(e.secret.linkToken);
      }
    }
  }

  #close(e: Entry, now: number, reason: "expired" | "idle" | "operator" | "link-burned"): void {
    e.state = "closed";
    e.endedAt = now;
    this.#event("window-closed", e, { reason, ...(e.opener === undefined ? {} : { opener: e.opener }) });
  }

  /** A refused proposal writes no row of its own: anyone who reaches the approval listener can send one, so
   *  the listener counts it into APR-22's burst row (approval/service.ts proposeWindow). */
  #refuse(reason: ProposalRefusal): { kind: "refused"; reason: ProposalRefusal } {
    return { kind: "refused", reason };
  }

  /**
   * A proposal from the approval listener (WIN-11, WIN-14…WIN-16): checked whole, refused whole. It opens
   * nothing: a new one comes back with its secret, for the notifier, and its view. `proposer` is the network
   * peer the approval listener accepted it from, never anything the request says; without one it is refused.
   */
  propose(body: Buffer | undefined, proposer: string | undefined): { kind: "proposed"; id: string; secret: Secret; view: WindowView; proposal: Proposal } | { kind: "refused"; reason: ProposalRefusal } {
    const now = this.#o.clock();
    this.#sweep(now);
    if (proposer === undefined || proposer === "") return this.#refuse("no-peer");
    let v: unknown;
    try {
      v = body === undefined ? undefined : parseJsonStrict(body.toString("utf8"), 3);
    } catch (err) {
      if (!(err instanceof JsonParseError)) throw err;
      v = undefined;
    }
    if (typeof v !== "object" || v === null || Array.isArray(v)) return this.#refuse("malformed");
    const o = v as Record<string, unknown>;
    const { principal, tools, purpose, seconds } = o;
    if (Object.keys(o).some((k) => !PROPOSAL_KEYS.includes(k)) || typeof principal !== "string" || !Array.isArray(tools) || tools.length > MAX_ENTRIES) return this.#refuse("malformed");
    if (principal.includes("*")) return this.#refuse("wildcard");
    // WIN-15, WIN-19: byte-exact. An alias of a listed principal is not listed.
    if (!this.#o.policy.principals.some((p) => same(p, principal))) return this.#refuse("principal-not-listed");
    if (tools.length === 0 || tools.some((t) => typeof t !== "string")) return this.#refuse("malformed");
    const list = tools as string[];
    if (list.some((t) => t.includes("*"))) return this.#refuse("wildcard");
    if (new Set(list).size !== list.length) return this.#refuse("duplicate-tool");
    // WIN-10, WIN-15: every tool windowable, or the whole proposal is refused; nothing is dropped.
    if (list.some((t) => !this.#o.windowable.has(t))) return this.#refuse("tool-not-windowable");
    if (typeof purpose !== "string" || !LEGIBLE.test(purpose) || [...purpose].length > MAX_PURPOSE) return this.#refuse("purpose-required");
    if (typeof seconds !== "number" || !Number.isSafeInteger(seconds) || seconds < 1 || seconds > this.#o.policy.maxSeconds) return this.#refuse("duration");
    // WIN-14: the person who will open it is never the principal it opens for.
    if (same(identityOf(this.#o.humanApprover), identityOf(principal))) return this.#refuse("self-approval");
    // WIN-16 (architect ruling 2026-11-29): one pending proposal and one open window per named principal.
    // The policy's principals list bounds the total, so a proposal naming one principal never blocks another.
    for (const e of this.#entries.values()) {
      if (!same(e.principal, principal)) continue;
      if (e.state === "pending") return this.#refuse("too-many");
      if (e.state === "open") return this.#refuse("window-open");
    }
    const e: Entry = { id: this.#secrets.id(), principal, proposer, tools: Object.freeze([...list]), purpose, purposeDigest: this.#purposeDigest(purpose), seconds, secret: Object.freeze({ linkToken: this.#secrets.linkToken(), code: this.#secrets.code() }), createdAt: now, state: "pending", wrongCodes: 0 };
    // WIN-17: frozen when made, so what a person confirms is what was proposed.
    this.#entries.set(e.id, e);
    this.#byLink.set(e.secret.linkToken, e.id);
    this.#event("window-requested", e, { ...byProposer(e), seconds, proposer });
    return { kind: "proposed", id: e.id, secret: e.secret, view: this.#view(e, now), proposal: Object.freeze({ principal: e.principal, tools: e.tools, purpose: e.purpose, proposer: e.proposer }) };
  }

  #view(e: Entry, now: number): WindowView {
    // WIN-17: what a person reads shows every invisible or control code point (APR-18).
    const left = e.state === "pending" ? this.#o.proposalTtlMs / 1000 - (now - e.createdAt) / 1000 : e.state === "open" ? e.seconds - (now - (e.openedAt ?? now)) / 1000 : 0;
    return Object.freeze({ window: e.id, state: e.state, principal: visible(e.principal), proposer: visible(`unauthenticated, from ${e.proposer}`), tools: Object.freeze(e.tools.map(visible)), purpose: visible(e.purpose), seconds: e.seconds, idleSeconds: this.#o.policy.idleSeconds, policy: this.#o.policySha256, expiresInSeconds: Math.max(0, Math.ceil(left)) });
  }

  /** Whether a link token was issued for a window and is still held: a table lookup (APR-26's shape). */
  hasLink(linkToken: string): boolean {
    return this.#byLink.has(linkToken);
  }

  /** Whether an id names a proposal or window: a delegated decision on one is refused by name (WIN-13). */
  isWindow(id: string): boolean {
    return this.#entries.has(id);
  }

  /** The principal a proposal or window is for, for its refused-decision row. */
  principalOf(id: string): string | undefined {
    return this.#entries.get(id)?.principal;
  }

  #linkEntry(linkToken: string): Entry | { kind: "refused"; reason: WindowDecisionRefusal } {
    this.#sweep(this.#o.clock());
    const id = this.#byLink.get(linkToken);
    const e = id === undefined ? undefined : this.#entries.get(id);
    if (e === undefined) return { kind: "refused", reason: "unknown" };
    if (e.wrongCodes >= MAX_WRONG_CODES) return { kind: "refused", reason: "link-burned" };
    if (e.state === "expired") return { kind: "refused", reason: "link-expired" };
    if (e.state !== "pending" && e.state !== "open") return { kind: "refused", reason: "link-used" };
    return e;
  }

  /** The proposal or window behind a link, for a person to read (reading decides nothing). */
  describeLink(linkToken: string): WindowView | { kind: "refused"; reason: WindowDecisionRefusal } {
    const e = this.#linkEntry(linkToken);
    return "kind" in e ? e : this.#view(e, this.#o.clock());
  }

  /**
   * A person's decision through the link and its code (WIN-11, WIN-14, WIN-23): `approve` or `decline` a
   * proposal; `close` an open window. The link stays live while the window is open, for closing only.
   */
  decideByLink(linkToken: string, code: string, decision: WindowDecision): { kind: "decided"; state: State } | { kind: "refused"; reason: WindowDecisionRefusal } {
    const e = this.#linkEntry(linkToken);
    const approver = this.#o.humanApprover;
    if ("kind" in e) {
      const id = this.#byLink.get(linkToken);
      const known = id === undefined ? undefined : this.#entries.get(id);
      if (known !== undefined) this.#event("window-decision-refused", known, { ...byProposer(known), kind: e.reason, approver });
      return e;
    }
    const refuse = (reason: WindowDecisionRefusal): { kind: "refused"; reason: WindowDecisionRefusal } => {
      this.#event("window-decision-refused", e, { ...byProposer(e), kind: reason, approver });
      return { kind: "refused", reason };
    };
    if (!same(code.toUpperCase(), e.secret.code)) {
      e.wrongCodes++;
      refuse("wrong-code");
      // APR-27's shape: the last wrong code burns the link, as its own terminal row. A burned link can no
      // longer close its window, so an open window closes with it: it fails closed, never open.
      if (e.wrongCodes >= MAX_WRONG_CODES) {
        this.#event("window-decision-refused", e, { ...byProposer(e), kind: "link-burned", approver });
        if (e.state === "open") this.#close(e, this.#o.clock(), "link-burned");
      }
      return { kind: "refused", reason: "wrong-code" };
    }
    const now = this.#o.clock();
    if (decision === "close") {
      if (e.state !== "open") return refuse("not-open");
      this.#close(e, now, "operator");
      return { kind: "decided", state: e.state };
    }
    if (e.state !== "pending") return refuse("decided");
    if (decision === "decline") {
      e.state = "declined";
      e.endedAt = now;
      this.#event("window-declined", e, { approver });
      return { kind: "decided", state: e.state };
    }
    // belt-and-suspenders: WIN-16 again at the decision. A principal never has a second proposal while one is
    // pending or open (the check above), so this cannot be reached; it keeps the open step from trusting that.
    for (const other of this.#entries.values()) if (other.state === "open" && same(other.principal, e.principal)) return refuse("window-open");
    e.state = "open";
    e.opener = approver;
    e.openedAt = now;
    e.openedWall = (this.#o.wallClock ?? Date.now)();
    e.lastHonouredAt = now;
    this.#event("window-opened", e, { opener: approver, proposer: e.proposer, seconds: e.seconds, idleSeconds: this.#o.policy.idleSeconds });
    return { kind: "decided", state: e.state };
  }

  /**
   * The honour step (WIN-1, WIN-10, WIN-19…WIN-22): the open window this call is inside, or undefined and
   * the call takes `-2001`'s path. Byte-exact principal; never a human-only call; the tool listed by the
   * window and windowable from the pinned snapshot; inside its lifetime and its idle timeout, on the
   * monotonic clock. A call it honours refreshes the idle timeout and is audited before it runs.
   */
  honour(call: Call): Honoured | undefined {
    const now = this.#o.clock();
    this.#sweep(now);
    if (call.humanOnly) return undefined;
    // belt-and-suspenders: a layer. A proposal names only windowable tools and the set is fixed at start, so no
    // window can list one outside it; this keeps the honour step from trusting that (CSR-WO-2003 exempt.json).
    if (!this.#o.windowable.has(call.tool)) return undefined;
    for (const e of this.#entries.values()) {
      if (e.state !== "open" || !same(e.principal, call.principal) || !e.tools.includes(call.tool)) continue;
      // I3 (CSR-WO-2012): the monotonic clock does not advance while the host is suspended, so a window is
      // also bounded by the wall clock, at opened + seconds + idle_seconds, whatever the monotonic clock says.
      if ((this.#o.wallClock ?? Date.now)() - (e.openedWall ?? 0) > (e.seconds + this.#o.policy.idleSeconds) * 1000) {
        this.#close(e, now, "expired");
        continue;
      }
      e.lastHonouredAt = now;
      const opener = e.opener ?? "";
      this.#o.onEvent("approval-window-ran", { principal: call.principal, tool: call.tool, args: call.auditDigest, window: e.id, opener, purpose: e.purposeDigest, policy: this.#o.policySha256 });
      return Object.freeze({ window: e.id, opener });
    }
    return undefined;
  }
}

// A patched prototype could turn every honour into a yes.
Object.freeze(WindowBook.prototype);
