export const PACKAGE_NAME = "@clearseal/core";

export * from "./transport/index.ts";
export * from "./capability/fields.ts";
export * from "./pinning/canonical.ts";
export * from "./pinning/manifest.ts";
export * from "./pinning/gate.ts";
// CSR-WO-3004 item 4 (SYS-16): every name of the registry module but defaultCageFor, which only the registry calls.
export { ContainmentConstructionError, execToolsForbiddenFromEnv, loadPinnedRegistry, PinnedRegistry, type PinnedRegistryOptions, PinRefusedError, type PinRefusal, pinStrictFromEnv, PrimitiveConstructionError } from "./pinning/registry.ts";
export * from "./containment/domain.ts";
export * from "./containment/cage.ts";
export * from "./containment/harness.ts";
export { type Edition, NodeStartError, PreparedNode, type Settings, SettingsError, startNode, startNodeFromEnv, type StartNodeOptions } from "./node/start.ts";
export { captureSettings } from "./node/settings.ts";
export { runNode } from "./node/cli.ts";
export { type AuditRow, type Checkpoint, checkpointPayload, GENESIS, lineHash } from "./audit/chain.ts";
export { AuditConfigError, auditFromEnv, type AuditMode, DEFAULT_CHECKPOINT_ROWS, DEFAULT_CHECKPOINT_SECONDS, openAuditStore } from "./audit/config.ts";
export { type Digester, ephemeralDigester, keyedDigester } from "./audit/digest.ts";
export { type KeyEntry, parseAllowlist, publicKeyOf, type Signer, signerFromPem, verifyWith } from "./audit/signer.ts";
export { type AnchorSink, type AuditStore, FileAnchor, JsonLinesStore, MemoryAnchor } from "./audit/store.ts";
export { checkRateLimit, DEFAULT_RATE_LIMIT, RateLimitConfigError, rateLimitFromEnv, RateLimiter, type RateLimitSettings, type Take } from "./rate-limit/limiter.ts";
export { checkTripwire, DEFAULT_TRIPWIRE, MAX_TRIPWIRE_TIMESTAMPS, type OnBurst, Tripwire, TripwireConfigError, tripwireFromEnv, type TripwireSettings } from "./tripwire/tripwire.ts";
export { ApprovalBook, type Call as ApprovalCall, type CallRefusal as ApprovalCallRefusal, type Decision as ApprovalDecision, type DecisionRefusal as ApprovalDecisionRefusal, MAX_WRONG_CODES } from "./approval/book.ts";
export { ApprovalListenerError, type RunningApprovalListener, startApprovalListener } from "./approval/listener.ts";
export { MemoryNotifier, type Notification, type Notifier, NotifyError, shown, StderrNotifier, WebhookNotifier } from "./approval/notifier.ts";
export { visible } from "./approval/visible.ts";
export { humanOnly } from "./approval/policy.ts";
export { ApprovalService, type ApprovalServiceOptions, type GateOutcome, RETRY_HINT_SECONDS, testApprovalBackend } from "./approval/service.ts";
export { ApprovalConfigError, approvalFromEnv, type ApprovalSettings, DEFAULT_APPROVAL, MAX_WAIT_SECONDS, webhookUrlProblem } from "./approval/settings.ts";
export { type Finding as AuditFinding, type FindingKind as AuditFindingKind, verifyAudit, type VerifyReport } from "./audit/verify.ts";
// CSR-WO-2004: message provenance (class 5), as one namespace.
export * as provenance from "./provenance/index.ts";
