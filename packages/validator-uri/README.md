# @strictly-validator-kit/validator-uri

Strict URI validator for [RFC 3986](https://www.rfc-editor.org/rfc/rfc3986)
(STD 66, January 2005), built on `@strictly-validator-kit/core`. No runtime
dependencies besides Core. ESM only.

```ts
import {
  resolveReference,
  uriReferenceValidator,
  uriValidator,
} from "@strictly-validator-kit/validator-uri";

(await uriValidator.validate("https://example.com/a?b#c")).valid; // true
(await uriValidator.validate("//example.com")).valid; // false: no scheme
(await uriReferenceValidator.validate("//example.com")).valid; // true
resolveReference("http://a/b/c/d;p?q", "../g"); // "http://a/b/g"
```

## Exports

- `uriValidator` (id `uri`): input must match `URI` (§3).
- `uriReferenceValidator` (id `uri-reference`): input must match
  `URI-reference` (§4.1).
- `parseUriReference(text)`: components, or `undefined` when invalid.
- `resolveReference(base, reference)`: §5.2 resolution (strict parser);
  throws `TypeError` on invalid input.
- `uriStandard`, `uriImplementationCoverage`, `URI_ISSUE_CODES`.

On success `data` holds the components (`scheme`, `authority`,
`userinfo`, `host`, `port`, `path`, `query`, `fragment`). An absent
component is omitted; an empty one is `""`. Text is never normalized.

## Issue codes

Errors: `uri.invalid-encoding`, `uri.empty`, `uri.missing-scheme`,
`uri.invalid-scheme`, `uri.invalid-character`,
`uri.invalid-percent-encoding`, `uri.invalid-host`, `uri.invalid-port`,
`uri.invalid-path`, plus Core `core.input-too-large`, `core.aborted`,
`core.timeout`.

Warnings (input stays valid): `uri.lowercase-percent-encoding` (§2.1)
and `uri.uppercase-scheme` (§3.1). `strict` does not change them.

Input is validated as is: whitespace, including a trailing newline, is
an error. Parsing stops at the first error.

## Implementation

A small project-owned parser: the WHATWG `URL` parser built into
JavaScript runtimes implements a different standard and repairs input,
so it cannot report RFC 3986 violations. The parser is linear and uses
no backtracking regular expressions on unbounded input.

## Evidence

`pnpm test:conformance` runs against the built package export:

- project-owned cases in `conformance/uri/manifest.json` (valid, edge,
  invalid, adversarial) with exact expected codes;
- every example URI printed in RFC 3986 (§1.1.2, §3, §6.2.3) and every
  §5.4 resolution example, in `conformance/uri/vendor/rfc3986-examples.json`.
  No official RFC 3986 test suite exists. Deviations: none.

See `uriImplementationCoverage` for the full list of limitations.
