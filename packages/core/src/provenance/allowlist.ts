// CSR-WO-2004 §1.4: the provenance allowlist, plain data. Every entry carries a `kid` and a validity
// window (architecture §5, Key identity and rotation); rotation is adding an entry with a new window,
// never editing one. Loading refuses what would make a verdict ambiguous or a key unfit.

import { createPublicKey, KeyObject } from "node:crypto";

import { type Effect, EFFECT_ORDER, ID_RE, isTime } from "./envelope.ts";

/** One allowlist entry as configured: the public key is SPKI PEM text or a genuine KeyObject. */
export interface ProvenanceKeyData {
  readonly kid: string;
  readonly sender_id: string;
  readonly publicKey: string | KeyObject;
  /** Validity window, epoch seconds, inclusive at both ends. */
  readonly notBefore: number;
  readonly notAfter: number;
}

/** A loaded entry: the key is an Ed25519 KeyObject. */
export interface ProvenanceKey {
  readonly kid: string;
  readonly sender_id: string;
  readonly publicKey: KeyObject;
  readonly notBefore: number;
  readonly notAfter: number;
}

/** A channel: who may author on it, and the highest effect a message on it may request. */
export interface Channel {
  readonly name: string;
  readonly authors: readonly string[];
  readonly floor: Effect;
}

export class AllowlistError extends Error {
  override name = "AllowlistError";
}

/** The loaded allowlist, by `kid`. Frozen: a verifier never sees an entry change. */
export type ProvenanceAllowlist = ReadonlyMap<string, ProvenanceKey>;

/** One SPKI PEM block, its base64 body on one or more lines, and only white space before and after. */
const ONE_PUBLIC_PEM = /^\s*-----BEGIN PUBLIC KEY-----\r?\n(?:[A-Za-z0-9+/]+={0,2}\r?\n)+-----END PUBLIC KEY-----\s*$/;

function keyOf(data: string | KeyObject, kid: string): KeyObject {
  // A key-shaped plain object is not a key: its `type` fields are only properties, and node:crypto
  // would take it as a key spec in any format (CSR-WO-2004 adversarial pass).
  if (typeof data !== "string" && !(data instanceof KeyObject)) throw new AllowlistError(`kid "${kid}": the public key is neither PEM text nor a KeyObject`);
  // A private key's PEM would load as its public half: the allowlist never holds private material (PV-2).
  // L3 (CSR-WO-2012): exactly one PUBLIC KEY block with a body, and nothing but white space around it, so
  // no second block (a private key after an empty public one, or another public key) is ever read.
  if (typeof data === "string" && !ONE_PUBLIC_PEM.test(data)) throw new AllowlistError(`kid "${kid}": the public key is not exactly one SPKI PEM block`);
  let key: KeyObject;
  try {
    key = typeof data === "string" ? createPublicKey(data) : data;
  } catch {
    throw new AllowlistError(`kid "${kid}": the public key does not parse`);
  }
  if (key.type !== "public") throw new AllowlistError(`kid "${kid}": not a public key`);
  if (key.asymmetricKeyType !== "ed25519") throw new AllowlistError(`kid "${kid}": the key is not Ed25519 (PV-6)`);
  return key;
}

export function loadAllowlist(entries: readonly ProvenanceKeyData[]): ProvenanceAllowlist {
  const out = new Map<string, ProvenanceKey>();
  // One key, one author: whoever holds a key listed under two senders could author as both and pass
  // gate 2 (architect review R1). Compared by the raw 32 bytes; one sender may list a key under new kids.
  const authorOf = new Map<string, string>();
  for (const e of entries) {
    if (typeof e.kid !== "string" || !ID_RE.test(e.kid)) throw new AllowlistError("an entry's kid does not match the contract's pattern");
    if (typeof e.sender_id !== "string" || !ID_RE.test(e.sender_id)) throw new AllowlistError(`kid "${e.kid}": sender_id does not match the contract's pattern`);
    if (!isTime(e.notBefore) || !isTime(e.notAfter)) throw new AllowlistError(`kid "${e.kid}": the window is not two epoch-second integers`);
    if (e.notBefore > e.notAfter) throw new AllowlistError(`kid "${e.kid}": the window is inverted`);
    if (out.has(e.kid)) throw new AllowlistError(`kid "${e.kid}" appears twice: rotation adds a new kid, never a second entry for one`);
    const publicKey = keyOf(e.publicKey, e.kid);
    const raw = String(publicKey.export({ format: "jwk" }).x);
    const owner = authorOf.get(raw);
    if (owner !== undefined && owner !== e.sender_id) throw new AllowlistError(`kid "${e.kid}": its key is already listed for another sender; a key belongs to one author`);
    authorOf.set(raw, e.sender_id);
    out.set(e.kid, Object.freeze({ kid: e.kid, sender_id: e.sender_id, publicKey, notBefore: e.notBefore, notAfter: e.notAfter }));
  }
  return out;
}

/** A channel as configured, checked: a known floor and authors that match the contract's pattern. */
export function checkChannel(channel: Channel): Channel {
  if (typeof channel.name !== "string" || channel.name.length === 0) throw new AllowlistError("a channel needs a name");
  if (!Array.isArray(channel.authors)) throw new AllowlistError(`channel "${channel.name}": authors is not a list`);
  if (!EFFECT_ORDER.includes(channel.floor)) throw new AllowlistError(`channel "${channel.name}": the floor is not a known effect`);
  for (const a of channel.authors) if (typeof a !== "string" || !ID_RE.test(a)) throw new AllowlistError(`channel "${channel.name}": an author does not match the contract's pattern`);
  return Object.freeze({ name: channel.name, authors: Object.freeze([...(channel.authors as readonly string[])]), floor: channel.floor });
}
