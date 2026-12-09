// The manifest's refusal, in a module of its own so the release check at start reads a manifest without loading the
// manifest's schema validator (release/RULES.md RI-18). Re-exported from manifest.ts.

export class ManifestError extends Error {
  override name = "ManifestError";
}
