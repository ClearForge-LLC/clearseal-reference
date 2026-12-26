// CSR-WO-2017 §1.3: a file the node reads as configuration or keeps as its own state is never inside a served
// tool's containment root. Each case is a real startNode: refused before it binds, naming the setting, the file and
// the root; both sides resolved through links.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { captureSettings } from "../../src/node/settings.ts";
import { PreparedNode, startNode } from "../../src/node/start.ts";
import { buildManifest, type PinnableTool, serializeManifest } from "../../src/pinning/manifest.ts";
import { AUDIENCE, ISSUER, TestIssuer } from "../auth/issuer.ts";
import { tag } from "../fixtures/tools.ts";
import { auditKit } from "../audit/keys.ts";
import { ONLY_LINUX, ONLY_POSIX } from "../fixtures/platform.ts";
import { scratchBase } from "../fixtures/tmp.ts";

/** Every file of this test under one POSIX path, as the teaching harness makes its roots: the `fs:` grammar is
 *  POSIX-only, and on Windows such a path names a directory on the current drive, for the files and the root alike. */
const DIR = `${scratchBase()}/clearseal-operator-files-${randomBytes(6).toString("hex")}`;
const ROOT = `${DIR}/root`;
const ROOT_FS = ROOT;
const pastes: string[] = [];
let issuer: TestIssuer;
let ca: string;

const reader = (root: string): PinnableTool => ({ name: "reader", description: "Reads a file under its root.", inputSchema: { type: "object", properties: { path: { type: "string" } } }, capability: tag("reader", { containment_domain: [`fs:${root}`] }), handler: () => Promise.resolve({ content: [{ type: "text", text: "read" }] }) });
const deploy: PinnableTool = { name: "deploy", description: "Deploys.", inputSchema: { type: "object", properties: { target: { type: "string" } } }, capability: tag("deploy", { capability_class: "state_change", elevated: true }), handler: () => Promise.resolve({ content: [{ type: "text", text: "deployed" }] }) };
const configSchema = {
  type: "object",
  "x-clearseal-env-prefix": "OPF_",
  properties: { OPF_RESOURCE_URL: { type: "string", "x-clearseal-setting": "resource-url" }, OPF_PORT: { type: "string", "x-clearseal-setting": "port", default: "0" } },
  required: ["OPF_RESOURCE_URL"],
  additionalProperties: false,
};

before(async () => {
  mkdirSync(ROOT, { recursive: true });
  issuer = await TestIssuer.start();
  ca = `${DIR}/ca.pem`;
  writeFileSync(ca, issuer.ca);
});
after(async () => {
  await issuer.close();
  rmSync(DIR, { recursive: true, force: true });
  console.log(pastes.join("\n"));
});

let n = 0;
/** A node whose files are where `place` puts them; the start refusal's message, or undefined if it started. */
async function attempt(place: (files: Record<string, string>) => Record<string, string>, root = ROOT_FS): Promise<string | undefined> {
  const kit = auditKit();
  const definitions = [reader(root), deploy];
  const own = `${DIR}/case-${String(++n)}`;
  mkdirSync(own);
  const manifest = `${own}/manifest.json`;
  writeFileSync(manifest, serializeManifest(buildManifest(definitions)));
  const policyText = JSON.stringify({ v: 1, max_seconds: 3600, idle_seconds: 900, principals: ["user-42"], tools: ["deploy"] });
  const policy = `${own}/policy.json`;
  writeFileSync(policy, policyText);
  const files = { ...kit.env, CLEARSEAL_MANIFEST: manifest, CLEARSEAL_WINDOW_POLICY: policy, AUTH_JWKS_CA_FILE: ca };
  const placed = place(files);
  // Each file the case moved is copied to its new place first, so only its place differs.
  for (const [k, v] of Object.entries(placed)) if (v !== files[k as keyof typeof files] && !k.startsWith("AUDIT_LOG") && !k.startsWith("AUDIT_ANCHOR")) copyFileSync(files[k as keyof typeof files], v);
  const env = { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree", CLEARSEAL_EDITION: "@clearseal-opf/edition", OPF_RESOURCE_URL: AUDIENCE, AUTH_ISSUER: ISSUER, AUTH_JWKS_URL: issuer.jwksUrl, AUTH_AUDIENCE: AUDIENCE, APPROVAL_BACKEND: "listener", APPROVAL_LISTENER_PORT: "0", ...placed };
  const withDigest = { ...env, CLEARSEAL_WINDOW_POLICY_SHA256: createHash("sha256").update(policyText).digest("hex") };
  const prepared = PreparedNode.prepare(captureSettings(withDigest), { stderrIsTerminal: () => true });
  try {
    const t = await startNode({ definitions, configSchema }, prepared);
    await t.close();
    return undefined;
  } catch (err) {
    await prepared.close();
    return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  }
}

const SETTINGS = ["CLEARSEAL_MANIFEST", "CLEARSEAL_WINDOW_POLICY", "AUDIT_LOG", "AUDIT_ANCHOR", "AUDIT_DIGEST_KEY_FILE", "AUDIT_SIGNING_KEY_FILE", "AUTH_JWKS_CA_FILE"] as const;

void describe("CSR-WO-2017 §1.3: operator files are never inside a tool's containment root", () => {
  void it("each operator file inside a pinned tool's root refuses start, naming the setting, the file and the root", async () => {
    for (const setting of SETTINGS) {
      const inside = `${ROOT}/${setting.toLowerCase()}.txt`;
      const refused = await attempt((f) => ({ ...f, [setting]: inside }));
      assert.ok(refused !== undefined, `${setting} inside the root: the node started`);
      // The node names the file as its setting gave it, or resolved (the manifest and the policy): on Windows a
      // POSIX path resolves onto the drive, so the file is matched by its name.
      assert.ok(refused.startsWith(`NodeStartError: ${setting} (`) && refused.includes(inside.split("/").pop() ?? ""), refused);
      assert.ok(refused.includes(`is inside "reader"'s containment root ${ROOT_FS}`), refused);
      pastes.push(`OPERATOR FILE ${setting} inside the root → ${refused}`);
    }
  });

  void it("every file outside the root, and one beside it sharing its name as a prefix, starts", async () => {
    assert.equal(await attempt((f) => f), undefined, "all outside: started");
    const beside = `${ROOT}-sibling`;
    mkdirSync(beside, { recursive: true });
    assert.equal(await attempt((f) => ({ ...f, AUDIT_DIGEST_KEY_FILE: `${beside}/digest.key` })), undefined, "a prefix of the root is not the root");
  });

  void it("resolved through links: a root that is a link to the directory holding the audit files refuses start", { skip: ONLY_POSIX }, async () => {
    const kitDir = mkdtempSync(join(DIR, "kit-"));
    const link = join(DIR, `root-link-${String(++n)}`);
    symlinkSync(kitDir, link);
    const refused = await attempt((f) => ({ ...f, AUDIT_LOG: join(kitDir, "audit.jsonl") }), link);
    assert.ok(refused?.startsWith("NodeStartError: AUDIT_LOG (") === true && refused.includes(`containment root ${link}`), String(refused));
    pastes.push(`OPERATOR FILE AUDIT_LOG under a root that is a link to its directory → ${String(refused)}`);
  });

  void it("CNT-17 (CSR-WO-3000 R1-3): a root that is a link into /proc, or to /, refuses start, naming the root and where it leads", { skip: ONLY_LINUX }, async () => {
    for (const [target, where] of [["/proc", "/proc, in /proc, /sys or /dev"], ["/", "/, the whole file system"]] as const) {
      const link = join(DIR, `kernel-link-${String(++n)}`);
      symlinkSync(target, link);
      const refused = await attempt((f) => f, link);
      assert.ok(refused?.includes(`the fs: root ${link} resolves to ${where}`) === true && refused.includes("(CNT-17)"), String(refused));
    }
  });
});
