// What the edition's tools share: how a tool answers, and how a file the cage opened is read and its numbers parsed
// (CSR-WO-3000 §1, FEEDBACK §0.4).
//
// ClearSeal clauses it serves:
// - Architecture §3.1, editions are thin: every byte comes through `ctx.cage`; the edition imports no built-in.
// - The supply boundary's rule (c): numbers are parsed with what an edition may name. A decimal field is matched
//   against a strict pattern and only then handed to `JSON.parse`; a hexadecimal one is read digit by digit. No
//   withheld global (`Math`, `Number`, `parseInt`, `BigInt`) is needed, and none is added.
// - N4, fail closed: a file whose text is not in the form the kernel writes fails the call, naming the field; a
//   tool never answers a number it did not read.

import type { Cage } from "@clearseal/core";

/** What a tool answers: one text block, JSON for data, plain text for a refusal. */
export interface Answer {
  content: { type: "text"; text: string }[];
  isError?: true;
}

/** A tool's own refusal: a tool execution error the model sees. */
export const refusal = (text: string): Answer => ({ content: [{ type: "text", text }], isError: true });

/** The most a tool's text may take in the result once JSON-escaped, in UTF-8 bytes: the core's default result cap
 *  (256 KiB, `maxResultBytes`) less 8 KiB for the envelope. The transport measures the escaped result, so a text of
 *  control characters takes up to six bytes a character there; measuring the same way, a tool refuses what would not
 *  fit, naming the fix, rather than leave the transport to fail the call. */
export const MAX_TEXT_BYTES = 248 * 1024;

/** A tool's text, or a refusal naming the fix when it would not fit in a result. */
export function textAnswer(text: string, fix: string): Answer {
  const bytes = Buffer.byteLength(JSON.stringify(text), "utf8");
  if (bytes > MAX_TEXT_BYTES) return refusal(`The answer is larger than a result may be (${String(bytes)} bytes once escaped): ${fix}.`);
  return { content: [{ type: "text", text }] };
}

/** A tool's data, as JSON text, bounded as `textAnswer` bounds it. */
export const answer = (value: unknown, fix = "ask for less"): Answer => textAnswer(JSON.stringify(value), fix);

/** An error's `code`, if it has one. */
export const codeOf = (err: unknown): unknown => (err as { code?: unknown } | null)?.code;

/** A file the cage opened. */
export type Handle = Awaited<ReturnType<Cage["open"]>>;

/** The largest kernel file a tool reads: 4 MiB, room for tens of thousands of sockets in `/proc/net/tcp`. A larger
 *  one fails the call rather than answer part of it. */
export const MAX_PROC_BYTES = 4 * 1024 * 1024;

/** Reads from the handle to its end, never more than `max + 1` bytes: the one more tells a file larger than `max`.
 *  A `/proc` file reports size 0, so its end is only found by reading. */
export async function readUpTo(handle: Handle, max: number): Promise<Buffer> {
  const buf = Buffer.alloc(max + 1);
  let n = 0;
  for (let r = -1; r !== 0 && n < buf.length; n += r) r = (await handle.read(buf, n, buf.length - n, null)).bytesRead;
  return buf.subarray(0, n);
}

// Kernel text is ASCII but for names a user chose (a process's, a mount point's); those are decoded with the
// replacement character, never refused.
const LATIN = new TextDecoder("utf-8");

/** A whole kernel text file, read through the cage. */
export async function readKernelText(cage: Cage, path: string, max = MAX_PROC_BYTES): Promise<string> {
  const handle = await cage.open(path, "r");
  try {
    const bytes = await readUpTo(handle, max);
    if (bytes.length > max) throw new Error(`${path} is larger than ${String(max)} bytes`);
    return LATIN.decode(bytes);
  } finally {
    await handle.close();
  }
}

/** R1-6: the most a table read line by line may be in all, four times the one-read bound (network.summary reads four
 *  tables, so at most 64 MiB a call); past it the read is refused by name. */
export const MAX_TABLE_BYTES = 4 * MAX_PROC_BYTES;

/** A kernel table larger than MAX_TABLE_BYTES: the tool says so, rather than fail. */
export class TableTooLarge extends Error {
  override name = "TableTooLarge";
}

/**
 * R1-6: each non-empty line of a kernel text file, read through the cage in pieces, so a table larger than one read is
 * never held whole: a caller keeps what it reports and counts the rest. At most `max` bytes in all. "end" when the file
 * was read to its end; "expired" when `expired` stopped it first (R2-5). Past `max` it is refused (TableTooLarge), or,
 * with `stopAtBound` (CSR-WO-3006 I2), stopped: "bound", the lines of the read that crossed the bound not handed on,
 * so no more than `max` bytes ever are.
 */
export async function eachLine(cage: Cage, path: string, onLine: (line: string) => void, max = MAX_TABLE_BYTES, expired: () => boolean = () => false, stopAtBound = false): Promise<"end" | "expired" | "bound"> {
  const handle = await cage.open(path, "r");
  try {
    const decoder = new TextDecoder("utf-8");
    const buf = Buffer.alloc(64 * 1024);
    let rest = "";
    let total = 0;
    for (;;) {
      // R2-5: a budget past which the reading stops between reads, the lines so far handed on: the table was not read
      // whole (false). A line cut by the stop is not handed on.
      if (expired()) return "expired";
      const { bytesRead } = await handle.read(buf, 0, buf.length, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > max) {
        if (stopAtBound) return "bound";
        throw new TableTooLarge(`${path} is larger than ${String(max)} bytes`);
      }
      const lines = (rest + decoder.decode(buf.subarray(0, bytesRead), { stream: true })).split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) if (line !== "") onLine(line);
    }
    rest += decoder.decode();
    if (rest !== "") onLine(rest);
    return "end";
  } finally {
    await handle.close();
  }
}

/**
 * R1-6: a summary of at most `max` items answered whole: the most of them, from the first, whose answer (`shape` of the
 * items kept) fits in a result, so a summary with no argument to narrow it drops whole items, and says how many it
 * shows, rather than refuse or cut one.
 */
export function fitting<T>(items: readonly T[], max: number, shape: (kept: readonly T[]) => unknown): Answer {
  const fits = (n: number): boolean => Buffer.byteLength(JSON.stringify(JSON.stringify(shape(items.slice(0, n)))), "utf8") <= MAX_TEXT_BYTES;
  let lo = 0;
  let hi = items.length < max ? items.length : max;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (fits(mid)) lo = mid;
    else hi = mid - 1;
  }
  return answer(shape(items.slice(0, lo)));
}

/** The non-empty lines of a text. */
export const linesOf = (text: string): string[] => text.split("\n").filter((line) => line !== "");

/** A line's fields, split on runs of blanks. */
export const fieldsOf = (line: string): string[] => line.trim().split(/[ \t]+/);

// A decimal as the kernel writes one: at most 15 integer digits, so the value is exact as a JavaScript number, and an
// optional fraction.
const DECIMAL = /^(?:0|[1-9][0-9]{0,14})(?:\.[0-9]{1,9})?$/;
// A counter that may pass 2^53: answered as its exact decimal string.
const COUNTER = /^(?:0|[1-9][0-9]{0,19})$/;
const HEX = /^[0-9A-F]{1,8}$/;
const HEX_DIGITS = "0123456789ABCDEF";

/** A decimal field's value; anything else fails the call, naming the field. */
export function decimal(text: string | undefined, what: string): number {
  if (text === undefined || !DECIMAL.test(text)) throw new Error(`${what}: not a decimal number as the kernel writes one`);
  return JSON.parse(text) as number;
}

/** A counter's exact decimal string; anything else fails the call. */
export function counter(text: string | undefined, what: string): string {
  if (text === undefined || !COUNTER.test(text)) throw new Error(`${what}: not a counter as the kernel writes one`);
  return text;
}

/** An upper-case hexadecimal field of at most 8 digits, as `/proc/net` writes one. */
export function hexValue(text: string | undefined, what: string): number {
  if (text === undefined || !HEX.test(text)) throw new Error(`${what}: not a hexadecimal field as the kernel writes one`);
  let value = 0;
  for (const digit of text) value = value * 16 + HEX_DIGITS.indexOf(digit);
  return value;
}

/** A whole number from a call's arguments, within bounds, or the default when absent. The core validated it against
 *  the pinned schema before the handler runs; it is checked again so a handler acts on nothing the schema refused. */
export function wholeNumber(value: unknown, low: number, high: number, fallback: number, what: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || value % 1 !== 0 || value < low || value > high) throw new Error(`${what}: a whole number from ${String(low)} to ${String(high)}`);
  return value;
}

/** The first `max` items and how many there were: a list is bounded, and says when it was. */
export function bounded<T>(items: readonly T[], max: number): { total: number; shown: number; items: T[] } {
  const shown = items.slice(0, max);
  return { total: items.length, shown: shown.length, items: shown };
}
