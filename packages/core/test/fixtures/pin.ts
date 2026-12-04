// Test-only pinning helpers. Every registry a test builds goes through the same path a node uses:
// a manifest, PinGate.load, admit, then the PinnedRegistry constructor. For ad-hoc tools, the
// manifest is approved in memory by buildManifest, the function the CLI's approve calls.

import { buildManifest, type Definitions, type PinnableTool, serializeManifest } from "../../src/pinning/manifest.ts";
import { PinGate } from "../../src/pinning/gate.ts";
import { PinnedRegistry, type PinnedRegistryOptions } from "../../src/pinning/registry.ts";
import type { Limits } from "../../src/transport/config.ts";
import type { SchemaCompiler, Tool } from "../../src/transport/registry.ts";
import { tag } from "./tools.ts";

/** A transport Tool as a pinnable one: a description ("" if none) and a read-only tag. */
export function asPinnable(tool: Tool | PinnableTool): PinnableTool {
  if ("capability" in tool) return tool;
  return { name: tool.name, description: tool.description ?? "", inputSchema: tool.inputSchema, handler: tool.handler, capability: tag(tool.name) };
}

/** The pinned tool_hash the gate admits a tool under (CSR-WO-2001b: an APPROVAL_DELEGATE_CONTAINED entry). */
export function pinnedHash(tools: readonly (Tool | PinnableTool)[], name: string): string {
  const pinnable = tools.map(asPinnable);
  const tool = PinGate.load(serializeManifest(buildManifest(pinnable))).admit(pinnable).admitted.find((t) => t.name === name);
  if (tool === undefined) throw new Error(`${name} is not admitted`);
  return tool.toolHash;
}

/** Approves the tools (and any resources, templates and prompts, CSR-WO-2009) in memory and builds the
 *  registry from the gate's admission. */
export function pinForTest(tools: readonly (Tool | PinnableTool)[], compile: SchemaCompiler, limits: Pick<Limits, "maxSchemaDepth" | "maxSchemaNodes">, strict = true, extra: Pick<PinnedRegistryOptions, "execToolsForbidden" | "cageFor" | "approvalBackend" | "delegateContained"> = {}, primitives: Omit<Definitions, "tools"> = {}): PinnedRegistry {
  const definitions = { tools: tools.map(asPinnable), ...primitives };
  const gate = PinGate.load(serializeManifest(buildManifest(definitions)));
  return new PinnedRegistry(gate.admit(definitions), { compile, limits, strict, ...extra });
}
