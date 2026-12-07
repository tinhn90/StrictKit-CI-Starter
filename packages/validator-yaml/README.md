# @strictly-validator-kit/validator-yaml

Strict validator for [YAML 1.2.2](https://yaml.org/spec/1.2.2/) with the
core schema, built on `@strictly-validator-kit/core`. ESM only.

```ts
import { yamlValidator } from "@strictly-validator-kit/validator-yaml";

const result = await yamlValidator.validate("a: 1\n--- 2\n");
// result.valid, result.errors, result.warnings, result.data (one value per document)
```

`string` input is validated as is. `Uint8Array` input must be UTF-8, or
UTF-16 with a byte order mark.

## Exports

- `yamlValidator`: `Validator<unknown[]>` with id `yaml`.
- `yamlStandard`: mirrors `standards/registry/yaml-1.2.2.json`.
- `yamlImplementationCoverage`: supported and unsupported sections and
  limitations. Level `partial`; coverage not measured.
- `YAML_ISSUE_CODES`: codes added by this package.

## Issue codes

Parser errors and warnings keep the parser's stable code in kebab case
under `yaml.`: for example `yaml.duplicate-key`, `yaml.bad-indent`,
`yaml.tab-as-indent`, `yaml.missing-char`, `yaml.bad-dq-escape`, and the
warning `yaml.tag-resolve-failed` for unknown tags (including YAML 1.1
tags such as `!!set`, which load as plain data).

Added by this package: `yaml.invalid-encoding`, `yaml.bad-directive`
(repeated `%YAML`, or directives without a document),
`yaml.bad-alias` (alias to an unknown anchor),
`yaml.alias-limit-exceeded` (billion-laughs guard),
`yaml.max-depth-exceeded` (counted through aliases), the warning
`yaml.key-collision` (distinct keys such as `1` and `"1"` that become
the same property in `data`; the last value wins), plus the Core codes.
`strict` has no effect.

## Implementation

Parsing is delegated to the [`yaml`](https://eemeli.org/yaml/) package
2.9.1 (ISC, no dependencies) with the 1.2 core schema, unique keys, no
YAML 1.1 tag resolution, and no merge keys. The adapter adds the
directive checks above, drops the empty node the parser creates for a
lone `...` marker, compares collection keys structurally (§3.2.1.3:
sequences in order, mappings unordered), bounds nesting with `maxDepth`
including nesting reached through aliases, and caps alias expansion.

## Evidence

`pnpm test:conformance` runs against the built package export:

- project-owned fixtures in `conformance/yaml` (valid, invalid, edge,
  adversarial) with exact expected codes;
- the official [yaml-test-suite](https://github.com/yaml/yaml-test-suite)
  release `data-2022-01-17` (MIT), 402 cases: error cases rejected, the
  rest accepted with data equal to `in.json`. One recorded deviation
  (`2JQS`, equal null keys rejected on purpose); see `deviations.json`.
