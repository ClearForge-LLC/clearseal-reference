// The capability ceiling (CSR-WO-2003 §1.1; ceiling/RULES.md WIN-1…WIN-4). A pure function from a tool's
// pinned tag to whether a window may ever stand in for its per-call approval. The ceiling is the
// standard's and fixed: no window covers a Rule-of-Two approval (§3) or an arbitrary_exec tool (N7).
// Below it, the deployer's window policy chooses; the policy can never lift a tool over it.

import type { CapabilityTag } from "../pinning/manifest.ts";
import { obligationOf } from "../capability/ladder.ts";

/** What the ceiling reads: CEILING_READ_FIELDS, from the gate's frozen, hashed snapshot. */
export type CeilingInput = Pick<CapabilityTag, "capability_class" | "untrusted_input_facing" | "privacy_sensitive" | "elevated">;

/**
 * True iff the tag is `elevated` (WIN-3), not `arbitrary_exec` (WIN-2), and carries no Rule-of-Two
 * requirement in its obligation (WIN-1: CAP-2 or CAP-3, whether or not containment discharges it).
 */
export function windowEligible(tag: CeilingInput): boolean {
  if (tag.elevated !== true) return false;
  if (tag.capability_class === "arbitrary_exec") return false;
  return !obligationOf(tag).requires.some((r) => r.rule === "CAP-2" || r.rule === "CAP-3");
}
