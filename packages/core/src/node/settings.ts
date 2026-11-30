// The settings snapshot (CSR-WO-1007b §1.1, §1.2; northstar N2; architecture §4 *Core ↔ edition*).
//
// Why a snapshot, and why it is taken first. Every setting that decides what a node serves is read
// here, once, into a frozen value. No node path reads `process.env` after this: the readers below keep a
// `= process.env` default for a caller outside this step, and what holds that dormant is not the source's
// shape but two tests — one rewrites the environment after the capture and shows every setting and the
// running node's own configuration unchanged, the other keeps an inventory of every read in the core's
// source and fails until a new one is named (test/node/cli.test.ts). The node's entry
// (`node/cli.ts`) takes this snapshot **before** it imports the edition, so an edition's module-load
// code cannot change a setting that has already been read. That ordering is the control: `-1007a` made
// the operator name the manifest, but the read still happened when `startNode` was called, after the
// edition's own `bin/` had imported the edition, so load-time code that assigned
// `process.env.CLEARSEAL_MANIFEST` chose the manifest that approved it (the H1 re-test's H-1).
//
// What this is not: a sandbox. An edition that patches the process's built-ins at load (hashing, JSON,
// prototypes) is hostile code already running inside the node, out of scope by architecture §4 and
// named in the P2 hardening work order. The snapshot closes the ordering hole, not that one.

import { type AuditMode, auditFromEnv } from "../audit/config.ts";
import { type JwtVerifier, jwtVerifierFromEnv } from "../auth/verifier.ts";
import { execToolsForbiddenFromEnv, pinStrictFromEnv } from "../pinning/registry.ts";
import { rateLimitFromEnv, type RateLimitSettings } from "../rate-limit/limiter.ts";
import { tripwireFromEnv, type TripwireSettings } from "../tripwire/tripwire.ts";
import { approvalFromEnv, type ApprovalSettings } from "../approval/settings.ts";
import { requestStateKeyFromEnv } from "../transport/request-state.ts";
import { webhookHostBlocked } from "../approval/webhook-guard.ts";

/** A node that refuses to start for its configuration or its edition's shape (N4). */
export class NodeStartError extends Error {
  override name = "NodeStartError";
}

/** A node that refuses to start for a setting in the snapshot: a NodeStartError, named for its step. */
export class SettingsError extends NodeStartError {
  override name = "SettingsError";
}

/** The edition a node serves: a package name, resolved from the operator's own install. */
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

/**
 * Every setting the node uses, read once and frozen. `env` is the frozen copy the edition's own
 * variables are read from later (through its `configSchema`), so even those come from the snapshot
 * and not from a `process.env` an edition may since have written.
 */
export interface Settings {
  /** A frozen copy of the environment as it was when the snapshot was taken. */
  readonly env: Readonly<Record<string, string>>;
  /** CLEARSEAL_EDITION: the package whose entry the node imports. */
  readonly editionName: string;
  /** CLEARSEAL_MANIFEST: the operator's approved manifest, an absolute path or a `file:` URL. */
  readonly manifestPath: string | URL;
  /** PIN_STRICT. */
  readonly pinStrict: boolean;
  /** EXEC_TOOLS_FORBIDDEN. */
  readonly execToolsForbidden: boolean;
  /** CLEARSEAL_REQUEST_STATE_KEY, as copied bytes; undefined when unset. */
  readonly requestStateKey: Uint8Array | undefined;
  /** The AUDIT_* configuration, with its key files already read and checked. */
  readonly audit: AuditMode;
  /** The AUTH_* verifier, constructed (and its CA file read) here. */
  readonly verifier: JwtVerifier;
  /** RATE_LIMIT_*: the per-principal budget, validated (CSR-WO-2007 §1.4, rate-limit/RULES.md). */
  readonly rateLimit: Readonly<RateLimitSettings>;
  /** TRIPWIRE_*: the read-burst tripwire, validated (CSR-WO-2007 §1.4, tripwire/RULES.md). */
  readonly tripwire: Readonly<TripwireSettings>;
  /** APPROVAL_*: the approval backend and its listener, validated (CSR-WO-2001 §1.7). */
  readonly approval: Readonly<ApprovalSettings>;
  /** The delegated approvers' verifier: the core's own, for APPROVAL_AUDIENCE, built here with the
   *  AUTH_* issuer and key set. Undefined when no approval audience is configured. */
  readonly approvalVerifier: JwtVerifier | undefined;
  /** CLEARSEAL_WINDOW_POLICY and CLEARSEAL_WINDOW_POLICY_SHA256 (CSR-WO-2003, -2003a): the deployer's
   *  window policy, an absolute path or a `file:` URL, and the SHA-256 its bytes must have; undefined when
   *  both are unset, and windows are off (ceiling/RULES.md WIN-5, WIN-6). */
  readonly windowPolicy: Readonly<{ path: string | URL; sha256: string }> | undefined;
  /** APPROVAL_WINDOW_PROPOSAL_TTL_SECONDS (CSR-WO-2003a, WIN-16): how long a window proposal holds its
   *  principal's slot. Default 120, capped at the request lifetime; set, 30 to APPROVAL_REQUEST_TTL_SECONDS. */
  readonly windowProposalTtlSeconds: number;
  /** APPROVAL_WEBHOOK_ALLOW_PRIVATE (CSR-WO-2003 §1.6.1, approval/RULES.md APR-30): false unless exactly
   *  "true": the webhook may not reach a link-local, metadata, loopback or private address. */
  readonly webhookAllowPrivate: boolean;
}

/** CLEARSEAL_MANIFEST as a path or a `file:` URL. Required: the operator names the manifest. */
function manifestPathFrom(env: Readonly<Record<string, string>>): string | URL {
  const value = env["CLEARSEAL_MANIFEST"];
  if (value === undefined || value === "") throw new SettingsError("CLEARSEAL_MANIFEST is required: the operator names the approved manifest (an absolute path or a file: URL); a node without one does not start");
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(value) || value.startsWith("file:")) {
    try {
      return new URL(value);
    } catch {
      throw new SettingsError("CLEARSEAL_MANIFEST is not a valid URL");
    }
  }
  return value;
}

/** CLEARSEAL_EDITION: a package name, never a path. A path would let the edition choose what loads. */
function editionNameFrom(env: Readonly<Record<string, string>>): string {
  const value = env["CLEARSEAL_EDITION"];
  if (value === undefined || value === "") throw new SettingsError("CLEARSEAL_EDITION is required: the package name of the edition this node serves");
  if (!PACKAGE_NAME.test(value)) throw new SettingsError(`CLEARSEAL_EDITION must be a package name, not a path or a URL (got ${JSON.stringify(value)}): the operator's install decides what it resolves to`);
  return value;
}

/** A path or a `file:` URL, as CLEARSEAL_MANIFEST is read; `name` for the refusal. */
function pinnedPathFrom(value: string, name: string): string | URL {
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(value) || value.startsWith("file:")) {
    try {
      return new URL(value);
    } catch {
      throw new SettingsError(`${name} is not a valid URL`);
    }
  }
  return value;
}

/** CLEARSEAL_WINDOW_POLICY and its pinned digest (ceiling/RULES.md WIN-5, WIN-6, WIN-9): both unset, windows
 *  are off; either alone refuses start; the policy needs the listener backend, since only a person on the
 *  approval listener opens a window. The digest is compared with the bytes read, before they are parsed. */
function windowPolicyFrom(env: Readonly<Record<string, string>>, approval: Readonly<ApprovalSettings>): Readonly<{ path: string | URL; sha256: string }> | undefined {
  const value = env["CLEARSEAL_WINDOW_POLICY"];
  const digest = env["CLEARSEAL_WINDOW_POLICY_SHA256"];
  const hasPolicy = value !== undefined && value !== "";
  const hasDigest = digest !== undefined && digest !== "";
  // An operator who pinned a digest meant windows on: a policy variable unset or deleted refuses start.
  if (hasDigest && !hasPolicy) throw new SettingsError("CLEARSEAL_WINDOW_POLICY_SHA256 is set but CLEARSEAL_WINDOW_POLICY is not: a pinned window policy that is missing refuses start rather than running without windows");
  if (!hasPolicy) return undefined;
  if (approval.backend !== "listener") throw new SettingsError("CLEARSEAL_WINDOW_POLICY needs APPROVAL_BACKEND=listener: a window is opened by a person on the approval listener, and a node without one has none");
  if (!hasDigest) throw new SettingsError("CLEARSEAL_WINDOW_POLICY_SHA256 is required with CLEARSEAL_WINDOW_POLICY: the SHA-256 of the policy file's bytes, so a policy changed in place refuses start");
  if (!/^[0-9a-f]{64}$/.test(digest)) throw new SettingsError("CLEARSEAL_WINDOW_POLICY_SHA256 must be exactly 64 lowercase hexadecimal characters: the SHA-256 of the policy file's bytes");
  return Object.freeze({ path: pinnedPathFrom(value, "CLEARSEAL_WINDOW_POLICY"), sha256: digest });
}

/** The default proposal lifetime (WIN-16): long enough for a person to read and decide. */
export const DEFAULT_WINDOW_PROPOSAL_TTL_SECONDS = 120;

/** APPROVAL_WINDOW_PROPOSAL_TTL_SECONDS (WIN-16): unset, the default capped at the request lifetime; set, a
 *  whole number from 30 to APPROVAL_REQUEST_TTL_SECONDS, anything else refusing start. */
function windowProposalTtlFrom(env: Readonly<Record<string, string>>, approval: Readonly<ApprovalSettings>): number {
  const raw = env["APPROVAL_WINDOW_PROPOSAL_TTL_SECONDS"];
  if (raw === undefined || raw === "") return Math.min(DEFAULT_WINDOW_PROPOSAL_TTL_SECONDS, approval.requestTtlSeconds);
  if (!/^(0|[1-9][0-9]*)$/.test(raw) || Number(raw) < 30 || Number(raw) > approval.requestTtlSeconds) throw new SettingsError(`APPROVAL_WINDOW_PROPOSAL_TTL_SECONDS must be a whole number from 30 to APPROVAL_REQUEST_TTL_SECONDS (${String(approval.requestTtlSeconds)})`);
  return Number(raw);
}

/** APPROVAL_WEBHOOK_ALLOW_PRIVATE (APR-30): exactly "true" allows; unset or "false" refuses; else start refused.
 *  A webhook URL whose host is a refused address literal refuses start here. */
function webhookAllowPrivateFrom(env: Readonly<Record<string, string>>, approval: Readonly<ApprovalSettings>): boolean {
  const value = env["APPROVAL_WEBHOOK_ALLOW_PRIVATE"];
  if (value !== undefined && value !== "" && value !== "true" && value !== "false") throw new SettingsError("APPROVAL_WEBHOOK_ALLOW_PRIVATE must be true or false");
  const allow = value === "true";
  if (!allow && approval.backend === "listener" && approval.notifier === "webhook" && webhookHostBlocked(approval.webhookUrl)) throw new SettingsError("APPROVAL_WEBHOOK_URL names a link-local, metadata, loopback or private address: a notification carries a one-time link and code; set APPROVAL_WEBHOOK_ALLOW_PRIVATE=true only if that is where the operator's channel is");
  return allow;
}

/**
 * Takes the snapshot. Every value the node decides on is read from `env` here and nowhere else, so
 * this is the one function whose caller's timing matters: the entry calls it before it imports any
 * edition code. Throws (refusing start) on any missing or invalid setting.
 */
export function captureSettings(env: NodeJS.ProcessEnv): Settings {
  // A frozen copy of our own: the caller's object can be written afterwards without changing this.
  const copy: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const [k, v] of Object.entries(env)) if (typeof v === "string") copy[k] = v;
  const frozen = Object.freeze(copy);
  const key = requestStateKeyFromEnv(frozen);
  const approval = approvalFromEnv(frozen);
  return Object.freeze({
    env: frozen,
    editionName: editionNameFrom(frozen),
    manifestPath: manifestPathFrom(frozen),
    // CSR-WO-2003: the window policy's name, and the webhook's address guard.
    windowPolicy: windowPolicyFrom(frozen, approval),
    windowProposalTtlSeconds: windowProposalTtlFrom(frozen, approval),
    webhookAllowPrivate: webhookAllowPrivateFrom(frozen, approval),
    pinStrict: pinStrictFromEnv(frozen),
    execToolsForbidden: execToolsForbiddenFromEnv(frozen),
    requestStateKey: key === undefined ? undefined : Object.freeze(Uint8Array.from(key)),
    audit: auditFromEnv(frozen),
    verifier: jwtVerifierFromEnv(frozen),
    // Read from the frozen copy only: neither reader has a process.env default (CSR-WO-2007 §1.4).
    rateLimit: rateLimitFromEnv(frozen),
    tripwire: tripwireFromEnv(frozen),
    approval,
    // The same verifier, the same issuer and key set, a distinct audience (APR-9).
    approvalVerifier: approval.audience === "" ? undefined : jwtVerifierFromEnv(Object.freeze({ ...frozen, AUTH_AUDIENCE: approval.audience })),
  });
}
