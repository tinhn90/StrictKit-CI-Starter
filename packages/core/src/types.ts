/** Public contract from the StrictlyKit plan, section 5. */

/**
 * Text or bytes. Any ArrayBufferView (Uint8Array, DataView, Buffer, ...) is
 * accepted and read as raw bytes.
 */
export type ValidationInput = string | ArrayBufferView;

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
  /** When false, all non-error issues (warning and info) are omitted. */
  includeWarnings?: boolean;
  includeLocations?: boolean;
  /**
   * Maximum number of issues collected. When exceeded, one
   * `core.too-many-issues` warning is added, further issues are
   * not collected, and validation continues so `valid` and `data`
   * still reflect the input. An error found after the cap still
   * makes the result invalid.
   */
  maxIssues?: number;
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
