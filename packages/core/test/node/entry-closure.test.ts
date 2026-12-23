// CSR-WO-2019 part B (release/RULES.md RI-18): what the node's entry evaluates before its release check is the verifier,
// and nothing else of the core. The built entry's static imports are followed, as Node evaluates them, through the
// TypeScript parser: every module reached must be one this list names, and nothing but a node built-in may come from
// outside the core. A static import of start.js, settings.js or z-schema added to the entry, or to anything it
// reaches, fails here. The behaviour is proven in a real release tree (release-start.test.ts). The package must be
// built first (`npm run check` builds before it tests).

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import ts from "typescript";

const DIST = fileURLToPath(new URL("../../dist/", import.meta.url));

/** The verifier: the release check and the audit store that records a refusal (FEEDBACK §0). */
const VERIFIER: readonly string[] = [
  "audit/chain.js",
  "audit/config.js",
  "audit/digest.js",
  "audit/files.js",
  // CSR-WO-3003 §2: the journal anchor and the row mirror (AU-28, AU-29): a refusal's row goes through them under
  // AUDIT_ANCHOR_SINK=stdout-journal. node:fs only.
  "audit/journal.js",
  "audit/policy.js",
  "audit/signer.js",
  "audit/store.js",
  "audit/verify.js",
  "capability/fields.js",
  // CSR-WO-3003 R1: the built-ins captured at load (SYS-13), for canonical.js's unit-name check. It imports nothing
  // and only reads built-ins, so evaluating it before the check loads nothing the check covers.
  "containment/own.js",
  "node/cli.js",
  "node/manifest-file.js",
  // CSR-WO-3004 R12-3: the one name rule for an edition, which the release check's edition walk reads (RI-46). It imports
  // only the strict JSON reader and the release digest, both above; no parser.
  "node/edition-name.js",
  "node/names.js",
  "pinning/canonical.js",
  "pinning/manifest-error.js",
  "release/bundle.js",
  "release/digest.js",
  "release/keys.js",
  "release/mounts.js",
  "release/sign.js",
  "release/start-check.js",
  "release/tree-check.js",
  "transport/json.js",
  "transport/jsonrpc.js",
  "transport/request-state.js",
];

/** Every static import and re-export a module evaluates (an `import type` is erased from the built file). */
function staticSpecifiers(file: string): string[] {
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const out: string[] = [];
  for (const s of sf.statements) {
    if ((ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) && s.moduleSpecifier !== undefined && ts.isStringLiteral(s.moduleSpecifier)) out.push(s.moduleSpecifier.text);
  }
  return out;
}

/** The static closure of `entry`: the core's modules by their path under dist, and every specifier from outside it. */
function closure(entry: string): { modules: string[]; outside: string[] } {
  const seen = new Set<string>();
  const outside = new Set<string>();
  const walk = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const spec of staticSpecifiers(file)) {
      if (spec.startsWith("./") || spec.startsWith("../")) walk(resolve(dirname(file), spec));
      else outside.add(spec);
    }
  };
  walk(entry);
  return { modules: [...seen].map((f) => relative(DIST, f).split(sep).join("/")).sort(), outside: [...outside].sort() };
}

void describe("the entry evaluates the verifier before its check, and nothing else of the core (RI-18)", () => {
  void it("the built entry's static import closure is the verifier's list, and nothing outside the core but node built-ins", () => {
    const entry = join(DIST, "node", "cli.js");
    assert.ok(existsSync(entry), "packages/core/dist is missing: build before this test");
    const { modules, outside } = closure(entry);
    assert.deepEqual(modules, [...VERIFIER].sort(), "the modules evaluated before the release check");
    assert.deepEqual(outside.filter((s) => !s.startsWith("node:")), [], "no package outside the core (z-schema above all) before the check");
    // The rest of the core is reached only by import() after the check: start.js and settings.js are not in the closure.
    for (const late of ["node/start.js", "node/settings.js", "transport/schema.js", "pinning/manifest.js", "node/edition-check.js"]) assert.ok(!modules.includes(late), `${late} is evaluated only after the check`);
  });
});
