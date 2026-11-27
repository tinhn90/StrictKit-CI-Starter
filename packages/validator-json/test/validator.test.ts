import fs from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  jsonImplementationCoverage,
  jsonStandard,
  jsonValidator,
} from "../src/index.js";

const codes = (issues: { code: string }[]) => issues.map((issue) => issue.code);

describe("jsonValidator", () => {
  it("identifies RFC 8259 and matches the standards registry entry", () => {
    const registered = JSON.parse(
      fs.readFileSync(
        new URL("../../../standards/registry/rfc8259.json", import.meta.url),
        "utf8",
      ),
    );
    expect(jsonValidator.standard).toEqual(registered);
    expect(jsonStandard).toEqual(registered);
  });

  it("declares partial conformance with unmeasured coverage", async () => {
    const result = await jsonValidator.validate("{}");
    expect(result.conformance).toEqual({ level: "partial", coverage: null });
    expect(jsonImplementationCoverage.supportedSections.length).toBeGreaterThan(
      0,
    );
    expect(
      jsonImplementationCoverage.unsupportedSections.length,
    ).toBeGreaterThan(0);
  });

  it("returns parsed data for valid string and UTF-8 byte input", async () => {
    const text = '{"a": [1, "é", true, null]}';
    const fromString = await jsonValidator.validate(text);
    const fromBytes = await jsonValidator.validate(
      new TextEncoder().encode(text),
    );
    expect(fromString.valid).toBe(true);
    expect(fromString.data).toEqual({ a: [1, "é", true, null] });
    expect(fromBytes.data).toEqual(fromString.data);
    expect(fromBytes.metadata.inputSize).toBe(
      new TextEncoder().encode(text).length,
    );
  });

  it("reports location, section reference, and stops at the first syntax error", async () => {
    const result = await jsonValidator.validate('{\n  "a": [1,,2]\n}');
    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({
      code: "json.unexpected-character",
      severity: "error",
      path: "/a/1",
      location: { line: 2, column: 11, offset: 12 },
      standardReference: { id: "rfc8259", section: "3" },
    });
  });

  it("rejects duplicate names in strict mode with a JSON Pointer path", async () => {
    const result = await jsonValidator.validate('{"x": {"a/b": 1, "a/b": 2}}');
    expect(codes(result.errors)).toEqual(["json.duplicate-key"]);
    expect(result.errors[0]?.path).toBe("/x/a~1b");
  });

  it("downgrades interoperability findings to warnings only when strict is false", async () => {
    const result = await jsonValidator.validate(
      '\ufeff{"a": "\\ud800", "a": 1}',
      { strict: false },
    );
    expect(result.valid).toBe(true);
    expect(codes(result.warnings)).toEqual([
      "json.bom",
      "json.lone-surrogate",
      "json.duplicate-key",
    ]);
    expect(result.data).toEqual({ a: 1 });
  });

  it("does not let __proto__ members change object prototypes", async () => {
    const result = await jsonValidator.validate(
      '{"__proto__": {"polluted": true}}',
    );
    const data = result.data as Record<string, unknown>;
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
    expect(Object.keys(data)).toEqual(["__proto__"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("enforces maxDepth without exhausting the call stack", async () => {
    const deep = "[".repeat(200_000) + "]".repeat(200_000);
    const limited = await jsonValidator.validate(deep);
    expect(codes(limited.errors)).toEqual(["json.max-depth-exceeded"]);
    const allowed = await jsonValidator.validate(deep, {
      maxDepth: 200_000,
      maxInputSize: 1_000_000,
    });
    expect(allowed.valid).toBe(true);
  });

  it("rejects unpaired surrogate code units in string input", async () => {
    const result = await jsonValidator.validate('["\ud800"]');
    expect(codes(result.errors)).toEqual(["json.invalid-encoding"]);
  });

  it("agrees with JSON.parse on serializer output (differential)", async () => {
    await fc.assert(
      fc.asyncProperty(fc.jsonValue(), async (value) => {
        const text = JSON.stringify(value);
        const result = await jsonValidator.validate(text);
        expect(result.errors).toEqual([]);
        expect(result.data).toStrictEqual(JSON.parse(text));
      }),
      { numRuns: 300 },
    );
  });
});
