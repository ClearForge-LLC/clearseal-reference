// Every event name the core emits, read from its source (CSR-WO-2017 §1.1 item 2; audit/RULES.md AU-26).
//
// Why a static scan and not a registry. A registry is a second list a builder must remember to update: the
// same failure as the table itself. The emitters are the code, so the scan reads them. It is closed by two
// rules, each a finding when broken:
//   1. Every function whose first parameter is `event: string` is a seam, and its name is one of SEAMS (or one
//      of NOT_SEAMS, each with its reason). A new seam under a new name is a finding until it is listed.
//   2. Every call to a seam names its event by a string literal, by a conditional whose branches are string
//      literals, by `target.row` where the file declares `row` as a union of string literals, or passes through
//      the `event` parameter of an enclosing seam (never reassigned there). Anything else (a computed name) is a
//      finding.
//   3. A seam is only ever called, declared, handed to another seam-named slot, compared or `typeof`-checked. An
//      alias (`const a = audit`), `.call`, `.apply` or `.bind`, a renamed destructure (`{ audit: emit }`) and any
//      other use the scan cannot follow is a finding. A call through a parenthesised `a ?? b` of seams, an
//      element access by a seam's literal name, and `.append` with a literal name on any receiver are read as
//      seam calls.
// The scan reads syntax, not types: a seam handed out under a name it does not know, through code it accepts,
// is the limit. Rule 3 refuses the handing-out shapes it knows of.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

export const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

/** The names a seam goes by: a call to any of these is an emit. */
export const SEAMS: ReadonlySet<string> = new Set(["audit", "onEvent", "#audit", "#event", "append", "#appendMirrored", "auditNode", "#appendRow"]);

/** Functions whose first parameter is `event: string` that are not seams into the store, and why. */
export const NOT_SEAMS: Readonly<Record<string, string>> = Object.freeze({
  renderAuditLine: "formats the stderr line of the development sink; writes nothing",
  stderr: "node/start.ts: the stderr line, used as the seam only in seam-only mode (no store) and for the one line written when the store itself fails",
  shapeRow: "audit/policy.ts: the table's own lookup",
});

/** Values that share a seam's name but are not seams, by `file::expression`, and why. */
export const NOT_SEAM_VALUES: Readonly<Record<string, string>> = Object.freeze({
  "packages/core/src/node/start.ts::settings.audit": "the snapshot's audit settings (AuditMode): data, not a function",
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
  if (ts.isParenthesizedExpression(expr)) return calleeName(expr.expression);
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  if (ts.isElementAccessExpression(expr) && ts.isStringLiteralLike(expr.argumentExpression)) return expr.argumentExpression.text;
  // `(options.audit ?? stderr)(event, fields)`: a seam, whichever operand runs.
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return calleeName(expr.left);
  return undefined;
}

/** A reference to a seam by name: `audit`, `x.audit`, `this.#audit`. */
function seamReference(n: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(n)) return SEAMS.has(n.name.text);
  if (ts.isIdentifier(n)) {
    const p = n.parent;
    // A property access's name is judged with the access; a declaration's name is no reference.
    if (ts.isPropertyAccessExpression(p) && p.name === n) return false;
    if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isPropertySignature(p) || ts.isMethodDeclaration(p) || ts.isMethodSignature(p) || ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p) || ts.isBindingElement(p) || ts.isShorthandPropertyAssignment(p)) && p.name === n) return false;
    if (ts.isBindingElement(p) && p.propertyName === n) return false;
    return SEAMS.has(n.text);
  }
  return false;
}

const COMPARISONS = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);

/** The name of the parameter at `index` of the function or class constructor the call names, declared in the same
 *  file; undefined if the scan cannot find one. */
function parameterName(call: ts.CallExpression | ts.NewExpression, index: number): string | undefined {
  const callee = calleeName(call.expression);
  if (callee === undefined) return undefined;
  let found: string | undefined;
  const visit = (n: ts.Node): void => {
    if (found !== undefined) return;
    let params: ts.NodeArray<ts.ParameterDeclaration> | undefined;
    if (ts.isFunctionDeclaration(n) && n.name?.text === callee) params = n.parameters;
    if (ts.isClassDeclaration(n) && n.name?.text === callee) params = n.members.find((m): m is ts.ConstructorDeclaration => ts.isConstructorDeclaration(m))?.parameters;
    if (params !== undefined) found = params[index]?.name.getText() ?? "";
    ts.forEachChild(n, visit);
  };
  visit(call.getSourceFile());
  return found;
}

/** Rule 3: a seam reference the scan can follow. */
function followable(ref: ts.Node): boolean {
  let r: ts.Node = ref;
  let p = r.parent;
  while (ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p) || (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)) {
    r = p;
    p = p.parent;
  }
  if (ts.isCallExpression(p) && p.expression === r) return true;
  // A member of the value: data under a seam's name (`settings.audit.mode`), unless it calls the seam indirectly.
  if (ts.isPropertyAccessExpression(p) && p.expression === r) return !["call", "apply", "bind"].includes(p.name.text);
  // An argument to a function or class of the same file whose parameter at that place has a seam's name.
  if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.arguments?.includes(r as ts.Expression) === true) return SEAMS.has(parameterName(p, p.arguments.indexOf(r as ts.Expression)) ?? "");
  if (ts.isTypeOfExpression(p)) return true;
  if (ts.isBinaryExpression(p) && COMPARISONS.has(p.operatorToken.kind)) return true;
  const slot = (name: ts.Node): boolean => SEAMS.has(name.getText().replace(/^this\./, ""));
  if ((ts.isPropertyAssignment(p) || ts.isVariableDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isParameter(p)) && p.initializer === r) return slot(p.name);
  if (ts.isShorthandPropertyAssignment(p)) return true;
  if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) return p.left === r || slot(ts.isPropertyAccessExpression(p.left) ? p.left.name : p.left);
  return false;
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

/** Whether `event` here is the parameter of an enclosing seam (only a seam forwards an event). */
function enclosingSeamPassesEvent(n: ts.Node): boolean {
  for (let p: ts.Node | undefined = n.parent; p !== undefined; p = p.parent) {
    if (ts.isFunctionLike(p) && isEventParam(p)) {
      const name = declName(p);
      return name !== undefined && SEAMS.has(name);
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
    if (seamReference(n) && !followable(n) && !Object.hasOwn(NOT_SEAM_VALUES, `${file}::${n.getText(sf)}`)) findings.push(`${where(n)}: the seam ${n.getText(sf)} is used where the scan cannot follow it (an alias, .call, .apply or .bind, or a value handed on): call it, or hand it to a seam-named slot`);
    if (ts.isBindingElement(n) && n.propertyName !== undefined && SEAMS.has(n.propertyName.getText(sf)) && !SEAMS.has(n.name.getText(sf))) findings.push(`${where(n)}: the seam ${n.propertyName.getText(sf)} is destructured under another name`);
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left) && n.left.text === "event" && enclosingSeamPassesEvent(n)) findings.push(`${where(n)}: a seam's \`event\` is reassigned before it is passed on`);
    if (ts.isCallExpression(n)) {
      const callee = calleeName(n.expression);
      const first = n.arguments[0];
      // `append` is also an anchor's (a checkpoint line): on any other receiver it is a seam only when it names an event.
      const isAppend = callee === "append" && first !== undefined && ((ts.isPropertyAccessExpression(n.expression) && ["this", "store"].includes(n.expression.expression.getText(sf))) || literalNames(first) !== undefined || (ts.isIdentifier(first) && first.text === "event"));
      if (callee !== undefined && SEAMS.has(callee) && (callee !== "append" || isAppend) && first !== undefined) {
        let names = literalNames(first);
        if (names === undefined && ts.isPropertyAccessExpression(first) && first.name.text === "row" && first.expression.getText(sf) === "target" && rows.length > 0) names = rows;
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
