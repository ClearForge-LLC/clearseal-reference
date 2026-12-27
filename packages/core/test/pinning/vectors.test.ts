// CSR-WO-1000 §1.5: the TypeScript canonicalizer against the committed vectors, which the Python
// oracle generated (N3). The canonicalizer never writes the file; CI regenerates it from the
// oracle and fails on any difference.
//
// CSR-WO-2009 §1.3: version 2's vectors were canonical-v2.json; CSR-WO-3003 §3 made version 3's
// canonical-v3.json, and froze version 2's beside version 1's. No code writes either frozen file. Every
// vector of version 2 that is not a manifest must hold, byte for byte, in version 3, as every vector of
// version 1 held in version 2. That is how "tool hashes do not move" is checked against bytes the
// version-3 code did not produce.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import process from "node:process";

import { CANONICAL_FORM_VERSION } from "../../src/pinning/canonical.ts";
import { agreement, oracleAnswers, typescriptAnswer, type Request } from "./harness.ts";
import { ONLY_POSIX } from "../fixtures/platform.ts";
import { removeAtExit } from "../fixtures/tmp.ts";

type Vector = Request & { id: string; rule: string; expect: "canonical" | "refuse"; canonical_hex?: string; sha256?: string };

type VectorFile = { canonical_form_version: number; vectors: Vector[] };
const read = (name: string): VectorFile => JSON.parse(readFileSync(new URL(`../vectors/${name}`, import.meta.url), "utf8")) as VectorFile;
const file = read("canonical-v3.json");
const frozenV2 = read("canonical-v2.json");
const frozenV1 = read("canonical-v1.json");

/** The vectors of `older` that are not manifests and are missing from `newer` or differ there in any byte. */
function moved(older: VectorFile, newer: VectorFile): { moved: string[]; kept: Vector[] } {
  const now = new Map(newer.vectors.map((v) => [v.id, v]));
  const kept = older.vectors.filter((v) => v.kind !== "manifest");
  // The same vector, whole: input, expectation, bytes and hash. Each current vector is also run against
  // the code below, so this pins the code to the older version's tool bytes too.
  return { moved: kept.filter((v) => { const n = now.get(v.id); return n === undefined || JSON.stringify(n) !== JSON.stringify(v); }).map((v) => v.id), kept };
}

void describe("the canonical-form vectors (docs/canonical-form.md A1–A14)", () => {
  void it("the file is version 3 and holds a vector for every rule", () => {
    assert.equal(file.canonical_form_version, CANONICAL_FORM_VERSION);
    assert.equal(CANONICAL_FORM_VERSION, 3);
    const rules = new Set(file.vectors.map((v) => v.rule));
    assert.deepEqual([...rules].sort(), ["A1", "A10", "A11", "A12", "A13", "A14", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9"]);
  });

  void it("CSR-WO-2009 §1.3: every version-1 vector that is not a manifest holds byte for byte in version 2", () => {
    assert.equal(frozenV1.canonical_form_version, 1);
    const { moved: m, kept } = moved(frozenV1, frozenV2);
    assert.deepEqual(m, []);
    assert.ok(kept.filter((v) => v.kind === "tool" && v.expect === "canonical").length >= 3);
  });

  void it("CSR-WO-3003 §3: every version-2 vector that is not a manifest holds byte for byte in version 3, so no tool hash moved", () => {
    assert.equal(frozenV2.canonical_form_version, 2);
    const { moved: m, kept } = moved(frozenV2, file);
    const tools = kept.filter((v) => v.kind === "tool" && v.expect === "canonical").length;
    console.log(`TOOL-HASHES ${String(kept.length)} version-2 vectors that are not manifests, ${String(tools)} of them tool hashes; moved: ${String(m.length)}`);
    assert.deepEqual(m, []);
    assert.ok(tools >= 3);
  });

  // Every manifest vector's input carries the version, so each moved, the refused ones too; nothing else did.
  void it("CSR-WO-3003 §3: only manifest-level vectors changed, and each is listed", () => {
    const v2 = new Map(frozenV2.vectors.map((v) => [v.id, v]));
    const changed = file.vectors.filter((v) => v2.has(v.id) && JSON.stringify(v2.get(v.id)) !== JSON.stringify(v)).map((v) => `${v.id}:${v.kind}`);
    assert.deepEqual(changed, ["A9-2:manifest", "A9-3:manifest", "A9-4:manifest", "A9-5:manifest", "A9-6:manifest", "A9-7:manifest", "A9-8:manifest", "A10-2:manifest"]);
  });

  for (const v of file.vectors) {
    void it(`${v.id} (${v.rule}, ${v.kind}): ${v.expect}`, () => {
      const got = typescriptAnswer(v);
      if (v.expect === "refuse") assert.equal(got.ok, false, `${v.id} must be refused`);
      else assert.deepEqual(got, { ok: true, hex: v.canonical_hex, sha256: v.sha256 });
    });
  }

  void it("the oracle, run now, agrees with the file on every vector", () => {
    const answers = oracleAnswers(file.vectors);
    const disagreements = file.vectors.filter((v, i) => agreement(answers[i] ?? { ok: false, rule: "none" }) !== (v.expect === "refuse" ? "refused" : `bytes ${v.canonical_hex ?? ""}`));
    console.log(`VECTORS ${String(file.vectors.length)} vectors; oracle disagreements: ${String(disagreements.length)}`);
    assert.deepEqual(disagreements.map((v) => v.id), []);
  });
});

void describe("R6: the oracle cross-check runs only an interpreter it can identify as CPython 3", () => {
  const HARNESS = pathToFileURL(join(import.meta.dirname, "harness.ts")).href;
  /** pythonCommand() in a fresh process, CLEARSEAL_PYTHON set to `named`: the interpreter it chose, or its refusal. */
  const chosen = (named: string): string => {
    const code = `import(${JSON.stringify(HARNESS)}).then((m) => { try { console.log("CHOSE " + m.pythonCommand()); } catch (e) { console.log("REFUSED " + e.message); } });`;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", env: { ...process.env, CLEARSEAL_PYTHON: named }, timeout: 60_000 });
    return `${r.stdout}${r.stderr}`.trim();
  };
  const dir = removeAtExit(mkdtempSync(join(tmpdir(), "clearseal-python-")));
  const refused = (name: string, named: string): void => {
    const out = chosen(named);
    console.log(`ORACLE CLEARSEAL_PYTHON as ${name} → ${out.replaceAll(dir, "<dir>").replaceAll(process.execPath, "<node>")}`);
    assert.match(out, /^REFUSED /, `${name} is refused`);
  };
  void it("a bare name, not a full path, is refused, though it is a Python 3 on PATH", () => {
    refused("a bare name", process.platform === "win32" ? "python" : "python3");
  });
  void it("a directory is refused", () => {
    refused("a directory", dir);
  });
  void it("a regular file named in full that is not CPython (Node's own executable) is refused", () => {
    refused("Node's executable", process.execPath);
  });
  void it("a program that answers the version probe as Python 3 would, and is no Python, is refused", { skip: ONLY_POSIX }, () => {
    const fake = join(dir, "fake-python");
    writeFileSync(fake, "#!/bin/sh\necho 3\n");
    chmodSync(fake, 0o755);
    try {
      refused("a script that prints 3", fake);
    } finally {
      rmSync(fake, { force: true });
    }
  });
});

void describe("R7: the oracle's interpreter is identified by what it computes, and runs isolated from the environment", () => {
  const HARNESS = pathToFileURL(join(import.meta.dirname, "harness.ts")).href;
  const dir = removeAtExit(mkdtempSync(join(tmpdir(), "clearseal-python-r7-")));
  /** In a fresh process: the interpreter pythonCommand() chose, or its refusal; then, if asked, one oracle answer. */
  const fresh = (env: Record<string, string>, answer: boolean): string => {
    const code = `import(${JSON.stringify(HARNESS)}).then((m) => { try { console.log("CHOSE " + m.pythonCommand()); ${answer ? `console.log("ANSWER " + JSON.stringify(m.oracleAnswers([{ kind: "json", input_json_text: "[1]" }])));` : ""} } catch (e) { console.log("REFUSED " + e.message); } });`;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", env: { ...process.env, ...env }, timeout: 60_000 });
    return `${r.stdout}${r.stderr}`.trim();
  };

  void it("a program that prints exactly what the R6 probe expected, whatever it is asked, is refused", { skip: ONLY_POSIX }, () => {
    const fake = join(dir, "fake-cpython");
    writeFileSync(fake, "#!/bin/sh\necho cpython 3\n");
    chmodSync(fake, 0o755);
    const out = fresh({ CLEARSEAL_PYTHON: fake }, false);
    console.log(`ORACLE a script that prints "cpython 3" → ${out.replaceAll(dir, "<dir>")}`);
    assert.match(out, /^REFUSED /, "identity is what the interpreter computes, not a line it prints");
  });

  void it("code on PYTHONPATH (a sitecustomize) never runs inside the oracle or its probe", () => {
    const site = join(dir, "site");
    mkdirSync(site, { recursive: true });
    const marker = join(dir, "ran");
    rmSync(marker, { force: true });
    // Python runs sitecustomize at start from any PYTHONPATH directory, unless the interpreter is isolated (-I).
    writeFileSync(join(site, "sitecustomize.py"), `open(${JSON.stringify(marker)}, "a").write("ran\\n")\n`);
    const out = fresh({ PYTHONPATH: site }, true);
    const ran = existsSync(marker) ? readFileSync(marker, "utf8") : "";
    console.log(`ORACLE with a sitecustomize on PYTHONPATH → ${out.split("\n").map((l) => l.slice(0, 120)).join(" | ")}; the sitecustomize ran ${String(ran.split("\n").filter(Boolean).length)} time(s)`);
    assert.match(out, /^CHOSE /m, "an interpreter was found");
    assert.match(out, /^ANSWER \[\{"ok":true/m, "the oracle answered");
    assert.equal(ran, "", "nothing from PYTHONPATH ran");
  });
});
