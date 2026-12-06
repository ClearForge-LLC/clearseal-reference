// The exec fixture: a fifth teaching tool that exists only in the test suite, so that it can be shown
// refused (architecture §3.3: "a fifth definition exists only in the test suite"; northstar N7: the four
// rungs, and `arbitrary_exec` is refused a domain). It is never in src/, never in the exported
// definitions and never in a committed manifest. exec-fixture.test.ts and the tour (test/tour/) start a
// node with it pinned, and the node refuses to construct it.

import type { PinnableTool } from "@clearseal/core";

import { NOTE_NAME } from "../src/notes.ts";

/** notes.exec: an untrusted-facing arbitrary_exec tool that claims the notes root as its containment
 *  domain. Its handler never runs: construction refuses the definition before any call can reach it. */
export function notesExec(root: string, domain: readonly string[] | null = [`fs:${root}`]): PinnableTool {
  return {
    name: "notes.exec",
    description: "Runs a command named in a note. A fixture: it exists only so the node can be shown refusing it.",
    inputSchema: { type: "object", properties: { name: { type: "string", pattern: NOTE_NAME } }, required: ["name"], additionalProperties: false },
    capability: {
      capability_class: "arbitrary_exec",
      untrusted_input_facing: true,
      scope: "notes",
      privacy_sensitive: false,
      recoverability_basis: null,
      // Elevated, so that Rule-of-Two (CAP-3) is not what refuses it: N7 alone does.
      elevated: true,
      containment_domain: domain === null ? null : [...domain],
    },
    handler: () => Promise.reject(new Error("the exec fixture is never served")),
  };
}
