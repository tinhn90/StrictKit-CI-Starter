import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  xmlImplementationCoverage,
  xmlStandard,
  xmlValidator,
  type XmlElement,
} from "../src/index.js";

const codes = (issues: { code: string }[]) => issues.map((issue) => issue.code);

async function errorsOf(input: string | Uint8Array, maxDepth?: number) {
  const result = await xmlValidator.validate(
    input,
    maxDepth === undefined ? undefined : { maxDepth },
  );
  expect(result.valid).toBe(false);
  return result.errors;
}

describe("xmlValidator metadata", () => {
  it("identifies XML 1.0 Fifth Edition and matches the standards registry entry", () => {
    const registered = JSON.parse(
      fs.readFileSync(
        new URL("../../../standards/registry/xml-1.0-5e.json", import.meta.url),
        "utf8",
      ),
    );
    expect(xmlValidator.standard).toEqual(registered);
    expect(xmlStandard).toEqual(registered);
    expect(xmlValidator.id).toBe("xml");
  });

  it("declares partial conformance and documents coverage", async () => {
    const result = await xmlValidator.validate("<a/>");
    expect(result.conformance).toEqual({ level: "partial", coverage: null });
    expect(xmlImplementationCoverage.supportedSections.length).toBeGreaterThan(
      0,
    );
    expect(
      xmlImplementationCoverage.unsupportedSections.length,
    ).toBeGreaterThan(0);
    expect(xmlImplementationCoverage.limitations.length).toBeGreaterThan(1);
  });
});

describe("plan 17.2 PASS examples", () => {
  it("accepts a minimal document", async () => {
    const result = await xmlValidator.validate("<a/>");
    expect(result.errors).toEqual([]);
    expect(result.data).toEqual({
      version: "1.0",
      root: { name: "a", attributes: {}, children: [] },
    });
  });

  it("expands internal entities and character references", async () => {
    const result = await xmlValidator.validate(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<!DOCTYPE a [<!ENTITY e "x&#38;#38;y">]><a>&e;&#x10000;</a>',
    );
    expect(codes(result.errors)).toEqual([]);
    expect(result.data).toMatchObject({
      version: "1.0",
      encoding: "UTF-8",
      standalone: true,
      doctype: "a",
    });
    expect(result.data?.root.children).toEqual(["x&y\u{10000}"]);
  });

  it("normalizes attributes and applies declared defaults", async () => {
    const result = await xmlValidator.validate(
      '<!DOCTYPE a [<!ATTLIST a b CDATA "d" c NMTOKEN #IMPLIED>]><a c=" t "/>',
    );
    expect(codes(result.errors)).toEqual([]);
    expect(result.data?.root.attributes).toEqual({ c: "t", b: "d" });
  });

  it("merges CDATA into text and drops comments and processing instructions", async () => {
    const result = await xmlValidator.validate(
      "<!-- c --><a>x<![CDATA[<y>]]><?pi data?><!-- c -->z</a><?end?>",
    );
    expect(codes(result.errors)).toEqual([]);
    expect(result.data?.root.children).toEqual(["x<y>z"]);
  });

  it("decodes UTF-16 with a byte order mark", async () => {
    const text = "\uFEFF<?xml version='1.0' encoding='UTF-16'?><\u00e9/>";
    const bytes = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i++) {
      bytes[2 * i] = text.charCodeAt(i) & 0xff;
      bytes[2 * i + 1] = text.charCodeAt(i) >> 8;
    }
    const result = await xmlValidator.validate(bytes);
    expect(codes(result.errors)).toEqual([]);
    expect(result.data?.root.name).toBe("\u00e9");
  });

  it("parses markup inside an entity's replacement text", async () => {
    const result = await xmlValidator.validate(
      "<!DOCTYPE a [<!ENTITY e \"<b x='1'/>\">]><a>&e;</a>",
    );
    expect(codes(result.errors)).toEqual([]);
    const b = result.data?.root.children[0] as XmlElement;
    expect(b).toEqual({ name: "b", attributes: { x: "1" }, children: [] });
  });
});

describe("plan 17.2 FAIL examples", () => {
  it("reports a mismatched end tag with its location", async () => {
    const [error] = await errorsOf("<a></b>");
    expect(error?.code).toBe("xml.mismatched-tag");
    expect(error?.location).toMatchObject({ line: 1, column: 4 });
    expect(error?.standardReference).toEqual({
      id: "xml-1.0-5e",
      section: "3",
    });
  });

  it.each([
    ["<a>", "xml.unclosed-element"],
    ['<a b="1" b="2"/>', "xml.duplicate-attribute"],
    ["<a>&x;</a>", "xml.undefined-entity"],
    ['<!DOCTYPE a [<!ENTITY e "&#60;">]><a b="&e;"/>', "xml.lt-in-attribute"],
    ['<!DOCTYPE a [<!ENTITY e "&e;">]><a>&e;</a>', "xml.recursive-entity"],
    ["<a>]]></a>", "xml.cdata-end-in-text"],
    ["<a/>x", "xml.content-after-root"],
    ["", "xml.missing-root"],
    ["<a>\u0001</a>", "xml.invalid-character"],
    ["<a>&#0;</a>", "xml.invalid-character-reference"],
    ['<?xml version="2.0"?><a/>', "xml.invalid-xml-declaration"],
    ['<a/><?xml version="1.0"?>', "xml.reserved-pi-target"],
  ])("rejects %j as %s (one error)", async (text, code) => {
    expect(codes(await errorsOf(text))).toEqual([code]);
  });

  it("caps entity expansion (billion laughs)", async () => {
    let dtd = '<!ENTITY l0 "lol">';
    for (let i = 1; i <= 10; i++)
      dtd += `<!ENTITY l${i} "${`&l${i - 1};`.repeat(10)}">`;
    const text = `<!DOCTYPE a [${dtd}]><a>&l10;</a>`;
    expect(codes(await errorsOf(text))).toEqual(["xml.entity-expansion-limit"]);
  });

  it("enforces maxDepth on element nesting", async () => {
    const text = "<a>".repeat(6) + "</a>".repeat(6);
    expect(codes(await errorsOf(text, 5))).toEqual(["xml.max-depth-exceeded"]);
    expect((await xmlValidator.validate(text, { maxDepth: 6 })).valid).toBe(
      true,
    );
  });

  it("rejects invalid UTF-8 bytes", async () => {
    const bytes = new Uint8Array([
      0x3c, 0x61, 0x3e, 0xff, 0x3c, 0x2f, 0x61, 0x3e,
    ]);
    expect(codes(await errorsOf(bytes))).toEqual(["xml.invalid-encoding"]);
  });
});

describe("review round 1 (PR #7): resource exhaustion never throws", () => {
  const chain = (n: number) => {
    let dtd = '<!ENTITY e0 "x">';
    for (let i = 1; i <= n; i++) dtd += `<!ENTITY e${i} "&e${i - 1};">`;
    return `<!DOCTYPE a [${dtd}]><a>&e${n};</a>`;
  };

  it("caps the entity include depth in content", async () => {
    expect((await xmlValidator.validate(chain(60))).valid).toBe(true);
    const result = await xmlValidator.validate(chain(5000));
    expect(codes(result.errors)).toEqual(["xml.entity-expansion-limit"]);
  });

  it("caps the entity include depth in attribute values", async () => {
    let dtd = '<!ENTITY e0 "x">';
    for (let i = 1; i <= 5000; i++) dtd += `<!ENTITY e${i} "&e${i - 1};">`;
    const result = await xmlValidator.validate(
      `<!DOCTYPE a [${dtd}]><a b="&e5000;"/>`,
    );
    expect(codes(result.errors)).toEqual(["xml.entity-expansion-limit"]);
  });

  it("caps the parameter-entity include depth", async () => {
    let dtd = '<!ENTITY % p0 "<!ELEMENT a ANY>">';
    for (let i = 1; i <= 8000; i++)
      dtd += `<!ENTITY % p${i} "&#37;p${i - 1};">`;
    const result = await xmlValidator.validate(
      `<!DOCTYPE a [${dtd} %p8000;]><a/>`,
    );
    expect(codes(result.errors)).toEqual(["xml.entity-expansion-limit"]);
  });

  it("clamps maxDepth to a safe maximum instead of overflowing the stack", async () => {
    const text = "<a>".repeat(20000) + "</a>".repeat(20000);
    const result = await xmlValidator.validate(text, { maxDepth: 100000 });
    expect(codes(result.errors)).toEqual(["xml.max-depth-exceeded"]);
    const ok = "<a>".repeat(1000) + "</a>".repeat(1000);
    expect((await xmlValidator.validate(ok, { maxDepth: 100000 })).valid).toBe(
      true,
    );
  });
});
