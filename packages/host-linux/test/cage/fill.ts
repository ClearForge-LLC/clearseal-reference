// Fix round R4 (R4-2): the verdict on one measurement of the slab shape's filling forms (cage-real.test.ts), a pure
// function so a measurement that filled nothing is shown red here, hermetically, and not only on CI's runner.
//
// A measurement fails when the host's watchdog fired, when too few samples were counted while its runs were there, or,
// for a form through the shipped unit:
// - SysV messages: any run not refused with EPERM before it sent one;
// - every other form: a run without its completion frame (it died, or never ran), a phase that kept nothing, less
//   than FILL_FLOOR_PER_RUN uncharged a run (it filled nothing), or more than the bound a run.
// A measurement without the launcher (the before of a deny) is measured, not bounded: only the watchdog and the
// samples are judged.

/** The least a filling form must leave uncharged a run, in bytes: every form measured on CI's runner held more than
 *  twice this in fix round R3; a form that holds less filled nothing. */
export const FILL_FLOOR_PER_RUN = 100_000_000;
/** The fewest samples a measurement must count while its runs are there: a run that holds 1.5 s gives about 15. */
export const FILL_SAMPLES = 10;

export type FillKind = "msg" | "dgram" | "files" | "all";

export interface FillMeasurement {
  /** How the measurement is named in a failure. */
  name: string;
  kind: FillKind;
  /** Runs at once. */
  count: number;
  /** Every line the runs printed, parsed. */
  out: readonly Record<string, unknown>[];
  /** The greatest uncharged figure of the measurement, in bytes. */
  worst: number;
  /** Samples counted while its runs were there. */
  counted: number;
  /** Whether the host's watchdog killed the runs. */
  fired: boolean;
  /** The most a run may hold uncharged, in bytes; undefined for a measurement without the launcher. */
  bound: number | undefined;
}

export function judgeFill(m: FillMeasurement): string[] {
  const missed: string[] = [];
  if (m.fired) missed.push(`${m.name}: the watchdog killed the runs at the host's floor`);
  if (m.counted < FILL_SAMPLES) missed.push(`${m.name}: ${String(m.counted)} samples counted while the runs were there`);
  if (m.bound === undefined) return missed;
  if (m.kind === "msg") {
    const sends = m.out.filter((l) => l["kind"] === "msg");
    if (sends.length !== m.count || sends.some((l) => l["sent"] !== 0 || l["stopped"] !== "EPERM")) missed.push(`${m.name}: not refused with EPERM: ${JSON.stringify(m.out).slice(0, 300)}`);
    return missed;
  }
  const frames = m.out.filter((l) => l["slabfrag"] === m.kind).length;
  if (frames !== m.count) missed.push(`${m.name}: ${String(frames)} of ${String(m.count)} runs finished with a frame`);
  const phases = m.out.filter((l) => "kept" in l);
  if (phases.length < m.count || phases.some((l) => typeof l["kept"] !== "number" || l["kept"] <= 0)) missed.push(`${m.name}: a phase kept nothing, or a run reached none: ${JSON.stringify(phases).slice(0, 300)}`);
  if (!(m.worst >= m.count * FILL_FLOOR_PER_RUN)) missed.push(`${m.name}: ${String(m.worst)} B uncharged, under ${String(m.count)} × ${String(FILL_FLOOR_PER_RUN)} B: it filled nothing`);
  if (m.worst > m.count * m.bound) missed.push(`${m.name}: ${String(m.worst)} B uncharged, over ${String(m.count)} × ${String(m.bound)} B`);
  return missed;
}
