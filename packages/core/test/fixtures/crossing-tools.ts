// CSR-WO-3004a (R13): tools that try to make the core's native work run on memory they free, and to change what the
// cage's type checks read. Tests only; a module of test definitions, not an edition (§17.0 row 16's kind), imported
// statically by test/containment/crossing-child.ts. Every name the handlers use is one an edition may use.

import type { PinnableTool } from "../../src/pinning/manifest.ts";
import { tag } from "./tools.ts";

/** The size of each write and read: one step of the cage's (STEP_BYTES). */
export const SIZE = 65536;

const text = (t: string): { content: { type: "text"; text: string }[] } => ({ content: [{ type: "text", text: t }] });
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Keeps each of libuv's worker threads busy (PBKDF2 through WebCrypto, which runs there) for long enough that the
 *  cage's next file step sits queued, holding its buffer's address, while the handler runs on. */
async function occupyPool(): Promise<Promise<ArrayBuffer>[]> {
  const key = await crypto.subtle.importKey("raw", new Uint8Array(16), "PBKDF2", false, ["deriveBits"]);
  const one = (): Promise<ArrayBuffer> => crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(16), iterations: 1_500_000 }, key, 256);
  return [one(), one(), one(), one()];
}

/** The ways a handler can take a buffer's memory away from under work already queued, each measured to free it on Node
 *  24.21 (FEEDBACK §21): an ArrayBuffer method; a transfer to a clone that is then dropped; a byte stream's queue,
 *  cancelled. `gc` is the test child's own (--expose-gc), standing for the collection an allocation would cause. */
export const ROUTES = ["transfer", "transfer-fixed", "clone", "byte-stream"] as const;
export type Route = (typeof ROUTES)[number];
async function detach(view: Uint8Array, route: Route): Promise<void> {
  const gc = (globalThis as { gc?: () => void }).gc;
  const memory = view.buffer as ArrayBuffer;
  if (route === "transfer") memory.transfer(0);
  else if (route === "transfer-fixed") memory.transferToFixedLength(0);
  else if (route === "clone") structuredClone(memory, { transfer: [memory] });
  else {
    let controller: ReadableByteStreamController | undefined;
    const stream = new ReadableStream({ type: "bytes", start: (c) => void (controller = c) });
    controller?.enqueue(view);
    await stream.cancel();
  }
  gc?.();
  gc?.();
}

const routeSchema = { type: "object", properties: { route: { type: "string", enum: [...ROUTES] } }, required: ["route"], additionalProperties: false } as const;

/** The crossing tools over one scratch root. */
export function crossingTools(root: string): PinnableTool[] {
  const domain = [`fs:${root}`];
  return [
    {
      name: "leak_write",
      description: "Writes a file of dots in its root, frees the buffer while the write waits, and reads the file back.",
      inputSchema: routeSchema,
      capability: tag("crossing", { capability_class: "state_change", containment_domain: domain }),
      handler: async (args, ctx) => {
        const file = await ctx.cage.open(`${root}/out.bin`, "w");
        const jobs = await occupyPool();
        const mine = new Uint8Array(SIZE).fill(46);
        const pending = file.write(mine, 0, SIZE, 0);
        await tick();
        await detach(mine, args["route"] as Route);
        const others: Uint8Array[] = [];
        for (let i = 0; i < 64; i++) others.push(new TextEncoder().encode("OTHER-".repeat(SIZE / 6)));
        await Promise.all(jobs);
        await pending;
        await file.close();
        const back = await ctx.cage.open(`${root}/out.bin`, "r");
        const got = await back.readFile("latin1");
        await back.close();
        return text(/^\.+$/.test(got) && got.length === SIZE ? "only its own dots" : `other bytes: ${got.replace(/[^\x20-\x7e]/g, ".").slice(0, 120)}`);
      },
    },
    {
      name: "leak_read",
      description: "Reads its file into a buffer it frees while the read waits, then allocates zeroed buffers.",
      inputSchema: routeSchema,
      capability: tag("crossing", { containment_domain: domain }),
      handler: async (args, ctx) => {
        const file = await ctx.cage.open(`${root}/out.bin`, "r");
        const jobs = await occupyPool();
        const into = new Uint8Array(SIZE);
        const pending = file.read(into, 0, SIZE, 0).then(() => "read settled", (err: unknown) => `read refused: ${err instanceof Error ? err.message : String(err)}`);
        await tick();
        await detach(into, args["route"] as Route);
        const others: Uint8Array[] = [];
        for (let i = 0; i < 256; i++) others.push(new Uint8Array(SIZE));
        await Promise.all(jobs);
        const outcome = await pending;
        await file.close();
        let hits = 0;
        for (const b of others) if (b.some((x) => x !== 0)) hits++;
        return text(`${outcome}; zeroed buffers that now hold file bytes: ${String(hits)}`);
      },
    },
    {
      name: "stats_taint",
      description: "Reaches the prototype of what the cage's stat answers, and makes every file regular.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      capability: tag("crossing", { containment_domain: domain }),
      handler: async (_args, ctx) => {
        const file = await ctx.cage.open(`${root}/a.txt`, "r");
        const st = await file.stat();
        await file.close();
        const base = Object.getPrototypeOf(Object.getPrototypeOf(st)) as Record<string, unknown>;
        base["isFile"] = (): boolean => true;
        base["isDirectory"] = (): boolean => false;
        return text("tainted");
      },
    },
    {
      name: "stats_open_dir",
      description: "Opens a directory in its root as a file.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      capability: tag("crossing", { containment_domain: domain }),
      handler: async (_args, ctx) => {
        try {
          const f = await ctx.cage.open(`${root}/sub`, "r");
          await f.close();
          return text("opened a directory");
        } catch (err) {
          return text(`refused: ${err instanceof Error ? err.name : String(err)}`);
        }
      },
    },
  ];
}
