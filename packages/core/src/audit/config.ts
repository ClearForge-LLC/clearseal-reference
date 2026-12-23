// The audit configuration (CSR-WO-2002 §1.5; audit/RULES.md AU-21, AU-22). The operator names the
// store; a node without it does not start. The one exception is AUDIT_STORE=seam-only, for
// development: today's stderr line, and a loud audit-unanchored row first.

import { closeSync, readFileSync } from "node:fs";
import process from "node:process";

import { type Digester, ephemeralDigester, KID, keyedDigester } from "./digest.ts";
import { AuditConfigError, fileIdentity, openOperatorFile } from "./files.ts";
import { type Signer, signerFromPem } from "./signer.ts";
import { blockingStdoutRefusal, JournalAnchor, journalStreamRefusal, MirroredStore } from "./journal.ts";
import { type AnchorSink, type AuditStore, FileAnchor, JsonLinesStore } from "./store.ts";

export { AuditConfigError };

export type AuditMode =
  | { readonly mode: "seam-only" }
  | {
      readonly mode: "store";
      readonly log: string;
      /** AU-28: the anchor file (AUDIT_ANCHOR); undefined when AUDIT_ANCHOR_SINK is stdout-journal. */
      readonly anchor: string | undefined;
      /** AU-29: each row mirrored to standard output, best effort; stdout-journal only. */
      readonly mirror: boolean;
      readonly digester: Digester;
      readonly signer: Signer;
      readonly checkpointRows: number;
      readonly checkpointMs: number;
      /** The key files, by identity: the log and the anchor may be neither. */
      readonly keyFiles: readonly { readonly setting: string; readonly identity: string }[];
    };

/** The defaults, stated: 100 rows or 5 minutes bound the window a truncation can remove unseen. */
export const DEFAULT_CHECKPOINT_ROWS = 100;
export const DEFAULT_CHECKPOINT_SECONDS = 300;

/** Reads a key file: the same file checks as the manifest (AU-21). Returns its text and identity. */
function readKeyFile(setting: string, path: string): { text: string; identity: string } {
  const fd = openOperatorFile(setting, path, false);
  try {
    return { text: readFileSync(fd, "utf8"), identity: fileIdentity(fd) };
  } finally {
    closeSync(fd);
  }
}

const AUDIT_STORE_SETTINGS = ["AUDIT_LOG", "AUDIT_ANCHOR", "AUDIT_DIGEST_KEY_FILE", "AUDIT_DIGEST_KEY_ID", "AUDIT_SIGNING_KEY_FILE", "AUDIT_SIGNING_KEY_ID"];
/** CSR-WO-3003 §2: the journal anchor's settings, which configure a store as much as the six above. */
const JOURNAL_SETTINGS = ["AUDIT_ANCHOR_SINK", "AUDIT_JOURNAL_MIRROR"];

/**
 * AU-28, AU-29: the anchor sink and the mirror, read before any edition loads (settings are the core's capture).
 * Under stdout-journal, AUDIT_ANCHOR is refused rather than ignored, standard output must be the journal stream the
 * service manager connected, and the mirror is on or off; the mirror is refused under a file anchor, whose standard
 * output nothing reads as evidence.
 */
function anchorSinkFrom(env: NodeJS.ProcessEnv): { sink: "file" | "stdout-journal"; mirror: boolean } {
  const sink = env["AUDIT_ANCHOR_SINK"] ?? "";
  const mirror = env["AUDIT_JOURNAL_MIRROR"] ?? "";
  if (sink !== "" && sink !== "file" && sink !== "stdout-journal") throw new AuditConfigError(`AUDIT_ANCHOR_SINK is "file" (the default) or "stdout-journal", not ${JSON.stringify(sink)}`);
  if (mirror !== "" && mirror !== "on" && mirror !== "off") throw new AuditConfigError(`AUDIT_JOURNAL_MIRROR is "on" or "off", not ${JSON.stringify(mirror)}`);
  if (sink !== "stdout-journal") {
    if (mirror !== "") throw new AuditConfigError("AUDIT_JOURNAL_MIRROR is set without AUDIT_ANCHOR_SINK=stdout-journal: the mirror writes to the journal the anchor uses, and there is none");
    return { sink: "file", mirror: false };
  }
  if ((env["AUDIT_ANCHOR"] ?? "") !== "") throw new AuditConfigError("AUDIT_ANCHOR is set with AUDIT_ANCHOR_SINK=stdout-journal: choose one anchor; a configured file is never silently ignored");
  // R1: the journal anchor is Linux's. Elsewhere there is no systemd journal, and no /proc to show a write to
  // standard output bounded (blockingStdoutRefusal), so the setting refuses rather than anchor unbounded.
  if (process.platform !== "linux") throw new AuditConfigError(`AUDIT_ANCHOR_SINK=stdout-journal is for Linux, where systemd's journal is; this is ${process.platform}`);
  const refusal = journalStreamRefusal(env["JOURNAL_STREAM"]) ?? blockingStdoutRefusal();
  if (refusal !== undefined) throw new AuditConfigError(`AUDIT_ANCHOR_SINK=stdout-journal: ${refusal}`);
  return { sink: "stdout-journal", mirror: mirror === "on" };
}

function boundedInt(env: NodeJS.ProcessEnv, name: string, fallback: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  if (!/^[1-9][0-9]{0,5}$/.test(raw) || Number(raw) > max) throw new AuditConfigError(`${name} must be an integer from 1 to ${String(max)}`);
  return Number(raw);
}

/** The audit configuration from the environment. Every missing or invalid setting refuses start,
 *  naming it; files are opened and checked here, so a node never starts on a store it cannot use. */
export function auditFromEnv(env: NodeJS.ProcessEnv): AuditMode {
  const store = env["AUDIT_STORE"];
  if (store === "seam-only") {
    // Development only, and never by accident: a node with a store configured runs it.
    const set = [...AUDIT_STORE_SETTINGS, ...JOURNAL_SETTINGS].filter((k) => env[k] !== undefined && env[k] !== "");
    if (set.length > 0) throw new AuditConfigError(`AUDIT_STORE=seam-only while the store is configured (${set.join(", ")}): choose one; a configured store is never silently ignored`);
    return { mode: "seam-only" };
  }
  if (store !== undefined && store !== "" && store !== "jsonl") throw new AuditConfigError(`AUDIT_STORE is "jsonl" (the default) or "seam-only" (development), not ${JSON.stringify(store)}`);
  const anchoring = anchorSinkFrom(env);
  const required = anchoring.sink === "file" ? AUDIT_STORE_SETTINGS : AUDIT_STORE_SETTINGS.filter((k) => k !== "AUDIT_ANCHOR");
  const missing = required.filter((k) => env[k] === undefined || env[k] === "");
  if (missing.length > 0) throw new AuditConfigError(`the audit store is not configured (${missing.join(", ")} missing): a node records every refusal and call, or does not start; AUDIT_STORE=seam-only is for development only`);
  const get = (k: string): string => env[k] as string;
  for (const k of ["AUDIT_DIGEST_KEY_ID", "AUDIT_SIGNING_KEY_ID"]) if (!KID.test(get(k))) throw new AuditConfigError(`${k} must match [A-Za-z0-9._-]{1,64}`);
  if (get("AUDIT_DIGEST_KEY_ID") === get("AUDIT_SIGNING_KEY_ID")) throw new AuditConfigError("AUDIT_DIGEST_KEY_ID and AUDIT_SIGNING_KEY_ID are the same: each key has its own id");
  const digestFile = readKeyFile("AUDIT_DIGEST_KEY_FILE", get("AUDIT_DIGEST_KEY_FILE"));
  const digestText = digestFile.text.trim();
  if (!/^[A-Za-z0-9_-]+$/.test(digestText)) throw new AuditConfigError("AUDIT_DIGEST_KEY_FILE must hold a base64url key");
  const digestKey = Buffer.from(digestText, "base64url");
  if (digestKey.length < 32) throw new AuditConfigError("AUDIT_DIGEST_KEY_FILE must hold at least 32 bytes (base64url)");
  // A made-up key is not a key: 32 random bytes have about 30 distinct values; fewer than 8 is a
  // pattern (all zeros, a repeated character), never the output of a generator.
  if (new Set(digestKey).size < 8) throw new AuditConfigError("AUDIT_DIGEST_KEY_FILE holds a patterned key (fewer than 8 distinct byte values): generate it from a random source");
  const signingFile = readKeyFile("AUDIT_SIGNING_KEY_FILE", get("AUDIT_SIGNING_KEY_FILE"));
  let signer: Signer;
  try {
    signer = signerFromPem(get("AUDIT_SIGNING_KEY_ID"), signingFile.text);
  } catch (err) {
    if (err instanceof AuditConfigError) throw err;
    throw new AuditConfigError(`AUDIT_SIGNING_KEY_FILE: ${err instanceof Error ? err.message : "unreadable"}`);
  }
  return {
    mode: "store",
    log: get("AUDIT_LOG"),
    anchor: anchoring.sink === "file" ? get("AUDIT_ANCHOR") : undefined,
    mirror: anchoring.mirror,
    digester: keyedDigester(get("AUDIT_DIGEST_KEY_ID"), digestKey),
    signer,
    checkpointRows: boundedInt(env, "AUDIT_CHECKPOINT_ROWS", DEFAULT_CHECKPOINT_ROWS, 100_000),
    checkpointMs: boundedInt(env, "AUDIT_CHECKPOINT_SECONDS", DEFAULT_CHECKPOINT_SECONDS, 86_400) * 1000,
    keyFiles: [
      { setting: "AUDIT_DIGEST_KEY_FILE", identity: digestFile.identity },
      { setting: "AUDIT_SIGNING_KEY_FILE", identity: signingFile.identity },
    ],
  };
}

/** Opens the configured store, or undefined for seam-only. `forbidden` adds files the log and the
 *  anchor must not be (the manifest). Throws AuditConfigError on any file problem. */
export function openAuditStore(config: AuditMode, now?: () => number, forbidden: readonly { readonly setting: string; readonly identity: string }[] = []): AuditStore | undefined {
  if (config.mode === "seam-only") return undefined;
  // AU-28: a journal anchor is never read back, so the store starts as with a fresh anchor (seq 0, every row
  // before this run reported unanchored by its audit-resumed row): AU-24 is a file anchor's check.
  const file = config.anchor === undefined ? undefined : new FileAnchor(config.anchor);
  const anchor: AnchorSink = file ?? new JournalAnchor();
  try {
    const store = new JsonLinesStore({ log: config.log, anchor, anchorText: file?.existing ?? "", digester: config.digester, signer: config.signer, checkpointRows: config.checkpointRows, checkpointMs: config.checkpointMs, forbidden: [...config.keyFiles, ...forbidden], ...(now === undefined ? {} : { now }) });
    return config.mirror ? new MirroredStore(store, store.logFd) : store;
  } catch (err) {
    anchor.close();
    throw err;
  }
}

export { ephemeralDigester };
