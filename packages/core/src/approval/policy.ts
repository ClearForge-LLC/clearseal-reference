// Who may decide an approval (CSR-WO-2001; approval/RULES.md APR-6). The standard at the pinned edition
// (`66b640d`) §3: "Rule-of-Two: untrusted_input_facing AND (state_change | arbitrary_exec) ⇒ a
// human-in-loop obligation, discharged by an elevated human confirmation or by demonstrable
// containment." So an approval that discharges CAP-2 or CAP-3 is decided by a human only; a delegated
// approver decides only approvals CAP-7 alone requires (the architect's ruling, 2026-09-28).

import type { CapabilityTag } from "../pinning/manifest.ts";
import { obligationOf } from "../capability/ladder.ts";

/**
 * True when the tag carries a Rule-of-Two obligation (CAP-2 or CAP-3), whatever its containment domain:
 * deny by default (CSR-WO-2001b, red-team M5). A pinned domain is a statement, and the core's cage is
 * cooperative, so containment lets a delegate decide only through the operator's explicit, per-tool
 * opt-in (`delegationProblem`, APPROVAL_DELEGATE_CONTAINED). Read from the pinned tag only.
 */
export function humanOnly(tag: CapabilityTag): boolean {
  // belt-and-suspenders: since M5b only approval meets CAP-2, so "unmet with no backend" already says this; reading
  // the requirement itself keeps deny by default if containment ever discharges Rule-of-Two again (exempt.json).
  if (tag.elevated && tag.capability_class === "arbitrary_exec") return true; // the exec class never gets a delegated approval (2026-11-30)
  return obligationOf(tag).requires.some((r) => r.rule === "CAP-2" || r.rule === "CAP-3");
}

/** An APPROVAL_DELEGATE_CONTAINED entry that cannot be honoured: it names the entry and why. */
export class DelegationError extends Error {
  override readonly name = "DelegationError";
}

/**
 * Why an opt-in entry cannot let a delegate decide this admitted tool, or undefined when it can (APR-6):
 * the exact pinned tool_hash (which covers the pinned containment_domain, so editing the domain or anything
 * else voids the opt-in), and the one case where containment is what discharges Rule-of-Two: `elevated`,
 * `untrusted_input_facing`, `state_change`, with a non-empty containment_domain. CAP-3 and arbitrary_exec
 * are never delegable (N7).
 */
export function delegationProblem(listedHash: string, tool: { readonly toolHash: string; readonly capability: CapabilityTag }): string | undefined {
  const tag = tool.capability;
  if (listedHash !== tool.toolHash) return `its pinned tool_hash is ${tool.toolHash}, not the one listed`;
  if (tag.capability_class !== "state_change") return tag.capability_class === "arbitrary_exec" ? "it is arbitrary_exec, which containment never discharges (N7)" : `it is ${tag.capability_class}, not state_change: no Rule-of-Two approval for containment to stand in for`;
  if (!tag.untrusted_input_facing) return "it is not untrusted_input_facing: a delegate already decides it";
  if (!tag.elevated) return "it is not elevated: it has no approval to delegate";
  if (tag.containment_domain === null || tag.containment_domain.length === 0) return "it pins no containment domain";
  return undefined;
}
