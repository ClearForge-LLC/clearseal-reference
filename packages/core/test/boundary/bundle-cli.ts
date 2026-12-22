// The supply boundary over a bundle, as the operator runs it before installing (CSR-WO-3004 R5, rule (j); release/RULES.md
// RI-41): `npm run boundary -- <bundle directory>`, from this repository at the release's commit. It prints each finding,
// and exits 1 on any, 0 on none, 2 on a usage error. A finding can carry the edition's own text (a file name, an export's
// name, a message it threw), so each is printed with its control and format characters escaped (RT8-5; release RI-28).

import { resolve } from "node:path";
import process from "node:process";

import { printable } from "../../src/release/digest.ts";
import { checkBundle } from "./supply-boundary.ts";

const [dir, ...rest] = process.argv.slice(2);
if (dir === undefined || rest.length > 0) {
  console.error("usage: npm run boundary -- <bundle directory>");
  process.exitCode = 2;
} else {
  const findings = checkBundle(resolve(dir));
  for (const f of findings) console.log(printable(`${f.file}: ${f.rule}: ${f.detail}`));
  console.log(`supply boundary: ${findings.length === 0 ? "the bundle passes" : `${String(findings.length)} finding(s); do not install it`}`);
  process.exitCode = findings.length === 0 ? 0 : 1;
}
