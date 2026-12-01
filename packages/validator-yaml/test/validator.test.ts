import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  yamlImplementationCoverage,
  yamlStandard,
  yamlValidator,
} from "../src/index.js";

const codes = (issues: { code: string }[]) => issues.map((issue) => issue.code);

describe("yamlValidator metadata", () => {
  it("identifies YAML 1.2.2 and matches the standards registry entry", () => {
    const registered = JSON.parse(
      fs.readFileSync(
        new URL("../../../standards/registry/yaml-1.2.2.json", import.meta.url),
        "utf8",
      ),
    );
    expect(yamlValidator.standard).toEqual(registered);
    expect(yamlStandard).toEqual(registered);
    expect(yamlValidator.id).toBe("yaml");
  });

  it("declares partial conformance and documents coverage", async () => {
    const result = await yamlValidator.validate("a: 1");
    expect(result.conformance).toEqual({ level: "partial", coverage: null });
    expect(yamlImplementationCoverage.supportedSections.length).toBeGreaterThan(
      0,
    );
    expect(
      yamlImplementationCoverage.unsupportedSections.length,
    ).toBeGreaterThan(0);
    expect(yamlImplementationCoverage.limitations.length).toBeGreaterThan(0);
  });
});

describe("plan 16.2 PASS examples", () => {
  it.each([
    ["a: 1\nb: [x, y]\n", [{ a: 1, b: ["x", "y"] }]],
    ["--- 1\n--- 2\n", [1, 2]],
    ["a: &x 1\nb: *x\n", [{ a: 1, b: 1 }]],
    ["%YAML 1.2\n---\nk: v\n", [{ k: "v" }]],
    [
      "n: 0o17\nf: .inf\nb: true\nx: yes\n",
      [{ n: 15, f: Infinity, b: true, x: "yes" }],
    ],
  ])("parses %j", async (text, data) => {
    const result = await yamlValidator.validate(text);
    expect(codes(result.errors)).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.data).toEqual(data);
  });

  it("warns on YAML 1.1 tags and loads them as plain data", async () => {
    const result = await yamlValidator.validate("s: !!set {a, b}\n");
    expect(result.valid).toBe(true);
    expect(codes(result.warnings)).toEqual(["yaml.tag-resolve-failed"]);
    expect(result.data).toEqual([{ s: { a: null, b: null } }]);
  });
});

describe("plan 16.2 FAIL examples", () => {
  it("rejects duplicate keys with a location and section", async () => {
    const result = await yamlValidator.validate("a: 1\na: 2\n");
    expect(result.valid).toBe(false);
    expect(codes(result.errors)).toEqual(["yaml.duplicate-key"]);
    expect(result.errors[0]).toMatchObject({
      location: { line: 2, column: 1 },
      standardReference: { id: "yaml-1.2.2" },
    });
  });

  it.each(["a:\n\t- b\n", "[a, b\n"])("rejects %j", async (text) => {
    const result = await yamlValidator.validate(text);
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors.every((e) => e.code.startsWith("yaml."))).toBe(true);
  });

  it("rejects an undefined alias", async () => {
    expect(
      codes((await yamlValidator.validate("a: *missing\n")).errors),
    ).toEqual(["yaml.bad-alias"]);
  });

  it("caps alias expansion (billion laughs)", async () => {
    let text = "a: &a [x, x, x, x, x, x, x, x, x]\n";
    for (let i = 0; i < 8; i++) {
      const prev = String.fromCharCode(97 + i);
      const name = String.fromCharCode(98 + i);
      text += `${name}: &${name} [${Array(9).fill(`*${prev}`).join(", ")}]\n`;
    }
    const result = await yamlValidator.validate(text);
    expect(codes(result.errors)).toEqual(["yaml.alias-limit-exceeded"]);
  });

  it("enforces maxDepth", async () => {
    const deep = "[".repeat(6) + "]".repeat(6);
    expect(
      codes((await yamlValidator.validate(deep, { maxDepth: 5 })).errors),
    ).toEqual(["yaml.max-depth-exceeded"]);
    expect((await yamlValidator.validate(deep, { maxDepth: 6 })).valid).toBe(
      true,
    );
  });

  it("rejects invalid UTF-8 and accepts UTF-16 with a BOM", async () => {
    const bad = await yamlValidator.validate(
      new Uint8Array([0x61, 0x3a, 0x20, 0xff]),
    );
    expect(codes(bad.errors)).toEqual(["yaml.invalid-encoding"]);
    const utf16 = new Uint8Array([
      0xff, 0xfe, 0x61, 0, 0x3a, 0, 0x20, 0, 0x31, 0,
    ]);
    const ok = await yamlValidator.validate(utf16);
    expect(ok.data).toEqual([{ a: 1 }]);
  });

  it("defines __proto__ as an own key without changing prototypes", async () => {
    const result = await yamlValidator.validate("__proto__: 1\n");
    const doc = (result.data as Record<string, unknown>[])[0] ?? {};
    expect(Object.hasOwn(doc, "__proto__")).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
