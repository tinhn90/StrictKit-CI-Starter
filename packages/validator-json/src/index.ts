import {
  createValidator,
  type ImplementationCoverage,
  type StandardReference,
  type ValidationIssue,
  type Validator,
} from "@strictly-validator-kit/core";
import {
  JSON_ISSUE_CODES,
  STANDARD_ID,
  parseJson,
  type JsonValue,
} from "./parser.js";

export { JSON_ISSUE_CODES, type JsonValue };

/** Mirrors standards/registry/rfc8259.json (kept in sync by a test). */
export const jsonStandard: StandardReference = {
  id: STANDARD_ID,
  organization: "IETF",
  name: "The JavaScript Object Notation (JSON) Data Interchange Format",
  version: "RFC 8259 (STD 90, December 2017)",
  specificationUrl: "https://www.rfc-editor.org/rfc/rfc8259",
  status: "current",
};

export const jsonImplementationCoverage: ImplementationCoverage = {
  level: "partial",
  coverage: null,
  supportedSections: [
    "2 JSON Grammar (top-level value of any type, insignificant whitespace)",
    "3 Values (true, false, null; lowercase only)",
    "4 Objects (duplicate names: error in strict mode, warning otherwise)",
    "5 Arrays",
    "6 Numbers (exact grammar; overflow beyond IEEE 754 double range: error in strict mode, warning otherwise; underflow to zero and unsafe integers: warnings)",
    "7 Strings (escapes, unescaped control characters rejected)",
    "8.1 Character Encoding (Uint8Array input must be UTF-8; BOM: error in strict mode, warning otherwise)",
    "8.2 Unicode Characters (unpaired surrogate escapes: error in strict mode, warning otherwise)",
    "9 Parsers (configurable maxDepth, maxInputSize, and maxIssues limits)",
  ],
  unsupportedSections: [
    "8.3 String Comparison (no comparison API)",
    "10 Generators (validator does not generate JSON)",
    "11 IANA Considerations",
    "12 Security Considerations (beyond input-size and nesting limits)",
  ],
  limitations: [
    "Parsed data uses JavaScript numbers (IEEE 754 double); precision loss is reported as a warning, not prevented.",
    "In non-strict mode, duplicate names keep the last value in parsed data.",
    "Locations are 1-based line and column and 0-based offset, counted in UTF-16 code units of the decoded text.",
    "Parsing is synchronous: only an already-aborted AbortSignal and timeoutMs (checked cooperatively) are honored. To cancel huge inputs, validate in a Worker and terminate it.",
    "Parsed objects are ordinary objects (Object.prototype), matching JSON.parse; members such as __proto__ are defined as own data properties, so no prototype is changed.",
    "Parsing stops at the first syntax error. After maxIssues issues, core.too-many-issues is added as a warning and further issues are not collected, but parsing continues so validity and data still reflect the input.",
    "Coverage is not measured; level is declared as partial.",
  ],
};

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** RFC 8259 JSON validator. On success, `data` holds the parsed value. */
export const jsonValidator: Validator<JsonValue> = createValidator<JsonValue>({
  id: "json",
  name: "JSON (RFC 8259)",
  standard: jsonStandard,
  coverage: jsonImplementationCoverage,
  check(input, context) {
    let text: string;
    if (typeof input === "string") {
      text = input;
    } else {
      try {
        text = decoder.decode(input);
      } catch {
        const issue: ValidationIssue = {
          code: JSON_ISSUE_CODES.invalidEncoding,
          severity: "error",
          message: "Input bytes are not valid UTF-8",
          standardReference: { id: STANDARD_ID, section: "8.1" },
        };
        return { issues: [issue] };
      }
    }
    return parseJson(text, {
      strict: context.options.strict,
      maxDepth: context.options.maxDepth,
      maxIssues: context.options.maxIssues,
      checkpoint: context.checkpoint,
    });
  },
});

/** Synchronous strict parser over decoded text, for validators built on JSON (for example JSON Schema). */
export { parseJson, type ParseSettings } from "./parser.js";
