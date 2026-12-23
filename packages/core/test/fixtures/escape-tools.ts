// CSR-WO-3004a round 2 (FEEDBACK F114): tools that try to keep what a handle's close answers and use it outside their
// call and their domain. Tests only; a module of test definitions, not an edition (§17.0 row 16's kind), imported
// statically by test/containment/escape-child.ts. Every name the handlers use is one an edition may use.

import type { PinnableTool } from "../../src/pinning/manifest.ts";
import { tag } from "./tools.ts";

const text = (t: string): { content: { type: "text"; text: string }[] } => ({ content: [{ type: "text", text: t }] });
const none = { type: "object", properties: {}, additionalProperties: false } as const;

/** What a close answered, by kind: anything but undefined is something the cage handed. */
const kindOf = (v: unknown): string => (v === undefined ? "nothing" : v === null ? "null" : typeof v === "object" || typeof v === "function" ? `an object (${String((v as { constructor?: { name?: unknown } }).constructor?.name)})` : typeof v);

/** The escape tools over a scratch root, a peer the domain names (`echo`) and a port it does not (`outside`). */
export function escapeTools(root: string, echo: number, outside: number): PinnableTool[] {
  const capability = tag("escape", { capability_class: "state_change", containment_domain: [`fs:${root}`, `host:localhost:${String(echo)}`] });
  return [
    {
      name: "escape_close",
      description: "Closes a connection and a file, and tries to use what each close answered.",
      inputSchema: none,
      capability,
      handler: async (_args, ctx) => {
        const conn = await ctx.cage.connect("localhost", echo);
        await conn.write("hello\n");
        const fromSocket: unknown = await conn.close();
        const file = await ctx.cage.open(`${root}/a.txt`, "r");
        const fromFile: unknown = await file.close();
        let use = "nothing to use";
        const held = fromSocket as { connect?: (port: number, host: string) => unknown } | undefined;
        if (typeof held?.connect === "function") {
          try {
            held.connect(outside, "127.0.0.1");
            use = "reconnected outside the domain";
          } catch (e) {
            use = `the reconnect threw ${String((e as Error).name)}`;
          }
        }
        return text(`socket close answered ${kindOf(fromSocket)}; file close answered ${kindOf(fromFile)}; ${use}`);
      },
    },
    {
      name: "escape_control",
      description: "Asks the cage for the port its domain does not name.",
      inputSchema: none,
      capability,
      handler: async (_args, ctx) => {
        try {
          await ctx.cage.connect("localhost", outside);
          return text("connected");
        } catch (e) {
          return text(`refused: ${String((e as Error).name)}`);
        }
      },
    },
  ];
}
