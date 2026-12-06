// The teaching edition's configuration schema (CSR-WO-1004 §1.1, CSR-WO-1007 §1.1). Environment
// variables, named here and read and validated by the core's startNode: an edition reads nothing
// from the environment itself (CSR-WO-1007 §1.3). The annotations tell the core the variables'
// prefix and which of them carries each transport setting. The authorization settings (AUTH_*), the
// approval settings (APPROVAL_*) and PIN_STRICT are the core's own.
//
// ClearSeal clauses it serves:
// - N4, fail closed at start: a value outside the schema, an unknown TEACHING_ variable included,
//   refuses start.
// - Architecture §3.1: configuration is data with a schema, never code.
// - N2: the notes root and the publish root are not configuration. They are part of the pinned contract,
//   fixed in the definitions (pins/teaching.json pins them), and moving one is a code change and a
//   re-approved manifest. The manifest is the core's setting, CLEARSEAL_MANIFEST, named by the operator
//   (CSR-WO-1007a §1.1).

export const configSchema = {
  title: "ClearSeal teaching edition configuration",
  type: "object",
  "x-clearseal-env-prefix": "TEACHING_",
  properties: {
    TEACHING_RESOURCE_URL: { type: "string", pattern: "^https?://[^\\s]+$", "x-clearseal-setting": "resource-url", description: "The protected-resource URL named in every 401 and the metadata document. Required." },
    TEACHING_HOST: { type: "string", pattern: "^[A-Za-z0-9.:-]{1,253}$", "x-clearseal-setting": "host", default: "127.0.0.1", description: "The address to bind." },
    TEACHING_PORT: { type: "string", pattern: "^[0-9]{1,5}$", "x-clearseal-setting": "port", default: "3030", description: "The port to bind; 0 picks a free one." },
  },
  required: ["TEACHING_RESOURCE_URL"],
  additionalProperties: false,
};
