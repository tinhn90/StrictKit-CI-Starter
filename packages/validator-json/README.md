# @strictly-validator-kit/validator-json

Strict JSON validator for [RFC 8259](https://www.rfc-editor.org/rfc/rfc8259)
(STD 90, December 2017), built on `@strictly-validator-kit/core`. No runtime
dependencies besides Core. ESM only.

```ts
import { jsonValidator } from "@strictly-validator-kit/validator-json";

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

| Code                   | Section | Meaning                             |
| ---------------------- | ------- | ----------------------------------- |
| `json.bom`             | 8.1     | Leading U+FEFF                      |
| `json.duplicate-key`   | 4       | Repeated member name in an object   |
| `json.lone-surrogate`  | 8.2     | `\u` escape of an unpaired half     |
| `json.number-overflow` | 6       | Number beyond IEEE 754 double range |

Always warnings (input stays valid): `json.number-underflow` (non-zero
number that becomes 0) and `json.unsafe-integer` (integer outside the
safe-integer range).

Always errors: `json.invalid-encoding`, `json.unexpected-end`,
`json.unexpected-character`, `json.invalid-literal`,
`json.invalid-number`, `json.unterminated-string`,
`json.control-character`, `json.invalid-escape`,
`json.trailing-content`, `json.max-depth-exceeded`, and the Core codes
`core.input-too-large`, `core.aborted`, and `core.timeout`.
`core.too-many-issues` is a warning.

Parsing stops at the first syntax error. Once `maxIssues` (default 100)
issues are collected, one `core.too-many-issues` warning is added and
further issues are not collected, but parsing continues so `valid` and
`data` still reflect the input. An error found after the cap still makes
the result invalid. Issues carry a JSON Pointer
`path`, a `location` (1-based line/column, 0-based offset, in UTF-16 code
units of the decoded text), and an RFC 8259 section reference.

## Implementation

A small iterative parser written for this package rather than a
third-party parser: `JSON.parse` cannot report duplicate names, unpaired
surrogate escapes, or locations. Nesting depth is bounded by `maxDepth`,
not the call stack.

Parsed objects are ordinary objects (prototype `Object.prototype`), the
same shape `JSON.parse` returns. Members are defined with
`Object.defineProperty`, so `__proto__`, `constructor`, and `prototype`
are plain own data properties and never change a prototype. Read
untrusted data with `Object.hasOwn`, not `in`.

## Cancellation

Parsing is synchronous. Only an `AbortSignal` that is already aborted
when `validate` is called, and `timeoutMs` (checked cooperatively during
parsing), are honored. To cancel validation of very large inputs, run it
in a Worker and terminate the Worker.

## Evidence

`pnpm test:conformance` runs against the built package export:

- project-owned fixtures in `conformance/json` (valid, invalid,
  edge-case, adversarial), with exact expected codes;
- the vendored community suite
  [JSONTestSuite](https://github.com/tinhn90/strictly-validator-kit/tree/main/conformance/json/vendor/JSONTestSuite) (MIT):
  every `y_` accepted and every `n_` rejected, except two documented
  duplicate-key deviations in strict mode; `i_` results are compared
  against a snapshot of current behavior.

See `jsonImplementationCoverage` for the full list of limitations.
