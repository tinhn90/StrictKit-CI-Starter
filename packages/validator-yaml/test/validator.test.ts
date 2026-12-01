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

describe("review round 1 (PR #5)", () => {
  it.each([
    "? [a, b]\n: 1\n? [a, b]\n: 2\n",
    "? - a\n  - b\n: 1\n? [a, b]\n: 2\n",
    "? {x: 1, y: [2]}\n: 1\n? {y: [2], x: 1}\n: 2\n",
  ])("M1: rejects equal collection keys %j", async (text) => {
    const result = await yamlValidator.validate(text);
    expect(codes(result.errors)).toEqual(["yaml.duplicate-key"]);
    expect(result.errors[0]?.standardReference?.section).toBe("3.2.1.3");
    expect(result.errors[0]?.location?.line).toBeGreaterThan(1);
  });

  it.each([
    "? [a, b]\n: 1\n? [b, a]\n: 2\n",
    '? [1]\n: 1\n? ["1"]\n: 2\n',
    "? {x: 1}\n: 1\n? {x: 2}\n: 2\n",
  ])("M1: keeps distinct collection keys %j", async (text) => {
    expect(codes((await yamlValidator.validate(text)).errors)).toEqual([]);
  });

  it("L1: maxDepth counts nesting reached through aliases", async () => {
    const text = "n0: &n0 [0]\nn1: &n1 [*n0]\nn2: [*n1]\n";
    expect(
      codes((await yamlValidator.validate(text, { maxDepth: 3 })).errors),
    ).toEqual(["yaml.max-depth-exceeded"]);
    expect((await yamlValidator.validate(text, { maxDepth: 4 })).valid).toBe(
      true,
    );
    // A self-referencing alias is valid YAML and does not loop.
    expect((await yamlValidator.validate("a: &a [*a]\n")).valid).toBe(true);
  });

  it("L2: alias errors carry a location", async () => {
    const bad = await yamlValidator.validate("x: 1\na: *missing\n");
    expect(bad.errors[0]).toMatchObject({
      code: "yaml.bad-alias",
      location: { line: 2, column: 4, offset: 8 },
    });
    let laughs = "a0: &a0 [x, x, x, x, x, x, x, x, x, x]\n";
    for (let i = 1; i <= 8; i++)
      laughs += `a${i}: &a${i} [${`*a${i - 1}, `.repeat(9)}*a${i - 1}]\n`;
    const limit = await yamlValidator.validate(laughs);
    expect(codes(limit.errors)).toEqual(["yaml.alias-limit-exceeded"]);
    expect(limit.errors[0]?.location?.line).toBeGreaterThan(1);
  });

  it("L3: turbo re-runs conformance when YAML fixtures change", () => {
    const turbo = JSON.parse(
      fs.readFileSync(new URL("../../../turbo.json", import.meta.url), "utf8"),
    );
    expect(turbo.tasks["test:conformance"].inputs).toContain(
      "../../conformance/yaml/**",
    );
  });

  it("L4: warns when distinct keys collide in data", async () => {
    const result = await yamlValidator.validate('1: a\n"1": b\n');
    expect(result.valid).toBe(true);
    expect(codes(result.warnings)).toEqual(["yaml.key-collision"]);
    expect(result.warnings[0]?.location).toMatchObject({ line: 2, column: 1 });
    expect(result.data).toEqual([{ 1: "b" }]);
  });
});
