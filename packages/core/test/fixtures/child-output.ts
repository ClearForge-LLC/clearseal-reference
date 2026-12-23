// CSR-WO-3004a: a child's output as an assertion's message.

/** A child's output, its file URLs taken out: the deletion runner reads the first file URL in a failure as where the
 *  assertion was thrown, and a child's stack would name the core's source, not the test that asserted. */
export const unlinked = (text: string): string => text.replace(/file:\/\/\S+/g, "<file>");
