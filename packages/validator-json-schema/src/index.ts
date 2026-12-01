import {
  createValidator,
  tooManyIssues,
  type ImplementationCoverage,
  type ResolvedValidationOptions,
  type StandardReference,
  type ValidationIssue,
  type Validator,
} from "@strictkit/core";
import { parseJson, type JsonValue } from "@strictkit/validator-json";
import {
  Evaluator,
  META_SCHEMA_URI,
  Registry,
  SchemaError,
  STANDARD_ID,
  validationVocabularyEnabled,
} from "./evaluator.js";
import { META_SCHEMAS } from "./metaschemas.js";

/** Mirrors standards/registry/json-schema-2020-12.json (kept in sync by a test). */
export const jsonSchemaStandard: StandardReference = {
  id: STANDARD_ID,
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
  supportedSections: [
    "Core 4.3 Boolean JSON Schemas",
    "Core 8 Core vocabulary: $id, $anchor, $dynamicAnchor, $ref, $dynamicRef, $defs, $vocabulary (validation vocabulary may be disabled by a custom meta-schema; unknown required vocabularies are refused)",
    "Core 9 Base URIs and resolution (RFC 3986 §5.2 via @strictkit/validator-uri); embedded resources; JSON Pointer and anchor fragments",
    "Core 10 Applicator vocabulary: allOf, anyOf, oneOf, not, if/then/else, dependentSchemas, prefixItems, items, contains, properties, patternProperties, additionalProperties, propertyNames",
    "Core 11 Unevaluated vocabulary: unevaluatedItems, unevaluatedProperties (annotation collection)",
    "Validation 6 Validation vocabulary: type, enum, const, numeric, string, array, and object keywords",
    "Validation 7.2.1 format as an annotation only (the 2020-12 default)",
    "Schema documents validated against the bundled 2020-12 meta-schemas",
  ],
  unsupportedSections: [
    "Validation 7.2.2 Format-assertion vocabulary (format never fails validation)",
    "Validation 8 Content assertion (contentEncoding, contentMediaType, contentSchema are annotations only)",
    "Core 12 Output formatting (only a flat error list with instance paths)",
    "Drafts other than 2020-12, and $schema switching drafts inside a document",
    "Retrieving remote schemas (never fetched; register them with options.schemas)",
  ],
  limitations: [
    "Numbers are IEEE 754 doubles; integers beyond 2^53 lose precision (validator-json warns).",
    "pattern and patternProperties use ECMAScript regular expressions with the u flag; a slow user pattern cannot be interrupted by timeoutMs.",
    "Errors inside anyOf, oneOf, not, contains, and if are summarized by that keyword.",
    "Reference cycles that do not consume the instance stop with json-schema.evaluation-limit.",
    "Schemas and instances are parsed with the strict RFC 8259 parser: duplicate keys are errors.",
    "Coverage is not measured; level is declared as partial.",
  ],
};

export interface InstanceValidatorOptions {
  /** Extra schema resources by absolute URI. Nothing is fetched. */
  schemas?: Readonly<Record<string, JsonValue>>;
}

const DEFAULT_BASE = "urn:strictkit:schema";
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Parses text or UTF-8 bytes with the strict JSON parser. */
function parse(
  input: string | Uint8Array,
  options: Pick<ResolvedValidationOptions, "strict" | "maxDepth" | "maxIssues">,
  checkpoint: () => void,
): { issues: ValidationIssue[]; data?: JsonValue } {
  let text: string;
  if (typeof input === "string") text = input;
  else {
    try {
      text = decoder.decode(input);
    } catch {
      return {
        issues: [
          {
            code: "json.invalid-encoding",
            severity: "error",
            message: "Input bytes are not valid UTF-8",
            standardReference: { id: "rfc8259", section: "8.1" },
          },
        ],
      };
    }
  }
  return parseJson(text, {
    strict: options.strict,
    maxDepth: options.maxDepth,
    maxIssues: options.maxIssues,
    checkpoint,
  });
}

function metaRegistry(): Registry {
  const registry = new Registry();
  for (const [uri, schema] of Object.entries(META_SCHEMAS))
    registry.add(schema as JsonValue, uri);
  return registry;
}

function cap(issues: ValidationIssue[], maxIssues: number): ValidationIssue[] {
  if (issues.length <= maxIssues) return issues;
  return [...issues.slice(0, maxIssues), tooManyIssues(maxIssues)];
}

function schemaIssue(error: SchemaError): ValidationIssue {
  return {
    code: error.code,
    severity: "error",
    message: error.message,
    standardReference: { id: STANDARD_ID, section: "Core 9" },
  };
}

/** Evaluates `instance` against `schema` within `registry`, turning schema problems into issues. */
function evaluate(
  registry: Registry,
  schema: JsonValue,
  instance: JsonValue,
  checkpoint: () => void,
): ValidationIssue[] {
  try {
    const validation = validationVocabularyEnabled(registry, schema);
    return new Evaluator(registry, validation, checkpoint).run(
      schema,
      instance,
    );
  } catch (error) {
    if (error instanceof SchemaError) return [schemaIssue(error)];
    throw error;
  }
}

const sharedMeta = metaRegistry();
const metaSchema = META_SCHEMAS[META_SCHEMA_URI] as JsonValue;

/**
 * JSON Schema Draft 2020-12 schema-document validator: the input must be
 * strict JSON and valid against the bundled 2020-12 meta-schema. On
 * success, `data` holds the parsed schema.
 */
export const jsonSchemaValidator: Validator<JsonValue> =
  createValidator<JsonValue>({
    id: "json-schema",
    name: "JSON Schema (Draft 2020-12)",
    standard: jsonSchemaStandard,
    coverage: jsonSchemaImplementationCoverage,
    check(input, context) {
      const parsed = parse(input, context.options, context.checkpoint);
      if (
        parsed.data === undefined ||
        parsed.issues.some((i) => i.severity === "error")
      )
        return { issues: parsed.issues };
      const errors = evaluate(
        sharedMeta,
        metaSchema,
        parsed.data,
        context.checkpoint,
      );
      const issues = cap(
        [...parsed.issues, ...errors],
        context.options.maxIssues,
      );
      return errors.length ? { issues } : { issues, data: parsed.data };
    },
  });

/**
 * Builds a validator for instances of `schema` (a parsed value or JSON
 * text). Throws TypeError when the schema is not valid JSON, is invalid
 * against the 2020-12 meta-schema, uses an unsupported required
 * vocabulary, or has a `$ref` / `$dynamicRef` that cannot be resolved
 * from the schema itself, the bundled meta-schemas, or `options.schemas`.
 */
export function createInstanceValidator(
  schema: JsonValue | string,
  options: InstanceValidatorOptions = {},
): Validator<JsonValue> {
  let root: JsonValue;
  if (typeof schema === "string") {
    const parsed = parse(
      schema,
      { strict: true, maxDepth: 512, maxIssues: 100 },
      () => {},
    );
    if (
      parsed.data === undefined ||
      parsed.issues.some((i) => i.severity === "error")
    )
      throw new TypeError(
        `Schema is not valid JSON: ${describe(parsed.issues)}`,
      );
    root = parsed.data;
  } else root = schema;

  const metaErrors = evaluate(sharedMeta, metaSchema, root, () => {});
  if (metaErrors.length)
    throw new TypeError(
      `Schema is invalid against the 2020-12 meta-schema: ${describe(metaErrors)}`,
    );

  const registry = metaRegistry();
  try {
    for (const [uri, resource] of Object.entries(options.schemas ?? {}))
      registry.add(resource, uri);
    registry.add(root, DEFAULT_BASE);
    validationVocabularyEnabled(registry, root);
  } catch (error) {
    if (error instanceof SchemaError) throw new TypeError(error.message);
    throw error;
  }
  for (const reference of registry.references.get(root) ?? []) {
    if (registry.lookup(reference) === undefined)
      throw new TypeError(
        `Cannot resolve reference ${reference} (remote schemas are never fetched)`,
      );
  }

  return createValidator<JsonValue>({
    id: "json-schema-instance",
    name: "JSON Schema instance (Draft 2020-12)",
    standard: jsonSchemaStandard,
    coverage: jsonSchemaImplementationCoverage,
    check(input, context) {
      const parsed = parse(input, context.options, context.checkpoint);
      if (
        parsed.data === undefined ||
        parsed.issues.some((i) => i.severity === "error")
      )
        return { issues: parsed.issues };
      const errors = evaluate(registry, root, parsed.data, context.checkpoint);
      const issues = cap(
        [...parsed.issues, ...errors],
        context.options.maxIssues,
      );
      return errors.length ? { issues } : { issues, data: parsed.data };
    },
  });
}

function describe(issues: ValidationIssue[]): string {
  return issues
    .filter((i) => i.severity === "error")
    .slice(0, 5)
    .map(
      (i) =>
        `${i.code}${i.path !== undefined ? ` at "${i.path}"` : ""}: ${i.message}`,
    )
    .join("; ");
}
