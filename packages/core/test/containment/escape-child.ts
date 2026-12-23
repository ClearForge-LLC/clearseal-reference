// CSR-WO-3004a round 2 (FEEDBACK F114): the child escape.test.ts starts. It locks its process down as the node does,
// serves the escape tools through the core's HTTP transport with the pin gate and a RecordingCage per call, and calls
// escape_control, escape_close, then escape_control again; between the two controls it takes a connection handle of
// its own (no cage involved) and tries to replace the reads and writes every stream handle of the process shares,
// and its own handle's connect. Audit rows go to standard error, a pipe, as a node's do. It prints
// `RESULT <name> <status> <text>`, `LAYER <name> <outcome>`, `ECHO <text>` and, last, `OUTSIDE <connections>`: how many
// connections reached the port no domain names. Loopback only, on ports the system picks. Run from a file with
// --disallow-code-generation-from-strings. argv[2]: a scratch root of its own.

import { writeFileSync } from "node:fs";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import process from "node:process";

import { lockDown } from "../../src/node/lockdown.ts";
import { DEFAULT_LIMITS } from "../../src/transport/config.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { startTransport } from "../../src/transport/server.ts";
import { escapeTools } from "../fixtures/escape-tools.ts";
import { pinForTest } from "../fixtures/pin.ts";
import { modern, TestBearerVerifier } from "../transport/helpers.ts";

const root = process.argv[2] as string;
writeFileSync(`${root}/a.txt`, "a regular file\n");
const listen = (srv: ReturnType<typeof createServer>): Promise<number> => new Promise((resolve) => srv.listen(0, "127.0.0.1", () => resolve((srv.address() as AddressInfo).port)));
const echo = createServer((s) => s.on("data", (d) => s.write(d)).on("error", () => undefined));
let reachedOutside = 0;
const outside = createServer((s) => {
  reachedOutside += 1;
  s.on("error", () => undefined).end();
});
const echoPort = await listen(echo);
const outsidePort = await listen(outside);

await lockDown();
const t = await startTransport({ registry: pinForTest(escapeTools(root, echoPort, outsidePort), compileSchema, DEFAULT_LIMITS, true), serverInfo: { name: "escape", version: "0" }, verifier: new TestBearerVerifier(), config: { limits: DEFAULT_LIMITS } });
const call = async (name: string): Promise<void> => {
  const res = await modern(t, "tools/call", { name, arguments: {} });
  const json = res.json as { result?: { content?: { text?: string }[] } } | undefined;
  console.log(`RESULT ${name} ${String(res.status)} ${json?.result?.content?.[0]?.text ?? res.text.slice(0, 200)}`);
};
try {
  await call("escape_control");
  await call("escape_close");
  // The lockdown's layer alone: a connection handle of the child's own, as one that reached a handler would be.
  const own: Socket = await new Promise((resolve) => {
    const s = connect(echoPort, "127.0.0.1", () => resolve(s));
  });
  const handle = (own as unknown as { _handle: object })._handle;
  const shared = Object.getPrototypeOf(Object.getPrototypeOf(handle)) as Record<string, unknown>;
  const tcp = Object.getPrototypeOf(handle) as Record<string, unknown>;
  const attempt = (name: string, write: () => void): void => {
    try {
      write();
      console.log(`LAYER ${name} replaced`);
    } catch (e) {
      console.log(`LAYER ${name} refused ${String((e as Error).name)}`);
    }
  };
  attempt("readStart", () => (shared["readStart"] = function () {}));
  for (const name of ["writeUtf8String", "writeLatin1String", "writeBuffer", "writev"]) attempt(name, () => (shared[name] = function () {}));
  attempt("isStreamBase", () => Object.defineProperty(shared, "isStreamBase", { value: false }));
  attempt("connect", () => (tcp["connect"] = function () {}));
  // The handle still works as Node's own: an echo round trip.
  const back: string = await new Promise((resolve) => {
    own.once("data", (d: Buffer) => resolve(d.toString()));
    own.write("still served\n");
  });
  console.log(`ECHO ${back.trim()}`);
  own.destroy();
  await call("escape_control");
} finally {
  await t.close();
  echo.close();
  outside.close();
}
console.log(`OUTSIDE ${String(reachedOutside)}`);
