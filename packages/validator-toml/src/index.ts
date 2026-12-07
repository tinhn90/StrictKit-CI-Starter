import {
  createValidator,
  type ImplementationCoverage,
  type StandardReference,
  type ValidationIssue,
  type Validator,
} from "@strictly-validator-kit/core";
import { parse, TomlError } from "smol-toml";
import { findToml11Syntax } from "./toml10.js";

const STANDARD_ID = "toml-1.0.0";

/** Stable issue codes emitted by the TOML validator. */
export const TOML_ISSUE_CODES = {
  invalidEncoding: "toml.invalid-encoding",
  syntaxError: "toml.syntax-error",
  unsupportedSyntax: "toml.unsupported-syntax",
  invalidDate: "toml.invalid-date",
  maxDepthExceeded: "toml.max-depth-exceeded",
} as const;

/** Mirrors standards/registry/toml-1.0.0.json (kept in sync by a test). */
export const tomlStandard: StandardReference = {
  id: STANDARD_ID,
  organization: "OTHER",
  name: "TOML: Tom's Obvious Minimal Language",
  version: "1.0.0 (January 2021)",
  specificationUrl: "https://toml.io/en/v1.0.0",
  status: "superseded",
};

/**
 * Parsed document. Integers outside the safe-integer range are `bigint`;
 * date-times are `Date` subclasses (smol-toml `TomlDate`).
 */
export type TomlTable = Record<string, unknown>;

export const tomlImplementationCoverage: ImplementationCoverage = {
  level: "partial",
  coverage: null,
  supportedSections: [
    "Spec (UTF-8 documents; invalid UTF-8 is an error)",
    "Comment, Key/Value Pair, Keys (bare, quoted, dotted; duplicates rejected)",
    "String (basic, multi-line basic, literal, multi-line literal; TOML 1.0 escapes only)",
    "Integer (decimal, hex, octal, binary; 64-bit range enforced)",
    "Float, Boolean",
    "Offset Date-Time, Local Date-Time, Local Date, Local Time (seconds required; calendar-invalid dates rejected)",
    "Array, Table, Inline Table (single line, no trailing comma), Array of Tables",
  ],
  unsupportedSections: [
    "TOML 1.1.0 syntax (rejected as toml.unsupported-syntax, not parsed)",
    "Filename Extension and MIME Type (not checked)",
  ],
  limitations: [
    "Parsing is delegated to smol-toml 1.9.1 (TOML 1.1.0); a project-owned lexical pass rejects 1.1-only syntax and calendar-invalid dates.",
    "Integral floats such as 1.0 parse as the number 1 in data; the integer/float distinction is not preserved.",
    "Date-times in data have millisecond precision; finer fractional seconds are validated but truncated in data.",
    "strict has no effect: every issue is an error. Parsing stops at the first error.",
    "maxDepth bounds inline array and inline table nesting; table headers do not count toward it.",
    "Tables in data are null-prototype objects (smol-toml); keys such as __proto__ are own data properties and no prototype is changed.",
    "Coverage is not measured; level is declared as partial.",
  ],
};

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function issue(
  code: string,
  message: string,
  section: string,
  location?: ValidationIssue["location"],
): ValidationIssue {
  const result: ValidationIssue = {
    code,
    severity: "error",
    message,
    standardReference: { id: STANDARD_ID, section },
  };
  if (location !== undefined) result.location = location;
  return result;
}

function locate(text: string, offset: number): ValidationIssue["location"] {
  let line = 1;
  let lineStart = 0;
  for (
    let i = text.indexOf("\n");
    i !== -1 && i < offset;
    i = text.indexOf("\n", i + 1)
  ) {
    line++;
    lineStart = i + 1;
  }
  return { line, column: offset - lineStart + 1, offset };
}

/** Offset of a 1-based line and column (smol-toml splits lines on \r?\n). */
function offsetOf(text: string, line: number, column: number): number {
  let start = 0;
  for (let n = 1; n < line; n++) {
    const next = text.indexOf("\n", start);
    if (next === -1) break;
    start = next + 1;
  }
  return start + column - 1;
}

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

/** Returns the JSON Pointer of the first integer outside int64, if any. */
function findInt64Overflow(
  value: unknown,
  pointer: string,
): string | undefined {
  if (typeof value === "bigint") {
    return value < INT64_MIN || value > INT64_MAX ? pointer || "/" : undefined;
  }
  if (typeof value !== "object" || value === null || value instanceof Date)
    return undefined;
  for (const [key, child] of Object.entries(value)) {
    const escaped = key.replace(/~/g, "~0").replace(/\//g, "~1");
    const found = findInt64Overflow(child, `${pointer}/${escaped}`);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** TOML 1.0.0 validator. On success, `data` holds the parsed table. */
export const tomlValidator: Validator<TomlTable> = createValidator<TomlTable>({
  id: "toml",
  name: "TOML 1.0.0",
  standard: tomlStandard,
  coverage: tomlImplementationCoverage,
  check(input, context) {
    let text: string;
    if (typeof input === "string") {
      text = input;
    } else {
      try {
        text = decoder.decode(input);
      } catch {
        return {
          issues: [
            issue(
              TOML_ISSUE_CODES.invalidEncoding,
              "Input bytes are not valid UTF-8",
              "Spec",
            ),
          ],
        };
      }
    }
    let data: TomlTable;
    try {
      data = parse(text, {
        integersAsBigInt: "asNeeded",
        maxDepth: context.options.maxDepth,
      });
    } catch (error) {
      if (!(error instanceof TomlError)) throw error;
      const message = error.message.split("\n")[0] ?? "";
      const nested = message.includes("excessively nested");
      return {
        issues: [
          issue(
            nested
              ? TOML_ISSUE_CODES.maxDepthExceeded
              : TOML_ISSUE_CODES.syntaxError,
            nested
              ? `Nesting exceeds maxDepth (${context.options.maxDepth})`
              : message.replace(/^Invalid TOML document: /, ""),
            nested ? "Array" : "Spec",
            {
              line: error.line,
              column: error.column,
              offset: offsetOf(text, error.line, error.column),
            },
          ),
        ],
      };
    }
    context.checkpoint();
    const overflow = findInt64Overflow(data, "");
    const finding = findToml11Syntax(text);
    if (
      overflow !== undefined &&
      finding?.kind !== "unsupported-syntax" &&
      finding?.kind !== "invalid-date"
    ) {
      const result = issue(
        TOML_ISSUE_CODES.syntaxError,
        "Integer is outside the 64-bit signed range",
        "Integer",
        finding ? locate(text, finding.offset) : undefined,
      );
      result.path = overflow;
      return { issues: [result] };
    }
    if (finding) {
      return {
        issues: [
          issue(
            finding.kind === "invalid-date"
              ? TOML_ISSUE_CODES.invalidDate
              : finding.kind === "int64-overflow"
                ? TOML_ISSUE_CODES.syntaxError
                : TOML_ISSUE_CODES.unsupportedSyntax,
            finding.message,
            finding.section,
            locate(text, finding.offset),
          ),
        ],
      };
    }
    return { issues: [], data };
  },
});
