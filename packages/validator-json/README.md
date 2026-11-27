# @strictkit/validator-json

Strict JSON validator for [RFC 8259](https://www.rfc-editor.org/rfc/rfc8259)
(STD 90, December 2017), built on `@strictkit/core`. No runtime
dependencies besides Core. ESM only.

```ts
import { jsonValidator } from "@strictkit/validator-json";

const result = await jsonValidator.validate('{"a": 1}');
// result.valid, result.errors, result.warnings, result.data
```

`string` input is validated as is. `Uint8Array` input must be UTF-8
(RFC 8259 §8.1); invalid UTF-8 is an error.

## Exports

- `jsonValidator`: `Validator<JsonValue>` with id `json`.
- `jsonStandard`: the RFC 8259 `StandardReference` (mirrors
  `standards/registry/rfc8259.json`).
- `jsonImplementationCoverage`: supported sections, unsupported sections,
  and limitations. Declared level is `partial`; coverage is not measured.
- `JSON_ISSUE_CODES`: stable issue codes.

## Strict vs non-strict

Grammar violations are always errors. `strict` (default `true`) only
decides whether these interoperability findings are errors or warnings:

| Code                  | Section | Meaning                           |
| --------------------- | ------- | --------------------------------- |
| `json.bom`            | 8.1     | Leading U+FEFF                    |
| `json.duplicate-key`  | 4       | Repeated member name in an object |
| `json.lone-surrogate` | 8.2     | `\u` escape of an unpaired half   |

Always warnings (input stays valid): `json.number-overflow` (outside
IEEE 754 double range) and `json.unsafe-integer` (integer outside the
safe-integer range).

Always errors: `json.invalid-encoding`, `json.unexpected-end`,
`json.unexpected-character`, `json.invalid-literal`,
`json.invalid-number`, `json.unterminated-string`,
`json.control-character`, `json.invalid-escape`,
`json.trailing-content`, `json.max-depth-exceeded`, and the Core codes.

Parsing stops at the first syntax error. Issues carry a JSON Pointer
`path`, a `location` (1-based line/column, 0-based offset, in UTF-16 code
units of the decoded text), and an RFC 8259 section reference.

## Implementation

A small iterative parser written for this package rather than a
third-party parser: `JSON.parse` cannot report duplicate names, unpaired
surrogate escapes, or locations. Nesting depth is bounded by `maxDepth`,
not the call stack. `__proto__` members are stored as own properties.

## Evidence

`pnpm test:conformance` runs the project-owned fixtures in
`conformance/json` (valid, invalid, edge-case, adversarial) against the
built package export. No official or community suite is run yet.

See `jsonImplementationCoverage` for the full list of limitations.
