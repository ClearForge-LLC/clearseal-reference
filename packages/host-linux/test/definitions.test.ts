// CSR-WO-3000 §2: the edition's definitions. Every tool's tag and domain, the pinned input schemas (a path never climbs,
// a unit is drawn from the list), one action per tool, no arbitrary_exec in any build of the definitions nor in the
// committed manifest, a planted exec tool refused at construction, and settings refused at start when malformed.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { type CageFactory, type CagePolicy, recordingCageFactory } from "../../core/src/containment/cage.ts";
import { type Domain, parseDomain } from "../../core/src/containment/domain.ts";
import { buildManifest } from "../../core/src/pinning/manifest.ts";
import { PinGate } from "../../core/src/pinning/gate.ts";
import { builtEdition, editionSettings, readEditionConfig } from "../../core/src/node/start.ts";
import type { PinnableTool } from "../../core/src/pinning/manifest.ts";
import { UNSEEN } from "../../core/src/capability/unseen.ts";
import { DEFAULT_LIMITS } from "../../core/src/transport/config.ts";
import { compileSchema } from "../../core/src/transport/schema.ts";
import { pinForTest } from "../../core/test/fixtures/pin.ts";
import { configSchema, definitions } from "../src/index.ts";
import { toolNamed } from "./helpers.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");
const UNITS = { HOSTLINUX_UNITS: "web.service,db.service", HOSTLINUX_RESTART_UNITS: "web.service" };
const ALL = definitions(UNITS);

/** A cage factory with no systemd binding: a registry built with the core's default opens the real binding when a tool
 *  pins an svc: unit, which refuses off a systemd host before any rule under test, and is never opened here. */
const NO_BINDING = (d: Domain, p: CagePolicy): CageFactory => recordingCageFactory(d, p);

/** A tool's pinned input schema, compiled by the core's own validator. */
const accepts = (tool: PinnableTool, args: Record<string, unknown>): boolean => compileSchema(tool.inputSchema)(args);

void describe("CSR-WO-3000: the tools and their tags", () => {
  void it("with no unit set, seven tools; each unit list adds its own service tools", () => {
    assert.deepEqual(definitions({}).map((t) => t.name), ["host.status", "network.summary", "disk.mounts", "process.list", "file.read", "file.create", "dir.list"]);
    assert.deepEqual(ALL.map((t) => t.name).slice(7), ["service.status", "service.journal", "service.restart"]);
    assert.deepEqual(definitions({ HOSTLINUX_RESTART_UNITS: "web.service" }).map((t) => t.name).slice(7), ["service.restart"]);
  });

  void it("each tool's class, flags and domain: single-file /proc roots, the fenced root, and each unit list as its tools' svc: domain, every domain in canonical order", () => {
    for (const t of ALL) assert.deepEqual(parseDomain(t.capability.containment_domain).entries, t.capability.containment_domain, t.name);
    const tags = Object.fromEntries(definitions({ ...UNITS, HOSTLINUX_ROOT: "/srv/files" }).map((t) => [t.name, [t.capability.capability_class, t.capability.containment_domain]]));
    assert.deepEqual(tags, {
      "host.status": ["read_only", ["fs:/proc/loadavg", "fs:/proc/meminfo", "fs:/proc/uptime"]],
      "network.summary": ["read_only", ["fs:/proc/net/dev", "fs:/proc/net/tcp", "fs:/proc/net/tcp6", "fs:/proc/net/udp", "fs:/proc/net/udp6"]],
      "disk.mounts": ["read_only", ["fs:/proc/self/mountinfo"]],
      "process.list": ["read_only", ["fs:/proc"]],
      "file.read": ["read_only", ["fs:/srv/files"]],
      "file.create": ["owned_state", ["fs:/srv/files"]],
      "dir.list": ["read_only", ["fs:/srv/files"]],
      "service.status": ["read_only", ["svc:db.service", "svc:web.service"]],
      "service.journal": ["read_only", ["svc:db.service", "svc:web.service"]],
      "service.restart": ["state_change", ["svc:web.service"]],
    });
    // What each tool's output carries: text another party wrote (untrusted), and what may hold secrets (privacy).
    const flags = Object.fromEntries(ALL.map((t) => [t.name, [t.capability.untrusted_input_facing, t.capability.privacy_sensitive, t.capability.elevated]]));
    assert.deepEqual(flags, {
      "host.status": [false, false, false],
      "network.summary": [false, false, false],
      "disk.mounts": [true, false, false],
      "process.list": [true, true, false],
      "file.read": [true, true, false],
      "file.create": [true, false, false],
      "dir.list": [true, true, false],
      "service.status": [false, false, false],
      "service.journal": [true, true, false],
      "service.restart": [true, false, true],
    });
    assert.equal(toolNamed(ALL, "file.create").capability.recoverability_basis, "create-only: a call adds a new file and never overwrites or removes one");
  });

  void it("no tool is arbitrary_exec, in any build of the definitions or in the committed manifest; only service.restart is elevated; none takes a mode argument", () => {
    for (const tools of [definitions({}), ALL]) for (const t of tools) assert.notEqual(t.capability.capability_class, "arbitrary_exec", t.name);
    assert.deepEqual(ALL.filter((t) => t.capability.elevated).map((t) => t.name), ["service.restart"]);
    // The manifest holds names and hashes only, so the committed one is held to the build with no setting by hash: each
    // entry is a tool of definitions({}), which the line above shows is not arbitrary_exec.
    const committed = JSON.parse(readFileSync(join(REPO, "pins", "host-linux.json"), "utf8")) as { tools: { name: string; tool_hash: string }[] };
    const built = buildManifest({ tools: definitions({}) });
    assert.deepEqual(committed.tools.map((t) => [t.name, t.tool_hash]), built.tools.map((t) => [t.name, t.tool_hash]));
    assert.equal(committed.tools.length, 7);
    // Fine-grained: every input property a tool takes, by name; none chooses an action.
    const inputs = Object.fromEntries(ALL.map((t) => [t.name, Object.keys(t.inputSchema["properties"] ?? {})]));
    assert.deepEqual(inputs, { "host.status": [], "network.summary": [], "disk.mounts": [], "process.list": ["limit"], "file.read": ["path"], "file.create": ["path", "text"], "dir.list": ["path"], "service.status": ["unit"], "service.journal": ["unit", "lines", "since_seconds"], "service.restart": ["unit"] });
    for (const t of ALL) assert.equal(t.inputSchema["additionalProperties"], false, t.name);
  });

  void it("the committed manifest pins the definitions built with no setting: the pin gate admits all seven, refuses none", () => {
    const gate = PinGate.load(readFileSync(join(REPO, "pins", "host-linux.json"), "utf8"));
    const admission = gate.admit({ tools: definitions({}) });
    assert.deepEqual(admission.refused, []);
    assert.equal(admission.admitted.length, 7);
    // A unit list set without re-pinning is drift: its tools are not in the manifest.
    assert.deepEqual(gate.admit({ tools: ALL }).refused.map((r) => [r.name, r.reason]), [["service.status", "unpinned"], ["service.journal", "unpinned"], ["service.restart", "unpinned"]]);
  });

  void it("service.restart is refused at construction where no approval backend is configured (CAP-7); the tools that need none are served", () => {
    assert.throws(() => pinForTest(ALL, compileSchema, DEFAULT_LIMITS, true, { cageFor: NO_BINDING }), /service\.restart.*elevated requires an approval backend; none is configured/);
    assert.doesNotThrow(() => pinForTest(definitions({ HOSTLINUX_UNITS: "web.service" }), compileSchema, DEFAULT_LIMITS, true, { cageFor: NO_BINDING }));
  });

  void it("a planted arbitrary_exec tool beside the edition's is refused at construction: by the exec switch, and with it off by its domain", () => {
    const exec: PinnableTool = { ...toolNamed(ALL, "service.restart"), name: "host.exec", capability: { ...toolNamed(ALL, "service.restart").capability, capability_class: "arbitrary_exec", containment_domain: null } };
    assert.throws(() => pinForTest([...ALL, exec], compileSchema, DEFAULT_LIMITS, true, { execToolsForbidden: true, approvalBackend: "configured", cageFor: NO_BINDING }), /tool "host\.exec": arbitrary_exec is refused while EXEC_TOOLS_FORBIDDEN is on \(N7\)/);
    const contained = { ...exec, capability: { ...exec.capability, containment_domain: ["svc:web.service"] } };
    assert.throws(() => pinForTest([...ALL, contained], compileSchema, DEFAULT_LIMITS, true, { execToolsForbidden: false, approvalBackend: "configured", cageFor: NO_BINDING }), /tool "host\.exec": arbitrary_exec is refused a containment domain \(N7\)/);
  });
});

void describe("CSR-WO-3000 §2: the pinned input schemas", () => {
  void it("a path never climbs, never starts at /, has no empty or '.' segment; a name with dots in it is a name", () => {
    for (const name of ["file.read", "file.create", "dir.list"]) {
      const tool = toolNamed(ALL, name);
      const extra = name === "file.create" ? { text: "x" } : {};
      for (const path of ["..", ".", "../etc/passwd", "a/..", "a/../b", "a/./b", "/etc/passwd", "a//b", "a/", "", "a b", "a\\b", "a".repeat(1025)]) assert.equal(accepts(tool, { path, ...extra }), false, `${name} ${JSON.stringify(path)}`);
      for (const path of ["a", "reports/today.txt", ".profile", "...", "a..b", "x/.hidden/y", "a".repeat(1024)]) assert.equal(accepts(tool, { path, ...extra }), true, `${name} ${JSON.stringify(path)}`);
    }
    assert.equal(accepts(toolNamed(ALL, "file.create"), { path: "a", text: "x".repeat(256 * 1024) }), true);
    assert.equal(accepts(toolNamed(ALL, "file.create"), { path: "a", text: "x".repeat(256 * 1024 + 1) }), false);
  });

  void it("a unit is drawn from the tool's own list: another unit, a case or suffix variant, an option or a template instance is refused", () => {
    const restart = toolNamed(definitions({ HOSTLINUX_RESTART_UNITS: "web.service,app@i_1.service" }), "service.restart");
    assert.equal(accepts(restart, { unit: "web.service" }), true);
    for (const unit of ["db.service", "Web.service", "web.service ", "web", "web.service.d", "--now", "app@i_2.service", "app@.service", "", 1]) assert.equal(accepts(restart, { unit }), false, JSON.stringify(unit));
    const status = toolNamed(ALL, "service.status");
    assert.equal(accepts(status, { unit: "db.service" }), true);
    assert.equal(accepts(toolNamed(ALL, "service.restart"), { unit: "db.service" }), false, "a read unit is not a restart unit");
  });

  void it("the journal's bounds and the process list's are in the pinned schema", () => {
    const journal = toolNamed(ALL, "service.journal");
    for (const [args, ok] of [[{ lines: 1, since_seconds: 1 }, true], [{ lines: 1000, since_seconds: 604800 }, true], [{ lines: 0 }, false], [{ lines: 1001 }, false], [{ since_seconds: 0 }, false], [{ since_seconds: 604801 }, false], [{ lines: 1.5 }, false], [{ lines: "10" }, false]] as const) assert.equal(accepts(journal, { unit: "web.service", ...args }), ok, JSON.stringify(args));
    const list = toolNamed(ALL, "process.list");
    for (const [limit, ok] of [[1, true], [1000, true], [0, false], [1001, false], [2.5, false]] as const) assert.equal(accepts(list, { limit }), ok, String(limit));
  });
});

void describe("CSR-WO-3000 §1: the settings, refused at start when malformed", () => {
  const ENV = { HOSTLINUX_RESOURCE_URL: "https://node.example/mcp" };
  /** Builds the edition as the core's start does: its schema validates the variables, then definitions(settings). */
  const build = (env: Record<string, string>): PinnableTool[] => {
    readEditionConfig(configSchema, { ...ENV, ...env });
    return [...builtEdition({ definitions, configSchema }, editionSettings(configSchema, { ...ENV, ...env })).definitions];
  };

  void it("a unit list that names a unit twice, has an empty name, or holds more than 64 units refuses start", () => {
    assert.throws(() => build({ HOSTLINUX_UNITS: "web.service,web.service" }), /HOSTLINUX_UNITS names web\.service twice/);
    assert.throws(() => build({ HOSTLINUX_RESTART_UNITS: "web.service,,db.service" }), /HOSTLINUX_RESTART_UNITS has an empty name/);
    assert.throws(() => build({ HOSTLINUX_UNITS: Array.from({ length: 65 }, (_, i) => `u${String(i)}.service`).join(",") }), /names more than 64 units/);
    assert.equal(build({ HOSTLINUX_UNITS: "web.service,db.service" }).length, 9);
  });

  void it("a root in /proc, /sys or /dev refuses start: the file tools would reach what the /proc tools are fenced from", () => {
    for (const root of ["/proc", "/proc/1", "/proc/self", "/sys/kernel", "/dev", "/dev/shm"]) assert.throws(() => build({ HOSTLINUX_ROOT: root }), /HOSTLINUX_ROOT may not be in \/proc, \/sys or \/dev/, root);
    for (const root of ["/srv/files", "/procfiles", "/srv/proc", "/device"]) assert.equal(build({ HOSTLINUX_ROOT: root }).length, 7, root);
  });

  void it("R1 Info: a root with a character a reader would not see (C1, a bidirectional control, a separator) refuses start, by its code point", () => {
    const cases: [string, string][] = [["/srv/a\u0085b", "U+0085"], ["/srv/a\u202Eb", "U+202E"], ["/srv/a\u200Bb", "U+200B"], ["/srv/a\u2028b", "U+2028"], ["/srv/a\u2029b", "U+2029"], ["/srv/a\u2066b", "U+2066"], ["/srv/a\uFEFFb", "U+FEFF"]];
    for (const [root, point] of cases) assert.throws(() => build({ HOSTLINUX_ROOT: root }), (e: unknown) => e instanceof Error && e.message.startsWith(`HOSTLINUX_ROOT holds ${point}, a control, format, separator or invisible character`), point);
    for (const root of ["/srv/café", "/srv/файлы", "/srv/a b"]) assert.equal(build({ HOSTLINUX_ROOT: root }).length, 7, root);
  });

  void it("R2 Info I1: a root with a default-ignorable code point, a blank braille cell or a space other than U+0020 refuses start, by its code point", () => {
    const cases: [string, string][] = [["/srv/a\u00A0b", "U+00A0"], ["/srv/a\u3000b", "U+3000"], ["/srv/a\u2800b", "U+2800"], ["/srv/a\u115Fb", "U+115F"], ["/srv/a\u3164b", "U+3164"], ["/srv/a\uFE0Fb", "U+FE0F"], ["/srv/a\u034Fb", "U+034F"]];
    for (const [root, point] of cases) assert.throws(() => build({ HOSTLINUX_ROOT: root }), (e: unknown) => e instanceof Error && e.message.startsWith(`HOSTLINUX_ROOT holds ${point}, a control, format, separator or invisible character`), point);
  });

  void it("red-proof (CSR-WO-3006 R1): a root with a filler, a blank glyph, a private-use, an unassigned or a lone surrogate code point refuses start, by its code point", () => {
    const cases: [string, string][] = [["/srv/a\uA8F9b", "U+A8F9"], ["/srv/a\u{16FE4}b", "U+16FE4"], ["/srv/a\uFFFCb", "U+FFFC"], ["/srv/a\u{13441}b", "U+13441"], ["/srv/a\u{13442}b", "U+13442"], ["/srv/a\u{1D159}b", "U+1D159"], ["/srv/a\uE000b", "U+E000"], ["/srv/a\u{F0000}b", "U+F0000"], ["/srv/a\u0378b", "U+0378"], ["/srv/a\u{E0080}b", "U+E0080"], ["/srv/a\uD800b", "U+D800"]];
    for (const [root, point] of cases) assert.throws(() => build({ HOSTLINUX_ROOT: root }), (e: unknown) => e instanceof Error && e.message.startsWith(`HOSTLINUX_ROOT holds ${point}, a control, format, separator or invisible character`), point);
  });

  void it("CSR-WO-3006 I4: the root refuses every code point of the core's shared definition of what a reader does not see", () => {
    let inDefinition = 0;
    const missed: string[] = [];
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      const ch = String.fromCodePoint(cp);
      if (!UNSEEN.test(ch)) continue;
      inDefinition += 1;
      try {
        build({ HOSTLINUX_ROOT: `/srv/a${ch}b` });
        missed.push(`U+${cp.toString(16).toUpperCase()}`);
      } catch {
        // Refused, as it should be.
      }
    }
    assert.ok(inDefinition > 4000, `${String(inDefinition)} code points in the definition`);
    assert.deepEqual(missed.slice(0, 5), []);
  });

  void it("a variable outside its schema refuses start: a blank or a separator in a unit list, a relative root, a control character in the root, an unknown variable", () => {
    const envs: Record<string, string>[] = [{ HOSTLINUX_ROOT: "/srv/a\nb" }, { HOSTLINUX_ROOT: "/srv/a\u007fb" }, { HOSTLINUX_UNITS: "web.service db.service" }, { HOSTLINUX_RESTART_UNITS: "web.service;x" }, { HOSTLINUX_ROOT: "srv/files" }, { HOSTLINUX_ROOT: "/" }, { HOSTLINUX_EXTRA: "1" }];
    for (const env of envs) assert.throws(() => build(env), /the configuration does not match its schema/, JSON.stringify(env));
  });

  void it("a unit outside the canonical form's grammar is refused when the definitions are pinned, and a root that is not canonical when the registry is built", () => {
    assert.throws(() => buildManifest({ tools: build({ HOSTLINUX_RESTART_UNITS: "web" }) }), /A14: an svc: entry outside the unit-name grammar/);
    assert.throws(() => buildManifest({ tools: build({ HOSTLINUX_UNITS: "-x.service" }) }), /A14: an svc: entry outside the unit-name grammar/);
    // A bare template is not a unit: a template is listed only as a named instance.
    assert.throws(() => buildManifest({ tools: build({ HOSTLINUX_RESTART_UNITS: "app@.service" }) }), /A14: an svc: entry outside the unit-name grammar/);
    // The canonical form hashes a root as written; the registry, built at start, refuses one that is not normalized.
    for (const root of ["/srv/../etc", "/srv/files/", "/srv//files"]) assert.throws(() => pinForTest(build({ HOSTLINUX_ROOT: root }), compileSchema, DEFAULT_LIMITS), /an fs: root must be normalized/, root);
  });
});
