import fs from "node:fs";
import { createRequire } from "node:module";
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

  it("treats a BOM in string input like a BOM in bytes", async () => {
    const result = await jsonValidator.validate("\ufeff{}");
    expect(codes(result.errors)).toEqual(["json.bom"]);
  });

  it("measures maxInputSize in UTF-8 bytes for string input", async () => {
    expect(
      (await jsonValidator.validate('"é"', { maxInputSize: 4 })).valid,
    ).toBe(true);
    const over = await jsonValidator.validate('"é"', { maxInputSize: 3 });
    expect(codes(over.errors)).toEqual(["core.input-too-large"]);
  });

  it("keeps constructor and prototype members as plain own data", async () => {
    const result = await jsonValidator.validate(
      '{"constructor": {"prototype": 1}, "prototype": 2}',
    );
    const data = result.data as Record<string, unknown>;
    expect(Object.keys(data)).toEqual(["constructor", "prototype"]);
    expect(data.constructor).toEqual({ prototype: 1 });
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
  });

  it("treats number overflow as an error only in strict mode and reports underflow", async () => {
    expect(codes((await jsonValidator.validate("1e400")).errors)).toEqual([
      "json.number-overflow",
    ]);
    const lenient = await jsonValidator.validate("-1e400", { strict: false });
    expect(lenient.valid).toBe(true);
    expect(codes(lenient.warnings)).toEqual(["json.number-overflow"]);
    const underflow = await jsonValidator.validate("[1e-400, 0e-400]");
    expect(underflow.valid).toBe(true);
    expect(codes(underflow.warnings)).toEqual(["json.number-underflow"]);
  });

  describe("issue flooding (bounded time and memory)", () => {
    const run = async (text: string) => {
      const started = performance.now();
      const result = await jsonValidator.validate(text);
      return { result, ms: performance.now() - started };
    };

    it("deep x many: stops collecting at maxIssues", async () => {
      // ~1.8 MB; previously exhausted a 4 GB heap.
      const text =
        "[".repeat(500) +
        '"\\uD800",'.repeat(200_000) +
        '"x"' +
        "]".repeat(500);
      const { result, ms } = await run(text);
      expect(result.valid).toBe(false);
      expect(result.errors).toHaveLength(100);
      expect(
        codes(result.errors).every((code) => code === "json.lone-surrogate"),
      ).toBe(true);
      expect(codes(result.warnings)).toEqual(["core.too-many-issues"]);
      expect(result.errors[0]?.path).toBe("/0".repeat(500));
      expect(ms).toBeLessThan(2000);
    });

    it("flat x many: stops collecting at maxIssues", async () => {
      const text = "{" + '"a": 1, '.repeat(200_000) + '"a": 1}';
      const { result, ms } = await run(text);
      expect(
        codes(result.errors).filter((code) => code === "json.duplicate-key"),
      ).toHaveLength(100);
      expect(codes(result.warnings)).toEqual(["core.too-many-issues"]);
      expect(ms).toBeLessThan(2000);
    });
  });

  describe("issue cap does not change input validity", () => {
    it("keeps 101 unsafe integers valid with data and a truncation warning", async () => {
      const text = `[${"9007199254740993,".repeat(100)}9007199254740993]`;
      const result = await jsonValidator.validate(text);
      expect(result.valid).toBe(true);
      expect(result.data).toEqual(JSON.parse(text));
      expect(
        codes(result.warnings).filter((code) => code === "json.unsafe-integer"),
      ).toHaveLength(100);
      expect(result.warnings.at(-1)?.code).toBe("core.too-many-issues");
      expect(result.errors).toEqual([]);
    });

    it("stays valid when maxIssues is 0 and the input has only warnings", async () => {
      const result = await jsonValidator.validate("[1e-400]", { maxIssues: 0 });
      expect(result.valid).toBe(true);
      expect(result.data).toEqual([0]);
      expect(codes(result.warnings)).toEqual(["core.too-many-issues"]);
      expect(result.errors).toEqual([]);
    });

    it("stays valid when only warnings exceed the cap, even with includeWarnings false", async () => {
      const text = `[${Array.from({ length: 150 }, () => "1e-400").join(",")}]`;
      const result = await jsonValidator.validate(text, {
        strict: false,
        includeWarnings: false,
      });
      expect(result.valid).toBe(true);
      expect(result.data).toEqual(Array.from({ length: 150 }, () => 0));
      expect(result.warnings).toEqual([]);
      expect(result.errors).toEqual([]);
    });

    it("is still invalid when an error occurs after the cap", async () => {
      const syntax = await jsonValidator.validate("[1e-400, 1e-400, ?]", {
        maxIssues: 1,
      });
      expect(syntax.valid).toBe(false);
      expect(codes(syntax.warnings)).toEqual([
        "json.number-underflow",
        "core.too-many-issues",
      ]);
      expect(codes(syntax.errors)).toEqual(["json.unexpected-character"]);
      expect(syntax).not.toHaveProperty("data");

      const overflow = await jsonValidator.validate("[1e-400, 1e-400, 1e400]", {
        maxIssues: 1,
      });
      expect(overflow.valid).toBe(false);
      expect(codes(overflow.warnings)).toEqual([
        "json.number-underflow",
        "core.too-many-issues",
      ]);
      expect(codes(overflow.errors)).toEqual(["json.number-overflow"]);
    });
  });

  it("resolves for require() as well as import (exports default condition)", async () => {
    const require = createRequire(import.meta.url);
    expect(require.resolve("@strictly-validator-kit/core")).toMatch(
      /core[\\/]dist[\\/]index\.js$/,
    );
    expect(require.resolve("@strictly-validator-kit/validator-json")).toMatch(
      /validator-json[\\/]dist[\\/]index\.js$/,
    );
    // require(esm) is unflagged on Node >= 22.12; Node 20 only checks resolution.
    if (
      (process.features as unknown as Record<string, unknown>)
        .require_module === true
    ) {
      expect(
        typeof require("@strictly-validator-kit/validator-json").jsonValidator
          .validate,
      ).toBe("function");
    }
  });
});

describe("parser hot-path guards (lazy pointers, member assignment)", () => {
  it("builds JSON Pointers through escaped keys and array indexes", async () => {
    const result = await jsonValidator.validate(
      '{"a~b": [0, {"c/d": [1, 2, {"k": 1, "k": 2}]}], "z": {"y": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, {"q": 1e400}]}}',
      { strict: false },
    );
    expect(result.warnings.map((w) => [w.code, w.path])).toEqual([
      ["json.duplicate-key", "/a~0b/1/c~1d/2/k"],
      ["json.number-overflow", "/z/y/11/q"],
    ]);
  });

  it("keeps the last value for duplicate names in non-strict mode", async () => {
    const result = await jsonValidator.validate(
      '{"a": 1, "b": 2, "a": {"x": 3}}',
      { strict: false },
    );
    expect(result.data).toEqual({ a: { x: 3 }, b: 2 });
    expect(Object.keys(result.data as object)).toEqual(["a", "b"]);
  });

  it("does not invoke setters inherited from Object.prototype", async () => {
    let called = false;
    Object.defineProperty(Object.prototype, "skPolluted", {
      configurable: true,
      set() {
        called = true;
      },
    });
    try {
      const result = await jsonValidator.validate('{"skPolluted": 1}');
      expect(called).toBe(false);
      expect(
        Object.getOwnPropertyDescriptor(result.data, "skPolluted"),
      ).toEqual({
        value: 1,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    } finally {
      delete (Object.prototype as Record<string, unknown>).skPolluted;
    }
  });
});
