// CSR-WO-3000 R1-1 (containment/RULES.md SYS-23): a node refuses to start when a pinned svc: unit is one it runs inside.
// That unit's journal holds what the node writes to its standard streams (the stderr notifier's approval link and code
// among it), and a tool reading the journal would hand that to a caller. Resolved from the kernel's control-group file,
// never from a spelling. This lock stands alone: with standard error a terminal (APR-40 satisfied), start is still
// refused, so either lock stops the flow by itself.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { captureSettings } from "../../src/node/settings.ts";
import { coversJournal, ownUnits, PreparedNode, startNode, type StartNodeOptions } from "../../src/node/start.ts";
import { buildManifest, type PinnableTool, serializeManifest } from "../../src/pinning/manifest.ts";
import { AUDIENCE, ISSUER, TestIssuer } from "../auth/issuer.ts";
import { tag } from "../fixtures/tools.ts";
import { ONLY_LINUX } from "../fixtures/platform.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-own-unit-"));
const configSchema = {
  type: "object",
  "x-clearseal-env-prefix": "OWN_",
  properties: { OWN_RESOURCE_URL: { type: "string", "x-clearseal-setting": "resource-url" }, OWN_PORT: { type: "string", "x-clearseal-setting": "port", default: "0" } },
  required: ["OWN_RESOURCE_URL"],
  additionalProperties: false,
};
/** A read tool of one unit's journal, as an edition's service tools pin it. */
const journal = (unit: string): PinnableTool => ({
  name: "unit.journal",
  description: "Reads a unit's journal.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  capability: tag("unit.journal", { capability_class: "read_only", untrusted_input_facing: true, containment_domain: [`svc:${unit}`] }),
  handler: () => Promise.resolve({ content: [{ type: "text", text: "" }] }),
});
const SERVICE_CGROUP = "0::/system.slice/clearseal-node.service\n";
let issuer: TestIssuer;
let base: Record<string, string>;

before(async () => {
  issuer = await TestIssuer.start();
  const ca = join(DIR, "ca.pem");
  writeFileSync(ca, issuer.ca);
  base = { RELEASE_INTEGRITY: "off", CLEARSEAL_DEVELOPMENT: "unsigned-tree", CLEARSEAL_EDITION: "@clearseal-own-unit/edition", AUDIT_STORE: "seam-only", OWN_RESOURCE_URL: AUDIENCE, AUTH_ISSUER: ISSUER, AUTH_JWKS_URL: issuer.jwksUrl, AUTH_AUDIENCE: AUDIENCE, AUTH_JWKS_CA_FILE: ca, APPROVAL_BACKEND: "listener", APPROVAL_LISTENER_PORT: "0" };
});
after(async () => {
  await issuer.close();
  rmSync(DIR, { recursive: true, force: true });
});

/** Starts a node serving `tool`, with the options given; the refusal, or undefined when it started (then closed). */
async function start(tool: PinnableTool, options: StartNodeOptions, env: Record<string, string> = {}): Promise<unknown> {
  const manifest = join(DIR, `${tool.name}-${String(Math.random()).slice(2)}.json`);
  writeFileSync(manifest, serializeManifest(buildManifest([tool])));
  const prepared = PreparedNode.prepare(captureSettings({ ...base, ...env, CLEARSEAL_MANIFEST: manifest }), options);
  try {
    await (await startNode({ definitions: [tool], configSchema }, prepared)).close();
    return undefined;
  } catch (err) {
    await prepared.close();
    return err;
  }
}

/** The webhook notifier, to a closed loopback port: past APR-40 and APR-41, so a start shows what follows them. */
const WEBHOOK = { APPROVAL_NOTIFIER: "webhook", APPROVAL_WEBHOOK_URL: "https://localhost:9/hook", APPROVAL_WEBHOOK_ALLOW_PRIVATE: "true" };
const APR41 = /APPROVAL_NOTIFIER=stderr writes each approval link and code to standard error, and "unit\.journal" pin an svc: unit, whose journal may hold it \(APR-41\): set APPROVAL_NOTIFIER=webhook/;
const SYS23 = /"unit\.journal" pins svc:clearseal-node\.service, a unit this node runs inside: its journal holds what the node writes, approval links and codes among it.*\(SYS-23\)/s;

void describe("SYS-23 (CSR-WO-3000 R1-1): no pinned svc: unit is one the node runs inside", () => {
  void it("the node's own unit pinned: start is refused, though standard error is a terminal (the lock stands alone)", async () => {
    const err = await start(journal("clearseal-node.service"), { stderrIsTerminal: () => true, controlGroup: () => SERVICE_CGROUP });
    assert.ok(err instanceof Error && SYS23.test(err.message), `the node started: ${String(err)}`);
  });

  void it("a unit the node runs below is refused as well: a delegated sub-group, and a user manager above it", async () => {
    const nested = "0::/system.slice/clearseal-node.service/payload\n";
    assert.ok(SYS23.test(String(await start(journal("clearseal-node.service"), { stderrIsTerminal: () => true, controlGroup: () => nested }))));
    assert.deepEqual(ownUnits("0::/user.slice/user-1001.slice/user@i_1.service/app.slice/clearseal-node.service\n"), ["user@i_1.service", "clearseal-node.service"]);
    // systemd's escape of a component (a controller's name and a dot, a leading `_` or `.`), removed: the unit itself.
    assert.deepEqual(ownUnits("0::/system.slice/_io.x.service\n"), ["io.x.service"]);
    assert.deepEqual(ownUnits("0::/system.slice/__a.service\n0::/system.slice/_.b.service\n"), ["_a.service", ".b.service"]);
    assert.deepEqual(ownUnits("12:name=systemd:/system.slice/clearseal-node.service\n0::/system.slice/clearseal-node.service\n"), ["clearseal-node.service"]);
    assert.deepEqual(ownUnits("0::/user.slice/user-1001.slice/session-3.scope\n"), []);
  });

  void it("another unit pinned: SYS-23 does not refuse; a control group that cannot be read refuses start; with no svc: entry it is never read", async () => {
    const other = await start(journal("web.service"), { stderrIsTerminal: () => true, controlGroup: () => SERVICE_CGROUP }, WEBHOOK);
    // Past SYS-23 the registry opens the systemd binding, which refuses where there is no systemd: either is not SYS-23.
    assert.ok(other === undefined || (other instanceof Error && !/SYS-23/.test(other.message)), String(other));
    const unreadable = await start(journal("web.service"), { stderrIsTerminal: () => true, controlGroup: () => { throw Object.assign(new Error("permission denied"), { code: "EACCES" }); } }, WEBHOOK);
    assert.ok(unreadable instanceof Error && /cannot be read, so whether a pinned svc: unit is the node's own cannot be told \(SYS-23\)/.test(unreadable.message), String(unreadable));
    const noService: PinnableTool = { ...journal("web.service"), name: "echo", capability: tag("echo") };
    assert.equal(await start(noService, { stderrIsTerminal: () => true, controlGroup: () => { throw new Error("read"); } }), undefined);
  });

  void it("APR-41 (R2-3): the stderr notifier beside an svc: unit refuses start, though standard error is a terminal and the unit is another's; the webhook does not", async () => {
    // Neither APR-40 (a terminal) nor SYS-23 (another unit) refuses here: APR-41 does, needing neither.
    const err = await start(journal("web.service"), { stderrIsTerminal: () => true, controlGroup: () => SERVICE_CGROUP });
    assert.ok(err instanceof Error && APR41.test(err.message), `the node started: ${String(err)}`);
    // And with a control group that names no unit at all, as a private cgroup namespace shows.
    const blind = await start(journal("clearseal-node.service"), { stderrIsTerminal: () => true, controlGroup: () => "0::/\n" });
    assert.ok(blind instanceof Error && APR41.test(blind.message), String(blind));
    // The webhook passes APR-41; past it the registry opens the systemd binding, which refuses where there is none.
    const webhook = await start(journal("web.service"), { stderrIsTerminal: () => true, controlGroup: () => SERVICE_CGROUP }, WEBHOOK);
    assert.ok(webhook === undefined || (webhook instanceof Error && !/APR-41|SYS-23/.test(webhook.message)), String(webhook));
    // The stderr notifier with no svc: entry is not refused by it.
    const noService: PinnableTool = { ...journal("web.service"), name: "echo", capability: tag("echo") };
    assert.equal(await start(noService, { stderrIsTerminal: () => true, controlGroup: () => SERVICE_CGROUP }), undefined);
  });

  void it("red-proof (CSR-WO-3006 I1): the stderr notifier beside an fs: root over the journal's files refuses start, above them, at them or below them; a root beside them does not", { skip: ONLY_LINUX }, async () => {
    const reading = (root: string): PinnableTool => ({ ...journal("web.service"), name: "logs", capability: tag("logs", { containment_domain: [`fs:${root}`] }) });
    const fsRoot = /APPROVAL_NOTIFIER=stderr writes each approval link and code to standard error, and "logs" pin an fs: root over the journal's files \(\/var\/log\/journal, \/run\/log\/journal\), which may hold it \(APR-41\): set APPROVAL_NOTIFIER=webhook/;
    for (const root of ["/var/log", "/var/log/journal", "/run/log/journal/0000", "/run"]) {
      const err = await start(reading(root), { stderrIsTerminal: () => true, controlGroup: () => SERVICE_CGROUP });
      assert.ok(err instanceof Error && fsRoot.test(err.message), `${root}: ${String(err)}`);
    }
    // A root through a link to /var/log, below a journal directory not there: judged by where it leads, as the cage
    // bounds it (resolveReal), not by its spelling alone.
    const at = mkdtempSync(join(tmpdir(), "clearseal-journal-"));
    try {
      symlinkSync("/var/log", join(at, "link"));
      const linked = join(at, "link", "journal", "clearseal-absent");
      const err = await start(reading(linked), { stderrIsTerminal: () => true, controlGroup: () => SERVICE_CGROUP });
      assert.ok(err instanceof Error && fsRoot.test(err.message), `${linked}: ${String(err)}`);
    } finally {
      rmSync(at, { recursive: true, force: true });
    }
    assert.equal(await start(reading("/var/lib"), { stderrIsTerminal: () => true, controlGroup: () => SERVICE_CGROUP }), undefined, "/var/lib is beside the journal");
    assert.equal(await start(reading("/var/log"), { stderrIsTerminal: () => true, controlGroup: () => SERVICE_CGROUP }, WEBHOOK), undefined, "the webhook passes");
  });

  void it("red-proof (CSR-WO-3006 R1): a journal directory that is a link is judged by what the link names, whether or not that exists, so a root over its target refuses start", { skip: ONLY_LINUX }, () => {
    const at = realpathSync(mkdtempSync(join(tmpdir(), "clearseal-journal-")));
    try {
      // A journal directory linked to a target not there yet (volatile storage, a directory journald makes later), one
      // linked through a second link, and one by a relative link.
      symlinkSync(join(at, "future", "journal"), join(at, "dangling"));
      symlinkSync(join(at, "far", "journal"), join(at, "hop"));
      symlinkSync(join(at, "hop"), join(at, "chained"));
      symlinkSync("near/journal", join(at, "relative"));
      for (const [journal, root] of [["dangling", "future"], ["dangling", "future/journal"], ["dangling", "future/journal/0000"], ["chained", "far"], ["relative", "near"]] as const) {
        assert.equal(coversJournal(join(at, root), [join(at, journal)]), true, `${root} under the link ${journal}`);
      }
      assert.equal(coversJournal(join(at, "elsewhere"), [join(at, "dangling")]), false, "a root beside the link's target");
      // Once the target is there, the same root still refuses, as before.
      mkdirSync(join(at, "future", "journal"), { recursive: true });
      assert.equal(coversJournal(join(at, "future"), [join(at, "dangling")]), true);
      // A loop of links ends.
      symlinkSync(join(at, "loop-b"), join(at, "loop-a"));
      symlinkSync(join(at, "loop-a"), join(at, "loop-b"));
      let looped: boolean | undefined;
      assert.doesNotThrow(() => (looped = coversJournal(join(at, "elsewhere"), [join(at, "loop-a")])), "a loop of links is followed to 40, never without end");
      assert.equal(looped, false);
    } finally {
      rmSync(at, { recursive: true, force: true });
    }
  });
});
