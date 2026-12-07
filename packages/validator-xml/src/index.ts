import {
  createValidator,
  tooManyIssues,
  type ImplementationCoverage,
  type StandardReference,
  type ValidationIssue,
  type Validator,
} from "@strictly-validator-kit/core";
import { XmlError, XmlParser, type XmlDocument } from "./parser.js";

export type { XmlDocument, XmlElement } from "./parser.js";
export {
  MAX_ELEMENT_DEPTH,
  MAX_ENTITY_DEPTH,
  MAX_ENTITY_EXPANSIONS,
  MAX_EXPANDED_CHARACTERS,
} from "./parser.js";

const STANDARD_ID = "xml-1.0-5e";

/** Every issue code this package reports. */
export const XML_ISSUE_CODES = {
  invalidEncoding: "xml.invalid-encoding",
  invalidCharacter: "xml.invalid-character",
  invalidCharacterReference: "xml.invalid-character-reference",
  syntaxError: "xml.syntax-error",
  invalidXmlDeclaration: "xml.invalid-xml-declaration",
  reservedPiTarget: "xml.reserved-pi-target",
  invalidComment: "xml.invalid-comment",
  cdataEndInText: "xml.cdata-end-in-text",
  missingRoot: "xml.missing-root",
  contentAfterRoot: "xml.content-after-root",
  mismatchedTag: "xml.mismatched-tag",
  unclosedElement: "xml.unclosed-element",
  duplicateAttribute: "xml.duplicate-attribute",
  ltInAttribute: "xml.lt-in-attribute",
  undefinedEntity: "xml.undefined-entity",
  unparsedEntityReference: "xml.unparsed-entity-reference",
  externalEntityInAttribute: "xml.external-entity-in-attribute",
  recursiveEntity: "xml.recursive-entity",
  unbalancedEntity: "xml.unbalanced-entity",
  peInInternalSubset: "xml.pe-in-internal-subset",
  entityExpansionLimit: "xml.entity-expansion-limit",
  maxDepthExceeded: "xml.max-depth-exceeded",
  externalSubsetNotLoaded: "xml.external-subset-not-loaded",
  entityNotExpanded: "xml.entity-not-expanded",
} as const;

/** Mirrors standards/registry/xml-1.0-5e.json (kept in sync by a test). */
export const xmlStandard: StandardReference = {
  id: STANDARD_ID,
  organization: "W3C",
  name: "Extensible Markup Language (XML) 1.0",
  version: "Fifth Edition (W3C Recommendation 26 November 2008)",
  specificationUrl: "https://www.w3.org/TR/2008/REC-xml-20081126/",
  status: "current",
};

export const xmlImplementationCoverage: ImplementationCoverage = {
  level: "partial",
  coverage: null,
  supportedSections: [
    "2 Documents: well-formedness, characters, names, character data, comments, processing instructions, CDATA sections, prolog and document type declaration",
    "2.11 End-of-line handling",
    "3 Logical structures: start and end tags, attributes, element type and attribute-list declaration syntax",
    "3.3.3 Attribute-value normalization; defaults from the internal subset applied",
    "4.1 Character and entity references; 4.2 entity declarations; 4.4 entity handling in a non-validating processor",
    "4.3.3 Character encoding: UTF-8, UTF-16 with a byte order mark, ISO-8859-1, US-ASCII, and other encodings the runtime TextDecoder supports",
    "Every well-formedness constraint (WFC) of the specification",
  ],
  unsupportedSections: [
    "Validity constraints (VC): content models, ID/IDREF, required attributes",
    "External entities and external DTD subsets (never loaded; §5.1 non-validating behavior)",
    "3.4 Conditional sections (external subset only)",
    "XML 1.1 and Namespaces in XML",
  ],
  limitations: [
    "Processing stops at the first fatal error, so at most one error is reported.",
    "Entity expansion is capped at 100000 expansions, 1000000 characters, or 64 levels of entities inside entities (xml.entity-expansion-limit).",
    "maxDepth is clamped to 1000 (MAX_ELEMENT_DEPTH) because the parser recurses per element; a call-stack overflow is still reported as xml.max-depth-exceeded, never thrown.",
    "After an external or undeclared parameter-entity reference, later declarations are parsed but not processed (§5.1); undeclared general entities then only warn (xml.entity-not-expanded).",
    "Locations are 1-based line and column and 0-based offset in UTF-16 code units of the decoded text after end-of-line normalization; errors inside an entity's replacement text point to the reference.",
    "strict has no effect. data drops comments and processing instructions and merges CDATA sections into text.",
    "Coverage is not measured; level is declared as partial.",
  ],
};

function locate(
  text: string,
  offset: number,
): NonNullable<ValidationIssue["location"]> {
  let line = 1;
  let lineStart = 0;
  for (
    let i = text.indexOf("\n");
    i !== -1 && i < offset;
    i = text.indexOf("\n", i + 1)
  ) {
    line++;
    lineStart = i + 1;
  }
  return { line, column: offset - lineStart + 1, offset };
}

class EncodingError extends Error {}

const ENCODING_DECLARATION =
  /^<\?xml[ \t\r\n][^>]*?encoding[ \t\r\n]*=[ \t\r\n]*["']([A-Za-z][A-Za-z0-9._-]*)["']/;

/** §4.3.3 and Appendix F: detects the encoding and decodes the bytes. */
export function decodeXml(bytes: Uint8Array): string {
  const [b0, b1, b2, b3] = bytes;
  const decode = (label: string, from: number) => {
    try {
      return new TextDecoder(label, { fatal: true, ignoreBOM: true }).decode(
        bytes.subarray(from),
      );
    } catch (error) {
      if (error instanceof RangeError && /label|encoding/i.test(error.message))
        throw new EncodingError(`Unsupported encoding "${label}"`);
      throw new EncodingError(`Input bytes are not valid ${label}`);
    }
  };
  let head = "";
  for (let i = 0; i < Math.min(bytes.length, 1024); i++)
    head += String.fromCharCode(bytes[i] ?? 0);
  if (b0 === 0xfe && b1 === 0xff) return utf16(decode("utf-16be", 2));
  if (b0 === 0xff && b1 === 0xfe) return utf16(decode("utf-16le", 2));
  if (
    (b0 === 0x3c && b1 === 0 && b2 === 0x3f && b3 === 0) ||
    (b0 === 0 && b1 === 0x3c && b2 === 0 && b3 === 0x3f)
  )
    throw new EncodingError("UTF-16 input must start with a byte order mark");
  const bom = b0 === 0xef && b1 === 0xbb && b2 === 0xbf;
  const declared = ENCODING_DECLARATION.exec(bom ? head.slice(3) : head)?.[1];
  const name = declared?.toLowerCase();
  if (name === undefined || name === "utf-8")
    return decode("utf-8", bom ? 3 : 0);
  if (bom)
    throw new EncodingError(
      `A UTF-8 byte order mark contradicts encoding="${declared}"`,
    );
  if (name === "utf-16" || name === "utf-16le" || name === "utf-16be")
    throw new EncodingError(
      `encoding="${declared}" requires a UTF-16 byte order mark`,
    );
  if (name === "us-ascii" || name === "ascii") {
    const bad = bytes.findIndex((byte) => byte > 0x7f);
    if (bad !== -1)
      throw new EncodingError(
        `Byte 0x${bytes[bad]?.toString(16)} at ${bad} is not US-ASCII`,
      );
    return head.length === bytes.length ? head : latin1(bytes);
  }
  if (
    name === "iso-8859-1" ||
    name === "latin1" ||
    name === "iso_8859-1" ||
    name === "l1"
  )
    return latin1(bytes);
  return decode(name, 0);
}

/** A UTF-16 byte order mark must not contradict the encoding declaration. */
function utf16(text: string): string {
  const declared = ENCODING_DECLARATION.exec(text)?.[1];
  if (declared !== undefined && !/^utf-16(?:le|be)?$/i.test(declared))
    throw new EncodingError(
      `A UTF-16 byte order mark contradicts encoding="${declared}"`,
    );
  return text;
}

function latin1(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 8192)
    out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return out;
}

/**
 * XML 1.0 (Fifth Edition) well-formedness validator. Non-validating:
 * external entities and external DTD subsets are never loaded. On
 * success, `data` holds the document tree.
 */
export const xmlValidator: Validator<XmlDocument> =
  createValidator<XmlDocument>({
    id: "xml",
    name: "XML 1.0 (Fifth Edition) well-formedness",
    standard: xmlStandard,
    coverage: xmlImplementationCoverage,
    check(input, context) {
      let text: string;
      if (typeof input === "string") text = input;
      else {
        try {
          text = decodeXml(input);
        } catch (error) {
          if (!(error instanceof EncodingError)) throw error;
          return {
            issues: [
              {
                code: XML_ISSUE_CODES.invalidEncoding,
                severity: "error",
                message: error.message,
                standardReference: { id: STANDARD_ID, section: "4.3.3" },
              },
            ],
          };
        }
      }
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      const normalized = text.replace(/\r\n?/g, "\n");
      const parser = new XmlParser({
        maxDepth: context.options.maxDepth,
        checkpoint: context.checkpoint,
      });
      const issues: ValidationIssue[] = [];
      let data: XmlDocument | undefined;
      try {
        data = parser.parse(normalized);
      } catch (error) {
        if (error instanceof XmlError)
          issues.push({
            code: error.code,
            severity: "error",
            message: error.message,
            location: locate(normalized, error.offset),
            standardReference: { id: STANDARD_ID, section: error.section },
          });
        // Last-resort guard: validate() never throws on resource exhaustion.
        else if (error instanceof RangeError)
          issues.push({
            code: XML_ISSUE_CODES.maxDepthExceeded,
            severity: "error",
            message: "Nesting exhausted the parser's call stack",
            standardReference: { id: STANDARD_ID, section: "3" },
          });
        else throw error;
      }
      for (const warning of parser.warnings)
        issues.push({
          code: warning.code,
          severity: "warning",
          message: warning.message,
          location: locate(normalized, warning.offset),
          standardReference: { id: STANDARD_ID, section: warning.section },
        });
      const max = context.options.maxIssues;
      const capped =
        issues.length > max
          ? [...issues.slice(0, max), tooManyIssues(max)]
          : issues;
      return data === undefined ? { issues: capped } : { issues: capped, data };
    },
  });
