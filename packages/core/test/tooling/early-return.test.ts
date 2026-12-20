// CSR-WO-3003 R7: a test never passes by returning early on a platform it does not cover. A platform's test elsewhere is
// a declared skip (test/fixtures/platform.ts, scripts/declared-skips.mjs) or asserts the refusal the code defines there.
// This reads every test file, and the helpers under packages/*/test/, with the TypeScript compiler and fails on a bare
// `return` inside an `if` that reads the platform, when no assertion ran before it in that function or one follows it.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import ts from "typescript";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

/** The call that reads the platform: `process.platform`, `os.platform()`, `platform()`. */
const readsPlatformDirectly = (node: ts.Node): boolean => {
  if (ts.isPropertyAccessExpression(node)) {
    if (node.name.text === "platform" && ts.isIdentifier(node.expression) && node.expression.text === "process") return true;
    if (node.name.text === "platform" && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "env") return false;
  }
  if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "process") {
    return ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === "platform";
  }
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (ts.isIdentifier(callee) && callee.text === "platform") return true;
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === "platform") return true;
  }
  return false;
};

const mentions = (root: ts.Node, derived: ReadonlySet<string>): boolean => {
  let found = false;
  const visit = (n: ts.Node): void => {
    if (found) return;
    if (readsPlatformDirectly(n) || (ts.isIdentifier(n) && derived.has(n.text))) { found = true; return; }
    ts.forEachChild(n, visit);
  };
  visit(root);
  return found;
};

const isFunctionLike = (n: ts.Node): n is ts.FunctionLikeDeclaration =>
  ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n) ||
  ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n);

/** Whether `e` is a platform condition or value: a read of the platform, a name derived from it (called with no
 *  argument, if a function), or a comparison, negation, conjunction or choice built from those. A call that merely
 *  passes the platform on as an argument is not one, so the taint does not run through every helper that uses a path. */
const platformValue = (e: ts.Node, derived: ReadonlySet<string>): boolean => {
  if (readsPlatformDirectly(e)) return true;
  if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e)) return platformValue(e.expression, derived);
  if (ts.isIdentifier(e)) return derived.has(e.text);
  if (ts.isCallExpression(e)) return e.arguments.length === 0 && ts.isIdentifier(e.expression) && derived.has(e.expression.text);
  if (ts.isPrefixUnaryExpression(e)) return platformValue(e.operand, derived);
  if (ts.isBinaryExpression(e)) return platformValue(e.left, derived) || platformValue(e.right, derived);
  if (ts.isConditionalExpression(e)) return platformValue(e.condition, derived) || platformValue(e.whenTrue, derived) || platformValue(e.whenFalse, derived);
  return false;
};

/** The names a source binds to something derived from the platform: `const WIN = process.platform === "win32"`, `const onWindows = () => ...`. */
const derivedNames = (sf: ts.SourceFile, known: ReadonlySet<string>): Set<string> => {
  const names = new Set(known);
  const bodyValue = (body: ts.Node): boolean => {
    if (!ts.isBlock(body)) return platformValue(body, names);
    return body.statements.some((st) => ts.isReturnStatement(st) && st.expression !== undefined && platformValue(st.expression, names));
  };
  for (let again = true; again;) {
    again = false;
    const visit = (n: ts.Node): void => {
      let name: string | undefined;
      let holds = false;
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer !== undefined) {
        name = n.name.text;
        const init = n.initializer;
        holds = ts.isArrowFunction(init) || ts.isFunctionExpression(init) ? bodyValue(init.body) : platformValue(init, names);
      } else if (ts.isFunctionDeclaration(n) && n.name !== undefined && n.body !== undefined) { name = n.name.text; holds = bodyValue(n.body); }
      if (name !== undefined && holds && !names.has(name)) { names.add(name); again = true; }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return names;
};

/** An assertion: `assert(...)`, `assert.x(...)`, `t.assert.x(...)`, `expect(...)`. */
const isAssertion = (n: ts.Node): boolean => {
  if (!ts.isCallExpression(n)) return false;
  let callee: ts.Expression = n.expression;
  for (;;) {
    if (ts.isIdentifier(callee)) return callee.text === "assert" || callee.text === "expect";
    if (ts.isPropertyAccessExpression(callee)) {
      if (callee.name.text === "assert") return true;
      callee = callee.expression;
    } else if (ts.isCallExpression(callee) || ts.isNonNullExpression(callee) || ts.isParenthesizedExpression(callee) || ts.isAwaitExpression(callee)) callee = callee.expression;
    else return false;
  }
};

/** Walk `root` without entering a nested function. */
const walkOwn = (root: ts.Node, each: (n: ts.Node) => void): void => {
  const visit = (n: ts.Node): void => { each(n); if (!isFunctionLike(n)) ts.forEachChild(n, visit); };
  ts.forEachChild(root, visit);
};

/** The bare returns inside a platform `if` that no assertion precedes in its function, or that skip an assertion which
 *  follows it, as `file:line`. */
export const earlyReturns = (file: string, text: string, knownDerived: ReadonlySet<string> = new Set()): string[] => {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const derived = derivedNames(sf, knownDerived);
  const out: string[] = [];
  const check = (fn: ts.FunctionLikeDeclaration): void => {
    if (fn.body === undefined) return;
    const assertions: number[] = [];
    const skips: number[] = [];
    walkOwn(fn.body, (n) => {
      if (isAssertion(n)) assertions.push(n.getStart(sf));
      else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "skip") skips.push(n.getStart(sf));
    });
    walkOwn(fn.body, (n) => {
      if (!ts.isIfStatement(n) || !mentions(n.expression, derived)) return;
      for (const branch of [n.thenStatement, n.elseStatement]) {
        if (branch === undefined) continue;
        const returns = (r: ts.Node): void => {
          // Offending: no assertion before it, or one after it that this platform never reaches; a branch that asserts first is fine.
          const at = r.getStart(sf);
          // A branch that asserts, or skips, before its return is asserting what this platform does instead.
          const branchStart = branch.getStart(sf);
          const covered = [...assertions, ...skips].some((k) => k >= branchStart && k < at);
          if (ts.isReturnStatement(r) && r.expression === undefined && !covered && !skips.some((k) => k < at) && (!assertions.some((a) => a < at) || assertions.some((a) => a > at))) {
            out.push(`${file}:${String(sf.getLineAndCharacterOfPosition(r.getStart(sf)).line + 1)}`);
          }
          if (!isFunctionLike(r)) ts.forEachChild(r, returns);
        };
        returns(branch);
      }
    });
  };
  const visit = (n: ts.Node): void => { if (isFunctionLike(n)) check(n); ts.forEachChild(n, visit); };
  visit(sf);
  return [...new Set(out)];
};

const SKIPPED_DIRS = new Set(["node_modules", "dist", ".git", "coverage"]);
const walkFiles = (dir: string, out: string[] = []): string[] => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED_DIRS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
};
const rel = (p: string): string => relative(ROOT, p).split(sep).join("/");

/** Every test file under packages/, spikes/, scripts/ and .github/scripts/, and every helper under packages/<name>/test/. */
const scanned = (): string[] => {
  const all: string[] = [];
  for (const top of ["packages", "spikes", "scripts", ".github/scripts"]) {
    try { walkFiles(join(ROOT, top), all); } catch { /* a root this checkout has not */ }
  }
  return all.map(rel).filter((f) => {
    if (!/\.(ts|mjs)$/.test(f) || f.endsWith(".d.ts")) return false;
    if (/\.test\.(ts|mjs)$/.test(f)) return true;
    return /^packages\/[^/]+\/test\//.test(f);
  }).sort();
};

void describe("CSR-WO-3003 R7: no test passes by returning early on a platform it does not cover", () => {
  void it("a return before any assertion, inside an if that reads process.platform, is found", () => {
    const src = 'import { it } from "node:test";\nit("x", () => {\n  if (process.platform === "win32") return;\n  assert.ok(true);\n});\n';
    assert.deepEqual(earlyReturns("direct.test.ts", src), ["direct.test.ts:3"]);
  });

  void it("one through a local constant, and through a local helper, is found", () => {
    const src = 'const WIN = process.platform === "win32";\nconst onWindows = () => WIN;\nit("a", () => {\n  if (WIN) return;\n  assert.ok(true);\n});\nit("b", () => {\n  if (onWindows()) return;\n  assert.ok(true);\n});\nit("c", () => {\n  if (os.platform() === "linux") return;\n  assert.ok(true);\n});\n';
    assert.deepEqual(earlyReturns("const.test.ts", src), ["const.test.ts:4", "const.test.ts:8", "const.test.ts:12"]);
  });

  void it("one inside a block, and one in the else branch, is found however the source is formatted", () => {
    const src = 'it("a", () => {\n  if (process.platform === "win32") {\n    return;\n  }\n  assert.ok(true);\n});\nit("b", () => { if (process.platform !== "win32") { go(); } else { return } });\nit("c", () => {\n  if (\n    process.platform === "win32"\n  )\n    return;\n});\n';
    assert.deepEqual(earlyReturns("block.test.ts", src), ["block.test.ts:3", "block.test.ts:7", "block.test.ts:12"]);
  });

  void it("one after an await but before any assertion is found", () => {
    const src = 'it("x", async () => {\n  const r = await setup();\n  if (process.platform === "win32") return;\n  assert.equal(r, 1);\n});\n';
    assert.deepEqual(earlyReturns("await.test.ts", src), ["await.test.ts:3"]);
  });

  void it("one in a helper a test calls is found", () => {
    const src = 'async function helper() {\n  if (process.platform === "win32") return;\n  assert.ok(true);\n}\nit("x", async () => { await helper(); });\n';
    assert.deepEqual(earlyReturns("helper.test.ts", src), ["helper.test.ts:2"]);
  });

  void it("one between assertions, that skips the rest on its platform, is found", () => {
    const src = 'it("x", () => {\n  assert.ok(true);\n  if (process.platform === "win32") return;\n  assert.ok(true);\n});\n';
    assert.deepEqual(earlyReturns("between.test.ts", src), ["between.test.ts:3"]);
  });

  void it("a return after the last assertion is allowed, and so is one that follows a skip", () => {
    const src = 'it("x", () => {\n  assert.ok(true);\n  if (process.platform === "win32") return;\n});\nit("y", (t) => {\n  t.assert.ok(1);\n  if (process.platform === "win32") return;\n});\nit("z", (t) => {\n  if (process.platform === "win32") { t.skip("no"); return; }\n  assert.ok(1);\n});\n';
    assert.deepEqual(earlyReturns("after.test.ts", src), []);
  });

  void it("a return inside an if that does not read the platform is allowed", () => {
    const src = 'it("x", () => {\n  if (process.env.CI === "1") return;\n  if (typeof x === "undefined") { return; }\n  assert.ok(true);\n});\n';
    assert.deepEqual(earlyReturns("other.test.ts", src), []);
  });

  void it("a platform if with no return, or a return of a value, is allowed", () => {
    const src = 'const f = () => { if (process.platform === "win32") return "a"; return "b"; };\nit("x", () => {\n  if (process.platform === "win32") { assert.ok(1); } else { assert.ok(2); }\n});\n';
    assert.deepEqual(earlyReturns("fine.test.ts", src), []);
  });

  void it("every test file and test helper in the tree is free of one: each is a declared skip or asserts the refusal", () => {
    const files = scanned();
    assert.ok(files.length > 50, `scanned only ${String(files.length)} files`);
    const texts = new Map(files.map((f) => [f, readFileSync(join(ROOT, f), "utf8")]));
    // A name a file exports that is derived from the platform still reads it where another file imports it by name.
    const exported = new Set<string>();
    for (const [f, t] of texts) {
      const sf = ts.createSourceFile(f, t, ts.ScriptTarget.Latest, true);
      const own = derivedNames(sf, new Set());
      for (const st of sf.statements) {
        if (ts.isVariableStatement(st) && st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) === true) {
          for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && own.has(d.name.text)) exported.add(d.name.text);
        } else if (ts.isFunctionDeclaration(st) && st.name !== undefined && own.has(st.name.text) && st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) === true) exported.add(st.name.text);
      }
    }
    const importedFrom = (f: string, t: string): Set<string> => {
      const sf = ts.createSourceFile(f, t, ts.ScriptTarget.Latest, true);
      const names = new Set<string>();
      for (const st of sf.statements) {
        const nb = ts.isImportDeclaration(st) ? st.importClause?.namedBindings : undefined;
        if (nb !== undefined && ts.isNamedImports(nb)) for (const el of nb.elements) if (exported.has((el.propertyName ?? el.name).text)) names.add(el.name.text);
      }
      return names;
    };
    const offenders = files.flatMap((f) => earlyReturns(f, texts.get(f) ?? "", importedFrom(f, texts.get(f) ?? "")));
    assert.deepEqual(offenders, [], `a platform test returned early before any assertion (declare the skip, or assert the refusal): ${offenders.join(", ")}`);
  });
});
