import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  tomlImplementationCoverage,
  tomlStandard,
  tomlValidator,
} from "../src/index.js";

const codes = (issues: { code: string }[]) => issues.map((issue) => issue.code);
const errorsOf = async (text: string) =>
  codes((await tomlValidator.validate(text)).errors);

describe("tomlValidator metadata", () => {
  it("identifies TOML 1.0.0 and matches the standards registry entry", () => {
    const registered = JSON.parse(
      fs.readFileSync(
        new URL("../../../standards/registry/toml-1.0.0.json", import.meta.url),
        "utf8",
      ),
    );
    expect(tomlValidator.standard).toEqual(registered);
    expect(tomlStandard).toEqual(registered);
    expect(tomlValidator.id).toBe("toml");
  });

  it("declares partial conformance and documents coverage", async () => {
    const result = await tomlValidator.validate("a = 1");
    expect(result.conformance).toEqual({ level: "partial", coverage: null });
    expect(tomlImplementationCoverage.supportedSections.length).toBeGreaterThan(
      0,
    );
    expect(
      tomlImplementationCoverage.unsupportedSections.length,
    ).toBeGreaterThan(0);
    expect(tomlImplementationCoverage.limitations.length).toBeGreaterThan(0);
  });
});

describe("plan 15.3 PASS examples", () => {
  it("parses a document with tables and an offset date-time", async () => {
    const result = await tomlValidator.validate(
      'title = "x"\n[owner]\ndob = 1979-05-27T07:32:00-08:00\n',
    );
    expect(codes(result.errors)).toEqual([]);
    expect(result.data?.title).toBe("x");
    const owner = result.data?.owner as { dob: Date };
    expect(owner.dob.getTime()).toBe(Date.UTC(1979, 4, 27, 15, 32));
  });

  it.each([
    '[[products]]\nname = "a"\n[[products]]\nname = "b"\n',
    "a.b.c = 1\n",
    "big = 9223372036854775807\n",
    "leap = 2024-02-29\n",
    "t = 07:32:00\n",
    "2023-02-29 = 1\n",
  ])("accepts %j", async (text) => {
    expect(await errorsOf(text)).toEqual([]);
  });

  it("keeps int64 values exact", async () => {
    const result = await tomlValidator.validate("big = 9223372036854775807\n");
    expect(result.data?.big).toBe(9223372036854775807n);
  });
});

describe("plan 15.3 FAIL examples", () => {
  it("reports a duplicate key as a syntax error with its location", async () => {
    const result = await tomlValidator.validate("a = 1\na = 2\n");
    expect(result.valid).toBe(false);
    expect(codes(result.errors)).toEqual(["toml.syntax-error"]);
    expect(result.errors[0]?.location?.line).toBe(2);
  });

  it.each([
    ["[t]\n[t]\n", "toml.syntax-error"],
    ["x = 9223372036854775808\n", "toml.syntax-error"],
    ["t = { a = 1, }\n", "toml.unsupported-syntax"],
    ["t = {\n a = 1 }\n", "toml.unsupported-syntax"],
    ['s = "\\x41"\n', "toml.unsupported-syntax"],
    ['s = "\\e"\n', "toml.unsupported-syntax"],
    ["t = 07:32\n", "toml.unsupported-syntax"],
    ["d = 2023-02-29\n", "toml.invalid-date"],
  ])("rejects %j with %s", async (text, code) => {
    expect(await errorsOf(text)).toEqual([code]);
  });

  it("locates 1.1-only syntax and invalid dates", async () => {
    const comma = await tomlValidator.validate("a = 1\nt = { a = 1, }\n");
    expect(comma.errors[0]).toMatchObject({
      location: { line: 2, column: 12 },
      standardReference: { id: "toml-1.0.0", section: "Inline Table" },
    });
    const date = await tomlValidator.validate("d = 2023-02-29\n");
    expect(date.errors[0]).toMatchObject({
      location: { line: 1, column: 5, offset: 4 },
    });
  });

  it("rejects invalid UTF-8 and nesting beyond maxDepth", async () => {
    const bytes = new Uint8Array([0x61, 0x3d, 0x22, 0xff, 0x22]);
    expect(codes((await tomlValidator.validate(bytes)).errors)).toEqual([
      "toml.invalid-encoding",
    ]);
    const deep = "a = " + "[".repeat(5) + "]".repeat(5);
    expect(
      codes((await tomlValidator.validate(deep, { maxDepth: 4 })).errors),
    ).toEqual(["toml.max-depth-exceeded"]);
    expect((await tomlValidator.validate(deep, { maxDepth: 5 })).valid).toBe(
      true,
    );
  });
});

describe("lexical pass does not misfire", () => {
  it.each([
    'a = "# { , 07:32 \\\\x41"\n',
    "a = '\\x41 \\e'\n",
    "a = 1 # t = { a = 1, }\n",
    'a = """\n{ a = 1, }\n07:32"""\n',
    "a = [ { x = 1 },\n  { x = 2 } ]\n",
    "[a.'b.c']\nd = 1990-01-01 07:32:00\n",
    '[[x."]["]]\ny = 1\n',
  ])("accepts %j", async (text) => {
    expect(await errorsOf(text)).toEqual([]);
  });

  it("defines __proto__ as an own key of a null-prototype table", async () => {
    const result = await tomlValidator.validate("__proto__ = 1\n");
    expect(result.valid).toBe(true);
    expect(Object.hasOwn(result.data ?? {}, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(result.data)).toBeNull();
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
});

describe("review round 1 (PR #4)", () => {
  it.each([
    ['["k\\x41"]\n', 1, 4],
    ['[["k\\e"]]\n', 1, 5],
    ['[a."b\\x41".c]\n', 1, 6],
    ['x = 1\n[ a . "\\e" ]\n', 2, 9],
  ])(
    "M1: rejects 1.1 escapes in quoted header keys %j",
    async (text, line, column) => {
      const result = await tomlValidator.validate(text);
      expect(codes(result.errors)).toEqual(["toml.unsupported-syntax"]);
      expect(result.errors[0]).toMatchObject({
        location: { line, column },
        standardReference: { id: "toml-1.0.0", section: "String" },
      });
    },
  );

  it("M1: still accepts TOML 1.0 escapes and literal keys in headers", async () => {
    const result = await tomlValidator.validate(
      "[\"a\\u0041\\t\"]\n[['x\\e']]\n",
    );
    expect(codes(result.errors)).toEqual([]);
  });

  it("L1: tags a local date-time without seconds with Local Date-Time", async () => {
    const result = await tomlValidator.validate("d = 2020-01-01T07:32\n");
    expect(codes(result.errors)).toEqual(["toml.unsupported-syntax"]);
    expect(result.errors[0]?.standardReference?.section).toBe(
      "Local Date-Time",
    );
    const offset = await tomlValidator.validate("d = 2020-01-01T07:32Z\n");
    expect(offset.errors[0]?.standardReference?.section).toBe(
      "Offset Date-Time",
    );
  });

  it("L2: parser errors carry an offset", async () => {
    const result = await tomlValidator.validate("a = 1\r\na = 2\n");
    expect(result.errors[0]?.location).toEqual({
      line: 2,
      column: 1,
      offset: 7,
    });
  });

  it("L2: int64 overflow carries a path and a location", async () => {
    const result = await tomlValidator.validate(
      "a = 1\n[t]\nb = [1, -9_223_372_036_854_775_809]\n",
    );
    expect(codes(result.errors)).toEqual(["toml.syntax-error"]);
    expect(result.errors[0]).toMatchObject({
      path: "/t/b/1",
      location: { line: 3, column: 9, offset: 18 },
    });
    const hex = await tomlValidator.validate("h = 0x8000_0000_0000_0000\n");
    expect(hex.errors[0]?.location).toMatchObject({ line: 1, column: 5 });
  });
});
