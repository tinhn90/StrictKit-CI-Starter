import {
  createValidator,
  tooManyIssues,
  type ImplementationCoverage,
  type StandardReference,
  type ValidationIssue,
  type Validator,
} from "@strictkit/core";
import {
  isAlias,
  isMap,
  isPair,
  isScalar,
  isSeq,
  parseAllDocuments,
  Parser,
  type YAMLError,
} from "yaml";

const STANDARD_ID = "yaml-1.2.2";

/**
 * Issue codes added by this package. Parser errors and warnings use the
 * parser's own code in kebab case under `yaml.` (for example
 * `yaml.duplicate-key`, `yaml.bad-indent`, `yaml.tag-resolve-failed`).
 */
export const YAML_ISSUE_CODES = {
  invalidEncoding: "yaml.invalid-encoding",
  maxDepthExceeded: "yaml.max-depth-exceeded",
  aliasLimitExceeded: "yaml.alias-limit-exceeded",
  duplicateKey: "yaml.duplicate-key",
  tagResolveFailed: "yaml.tag-resolve-failed",
  badDirective: "yaml.bad-directive",
  badAlias: "yaml.bad-alias",
} as const;

/** Mirrors standards/registry/yaml-1.2.2.json (kept in sync by a test). */
export const yamlStandard: StandardReference = {
  id: STANDARD_ID,
  organization: "OTHER",
  name: "YAML Ain't Markup Language (YAML) version 1.2",
  version: "1.2.2 (October 2021)",
  specificationUrl: "https://yaml.org/spec/1.2.2/",
  status: "current",
};

export const yamlImplementationCoverage: ImplementationCoverage = {
  level: "partial",
  coverage: null,
  supportedSections: [
    "5 Character Productions (UTF-8; UTF-16 with a byte order mark)",
    "6 Structural Productions (indentation, comments, directives %YAML and %TAG, node properties)",
    "7 Flow Style Productions (aliases, flow scalars, flow collections)",
    "8 Block Style Productions (block scalars, block sequences and mappings)",
    "9 Document Stream Productions (multiple documents, markers)",
    "10.3 Core Schema (tag resolution of null, bool, int, float, str)",
    "3.2.1.3 Node Comparison (duplicate mapping keys are errors)",
  ],
  unsupportedSections: [
    "10.1 Failsafe Schema and 10.2 JSON Schema as alternative schemas",
    "YAML 1.1 types (!!set, !!binary, !!omap, !!timestamp, merge keys): warned as unresolved tags and loaded as plain data",
    "5.2 UTF-32 input",
  ],
  limitations: [
    "Parsing is delegated to the yaml package 2.9.1 (core schema, unique keys, no YAML 1.1 tag resolution).",
    "data is the array of document values; non-string mapping keys are stringified.",
    "Alias expansion is capped (yaml maxAliasCount 100) to stop exponential expansion.",
    "strict has no effect. Parser codes are reused in kebab case; see yaml-test-suite deviations for the known differences.",
    "Locations are 1-based line and column and 0-based offset in UTF-16 code units of the decoded text.",
    "Coverage is not measured; level is declared as partial.",
  ],
};

const SECTIONS: Record<string, string> = {
  "yaml.duplicate-key": "3.2.1.3",
  "yaml.tab-as-indent": "6.1",
  "yaml.bad-alias": "7.1",
  "yaml.bad-dq-escape": "5.7",
  "yaml.bad-directive": "6.8",
  "yaml.tag-resolve-failed": "10.3",
  "yaml.max-depth-exceeded": "6",
  "yaml.alias-limit-exceeded": "7.1",
};

function make(
  code: string,
  severity: "error" | "warning",
  message: string,
  location?: ValidationIssue["location"],
): ValidationIssue {
  const result: ValidationIssue = { code, severity, message };
  if (location !== undefined) result.location = location;
  const section = SECTIONS[code];
  if (section !== undefined)
    result.standardReference = { id: STANDARD_ID, section };
  return result;
}

function locate(text: string, offset: number): ValidationIssue["location"] {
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

function fromParser(
  text: string,
  error: YAMLError,
  severity: "error" | "warning",
): ValidationIssue {
  const code = `yaml.${error.code.toLowerCase().replace(/_/g, "-")}`;
  const message = error.message.split("\n")[0] ?? error.message;
  return make(code, severity, message, locate(text, error.pos[0]));
}

/**
 * Directive rules the parser does not enforce (§6.8, §9.2): at most one
 * %YAML directive per document, and directives must be followed by a
 * document.
 */
function checkDirectives(text: string): ValidationIssue | undefined {
  let pending: { source: string; offset: number }[] = [];
  for (const token of new Parser().parse(text)) {
    if (token.type === "directive") {
      if (
        token.source.startsWith("%YAML") &&
        pending.some((d) => d.source.startsWith("%YAML"))
      ) {
        return make(
          YAML_ISSUE_CODES.badDirective,
          "error",
          "A document must not have more than one %YAML directive",
          locate(text, token.offset),
        );
      }
      pending.push({ source: token.source, offset: token.offset });
    } else if (token.type === "document") {
      pending = [];
    }
  }
  const last = pending[pending.length - 1];
  if (last !== undefined) {
    return make(
      YAML_ISSUE_CODES.badDirective,
      "error",
      "Directives must be followed by a document",
      locate(text, last.offset),
    );
  }
  return undefined;
}

function decode(input: string | Uint8Array): string | undefined {
  if (typeof input === "string") return input;
  let label = "utf-8";
  if (input[0] === 0xfe && input[1] === 0xff) label = "utf-16be";
  else if (input[0] === 0xff && input[1] === 0xfe) label = "utf-16le";
  try {
    return new TextDecoder(label, {
      fatal: true,
      ignoreBOM: label === "utf-8",
    }).decode(input);
  } catch {
    return undefined;
  }
}

/** Deepest collection nesting in a parsed document node, counted iteratively. */
function depthOf(root: unknown, limit: number): number {
  let deepest = 0;
  const stack: [unknown, number][] = [[root, 0]];
  while (stack.length) {
    const [node, depth] = stack.pop() as [unknown, number];
    if (node === null || node === undefined || isAlias(node)) continue;
    if (isPair(node)) {
      stack.push([node.key, depth], [node.value, depth]);
    } else if (isMap(node) || isSeq(node)) {
      const inner = depth + 1;
      if (inner > deepest) deepest = inner;
      if (deepest > limit) return deepest;
      for (const item of node.items) stack.push([item, inner]);
    }
  }
  return deepest;
}

/** True for the empty node the parser creates for a lone "..." marker. */
function isBareEnd(contents: unknown, docStart: true | null): boolean {
  if (docStart) return false;
  if (contents === null) return true;
  return (
    isScalar(contents) &&
    contents.source === "" &&
    contents.tag === undefined &&
    contents.anchor === undefined &&
    contents.range !== undefined &&
    contents.range !== null &&
    contents.range[0] === contents.range[1]
  );
}

/** YAML 1.2.2 validator. On success, `data` holds one value per document. */
export const yamlValidator: Validator<unknown[]> = createValidator<unknown[]>({
  id: "yaml",
  name: "YAML 1.2.2",
  standard: yamlStandard,
  coverage: yamlImplementationCoverage,
  check(input, context) {
    const { maxDepth, maxIssues } = context.options;
    const text = decode(input);
    if (text === undefined) {
      return {
        issues: [
          make(
            YAML_ISSUE_CODES.invalidEncoding,
            "error",
            "Input bytes are not valid UTF-8 or BOM-marked UTF-16",
          ),
        ],
      };
    }
    const depthIssue = make(
      YAML_ISSUE_CODES.maxDepthExceeded,
      "error",
      `Nesting exceeds maxDepth (${maxDepth})`,
    );
    let documents;
    try {
      documents = parseAllDocuments(text, {
        version: "1.2",
        schema: "core",
        uniqueKeys: true,
        resolveKnownTags: false,
        merge: false,
        strict: true,
        prettyErrors: false,
      });
    } catch (error) {
      if (error instanceof RangeError) return { issues: [depthIssue] };
      throw error;
    }
    context.checkpoint();

    const issues: ValidationIssue[] = [];
    let capped = false;
    let invalid = false;
    const add = (issue: ValidationIssue) => {
      if (issue.severity === "error") invalid = true;
      if (capped) return;
      if (issues.length >= maxIssues) {
        capped = true;
        issues.push(tooManyIssues(maxIssues));
        if (issue.severity === "error") issues.push(issue);
        return;
      }
      issues.push(issue);
    };
    for (const document of documents) {
      for (const error of document.errors)
        add(fromParser(text, error, "error"));
      for (const warning of document.warnings)
        add(fromParser(text, warning, "warning"));
      if (depthOf(document.contents, maxDepth) > maxDepth) add(depthIssue);
    }
    const directiveIssue = checkDirectives(text);
    if (directiveIssue) add(directiveIssue);
    if (invalid) return { issues };

    const data: unknown[] = [];
    for (const document of documents) {
      // A bare "..." marker (no "---", no content) does not start a document (§9.2).
      if (isBareEnd(document.contents, document.directives.docStart)) continue;
      try {
        data.push(document.toJS({ maxAliasCount: 100 }));
      } catch (error) {
        if (!(error instanceof ReferenceError)) throw error;
        const excessive = /excessive/i.test(error.message);
        add(
          make(
            excessive
              ? YAML_ISSUE_CODES.aliasLimitExceeded
              : YAML_ISSUE_CODES.badAlias,
            "error",
            excessive
              ? "Alias expansion exceeds the limit (possible billion-laughs input)"
              : error.message,
          ),
        );
        return { issues };
      }
    }
    return { issues, data };
  },
});
