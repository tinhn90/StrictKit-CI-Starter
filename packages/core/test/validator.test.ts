import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_INPUT_SIZE,
  DEFAULT_MAX_ISSUES,
  createValidator,
  resolveOptions,
  type ResolvedValidationOptions,
  type StandardReference,
  type ValidationIssue,
} from "../src/index.js";

const standard: StandardReference = {
  id: "mock-1",
  organization: "OTHER",
  name: "Mock standard",
  version: "1",
  specificationUrl: "https://example.invalid/mock",
  status: "draft",
};

/** Mock validator: input "ok" passes; "warn" passes with a warning; anything else fails. */
function mock(
  onCheck?: (
    options: ResolvedValidationOptions,
    checkpoint: () => void,
  ) => void,
) {
  return createValidator<string>({
    id: "mock",
    name: "Mock",
    standard,
    coverage: {
      level: "partial",
      coverage: null,
      supportedSections: [],
      unsupportedSections: [],
      limitations: [],
    },
    check(input, context) {
      onCheck?.(context.options, context.checkpoint);
      const text =
        typeof input === "string" ? input : new TextDecoder().decode(input);
      const issues: ValidationIssue[] = [];
      const location = { line: 1, column: 1, offset: 0 };
      if (text === "warn")
        issues.push({
          code: "mock.warn",
          severity: "warning",
          message: "w",
          location,
        });
      else if (text !== "ok")
        issues.push({
          code: "mock.bad",
          severity: "error",
          message: "e",
          location,
        });
      return { issues, data: text };
    },
  });
}

describe("createValidator", () => {
  it("returns a unified result for valid input", async () => {
    const result = await mock().validate("ok");
    expect(result).toMatchObject({
      valid: true,
      validator: "mock",
      standard,
      conformance: { level: "partial", coverage: null },
      errors: [],
      warnings: [],
      data: "ok",
      metadata: { inputSize: 2 },
    });
    expect(result.metadata.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("is strict by default and applies documented defaults", async () => {
    let seen: ResolvedValidationOptions | undefined;
    await mock((options) => (seen = options)).validate("ok");
    expect(seen).toMatchObject({
      strict: true,
      maxInputSize: DEFAULT_MAX_INPUT_SIZE,
      maxDepth: DEFAULT_MAX_DEPTH,
      includeWarnings: true,
      includeLocations: true,
      maxIssues: DEFAULT_MAX_ISSUES,
    });
    expect(seen?.timeoutMs).toBeUndefined();
  });

  it("marks input invalid when errors exist and omits data", async () => {
    const result = await mock().validate("nope");
    expect(result.valid).toBe(false);
    expect(result.errors.map((issue) => issue.code)).toEqual(["mock.bad"]);
    expect(result).not.toHaveProperty("data");
  });

  it("keeps warnings separate from validity and can drop them", async () => {
    const withWarnings = await mock().validate("warn");
    expect(withWarnings.valid).toBe(true);
    expect(withWarnings.warnings.map((issue) => issue.code)).toEqual([
      "mock.warn",
    ]);
    const without = await mock().validate("warn", { includeWarnings: false });
    expect(without.warnings).toEqual([]);
  });

  it("strips locations when includeLocations is false", async () => {
    const result = await mock().validate("nope", { includeLocations: false });
    expect(result.errors[0]).not.toHaveProperty("location");
  });

  it("measures input size in bytes and enforces maxInputSize before checking", async () => {
    let called = false;
    const validator = mock(() => (called = true));
    expect((await validator.validate("é😀")).metadata.inputSize).toBe(6);
    expect(
      (await validator.validate(new Uint8Array(3))).metadata.inputSize,
    ).toBe(3);
    called = false;
    const result = await validator.validate("okay", { maxInputSize: 3 });
    expect(called).toBe(false);
    expect(result.valid).toBe(false);
    expect(result.errors.map((issue) => issue.code)).toEqual([
      "core.input-too-large",
    ]);
  });

  it("reports an already-aborted signal without running the check", async () => {
    let called = false;
    const result = await mock(() => (called = true)).validate("ok", {
      signal: AbortSignal.abort(),
    });
    expect(called).toBe(false);
    expect(result.valid).toBe(false);
    expect(result.errors.map((issue) => issue.code)).toEqual(["core.aborted"]);
  });

  it("enforces timeoutMs at checkpoints", async () => {
    let checked = false;
    const validator = mock((_options, checkpoint) => {
      checked = true;
      checkpoint();
    });
    // timeoutMs 0 sets the deadline to the start timestamp, so the first
    // checkpoint (before check) must fire even if the clock does not advance.
    const result = await validator.validate("ok", { timeoutMs: 0 });
    expect(checked).toBe(false);
    expect(result.valid).toBe(false);
    expect(result.errors.map((issue) => issue.code)).toEqual(["core.timeout"]);
    expect(result.errors[0]?.message).toMatch(/timeoutMs \(0\)/);
  });

  it("throws for programmer errors: bad input type or option values", async () => {
    // @ts-expect-error runtime guard for untyped callers
    await expect(mock().validate(42)).rejects.toThrow(TypeError);
    await expect(mock().validate("ok", { maxDepth: -1 })).rejects.toThrow(
      RangeError,
    );
    // @ts-expect-error runtime guard for untyped callers
    await expect(mock().validate("ok", { strict: "yes" })).rejects.toThrow(
      TypeError,
    );
  });
});

describe("resolveOptions", () => {
  it("passes explicit values through", () => {
    expect(
      resolveOptions({ strict: false, maxDepth: 3, timeoutMs: 0 }),
    ).toMatchObject({
      strict: false,
      maxDepth: 3,
      timeoutMs: 0,
    });
  });
});

describe("createValidator: inputs, issue caps, and cancellation limits", () => {
  const coverage = {
    level: "partial" as const,
    coverage: null,
    supportedSections: [],
    unsupportedSections: [],
    limitations: [],
  };
  /** Emits `count` issues of the given severity, ignoring maxIssues (to exercise the backstop). */
  const noisy = (count: number, severity: ValidationIssue["severity"]) =>
    createValidator<never>({
      id: "noisy",
      name: "Noisy",
      standard,
      coverage,
      check: () => ({
        issues: Array.from({ length: count }, () => ({
          code: "noisy.issue",
          severity,
          message: "n",
        })),
      }),
    });

  it("accepts any ArrayBufferView and reads exactly its bytes", async () => {
    let seen: Uint8Array | string | undefined;
    const validator = createValidator<never>({
      id: "bytes",
      name: "Bytes",
      standard,
      coverage,
      check: (input) => ((seen = input), { issues: [] }),
    });
    const buffer = new Uint8Array([9, 1, 2, 3, 9]).buffer;
    const result = await validator.validate(new DataView(buffer, 1, 3));
    expect(result.metadata.inputSize).toBe(3);
    expect(seen).toBeInstanceOf(Uint8Array);
    expect([...(seen as Uint8Array)]).toEqual([1, 2, 3]);
  });

  it("caps issues at maxIssues plus one core.too-many-issues warning", async () => {
    const result = await noisy(1000, "warning").validate("x", { maxIssues: 5 });
    expect(result.valid).toBe(true);
    expect(result.warnings.map((issue) => issue.code)).toEqual([
      "noisy.issue",
      "noisy.issue",
      "noisy.issue",
      "noisy.issue",
      "noisy.issue",
      "core.too-many-issues",
    ]);
    expect(result.errors).toEqual([]);
    const defaults = await noisy(1000, "error").validate("x");
    expect(defaults.valid).toBe(false);
    expect(defaults.errors).toHaveLength(DEFAULT_MAX_ISSUES);
    expect(defaults.warnings.map((issue) => issue.code)).toEqual([
      "core.too-many-issues",
    ]);
  });

  it("keeps an error visible when the cap would otherwise drop it", async () => {
    const validator = createValidator<never>({
      id: "mixed",
      name: "Mixed",
      standard,
      coverage,
      check: () => ({
        issues: [
          ...Array.from({ length: 5 }, () => ({
            code: "mixed.warn",
            severity: "warning" as const,
            message: "w",
          })),
          {
            code: "mixed.bad",
            severity: "error",
            message: "e",
          },
        ],
      }),
    });
    const result = await validator.validate("x", { maxIssues: 5 });
    expect(result.valid).toBe(false);
    expect(result.warnings.map((issue) => issue.code)).toEqual([
      "mixed.warn",
      "mixed.warn",
      "mixed.warn",
      "mixed.warn",
      "mixed.warn",
      "core.too-many-issues",
    ]);
    expect(result.errors.map((issue) => issue.code)).toEqual(["mixed.bad"]);
  });

  it("puts info issues in warnings; includeWarnings:false drops all non-errors", async () => {
    expect((await noisy(2, "info").validate("x")).warnings).toHaveLength(2);
    expect(
      (await noisy(2, "info").validate("x", { includeWarnings: false }))
        .warnings,
    ).toEqual([]);
  });

  it("cannot observe an abort requested by another task during a synchronous check", async () => {
    // Documented limitation: only a pre-aborted signal and timeoutMs are honored.
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 0);
    const validator = mock((_options, checkpoint) => {
      const end = performance.now() + 20;
      while (performance.now() < end) checkpoint();
    });
    const result = await validator.validate("ok", {
      signal: controller.signal,
    });
    expect(result.valid).toBe(true);
    expect(controller.signal.aborted).toBe(false);
  });
});
