# @strictly-validator-kit/validator-json-schema

JSON Schema [Draft 2020-12](https://json-schema.org/draft/2020-12)
validator built on `@strictly-validator-kit/core`, the strict RFC 8259 parser of
`@strictly-validator-kit/validator-json`, and RFC 3986 resolution from
`@strictly-validator-kit/validator-uri`. No third-party runtime dependencies. ESM only.

```ts
import {
  createInstanceValidator,
  jsonSchemaValidator,
} from "@strictly-validator-kit/validator-json-schema";

(await jsonSchemaValidator.validate('{"type":"object"}')).valid; // true
(await jsonSchemaValidator.validate('{"type":"objekt"}')).valid; // false

const person = createInstanceValidator({
  type: "object",
  required: ["name"],
  properties: { name: { type: "string" } },
});
(await person.validate('{"name":"Ada"}')).valid; // true
(await person.validate('{"name":1}')).issues[0]?.code; // "json-schema.type"
```

## Exports

- `jsonSchemaValidator` (id `json-schema`): input must be strict JSON and
  valid against the bundled 2020-12 meta-schema.
- `createInstanceValidator(schema, { schemas })` (id
  `json-schema-instance`): validates instances of `schema` (a value or
  JSON text). Throws `TypeError` when the schema is invalid, requires an
  unknown vocabulary, or has a reference that cannot be resolved. Extra
  resources go in `schemas` keyed by absolute URI; nothing is fetched.
  Every reference reachable from the root (through those resources) is
  checked when the validator is built. Options `maxPatternInputLength`
  (default 10000) and `allowUnsafePatterns` (default false) control the
  ReDoS guard below.
- `jsonSchemaStandard`, `jsonSchemaImplementationCoverage`.

On success `data` holds the parsed JSON value.

## Issue codes

`json-schema.<keyword in kebab case>` for each failing assertion (for
example `json-schema.type`, `json-schema.required`,
`json-schema.additional-properties`, `json-schema.unevaluated-items`),
with `path` set to the JSON Pointer of the instance location. Also
`json-schema.false-schema`, `json-schema.unresolved-reference`,
`json-schema.unsupported-vocabulary`, `json-schema.invalid-pattern`,
`json-schema.evaluation-limit`, and every `json.*` code from the parser
(a duplicate key fails before evaluation). Identical code and path pairs
are reported once.

`format` is an annotation only (the 2020-12 default): it never fails.

## Regular expressions (ReDoS)

`pattern` and `patternProperties` run on the ECMAScript engine, which
`timeoutMs` cannot interrupt. Two guards, no dependencies:

- a static screen refuses catastrophic constructs: a repeated group that
  contains a repetition (`(a+)+`) unless each iteration starts with a
  literal nothing else in the group matches (`(-[a-z]+)*` is fine), and
  a repeated alternation whose branches may overlap (`(x|x)*`,
  `(\w|\d)+`). `createInstanceValidator` throws
  `json-schema.unsafe-pattern` (opt out with `allowUnsafePatterns`);
  `jsonSchemaValidator` reports it as a warning with the schema path;
- strings and property names longer than `maxPatternInputLength` are
  not tested and fail with `json-schema.pattern-input-too-long`.

Remaining risk: super-linear patterns the screen misses, such as
adjacent overlapping repetitions (`\d+\d+$`), still run to completion
on inputs up to the length cap.

## Implementation

A project-owned evaluator. Third-party options were checked: Ajv
compiles with `new Function` (blocked under strict CSP and some edge
runtimes), `@cfworker/json-schema` failed 57 of the 1218 required tests
and lacks `$dynamicRef`, and `@hyperjump/json-schema` is asynchronous,
which does not fit the synchronous Core `check` contract.

## Evidence

`pnpm test:conformance` runs against the built package export:

- project-owned cases in `conformance/json-schema/manifest.json`;
- JSON-Schema-Test-Suite 23.2.0 `tests/draft2020-12` (required tests,
  `optional/` excluded) with its `remotes`, vendored in
  `conformance/json-schema/vendor/JSON-Schema-Test-Suite`: 1218/1218,
  deviations: none.

See `jsonSchemaImplementationCoverage` for the full list of limitations.

## License

MIT. The bundled Draft 2020-12 meta-schemas are © JSON Schema
Specification Authors, BSD 3-Clause; see `THIRD_PARTY_NOTICES.md`.
