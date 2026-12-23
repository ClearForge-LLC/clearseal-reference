// CSR-WO-3003 R6: a test of one platform's behaviour is skipped elsewhere, never returned from early: Node reports the
// skip with its reason, and scripts/test.mjs counts it only where DECLARED_SKIPS names the test with the same platform.

import process from "node:process";

/** Each is the skip reason off its platform, and false on it. */
export const ONLY_POSIX: string | false = process.platform === "win32" ? "not run on Windows: the case is POSIX's" : false;
export const ONLY_LINUX: string | false = process.platform === "linux" ? false : `not run on ${process.platform}: the case is Linux's`;
export const ONLY_WINDOWS: string | false = process.platform === "win32" ? false : `not run on ${process.platform}: the case is Windows's`;
