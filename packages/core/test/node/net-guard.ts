// Loaded with --import into an npm process a test runs (CSR-WO-3004 R5, release/RULES.md RI-42): the network is off for
// that process. Every outbound connection and name lookup it attempts is refused and recorded, one line each, in the file
// CLEARSEAL_NET_LOG names, so a test can show that the documented install attempted none, and (its red-proof) that an
// install by name attempts one at once.

import dns from "node:dns";
import { appendFileSync } from "node:fs";
import net from "node:net";
import process from "node:process";

const log = process.env["CLEARSEAL_NET_LOG"] ?? "";

function refuse(what: string): never {
  if (log !== "") appendFileSync(log, `${what}\n`);
  throw Object.assign(new Error(`the network is off for this process: ${what}`), { code: "ENETUNREACH" });
}

net.Socket.prototype.connect = function connect(...args: unknown[]): never {
  return refuse(`connect ${JSON.stringify(args[0])}`);
};
dns.lookup = ((host: string) => refuse(`lookup ${host}`)) as unknown as typeof dns.lookup;
dns.promises.lookup = (host: string) => refuse(`lookup ${host}`);
