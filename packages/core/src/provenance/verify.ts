// CSR-WO-2004 §1.3: the verifier. A message passes structure, then three gates in a fixed order; the
// first refusal wins and names its gate and check (RULES.md PV-3…PV-5):
//   structure — a size cap before parsing, the core's strict parser, Option A's three encoding
//               decisions closed (duplicate keys, number forms, -0), exact keys, each field's pattern;
//   signature — the allowlist entry for `kid`, inside its window, Ed25519 over canonical_bytes
//               recomputed from the parsed fields, the message fresh, its nonce unseen and storable;
//   author    — the sender is on the channel's author list and owns that key;
//   effect    — the requested effect is one the floor ordering knows, at or below the channel's floor.
// A nonce is remembered only when a message is accepted, for the freshness window, and forgotten only when
// an accept moves the held clock past it; at capacity a new message is refused, never evicted for (PV-7). Carried over from spikes/0102-envelope/option-a.ts.

import { verify as edVerify, KeyObject } from "node:crypto";

import { JsonParseError, parseJsonStrict } from "../transport/json.ts";
import { type Channel, checkChannel, loadAllowlist, type ProvenanceAllowlist, type ProvenanceKeyData } from "./allowlist.ts";
import { ALERT_SCHEMA, type Alert, canonicalBytes, EFFECT_ORDER, type EnvelopeFields, FUTURE_SKEW_S, ID_RE, isTime, keyProblem, NONCE_RE, ORIGIN_CLASSES, PAST_WINDOW_S, type PayloadSchema } from "./envelope.ts";

export type Gate = "structure" | "signature" | "author" | "effect";

export type ProvenanceVerdict<P> = { readonly accepted: true; readonly message: EnvelopeFields<P> } | { readonly accepted: false; readonly gate: Gate; readonly check: string };

/** The wire's size cap, checked before any decoding or parsing (FEEDBACK: how it was chosen). */
export const MAX_WIRE_BYTES = 16 * 1024;
/** The nesting bound handed to the strict parser: Option A's alert message is 3 deep. */
export const MAX_WIRE_DEPTH = 8;
/** Nonces remembered at most (FEEDBACK: how it was chosen). */
export const DEFAULT_MAX_NONCES = 10_000;
/** Nonces remembered at most for one sender, so one author (or one stolen key) cannot fill the global
 *  bound and lock every other author out (architect review R2; FEEDBACK: how it was chosen). */
export const DEFAULT_MAX_NONCES_PER_SENDER = 1_000;

export interface VerifierOptions<P> {
  readonly allowlist: readonly ProvenanceKeyData[];
  /** One line per verdict: the sender, kid, gate and check of a refusal, or the sender, kid and effect
   *  of an accept. Never other message content. */
  readonly audit: (event: string, fields: Record<string, string | number>) => void;
  readonly schema?: PayloadSchema<P>;
  readonly maxNonces?: number;
  readonly maxNoncesPerSender?: number;
}

export interface NonceState {
  readonly clock: number;
  readonly nonces: readonly (readonly [key: string, until: number, sender: string])[];
  readonly perSender: readonly (readonly [sender: string, count: number])[];
}

/** Seen nonces, each with the last second its message can be fresh. The memory keeps the latest clock
 *  reading it has seen and never runs behind it: pruning at a later time and checking at an earlier one
 *  would forget a nonce whose message is fresh again at that earlier time (CSR-WO-0102 adversarial). */
/*  The reading advances only when a message is accepted, so a refused message checked at a wrong
 *  `now` cannot move it (CSR-WO-2004 adversarial pass). A nonce is held per sender: an author can
 *  never block another author's message by sending its nonce first. */
class NonceMemory {
  readonly #seen = new Map<string, { until: number; sender: string }>();
  readonly #perSender = new Map<string, number>();
  readonly #max: number;
  readonly #maxPerSender: number;
  #highWater = 0;
  /** The earliest `until` held: nothing can have expired before it, so neither a prune nor a capacity
   *  count walks the memory while the clock is at or below it. */
  #soonest = Number.POSITIVE_INFINITY;
  constructor(max: number, maxPerSender: number) {
    this.#max = max;
    this.#maxPerSender = maxPerSender;
  }
  clock(now: number): number {
    return Math.max(this.#highWater, now);
  }
  advance(now: number): void {
    this.#highWater = Math.max(this.#highWater, now);
    this.#forgetExpired(this.#highWater);
  }
  seen(key: string, t: number): boolean {
    const held = this.#seen.get(key);
    return held !== undefined && held.until >= t;
  }
  /** Forgets the nonces with `until` before the held clock (`floor`; only `advance` calls this), which no
   *  later check can see: every check runs at or past the held clock (PV-7; CSR-WO-2004a, red-team M3). */
  #forgetExpired(floor: number): void {
    if (this.#soonest >= floor) return;
    this.#soonest = Number.POSITIVE_INFINITY;
    for (const [key, held] of this.#seen) {
      if (held.until >= floor) {
        this.#soonest = Math.min(this.#soonest, held.until);
        continue;
      }
      this.#seen.delete(key);
      const n = (this.#perSender.get(held.sender) ?? 1) - 1;
      if (n === 0) this.#perSender.delete(held.sender);
      else this.#perSender.set(held.sender, n);
    }
  }
  /** Which bound a new nonce from `sender` would pass at `t`, counting only the nonces still live at `t`:
   *  the sender's own bound first, then the memory's. One walk at most, however many bounds are reached
   *  (CSR-WO-2012, `-2004a` finding 1), and nothing is deleted: a refused message, at any `now`, leaves the
   *  memory as it was (PV-7). */
  full(sender: string, t: number): "sender" | "all" | undefined {
    const senderAt = (this.#perSender.get(sender) ?? 0) >= this.#maxPerSender;
    const allAt = this.#seen.size >= this.#max;
    if (!senderAt && !allAt) return undefined;
    const live = this.#liveAt(t, sender);
    if (senderAt && live.mine >= this.#maxPerSender) return "sender";
    if (allAt && live.all >= this.#max) return "all";
    return undefined;
  }
  /** The nonces, the sender's and all, whose message can still be fresh at `t`; a walk only when one held
   *  can have expired by `t`. Accepting at `t` moves the held clock to `t`, so these are exactly the nonces
   *  held after that accept forgets the rest. */
  #liveAt(t: number, sender: string): { mine: number; all: number } {
    if (this.#soonest >= t) return { mine: this.#perSender.get(sender) ?? 0, all: this.#seen.size };
    let mine = 0;
    let all = 0;
    for (const held of this.#seen.values()) {
      if (held.until < t) continue;
      all++;
      if (held.sender === sender) mine++;
    }
    return { mine, all };
  }
  remember(key: string, sender: string, until: number): void {
    // A key held already (the sender reusing a nonce whose window has passed, not yet pruned) is
    // replaced, not counted again: the count is the sender's held entries (architect review R4).
    const counted = this.#seen.has(key);
    this.#seen.set(key, { until, sender });
    this.#soonest = Math.min(this.#soonest, until);
    if (!counted) this.#perSender.set(sender, (this.#perSender.get(sender) ?? 0) + 1);
  }
  state(): NonceState {
    return { clock: this.#highWater, nonces: [...this.#seen].map(([key, held]) => [key, held.until, held.sender] as const), perSender: [...this.#perSender] };
  }
}

const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const INTEGER = /^-?(?:0|[1-9][0-9]*)$/;
const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;

/** Option A's open number decisions, closed (architecture §5): every number on the wire is written as
 *  an integer in shortest form (no fraction, no exponent), and `-0` is refused by name; a negative
 *  integer is left to the field that refuses it. Run on text the strict parser
 *  accepted, so every number token is well formed; strings are skipped with their escapes. */
function numberForm(text: string): "negative-zero" | "non-shortest-number" | "integer-range" | null {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x22) {
      for (i++; i < text.length && text.charCodeAt(i) !== 0x22; i++) if (text.charCodeAt(i) === 0x5c) i++;
    } else if (c === 0x2d || (c >= 0x30 && c <= 0x39)) {
      NUMBER.lastIndex = i;
      const token = NUMBER.exec(text)?.[0] ?? "";
      if (Object.is(Number(token), -0)) return "negative-zero";
      if (!INTEGER.test(token)) return "non-shortest-number";
      // Past 2^53-1 a token reads as a different integer than it spells, and two parsers may disagree.
      if (!Number.isSafeInteger(Number(token))) return "integer-range";
      i += token.length - 1;
    }
  }
  return null;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Canonical standard base64 of exactly 64 bytes, or undefined. */
function signatureBytes(s: unknown): Uint8Array | undefined {
  if (typeof s !== "string" || !/^[A-Za-z0-9+/]{86}==$/.test(s)) return undefined;
  const bytes = Buffer.from(s, "base64");
  return bytes.length === 64 && bytes.toString("base64") === s ? new Uint8Array(bytes) : undefined;
}

/** Why a payload schema cannot be used, or undefined (I1): a key, a context, and the three functions. */
function schemaProblem(s: PayloadSchema<unknown>): string | undefined {
  if (typeof s.key !== "string" || !/^[a-z][a-z0-9_]{0,31}$/.test(s.key)) return "key must be a short lower-case name";
  if (typeof s.context !== "string" || s.context.length === 0) return "context must be a non-empty string";
  for (const fn of ["canonicalFields", "parse", "effect"] as const) if (typeof s[fn] !== "function") return `${fn} must be a function`;
  return undefined;
}

export class ProvenanceVerifier<P = Alert> {
  readonly #keys: ProvenanceAllowlist;
  readonly #audit: VerifierOptions<P>["audit"];
  readonly #schema: PayloadSchema<P>;
  readonly #nonces: NonceMemory;

  constructor(options: VerifierOptions<P>) {
    this.#keys = loadAllowlist(options.allowlist);
    // I1 (CSR-WO-2012): what the verifier is built from is checked once, here, not on every call.
    if (typeof options.audit !== "function") throw new TypeError("audit must be a function");
    if (options.schema !== undefined && schemaProblem(options.schema) !== undefined) throw new TypeError(`schema ${schemaProblem(options.schema) ?? ""}`);
    this.#audit = options.audit;
    this.#schema = options.schema ?? (ALERT_SCHEMA as unknown as PayloadSchema<P>);
    const max = options.maxNonces ?? DEFAULT_MAX_NONCES;
    if (!Number.isSafeInteger(max) || max < 1) throw new RangeError("maxNonces must be a positive integer");
    // L2 (CSR-WO-2012): by default one sender holds at most a tenth of the memory, so no single author can
    // fill it for everyone, whatever maxNonces is.
    const perSender = options.maxNoncesPerSender ?? Math.min(DEFAULT_MAX_NONCES_PER_SENDER, Math.max(1, Math.floor(max / 10)));
    if (!Number.isSafeInteger(perSender) || perSender < 1 || perSender > max) throw new RangeError("maxNoncesPerSender must be a positive integer, at most maxNonces");
    this.#nonces = new NonceMemory(max, perSender);
  }

  /** The nonce memory as it stands (for tests and health): the held clock, each nonce held with its
   *  `until` and sender in insertion order, and each sender's count. */
  nonceState(): NonceState {
    return this.#nonces.state();
  }

  verify(wire: Uint8Array, channel: Channel, now: number): ProvenanceVerdict<P> {
    const ch = checkChannel(channel);
    if (!isTime(now)) throw new RangeError("now must be epoch seconds");
    // L4 (CSR-WO-2012): bytes only. Another view's length counts elements, not bytes, and would pass the cap.
    if (!(wire instanceof Uint8Array)) throw new TypeError("wire must be a Uint8Array");
    const who: Record<string, string> = {};
    const refuse = (gate: Gate, check: string): ProvenanceVerdict<P> => {
      this.#audit("provenance-refused", { gate, check, ...who });
      return { accepted: false, gate, check };
    };

    // ---- structure ----
    if (wire.byteLength > MAX_WIRE_BYTES) return refuse("structure", "too-large");
    let text: string;
    try {
      text = STRICT_UTF8.decode(wire);
    } catch {
      return refuse("structure", "malformed");
    }
    let outer: unknown;
    try {
      outer = parseJsonStrict(text, MAX_WIRE_DEPTH);
    } catch (err) {
      if (!(err instanceof JsonParseError)) throw err;
      return refuse("structure", err.kind === "syntax" ? "malformed" : err.kind);
    }
    const form = numberForm(text);
    if (form !== null) return refuse("structure", form);
    if (!isPlainObject(outer)) return refuse("structure", "malformed");
    const outerBad = keyProblem(outer, ["envelope", "signature"]);
    if (outerBad !== null) return refuse("structure", "unknown" in outerBad ? "unknown-field" : outerBad.missing === "signature" ? "unsigned" : "missing-field");
    const env = outer["envelope"];
    if (!isPlainObject(env)) return refuse("structure", "malformed");
    const envBad = keyProblem(env, ["v", "sender_id", "origin_class", "key_id", "issued_at", "nonce", this.#schema.key]);
    if (envBad !== null) return refuse("structure", "unknown" in envBad ? "unknown-field" : "missing-field");
    if (env["v"] !== 1) return refuse("structure", "version");
    const { sender_id, origin_class, key_id, issued_at, nonce } = env;
    if (typeof sender_id !== "string" || !ID_RE.test(sender_id)) return refuse("structure", "sender-id");
    who["sender"] = sender_id;
    if (typeof key_id !== "string" || !ID_RE.test(key_id)) return refuse("structure", "key-id");
    who["kid"] = key_id;
    if (typeof origin_class !== "string" || !ORIGIN_CLASSES.includes(origin_class)) return refuse("structure", "origin-class");
    if (!isTime(issued_at)) return refuse("structure", "issued-at");
    if (typeof nonce !== "string" || !NONCE_RE.test(nonce)) return refuse("structure", "nonce");
    const p = this.#schema.parse(env[this.#schema.key]);
    if (!p.ok) return refuse("structure", p.check);
    const sig = signatureBytes(outer["signature"]);
    if (sig === undefined) return refuse("structure", "signature-encoding");
    const fields: EnvelopeFields<P> = { v: 1, sender_id, origin_class, key_id, issued_at, nonce, payload: p.payload };

    // ---- gate 1: signature ----
    const entry = this.#keys.get(key_id);
    if (entry === undefined) return refuse("signature", "unknown-key");
    // L1 (CSR-WO-2012): a key that has expired by the held clock stays expired after a step back; one not
    // yet valid is judged by the raw now, so the held clock never makes a future key valid early.
    if (now < entry.notBefore || this.#nonces.clock(now) > entry.notAfter) return refuse("signature", "key-window");
    // belt-and-suspenders: loadAllowlist admits only Ed25519 KeyObjects (PV-6); the algorithm is never taken from the message.
    if (!(entry.publicKey instanceof KeyObject) || entry.publicKey.asymmetricKeyType !== "ed25519") return refuse("signature", "key-type");
    if (!edVerify(null, canonicalBytes(fields, this.#schema), entry.publicKey, sig)) return refuse("signature", "bad-signature");
    const t = this.#nonces.clock(now);
    if (issued_at < t - PAST_WINDOW_S) return refuse("signature", "stale");
    if (issued_at > now + FUTURE_SKEW_S) return refuse("signature", "future");
    const held = `${sender_id}\n${nonce}`;
    if (this.#nonces.seen(held, t)) return refuse("signature", "replay");
    const full = this.#nonces.full(sender_id, t);
    if (full === "sender") return refuse("signature", "nonce-sender-full");
    if (full === "all") return refuse("signature", "nonce-cache-full");

    // ---- gate 2: author ----
    if (!ch.authors.includes(sender_id)) return refuse("author", "not-listed");
    if (entry.sender_id !== sender_id) return refuse("author", "key-not-authors");

    // ---- gate 3: effect ----
    const effect = this.#schema.effect(p.payload);
    const rank = (EFFECT_ORDER as readonly string[]).indexOf(effect);
    if (rank === -1) return refuse("effect", "unknown-effect");
    if (rank > EFFECT_ORDER.indexOf(ch.floor)) return refuse("effect", "above-floor");

    this.#nonces.remember(held, sender_id, issued_at + PAST_WINDOW_S);
    this.#nonces.advance(now);
    this.#audit("provenance-accepted", { sender: sender_id, kid: key_id, effect });
    return { accepted: true, message: fields };
  }
}
