// Refusals counted into rows, not a row each (CSR-WO-2018 §1.1; rate-limit/RULES.md RL-1, RL-11, RL-12; auth/
// CHECKS.md G4). The main listener's shape follows the approval listener's (approval/RULES.md APR-22): a refusal no
// verified principal stands behind is counted into one `unauthenticated-burst` row per window, with a tally by
// reason. A verified principal's `rate-limited` refusals are counted per principal: the first in a window is its own
// row, and the rest are one `rate-limited-burst` row for that principal, written when the window ends or before the
// next row for it. The principals tracked at once are capped; past the cap, refusals are counted into one
// `rate-limited-overflow` row per window, by the node. Windows run on the injected monotonic clock.

/** The window refusals are counted over, in seconds, on both listeners (APR-22, RL-11). */
export const BURST_WINDOW_SECONDS = 60;

/** The most distinct names one tally holds; the rest are counted as `other`. Under the audit's tally kind (64). */
export const MAX_TALLY_NAMES = 32;

/** A tally name as the audit's tally kind writes it bare; anything else is counted as `other`. */
const NAME = /^[a-z0-9-]{1,64}$/;


interface Count {
  /** The clock reading the window opened at. */
  readonly start: number;
  count: number;
  readonly tally: Map<string, number>;
}

function note(c: Count, name: string): void {
  c.count++;
  const named = c.tally.size - (c.tally.has("other") ? 1 : 0);
  const key = NAME.test(name) && (c.tally.has(name) || named < MAX_TALLY_NAMES - 1) ? name : "other";
  c.tally.set(key, (c.tally.get(key) ?? 0) + 1);
}

/** `name:count`, comma-joined, by name: the audit's tally kind. */
function tallied(c: Count): string {
  return [...c.tally].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, n]) => `${name}:${String(n)}`).join(",");
}

export class RefusalBursts {
  readonly #audit: (event: string, fields: Record<string, string | number>) => void;
  readonly #clock: () => number;
  readonly #cap: number;
  readonly #windowMs = BURST_WINDOW_SECONDS * 1000;
  #unverified: Count | undefined;
  #overflow: Count | undefined;
  /** By the order their windows opened, which is the order they end: every window is the same length. */
  readonly #principals = new Map<string, Count>();
  #timer: NodeJS.Timeout | undefined;
  /** Set by flush: the transport has closed, and nothing more is counted or timed. */
  #closed = false;

  /** `onEvent` is the audit seam; `clock` the monotonic clock; `cap` the most principals tracked at once (RL-12):
   *  the rate limit's own `maxPrincipals`. */
  constructor(options: { onEvent: (event: string, fields: Record<string, string | number>) => void; clock: () => number; cap: number }) {
    this.#audit = options.onEvent;
    this.#clock = options.clock;
    this.#cap = options.cap;
  }

  /** The request path's seam: a row with no principal is counted into the window's unauthenticated-burst row by its
   *  reason (G4); a row for a principal first writes that principal's counted refusals. */
  audit(event: string, fields: Record<string, string | number>): void {
    const principal = fields["principal"];
    if (typeof principal !== "string") {
      this.unverified(event === "verifier-timeout" || event === "transport-error" ? event : String(fields["reason"]));
      return;
    }
    this.before(principal);
    this.#audit(event, fields);
  }

  /** Principals tracked now (for tests). */
  get size(): number {
    return this.#principals.size;
  }

  /** A refusal no verified principal stands behind, by its reason's name: counted, never a row of its own. */
  unverified(name: string): void {
    if (this.#closed) return;
    const now = this.#clock();
    this.#sweep(now);
    this.#unverified ??= this.#open(now);
    note(this.#unverified, name);
    this.#schedule();
  }

  /**
   * A verified principal's `rate-limited` refusal, by its control (`budget`, `in-flight`). True when it is the first
   * in its window, and the caller writes its row as before; false when it is counted, and after the transport's close,
   * when nothing more is written (RL-11).
   */
  limited(principal: string, control: string): boolean {
    if (this.#closed) return false;
    const now = this.#clock();
    this.#sweep(now);
    const c = this.#principals.get(principal);
    if (c !== undefined) {
      note(c, control);
      return false;
    }
    if (this.#principals.size < this.#cap) {
      this.#principals.set(principal, this.#open(now));
      this.#schedule();
      return true;
    }
    this.#overflow ??= this.#open(now);
    note(this.#overflow, control);
    this.#schedule();
    return false;
  }

  /** Before any other row for `principal`: its counted refusals are written first, so the log keeps their order. */
  before(principal: string): void {
    const c = this.#principals.get(principal);
    if (c === undefined || c.count === 0) return;
    this.#event("rate-limited-burst", c, { principal });
    c.count = 0;
    c.tally.clear();
  }

  /** Writes every open window's row now and stops counting (the transport's close): a refusal noted after it, by a
   *  verifier that answers late, arms no timer that would write to a closed store. */
  flush(): void {
    this.#sweep(Number.POSITIVE_INFINITY);
    this.#closed = true;
  }

  #open(now: number): Count {
    return { start: now, count: 0, tally: new Map() };
  }

  /** Writes and closes every window that has ended by `now`. */
  #sweep(now: number): void {
    const ended = (c: Count): boolean => now - c.start >= this.#windowMs;
    if (this.#unverified !== undefined && ended(this.#unverified)) {
      this.#event("unauthenticated-burst", this.#unverified, { principal: "unauthenticated" });
      this.#unverified = undefined;
    }
    for (const [principal, c] of this.#principals) {
      if (!ended(c)) break;
      this.before(principal);
      this.#principals.delete(principal);
    }
    if (this.#overflow !== undefined && ended(this.#overflow)) {
      this.#event("rate-limited-overflow", this.#overflow, { cap: this.#cap });
      this.#overflow = undefined;
    }
    if (this.#unverified === undefined && this.#overflow === undefined && this.#principals.size === 0) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
  }

  #event(event: string, c: Count, fields: Record<string, string | number>): void {
    if (c.count > 0) this.#audit(event, { ...fields, count: c.count, windowS: BURST_WINDOW_SECONDS, reasons: tallied(c) });
  }

  /** One timer, at the earliest window's end, so a window ends on time with no further request; it never keeps
   *  the process alive. */
  #schedule(): void {
    if (this.#timer !== undefined) return;
    const starts = [this.#unverified?.start, this.#overflow?.start, this.#principals.values().next().value?.start].filter((s) => s !== undefined);
    const wait = starts.length === 0 ? this.#windowMs : Math.min(...starts) + this.#windowMs - this.#clock();
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#sweep(this.#clock());
      if (this.#unverified !== undefined || this.#overflow !== undefined || this.#principals.size > 0) this.#schedule();
    }, Math.max(1_000, wait));
    this.#timer.unref();
  }
}
