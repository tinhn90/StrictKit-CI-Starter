import {
  createValidator,
  type ImplementationCoverage,
  type StandardReference,
  type ValidationIssue,
  type Validator,
} from "@strictly-validator-kit/core";
import {
  STANDARD_ID,
  URI_ISSUE_CODES,
  parseUriText,
  recompose,
  removeDotSegments,
  type UriComponents,
} from "./parser.js";

export { URI_ISSUE_CODES, type UriComponents };

/** Mirrors standards/registry/rfc3986.json (kept in sync by a test). */
export const uriStandard: StandardReference = {
  id: STANDARD_ID,
  organization: "IETF",
  name: "Uniform Resource Identifier (URI): Generic Syntax",
  version: "RFC 3986 (STD 66, January 2005)",
  specificationUrl: "https://www.rfc-editor.org/rfc/rfc3986",
  status: "current",
};

export const uriImplementationCoverage: ImplementationCoverage = {
  level: "partial",
  coverage: null,
  supportedSections: [
    "2.1 Percent-Encoding (malformed: error; lowercase hex digits: warning)",
    "2.2 Reserved Characters, 2.3 Unreserved Characters (any other character, including space and non-ASCII, is an error)",
    "3 Syntax Components (uri validator requires a scheme)",
    "3.1 Scheme (uppercase letters: warning)",
    "3.2 Authority: 3.2.1 User Information, 3.2.2 Host (IP-literal with IPv6address or IPvFuture, IPv4address, reg-name), 3.2.3 Port",
    "3.3 Path, 3.4 Query, 3.5 Fragment",
    "4.1 URI Reference, 4.2 Relative Reference (uri-reference validator; ':' in the first segment of path-noscheme is an error)",
    "5.2 Relative Resolution (resolveReference)",
  ],
  unsupportedSections: [
    "6 Normalization and Comparison (input is never normalized or repaired)",
    "Scheme-specific syntax (for example http port range or mailto addresses)",
    "IRIs (RFC 3987) and IPv6 zone identifiers (RFC 6874)",
    "7 Security Considerations (beyond input-size limits; no DNS lookups)",
  ],
  limitations: [
    "strict has no effect: grammar violations are always errors; lowercase percent-encoding and uppercase scheme are always warnings.",
    "Input is validated as is: leading or trailing whitespace, including a trailing newline, is an error.",
    "A reg-name that looks like a malformed IPv4 address (for example 999.1.1.1) is valid, as the RFC 3986 grammar allows.",
    "Parsing stops at the first error. Locations are line 1, 1-based column and 0-based offset in UTF-16 code units.",
    "Coverage is not measured; level is declared as partial.",
  ],
};

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function decode(input: string | Uint8Array): string | ValidationIssue {
  if (typeof input === "string") return input;
  try {
    return decoder.decode(input);
  } catch {
    const offset = decoder.decode(
      input.subarray(0, validUtf8Prefix(input)),
    ).length;
    return {
      code: URI_ISSUE_CODES.invalidEncoding,
      severity: "error",
      message: "Input bytes are not valid UTF-8",
      location: { line: 1, column: offset + 1, offset },
      standardReference: { id: "rfc3986", section: "2.5" },
    };
  }
}

/** Length in bytes of the longest prefix of whole, valid UTF-8 sequences. */
function validUtf8Prefix(bytes: Uint8Array): number {
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i] as number;
    const length =
      b < 0x80
        ? 1
        : b >= 0xc2 && b <= 0xdf
          ? 2
          : b >= 0xe0 && b <= 0xef
            ? 3
            : b >= 0xf0 && b <= 0xf4
              ? 4
              : 0;
    if (length === 0 || i + length > bytes.length) return i;
    try {
      decoder.decode(bytes.subarray(i, i + length));
    } catch {
      return i;
    }
    i += length;
  }
  return i;
}

function build(
  id: string,
  name: string,
  requireScheme: boolean,
): Validator<UriComponents> {
  return createValidator<UriComponents>({
    id,
    name,
    standard: uriStandard,
    coverage: uriImplementationCoverage,
    check(input, context) {
      const text = decode(input);
      if (typeof text !== "string") return { issues: [text] };
      const outcome = parseUriText(
        text,
        requireScheme,
        context.options.maxIssues,
      );
      return outcome.components === undefined
        ? { issues: outcome.issues }
        : { issues: outcome.issues, data: outcome.components };
    },
  });
}

/** RFC 3986 `URI` (§3): a scheme is required. `data` holds the components. */
export const uriValidator = build("uri", "URI (RFC 3986)", true);

/** RFC 3986 `URI-reference` (§4.1): a URI or a relative reference. */
export const uriReferenceValidator = build(
  "uri-reference",
  "URI reference (RFC 3986)",
  false,
);

/** Components of a URI reference, or undefined when it is not valid. */
export function parseUriReference(text: string): UriComponents | undefined {
  return parseUriText(text, false).components;
}

/**
 * Resolves `reference` against the absolute URI `base` (RFC 3986 §5.2,
 * strict parser). Throws TypeError when either input is invalid.
 */
export function resolveReference(base: string, reference: string): string {
  const b = parseUriText(base, true).components;
  if (b === undefined) throw new TypeError(`Invalid base URI: ${base}`);
  const r = parseUriText(reference, false).components;
  if (r === undefined)
    throw new TypeError(`Invalid URI reference: ${reference}`);
  const t: UriComponents = { path: "" };
  if (r.scheme !== undefined) {
    t.scheme = r.scheme;
    copyAuthority(r, t);
    t.path = removeDotSegments(r.path);
    if (r.query !== undefined) t.query = r.query;
  } else {
    if (r.authority !== undefined) {
      copyAuthority(r, t);
      t.path = removeDotSegments(r.path);
      if (r.query !== undefined) t.query = r.query;
    } else {
      if (r.path === "") {
        t.path = b.path;
        if (r.query !== undefined) t.query = r.query;
        else if (b.query !== undefined) t.query = b.query;
      } else {
        t.path = removeDotSegments(
          r.path.startsWith("/") ? r.path : merge(b, r.path),
        );
        if (r.query !== undefined) t.query = r.query;
      }
      copyAuthority(b, t);
    }
    t.scheme = b.scheme as string;
  }
  if (r.fragment !== undefined) t.fragment = r.fragment;
  return recompose(t);
}

function copyAuthority(from: UriComponents, to: UriComponents): void {
  if (from.authority !== undefined) to.authority = from.authority;
}

/** merge (§5.2.3). */
function merge(base: UriComponents, path: string): string {
  if (base.authority !== undefined && base.path === "") return `/${path}`;
  const slash = base.path.lastIndexOf("/");
  return slash === -1 ? path : base.path.slice(0, slash + 1) + path;
}
