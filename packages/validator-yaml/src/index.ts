import {
  createValidator,
  type ImplementationCoverage,
  type StandardReference,
  type Validator,
} from "@strictkit/core";

/** Mirrors standards/registry/yaml-1.2.2.json (kept in sync by a test). */
export const yamlStandard: StandardReference = {
  id: "yaml-1.2.2",
  organization: "OTHER",
  name: "YAML Ain't Markup Language (YAML) version 1.2",
  version: "1.2.2 (October 2021)",
  specificationUrl: "https://yaml.org/spec/1.2.2/",
  status: "current",
};

export const yamlImplementationCoverage: ImplementationCoverage = {
  level: "partial",
  coverage: null,
  supportedSections: [],
  unsupportedSections: [],
  limitations: [],
};

// Red-phase stub: accepts everything. Replaced by the implementation.
export const yamlValidator: Validator<unknown[]> = createValidator<unknown[]>({
  id: "yaml",
  name: "YAML 1.2.2",
  standard: yamlStandard,
  coverage: yamlImplementationCoverage,
  check: () => ({ issues: [] }),
});
