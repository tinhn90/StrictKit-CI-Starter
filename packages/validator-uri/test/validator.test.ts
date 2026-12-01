import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  parseUriReference,
  resolveReference,
  uriImplementationCoverage,
  uriReferenceValidator,
  uriStandard,
  uriValidator,
} from "../src/index.js";

const codes = (issues: { code: string }[]) => issues.map((issue) => issue.code);

describe("uriValidator metadata", () => {
  it("identifies RFC 3986 and matches the standards registry entry", () => {
    const registered = JSON.parse(
      fs.readFileSync(
        new URL("../../../standards/registry/rfc3986.json", import.meta.url),
        "utf8",
      ),
    );
    expect(uriValidator.standard).toEqual(registered);
    expect(uriReferenceValidator.standard).toEqual(registered);
    expect(uriStandard).toEqual(registered);
    expect(uriValidator.id).toBe("uri");
    expect(uriReferenceValidator.id).toBe("uri-reference");
  });

  it("declares partial conformance and documents coverage", async () => {
    const result = await uriValidator.validate("a:b");
    expect(result.conformance).toEqual({ level: "partial", coverage: null });
    expect(uriImplementationCoverage.supportedSections.length).toBeGreaterThan(
      0,
    );
    expect(
      uriImplementationCoverage.unsupportedSections.length,
    ).toBeGreaterThan(0);
    expect(uriImplementationCoverage.limitations.length).toBeGreaterThan(0);
  });
});

describe("plan 14.3 PASS examples (uri)", () => {
  it.each([
    "https://example.com/a/b?x=1#frag",
    "urn:oasis:names:specification:docbook:dtd:xml:4.1.2",
    "http://[2001:db8::7]:8080/",
    "http://[v7.fe80::abcd]/",
    "file:///etc/hosts",
    "http://example.com:/",
  ])("accepts %s", async (input) => {
    const result = await uriValidator.validate(input);
    expect(codes(result.errors)).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.warnings).toEqual([]);
  });

  it("warns on lowercase percent-encoding and uppercase scheme", async () => {
    const pct = await uriValidator.validate("mailto:%7euser@example.com");
    expect(pct.valid).toBe(true);
    expect(codes(pct.warnings)).toEqual(["uri.lowercase-percent-encoding"]);
    expect(pct.warnings[0]).toMatchObject({
      location: { line: 1, column: 8, offset: 7 },
      standardReference: { id: "rfc3986", section: "2.1" },
    });
    const scheme = await uriValidator.validate("HTTP://x");
    expect(scheme.valid).toBe(true);
    expect(codes(scheme.warnings)).toEqual(["uri.uppercase-scheme"]);
  });
});

describe("plan 14.3 FAIL examples (uri)", () => {
  it.each([
    ["//example.com/path", "uri.missing-scheme"],
    ["1http://x", "uri.invalid-scheme"],
    ["http://x/%zz", "uri.invalid-percent-encoding"],
    ["http://[::1::2]/", "uri.invalid-host"],
    ["http://[1:2:3:4:5:6:7:8:9]/", "uri.invalid-host"],
    ["http://x:80a/", "uri.invalid-port"],
    ["", "uri.empty"],
    ["http://x\n", "uri.invalid-character"],
  ])("rejects %j with %s", async (input, code) => {
    const result = await uriValidator.validate(input);
    expect(result.valid).toBe(false);
    expect(codes(result.errors)).toEqual([code]);
  });

  it("reports the location and section of an invalid character", async () => {
    const result = await uriValidator.validate("http://exa mple.com");
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({
      code: "uri.invalid-character",
      severity: "error",
      location: { line: 1, column: 11, offset: 10 },
      standardReference: { id: "rfc3986", section: "3.2.2" },
    });
  });

  it("does not trim or normalize input", async () => {
    expect((await uriValidator.validate(" http://x")).valid).toBe(false);
    expect((await uriValidator.validate("http://x ")).valid).toBe(false);
  });
});

describe("uriReferenceValidator", () => {
  it.each(["//example.com/path", "", "./1a:b", "#f", "?q", "../a", "a:b"])(
    "accepts %j",
    async (input) => {
      const result = await uriReferenceValidator.validate(input);
      expect(codes(result.errors)).toEqual([]);
      expect(result.valid).toBe(true);
    },
  );

  it("rejects a colon in the first segment of a relative-path reference", async () => {
    const result = await uriReferenceValidator.validate("1a:b");
    expect(codes(result.errors)).toEqual(["uri.invalid-path"]);
    expect(result.errors[0]?.standardReference).toEqual({
      id: "rfc3986",
      section: "4.2",
    });
  });
});

describe("input handling", () => {
  it("accepts UTF-8 bytes and rejects invalid UTF-8", async () => {
    const ok = await uriValidator.validate(new TextEncoder().encode("a:b"));
    expect(ok.valid).toBe(true);
    const bad = await uriValidator.validate(new Uint8Array([0x61, 0x3a, 0xff]));
    expect(codes(bad.errors)).toEqual(["uri.invalid-encoding"]);
  });

  it("locates invalid UTF-8 and cites the standard (review L1)", async () => {
    const bad = await uriValidator.validate(new Uint8Array([0x61, 0x3a, 0xff]));
    expect(bad.errors[0]).toMatchObject({
      code: "uri.invalid-encoding",
      location: { line: 1, column: 3, offset: 2 },
      standardReference: { id: "rfc3986", section: "2.5" },
    });
    // Offsets count decoded UTF-16 code units, like every other issue.
    const multi = await uriReferenceValidator.validate(
      new Uint8Array([0x61, 0xc3, 0xa9, 0xe2, 0x28, 0xa1]),
    );
    expect(multi.errors[0]).toMatchObject({
      code: "uri.invalid-encoding",
      location: { line: 1, column: 3, offset: 2 },
    });
  });

  it("returns components as data for a valid URI", async () => {
    const result = await uriValidator.validate(
      "foo://user@example.com:8042/over/there?name=ferret#nose",
    );
    expect(result.data).toEqual({
      scheme: "foo",
      authority: "user@example.com:8042",
      userinfo: "user",
      host: "example.com",
      port: "8042",
      path: "/over/there",
      query: "name=ferret",
      fragment: "nose",
    });
  });

  it("distinguishes empty components from absent ones", () => {
    expect(parseUriReference("http://x?#")).toEqual({
      scheme: "http",
      authority: "x",
      host: "x",
      path: "",
      query: "",
      fragment: "",
    });
    expect(parseUriReference("a b")).toBeUndefined();
  });

  it("bounds work on long inputs (no catastrophic backtracking)", async () => {
    const started = performance.now();
    const result = await uriValidator.validate(
      "http://[" + "1:".repeat(100_000) + "]/",
    );
    expect(result.valid).toBe(false);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("resolveReference (RFC 3986 §5.2)", () => {
  const base = "http://a/b/c/d;p?q";
  it.each([
    ["g", "http://a/b/c/g"],
    ["../../../g", "http://a/g"],
    ["//g", "http://g"],
    ["", "http://a/b/c/d;p?q"],
    ["g;x=1/../y", "http://a/b/c/y"],
    ["#s", "http://a/b/c/d;p?q#s"],
    ["http:g", "http:g"],
  ])("resolves %j", (reference, expected) => {
    expect(resolveReference(base, reference)).toBe(expected);
  });

  it("resolves against URN and empty-path bases", () => {
    expect(resolveReference("urn:example:a", "#f")).toBe("urn:example:a#f");
    expect(resolveReference("http://x", "y")).toBe("http://x/y");
  });

  it("rejects a relative base or an invalid reference", () => {
    expect(() => resolveReference("/a", "b")).toThrow(TypeError);
    expect(() => resolveReference("http://a/", "a b")).toThrow(TypeError);
  });
});
