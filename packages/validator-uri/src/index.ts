import {
  createValidator,
  type ImplementationCoverage,
  type StandardReference,
  type Validator,
} from "@strictkit/core";

/** Mirrors standards/registry/rfc3986.json (kept in sync by a test). */
export const uriStandard: StandardReference = {
  id: "rfc3986",
  organization: "IETF",
  name: "Uniform Resource Identifier (URI): Generic Syntax",
  version: "RFC 3986 (STD 66, January 2005)",
  specificationUrl: "https://www.rfc-editor.org/rfc/rfc3986",
  status: "current",
};

export interface UriComponents {
  scheme?: string;
  authority?: string;
  userinfo?: string;
  host?: string;
  port?: string;
  path: string;
  query?: string;
  fragment?: string;
}

export const uriImplementationCoverage: ImplementationCoverage = {
  level: "partial",
  coverage: null,
  supportedSections: [],
  unsupportedSections: [],
  limitations: [],
};

// Red-phase stub: accepts everything. Replaced by the implementation.
export const uriValidator: Validator<UriComponents> =
  createValidator<UriComponents>({
    id: "uri",
    name: "URI (RFC 3986)",
    standard: uriStandard,
    coverage: uriImplementationCoverage,
    check: () => ({ issues: [] }),
  });

export const uriReferenceValidator: Validator<UriComponents> =
  createValidator<UriComponents>({
    id: "uri-reference",
    name: "URI reference (RFC 3986)",
    standard: uriStandard,
    coverage: uriImplementationCoverage,
    check: () => ({ issues: [] }),
  });

export function parseUriReference(text: string): UriComponents | undefined {
  return { path: text };
}

export function resolveReference(base: string, reference: string): string {
  void base;
  return reference;
}
