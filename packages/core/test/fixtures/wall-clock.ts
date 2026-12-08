// A wall-clock bound in a test (CSR-WO-2017 I2). Every assertion on elapsed time goes through `withinBound`, so its
// failure is an AssertionError thrown from test code (the test jobs fail on it as on any assertion) whose message
// starts with WALL_CLOCK_MARK. The control-deletion job reads the mark: on the unpatched tree a bound missed decides
// nothing, and the rows whose named test missed one are not judged in that run; under a stub a missed bound is red
// by assertion, as before, so a stub that makes a refusal hang still turns its row red.

import { AssertionError } from "node:assert";

/** The mark the control-deletion runner reads; the same text as its WALL_CLOCK_TAG for a speed budget's name. */
export const WALL_CLOCK_MARK = "[wall-clock]";

/** Asserts a wall-clock bound held. */
export function withinBound(held: boolean, message = "a wall-clock bound was missed"): void {
  if (!held) throw new AssertionError({ message: `${WALL_CLOCK_MARK} ${message}` });
}
