// Test fixtures for CSR-WO-2009: resources, resource templates and prompts, generic test data only
// (test:// URIs, N6). Every handler records each run in `ran`, so a test can prove a refusal came
// before the handler. The template `open-view` pins a pattern that accepts anything (`.*`): the fixed
// refusal list (separators, dot segments, NUL, controls) is proven against it, so what refuses is the
// fixed rule and never the pattern.

import type { CapabilityTag, PinnablePrompt, PinnableResource, PinnableResourceTemplate } from "../../src/pinning/manifest.ts";
import { tag } from "./tools.ts";

/** One handler run: which entry, and what it received. */
export interface Ran {
  entry: string;
  args: Record<string, string>;
}

export interface Primitives {
  resources: PinnableResource[];
  resourceTemplates: PinnableResourceTemplate[];
  prompts: PinnablePrompt[];
}

const IMAGE_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

/** The fixture primitives, each recording its runs into `ran`. `capability` overrides every tag. */
export function primitives(ran: Ran[] = [], capability: Partial<CapabilityTag> = {}): Primitives {
  const record = (entry: string, args: Record<string, string>): void => {
    ran.push({ entry, args: { ...args } });
  };
  return {
    resources: [
      {
        uri: "test://static-text",
        name: "static-text",
        description: "A fixed text.",
        mimeType: "text/plain",
        capability: tag("static", capability),
        handler: (args) => {
          record("test://static-text", args);
          return Promise.resolve({ contents: [{ text: "This is a fixed text." }] });
        },
      },
      {
        uri: "test://static-binary",
        name: "static-binary",
        description: "A fixed image.",
        mimeType: "image/png",
        capability: tag("static", capability),
        handler: (args) => {
          record("test://static-binary", args);
          return Promise.resolve({ contents: [{ blob: IMAGE_PNG }] });
        },
      },
    ],
    resourceTemplates: [
      {
        uriTemplate: "test://items/{id}/data",
        name: "item-data",
        description: "Data by item id.",
        mimeType: "application/json",
        variables: { id: { pattern: "[0-9]{1,9}", maxLength: 9 } },
        capability: tag("items", capability),
        handler: (args) => {
          record("item-data", args);
          return Promise.resolve({ contents: [{ text: JSON.stringify({ id: args["id"] }) }] });
        },
      },
      {
        uriTemplate: "test://open/{path}/view",
        name: "open-view",
        description: "A template whose pinned pattern accepts anything: the fixed refusal list is what refuses.",
        mimeType: "text/plain",
        variables: { path: { pattern: ".*", maxLength: 256 } },
        capability: tag("open", capability),
        handler: (args) => {
          record("open-view", args);
          return Promise.resolve({ contents: [{ text: `viewed ${args["path"] ?? ""}` }] });
        },
      },
    ],
    prompts: [
      {
        name: "plain",
        description: "A prompt with no arguments.",
        arguments: [],
        capability: tag("prompts", capability),
        handler: (args) => {
          record("plain", args);
          return Promise.resolve({ messages: [{ role: "user", content: { type: "text", text: "A plain prompt." } }] });
        },
      },
      {
        name: "greeting",
        description: "A prompt with one required and one optional argument.",
        arguments: [
          { name: "who", description: "Whom to greet", required: true },
          { name: "tone", description: "How", required: false },
        ],
        capability: tag("prompts", capability),
        handler: (args) => {
          record("greeting", args);
          return Promise.resolve({ messages: [{ role: "user", content: { type: "text", text: `Hello, ${args["who"] ?? ""} (${args["tone"] ?? "plain"}).` } }] });
        },
      },
    ],
  };
}
