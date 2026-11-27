/** Public contract from the StrictKit plan, section 5. */

export type ValidationInput = string | Uint8Array;

export interface StandardReference {
  id: string;
  organization: "IETF" | "W3C" | "WHATWG" | "ECMA" | "ISO" | "OTHER";
  name: string;
  version: string;
  specificationUrl: string;
  status: "current" | "superseded" | "deprecated" | "draft";
}

export interface ValidationOptions {
  /** Defaults to true. */
  strict?: boolean;
  maxInputSize?: number;
  maxDepth?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  includeWarnings?: boolean;
  includeLocations?: boolean;
}

export interface ValidationIssue {
  code: string;
  severity: "error" | "warning" | "info";
  message: string;
  path?: string;
  location?: {
    line?: number;
    column?: number;
    offset?: number;
  };
  standardReference?: {
    id: string;
    section: string;
  };
}

export interface ConformanceDeclaration {
  level: "full" | "partial";
  /** Measured coverage ratio, or null when it has not been measured. Never inferred. */
  coverage: number | null;
}

export interface ValidationResult<T = unknown> {
  valid: boolean;
  validator: string;
  standard: StandardReference;
  conformance: ConformanceDeclaration;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  data?: T;
  metadata: {
    durationMs: number;
    inputSize: number;
  };
}

export interface Validator<T = unknown> {
  readonly id: string;
  readonly name: string;
  readonly standard: StandardReference;

  validate(
    input: ValidationInput,
    options?: ValidationOptions,
  ): Promise<ValidationResult<T>>;
}

/**
 * Implementation coverage: which parts of the specification a validator
 * implements and tests. Separate from input validity and from conformance
 * evidence (which test suites were executed).
 */
export interface ImplementationCoverage extends ConformanceDeclaration {
  supportedSections: readonly string[];
  unsupportedSections: readonly string[];
  limitations: readonly string[];
}
