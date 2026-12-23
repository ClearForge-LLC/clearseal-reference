// CSR-WO-3004a (R13): the child crossing.test.ts starts, so a use of freed memory, if the cage ever gave native work a
// handler's buffer again, aborts this process and not the test runner. It serves the crossing tools through the core's
// HTTP transport, with the pin gate and a RecordingCage per call, as a node serves an edition's, and calls each named in
// argv[3] (JSON: [name, arguments] pairs) in turn; while each runs, a second client asks for the tool list. It prints one line per
// call: `RESULT <name> <status> <the result's text>`. argv[2]: a scratch root of its own. Started with --expose-gc, so
// the tools' detaching routes collect what they dropped at once.

import { mkdirSync, writeFileSync } from "node:fs";
import process from "node:process";

import { DEFAULT_LIMITS } from "../../src/transport/config.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { startTransport } from "../../src/transport/server.ts";
import { crossingTools } from "../fixtures/crossing-tools.ts";
import { pinForTest } from "../fixtures/pin.ts";
import { modern, TestBearerVerifier } from "../transport/helpers.ts";

const root = process.argv[2] as string;
const calls = JSON.parse(process.argv[3] as string) as [string, Record<string, unknown>][];
mkdirSync(`${root}/sub`, { recursive: true });
writeFileSync(`${root}/a.txt`, "a regular file\n");
writeFileSync(`${root}/out.bin`, ".".repeat(65536));

const t = await startTransport({ registry: pinForTest(crossingTools(root), compileSchema, DEFAULT_LIMITS, true), serverInfo: { name: "crossing", version: "0" }, verifier: new TestBearerVerifier(), config: { limits: DEFAULT_LIMITS } });
try {
  for (const [name, args] of calls) {
    const call = modern(t, "tools/call", { name, arguments: args });
    const other = modern(t, "tools/list", { cursor: "ANOTHER-CLIENT-0123456789abcdef" });
    const [res] = await Promise.all([call, other]);
    const json = res.json as { result?: { content?: { text?: string }[] } } | undefined;
    console.log(`RESULT ${name} ${String(res.status)} ${json?.result?.content?.[0]?.text ?? res.text.slice(0, 200)}`);
  }
} finally {
  await t.close();
}
