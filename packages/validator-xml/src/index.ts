import {
  createValidator,
  type ImplementationCoverage,
  type StandardReference,
  type Validator,
} from "@strictkit/core";

export interface XmlElement {
  name: string;
  attributes: Record<string, string>;
  children: (XmlElement | string)[];
}

export interface XmlDocument {
  version: string;
  encoding?: string;
  standalone?: boolean;
  doctype?: string;
  root: XmlElement;
}

/** Mirrors standards/registry/xml-1.0-5e.json (kept in sync by a test). */
export const xmlStandard: StandardReference = {
  id: "xml-1.0-5e",
  organization: "W3C",
  name: "Extensible Markup Language (XML) 1.0",
  version: "Fifth Edition (W3C Recommendation 26 November 2008)",
  specificationUrl: "https://www.w3.org/TR/2008/REC-xml-20081126/",
  status: "current",
};

export const xmlImplementationCoverage: ImplementationCoverage = {
  level: "partial",
  coverage: null,
  supportedSections: [],
  unsupportedSections: [],
  limitations: ["Not implemented yet."],
};

/** STUB: rejects nothing. Replaced in the green commit. */
export const xmlValidator: Validator<XmlDocument> =
  createValidator<XmlDocument>({
    id: "xml",
    name: "XML 1.0 (Fifth Edition) well-formedness",
    standard: xmlStandard,
    coverage: xmlImplementationCoverage,
    check() {
      return { issues: [] };
    },
  });
