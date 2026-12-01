import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createInstanceValidator,
  jsonSchemaImplementationCoverage,
  jsonSchemaStandard,
  jsonSchemaValidator,
} from "../src/index.js";

const codes = (issues: { code: string }[]) => issues.map((issue) => issue.code);

describe("metadata", () => {
  it("identifies Draft 2020-12 and matches the standards registry entry", () => {
    const registered = JSON.parse(
      fs.readFileSync(
        new URL(
          "../../../standards/registry/json-schema-2020-12.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(jsonSchemaValidator.standard).toEqual(registered);
    expect(jsonSchemaStandard).toEqual(registered);
    expect(jsonSchemaValidator.id).toBe("json-schema");
    expect(createInstanceValidator(true).id).toBe("json-schema-instance");
  });

  it("declares partial conformance and documents coverage", async () => {
    const result = await jsonSchemaValidator.validate("{}");
    expect(result.conformance).toEqual({ level: "partial", coverage: null });
    expect(
      jsonSchemaImplementationCoverage.supportedSections.length,
    ).toBeGreaterThan(0);
    expect(
      jsonSchemaImplementationCoverage.unsupportedSections.length,
    ).toBeGreaterThan(0);
    expect(jsonSchemaImplementationCoverage.limitations.length).toBeGreaterThan(
      0,
    );
  });
});

describe("plan 18.2 PASS examples", () => {
  const schema = { type: "object", required: ["a"] };

  it("accepts a valid schema document and returns it as data", async () => {
    const result = await jsonSchemaValidator.validate(JSON.stringify(schema));
    expect(codes(result.errors)).toEqual([]);
    expect(result.data).toEqual(schema);
  });

  it("accepts a valid instance", async () => {
    const result = await createInstanceValidator(schema).validate('{"a": 1}');
    expect(result.valid).toBe(true);
    expect(result.data).toEqual({ a: 1 });
  });

  it("resolves $ref, $anchor, and $dynamicRef", async () => {
    const tree = {
      $id: "https://example.com/tree",
      $dynamicAnchor: "node",
      type: "object",
      properties: {
        data: true,
        children: { type: "array", items: { $dynamicRef: "#node" } },
      },
    };
    const strict = {
      $id: "https://example.com/strict-tree",
      $dynamicAnchor: "node",
      $ref: "tree",
      unevaluatedProperties: false,
    };
    const validator = createInstanceValidator(strict, {
      schemas: { "https://example.com/tree": tree },
    });
    expect(
      (await validator.validate('{"children": [{"data": 1}]}')).valid,
    ).toBe(true);
    const typo = await validator.validate('{"children": [{"daat": 1}]}');
    expect(typo.valid).toBe(false);
    expect(codes(typo.errors)).toContain("json-schema.unevaluated-properties");

    const anchored = createInstanceValidator({
      $defs: { n: { $anchor: "num", type: "number" } },
      properties: { a: { $ref: "#num" }, b: { $ref: "#/$defs/n" } },
    });
    expect((await anchored.validate('{"a": 1, "b": 2}')).valid).toBe(true);
    expect((await anchored.validate('{"a": "x"}')).valid).toBe(false);
  });

  it("collects annotations for unevaluatedProperties across allOf", async () => {
    const validator = createInstanceValidator({
      allOf: [{ properties: { a: true } }],
      properties: { b: true },
      unevaluatedProperties: false,
    });
    expect((await validator.validate('{"a": 1, "b": 2}')).valid).toBe(true);
    const extra = await validator.validate('{"a": 1, "c": 3}');
    expect(codes(extra.errors)).toEqual(["json-schema.unevaluated-properties"]);
    expect(extra.errors[0]?.path).toBe("/c");
  });

  it("treats format as an annotation", async () => {
    const validator = createInstanceValidator({ format: "email" });
    expect((await validator.validate('"not an email"')).valid).toBe(true);
  });
});

describe("plan 18.2 FAIL examples", () => {
  it("rejects an invalid schema document", async () => {
    const result = await jsonSchemaValidator.validate('{"type": "objekt"}');
    expect(result.valid).toBe(false);
    expect(codes(result.errors)).toContain("json-schema.any-of");
    expect(result.errors[0]?.path).toBe("/type");
  });

  it("reports required and nested type failures with instance paths", async () => {
    const required = await createInstanceValidator({
      type: "object",
      required: ["a"],
    }).validate("{}");
    expect(codes(required.errors)).toEqual(["json-schema.required"]);
    expect(required.errors[0]?.path).toBe("");

    const nested = await createInstanceValidator({
      properties: { a: { type: "integer" } },
    }).validate('{"a": "x"}');
    expect(codes(nested.errors)).toEqual(["json-schema.type"]);
    expect(nested.errors[0]).toMatchObject({
      path: "/a",
      standardReference: { id: "json-schema-2020-12" },
    });
  });

  it("rejects duplicate keys in the instance before evaluation", async () => {
    const result =
      await createInstanceValidator(true).validate('{"a": 1, "a": 2}');
    expect(codes(result.errors)).toEqual(["json.duplicate-key"]);
  });

  it("throws on an invalid schema or an unresolvable reference", () => {
    expect(() => createInstanceValidator({ $ref: "missing.json" })).toThrow(
      TypeError,
    );
    expect(() => createInstanceValidator({ type: "objekt" })).toThrow(
      TypeError,
    );
    expect(() => createInstanceValidator('{"a": 1, "a": 2}')).toThrow(
      TypeError,
    );
  });

  it("stops reference cycles that do not consume the instance", async () => {
    const validator = createInstanceValidator({
      $defs: { a: { $ref: "#/$defs/a" } },
      $ref: "#/$defs/a",
    });
    const result = await validator.validate("1");
    expect(codes(result.errors)).toEqual(["json-schema.evaluation-limit"]);
  });

  it("refuses an unknown required vocabulary", () => {
    expect(() =>
      createInstanceValidator(
        { $schema: "https://example.com/meta", type: "string" },
        {
          schemas: {
            "https://example.com/meta": {
              $schema: "https://json-schema.org/draft/2020-12/schema",
              $id: "https://example.com/meta",
              $vocabulary: {
                "https://json-schema.org/draft/2020-12/vocab/core": true,
                "https://example.com/vocab/unknown": true,
              },
            },
          },
        },
      ),
    ).toThrow(TypeError);
  });

  it("never fetches remote references", () => {
    expect(() =>
      createInstanceValidator({ $ref: "https://example.com/remote.json" }),
    ).toThrow(TypeError);
  });
});

describe("review round 1 (PR #6)", () => {
  it("M1: rejects catastrophic patterns at compile time, fast", async () => {
    const started = Date.now();
    for (const pattern of [
      "(a+)+$",
      "^(a*)*b",
      "(x|x)*y",
      "^(\\w|\\d)+$",
      "((ab)*c)*",
    ]) {
      expect(() =>
        createInstanceValidator({ type: "string", pattern }),
      ).toThrow(/json-schema\.unsafe-pattern/);
      expect(() =>
        createInstanceValidator({ patternProperties: { [pattern]: true } }),
      ).toThrow(/json-schema\.unsafe-pattern/);
    }
    const doc = await jsonSchemaValidator.validate(
      '{"properties": {"a": {"pattern": "(a+)+$"}}}',
    );
    expect(doc.valid).toBe(true);
    expect(doc.warnings.map((w) => w.code)).toEqual([
      "json-schema.unsafe-pattern",
    ]);
    expect(doc.warnings[0]?.path).toBe("/properties/a/pattern");
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("M1: keeps ordinary patterns", async () => {
    for (const pattern of [
      "^[a-z]+(-[a-z]+)*$",
      "(foo|bar)+",
      "^\\d{3}-\\d{4}$",
      "^(https?|ftp)://",
      "a{2,5}(b|c)?",
    ]) {
      const v = createInstanceValidator({ type: "string", pattern });
      expect((await v.validate('"zzz"')).errors.length).toBeLessThanOrEqual(1);
    }
  });

  it("M1: caps the string length tested against a pattern", async () => {
    const v = createInstanceValidator(
      { type: "string", pattern: "^a*$" },
      { maxPatternInputLength: 100 },
    );
    expect((await v.validate(JSON.stringify("a".repeat(100)))).valid).toBe(
      true,
    );
    const long = await v.validate(JSON.stringify("a".repeat(101)));
    expect(long.errors.map((e) => e.code)).toEqual([
      "json-schema.pattern-input-too-long",
    ]);
  });

  it("L1: pre-checks references inside options.schemas", () => {
    expect(() =>
      createInstanceValidator(
        { $ref: "https://example.com/a.json" },
        {
          schemas: {
            "https://example.com/a.json": {
              $ref: "https://example.com/missing.json",
            },
          },
        },
      ),
    ).toThrow(TypeError);
  });

  it("L2: turbo re-runs conformance when JSON Schema fixtures change", () => {
    const turbo = JSON.parse(
      fs.readFileSync(new URL("../../../turbo.json", import.meta.url), "utf8"),
    );
    expect(turbo.tasks["test:conformance"].inputs).toContain(
      "../../conformance/json-schema/**",
    );
  });
});
