// Every event name the core emits, read from its source (CSR-WO-2017 §1.1 item 2; audit/RULES.md AU-26).
//
// Why a static scan and not a registry. A registry is a second list a builder must remember to update: the
// same failure as the table itself. The emitters are the code, so the scan reads them. It is closed by two
// rules, each a finding when broken:
//   1. Every function whose first parameter is `event: string` is a seam, and its name is one of SEAMS (or one
//      of NOT_SEAMS, each with its reason). A new seam under a new name is a finding until it is listed.
//   2. Every call to a seam names its event by a string literal, by a conditional whose branches are string
//      literals, by `<x>.row` where the file declares `row` as a union of string literals, or passes through
//      the `event` parameter of an enclosing seam. Anything else (a computed name) is a finding.
// What it does not see: an event built by a function outside these shapes and handed to a seam through a
// variable is refused by rule 2, never missed. Code that reaches the store without a seam (a handler holding
// the store object) does not exist in the core: the store is held by node/start.ts only.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

export const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

/** The names a seam goes by: a call to any of these is an emit. */
export const SEAMS: ReadonlySet<string> = new Set(["audit", "onEvent", "#audit", "#event", "append"]);

/** Functions whose first parameter is `event: string` that are not seams into the store, and why. */
export const NOT_SEAMS: Readonly<Record<string, string>> = Object.freeze({
  renderAuditLine: "formats the stderr line of the development sink; writes nothing",
  stderr: "node/start.ts: the stderr line, used as the seam only in seam-only mode (no store) and for the one line written when the store itself fails",
  shapeRow: "audit/policy.ts: the table's own lookup",
});

export interface Emit {
  readonly file: string;
  readonly line: number;
  /** The event names this call can emit. */
  readonly names: readonly string[];
  /** The literal field keys the call passes (its own object, and for a `#event` wrapper the wrapper's too).
   *  Keys behind a spread of a variable are not seen and are listed in `opaque`. */
  readonly keys: readonly string[];
  readonly opaque: readonly string[];
}

export interface Scan {
  readonly emits: readonly Emit[];
  readonly findings: readonly string[];
}

function sourceFiles(): string[] {
  const out: string[] = [];
  for (const pkg of readdirSync(join(ROOT, "packages"))) {
    const walk = (dir: string): void => {
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith(".ts") && !e.name.endsWith(".d.ts")) out.push(p);
      }
    };
    walk(join(ROOT, "packages", pkg, "src"));
  }
  return out.sort();
}

function calleeName(expr: ts.Expression): string | undefined {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  return undefined;
}

function declName(node: ts.Node): string | undefined {
  const p = node.parent;
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isMethodSignature(node)) && node.name !== undefined) return node.name.getText();
  if (ts.isFunctionTypeNode(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    let q: ts.Node = p;
    while (ts.isParenthesizedExpression(q) || ts.isUnionTypeNode(q) || ts.isParenthesizedTypeNode(q) || ts.isBinaryExpression(q)) q = q.parent;
    if (ts.isPropertySignature(q) || ts.isPropertyDeclaration(q) || ts.isPropertyAssignment(q) || ts.isVariableDeclaration(q) || ts.isParameter(q)) return q.name.getText();
  }
  return undefined;
}

function isEventParam(fn: ts.SignatureDeclarationBase): boolean {
  const first = fn.parameters[0];
  if (first === undefined || !ts.isIdentifier(first.name) || first.name.text !== "event") return false;
  // An untyped `event` (an arrow passed where a seam is expected) takes its type from the seam it is passed as.
  return first.type === undefined || first.type.kind === ts.SyntaxKind.StringKeyword;
}

/** String-literal members of `row`'s union type, wherever the file declares a member named `row`. */
function rowUnion(sf: ts.SourceFile): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if ((ts.isPropertySignature(n) || ts.isPropertyDeclaration(n)) && n.name.getText(sf) === "row" && n.type !== undefined && ts.isUnionTypeNode(n.type)) {
      for (const t of n.type.types) if (ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal)) out.push(t.literal.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

function literalNames(arg: ts.Expression): string[] | undefined {
  let a = arg;
  while (ts.isParenthesizedExpression(a)) a = a.expression;
  if (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) return [a.text];
  if (ts.isConditionalExpression(a)) {
    const x = literalNames(a.whenTrue);
    const y = literalNames(a.whenFalse);
    return x === undefined || y === undefined ? undefined : [...x, ...y];
  }
  return undefined;
}

/** Literal keys of an object argument, through spreads of literals and conditionals; opaque spreads named. */
function objectKeys(arg: ts.Expression | undefined, sf: ts.SourceFile, keys: string[], opaque: string[]): void {
  if (arg === undefined) return;
  let a = arg;
  while (ts.isParenthesizedExpression(a)) a = a.expression;
  if (ts.isConditionalExpression(a)) {
    objectKeys(a.whenTrue, sf, keys, opaque);
    objectKeys(a.whenFalse, sf, keys, opaque);
    return;
  }
  if (!ts.isObjectLiteralExpression(a)) {
    opaque.push(a.getText(sf));
    return;
  }
  for (const p of a.properties) {
    if (ts.isSpreadAssignment(p)) objectKeys(p.expression, sf, keys, opaque);
    else if (p.name !== undefined) keys.push(ts.isStringLiteral(p.name) ? p.name.text : p.name.getText(sf));
  }
}

/** The fields a `#event(name, entry, fields)` wrapper adds: the keys of its own seam call in the same file. */
function wrapperKeys(sf: ts.SourceFile): { keys: string[]; opaque: string[] } {
  const keys: string[] = [];
  const opaque: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isMethodDeclaration(n) && n.name.getText(sf) === "#event" && n.body !== undefined) {
      const inner = (m: ts.Node): void => {
        if (ts.isCallExpression(m) && calleeName(m.expression) === "onEvent") objectKeys(m.arguments[1], sf, keys, opaque);
        ts.forEachChild(m, inner);
      };
      inner(n.body);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  // The wrapper's own `...fields` is the call's third argument, read at each call.
  return { keys, opaque: opaque.filter((o) => o !== "fields") };
}

function enclosingSeamPassesEvent(n: ts.Node): boolean {
  for (let p: ts.Node | undefined = n.parent; p !== undefined; p = p.parent) {
    if (ts.isFunctionLike(p) && isEventParam(p)) {
      const name = declName(p);
      return name !== undefined && (SEAMS.has(name) || Object.hasOwn(NOT_SEAMS, name));
    }
  }
  return false;
}

/** Scans one source text. Exported for the planted fixtures that prove the scan can fail. */
export function scanText(file: string, text: string): Scan {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const emits: Emit[] = [];
  const findings: string[] = [];
  const rows = rowUnion(sf);
  const wrapper = wrapperKeys(sf);
  const where = (n: ts.Node): string => `${file}:${String(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1)}`;
  const visit = (n: ts.Node): void => {
    if (ts.isFunctionLike(n) && isEventParam(n)) {
      const name = declName(n);
      if (name === undefined || (!SEAMS.has(name) && !Object.hasOwn(NOT_SEAMS, name))) findings.push(`${where(n)}: a function taking \`event\` as ${name ?? "(anonymous)"} is not a known seam: list it in SEAMS or NOT_SEAMS`);
    }
    if (ts.isCallExpression(n)) {
      const callee = calleeName(n.expression);
      const first = n.arguments[0];
      const isAppend = callee === "append" && ts.isPropertyAccessExpression(n.expression) && ["this", "store"].includes(n.expression.expression.getText(sf));
      if (callee !== undefined && SEAMS.has(callee) && (callee !== "append" || isAppend) && first !== undefined) {
        let names = literalNames(first);
        if (names === undefined && ts.isPropertyAccessExpression(first) && first.name.text === "row" && rows.length > 0) names = rows;
        if (names === undefined) {
          if (ts.isIdentifier(first) && first.text === "event" && enclosingSeamPassesEvent(n)) {
            ts.forEachChild(n, visit);
            return;
          }
          findings.push(`${where(n)}: ${callee}(${first.getText(sf)}, …) names its event by a computed value`);
        } else {
          const keys: string[] = [];
          const opaque: string[] = [];
          if (callee === "#event") {
            objectKeys(n.arguments[2], sf, keys, opaque);
            keys.push(...wrapper.keys);
            opaque.push(...wrapper.opaque);
          } else objectKeys(n.arguments[1], sf, keys, opaque);
          emits.push({ file, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, names, keys: [...new Set(keys)], opaque });
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { emits, findings };
}

/** Scans every package's src. */
export function scanSources(): Scan {
  const emits: Emit[] = [];
  const findings: string[] = [];
  for (const f of sourceFiles()) {
    const r = scanText(relative(ROOT, f).split("\\").join("/"), readFileSync(f, "utf8"));
    emits.push(...r.emits);
    findings.push(...r.findings);
  }
  return { emits, findings };
}
