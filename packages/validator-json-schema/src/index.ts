import {
  createValidator,
  type ImplementationCoverage,
  type StandardReference,
  type Validator,
} from "@strictkit/core";
import type { JsonValue } from "@strictkit/validator-json";

/** Mirrors standards/registry/json-schema-2020-12.json (kept in sync by a test). */
export const jsonSchemaStandard: StandardReference = {
  id: "json-schema-2020-12",
  organization: "OTHER",
  name: "JSON Schema: A Media Type for Describing JSON Documents (Draft 2020-12)",
  version:
    "Draft 2020-12 (draft-bhutton-json-schema-01, draft-bhutton-json-schema-validation-01)",
  specificationUrl: "https://json-schema.org/draft/2020-12",
  status: "current",
};

export const jsonSchemaImplementationCoverage: ImplementationCoverage = {
  level: "partial",
  coverage: null,
  supportedSections: [],
  unsupportedSections: [],
  limitations: [],
};

export interface InstanceValidatorOptions {
  /** Extra schema resources by absolute URI. Nothing is fetched. */
  schemas?: Readonly<Record<string, JsonValue>>;
}

// Red-phase stub: accepts everything. Replaced by the implementation.
export const jsonSchemaValidator: Validator<JsonValue> =
  createValidator<JsonValue>({
    id: "json-schema",
    name: "JSON Schema (Draft 2020-12)",
    standard: jsonSchemaStandard,
    coverage: jsonSchemaImplementationCoverage,
    check: () => ({ issues: [] }),
  });

export function createInstanceValidator(
  schema: JsonValue | string,
  options: InstanceValidatorOptions = {},
): Validator<JsonValue> {
  void schema;
  void options;
  return createValidator<JsonValue>({
    id: "json-schema-instance",
    name: "JSON Schema instance (Draft 2020-12)",
    standard: jsonSchemaStandard,
    coverage: jsonSchemaImplementationCoverage,
    check: () => ({ issues: [] }),
  });
}
