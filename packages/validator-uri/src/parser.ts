import {
  tooManyIssues,
  type ValidationIssue,
} from "@strictly-validator-kit/core";

export const STANDARD_ID = "rfc3986";

/** Stable issue codes emitted by the URI validators. */
export const URI_ISSUE_CODES = {
  invalidEncoding: "uri.invalid-encoding",
  empty: "uri.empty",
  missingScheme: "uri.missing-scheme",
  invalidScheme: "uri.invalid-scheme",
  invalidCharacter: "uri.invalid-character",
  invalidPercentEncoding: "uri.invalid-percent-encoding",
  invalidHost: "uri.invalid-host",
  invalidPort: "uri.invalid-port",
  invalidPath: "uri.invalid-path",
  lowercasePercentEncoding: "uri.lowercase-percent-encoding",
  uppercaseScheme: "uri.uppercase-scheme",
} as const;

type IssueCode = (typeof URI_ISSUE_CODES)[keyof typeof URI_ISSUE_CODES];

/**
 * Components of a URI reference (RFC 3986 §3). An absent component is
 * undefined; a present but empty one is "". `host` keeps the brackets of
 * an IP-literal. Text is returned exactly as written (no normalization).
 */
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

export interface ParseOutcome {
  issues: ValidationIssue[];
  components?: UriComponents;
}

const ALPHA = /[A-Za-z]/;
const HEX = /[0-9A-Fa-f]/;
const UNRESERVED = /[A-Za-z0-9\-._~]/;
const SUB_DELIMS = /[!$&'()*+,;=]/;
const SCHEME_CHAR = /[A-Za-z0-9+\-.]/;
const IPV_FUTURE = /^[vV][0-9A-Fa-f]+\.[A-Za-z0-9\-._~!$&'()*+,;=:]+$/;
const DEC_OCTET = /^(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])$/;
const H16 = /^[0-9A-Fa-f]{1,4}$/;

/** Extra characters allowed in each component besides unreserved, pct-encoded and sub-delims. */
const EXTRA = {
  userinfo: ":",
  host: "",
  path: ":@/",
  query: ":@/?",
  fragment: ":@/?",
} as const;
type Component = keyof typeof EXTRA;
const SECTION: Record<Component, string> = {
  userinfo: "3.2.1",
  host: "3.2.2",
  path: "3.3",
  query: "3.4",
  fragment: "3.5",
};

class Fatal {
  constructor(readonly issue: ValidationIssue) {}
}

/**
 * Parses `text` as `URI` (§3) when `requireScheme`, otherwise as
 * `URI-reference` (§4.1). Stops at the first error; warnings are
 * collected up to `maxIssues`.
 */
export function parseUriText(
  text: string,
  requireScheme: boolean,
  maxIssues = Number.POSITIVE_INFINITY,
): ParseOutcome {
  const issues: ValidationIssue[] = [];
  let capped = false;
  const issue = (
    code: IssueCode,
    severity: "error" | "warning",
    message: string,
    offset: number,
    section: string,
  ): ValidationIssue => ({
    code,
    severity,
    message,
    location: { line: 1, column: offset + 1, offset },
    standardReference: { id: STANDARD_ID, section },
  });
  const fail = (
    code: IssueCode,
    message: string,
    offset: number,
    section: string,
  ): never => {
    throw new Fatal(issue(code, "error", message, offset, section));
  };
  const warn = (
    code: IssueCode,
    message: string,
    offset: number,
    section: string,
  ): void => {
    if (capped) return;
    if (issues.length >= maxIssues) {
      capped = true;
      issues.push(tooManyIssues(maxIssues));
      return;
    }
    issues.push(issue(code, "warning", message, offset, section));
  };

  const checkChars = (start: number, end: number, component: Component) => {
    const extra = EXTRA[component];
    for (let i = start; i < end; i++) {
      const ch = text[i] as string;
      if (ch === "%") {
        const a = text[i + 1] ?? "";
        const b = text[i + 2] ?? "";
        if (i + 2 >= end || !HEX.test(a) || !HEX.test(b)) {
          fail(
            URI_ISSUE_CODES.invalidPercentEncoding,
            `"%" must be followed by two hexadecimal digits in the ${component}`,
            i,
            "2.1",
          );
        }
        if (/[a-f]/.test(a + b)) {
          warn(
            URI_ISSUE_CODES.lowercasePercentEncoding,
            "Percent-encodings should use uppercase hexadecimal digits",
            i,
            "2.1",
          );
        }
        i += 2;
      } else if (
        !UNRESERVED.test(ch) &&
        !SUB_DELIMS.test(ch) &&
        !extra.includes(ch)
      ) {
        fail(
          URI_ISSUE_CODES.invalidCharacter,
          `Character ${describe(ch)} is not allowed in the ${component}`,
          i,
          SECTION[component],
        );
      }
    }
  };

  try {
    const components: UriComponents = { path: "" };
    if (text === "" && requireScheme) {
      fail(URI_ISSUE_CODES.empty, "A URI must not be empty", 0, "3");
    }
    let pos = 0;
    const firstDelimiter = indexOfAny(text, ":/?#", 0, text.length);
    if (text[firstDelimiter] === ":") {
      const bad = invalidSchemeOffset(text, firstDelimiter);
      if (bad === -1) {
        components.scheme = text.slice(0, firstDelimiter);
        if (/[A-Z]/.test(components.scheme)) {
          warn(
            URI_ISSUE_CODES.uppercaseScheme,
            "Scheme names should be lowercase",
            0,
            "3.1",
          );
        }
        pos = firstDelimiter + 1;
      } else if (requireScheme) {
        fail(
          URI_ISSUE_CODES.invalidScheme,
          "A scheme must start with a letter followed by letters, digits, '+', '-', or '.'",
          bad,
          "3.1",
        );
      } else {
        fail(
          URI_ISSUE_CODES.invalidPath,
          "The first segment of a relative-path reference must not contain ':'",
          firstDelimiter,
          "4.2",
        );
      }
    } else if (requireScheme) {
      fail(
        URI_ISSUE_CODES.missingScheme,
        "A URI must start with a scheme followed by ':'",
        0,
        "3",
      );
    }

    if (text.startsWith("//", pos)) {
      const authorityEnd = indexOfAny(text, "/?#", pos + 2, text.length);
      components.authority = text.slice(pos + 2, authorityEnd);
      parseAuthority(pos + 2, authorityEnd, components);
      pos = authorityEnd;
    }
    const pathEnd = indexOfAny(text, "?#", pos, text.length);
    checkChars(pos, pathEnd, "path");
    components.path = text.slice(pos, pathEnd);
    pos = pathEnd;
    if (text[pos] === "?") {
      const end = indexOfAny(text, "#", pos + 1, text.length);
      checkChars(pos + 1, end, "query");
      components.query = text.slice(pos + 1, end);
      pos = end;
    }
    if (text[pos] === "#") {
      checkChars(pos + 1, text.length, "fragment");
      components.fragment = text.slice(pos + 1);
    }
    return { issues, components };
  } catch (error) {
    if (!(error instanceof Fatal)) throw error;
    issues.push(error.issue);
    return { issues };
  }

  function parseAuthority(start: number, end: number, out: UriComponents) {
    let hostStart = start;
    const at = text.indexOf("@", start);
    if (at !== -1 && at < end) {
      checkChars(start, at, "userinfo");
      out.userinfo = text.slice(start, at);
      hostStart = at + 1;
    }
    let portStart = -1;
    if (text[hostStart] === "[") {
      const close = text.indexOf("]", hostStart);
      if (close === -1 || close >= end) {
        fail(
          URI_ISSUE_CODES.invalidHost,
          "IP-literal is missing its closing ']'",
          hostStart,
          "3.2.2",
        );
      }
      const literal = text.slice(hostStart + 1, close);
      if (!isIPv6(literal) && !IPV_FUTURE.test(literal)) {
        fail(
          URI_ISSUE_CODES.invalidHost,
          "IP-literal must contain an IPv6address or IPvFuture",
          hostStart,
          "3.2.2",
        );
      }
      out.host = text.slice(hostStart, close + 1);
      if (close + 1 < end) {
        if (text[close + 1] !== ":") {
          fail(
            URI_ISSUE_CODES.invalidHost,
            "Only ':' port may follow an IP-literal",
            close + 1,
            "3.2.2",
          );
        }
        portStart = close + 2;
      }
    } else {
      const colon = text.indexOf(":", hostStart);
      const hostEnd = colon !== -1 && colon < end ? colon : end;
      checkChars(hostStart, hostEnd, "host");
      out.host = text.slice(hostStart, hostEnd);
      if (hostEnd < end) portStart = hostEnd + 1;
    }
    if (portStart !== -1) {
      for (let i = portStart; i < end; i++) {
        const ch = text[i] as string;
        if (ch < "0" || ch > "9") {
          fail(
            URI_ISSUE_CODES.invalidPort,
            `Port must contain only digits, found ${describe(ch)}`,
            i,
            "3.2.3",
          );
        }
      }
      out.port = text.slice(portStart, end);
    }
  }
}

function invalidSchemeOffset(text: string, end: number): number {
  if (end === 0 || !ALPHA.test(text[0] as string)) return 0;
  for (let i = 1; i < end; i++) {
    if (!SCHEME_CHAR.test(text[i] as string)) return i;
  }
  return -1;
}

function indexOfAny(
  text: string,
  chars: string,
  start: number,
  end: number,
): number {
  for (let i = start; i < end; i++) {
    if (chars.includes(text[i] as string)) return i;
  }
  return end;
}

function isIPv6(text: string): boolean {
  const compressed = text.indexOf("::");
  if (compressed !== -1 && text.indexOf("::", compressed + 1) !== -1)
    return false;
  const split = (part: string) => (part === "" ? [] : part.split(":"));
  const parts =
    compressed === -1
      ? text.split(":")
      : [
          ...split(text.slice(0, compressed)),
          ...split(text.slice(compressed + 2)),
        ];
  let groups = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] as string;
    if (i === parts.length - 1 && part.includes(".")) {
      const octets = part.split(".");
      if (octets.length !== 4 || !octets.every((o) => DEC_OCTET.test(o)))
        return false;
      groups += 2;
    } else if (H16.test(part)) {
      groups += 1;
    } else {
      return false;
    }
  }
  return compressed === -1 ? groups === 8 : groups <= 7;
}

function describe(ch: string): string {
  const code = ch.codePointAt(0) ?? 0;
  const hex = `U+${code.toString(16).toUpperCase().padStart(4, "0")}`;
  return code > 0x20 && code < 0x7f ? `"${ch}" (${hex})` : hex;
}

/** Recomposes components (§5.3). */
export function recompose(c: UriComponents): string {
  let out = "";
  if (c.scheme !== undefined) out += `${c.scheme}:`;
  if (c.authority !== undefined) out += `//${c.authority}`;
  out += c.path;
  if (c.query !== undefined) out += `?${c.query}`;
  if (c.fragment !== undefined) out += `#${c.fragment}`;
  return out;
}

/** remove_dot_segments (§5.2.4). */
export function removeDotSegments(path: string): string {
  const output: string[] = [];
  let i = 0;
  while (i < path.length) {
    if (path.startsWith("../", i)) i += 3;
    else if (path.startsWith("./", i)) i += 2;
    else if (path.startsWith("/./", i)) i += 2;
    else if (i + 2 === path.length && path.endsWith("/.")) {
      output.push("/");
      i = path.length;
    } else if (path.startsWith("/../", i)) {
      i += 3;
      output.pop();
    } else if (i + 3 === path.length && path.endsWith("/..")) {
      output.pop();
      output.push("/");
      i = path.length;
    } else if (
      (i + 1 === path.length && path[i] === ".") ||
      (i + 2 === path.length && path.endsWith(".."))
    ) {
      i = path.length;
    } else {
      let end = path.indexOf("/", i + 1);
      if (end === -1) end = path.length;
      output.push(path.slice(i, end));
      i = end;
    }
  }
  return output.join("");
}
