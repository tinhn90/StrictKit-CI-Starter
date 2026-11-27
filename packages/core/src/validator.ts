import type {
  ImplementationCoverage,
  StandardReference,
  ValidationInput,
  ValidationIssue,
  ValidationOptions,
  ValidationResult,
  Validator,
} from "./types.js";

export const DEFAULT_MAX_INPUT_SIZE = 10 * 1024 * 1024;
export const DEFAULT_MAX_DEPTH = 512;

/** Stable issue codes emitted by Core itself. */
export const CORE_ISSUE_CODES = {
  inputTooLarge: "core.input-too-large",
  aborted: "core.aborted",
  timeout: "core.timeout",
} as const;

export interface ResolvedValidationOptions {
  readonly strict: boolean;
  readonly maxInputSize: number;
  readonly maxDepth: number;
  readonly timeoutMs: number | undefined;
  readonly signal: AbortSignal | undefined;
  readonly includeWarnings: boolean;
  readonly includeLocations: boolean;
}

/** Applies strict-by-default values. Throws on malformed option values. */
export function resolveOptions(
  options: ValidationOptions = {},
): ResolvedValidationOptions {
  return {
    strict: bool(options.strict, "strict", true),
    maxInputSize: count(
      options.maxInputSize,
      "maxInputSize",
      DEFAULT_MAX_INPUT_SIZE,
    ),
    maxDepth: count(options.maxDepth, "maxDepth", DEFAULT_MAX_DEPTH),
    timeoutMs:
      options.timeoutMs === undefined
        ? undefined
        : count(options.timeoutMs, "timeoutMs", 0),
    signal: options.signal,
    includeWarnings: bool(options.includeWarnings, "includeWarnings", true),
    includeLocations: bool(options.includeLocations, "includeLocations", true),
  };
}

function bool(value: unknown, name: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean")
    throw new TypeError(`${name} must be a boolean`);
  return value;
}

function count(value: unknown, name: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer`);
  }
  return value;
}

export interface ValidationContext {
  readonly options: ResolvedValidationOptions;
  /**
   * Call periodically during long work. Throws an internal interruption when
   * the signal is aborted or the timeout has elapsed; the engine turns it into
   * a `core.aborted` / `core.timeout` error.
   */
  checkpoint(): void;
}

export interface CheckOutcome<T> {
  issues: ValidationIssue[];
  data?: T;
}

export interface ValidatorDefinition<T> {
  id: string;
  name: string;
  standard: StandardReference;
  coverage: ImplementationCoverage;
  check(input: ValidationInput, context: ValidationContext): CheckOutcome<T>;
}

class Interrupted {
  constructor(readonly issue: ValidationIssue) {}
}

/**
 * Builds a Validator from a synchronous check function. The engine owns
 * option defaults, input-type and size limits, cancellation, timeout,
 * timing, and result assembly so every validator reports the same shape.
 */
export function createValidator<T>(
  definition: ValidatorDefinition<T>,
): Validator<T> {
  const { id, name, standard, coverage } = definition;
  const conformance = { level: coverage.level, coverage: coverage.coverage };

  async function validate(
    input: ValidationInput,
    options?: ValidationOptions,
  ): Promise<ValidationResult<T>> {
    if (typeof input !== "string" && !(input instanceof Uint8Array)) {
      throw new TypeError("input must be a string or Uint8Array");
    }
    const resolved = resolveOptions(options);
    const started = performance.now();
    const inputSize = byteLength(input, resolved.maxInputSize);
    const deadline =
      resolved.timeoutMs === undefined
        ? undefined
        : started + resolved.timeoutMs;

    const checkpoint = (): void => {
      if (resolved.signal?.aborted) {
        throw new Interrupted({
          code: CORE_ISSUE_CODES.aborted,
          severity: "error",
          message: "Validation was aborted",
        });
      }
      if (deadline !== undefined && performance.now() >= deadline) {
        throw new Interrupted({
          code: CORE_ISSUE_CODES.timeout,
          severity: "error",
          message: `Validation exceeded timeoutMs (${resolved.timeoutMs})`,
        });
      }
    };

    let outcome: CheckOutcome<T>;
    if (inputSize > resolved.maxInputSize) {
      outcome = {
        issues: [
          {
            code: CORE_ISSUE_CODES.inputTooLarge,
            severity: "error",
            message: `Input exceeds maxInputSize (${resolved.maxInputSize} bytes)`,
          },
        ],
      };
    } else {
      try {
        checkpoint();
        outcome = definition.check(input, { options: resolved, checkpoint });
      } catch (error) {
        if (!(error instanceof Interrupted)) throw error;
        outcome = { issues: [error.issue] };
      }
    }

    const issues = resolved.includeLocations
      ? outcome.issues
      : outcome.issues.map(withoutLocation);
    const errors = issues.filter((issue) => issue.severity === "error");
    const warnings = resolved.includeWarnings
      ? issues.filter((issue) => issue.severity !== "error")
      : [];
    const valid = errors.length === 0;

    const result: ValidationResult<T> = {
      valid,
      validator: id,
      standard,
      conformance: { ...conformance },
      errors,
      warnings,
      metadata: { durationMs: performance.now() - started, inputSize },
    };
    if (valid && outcome.data !== undefined) result.data = outcome.data;
    return result;
  }

  return { id, name, standard, validate };
}

function withoutLocation(issue: ValidationIssue): ValidationIssue {
  if (issue.location === undefined) return issue;
  const copy = { ...issue };
  delete copy.location;
  return copy;
}

/**
 * Size in bytes: byte length for Uint8Array, UTF-8 encoded length for strings.
 * Stops counting once `limit` is exceeded.
 */
function byteLength(input: ValidationInput, limit: number): number {
  if (typeof input !== "string") return input.byteLength;
  let bytes = 0;
  for (let i = 0; i < input.length && bytes <= limit; i++) {
    const unit = input.charCodeAt(i);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (
      unit >= 0xd800 &&
      unit <= 0xdbff &&
      isLowSurrogate(input.charCodeAt(i + 1))
    ) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

function isLowSurrogate(unit: number): boolean {
  return unit >= 0xdc00 && unit <= 0xdfff;
}
