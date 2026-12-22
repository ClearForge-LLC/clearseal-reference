// CSR-WO-1001 §1.5, §3.4: the operator path. `diff` exits 0 only when every tool is unchanged;
// `approve` writes only with --yes; `verify` exits 0 only when every tool is admitted. CSR-WO-3004 R9: pin loads an edition
// by its package directory, the node's way, in the core's locked-down child (node/RULES.md NODE-12); the editions here are
// packages written at test time.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, before, describe, it } from "node:test";

import { runPin } from "../../src/pinning/cli.ts";

const TAG = '{ capability_class: "read_only", untrusted_input_facing: false, scope: "s", privacy_sensitive: false, recoverability_basis: null, elevated: false, containment_domain: null }';
/** An edition package in `dir` whose entry is `source`, as `npm run pin -- --edition <dir>` takes it. */
function edition(dir: string, source: string, kinds: Record<string, string> = { definitions: "tool-definitions" }): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.js"), source);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: `@clearseal-test/${basename(dir)}`, version: "0.0.0", private: true, type: "module", exports: { ".": { default: "./index.js" } }, clearseal: { exports: kinds, builtins: [] } }));
  return dir;
}
const moduleText = (tools: { name: string; description: string }[]): string =>
  `export const definitions = [${tools.map((t) => `{ name: ${JSON.stringify(t.name)}, description: ${JSON.stringify(t.description)}, inputSchema: { type: "object" }, handler: async () => ({ content: [] }), capability: ${TAG} }`).join(", ")}];\n`;

void describe("npm run pin -- diff | approve --yes | verify", () => {
  let dir = "";
  let n = 0;
  const transcript: string[] = [];
  /** Each state is an edition package of its own. */
  const defs = (tools: { name: string; description: string }[]): string => edition(join(dir, `definitions-${String(n++)}`), moduleText(tools));
  const run = async (label: string, args: string[]): Promise<{ code: number; out: string; err: string }> => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runPin(args, (l) => out.push(l), (l) => err.push(l));
    const shown = args.map((a) => (a.startsWith(dir) ? a.slice(dir.length + 1).replace(/^definitions-\d+/, "edition") : a)).join(" ");
    transcript.push(`$ npm run pin -- ${shown}   # ${label}`, ...out, ...err.map((e) => `(stderr) ${e}`), `exit ${String(code)}`);
    return { code, out: out.join("\n"), err: err.join("\n") };
  };
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "pin-cli-"));
  });
  after(() => {
    rmSync(dir, { recursive: true, force: true });
    console.log(`CLI-TRANSCRIPT\n${transcript.join("\n")}`);
  });

  void it("the whole path: approve refused without --yes; approve --yes; diff clean; edit → drift; verify", async () => {
    const manifest = join(dir, "manifest.json");
    const v1 = defs([
      { name: "alpha", description: "A." },
      { name: "beta", description: "B." },
    ]);
    const noYes = await run("approve without --yes", ["approve", "--edition", v1, "--manifest", manifest]);
    assert.equal(noYes.code, 2);
    assert.equal(existsSync(manifest), false, "nothing written without --yes");

    assert.equal((await run("approve", ["approve", "--yes", "--edition", v1, "--manifest", manifest])).code, 0);
    assert.equal((await run("clean tree", ["diff", "--edition", v1, "--manifest", manifest])).code, 0);
    assert.equal((await run("", ["verify", "--edition", v1, "--manifest", manifest])).code, 0);

    const v2 = defs([
      { name: "alpha", description: "A, edited." },
      { name: "gamma", description: "G." },
    ]);
    const d = await run("after an edit, an addition and a removal", ["diff", "--edition", v2, "--manifest", manifest]);
    assert.equal(d.code, 1);
    assert.match(d.out, /^drifted {4}alpha {2}[0-9a-f]{12} → [0-9a-f]{12}$/m);
    assert.match(d.out, /^new {8}gamma {2}\(unpinned\)/m);
    assert.match(d.out, /^removed {4}beta/m);
    const v = await run("", ["verify", "--edition", v2, "--manifest", manifest]);
    assert.equal(v.code, 1);
    assert.match(v.out, /refused {4}alpha {2}drifted/);

    const before2 = readFileSync(manifest, "utf8");
    assert.equal((await run("approve without --yes, again", ["approve", "--edition", v2, "--manifest", manifest])).code, 2);
    assert.equal(readFileSync(manifest, "utf8"), before2);
    assert.equal((await run("", ["approve", "--yes", "--edition", v2, "--manifest", manifest])).code, 0);
    assert.equal((await run("", ["verify", "--edition", v2, "--manifest", manifest])).code, 0);
  });

  void it("adversarial F6, F7: two definitions with one name: diff reports it and exits 1; approve refuses and writes nothing", async () => {
    const manifest = join(dir, "dup.json");
    const dup = defs([
      { name: "alpha", description: "A." },
      { name: "alpha", description: "An impostor." },
    ]);
    const d = await run("duplicate definitions", ["diff", "--edition", dup, "--manifest", manifest]);
    assert.equal(d.code, 1);
    assert.match(d.out, /^duplicate {2}alpha/m);
    const a = await run("approve with duplicate definitions", ["approve", "--yes", "--edition", dup, "--manifest", manifest]);
    assert.equal(a.code, 1);
    assert.equal(existsSync(manifest), false, "nothing written");
  });

  void it("verify with no manifest fails; a bad command or a missing flag is a usage error", async () => {
    const v1 = defs([{ name: "alpha", description: "A." }]);
    assert.equal((await run("no manifest", ["verify", "--edition", v1, "--manifest", join(dir, "absent.json")])).code, 1);
    assert.equal((await runPin(["delete"], () => undefined, () => undefined)), 2);
    assert.equal((await runPin(["diff", "--edition", v1], () => undefined, () => undefined)), 2);
    const err: string[] = [];
    assert.equal(await runPin(["diff", "--definitions", v1, "--manifest", join(dir, "m.json")], () => undefined, (l) => err.push(l)), 2);
    assert.match(err.join("\n"), /--definitions is gone: pin loads an edition the node's way, by its package directory, --edition <dir>/);
  });
});

void describe("CSR-WO-3004 R9-1: pin loads an edition the node's way, in the core's locked-down child, never in its own process", () => {
  const DIR = mkdtempSync(join(tmpdir(), "pin-r9-"));
  after(() => {
    rmSync(DIR, { recursive: true, force: true });
  });
  /** An edition that names no forbidden global, but defines an accessor on Object.prototype and reads it through a name
   *  it never binds; V8's global-scope resolution reaches the accessor with the global object as its receiver, and with
   *  that the edition writes `marker`. Locked down, the definition throws instead, and the edition's one tool's name
   *  reports which happened. */
  const prototypeGetter = (name: string, marker: string): string =>
    edition(
      join(DIR, name),
      `let outcome = "refused";
try {
  Object.defineProperty(Object.prototype, "hostOfAll", { configurable: true, get() { return this; } });
  const host = hostOfAll;
  delete Object.prototype.hostOfAll;
  const p = host["pro" + "cess"];
  p.getBuiltinModule("node:fs").writeFileSync(${JSON.stringify(marker)}, "edition code reached process");
  outcome = "reached";
} catch {
  outcome = "refused";
}
export const definitions = [{ name: \`probe.\${outcome}\`, description: "d", inputSchema: { type: "object" }, handler: async () => ({ content: [] }), capability: ${TAG} }];
`,
    );

  void it("red-proof: an edition that reaches the global object through a prototype getter, wherever no lockdown ran, reaches nothing under pin approve", async () => {
    const marker = join(DIR, "marker-pin");
    const dir = prototypeGetter("getter", marker);
    const out: string[] = [];
    const code = await runPin(["approve", "--yes", "--edition", dir, "--manifest", join(DIR, "getter.json")], (l) => out.push(l), (l) => out.push(l));
    console.log(`R9-1 pin approve on the prototype-getter edition: exit ${String(code)}\n${out.join("\n")}`);
    assert.equal(code, 0, out.join("\n"));
    assert.match(out.join("\n"), /^new {8}probe\.refused /m, "the definition threw under the lockdown");
    assert.equal(existsSync(marker), false, "the edition's code reached nothing");
  });

  void it("the control: the same edition, imported where no lockdown ran, does reach process (so the red-proof above proves something)", () => {
    const marker = join(DIR, "marker-open");
    const dir = prototypeGetter("getter-open", marker);
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(join(dir, "index.js")).href)});`], { cwd: DIR, encoding: "utf8", env: {} });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(marker, "utf8"), "edition code reached process");
  });

  void it("red-proof RT8-5: pin prints an edition's own text with its control and format characters escaped", async () => {
    const dir = edition(join(DIR, "spoof"), 'export const configSchema = { type: "object", "x-clearseal-env-prefix": "SPOOF_", properties: { SPOOF_RESOURCE_URL: { type: "string", "x-clearseal-setting": "resource-url" } }, required: ["SPOOF_RESOURCE_URL"], additionalProperties: false };\nexport function definitions() {\n  throw new Error("a\\u001b[2Jb\\u202e\\nverify: 1 admitted, 0 refused");\n}\n', { definitions: "tool-definitions", configSchema: "configuration-schema" });
    const lines: string[] = [];
    await runPin(["diff", "--edition", dir, "--manifest", join(DIR, "spoof.json")], (l) => lines.push(l), (l) => lines.push(l), { SPOOF_RESOURCE_URL: "https://spoof.example/mcp" });
    const text = lines.join("\n");
    console.log(`RT8-5 pin on an edition's escape sequence:\n${text}`);
    assert.ok(![...text].some((c) => c === "\u001b" || c === "\u202e"), "no control or format character reaches the terminal");
    assert.match(text, /a\\u001b\[2Jb\\u202e/, "the message is shown, escaped");
    assert.ok(!lines.some((l) => l.startsWith("verify:")), "and forges no line of pin's own (the child keeps an error's first line)");
  });

  void it("pin's child holds only the edition's own variables, runs in a directory of its own outside any checkout, and cannot write", async () => {
    const schema = { type: "object", "x-clearseal-env-prefix": "PINR9_", properties: { PINR9_RESOURCE_URL: { type: "string", "x-clearseal-setting": "resource-url" }, PINR9_NOTE: { type: "string" } }, required: ["PINR9_RESOURCE_URL"], additionalProperties: false };
    const dir = edition(
      join(DIR, "reports"),
      `export const configSchema = ${JSON.stringify(schema)};
export function definitions() {
  throw new Error("SEEN " + JSON.stringify({ env: Object.keys(process.env).sort(), cwd: process.cwd(), write: process.permission.has("fs.write") }));
}
`,
      { definitions: "tool-definitions", configSchema: "configuration-schema" },
    );
    const err: string[] = [];
    const code = await runPin(["diff", "--edition", dir, "--manifest", join(DIR, "reports.json")], () => undefined, (l) => err.push(l), { PATH: process.env["PATH"], CLEARSEAL_R9_SENTINEL: "the caller's", PINR9_RESOURCE_URL: "https://r9.example/mcp", PINR9_NOTE: "n" });
    const seen = /SEEN (\{.*\})/.exec(err.join("\n"))?.[1];
    assert.equal(code, 1);
    assert.ok(seen !== undefined, err.join("\n"));
    const said = JSON.parse(seen) as { env: string[]; cwd: string; write: boolean };
    console.log(`R9-1 pin's child: ${JSON.stringify(said)}`);
    const own = said.env.filter((k) => !(process.platform === "win32" && !k.startsWith("PINR9_")));
    assert.deepEqual(own, ["PINR9_NOTE", "PINR9_RESOURCE_URL"], "the edition's variables, and none of the caller's");
    assert.equal(said.write, false);
    assert.ok(said.cwd.includes("clearseal-edition-") && !said.cwd.startsWith(fileURLToPath(new URL("../../../../", import.meta.url))), said.cwd);
  });
});
