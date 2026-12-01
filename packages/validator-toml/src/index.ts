import {
  createValidator,
  type ImplementationCoverage,
  type StandardReference,
  type Validator,
} from "@strictkit/core";

/** Mirrors standards/registry/toml-1.0.0.json (kept in sync by a test). */
export const tomlStandard: StandardReference = {
  id: "toml-1.0.0",
  organization: "OTHER",
  name: "TOML: Tom's Obvious Minimal Language",
  version: "1.0.0 (January 2021)",
  specificationUrl: "https://toml.io/en/v1.0.0",
  status: "superseded",
};

export type TomlTable = Record<string, unknown>;

export const tomlImplementationCoverage: ImplementationCoverage = {
  level: "partial",
  coverage: null,
  supportedSections: [],
  unsupportedSections: [],
  limitations: [],
};

// Red-phase stub: accepts everything. Replaced by the implementation.
export const tomlValidator: Validator<TomlTable> = createValidator<TomlTable>({
  id: "toml",
  name: "TOML 1.0.0",
  standard: tomlStandard,
  coverage: tomlImplementationCoverage,
  check: () => ({ issues: [] }),
});
