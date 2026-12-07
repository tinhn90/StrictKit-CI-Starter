# @strictly-validator-kit/validator-toml

Strict validator for [TOML v1.0.0](https://toml.io/en/v1.0.0), built on
`@strictly-validator-kit/core`. ESM only.

```ts
import { tomlValidator } from "@strictly-validator-kit/validator-toml";

const result = await tomlValidator.validate('title = "x"\n');
// result.valid, result.errors, result.data
```

`string` input is validated as is. `Uint8Array` input must be UTF-8.

## Exports

- `tomlValidator`: `Validator<TomlTable>` with id `toml`.
- `tomlStandard`: mirrors `standards/registry/toml-1.0.0.json`.
- `tomlImplementationCoverage`: supported and unsupported sections and
  limitations. Level `partial`; coverage not measured.
- `TOML_ISSUE_CODES`: stable issue codes.

## Issue codes

All issues are errors; `strict` has no effect. Parsing stops at the
first error.

| Code                      | Meaning                                                                                      |
| ------------------------- | -------------------------------------------------------------------------------------------- |
| `toml.invalid-encoding`   | Bytes are not UTF-8                                                                          |
| `toml.syntax-error`       | Any grammar or semantic error from the parser (duplicate keys, table redefinition, int64...) |
| `toml.unsupported-syntax` | TOML 1.1-only syntax: inline-table newlines or trailing comma, `\x` / `\e`, no seconds       |
| `toml.invalid-date`       | A date that does not exist, such as `2023-02-29`                                             |
| `toml.max-depth-exceeded` | Inline arrays or tables nested deeper than `maxDepth`                                        |

## Implementation

Parsing is delegated to [`smol-toml`](https://github.com/squirrelchat/smol-toml)
1.9.1 (BSD-3-Clause, no dependencies). It implements TOML 1.1.0, so a
small project-owned lexical pass runs on accepted text and rejects what
1.1.0 added and 1.0.0 forbids, plus calendar-invalid dates. Integers
outside the safe-integer range are `bigint` in `data`, and any integer
outside the 64-bit signed range is an error with both `path` (JSON
Pointer) and `location`. Every error has line, column, and offset.

Limitations: integral floats such as `1.0` become the number `1` in
`data`; date-times keep millisecond precision in `data`; tables are
null-prototype objects.

## Evidence

`pnpm test:conformance` runs against the built package export:

- project-owned fixtures in `conformance/toml` (valid, invalid, edge,
  adversarial) with exact expected codes;
- the official [toml-test](https://github.com/toml-lang/toml-test) suite
  at v2.2.0 (MIT), the 679 files listed in `files-toml-1.0.0`: every
  `valid/` file accepted with data matching the expected JSON, every
  `invalid/` file rejected. Deviations: none.
