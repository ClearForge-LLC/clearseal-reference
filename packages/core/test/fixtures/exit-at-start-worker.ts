// A schema worker that exits as soon as it starts (CSR-WO-2019b, release/RULES.md RI-27): its exit makes the pool
// replace it, so a test reaches the pool's question before a replacement re-reads its modules.

import process from "node:process";

process.exit(1);
