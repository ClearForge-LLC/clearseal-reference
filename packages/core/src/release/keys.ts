// The release key set (CSR-WO-2019 §2.7; release/RULES.md RI-12, RI-24): the audit checkpoints' allowlist
// shape (`audit/signer.ts`, `parseAllowlist`), with one more rule. A release kid is derived from its key, so an
// entry cannot name one key with another's kid. The audit allowlist is shared and keeps its own kids.

import { createHash, createPublicKey } from "node:crypto";

import { type KeyEntry, parseAllowlist, validTime } from "../audit/signer.ts";
import { ReleaseError } from "./digest.ts";

/** A release kid: the first 16 hex characters of the SHA-256 of the raw 32-byte Ed25519 public key (RI-24). */
export function releaseKid(key: string): string {
  return createHash("sha256").update(Buffer.from(key, "base64url")).digest("hex").slice(0, 16);
}

/** Parses a release key set: an audit-shaped allowlist whose every kid is the one its key derives (RI-24). */
export function parseReleaseKeys(text: string): KeyEntry[] {
  let keys: KeyEntry[];
  try {
    keys = parseAllowlist(text);
  } catch (err) {
    throw new ReleaseError(`the release key set: ${err instanceof Error ? err.message : "unreadable"}`);
  }
  keys.forEach((e, i) => {
    if (e.kid !== releaseKid(e.key)) throw new ReleaseError(`the release key set's entry ${String(i)}: its kid is not the one its key derives (the first 16 hex characters of the SHA-256 of the raw public key); enroll a key with npm run release -- enroll (RI-24)`);
  });
  return keys;
}

/** A key set entry for an Ed25519 public key in PEM (SubjectPublicKeyInfo), with its derived kid (RI-24). */
export function releaseKeyEntry(publicPem: string, notBefore: string, notAfter: string): KeyEntry {
  let key: string;
  try {
    const jwk = createPublicKey({ key: publicPem, format: "pem" }).export({ format: "jwk" });
    if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || typeof jwk.x !== "string") throw new Error("not Ed25519");
    key = jwk.x;
  } catch {
    throw new ReleaseError("the public key is not an Ed25519 public key in PEM (SubjectPublicKeyInfo)");
  }
  for (const t of [notBefore, notAfter]) if (!validTime(t)) throw new ReleaseError("a key's window is two RFC 3339 times with their zone");
  if (Date.parse(notBefore) > Date.parse(notAfter)) throw new ReleaseError("the window's start is after its end");
  return { kid: releaseKid(key), key, notBefore, notAfter };
}
