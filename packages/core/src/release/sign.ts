// The `build` block's signature (CSR-WO-2019 §1.2; release/RULES.md RI-11…RI-16). Ed25519 through
// node:crypto, no new dependency, under a key set of the shape the audit checkpoints already use
// (`audit/signer.ts`): entries by kid, each with a validity window, the public half only. The private key
// is the operator's, read from a path the operator names when signing, and never by the node.
//
// The signature covers a domain label and the canonical JSON of the block's five other slots. The
// distribution digest inside it covers the manifest's hash (RI-10), so one signature binds the files a
// node loads, the tools it may serve, the commit they were built from and the key's window.
//
// What this is not: enforcement. `verifyBuild` is the check a node will run at start (part B); here only
// the release tool runs it.

import { canonicalJson } from "../pinning/canonical.ts";
import type { BuildSlots } from "../pinning/manifest.ts";
import { KID } from "../audit/digest.ts";
import { type KeyEntry, SIGNATURE_FORM, type Signer, verifyWith } from "../audit/signer.ts";
import { HEX64, ReleaseError } from "./digest.ts";

/** The domain label a build signature covers, so no other signed object can pass for one (RI-11). */
export const BUILD_CONTEXT = "clearseal-release-build-v1\n";

/** A commit id as git spells it: forty or sixty-four lower-case hex characters. */
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** The five slots a signature covers. */
export type SignedSlots = Omit<BuildSlots, "signature">;

/** The bytes a build signature covers (RI-11): the label, then the canonical JSON of the five slots. */
export function buildPayload(s: SignedSlots): Buffer {
  return Buffer.concat([Buffer.from(BUILD_CONTEXT, "utf8"), Buffer.from(canonicalJson({ commit: s.commit, distribution_digest: s.distribution_digest, kid: s.kid, key_valid_from: s.key_valid_from, key_valid_to: s.key_valid_to }), "utf8")]);
}

/**
 * A signed `build` block (RI-11, RI-16): the signer's key must be the one its kid names in the key set,
 * and `now` must lie inside that entry's window, or the block would never verify.
 */
export function signBuild(opts: { commit: string; distributionDigest: string; signer: Signer; keys: readonly KeyEntry[]; now?: Date }): BuildSlots {
  if (!COMMIT.test(opts.commit)) throw new ReleaseError("the commit is a full git commit id: 40 or 64 lower-case hex characters");
  if (!HEX64.test(opts.distributionDigest)) throw new ReleaseError("the distribution digest is 64 lower-case hex characters");
  const entry = opts.keys.find((k) => k.kid === opts.signer.kid);
  if (entry === undefined) throw new ReleaseError(`kid ${opts.signer.kid} is not in the key set (RI-12)`);
  if (opts.signer.publicKey !== entry.key) throw new ReleaseError(`the private key is not the one kid ${entry.kid} names in the key set (RI-16)`);
  const now = (opts.now ?? new Date()).getTime();
  if (Number.isNaN(now) || now < Date.parse(entry.notBefore) || now > Date.parse(entry.notAfter)) throw new ReleaseError(`now is outside kid ${entry.kid}'s window ${entry.notBefore} to ${entry.notAfter} (RI-12)`);
  const slots: SignedSlots = { commit: opts.commit, distribution_digest: opts.distributionDigest, kid: entry.kid, key_valid_from: entry.notBefore, key_valid_to: entry.notAfter };
  const signature = Buffer.from(opts.signer.sign(buildPayload(slots))).toString("base64url");
  return { ...slots, signature };
}

/** Why a build block does not verify. */
export type BuildRefusal = "empty" | "malformed" | "unknown-kid" | "window-differs" | "out-of-window" | "bad-signature" | "digest-differs";

export type BuildCheck = { readonly ok: true; readonly kid: string; readonly commit: string; readonly digest: string } | { readonly ok: false; readonly reason: BuildRefusal; readonly detail: string };

const refuse = (reason: BuildRefusal, detail: string): BuildCheck => ({ ok: false, reason, detail });

const SLOTS = ["commit", "distribution_digest", "signature", "kid", "key_valid_from", "key_valid_to"] as const;

/** A block of exactly the six slots, each a string or null: the schema's shape, checked without the schema (RI-29). */
function isBuildSlots(b: unknown): b is BuildSlots {
  if (typeof b !== "object" || b === null || Array.isArray(b)) return false;
  const keys = Object.keys(b);
  return keys.length === SLOTS.length && SLOTS.every((k) => Object.hasOwn(b, k) && ((b as Record<string, unknown>)[k] === null || typeof (b as Record<string, unknown>)[k] === "string"));
}

/**
 * The check a node will run at start (RI-12…RI-14), and `release verify` runs now: the block is complete,
 * its kid is in the key set with the same window, `at` lies inside that window, the signature verifies
 * over the five slots, and the digest recomputed over the tree equals the signed one.
 */
export function verifyBuild(manifest: { readonly build: unknown }, keys: readonly KeyEntry[], recomputedDigest: string, at: Date = new Date()): BuildCheck {
  // At start the manifest is not yet parsed (RI-18): the block is held to its shape here, never assumed (RI-29).
  if (!isBuildSlots(manifest.build)) return refuse("malformed", "the build block is not an object of its six slots, each a string or null");
  const b = manifest.build;
  const slots = [b.commit, b.distribution_digest, b.signature, b.kid, b.key_valid_from, b.key_valid_to];
  if (slots.every((s) => s === null)) return refuse("empty", "the build block is empty: this tree was never signed");
  // Every slot is held to its one spelling before any is compared or named in a refusal: the block is outside
  // manifest_hash, so a tree-writer chooses its text, and a kid echoed raw could carry control characters.
  if (slots.some((s) => s === null) || !COMMIT.test(b.commit as string) || !HEX64.test(b.distribution_digest as string) || !SIGNATURE_FORM.test(b.signature as string) || !KID.test(b.kid as string)) return refuse("malformed", "the build block is incomplete, or a slot is not in its one spelling");
  const entry = keys.find((k) => k.kid === b.kid);
  if (entry === undefined) return refuse("unknown-kid", `kid ${b.kid as string} is not in the key set`);
  if (entry.notBefore !== b.key_valid_from || entry.notAfter !== b.key_valid_to) return refuse("window-differs", `the block's window for kid ${entry.kid} is not the key set's ${entry.notBefore} to ${entry.notAfter}`);
  const t = at.getTime();
  if (Number.isNaN(t) || t < Date.parse(entry.notBefore) || t > Date.parse(entry.notAfter)) return refuse("out-of-window", `${Number.isNaN(t) ? "an invalid time" : at.toISOString()} is outside kid ${entry.kid}'s window ${entry.notBefore} to ${entry.notAfter}`);
  if (!verifyWith(entry, buildPayload(b), Buffer.from(b.signature as string, "base64url"))) return refuse("bad-signature", `the signature does not verify under kid ${entry.kid}`);
  if (recomputedDigest !== b.distribution_digest) return refuse("digest-differs", "the distribution digest recomputed over this tree is not the signed one");
  return { ok: true, kid: entry.kid, commit: b.commit as string, digest: recomputedDigest };
}
