// The core owns node assembly (CSR-WO-1007 §1.1; northstar N1, N2). startNode is the only public
// path from an edition's definitions to a serving node: it reads the approved manifest file, builds
// the pin gate, the admission and the PinnedRegistry itself, and starts the transport. An edition
// hands it two values (its definitions and its configuration schema) and assembles nothing: the gate,
// the registry, the verifier, the validation pool and the transport are the core's (architecture §4
// *Core ↔ edition*).
//
// The operator names the manifest (CSR-WO-1007a §1.1): CLEARSEAL_MANIFEST, from the environment, is
// the only source of the manifest's path, and it is read into the settings snapshot before any edition
// module loads (CSR-WO-1007b; node/settings.ts, node/cli.ts). Nothing here reads `process.env`: every
// setting arrives in the snapshot, the edition's own variables included. The trust root for "what is approved" is the operator, never
// the edition being approved, so nothing an edition exports can choose it; a hostile edition's
// definitions fail to hash against the operator's manifest and are refused at start. The file is read
// once, and the SHA-256 in the manifest-loaded audit line is of the same bytes the gate parses.
//
// Configuration is data with a schema (architecture §3.1): the core's own settings (PIN_STRICT,
// EXEC_TOOLS_FORBIDDEN, AUTH_*, AUDIT_*, CLEARSEAL_REQUEST_STATE_KEY) are read by the snapshot, and the
// edition's variables from the snapshot's frozen copy of the environment, through its configSchema. The schema names the variables'
// prefix ("x-clearseal-env-prefix") and which of them carries each transport setting
// ("x-clearseal-setting": "host", "port" or "resource-url"). A value outside the schema, an unknown
// variable with the edition's prefix included, refuses start (N4).

import { createHash, timingSafeEqual } from "node:crypto";
import { lstatSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isatty } from "node:tty";
import type { Worker } from "node:worker_threads";
import process from "node:process";

import { resolveReal } from "../containment/cage.ts";
import { within } from "../containment/within.ts";
import { type Admission, PinGate } from "../pinning/gate.ts";
import { ManifestError, type PinnableTool } from "../pinning/manifest.ts";
import { lockDown } from "./lockdown.ts";
import { type ManifestFile, readManifestFile } from "./manifest-file.ts";
import { PinnedRegistry } from "../pinning/registry.ts";
import { DEFAULT_LIMITS } from "../transport/config.ts";
import { compileSchema } from "../transport/schema.ts";
import { ValidationPool } from "../transport/schema-pool.ts";
import { renderAuditLine, type RunningTransport, startTransport, writeSeamLine } from "../transport/server.ts";
import { openAuditStore } from "../audit/config.ts";
import type { AuditFields } from "../audit/store.ts";
import { captureSettings, NodeStartError, type Settings, SettingsError } from "./settings.ts";
import { ApprovalService } from "../approval/service.ts";
import { type Notifier, StderrNotifier, WebhookNotifier } from "../approval/notifier.ts";
import { GuardedWebhookNotifier } from "../approval/webhook-guard.ts";
import { DEFAULT_APPROVAL } from "../approval/settings.ts";
import { checkPolicyPinned, parseWindowPolicy, type WindowPolicy, WindowPolicyError, windowableTools } from "../ceiling/policy.ts";
import { PURPOSE_LABEL, WindowBook } from "../ceiling/windows.ts";
import { monotonicNowOwn } from "../containment/own.ts";
import { carriesSignature, coreLocation, DEVELOPMENT_SETTING, DEVELOPMENT_VALUE, keyWindowEndsSoon, RELEASE_WARNING_DAYS, type ReleaseHealth, ReleaseRefused, type VerifiedRelease } from "../release/start-check.ts";
import { resolved } from "../release/digest.ts";

export { NodeStartError, SettingsError, type Settings } from "./settings.ts";
export { type ManifestFile, manifestPathFault, readManifestFile } from "./manifest-file.ts";

/** What an edition hands the core: nothing else. Not the manifest: the operator names it. */
export interface Edition {
  /** The edition's tools, each admitted only if the operator's manifest pins it. */
  readonly definitions: readonly PinnableTool[];
  /** The edition's configuration schema (JSON Schema 2020-12), with the annotations above. */
  readonly configSchema: Readonly<Record<string, unknown>>;
}

/**
 * F4 (CSR-WO-3003 §5; node/RULES.md NODE-1): an edition whose definitions depend on its settings gives them as a
 * function of those settings. The core calls it once at start, with the edition's own variables after its schema
 * validated them, before the pin gate hashes anything; what it returns is frozen and is the only list the node reads.
 * So the pinned definition is the one the settings built, and a settings change that changes a definition is drift.
 */
export interface ConfiguredEdition {
  readonly definitions: (settings: EditionSettings) => readonly PinnableTool[];
  readonly configSchema: Readonly<Record<string, unknown>>;
}

/** The edition's own variables (its prefix), as the operator set them and its schema validated them: frozen, and
 *  never the core's (the core's settings stay the core's capture). A schema default is the edition's to apply. */
export type EditionSettings = Readonly<Record<string, string>>;

/** The two keys an edition passes. Any other key, a manifest path above all, refuses start. */
const EDITION_KEYS: readonly string[] = ["definitions", "configSchema"];

/** Environment-variable prefixes that are the core's own: an edition's schema may not claim them. The prefix of every
 *  variable the core reads or inspects (CSR-WO-3003: definitions(settings) receives the edition's variables, so a
 *  prefix the core shares would hand it the core's own; a test holds this list to the names in the core's source). */
export const CORE_PREFIXES: readonly string[] = ["CLEARSEAL_", "AUTH_", "PIN_", "EXEC_", "AUDIT_", "APPROVAL_", "JOURNAL_", "RATE_", "RELEASE_", "TRIPWIRE_", "NODE_", "LD_", "DYLD_", "OPENSSL_", "SYSTEMD_"];

export interface StartNodeOptions {
  /** The audit seam; observes every row when a store is configured, and replaces the stderr line when
   *  one is not. For the core's own tests: a node's entry passes none. */
  audit?: (event: string, fields: AuditFields) => void;
  /** The schema worker module for each spawn, for the core's own tests of the release re-check (RI-27): a node's
   *  entry passes none, and the worker beside the pool is used. */
  validationWorkerUrl?: () => URL;
  /** APR-40: whether standard error is an interactive terminal, for the core's own in-process tests, whose standard error
   *  is the test runner's pipe: a node's entry passes none, and the kernel's answer for fd 2 is used. */
  stderrIsTerminal?: () => boolean;
  /** SYS-23: the text of the node's /proc/self/cgroup, for the core's own in-process tests, which run in whatever unit
   *  holds the test runner: a node's entry passes none, and the kernel's file is read. */
  controlGroup?: () => string;
}

/** The identity every node reports: the core's, not the edition's, so an edition cannot claim one. */
const CORE_VERSION: unknown = (JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version?: unknown }).version;
const SERVER_INFO: Readonly<{ name: string; version: string }> = Object.freeze({
  name: "clearseal-node",
  version: typeof CORE_VERSION === "string" ? CORE_VERSION : "0.0.0",
});

const SETTINGS = ["host", "port", "resource-url"] as const;
type Setting = (typeof SETTINGS)[number];

/** The transport settings from the edition's variables, validated by its schema. */
export function readEditionConfig(schema: Readonly<Record<string, unknown>>, env: NodeJS.ProcessEnv): { host: string; port: number; resourceUrl: string } {
  const prefix = schema["x-clearseal-env-prefix"];
  if (typeof prefix !== "string" || !/^[A-Z][A-Z0-9]*_$/.test(prefix)) throw new NodeStartError('the configuration schema names its variables\' prefix in "x-clearseal-env-prefix" (upper case, ending in _)');
  if (CORE_PREFIXES.includes(prefix)) throw new NodeStartError(`the configuration prefix ${prefix} is the core's own: an edition's variables carry its own prefix`);
  const properties = schema["properties"];
  if (typeof properties !== "object" || properties === null || Array.isArray(properties)) throw new NodeStartError("the configuration schema has no properties");
  const roles = new Map<Setting, string>();
  for (const [name, def] of Object.entries(properties as Record<string, unknown>)) {
    if (!name.startsWith(prefix)) throw new NodeStartError(`the configuration variable ${name} does not carry the prefix ${prefix}`);
    const role = typeof def === "object" && def !== null ? (def as Record<string, unknown>)["x-clearseal-setting"] : undefined;
    if (role === undefined) continue;
    if (typeof role !== "string" || !(SETTINGS as readonly string[]).includes(role)) throw new NodeStartError(`${name}: "x-clearseal-setting" is one of ${SETTINGS.join(", ")}`);
    if (roles.has(role as Setting)) throw new NodeStartError(`two variables carry the ${role} setting`);
    roles.set(role as Setting, name);
  }
  const resourceVar = roles.get("resource-url");
  if (resourceVar === undefined) throw new NodeStartError("the configuration schema names no resource-url variable: a node does not start without its protected-resource URL");
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (k.startsWith(prefix) && v !== undefined && v !== "") vars[k] = v;
  const validate = compileSchema(schema);
  if (!validate(vars)) throw new NodeStartError(`the configuration does not match its schema: ${Object.keys(vars).sort().join(", ") || "(none set)"}`);
  /** The variable's value, else its schema's string default. */
  const value = (role: Setting): string | undefined => {
    const name = roles.get(role);
    if (name === undefined) return undefined;
    const def = (properties as Record<string, Record<string, unknown>>)[name]?.["default"];
    return vars[name] ?? (typeof def === "string" ? def : undefined);
  };
  const port = Number(value("port") ?? "0");
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new NodeStartError(`${roles.get("port") ?? "the port"} must be 0 to 65535`);
  return { host: value("host") ?? "127.0.0.1", port, resourceUrl: value("resource-url") ?? "" };
}

/** NODE-1: the edition's validated variables, as `definitions(settings)` receives them. Call after readEditionConfig
 *  validated the same schema and environment: this reads exactly the variables it validated, under a prefix that is
 *  none of the core's (CORE_PREFIXES). */
export function editionSettings(schema: Readonly<Record<string, unknown>>, env: NodeJS.ProcessEnv): EditionSettings {
  const prefix = schema["x-clearseal-env-prefix"] as string;
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (k.startsWith(prefix) && v !== undefined && v !== "") vars[k] = v;
  return Object.freeze(vars);
}

/** NODE-1: an edition with its definitions built, once: a static list as given, a function called with the settings.
 *  Either way the list is copied and frozen, so nothing the edition keeps can change what the gate hashed. */
export function builtEdition(edition: Edition | ConfiguredEdition, settings: EditionSettings): Edition {
  const given = edition.definitions;
  const definitions: unknown = typeof given === "function" ? given(settings) : given;
  if (!Array.isArray(definitions)) throw new NodeStartError("the edition's definitions(settings) returned no list of tools");
  return Object.freeze({ definitions: Object.freeze([...(definitions as readonly PinnableTool[])]), configSchema: edition.configSchema });
}

/**
 * CSR-WO-2003 (ceiling/RULES.md WIN-6): the window policy's bytes, read by the manifest's own reader, so
 * the same rules hold (absolute or `file:`, a regular file, no link anywhere on the path, one read from
 * one descriptor). Its refusals say "window policy" where the reader's say "manifest".
 */
export function readWindowPolicyFile(policyPath: string | URL): ManifestFile {
  try {
    return readManifestFile(policyPath);
  } catch (err) {
    if (!(err instanceof ManifestError)) throw err;
    throw new WindowPolicyError(`CLEARSEAL_WINDOW_POLICY: ${err.message.replaceAll("committed manifest", "window policy").replaceAll("manifest", "window policy")}`, { cause: err });
  }
}

/** A loaded window policy: where it was read, the SHA-256 of its bytes, and what they say. */
export interface LoadedWindowPolicy {
  readonly path: string;
  readonly sha256: string;
  readonly policy: Readonly<WindowPolicy>;
}

/**
 * A node prepared to start: the settings snapshot, the manifest read and parsed, the audit store open,
 * the audit seam ready. Everything here happens **before** the edition is imported (CSR-WO-1007b §1.1),
 * so no edition code can change a setting, a manifest or a store that has already been read.
 */
export class PreparedNode {
  readonly settings: Settings;
  /** The manifest's resolved path and the SHA-256 of the bytes the gate parsed. */
  readonly manifest: Readonly<{ path: string; sha256: string }>;
  readonly gate: PinGate;
  /** CSR-WO-2003: the window policy, when CLEARSEAL_WINDOW_POLICY names one; undefined: windows are off. */
  readonly windowPolicy: LoadedWindowPolicy | undefined;
  readonly audit: (event: string, fields: AuditFields) => void;
  readonly #store: ReturnType<typeof openAuditStore>;
  #running: RunningNode | undefined;
  #stopping = false;
  /** What the release check verified, for /health (RI-22); set once, by prepare. */
  readonly #release: ReleaseHealth;
  #recheck: (() => boolean) | undefined;
  #drifted = false;
  #workerUrl: (() => URL) | undefined;
  #stderrIsTerminal: () => boolean = () => isatty(2);
  #controlGroup: () => string = () => readFileSync("/proc/self/cgroup", "utf8");
  #spawnWorker: ((url: URL) => Worker) | undefined;

  private constructor(settings: Settings, manifest: Readonly<{ path: string; sha256: string }>, gate: PinGate, store: ReturnType<typeof openAuditStore>, audit: (event: string, fields: AuditFields) => void, release: ReleaseHealth) {
    this.settings = settings;
    this.#release = release;
    this.manifest = manifest;
    this.gate = gate;
    this.#store = store;
    this.audit = audit;
    // CSR-WO-2003 (ceiling/RULES.md WIN-6): the window policy, read once, after the manifest is loaded and
    // before any edition code is imported (prepare's caller imports the edition only after this returns).
    // A refusal here is inside prepare's guard, which closes the store.
    this.windowPolicy = settings.windowPolicy === undefined ? undefined : loadWindowPolicy(readWindowPolicyFile(settings.windowPolicy.path), settings.windowPolicy.sha256, gate, audit, settings);
  }

  /** The store, for the transport's argument digester; undefined in the seam-only development mode. */
  get store(): ReturnType<typeof openAuditStore> {
    return this.#store;
  }

  /** The test seam's worker module, when a test named one (StartNodeOptions.validationWorkerUrl). */
  get workerUrl(): (() => URL) | undefined {
    return this.#workerUrl;
  }

  /** APR-40: whether standard error is an interactive terminal (StartNodeOptions.stderrIsTerminal, else fd 2's own answer). */
  get stderrIsTerminal(): boolean {
    return this.#stderrIsTerminal();
  }

  /** SYS-23: the text of the node's own control-group file (StartNodeOptions.controlGroup, else /proc/self/cgroup). */
  controlGroup(): string {
    return this.#controlGroup();
  }

  /** The verified release's worker factory (RI-32); undefined under RELEASE_INTEGRITY=off. */
  get spawnWorker(): ((url: URL) => Worker) | undefined {
    return this.#spawnWorker;
  }

  /** What the release check verified, or that it was off: the health route's `release` (RI-22). */
  get release(): ReleaseHealth {
    return this.#release;
  }

  /**
   * RI-27: asked before a replacement schema worker re-reads its modules from disk. The tree's digest is recomputed
   * and compared with the verified one; a tree that drifted since start writes release-drift and stops the node, and
   * no worker is spawned. Under RELEASE_INTEGRITY=off there is nothing to compare, and the worker is replaced.
   */
  readonly releaseRecheck = (): boolean => {
    if (this.#recheck === undefined || this.#recheck()) return true;
    if (!this.#drifted && this.#release.integrity === "verified") this.audit("release-drift", { digest: this.#release.digest });
    this.#drifted = true;
    if (this.#running !== undefined && !this.#stopping) {
      this.#stopping = true;
      void this.#running.close();
    }
    return false;
  };

  /** Records the transport this node is serving on, so a failed audit row can close it. */
  hold(t: RunningTransport): RunningNode {
    // RI-27: a drift found while the node was starting (a worker replaced before the transport listened) stops it here.
    if (this.#drifted) {
      this.#stopping = true;
      // The transport only: the caller closes the store when start is refused (runNode, startNodeFromEnv).
      void t.close();
      throw new ReleaseRefused("digest-differs", "the tree changed while the node was starting: a schema worker's replacement found it no longer digests to the verified release (RI-27)");
    }
    // Closing the node closes the store after the transport: its last rows, then a final checkpoint.
    const close = async (): Promise<void> => {
      try {
        await t.close();
      } finally {
        await this.#store?.close();
      }
    };
    const running: RunningNode = Object.freeze({
      port: t.port,
      url: t.url,
      config: t.config,
      inFlight: () => t.inFlight(),
      ...(t.approvalUrl === undefined ? {} : { approvalUrl: t.approvalUrl }),
      stop: (graceMs?: number) => t.stop(graceMs),
      // SYS-19 (CSR-WO-3004 R2-5): the node's row naming the class first, then every call in flight stopped and answered
      // with its row, then the transport closed and the store flushed with its final checkpoint.
      lastResort: async (cls: LastResortClass): Promise<void> => {
        this.#stopping = true;
        try {
          this.audit("node-last-resort", { class: cls, inFlight: t.inFlight() });
        } finally {
          try {
            await t.stop();
          } finally {
            await close();
          }
        }
      },
      close,
    });
    this.#running = running;
    return running;
  }

  /** Closes the store; for a start that failed after prepare. */
  async close(): Promise<void> {
    await this.#store?.close();
  }

  /**
   * Reads the manifest the snapshot names, opens the audit store, and parses the manifest. The
   * manifest-loaded row is written only after the parse succeeds (CSR-WO-1007b §1.6); a manifest that
   * is read but refused writes manifest-refused with the same path and hash, and start is refused.
   */
  static prepare(settings: Settings, options: StartNodeOptions = {}, release?: VerifiedRelease, entry?: "install" | "workspace"): PreparedNode {
    // RI-20: a start the release check did not verify is an explicit RELEASE_INTEGRITY=off, never a default.
    if ((release === undefined) !== (settings.release.integrity === "off")) throw new NodeStartError(release === undefined ? `no release check ran, and RELEASE_INTEGRITY is not off: a release starts by clearseal-node, whose entry verifies it; a development tree sets RELEASE_INTEGRITY=off and ${DEVELOPMENT_SETTING}=${DEVELOPMENT_VALUE} (release/RULES.md RI-20, RI-47)` : "a verified release was handed to a node whose RELEASE_INTEGRITY is off");
    // RI-47 (F47): where the tree lies. The entry names the tree it checked; a start in this process is placed by the
    // core's own location, and an installed core starts only by its entry, which holds it to its bundle (RI-43).
    const tree = entry ?? coreLocation(resolved(fileURLToPath(new URL("../../", import.meta.url))));
    if (release === undefined && entry === undefined && tree === "install") throw new NodeStartError("an installed core starts only by its entry (clearseal-node), which holds the tree to its bundle, the release check on or off (release/RULES.md RI-43, RI-47)");
    // RI-18: a verified release hands over the manifest's bytes the check read; the gate parses those.
    const file = release?.manifest ?? readManifestFile(settings.manifestPath);
    // RI-47: a manifest whose build block carries a signature is a release's, which starts verified, never in
    // development mode.
    if (release === undefined && carriesSignature(file.bytes)) throw new SettingsError(`CLEARSEAL_MANIFEST (${file.path}) carries a signed build block: it is a release's manifest, and a release starts with the check on, never in development mode (release/RULES.md RI-47)`);
    const sha256 = createHash("sha256").update(file.bytes).digest("hex");
    // The log and the anchor are never the manifest (nor the key files: the store checks those).
    const manifestStat = statSync(file.path, { bigint: true });
    const store = openAuditStore(settings.audit, undefined, [{ setting: "CLEARSEAL_MANIFEST", identity: `${String(manifestStat.dev)}:${String(manifestStat.ino)}` }]);
    const stderr = (event: string, fields: AuditFields): void => {
      writeSeamLine(renderAuditLine(event, fields));
    };
    const prepared = { value: undefined as PreparedNode | undefined };
    // With a store, every row goes to it, and options.audit (the core's tests) observes. Without one
    // (seam-only), options.audit replaces the stderr line, as before -2002. A row that cannot be written
    // stops the node: before start it refuses start; after, the transport is closed, so the node never
    // serves unrecorded (N4).
    const audit = (event: string, fields: AuditFields): void => {
      if (store === undefined) {
        (options.audit ?? stderr)(event, fields);
        return;
      }
      try {
        store.append(event, fields);
      } catch (err) {
        stderr("audit-store-failed", { event, reason: err instanceof Error ? err.name : "error" });
        const self = prepared.value;
        if (self === undefined || self.#running === undefined) throw err;
        if (!self.#stopping) {
          self.#stopping = true;
          void self.#running.close();
        }
        return;
      }
      options.audit?.(event, fields);
    };
    try {
      if (settings.audit.mode === "seam-only") audit("audit-unanchored", { mode: "seam-only" });
      let gate: PinGate;
      try {
        gate = PinGate.load(file.bytes.toString("utf8"));
      } catch (err) {
        // Read, hashed, and refused: the operator sees which file was rejected, and its hash.
        audit("manifest-refused", { path: file.path, sha256, reason: err instanceof Error ? err.name : "error" });
        throw err;
      }
      audit("manifest-loaded", { path: file.path, sha256 });
      // RI-21: after the gate has recomputed manifest_hash over the verified bytes, never before.
      const health = releaseStarted(release, settings, audit, file.path, { tree, start: entry === undefined ? "in-process" : "entry", anchor: () => store?.checkpoint() });
      const node = new PreparedNode(settings, Object.freeze({ path: file.path, sha256 }), gate, store, audit, health);
      node.#recheck = release === undefined ? undefined : (): boolean => release.recheck();
      node.#workerUrl = options.validationWorkerUrl;
      if (options.stderrIsTerminal !== undefined) node.#stderrIsTerminal = options.stderrIsTerminal;
      if (options.controlGroup !== undefined) node.#controlGroup = options.controlGroup;
      node.#spawnWorker = release === undefined ? undefined : (url: URL): Worker => release.spawnWorker(url);
      prepared.value = node;
      return node;
    } catch (err) {
      void store?.close();
      throw err;
    }
  }
}

/** A file the operator names that lies inside the tree the check judges (RI-23), refused by name. */
function insideRootRefusal(f: { setting: string; path: string }): ReleaseRefused {
  return new ReleaseRefused("file-inside-root", `${f.setting} (${f.path}) lies inside the distribution root: every file the operator names is kept outside the tree the release check judges (RI-23)`);
}

/**
 * RI-21, RI-25, RI-26: the start's release row. A verified tree writes release-verified with its digest, commit, kid
 * and the key window's end, and release-key-expiring when that end is RELEASE_WARNING_DAYS away or less; a key set that
 * shares a kid or a key with the audit signing key refuses start first. Development mode (RI-47) writes
 * development-mode, naming where the tree lies and how it was started, has a checkpoint sign it at once, and warns on
 * stderr in one line, at every start, before the first call.
 */
function releaseStarted(release: VerifiedRelease | undefined, settings: Settings, audit: (event: string, fields: AuditFields) => void, manifestPath: string, mode: { readonly tree: "install" | "workspace" | "other"; readonly start: "entry" | "in-process"; readonly anchor: () => void }, now: number = Date.now()): ReleaseHealth {
  if (release === undefined) {
    audit("development-mode", { tree: mode.tree, start: mode.start });
    // AU-12: rows after the last checkpoint can be cut unnoticed; this one is signed before the node serves.
    mode.anchor();
    writeSeamLine(`clearseal-node: DEVELOPMENT MODE: the release check is off (RELEASE_INTEGRITY=off, ${DEVELOPMENT_SETTING}=${DEVELOPMENT_VALUE}); nothing verified this tree, which is never a release (release/RULES.md RI-47)`);
    return Object.freeze({ integrity: "off" });
  }
  // RI-25: the release key set and the audit signing key are kept apart, by kid and by key.
  if (settings.audit.mode === "store") {
    const signer = settings.audit.signer;
    if (release.keys.some((k) => k.kid === signer.kid || (signer.publicKey !== undefined && k.key === signer.publicKey))) {
      audit("release-refused", { reason: "keys-shared" });
      throw new ReleaseRefused("keys-shared", "the release key set holds the audit signing key's kid or key: release and audit keys are kept apart (RI-25)");
    }
  }
  // RI-23: every other file the operator names, refused with the durable row (D1); the store's own files were located by
  // the entry before the snapshot read them.
  const policy = settings.windowPolicy?.path;
  for (const f of operatorFiles(settings, manifestPath, policy instanceof URL ? fileURLToPath(policy) : policy)) {
    if (release.contains(f.path)) {
      audit("release-refused", { reason: "file-inside-root" });
      throw insideRootRefusal(f);
    }
  }
  audit("release-verified", { digest: release.digest, commit: release.commit, kid: release.kid, keyValidTo: release.keyValidTo });
  if (keyWindowEndsSoon(release.keyValidTo, now)) {
    const days = Math.max(0, Math.floor((Date.parse(release.keyValidTo) - now) / 86_400_000));
    audit("release-key-expiring", { kid: release.kid, keyValidTo: release.keyValidTo, days });
    console.error(`clearseal-node: the release signing key's window ends ${release.keyValidTo}, ${String(days)} day(s) from now (within ${String(RELEASE_WARNING_DAYS)}): re-sign under a key enrolled past it before then, or the node refuses to start after it`);
  }
  return Object.freeze({ integrity: "verified", digest: release.digest, commit: release.commit, keyValidTo: release.keyValidTo });
}

/**
 * WIN-6…WIN-8, when the policy is read: its digest compared with the pinned one, then parsed, checked
 * against the manifest's names, and audited. The bytes hashed are the bytes parsed: one buffer, read once.
 * The window-policy-loaded row is written only after every check passes; a policy read and refused writes
 * window-policy-refused with the path, both digests and the reason, and start is refused.
 */
function loadWindowPolicy(file: ManifestFile, expected: string, gate: PinGate, audit: (event: string, fields: AuditFields) => void, settings: Settings): LoadedWindowPolicy {
  const sha256 = createHash("sha256").update(file.bytes).digest("hex");
  // WIN-6 (CSR-WO-2003a, red-team M1): pinned means compared. A mismatch is refused before a byte of the
  // file is parsed, so nothing in it can shape the refusal. The hex text is compared as text, so the check
  // stands without the settings' form check: a digest in another case or with anything added is a mismatch.
  if (expected.length !== sha256.length || !timingSafeEqual(Buffer.from(sha256, "latin1"), Buffer.from(expected, "latin1"))) {
    audit("window-policy-refused", { path: file.path, sha256, expected, reason: "digest-mismatch" });
    throw new WindowPolicyError(`CLEARSEAL_WINDOW_POLICY's bytes have SHA-256 ${sha256}, not the pinned CLEARSEAL_WINDOW_POLICY_SHA256: a policy changed without its digest refuses start`);
  }
  let policy: Readonly<WindowPolicy>;
  try {
    // The policy is never the manifest, the audit log or its anchor: one file, one role.
    const identity = (path: string | undefined): string => {
      // A journal anchor (AU-28) is no file: nothing for the policy to be.
      if (path === undefined) return "";
      const st = statSync(path, { bigint: true });
      return `${String(st.dev)}:${String(st.ino)}`;
    };
    const mine = identity(file.path);
    const others = [settings.manifestPath instanceof URL ? fileURLToPath(settings.manifestPath) : settings.manifestPath, ...(settings.audit.mode === "store" ? [settings.audit.log, settings.audit.anchor] : [])];
    if (others.some((p) => identity(p) === mine)) throw new WindowPolicyError("CLEARSEAL_WINDOW_POLICY names the manifest, the audit log or its anchor: the window policy is a file of its own");
    policy = parseWindowPolicy(file.bytes.toString("utf8"));
    checkPolicyPinned(policy, gate.pinnedNames());
  } catch (err) {
    audit("window-policy-refused", { path: file.path, sha256, expected, reason: err instanceof Error ? err.name : "error" });
    throw err;
  }
  audit("window-policy-loaded", { path: file.path, sha256 });
  return Object.freeze({ path: file.path, sha256, policy });
}

/**
 * WIN-8, at start: the window book over the tools the policy lists, each admitted and window-eligible from
 * the gate's frozen, hashed snapshot of its tag (never the edition's own definition object).
 */
function windowBookFor(prepared: PreparedNode, loaded: LoadedWindowPolicy, definitions: Edition["definitions"], clock: () => number): WindowBook {
  let windowable: ReadonlySet<string>;
  try {
    windowable = windowableTools(loaded.policy, prepared.gate.admit(definitions).admitted);
  } catch (err) {
    prepared.audit("window-policy-refused", { path: loaded.path, sha256: loaded.sha256, expected: loaded.sha256, reason: err instanceof Error ? err.name : "error" });
    throw err;
  }
  const { approval } = prepared.settings;
  // WIN-20 (CSR-WO-2018 §1.3): the purpose is digested under the store's own digest key, like every keyed field.
  const digester = prepared.store?.digester;
  return new WindowBook({ policy: loaded.policy, policySha256: loaded.sha256, windowable, requestTtlMs: approval.requestTtlSeconds * 1000, proposalTtlMs: prepared.settings.windowProposalTtlSeconds * 1000, humanApprover: approval.humanApprover, clock, onEvent: prepared.audit, ...(digester === undefined ? {} : { purposeDigest: (purpose: string) => digester.value(PURPOSE_LABEL, purpose) }) });
}

/** The real path of an operator's file, through every link: its own when it exists, else its directory's with its
 *  name (a log or an anchor not yet created lives in an existing directory, AU-21). */
function realFile(path: string): string {
  const abs = resolve(path);
  try {
    return realpathSync.native(abs);
  } catch {
    // Not there yet: its directory decides where it will be.
  }
  try {
    return join(realpathSync.native(dirname(abs)), basename(abs));
  } catch {
    return abs;
  }
}

/** Every file the node reads as configuration or keeps as its own state, by the setting that names it (CSR-WO-2017
 *  §1.3; release/RULES.md RI-23). */
function operatorFiles(settings: Settings, manifestPath: string, windowPolicyPath: string | undefined): { setting: string; path: string }[] {
  const files: { setting: string; path: string }[] = [{ setting: "CLEARSEAL_MANIFEST", path: manifestPath }];
  if (windowPolicyPath !== undefined) files.push({ setting: "CLEARSEAL_WINDOW_POLICY", path: windowPolicyPath });
  if (settings.audit.mode === "store") files.push({ setting: "AUDIT_LOG", path: settings.audit.log }, ...(settings.audit.anchor === undefined ? [] : [{ setting: "AUDIT_ANCHOR", path: settings.audit.anchor }]));
  for (const setting of ["AUDIT_DIGEST_KEY_FILE", "AUDIT_SIGNING_KEY_FILE", "AUTH_JWKS_CA_FILE"]) {
    const value = settings.env[setting];
    if (value !== undefined && value !== "") files.push({ setting, path: value });
  }
  return files;
}

/**
 * CSR-WO-2017 §1.3: no file the node reads as configuration or writes as its own state is inside a served tool's
 * containment root, or a tool's own reach (through its cage) could read a key, rewrite the log, or swap a policy.
 * Both sides are resolved through links: a root by the cage's own resolution, a file by its real path. Checked
 * after admission and before anything binds; a refusal names the setting, the file and the root.
 */
function refuseOperatorFilesInRoots(prepared: PreparedNode, admission: Admission): void {
  const files = operatorFiles(prepared.settings, prepared.manifest.path, prepared.windowPolicy?.path);
  const served = [...admission.admitted, ...admission.resources, ...admission.templates, ...admission.prompts];
  const roots = served.flatMap((entry) => (entry.capability.containment_domain ?? []).filter((d) => d.startsWith("fs:")).map((d) => ({ name: entry.name, root: d.slice(3) })));
  if (roots.length === 0) return;
  for (const file of files) {
    const real = realFile(file.path);
    for (const { name, root } of roots) {
      if (within(real, resolveReal(root))) throw new NodeStartError(`${file.setting} (${file.path}${real === resolve(file.path) ? "" : `, really ${real}`}) is inside ${JSON.stringify(name)}'s containment root ${root}: a file the node reads as configuration or keeps as its own state is never where a tool can reach it`);
    }
  }
}

/** SYS-23: the units a process runs inside, from its control-group file: every component of each path that is a
 *  `.service` unit's name. The deepest holds its standard streams; those above it are refused as well. systemd escapes
 *  a component that starts with `_` or `.`, or with a controller's name and a dot (`io.x.service`), by one leading `_`,
 *  and escapes every name that starts with `_`: one leading `_` is that escape, and is removed. */
export function ownUnits(cgroup: string): string[] {
  const units: string[] = [];
  for (const line of cgroup.split("\n")) {
    const path = line.slice(line.indexOf(":", line.indexOf(":") + 1) + 1);
    for (const escaped of path.split("/")) {
      const part = escaped.startsWith("_") ? escaped.slice(1) : escaped;
      if (part.endsWith(".service") && !units.includes(part)) units.push(part);
    }
  }
  return units;
}

/**
 * SYS-23 (CSR-WO-3000 R1-1): a node refuses to start when a pinned `svc:` unit is one it runs inside. That unit's journal
 * holds what the node writes to its standard streams, and a tool reading it would hand that to a caller. Resolved from the
 * kernel's record of the node's own control group, never from a spelling. The pinned side is compared by name: an alias
 * of the node's unit pinned under another name is not refused here, and the binding's alias check (SYS-8) runs for
 * `show` and `restart`, not `journal` (a stated limit; APR-40 closes the flow alone). Off Linux there is no such file.
 */
function refuseOwnUnit(prepared: PreparedNode, admission: Admission): void {
  const served = [...admission.admitted, ...admission.resources, ...admission.templates, ...admission.prompts];
  const pinned = served.flatMap((entry) => (entry.capability.containment_domain ?? []).filter((d) => d.startsWith("svc:")).map((d) => ({ name: entry.name, unit: d.slice(4) })));
  if (pinned.length === 0) return;
  let cgroup: string;
  try {
    cgroup = prepared.controlGroup();
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === "ENOENT") return;
    throw new NodeStartError(`the node's own control group (/proc/self/cgroup) cannot be read, so whether a pinned svc: unit is the node's own cannot be told (SYS-23): ${err instanceof Error ? err.message : String(err)}`);
  }
  const own = ownUnits(cgroup);
  for (const { name, unit } of pinned) {
    if (own.includes(unit)) throw new NodeStartError(`${JSON.stringify(name)} pins svc:${unit}, a unit this node runs inside: its journal holds what the node writes, approval links and codes among it, and a tool would hand that to a caller (SYS-23). Remove it from the edition's unit list`);
  }
}

/**
 * APR-41 (CSR-WO-3000 R2-3): with the listener backend, the stderr notifier is refused wherever any served entry pins an
 * `svc:` unit. A node whose tools read or restart services may serve the journal its own standard error lands in, and
 * neither APR-40 (a terminal can be recorded) nor SYS-23 (a private cgroup namespace or an alias blinds it) settles that
 * alone; this needs neither the terminal nor the control group. Checked after SYS-23, before the registry is built.
 */
function refuseStderrBesideServices(settings: Settings, admission: Admission): void {
  if (settings.approval.backend !== "listener" || settings.approval.notifier !== "stderr") return;
  const served = [...admission.admitted, ...admission.resources, ...admission.templates, ...admission.prompts];
  const naming = (pins: (d: string) => boolean): string[] => served.filter((entry) => (entry.capability.containment_domain ?? []).some(pins)).map((entry) => `"${entry.name}"`);
  const units = naming((d) => d.startsWith("svc:"));
  if (units.length > 0) throw new NodeStartError(`APPROVAL_NOTIFIER=stderr writes each approval link and code to standard error, and ${units.join(", ")} pin an svc: unit, whose journal may hold it (APR-41): set APPROVAL_NOTIFIER=webhook and APPROVAL_WEBHOOK_URL`);
  // CSR-WO-3006 I1: an fs: root over the journal's own files reads the same standard error.
  const roots = naming((d) => d.startsWith("fs:") && coversJournal(d.slice(3)));
  if (roots.length > 0) throw new NodeStartError(`APPROVAL_NOTIFIER=stderr writes each approval link and code to standard error, and ${roots.join(", ")} pin an fs: root over the journal's files (${JOURNAL_DIRS.join(", ")}), which may hold it (APR-41): set APPROVAL_NOTIFIER=webhook and APPROVAL_WEBHOOK_URL`);
}

/** Where systemd-journald keeps the journal: persistent, then volatile (APR-41). */
const JOURNAL_DIRS = ["/var/log/journal", "/run/log/journal"];

/** APR-41 (CSR-WO-3006 I1): whether a root is one of the journal's directories, lies above one or below one, by its
 *  spelling, its real path, or where a link it ends in names (each journal directory's too). Linux only: journald is
 *  Linux's. `journals` is the journal's directories, given by a test. */
export function coversJournal(root: string, journals: readonly string[] = JOURNAL_DIRS): boolean {
  if (process.platform !== "linux") return false;
  const named = journals.flatMap((j) => namesOf(j));
  return namesOf(root).some((r) => named.some((j) => within(j, r) || within(r, j)));
}

/** APR-41: the paths a path names or may come to name. Its spelling; its real path by the cage's own resolver (CNT-12's),
 *  so a path through a link to a directory not there yet is judged by where it leads, as the cage bounds it; and, since
 *  CSR-WO-3006 R1, where its last part is a link, what that link names (read, and resolved against the link's own
 *  directory), whether or not that exists: `resolveReal` stops at a link whose target is absent, so a journal
 *  directory that is such a link would otherwise be judged at the link alone, and a root over its target, which journald
 *  may make later, would start. A chain of links is followed to 40, the kernel's own limit. */
function namesOf(path: string, hops = 0): string[] {
  const out = [path, resolveReal(path)];
  if (hops >= 40) return out;
  // The spelling and the real path name one link when only its directory's spelling differs: followed once.
  const targets = new Set<string>();
  for (const at of new Set(out)) {
    try {
      if (lstatSync(at).isSymbolicLink()) targets.add(resolve(resolveReal(dirname(at)), readlinkSync(at)));
    } catch {
      // Not there, or not readable: its spelling and real path are what it names.
    }
  }
  for (const target of targets) out.push(...namesOf(target, hops + 1));
  return out;
}

/**
 * Starts a node for an edition, from a prepared node: the edition's two values, the snapshot's
 * settings, the manifest already read and parsed. Refuses to start (throws) on a configuration outside
 * the edition's schema, or a drifted, unpinned or removed tool under the strict default.
 */
export async function startNode(edition: Edition | ConfiguredEdition, prepared: PreparedNode): Promise<RunningNode> {
  // NODE-3: the process is locked down before any of the edition's values is read (the entry did it before the edition's
  // import; a caller that started here is locked now), and refused otherwise.
  await lockDown();
  if (typeof edition !== "object" || edition === null || !(Array.isArray(edition.definitions) || typeof edition.definitions === "function") || typeof edition.configSchema !== "object" || edition.configSchema === null) {
    throw new NodeStartError("startNode takes an edition's definitions and configSchema");
  }
  const extra = Reflect.ownKeys(edition).filter((k) => typeof k !== "string" || !EDITION_KEYS.includes(k));
  if (extra.length > 0) throw new NodeStartError(`startNode takes an edition's definitions and configSchema, nothing else (not ${extra.map(String).join(", ")}): the operator names the manifest in CLEARSEAL_MANIFEST`);
  const { settings } = prepared;
  // The edition's own variables, from the snapshot's frozen copy: never from process.env (§1.2).
  const config = readEditionConfig(edition.configSchema, settings.env);
  const limits = DEFAULT_LIMITS;
  const pool = new ValidationPool({ workers: limits.validationWorkers, timeoutMs: limits.validationTimeoutMs, maxInFlight: limits.maxInFlight, onEvent: prepared.audit, beforeReplace: prepared.releaseRecheck, ...(prepared.workerUrl === undefined ? {} : { workerUrl: prepared.workerUrl }), ...(prepared.spawnWorker === undefined ? {} : { workerFactory: prepared.spawnWorker }) });
  // CSR-WO-2001: the approval backend, when the operator configured one in the snapshot. Without it the
  // registry refuses every elevated tool, exactly as before (APR-14).
  let approval: ApprovalService | undefined;
  // NODE-1 (F4): the definitions, built once from the validated settings, before the gate hashes them. Every later
  // read below (the window book, the admission) reads this one frozen list.
  try {
    edition = builtEdition(edition, editionSettings(edition.configSchema, settings.env));
  } catch (err) {
    await pool.close();
    throw err;
  }
  if (settings.approval.backend === "listener") {
    // APR-40 (CSR-WO-3000 R1-1): the stderr notifier writes each link and code to standard error, which only a live
    // terminal keeps from being read back: a journal, a file or a pipe can be, a node's own read tools among others.
    if (settings.approval.notifier === "stderr" && !prepared.stderrIsTerminal) {
      await pool.close();
      throw new NodeStartError("APPROVAL_NOTIFIER=stderr writes each approval link and code to standard error, which is not an interactive terminal here: a journal, a file or a pipe can be read back, by a tool among others (APR-40). Set APPROVAL_NOTIFIER=webhook and APPROVAL_WEBHOOK_URL");
    }
    // CSR-WO-2003 §1.6.1 (APR-30): the webhook is reached only past the address guard, unless the operator allows.
    const webhook = settings.approval.notifier !== "webhook" ? undefined : settings.webhookAllowPrivate ? new WebhookNotifier(settings.approval.webhookUrl) : new GuardedWebhookNotifier(settings.approval.webhookUrl);
    const notifier: Notifier = webhook ?? new StderrNotifier();
    const clock = monotonicNowOwn;
    let windows: WindowBook | undefined;
    try {
      windows = prepared.windowPolicy === undefined ? undefined : windowBookFor(prepared, prepared.windowPolicy, edition.definitions, clock);
    } catch (err) {
      await pool.close();
      throw err;
    }
    // L8 (CSR-WO-2012): with the human approver's name left at its default, every link decision is
    // recorded under that one fixed name; the operator is told once, at start.
    if (settings.approval.humanApprover === DEFAULT_APPROVAL.humanApprover) prepared.audit("approval-approver-default", { approver: settings.approval.humanApprover });
    approval = new ApprovalService({ settings: settings.approval, notifier, clock, audit: prepared.audit, listens: true, ...(settings.approvalVerifier === undefined ? {} : { delegatedVerifier: settings.approvalVerifier }), ...(windows === undefined ? {} : { windows }) });
  }
  let registry: PinnedRegistry;
  try {
    const admission = prepared.gate.admit(edition.definitions);
    refuseOperatorFilesInRoots(prepared, admission);
    refuseOwnUnit(prepared, admission);
    refuseStderrBesideServices(settings, admission);
    registry = new PinnedRegistry(admission, { compile: pool.compile, limits, strict: settings.pinStrict, execToolsForbidden: settings.execToolsForbidden, approvalBackend: approval === undefined ? "none" : "configured", delegateContained: settings.approval.delegateContained });
  } catch (err) {
    await pool.close();
    throw err;
  }
  // APR-6 (CSR-WO-2001b): one row per tool the operator lets a delegate decide despite Rule-of-Two.
  for (const d of registry.delegatedContained) prepared.audit("approval-delegation-contained", { tool: d.name, hash: d.hash, domain: d.domain.join(",") });
  // belt-and-suspenders: WIN-8, a second time from the registry's own record: every windowable tool is served,
  // needs approval, and not a human-only one. The two admissions hash the same pinned tags, but an edition's
  // definitions are read twice, and a getter can answer differently (node.test.ts); this refuses if they do.
  for (const name of prepared.windowPolicy?.policy.tools ?? []) {
    const served = registry.get(name);
    if (served?.approval === undefined || served.approval.humanOnly) {
      await pool.close();
      throw new WindowPolicyError(`the window policy lists ${JSON.stringify(name)}, which the registry does not serve as an elevated tool below the ceiling`);
    }
  }
  const key = settings.requestStateKey;
  return prepared.hold(
    await startTransport({
      registry,
      serverInfo: SERVER_INFO,
      config: { host: config.host, port: config.port, resourceUrl: config.resourceUrl },
      validationPool: pool,
      verifier: settings.verifier,
      ...(key === undefined ? {} : { requestStateKey: key }),
      audit: prepared.audit,
      ...(prepared.store === undefined ? {} : { argumentDigest: prepared.store.digester.args }),
      // The snapshot's settings for the two CSR-WO-2007 controls, never a later read.
      rateLimit: settings.rateLimit,
      tripwire: settings.tripwire,
      ...(approval === undefined ? {} : { approval }),
      release: prepared.release,
    }),
  );
}

/**
 * Captures the settings, prepares the node and starts it, in that order, for a caller that already
 * holds the edition's values: the core's own tests. A deployed node uses the entry (node/cli.ts), which
 * takes the snapshot before it imports the edition — the ordering this function cannot prove.
 */
export async function startNodeFromEnv(edition: Edition | ConfiguredEdition, env: NodeJS.ProcessEnv = process.env, options: StartNodeOptions = {}): Promise<RunningNode> {
  const prepared = PreparedNode.prepare(captureSettings(env), options);
  try {
    return await startNode(edition, prepared);
  } catch (err) {
    await prepared.close();
    throw err;
  }
}

/** SYS-19 (CSR-WO-3004 R2-5): what reached the process with no handler of its own. */
export type LastResortClass = "uncaught-exception" | "unhandled-rejection";

/** A running node, with its last resort. */
export interface RunningNode extends RunningTransport {
  /** For an uncaught exception or an unhandled rejection: the node's row naming the class, every call in flight stopped
   *  and answered with its own row, the transport closed, the store flushed and checkpointed. The caller then exits. */
  lastResort(cls: LastResortClass): Promise<void>;
}
